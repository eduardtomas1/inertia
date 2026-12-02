import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import { agentContextReadManagedAccessMigration } from "../../src/server/persistence/migrations/agent-context-read-managed-access";
import { AGENT_CONTEXT_READ_PROJECT_ACCESS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/agent-context-read-project-access";
import { CURRENT_DATABASE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/catalog";
import type { Conversation } from "../../src/shared/contracts";
import { removeSubagentLineageFromFixture } from "../support/legacy-project-settings-schema";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function begin(store: RuntimeStore, conversation: Conversation, content: string) {
  return store.beginAgentTurn({
    id: randomUUID(),
    conversationId: conversation.id,
    runId: randomUUID(),
    content,
    activateConversation: false,
    providerId: conversation.providerId,
    harnessId: conversation.modelSelection.harnessId,
    backendProfileId: conversation.modelSelection.backendProfileId,
    model: conversation.modelSelection.modelId,
    modelAlias: null,
    reasoningEffort: "",
    interactionMode: "build",
    accessMode: "supervised",
    providerSessionBefore: null,
    usageAtStart: null,
    configurationRevision: conversation.modelSelection.backendConfigurationRevision,
    association: "authoritative",
  }).turn;
}

type ReadRow = { source_conversation_id: string; access: string; page_count: number };

function readRows(database: Database.Database): ReadRow[] {
  return database.prepare(`
    SELECT source_conversation_id, access, page_count
    FROM agent_context_reads ORDER BY created_at, id
  `).all() as ReadRow[];
}

function insertRead(database: Database.Database, row: {
  target: string; turnId: string; messageId: string; source: string; access: string;
}): void {
  database.prepare(`
    INSERT INTO agent_context_reads (
      id, target_conversation_id, target_turn_id, target_user_message_id,
      source_conversation_id, source_conversation_title, source_turn_id,
      access, page_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'Source', NULL, ?, 1, '2030-01-01T00:00:09.000Z', '2030-01-01T00:00:09.000Z')
  `).run(randomUUID(), row.target, row.turnId, row.messageId, row.source, row.access);
}

describe("RecordProjectAgentContextReads migration", () => {
  it("upgrades a schema 133 read log in place, keeps its reads, and then accepts project reads", async () => {
    const root = await mkdtemp(join(tmpdir(), "inertia-project-read-migration-"));
    roots.push(root);
    const workspace = join(root, "workspace");
    await mkdir(workspace);
    const databasePath = join(root, "inertia.sqlite");
    const store = new RuntimeStore(databasePath, workspace, { recoverInterruptedRuns: false });
    const project = store.createProject("Billing", workspace);
    const target = store.createConversation(project.id, "Reader", { activate: false });
    const child = store.createConversation(project.id, "Child", { activate: false });
    const turn = begin(store, target, "Read the other chats.");
    const record = (sourceConversationId: string, access: "own" | "managed", now: string) =>
      store.contextPackets.turnReads.recordRead({
        targetConversationId: target.id,
        targetTurnId: turn.id,
        targetUserMessageId: turn.userMessageId,
        sourceConversationId,
        sourceTurnId: null,
        access,
        now,
      });
    record(target.id, "own", "2030-01-01T00:00:01.000Z");
    record(child.id, "managed", "2030-01-01T00:00:02.000Z");
    store.close();

    const legacy = new Database(databasePath);
    legacy.pragma("foreign_keys = OFF");
    legacy.exec(`
      DROP INDEX agent_context_reads_identity_idx;
      DROP INDEX agent_context_reads_target_idx;
    `);
    legacy.exec(agentContextReadManagedAccessMigration.up as string);
    removeSubagentLineageFromFixture(legacy);
    legacy.prepare("DELETE FROM schema_migrations WHERE version >= ?").run(AGENT_CONTEXT_READ_PROJECT_ACCESS_SCHEMA_VERSION);
    const before = readRows(legacy);
    expect(before).toEqual([
      { source_conversation_id: target.id, access: "own", page_count: 1 },
      { source_conversation_id: child.id, access: "managed", page_count: 1 },
    ]);
    expect(() => insertRead(legacy, {
      target: target.id, turnId: turn.id, messageId: turn.userMessageId, source: randomUUID(), access: "project",
    })).toThrow(/CHECK constraint failed/u);
    legacy.close();

    const upgraded = new RuntimeStore(databasePath, workspace, { recoverInterruptedRuns: false });
    upgraded.close();
    const inspected = new Database(databasePath);
    try {
      expect(AGENT_CONTEXT_READ_PROJECT_ACCESS_SCHEMA_VERSION).toBe(134);
      expect(AGENT_CONTEXT_READ_PROJECT_ACCESS_SCHEMA_VERSION).toBeLessThanOrEqual(CURRENT_DATABASE_SCHEMA_VERSION);
      expect(inspected.prepare("SELECT 1 AS applied FROM schema_migrations WHERE version = ?")
        .get(AGENT_CONTEXT_READ_PROJECT_ACCESS_SCHEMA_VERSION))
        .toEqual({ applied: 1 });
      expect(readRows(inspected)).toEqual(before);
      expect((inspected.prepare(`
        SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'agent_context_reads' AND name NOT LIKE 'sqlite_%'
        ORDER BY name
      `).all() as Array<{ name: string }>).map(({ name }) => name))
        .toEqual(["agent_context_reads_identity_idx", "agent_context_reads_target_idx"]);
      expect(inspected.pragma("foreign_key_check")).toEqual([]);
      insertRead(inspected, {
        target: target.id, turnId: turn.id, messageId: turn.userMessageId, source: randomUUID(), access: "project",
      });
      expect(() => insertRead(inspected, {
        target: target.id, turnId: turn.id, messageId: turn.userMessageId, source: randomUUID(), access: "delegated",
      })).toThrow(/CHECK constraint failed/u);
    } finally {
      inspected.close();
    }
  });
});
