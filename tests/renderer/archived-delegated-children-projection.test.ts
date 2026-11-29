import { describe, expect, it } from "vitest";

import { applyConversationShellEvent } from "../../src/renderer/src/utils/runtimeSnapshotProjection";
import { defaultSettings, type AppSnapshot, type ConversationShell } from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

const ARCHIVED_AT = "2026-11-29T10:00:00.000Z";

function shell(id: string, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return {
    id, projectId: "project", title: `Chat ${id}`, providerId: "claude",
    modelSelection: providerNativeModelSelection({ providerId: "claude", modelId: "claude-sonnet-4-5" }),
    continuationIdentity: null, model: "claude-sonnet-4-5", reasoningEffort: "", interactionMode: "build", accessMode: "supervised",
    status: "completed", attentionKind: null, branch: null, worktreePath: null, providerSessionId: null, archivedAt: null,
    settledAt: null, completedAt: null, lastViewedAt: null, createdAt: "2026-11-29T09:00:00.000Z", updatedAt: "2026-11-29T09:30:00.000Z",
    latestTurn: null, pendingApproval: false, pendingInput: false, ...overrides,
  };
}

function snapshot(conversations: ConversationShell[], activeConversationId: string | null = "parent"): AppSnapshot {
  return {
    projects: [], conversations, runs: [], providers: [], settings: defaultSettings,
    activeProjectId: "project", activeConversationId, archivedDelegatedChildren: [],
  };
}

const child = shell("child", { delegatedFrom: { parentConversationId: "parent" } });

describe("archived delegated children in the renderer snapshot", () => {
  it("moves a child into archivedDelegatedChildren when it is archived and back when it is restored", () => {
    const start = snapshot([shell("parent"), child]);
    const archived = applyConversationShellEvent(start, { type: "conversation.shell.updated", conversation: { ...child, archivedAt: ARCHIVED_AT }, runs: [] });
    expect(archived.conversations.map(({ id }) => id)).toEqual(["parent"]);
    expect(archived.archivedDelegatedChildren).toEqual([{
      id: "child", projectId: "project", title: "Chat child", providerId: "claude", modelLabel: "claude-sonnet-4-5",
      createdAt: "2026-11-29T09:00:00.000Z", archivedAt: ARCHIVED_AT, delegatedFrom: { parentConversationId: "parent" }, latestTurn: null,
    }]);
    const renamed = applyConversationShellEvent(archived, { type: "conversation.shell.updated",
      conversation: { ...child, title: "Renamed child", archivedAt: ARCHIVED_AT }, runs: [] });
    expect(renamed.archivedDelegatedChildren?.map(({ title }) => title)).toEqual(["Renamed child"]);
    const restored = applyConversationShellEvent(renamed, { type: "conversation.shell.updated", conversation: child, runs: [] });
    expect(restored.archivedDelegatedChildren).toEqual([]);
    expect(restored.conversations.map(({ id }) => id).sort()).toEqual(["child", "parent"]);
  });

  it("leaves plain chats and the open child out, and keeps the snapshot when nothing changes", () => {
    const start = snapshot([shell("parent"), child, shell("plain")]);
    const plain = applyConversationShellEvent(start, { type: "conversation.shell.updated", conversation: { ...shell("plain"), archivedAt: ARCHIVED_AT }, runs: [] });
    expect(plain.archivedDelegatedChildren).toEqual([]);
    const open = applyConversationShellEvent(snapshot([shell("parent"), child], "child"),
      { type: "conversation.shell.updated", conversation: { ...child, archivedAt: ARCHIVED_AT }, runs: [] });
    expect(open.archivedDelegatedChildren).toEqual([]);
    const same = applyConversationShellEvent(start, { type: "conversation.shell.updated", conversation: shell("plain"), runs: [] });
    expect(same.archivedDelegatedChildren).toBe(start.archivedDelegatedChildren);
  });
});
