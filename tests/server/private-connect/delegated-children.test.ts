import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";

import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../../src/server/database";
import { PrivateConnectRuntimeGateway } from "../../../src/server/private-connect/runtime-gateway";
import {
  privateConnectRuntimeGrantAllowsConversation,
  privateConnectRuntimeGrantNamesConversation,
  type PrivateConnectRuntimeGrant,
} from "../../../src/shared/private-connect/runtime-grants";
import { normalizePrivateConnectRuntimeGrants } from "../../support/private-connect-grants";
import type { PrivateConnectRuntimeAuthorization } from "../../../src/shared/private-connect/runtime-contract";
import { privateConnectPromptSafetyForHarness } from "../../../src/shared/private-connect/prompt-safety";
import { removeTemporaryDirectory } from "../../helpers/temporary-directory";

const temporaryDirectories: string[] = [];
const stores: RuntimeStore[] = [];
const REQUEST_ID = "6bbd21ad-3f1a-4e6f-8a86-2e3f0c3f5c11";

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of temporaryDirectories.splice(0)) await removeTemporaryDirectory(directory);
});

function recordDelegation(store: RuntimeStore, parentId: string, childId: string): void {
  const database = (store as unknown as { database: Database.Database }).database;
  const now = new Date().toISOString();
  database.prepare(`INSERT INTO delegated_tasks (task_id, parent_conversation_id, source_turn_id, source_run_id,
    child_conversation_id, operation_id, kind, original_task_id, status, completion_wake, wake_armed, delivery_state,
    delivery_generation, result_turn_id, created_at, updated_at)
    VALUES (?, ?, NULL, 'source-run', ?, NULL, 'original', NULL, 'running', 'always', 1, NULL, NULL, NULL, ?, ?)`)
    .run(createHash("sha256").update(randomUUID()).digest("hex"), parentId, childId, now, now);
}

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "inertia-private-connect-delegated-"));
  temporaryDirectories.push(directory);
  const store = new RuntimeStore(join(directory, "inertia.sqlite"), directory);
  stores.push(store);
  const project = store.createProject("Granted project", directory);
  const parent = store.createConversation(project.id, "Coordinate the release");
  const plain = store.createConversation(project.id, "Plain chat");
  const child = store.createConversation(project.id, "Delegated cache probe", {
    activate: false, lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
  });
  const grandchild = store.createConversation(project.id, "Delegated grandchild", {
    activate: false, lineage: { parentConversationId: child.id, relationshipToParent: "subagent" },
  });
  recordDelegation(store, parent.id, child.id);
  recordDelegation(store, child.id, grandchild.id);
  const childRun = store.createWorkspaceRun({
    kind: "agent", projectId: project.id, conversationId: child.id, label: "Child run", detail: null, status: "running", port: null,
  });
  const parentRun = store.createWorkspaceRun({
    kind: "agent", projectId: project.id, conversationId: parent.id, label: "Parent run", detail: null, status: "running", port: null,
  });
  const gateway = new PrivateConnectRuntimeGateway({
    shell: () => store.shellSnapshot(),
    conversation: (conversationId) => store.conversationShell(conversationId),
    detail: (conversationId) => store.conversationDetail(conversationId),
    isConversationActive: () => false,
    preparePrompt: async () => undefined,
    queuePrompt: () => ({ turnId: "private-connect-turn" }),
    privateConnectPromptSafety: () => privateConnectPromptSafetyForHarness("codex-app-server"),
    now: () => new Date("2030-01-01T00:00:00.000Z"),
  });
  const subject = (grants: PrivateConnectRuntimeGrant[]): PrivateConnectRuntimeAuthorization => ({
    deviceId: "09400fa3-32c0-4d8d-8d17-e8ea0a4f6937",
    sessionId: "7f0c11aa-9ee8-4e3c-8f8f-0907e31b389e",
    scopes: ["view", "prompt"],
    projectIds: [...new Set(grants.map(({ projectId }) => projectId))].sort(),
    grants: normalizePrivateConnectRuntimeGrants(grants),
    grantVersion: 1,
    expiresAt: "2030-02-01T00:00:00.000Z",
  });
  const grant = (overrides: Partial<PrivateConnectRuntimeGrant>): PrivateConnectRuntimeGrant => ({
    projectId: project.id, conversationIds: [], includeFutureConversations: false, legacyProjectWide: false, ...overrides,
  });
  const state = async (authorization: PrivateConnectRuntimeAuthorization) => {
    const response = await gateway.request(authorization, { type: "state.get", requestId: REQUEST_ID });
    if (!response.ok || response.result.kind !== "state") throw new Error("state.get failed");
    return response.result.state;
  };
  const conversation = async (authorization: PrivateConnectRuntimeAuthorization, conversationId: string) =>
    await gateway.request(authorization, { type: "conversation.get", requestId: REQUEST_ID, conversationId });
  return { store, project, parent, plain, child, grandchild, childRun, parentRun, subject, grant, state, conversation };
}

describe("Private Connect and delegated children", () => {
  it.each([
    ["a project-wide grant", { legacyProjectWide: true }],
    ["a grant that includes future chats", { includeFutureConversations: true }],
  ] as const)("hides delegated children and their runs from the list built from %s", async (_label, scope) => {
    const f = fixture();
    const state = await f.state(f.subject([f.grant(scope)]));
    expect(state.conversations.map(({ title }) => title).sort()).toEqual(["Coordinate the release", "Plain chat"]);
    expect(state.runs.map(({ id }) => id)).toEqual([f.parentRun.id]);
    expect(JSON.stringify(state)).not.toContain(f.child.id);
    expect(JSON.stringify(state)).not.toContain(f.grandchild.id);
  });

  it("keeps a directly granted child listed without exposing or granting its parent", async () => {
    const f = fixture();
    const authorization = f.subject([f.grant({ conversationIds: [f.child.id] })]);
    const state = await f.state(authorization);
    expect(state.conversations.map(({ id }) => id)).toEqual([f.child.id]);
    expect(state.runs.map(({ id }) => id)).toEqual([f.childRun.id]);
    expect(JSON.stringify(state)).not.toContain(f.parent.id);
    const detail = await f.conversation(authorization, f.child.id);
    expect(detail.ok).toBe(true);
    expect(JSON.stringify(detail)).not.toContain(f.parent.id);
    expect((await f.conversation(authorization, f.parent.id)).ok).toBe(false);
  });

  it("lists a directly granted child alongside a project-wide grant", async () => {
    const f = fixture();
    const authorization = f.subject([f.grant({ legacyProjectWide: true, conversationIds: [f.grandchild.id] })]);
    expect((await f.state(authorization)).conversations.map(({ title }) => title).sort())
      .toEqual(["Coordinate the release", "Delegated grandchild", "Plain chat"]);
  });

  it("opens a granted root's subagents by id without listing them, and nothing under an ungranted root", async () => {
    const f = fixture();
    const authorization = f.subject([f.grant({ conversationIds: [f.parent.id] })]);
    expect((await f.state(authorization)).conversations.map(({ id }) => id)).toEqual([f.parent.id]);
    expect((await f.conversation(authorization, f.child.id)).ok).toBe(true);
    expect((await f.conversation(authorization, f.grandchild.id)).ok).toBe(true);
    const plainOnly = f.subject([f.grant({ conversationIds: [f.plain.id] })]);
    expect((await f.conversation(plainOnly, f.child.id)).ok).toBe(false);
    expect((await f.conversation(plainOnly, f.grandchild.id)).ok).toBe(false);
  });

  it("reads duplicate project entries the same way for naming and for authorizing: the first entry decides", () => {
    const f = fixture();
    const duplicated: PrivateConnectRuntimeGrant[] = [
      f.grant({ conversationIds: [f.parent.id] }),
      f.grant({ conversationIds: [f.child.id], legacyProjectWide: true }),
    ];
    expect(privateConnectRuntimeGrantNamesConversation(duplicated, f.project.id, f.child.id))
      .toBe(privateConnectRuntimeGrantAllowsConversation(duplicated, f.project.id, f.child.id));
    expect(privateConnectRuntimeGrantNamesConversation(duplicated, f.project.id, f.child.id)).toBe(false);
    expect(privateConnectRuntimeGrantNamesConversation(duplicated, f.project.id, f.parent.id)).toBe(true);
    expect(privateConnectRuntimeGrantNamesConversation(normalizePrivateConnectRuntimeGrants(duplicated), f.project.id, f.child.id)).toBe(true);
  });

  it("names a conversation directly only through its own project's grant", () => {
    const f = fixture();
    const grants = normalizePrivateConnectRuntimeGrants([
      f.grant({ conversationIds: [f.child.id] }),
      f.grant({ projectId: "other-project", legacyProjectWide: true }),
    ]);
    expect(privateConnectRuntimeGrantNamesConversation(grants, f.project.id, f.child.id)).toBe(true);
    expect(privateConnectRuntimeGrantNamesConversation(grants, f.project.id, f.parent.id)).toBe(false);
    expect(privateConnectRuntimeGrantNamesConversation(grants, "other-project", f.child.id)).toBe(false);
  });
});
