import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import type { CreateAgentTurnInput } from "../../src/server/persistence/types";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import {
  continuationIdentityForSelection,
  continuationIdentityMatchesRoute,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";

const directories: string[] = [];
const stores: RuntimeStore[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "inertia-continuation-route-"));
  directories.push(directory);
  const workspace = join(directory, "workspace");
  mkdirSync(workspace);
  const databasePath = join(directory, "runtime.sqlite");
  const store = new RuntimeStore(databasePath, workspace, { recoverInterruptedRuns: false });
  stores.push(store);
  const project = store.createProject("Continuation routes", workspace);
  const conversation = store.createConversation(project.id, "Claude chat", { providerId: "claude" });
  const selection = providerNativeModelSelection({ providerId: "claude", modelId: "opus" });
  const reopen = (): RuntimeStore => {
    store.close();
    stores.splice(stores.indexOf(store), 1);
    const reopened = new RuntimeStore(databasePath, workspace, { recoverInterruptedRuns: false });
    stores.push(reopened);
    return reopened;
  };
  const turnInput = (userMessageId: string): CreateAgentTurnInput => ({
    conversationId: conversation.id,
    runId: "run-claude",
    userMessageId,
    providerId: "claude",
    modelSelection: selection,
    reasoningEffort: "",
    interactionMode: "build",
    accessMode: "supervised",
    configurationRevision: selection.backendConfigurationRevision,
    association: "authoritative",
  });
  return { store, conversation, selection, databasePath, reopen, turnInput };
}

function snapshotLoads(store: RuntimeStore): void {
  expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: store.shellSnapshot([]) })).not.toThrow();
}

describe("continuation identities against the chat's model route", () => {
  it("matches only an identity on the same harness, backend, revision and model", () => {
    const selection = providerNativeModelSelection({ providerId: "claude", modelId: "opus" });
    const identity = continuationIdentityForSelection(selection);
    expect(continuationIdentityMatchesRoute(identity, selection)).toBe(true);
    expect(continuationIdentityMatchesRoute({ ...identity, modelIdentity: null }, selection)).toBe(true);
    expect(continuationIdentityMatchesRoute({ ...identity, modelIdentity: "sonnet" }, selection)).toBe(false);
    expect(continuationIdentityMatchesRoute({ ...identity, harnessId: "codex-app-server" }, selection)).toBe(false);
    expect(continuationIdentityMatchesRoute({ ...identity, backendProfileId: "custom" }, selection)).toBe(false);
    expect(continuationIdentityMatchesRoute({ ...identity, backendConfigurationRevision: 3 }, selection)).toBe(false);
  });

  it("refuses to write a turn whose saved model identity names another model", () => {
    const { store, selection, turnInput, conversation } = fixture();
    const message = store.createMessage(conversation.id, "Say hi");
    expect(() => store.createAgentTurn({
      ...turnInput(message.id),
      continuationIdentity: { ...continuationIdentityForSelection(selection), modelIdentity: "sonnet" },
    })).toThrow("The turn continuation identity does not match its model selection.");
    expect(store.hasConversationTurns(conversation.id)).toBe(false);
  });

  it("keeps a pending route change for the runtime but shows the window no session, so the snapshot still loads", () => {
    const { conversation, databasePath, reopen } = fixture();
    const stale = continuationIdentityForSelection(providerNativeModelSelection({ providerId: "codex", modelId: "gpt-5.4" }));
    const database = new Database(databasePath);
    try {
      database.prepare(`
        UPDATE conversations
        SET provider_session_id = 'stale-session', continuation_identity_json = ?, model_selection_json = NULL,
            model = 'opus', reasoning_effort = ''
        WHERE id = ?
      `).run(JSON.stringify(stale), conversation.id);
    } finally {
      database.close();
    }
    const store = reopen();
    expect(store.conversation(conversation.id)).toMatchObject({
      providerSessionId: "stale-session",
      continuationIdentity: stale,
    });
    expect(store.shellSnapshot([]).conversations.find(({ id }) => id === conversation.id)?.continuationIdentity).toBeNull();
    snapshotLoads(store);
  });

  it("keeps a coherent saved session when the selection is rebuilt from the chat's own fields", () => {
    const { conversation, databasePath, reopen } = fixture();
    const fallback = providerNativeModelSelection({ providerId: "claude", modelId: "opus", alias: "opus" });
    const coherent = continuationIdentityForSelection(fallback);
    const database = new Database(databasePath);
    try {
      database.prepare(`
        UPDATE conversations
        SET provider_session_id = 'kept-session', continuation_identity_json = ?, model_selection_json = '{}',
            model = 'opus', reasoning_effort = ''
        WHERE id = ?
      `).run(JSON.stringify(coherent), conversation.id);
    } finally {
      database.close();
    }
    const store = reopen();
    expect(store.conversation(conversation.id)).toMatchObject({
      providerSessionId: "kept-session",
      continuationIdentity: coherent,
    });
    snapshotLoads(store);
  });

  it("drops only a historical turn's stale model identity, so the snapshot still loads", () => {
    const { store: original, conversation, turnInput, databasePath, reopen } = fixture();
    const message = original.createMessage(conversation.id, "Say hi");
    const turn = original.createAgentTurn(turnInput(message.id));
    const database = new Database(databasePath);
    try {
      database.prepare(`
        UPDATE agent_turns
        SET continuation_identity_json = json_set(continuation_identity_json, '$.modelIdentity', 'sonnet')
        WHERE id = ?
      `).run(turn.id);
    } finally {
      database.close();
    }
    const store = reopen();
    expect(store.agentTurn(turn.id).continuationIdentity).toMatchObject({
      harnessId: turn.continuationIdentity.harnessId,
      modelIdentity: null,
    });
    snapshotLoads(store);
  });
});
