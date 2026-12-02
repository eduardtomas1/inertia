import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import { CURRENT_DATABASE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/catalog";
import { CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/conversation-subagent-lineage";
import { migrateRuntimeDatabase } from "../../src/server/persistence/migrations/runtime-catalog";
import { isListedConversation } from "../../src/shared/conversation-listing";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function columns(database: Database.Database, table: string): string[] {
  return (database.pragma(`table_info("${table}")`) as { name: string }[]).map(({ name }) => name);
}

function cloneConversation(database: Database.Database, templateId: string, id: string): void {
  const names = columns(database, "conversations").filter((name) => name !== "id").map((name) => `"${name}"`).join(", ");
  database.prepare(`INSERT INTO conversations (id, ${names}) SELECT ?, ${names} FROM conversations WHERE id = ?`)
    .run(id, templateId);
}

function lineageOf(database: Database.Database, id: string): {
  parent_conversation_id: string | null;
  relationship_to_parent: string | null;
} {
  return database.prepare(
    "SELECT parent_conversation_id, relationship_to_parent FROM conversations WHERE id = ?",
  ).get(id) as {
    parent_conversation_id: string | null;
    relationship_to_parent: string | null;
  };
}

async function databaseAtV135(): Promise<{
  directory: string;
  path: string;
  database: Database.Database;
  parentA: string;
  parentB: string;
  turnA: { id: string; run_id: string };
}> {
  const directory = await mkdtemp(join(tmpdir(), "inertia-lineage-migration-"));
  directories.push(directory);
  const path = join(directory, "runtime.sqlite");
  await copyFile(resolve("tests/fixtures/database/v0.0.6.sqlite"), path);
  const database = new Database(path);
  database.pragma("foreign_keys = ON");
  migrateRuntimeDatabase(database, 135);
  const parentA = (database.prepare("SELECT id FROM conversations ORDER BY rowid LIMIT 1").get() as { id: string }).id;
  const turnA = database.prepare("SELECT id, run_id FROM agent_turns WHERE conversation_id = ? ORDER BY rowid LIMIT 1")
    .get(parentA) as { id: string; run_id: string };
  const parentB = randomUUID();
  cloneConversation(database, parentA, parentB);
  return { directory, path, database, parentA, parentB, turnA };
}

describe("PersistConversationSubagentLineage migration (136)", () => {
  it("upgrades from version 135 to 136, runs backfills 1 and 2, and enforces lineage constraints and triggers", async () => {
    const { database, parentA, parentB, turnA } = await databaseAtV135();
    try {
      const now = "2026-12-01T10:00:00.000Z";
      const earlier = "2026-12-01T09:00:00.000Z";
      const childFromTasks = randomUUID();
      const childFromFailedOp = randomUUID();
      const childFromMissingParentOp = randomUUID();
      const regularChild = randomUUID();
      cloneConversation(database, parentA, childFromTasks);
      cloneConversation(database, parentA, childFromFailedOp);
      cloneConversation(database, parentA, childFromMissingParentOp);
      cloneConversation(database, parentA, regularChild);

      const originalTaskId = digest("task-original");
      const followUpTaskId = digest("task-followup");
      database.prepare(`
        INSERT INTO delegated_tasks (
          task_id, parent_conversation_id, source_turn_id, source_run_id, child_conversation_id,
          operation_id, kind, original_task_id, status, completion_wake, wake_armed,
          delivery_state, delivery_generation, result_turn_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, NULL, 'follow-up', ?, 'running', 'always', 1, NULL, NULL, NULL, ?, ?)
      `).run(followUpTaskId, parentB, turnA.id, turnA.run_id, childFromTasks, originalTaskId, earlier, earlier);
      database.prepare(`
        INSERT INTO delegated_tasks (
          task_id, parent_conversation_id, source_turn_id, source_run_id, child_conversation_id,
          operation_id, kind, original_task_id, status, completion_wake, wake_armed,
          delivery_state, delivery_generation, result_turn_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, NULL, 'original', NULL, 'running', 'always', 1, NULL, NULL, NULL, ?, ?)
      `).run(originalTaskId, parentA, turnA.id, turnA.run_id, childFromTasks, now, now);

      database.prepare(`
        INSERT INTO agent_thread_operations (
          id, source_conversation_id, source_turn_id, source_run_id, tool_call_id_hash,
          tool_name, request_fingerprint, status, child_conversation_id, input_chars,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'inertia_delegate_task', ?, 'failed', ?, 10, ?, ?)
      `).run(digest("op-failed"), parentA, turnA.id, turnA.run_id, digest("call-failed"), digest("fp-failed"), childFromFailedOp, now, now);

      database.prepare(`
        INSERT INTO agent_thread_operations (
          id, source_conversation_id, source_turn_id, source_run_id, tool_call_id_hash,
          tool_name, request_fingerprint, status, child_conversation_id, input_chars,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'inertia_create_conversation', ?, 'completed', ?, 10, ?, ?)
      `).run(digest("op-create"), parentA, turnA.id, turnA.run_id, digest("call-create"), digest("fp-create"), regularChild, now, now);

      const missingParentId = randomUUID();
      database.pragma("foreign_keys = OFF");
      database.prepare(`
        INSERT INTO agent_thread_operations (
          id, source_conversation_id, source_turn_id, source_run_id, tool_call_id_hash,
          tool_name, request_fingerprint, status, child_conversation_id, input_chars,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'inertia_delegate_task', ?, 'interrupted', ?, 10, ?, ?)
      `).run(digest("op-missing"), missingParentId, turnA.id, turnA.run_id, digest("call-missing"), digest("fp-missing"), childFromMissingParentOp, now, now);
      database.pragma("foreign_keys = ON");

      migrateRuntimeDatabase(database, CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION);

      expect(CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION).toBe(136);
      expect(CURRENT_DATABASE_SCHEMA_VERSION).toBeGreaterThanOrEqual(136);
      expect(database.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 136 });
      expect(columns(database, "conversations")).toEqual(
        expect.arrayContaining(["parent_conversation_id", "relationship_to_parent"]),
      );
      expect(columns(database, "delegated_tasks")).toEqual(
        expect.arrayContaining(["cancel_requested_run_id", "cancel_requested_at"]),
      );
      expect(columns(database, "agent_turns")).toEqual(
        expect.arrayContaining(["executed_model"]),
      );
      expect(database.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'conversations_parent_idx'").get())
        .toEqual({ name: "conversations_parent_idx" });

      expect(lineageOf(database, childFromTasks)).toEqual({
        parent_conversation_id: parentA,
        relationship_to_parent: "subagent",
      });
      expect(lineageOf(database, childFromFailedOp)).toEqual({
        parent_conversation_id: parentA,
        relationship_to_parent: "subagent",
      });
      expect(lineageOf(database, childFromMissingParentOp)).toEqual({
        parent_conversation_id: null,
        relationship_to_parent: null,
      });
      expect(lineageOf(database, regularChild)).toEqual({
        parent_conversation_id: null,
        relationship_to_parent: null,
      });
      expect(lineageOf(database, parentA)).toEqual({
        parent_conversation_id: null,
        relationship_to_parent: null,
      });

      const insertWithLineage = (
        id: string,
        parentConversationId: string | null,
        relationshipToParent: string | null,
      ) => {
        const baseColumns = columns(database, "conversations")
          .filter((name) => !["id", "parent_conversation_id", "relationship_to_parent"].includes(name))
          .map((name) => `"${name}"`)
          .join(", ");
        database.prepare(`
          INSERT INTO conversations (id, parent_conversation_id, relationship_to_parent, ${baseColumns})
          SELECT ?, ?, ?, ${baseColumns} FROM conversations WHERE id = ?
        `).run(id, parentConversationId, relationshipToParent, parentA);
      };

      expect(() => insertWithLineage(randomUUID(), null, "subagent"))
        .toThrow(/conversation lineage must name its parent/u);
      expect(() => insertWithLineage(randomUUID(), parentA, null))
        .toThrow(/conversation lineage must name its parent/u);

      const selfId = randomUUID();
      expect(() => insertWithLineage(selfId, selfId, "subagent"))
        .toThrow(/CHECK constraint failed/u);

      const freshSubagent = randomUUID();
      insertWithLineage(freshSubagent, parentB, "subagent");
      expect(lineageOf(database, freshSubagent)).toEqual({
        parent_conversation_id: parentB,
        relationship_to_parent: "subagent",
      });

      expect(() => database.prepare("UPDATE conversations SET relationship_to_parent = NULL WHERE id = ?").run(freshSubagent))
        .toThrow(/conversation lineage is immutable/u);
      expect(() => database.prepare("UPDATE conversations SET relationship_to_parent = 'subagent' WHERE id = ?").run(regularChild))
        .toThrow(/conversation lineage is immutable/u);
      expect(() => database.prepare("UPDATE conversations SET parent_conversation_id = ? WHERE id = ?").run(parentA, freshSubagent))
        .toThrow(/conversation lineage is immutable/u);

      database.prepare("DELETE FROM conversations WHERE id = ?").run(parentB);
      expect(lineageOf(database, freshSubagent)).toEqual({
        parent_conversation_id: null,
        relationship_to_parent: "subagent",
      });

      expect(database.pragma("integrity_check", { simple: true })).toBe("ok");
    } finally {
      database.close();
    }
  });

  it("writes subagent lineage atomically on RuntimeStore.createConversation and exposes it on shells", async () => {
    const directory = await mkdtemp(join(tmpdir(), "inertia-lineage-store-"));
    directories.push(directory);
    const store = new RuntimeStore(join(directory, "inertia.sqlite"), directory, { recoverInterruptedRuns: false });
    try {
      const project = store.createProject("Orchestration", directory);
      const parent = store.createConversation(project.id, "Parent", { activate: false });
      expect(parent.parentConversationId).toBeNull();
      expect(parent.relationshipToParent).toBeNull();

      const child = store.createConversation(project.id, "Subagent", {
        activate: false,
        lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
      });
      expect(child.parentConversationId).toBe(parent.id);
      expect(child.relationshipToParent).toBe("subagent");

      const loaded = store.conversation(child.id);
      expect(loaded.parentConversationId).toBe(parent.id);
      expect(loaded.relationshipToParent).toBe("subagent");

      const childShell = store.conversationShell(child.id);
      expect(childShell).not.toBeNull();
      expect(childShell!.relationshipToParent).toBe("subagent");
      expect(childShell!.delegatedFrom).toEqual({ parentConversationId: parent.id });
      expect(isListedConversation(childShell!)).toBe(false);

      const parentShell = store.conversationShell(parent.id);
      expect(parentShell).not.toBeNull();
      expect(parentShell!.relationshipToParent).toBeUndefined();
      expect(isListedConversation(parentShell!)).toBe(true);

      store.deleteConversation(parent.id);
      const orphanShell = store.conversationShell(child.id);
      expect(orphanShell).not.toBeNull();
      expect(orphanShell!.relationshipToParent).toBe("subagent");
      expect(orphanShell!.delegatedFrom).toBeUndefined();
      expect(isListedConversation(orphanShell!)).toBe(false);
    } finally {
      store.close();
    }
  });
});
