import type Database from "better-sqlite3";

import type { DailyWorkDashboard, ProviderId } from "../../shared/contracts";
import {
  projectDailyWork,
  type DailyWorkConversationSource,
  type DailyWorkRange,
  validateDailyWorkRange,
} from "../daily-work";
import { MAX_LISTED_ANCESTOR_HOPS } from "../../shared/conversation-ancestry";
import { agentTurnFromRow } from "./codecs";
import { listedConversationSql } from "./conversation-lineage";
import type { AgentTurnRow } from "./rows";
import { SystemSuspendRepository } from "./system-suspend-repository";

interface ConversationLineageRow {
  parent_conversation_id: string | null;
  relationship_to_parent: string | null;
}

interface DailyWorkConversationRow {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  provider_id: ProviderId;
  created_at: string;
}

function conversationFromRow(
  row: DailyWorkConversationRow,
): DailyWorkConversationSource {
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    title: row.title,
    providerId: row.provider_id,
    createdAt: row.created_at,
  };
}

export class DailyWorkRepository {
  constructor(private readonly database: Database.Database) {}

  read(range: DailyWorkRange): DailyWorkDashboard {
    validateDailyWorkRange(range);
    const generatedAt = new Date().toISOString();
    const parameters = {
      fromInclusive: new Date(range.fromInclusive).toISOString(),
      toExclusive: new Date(range.toExclusive).toISOString(),
    };
    const conversations = this.database.prepare(`
      SELECT conversations.id, conversations.project_id,
        projects.name AS project_name, conversations.title,
        conversations.provider_id, conversations.created_at
      FROM conversations
      JOIN projects ON projects.id = conversations.project_id
      WHERE ${listedConversationSql()} AND ((
        conversations.created_at >= @fromInclusive
        AND conversations.created_at < @toExclusive
      ) OR EXISTS (
        SELECT 1
        FROM agent_turns
        WHERE agent_turns.conversation_id = conversations.id
          AND agent_turns.association = 'authoritative'
          AND agent_turns.origin IS NULL
          AND (
            (
              agent_turns.status IN ('completed', 'failed', 'cancelled', 'interrupted')
              AND agent_turns.completed_at >= @fromInclusive
              AND agent_turns.completed_at < @toExclusive
            ) OR (
              agent_turns.status NOT IN ('completed', 'failed', 'cancelled', 'interrupted')
              AND agent_turns.requested_at < @toExclusive
            )
          )
      ))
      ORDER BY conversations.id ASC
    `).all(parameters) as DailyWorkConversationRow[];
    const turnRows = this.database.prepare(`
      SELECT agent_turns.*
      FROM agent_turns
      WHERE agent_turns.association = 'authoritative'
        AND agent_turns.origin IS NULL
        AND (
          (
            agent_turns.status IN ('completed', 'failed', 'cancelled', 'interrupted')
            AND agent_turns.completed_at >= @fromInclusive
            AND agent_turns.completed_at < @toExclusive
          ) OR (
            agent_turns.status NOT IN ('completed', 'failed', 'cancelled', 'interrupted')
            AND agent_turns.requested_at < @toExclusive
          )
        )
      ORDER BY agent_turns.updated_at ASC, agent_turns.id ASC
    `).all(parameters) as AgentTurnRow[];
    const rootOf = this.listedRootResolver();
    const turns = turnRows.flatMap((row) => {
      const turn = agentTurnFromRow(row);
      const rootId = rootOf(turn.conversationId);
      return rootId === null ? [] : [rootId === turn.conversationId ? turn : { ...turn, conversationId: rootId }];
    });
    const listedIds = new Set(conversations.map(({ id }) => id));
    const missingRoot = this.database.prepare(`
      SELECT conversations.id, conversations.project_id,
        projects.name AS project_name, conversations.title,
        conversations.provider_id, conversations.created_at
      FROM conversations
      JOIN projects ON projects.id = conversations.project_id
      WHERE conversations.id = ? AND ${listedConversationSql()}
    `);
    for (const { conversationId } of turns) {
      if (listedIds.has(conversationId)) continue;
      listedIds.add(conversationId);
      const row = missingRoot.get(conversationId) as DailyWorkConversationRow | undefined;
      if (row) conversations.push(row);
    }
    const suspendIntervals = new SystemSuspendRepository(this.database).read(
      parameters.fromInclusive,
      parameters.toExclusive,
    );
    return projectDailyWork(
      conversations.map(conversationFromRow),
      turns,
      range,
      generatedAt,
      suspendIntervals,
    );
  }

  private listedRootResolver(): (conversationId: string) => string | null {
    const lineage = this.database.prepare(`
      SELECT parent_conversation_id, relationship_to_parent FROM conversations WHERE id = ?
    `);
    const roots = new Map<string, string | null>();
    return (conversationId) => {
      const cached = roots.get(conversationId);
      if (cached !== undefined) return cached;
      const visited: string[] = [];
      let current: string | null = conversationId;
      let root: string | null = null;
      for (let hops = 0; current !== null && hops <= MAX_LISTED_ANCESTOR_HOPS; hops += 1) {
        const known = roots.get(current);
        if (known !== undefined) { root = known; break; }
        if (visited.includes(current)) break;
        visited.push(current);
        const row = lineage.get(current) as ConversationLineageRow | undefined;
        if (!row) break;
        if (row.relationship_to_parent !== "subagent") { root = current; break; }
        current = row.parent_conversation_id;
      }
      for (const id of visited) roots.set(id, root);
      return root;
    };
  }
}
