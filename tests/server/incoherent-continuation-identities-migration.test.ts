// @inertia-test-suite portable

import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import { CURRENT_DATABASE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/catalog";
import {
  INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION,
  incoherentContinuationIdentitiesMigration,
} from "../../src/server/persistence/migrations/incoherent-continuation-identities";
import {
  migrateRuntimeDatabase,
  runtimeMigrationCatalog,
} from "../../src/server/persistence/migrations/runtime-catalog";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { continuationIdentityForSelection, providerNativeModelSelection } from "../../src/shared/model-routing";

const TIMESTAMP = "2026-11-24T14:27:37.324Z";
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

interface ConversationSeed {
  id: string;
  providerId: string;
  model: string;
  reasoningEffort: string;
  sessionId: string | null;
  selection: object;
  continuation: object | null;
}

function insertConversation(database: Database.Database, projectId: string, seed: ConversationSeed): void {
  database.prepare(`
    INSERT INTO conversations (
      id, project_id, title, provider_id, model, reasoning_effort,
      interaction_mode, access_mode, status, branch, worktree_path,
      provider_session_id, model_selection_json, continuation_identity_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'build', 'full', 'completed', NULL, NULL, ?, ?, ?, ?, ?)
  `).run(
    seed.id,
    projectId,
    `${seed.providerId} chat`,
    seed.providerId,
    seed.model,
    seed.reasoningEffort,
    seed.sessionId,
    JSON.stringify(seed.selection),
    seed.continuation === null ? null : JSON.stringify(seed.continuation),
    TIMESTAMP,
    TIMESTAMP,
  );
}

function storedContinuation(database: Database.Database, id: string): { provider_session_id: string | null; continuation_identity_json: string | null } {
  return database.prepare(`
    SELECT provider_session_id, continuation_identity_json FROM conversations WHERE id = ?
  `).get(id) as { provider_session_id: string | null; continuation_identity_json: string | null };
}

describe("incoherent continuation identity repair migration", () => {
  it("is registered as schema 133 after the scheduled tasks migration", () => {
    expect(INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION).toBe(133);
    expect(INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION).toBeLessThanOrEqual(CURRENT_DATABASE_SCHEMA_VERSION);
    const catalog = runtimeMigrationCatalog();
    expect(catalog.find(({ version }) => version === INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION - 1)?.name)
      .toBe("PersistScheduledTasks");
    expect(catalog.find(({ version }) => version === INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION)).toMatchObject({
      version: INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION,
      name: incoherentContinuationIdentitiesMigration.name,
    });
  });

  it("clears the Antigravity CLI continuation that the ACP harness migration left behind, so the app snapshot loads again", async () => {
    const directory = await mkdtemp(join(tmpdir(), "inertia-continuation-repair-"));
    directories.push(directory);
    const workspacePath = join(directory, "workspace");
    await mkdir(workspacePath);
    const databasePath = join(directory, "v122.sqlite");

    const antigravitySelection = providerNativeModelSelection({
      providerId: "antigravity",
      modelId: "gemini-4-neon-high",
      alias: "Gemini 4 Neon (High)",
      reasoningEffort: null,
    });
    const legacyAntigravity: ConversationSeed = {
      id: randomUUID(),
      providerId: "antigravity",
      model: "gemini-4-neon-high",
      reasoningEffort: "",
      sessionId: "a5fd767e-03d0-44c8-bee9-0713067f575b",
      selection: { ...antigravitySelection, harnessId: "antigravity-cli" },
      continuation: {
        harnessId: "antigravity-cli",
        backendProfileId: "builtin:antigravity",
        backendConfigurationRevision: 0,
        modelIdentity: "gemini-4-neon-high",
        endpointIdentity: null,
      },
    };
    const claudeSelection = providerNativeModelSelection({
      providerId: "claude",
      modelId: "opus",
      alias: "Opus",
      reasoningEffort: "high",
    });
    const coherentClaude: ConversationSeed = {
      id: randomUUID(),
      providerId: "claude",
      model: "opus",
      reasoningEffort: "high",
      sessionId: "8bae96a9-134c-4955-9f39-1089cad5c65c",
      selection: claudeSelection,
      continuation: {
        harnessId: claudeSelection.harnessId,
        backendProfileId: claudeSelection.backendProfileId,
        backendConfigurationRevision: claudeSelection.backendConfigurationRevision,
        modelIdentity: null,
        endpointIdentity: null,
      },
    };
    const otherModelClaude: ConversationSeed = {
      id: randomUUID(),
      providerId: "claude",
      model: "opus",
      reasoningEffort: "high",
      sessionId: "stale-model-session",
      selection: claudeSelection,
      continuation: {
        harnessId: claudeSelection.harnessId,
        backendProfileId: claudeSelection.backendProfileId,
        backendConfigurationRevision: claudeSelection.backendConfigurationRevision,
        modelIdentity: "sonnet",
        endpointIdentity: null,
      },
    };
    const freshCodex: ConversationSeed = {
      id: randomUUID(),
      providerId: "codex",
      model: "gpt-5.4",
      reasoningEffort: "medium",
      sessionId: null,
      selection: providerNativeModelSelection({
        providerId: "codex",
        modelId: "gpt-5.4",
        alias: "GPT 5.4",
        reasoningEffort: "medium",
      }),
      continuation: null,
    };
    const undecodableSelectionClaude: ConversationSeed = {
      id: randomUUID(),
      providerId: "claude",
      model: "opus",
      reasoningEffort: "",
      sessionId: "fallback-route-session",
      selection: {},
      continuation: continuationIdentityForSelection(providerNativeModelSelection({
        providerId: "claude",
        modelId: "opus",
        alias: "opus",
      })),
    };
    const projectId = randomUUID();

    const database = new Database(databasePath);
    try {
      database.pragma("foreign_keys = ON");
      migrateRuntimeDatabase(database, 122);
      database.prepare(`
        INSERT INTO projects (id, name, path, color, status, created_at, updated_at)
        VALUES (?, 'Logs', ?, '#2563eb', 'ready', ?, ?)
      `).run(projectId, workspacePath, TIMESTAMP, TIMESTAMP);
      for (const seed of [legacyAntigravity, coherentClaude, otherModelClaude, freshCodex, undecodableSelectionClaude]) {
        insertConversation(database, projectId, seed);
      }

      migrateRuntimeDatabase(database, INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION - 1);
      const beforeRepair = storedContinuation(database, legacyAntigravity.id);
      expect(beforeRepair.provider_session_id).toBe(legacyAntigravity.sessionId);
      expect(JSON.parse(beforeRepair.continuation_identity_json ?? "null")).toMatchObject({ harnessId: "antigravity-cli" });
      expect(JSON.parse((database.prepare("SELECT model_selection_json FROM conversations WHERE id = ?")
        .get(legacyAntigravity.id) as { model_selection_json: string }).model_selection_json))
        .toMatchObject({ harnessId: "antigravity-acp" });

      migrateRuntimeDatabase(database, INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION);
      expect(storedContinuation(database, legacyAntigravity.id)).toEqual({
        provider_session_id: null,
        continuation_identity_json: null,
      });
      expect(storedContinuation(database, otherModelClaude.id)).toEqual({
        provider_session_id: otherModelClaude.sessionId,
        continuation_identity_json: JSON.stringify(otherModelClaude.continuation),
      });
      expect(storedContinuation(database, coherentClaude.id)).toEqual({
        provider_session_id: coherentClaude.sessionId,
        continuation_identity_json: JSON.stringify(coherentClaude.continuation),
      });
      expect(storedContinuation(database, undecodableSelectionClaude.id)).toEqual({
        provider_session_id: undecodableSelectionClaude.sessionId,
        continuation_identity_json: JSON.stringify(undecodableSelectionClaude.continuation),
      });
      expect(storedContinuation(database, freshCodex.id)).toEqual({
        provider_session_id: null,
        continuation_identity_json: null,
      });
      expect(database.pragma("foreign_key_check")).toEqual([]);
      expect(database.pragma("quick_check", { simple: true })).toBe("ok");
    } finally {
      database.close();
    }

    const store = new RuntimeStore(databasePath, workspacePath, { recoverInterruptedRuns: false });
    try {
      expect(store.databaseRecoveryReport().outcome).toBe("healthy");
      const snapshot = store.shellSnapshot([]);
      expect(snapshot.conversations.map(({ id }) => id).sort())
        .toEqual([legacyAntigravity.id, coherentClaude.id, otherModelClaude.id, freshCodex.id, undecodableSelectionClaude.id].sort());
      expect(() => parseServerEvent({ type: "snapshot.updated", snapshot })).not.toThrow();
    } finally {
      store.close();
    }
  });
});
