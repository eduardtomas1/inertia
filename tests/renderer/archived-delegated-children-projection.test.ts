import { describe, expect, it } from "vitest";

import { applyConversationShellEvent } from "../../src/renderer/src/utils/runtimeSnapshotProjection";
import { defaultSettings, type AppSnapshot, type ArchivedDelegatedChild, type ConversationShell } from "../../src/shared/contracts";
import { isListedConversation } from "../../src/shared/conversation-listing";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import {
  admitArchivedDelegatedChild,
  MAX_ARCHIVED_DELEGATED_CHILDREN,
  MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT,
} from "../../src/shared/archived-delegated-children";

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
  it("drops only the busy parent's oldest archived child when a live archive goes past its per-parent bound", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 29) + minute * 60_000).toISOString();
    const archived = (id: string, parent: string, minute: number): ArchivedDelegatedChild => ({
      id, projectId: "project", title: `Chat ${id}`, providerId: "claude", modelLabel: null, createdAt: at(0),
      archivedAt: at(minute), delegatedFrom: { parentConversationId: parent }, latestTurn: null,
    });
    const busy = Array.from({ length: MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT }, (_, index) => archived(`busy-${index}`, "parent", index + 10));
    const start = { ...snapshot([shell("parent"), shell("quiet-parent"), shell("newest", { delegatedFrom: { parentConversationId: "parent" } })]),
      archivedDelegatedChildren: [...busy, archived("quiet", "quiet-parent", 1)] };
    const next = applyConversationShellEvent(start, { type: "conversation.shell.updated",
      conversation: shell("newest", { delegatedFrom: { parentConversationId: "parent" }, archivedAt: at(1_000) }), runs: [] });
    const ids = next.archivedDelegatedChildren!.map(({ id }) => id);
    expect(ids).toHaveLength(MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT + 1);
    expect(ids[0]).toBe("newest");
    expect(ids).toContain("quiet");
    expect(ids).not.toContain("busy-0");
  });

  it("keeps the referenced and over-bound children the server sent when a sibling is archived", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 29) + minute * 60_000).toISOString();
    const archived = (id: string, minute: number, referenced = false): ArchivedDelegatedChild => ({
      id, projectId: "project", title: `Chat ${id}`, providerId: "claude", modelLabel: null, createdAt: at(0),
      archivedAt: at(minute), delegatedFrom: { parentConversationId: "parent" }, latestTurn: null, ...(referenced ? { referenced: true } : {}),
    });
    const kept = Array.from({ length: MAX_ARCHIVED_DELEGATED_CHILDREN + 20 }, (_, index) => archived(`kept-${index}`, index, true));
    const busy = Array.from({ length: MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT }, (_, index) => archived(`busy-${index}`, 1_000 + index));
    const sibling = shell("sibling", { delegatedFrom: { parentConversationId: "parent" } });
    const start = { ...snapshot([shell("parent"), sibling]), archivedDelegatedChildren: [...kept, ...busy] };
    const next = applyConversationShellEvent(start, { type: "conversation.shell.updated",
      conversation: { ...sibling, archivedAt: at(5_000) }, runs: [] });
    const ids = next.archivedDelegatedChildren!.map(({ id }) => id);
    expect(ids[0]).toBe("sibling");
    expect(ids).toHaveLength(kept.length + busy.length);
    expect(ids).toEqual(expect.arrayContaining(kept.map(({ id }) => id)));
    expect(ids).not.toContain("busy-0");
    const renamed = applyConversationShellEvent(next, { type: "conversation.shell.updated",
      conversation: { ...shell("kept-3", { delegatedFrom: { parentConversationId: "parent" } }), title: "Renamed", archivedAt: at(3) }, runs: [] });
    expect(renamed.archivedDelegatedChildren!.find(({ id }) => id === "kept-3")).toMatchObject({ title: "Renamed", referenced: true });
    expect(renamed.archivedDelegatedChildren).toHaveLength(kept.length + busy.length);
  });

  it("keeps an archived orphan subagent as an unlisted archived ref", () => {
    const orphan = shell("orphan", { relationshipToParent: "subagent" });
    const next = applyConversationShellEvent(snapshot([shell("parent"), orphan]),
      { type: "conversation.shell.updated", conversation: { ...orphan, archivedAt: ARCHIVED_AT }, runs: [] });
    expect(next.conversations.map(({ id }) => id)).toEqual(["parent"]);
    expect(next.archivedDelegatedChildren).toEqual([]);
    expect(next.archivedConversationRefs).toEqual([{
      id: "orphan", projectId: "project", title: "Chat orphan", providerId: "claude", archivedAt: ARCHIVED_AT, relationshipToParent: "subagent",
    }]);
    expect(next.archivedConversationRefs!.filter(isListedConversation)).toEqual([]);
  });

  it("bounds the whole list by giving every parent its newest children before anyone's older ones", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 29) + minute * 60_000).toISOString();
    const parents = Math.floor(MAX_ARCHIVED_DELEGATED_CHILDREN / MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT) + 1;
    const children: ArchivedDelegatedChild[] = [];
    for (let parent = 0; parent < parents; parent += 1) {
      for (let child = 0; child < MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT + 5; child += 1) {
        children.push({ id: `p${parent}-c${child}`, projectId: "project", title: "Child", providerId: "codex", modelLabel: null,
          createdAt: at(0), archivedAt: at(parent * 1_000 + child), delegatedFrom: { parentConversationId: `p${parent}` }, latestTurn: null });
      }
    }
    const bounded = children.reduce<ArchivedDelegatedChild[]>((current, child) => admitArchivedDelegatedChild(current, child), []);
    expect(bounded).toHaveLength(MAX_ARCHIVED_DELEGATED_CHILDREN);
    expect(new Set(bounded.map(({ delegatedFrom }) => delegatedFrom.parentConversationId)).size).toBe(parents);
    expect(bounded.map(({ archivedAt }) => archivedAt)).toEqual(bounded.map(({ archivedAt }) => archivedAt).sort().reverse());
    for (let parent = 0; parent < parents; parent += 1) {
      expect(bounded.some(({ id }) => id === `p${parent}-c${MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT + 4}`)).toBe(true);
      expect(bounded.some(({ id }) => id === `p${parent}-c4`)).toBe(false);
    }
  });
});
