import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

import { GroupContextRefusal } from "./conversation-group-context-repository";
import { cachedStatement } from "./statement-cache";

interface UndoMember {
  id: string;
  group_id: string;
  owner: string | null;
  branch: string | null;
  pull_request_url: string | null;
  identity: string;
}

interface UndoGroup {
  revision: string | null;
  notes?: { brief: string; decisions: string };
  members: UndoMember[];
}

type Capture = Map<string, UndoGroup>;

const MAX_ENTRIES = 4;
const MAX_NOTES_BYTES = 2 * 1024 * 1024;
const UNDO_LIFETIME = 5 * 60_000;

export class ConversationGroupContextUndo {
  private readonly pending = new Map<string, { groups: Capture; timeout: NodeJS.Timeout }>();

  constructor(private readonly database: Database.Database) {}

  capture(ids: readonly string[], destination: string | null): Capture {
    const groups: Capture = new Map();
    const hasContext = cachedStatement(this.database, `
      SELECT 1 FROM conversations c
      JOIN conversation_group_contexts g ON g.group_id = c.group_id
      WHERE c.id IN (SELECT value FROM json_each(?)) AND c.group_id IS NOT ?
        AND (g.brief <> '' OR g.decisions <> '' OR EXISTS (
          SELECT 1 FROM conversation_group_assignments a WHERE a.conversation_id = c.id
        ))
      LIMIT 1
    `).get(JSON.stringify(ids), destination);
    if (!hasContext) return groups;
    for (const member of this.members(ids)) {
      if (member.group_id === destination) continue;
      const group = groups.get(member.group_id) ?? { revision: null, members: [] as UndoMember[] };
      group.members.push(member);
      groups.set(member.group_id, group);
    }
    let bytes = 0;
    const notes = cachedStatement(this.database, `
      SELECT g.group_id, g.brief, g.decisions FROM conversation_group_contexts g
      WHERE g.group_id IN (SELECT value FROM json_each(?))
        AND (g.brief <> '' OR g.decisions <> '')
        AND NOT EXISTS (
          SELECT 1 FROM conversations c WHERE c.group_id = g.group_id AND c.id NOT IN (SELECT value FROM json_each(?))
        )
    `).iterate(JSON.stringify([...groups.keys()]), JSON.stringify(ids)) as Iterable<{
      group_id: string; brief: string; decisions: string;
    }>;
    for (const { group_id, brief, decisions } of notes) {
      bytes += Buffer.byteLength(brief) + Buffer.byteLength(decisions);
      if (bytes > MAX_NOTES_BYTES) throw new GroupContextRefusal("Move fewer groups at a time to keep their briefs available for Undo.");
      groups.get(group_id)!.notes = { brief, decisions };
    }
    return groups;
  }

  remember(groups: Capture): { contextUndoId?: string } {
    if (!groups.size) return {};
    const versions = this.versions(groups);
    for (const [id, group] of groups) {
      group.revision = versions.get(id)?.revision ?? null;
      if (group.revision) group.notes = undefined;
      if (!group.notes && !group.members.some((member) => member.owner !== null)) groups.delete(id);
    }
    if (!groups.size) return {};
    if (this.pending.size >= MAX_ENTRIES) this.forget(this.pending.keys().next().value!);
    const id = randomUUID();
    const timeout = setTimeout(() => this.forget(id), UNDO_LIFETIME);
    timeout.unref();
    this.pending.set(id, { groups, timeout });
    return { contextUndoId: id };
  }

  clear(): void {
    for (const id of this.pending.keys()) this.forget(id);
  }

  private forget(id: string): void {
    clearTimeout(this.pending.get(id)?.timeout);
    this.pending.delete(id);
  }

  restore<T>(id: string | undefined, place: () => T): T {
    if (!id) return place();
    const entry = this.pending.get(id);
    if (!entry) throw new GroupContextRefusal("Undo expired. The group notes can no longer be restored.");
    const before = this.versions(entry.groups);
    const eligible = [...entry.groups].filter(([groupId, group]) => (before.get(groupId)?.revision ?? null) === group.revision);
    const result = place();
    const after = this.versions(entry.groups);
    const current = new Map(this.members(eligible.flatMap(([, group]) => group.members.map(({ id }) => id)))
      .map((member) => [member.id, member]));
    for (const [groupId, group] of eligible) {
      if (group.members.some((member) => current.get(member.id)?.identity !== member.identity)) continue;
      if (group.revision === null && after.get(groupId)?.size !== group.members.length) continue;
      if (group.notes) {
        cachedStatement(this.database, `
          UPDATE conversation_group_contexts SET brief = ?, decisions = ?, revision = lower(hex(randomblob(16)))
          WHERE group_id = ? AND brief = '' AND decisions = ''
        `).run(group.notes.brief, group.notes.decisions, groupId);
      }
      for (const member of group.members) {
        if (member.owner === null) continue;
        cachedStatement(this.database, `
          INSERT INTO conversation_group_assignments (conversation_id, group_id, owner, branch, pull_request_url)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT(conversation_id) DO NOTHING
        `).run(member.id, groupId, member.owner, member.branch, member.pull_request_url);
      }
    }
    this.forget(id);
    return result;
  }

  private members(ids: readonly string[]): UndoMember[] {
    if (!ids.length) return [];
    const rows = cachedStatement(this.database, `
      SELECT c.id, c.group_id, a.owner, a.branch, a.pull_request_url,
        json_array(c.id, c.group_id, c.group_name, c.group_order, c.project_id, p.normalized_path,
          c.provider_id, c.model_selection_json, b.configuration_revision, b.credential_generation) AS identity
      FROM conversations c JOIN projects p ON p.id = c.project_id
      LEFT JOIN conversation_group_assignments a ON a.conversation_id = c.id AND a.group_id = c.group_id
      LEFT JOIN model_backend_profiles b ON b.profile_id =
        CASE WHEN json_valid(c.model_selection_json) THEN json_extract(c.model_selection_json, '$.backendProfileId') END
      WHERE c.id IN (SELECT value FROM json_each(?)) AND c.group_id IS NOT NULL
    `).all(JSON.stringify(ids)) as UndoMember[];
    for (const row of rows) row.identity = createHash("sha256").update(row.identity).digest("hex");
    return rows;
  }

  private versions(groups: Capture) {
    const rows = cachedStatement(this.database, `
      SELECT g.group_id, g.revision, (SELECT count(*) FROM conversations c WHERE c.group_id = g.group_id) AS size
      FROM conversation_group_contexts g WHERE g.group_id IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify([...groups.keys()])) as { group_id: string; revision: string; size: number }[];
    return new Map(rows.map((row) => [row.group_id, row]));
  }
}
