import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { applyConversationShellEvent } from "../../src/renderer/src/utils/runtimeSnapshotProjection";
import type { AppSnapshot, ConversationShell } from "../../src/shared/contracts";
import { conversation, project, renderSidebar, runningRun, snapshot } from "./sidebar-work-fixtures";
import { WATCHED_ID, WATCHER_ID, link } from "./watcher-fixtures";

const rowRenders = vi.hoisted(() => new Map<string, number>());

vi.mock("../../src/renderer/src/utils/waitingRequests", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/utils/waitingRequests")>();
  const useWaitingText: typeof actual.useWaitingText = (requests, conversationIds, enabled) => {
    const id = conversationIds[0]!;
    rowRenders.set(id, (rowRenders.get(id) ?? 0) + 1);
    return actual.useWaitingText(requests, conversationIds, enabled);
  };
  return { ...actual, useWaitingText };
});

const START = new Date(2026, 7, 11, 12);
const STREAMING = ["stream-1", "stream-2", "stream-3", "stream-4"];
const QUIET = ["quiet-1", "quiet-2", "quiet-3", "quiet-4", "quiet-5", "quiet-6"];
const LAUNCH = { id: "group-launch", name: "Launch" };
const ROUNDS = 10;

type ShellEvent = Parameters<typeof applyConversationShellEvent>[1];

afterEach(cleanup);

describe("sidebar row renders", () => {
  it("renders only the row whose chat reports while several chats stream", () => {
    const chats = [
      ...STREAMING.map((id) => conversation(id, `Chat ${id}`, START, { status: "running" })),
      ...QUIET.map((id, index) => conversation(id, `Chat ${id}`, START, index < 3 ? { group: { ...LAUNCH, order: index + 1 } } : {})),
      conversation(WATCHED_ID, "Watched chat", START),
      conversation(WATCHER_ID, "Watcher · Reviewer · Watched chat", START, { status: "needs-input", attentionKind: "approval", pendingApproval: true }),
      conversation("child", "Delegated work", START, {
        delegatedFrom: { conversationId: QUIET[5]!, turnId: "turn-1", requestId: "request-1", kind: "new-conversation", relationship: "subagent" },
        status: "needs-input",
        pendingApproval: true,
      } as Partial<ConversationShell>),
    ];
    const runs = chats.slice(0, STREAMING.length).map(runningRun);
    let current: AppSnapshot = { ...snapshot(chats, runs), watchers: [link({ projectId: project.id })] };
    const view = renderSidebar(chats, vi.fn(), runs);
    view.rerenderSnapshot(current);
    expect([...rowRenders.keys()].sort()).toEqual([...STREAMING, ...QUIET, WATCHED_ID, WATCHER_ID].sort());
    rowRenders.clear();

    for (let step = 1; step <= ROUNDS; step += 1) {
      for (const id of STREAMING) {
        const chat = current.conversations.find((candidate) => candidate.id === id)!;
        current = applyConversationShellEvent(current, {
          type: "conversation.shell.updated",
          conversation: { ...chat, updatedAt: new Date(START.getTime() + step * 1_000).toISOString() },
          runs: current.runs.filter(({ conversationId }) => conversationId === id),
        } as ShellEvent);
        view.rerenderSnapshot(current);
      }
    }

    expect(Object.fromEntries(rowRenders)).toEqual(Object.fromEntries(STREAMING.map((id) => [id, ROUNDS])));
  });
});
