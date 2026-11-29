import { describe, expect, it } from "vitest";

import {
  type AppSnapshot,
  type ConversationShell,
  type RuntimeMutationEvent,
} from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import {
  parseRuntimeResumeRequest,
  projectRuntimeFrame,
  RuntimeSequencer,
  runtimeMutationScope,
} from "../../src/server/runtime-sequencing";

const GENERATION = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONVERSATION_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function snapshot(): AppSnapshot {
  return {
    projects: [],
    conversations: [],
    runs: [],
    providers: [],
    settings: {} as AppSnapshot["settings"],
    activeProjectId: null,
    activeConversationId: null,
  };
}

function detailEvent(conversationId: string, text: string): RuntimeMutationEvent {
  return {
    type: "agent.text",
    conversationId,
    runId: "run",
    turnId: "turn",
    text,
  };
}

function conversationShell(
  id: string,
  updatedAt = "2026-07-30T12:00:00.000Z",
): ConversationShell {
  return {
    id,
    projectId: `${id}-project`,
    title: "Bounded shell",
    providerId: "codex",
    modelSelection: providerNativeModelSelection({
      providerId: "codex",
      modelId: "default",
      reasoningEffort: "medium",
    }),
    continuationIdentity: null,
    model: "default",
    reasoningEffort: "medium",
    interactionMode: "build",
    accessMode: "supervised",
    status: "running",
    attentionKind: null,
    branch: null,
    worktreePath: null,
    providerSessionId: null,
    archivedAt: null,
    settledAt: null,
    completedAt: null,
    lastViewedAt: updatedAt,
    createdAt: updatedAt,
    updatedAt,
    latestTurn: null,
    pendingApproval: false,
    pendingInput: false,
  };
}

describe("RuntimeSequencer", () => {
  it("assigns one monotonic sequence only when a committed mutation is published", () => {
    const sequencer = new RuntimeSequencer({ runtimeGeneration: GENERATION });
    expect(sequencer.cursor().latestSequence).toBe(0);

    const first = sequencer.commit((sync) => ({
      type: "snapshot.updated",
      snapshot: { ...snapshot(), sync },
    })).event;
    const second = sequencer.commit(() => detailEvent(CONVERSATION_A, "ready")).event;

    expect(first.sync).toEqual({ runtimeGeneration: GENERATION, latestSequence: 1 });
    expect(first.event.type === "snapshot.updated" ? first.event.snapshot.sync : null).toEqual(first.sync);
    expect(second.sync.latestSequence).toBe(2);
    expect(sequencer.cursor().latestSequence).toBe(2);
  });

  it("replays after a cursor and replaces unsubscribed detail with lightweight cursors", () => {
    const sequencer = new RuntimeSequencer({ runtimeGeneration: GENERATION });
    sequencer.commit(() => detailEvent(CONVERSATION_A, "a"));
    sequencer.commit(() => detailEvent(CONVERSATION_B, "private-b"));

    const replay = sequencer.replay(GENERATION, 0, {
      conversationIds: [CONVERSATION_A],
    });
    expect(replay.kind).toBe("replay");
    if (replay.kind !== "replay") return;
    expect(replay.frames.map(({ type }) => type)).toEqual([
      "runtime.event",
      "runtime.cursor",
    ]);
    expect(JSON.stringify(replay.frames)).not.toContain("private-b");
    expect(replay.frames.map(({ sync }) => sync.latestSequence)).toEqual([1, 2]);
  });

  it("uses shell snapshots as fresh-hydration boundaries instead of replay payloads", () => {
    const sequencer = new RuntimeSequencer({ runtimeGeneration: GENERATION });
    sequencer.commit(() => detailEvent(CONVERSATION_A, "before snapshot"));
    const shell = sequencer.commit((sync) => ({
      type: "snapshot.updated",
      snapshot: { ...snapshot(), sync },
    })).event;
    sequencer.commit(() => detailEvent(CONVERSATION_A, "after snapshot"));

    expect(sequencer.replay(GENERATION, 0, {
      conversationIds: [CONVERSATION_A],
    })).toMatchObject({ kind: "refresh", reason: "cursor-too-old" });
    const replay = sequencer.replay(GENERATION, shell.sync.latestSequence, {
      conversationIds: [CONVERSATION_A],
    });
    expect(replay).toMatchObject({
      kind: "replay",
      frames: [{
        event: { type: "agent.text", text: "after snapshot" },
      }],
    });
  });

  it("keeps a subscription switch contiguous while detail events race on either side", () => {
    const sequencer = new RuntimeSequencer({ runtimeGeneration: GENERATION });
    const beforeSwitch = sequencer.commit(() => detailEvent(CONVERSATION_A, "old detail")).event;
    const afterSwitch = sequencer.commit(() => detailEvent(CONVERSATION_B, "new detail")).event;

    expect(projectRuntimeFrame(beforeSwitch, {
      conversationIds: [CONVERSATION_B],
    })).toEqual({
      type: "runtime.cursor",
      sync: beforeSwitch.sync,
    });
    expect(projectRuntimeFrame(afterSwitch, {
      conversationIds: [CONVERSATION_B],
    })).toBe(afterSwitch);
    expect(afterSwitch.sync.latestSequence).toBe(beforeSwitch.sync.latestSequence + 1);
  });

  it("falls back to refresh for generation mismatch, ahead cursors, and evicted history", () => {
    const sequencer = new RuntimeSequencer({
      runtimeGeneration: GENERATION,
      maxReplayEvents: 2,
    });
    sequencer.commit(() => detailEvent(CONVERSATION_A, "one"));
    sequencer.commit(() => detailEvent(CONVERSATION_A, "two"));
    sequencer.commit(() => detailEvent(CONVERSATION_A, "three"));

    expect(sequencer.replay("22222222-2222-4222-8222-222222222222", 3, { conversationIds: [] }))
      .toMatchObject({ kind: "refresh", reason: "generation-mismatch" });
    expect(sequencer.replay(GENERATION, 4, { conversationIds: [] }))
      .toMatchObject({ kind: "refresh", reason: "cursor-ahead" });
    expect(sequencer.replay(GENERATION, 0, { conversationIds: [] }))
      .toMatchObject({ kind: "refresh", reason: "cursor-too-old" });
    expect(sequencer.replay(GENERATION, 1, { conversationIds: [CONVERSATION_A] }))
      .toMatchObject({ kind: "replay" });
  });

  it("makes an oversized omitted event an explicit replay boundary", () => {
    const sequencer = new RuntimeSequencer({
      runtimeGeneration: GENERATION,
      maxReplayBytes: 700,
    });
    sequencer.commit(() => detailEvent(CONVERSATION_A, "x".repeat(1_000)));
    sequencer.commit(() => detailEvent(CONVERSATION_A, "small"));

    expect(sequencer.replay(GENERATION, 0, { conversationIds: [CONVERSATION_A] }))
      .toMatchObject({ kind: "refresh", reason: "cursor-too-old" });
    const replay = sequencer.replay(GENERATION, 1, {
      conversationIds: [CONVERSATION_A],
    });
    expect(replay.kind).toBe("replay");
    if (replay.kind === "replay") {
      expect(replay.frames).toHaveLength(1);
      expect(replay.frames[0]?.sync.latestSequence).toBe(2);
    }
  });
});

describe("runtime sequence helpers", () => {
  it("scopes shell and detail mutations without leaking another detail", () => {
    const sequencer = new RuntimeSequencer({ runtimeGeneration: GENERATION });
    const frame = sequencer.commit(() => detailEvent(CONVERSATION_B, "secret detail")).event;
    expect(runtimeMutationScope(frame.event)).toEqual({
      kind: "conversation-detail",
      conversationId: CONVERSATION_B,
    });
    expect(projectRuntimeFrame(frame, {
      conversationIds: [CONVERSATION_A],
    })).toEqual({
      type: "runtime.cursor",
      sync: frame.sync,
    });
  });

  it("replays bounded shells globally and scopes detail invalidations and commentary", () => {
    const sequencer = new RuntimeSequencer({ runtimeGeneration: GENERATION });
    const shell = sequencer.commit(() => ({
      type: "conversation.shell.updated",
      conversation: conversationShell(CONVERSATION_B),
      runs: [],
    })).event;
    const commentary = sequencer.commit(() => ({
      type: "agent.commentary.persisted",
      message: {
        id: "commentary",
        conversationId: CONVERSATION_B,
        turnId: "turn",
        role: "assistant",
        content: "Private operational commentary.",
        attachments: [],
        createdAt: "2026-07-30T12:00:01.000Z",
      },
    })).event;
    const invalidated = sequencer.commit(() => ({
      type: "conversation.detail.invalidated",
      conversationId: CONVERSATION_B,
    })).event;

    expect(runtimeMutationScope(shell.event)).toEqual({ kind: "shell" });
    expect(runtimeMutationScope(commentary.event)).toEqual({
      kind: "conversation-detail",
      conversationId: CONVERSATION_B,
    });
    expect(runtimeMutationScope(invalidated.event)).toEqual({
      kind: "conversation-detail",
      conversationId: CONVERSATION_B,
    });
    expect(projectRuntimeFrame(shell, {
      conversationIds: [CONVERSATION_A],
    })).toBe(shell);
    expect(projectRuntimeFrame(commentary, {
      conversationIds: [CONVERSATION_A],
    })).toEqual({
      type: "runtime.cursor",
      sync: commentary.sync,
    });
    expect(projectRuntimeFrame(invalidated, {
      conversationIds: [CONVERSATION_A],
    })).toEqual({
      type: "runtime.cursor",
      sync: invalidated.sync,
    });
  });

  it("projects detail events to both bounded split subscriptions", () => {
    const sequencer = new RuntimeSequencer({ runtimeGeneration: GENERATION });
    const alpha = sequencer.commit(
      () => detailEvent(CONVERSATION_A, "alpha"),
    ).event;
    const beta = sequencer.commit(
      () => detailEvent(CONVERSATION_B, "beta"),
    ).event;
    const subscription = {
      conversationIds: [CONVERSATION_A, CONVERSATION_B],
    };

    expect(projectRuntimeFrame(alpha, subscription)).toBe(alpha);
    expect(projectRuntimeFrame(beta, subscription)).toBe(beta);
  });

  it("keeps provider maintenance global without disturbing detail cursors", () => {
    const sequencer = new RuntimeSequencer({ runtimeGeneration: GENERATION });
    sequencer.commit(() => detailEvent(CONVERSATION_A, "visible detail"));
    const maintenance = sequencer.commit(() => ({
      type: "provider.maintenance.operation",
      operation: {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        providerId: "codex",
        status: "running",
        startedAt: "2026-07-27T12:00:00.000Z",
        finishedAt: null,
        beforeVersion: "0.1.0",
        afterVersion: null,
        targetVersion: "0.2.0",
        message: "Updating provider.",
        output: null,
        outputTruncated: false,
      },
    })).event;
    sequencer.commit(() => detailEvent(CONVERSATION_B, "private detail"));

    expect(runtimeMutationScope(maintenance.event)).toEqual({ kind: "shell" });
    const replay = sequencer.replay(
      GENERATION,
      0,
      { conversationIds: [CONVERSATION_A] },
    );
    expect(replay.kind).toBe("replay");
    if (replay.kind !== "replay") return;
    expect(replay.frames.map(({ type }) => type)).toEqual([
      "runtime.event",
      "runtime.event",
      "runtime.cursor",
    ]);
    expect(replay.frames.map(({ sync }) => sync.latestSequence)).toEqual([
      1,
      2,
      3,
    ]);
    expect(JSON.stringify(replay.frames)).not.toContain("private detail");
  });

  it("parses only bounded same-path resume parameters", () => {
    const path = "/runtime/token";
    expect(parseRuntimeResumeRequest(path, path)).toEqual({ kind: "none" });
    expect(parseRuntimeResumeRequest(
      `${path}?runtimeGeneration=${GENERATION}&afterSequence=42&conversationId=${CONVERSATION_A}&conversationId=${CONVERSATION_B}`,
      path,
    )).toEqual({
      kind: "resume",
      runtimeGeneration: GENERATION,
      afterSequence: 42,
      conversationIds: [CONVERSATION_A, CONVERSATION_B],
    });
    expect(parseRuntimeResumeRequest(
      `${path}?runtimeGeneration=${GENERATION}&afterSequence=42&conversationId=${CONVERSATION_A}&conversationId=${CONVERSATION_B}&conversationId=cccccccc-cccc-4ccc-8ccc-cccccccccccc&conversationId=dddddddd-dddd-4ddd-8ddd-dddddddddddd&conversationId=eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee&conversationId=ffffffff-ffff-4fff-8fff-ffffffffffff&conversationId=12121212-1212-4212-8212-121212121212&conversationId=34343434-3434-4434-8434-343434343434&conversationId=56565656-5656-4656-8656-565656565656`,
      path,
    )).toEqual({ kind: "invalid" });
    expect(parseRuntimeResumeRequest(`${path}?afterSequence=1`, path)).toEqual({ kind: "invalid" });
    expect(parseRuntimeResumeRequest(`${path}?runtimeGeneration=${GENERATION}&afterSequence=-1`, path))
      .toEqual({ kind: "invalid" });
    expect(parseRuntimeResumeRequest(`${path}?runtimeGeneration=${GENERATION}&afterSequence=1&extra=x`, path))
      .toEqual({ kind: "invalid" });
  });

  it.each([
    "&conversationOwner=unknown",
    "&conversationOwner=tertiary&conversationOwner=tertiary",
    "&conversationOwner=tertiary&conversationOwner=quaternary",
    "&conversationOwner=primary&conversationId=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  ])("rejects mismatched or unauthorized reconnect owner pairs: %s", (owners) => {
    const path = "/runtime/token";
    expect(parseRuntimeResumeRequest(
      `${path}?runtimeGeneration=${GENERATION}&afterSequence=0&conversationId=${CONVERSATION_A}${owners}`,
      path,
    )).toEqual({ kind: "invalid" });
  });

  it("rejects duplicate reconnect owners even with distinct valid conversations", () => {
    const path = "/runtime/token";
    expect(parseRuntimeResumeRequest(
      `${path}?runtimeGeneration=${GENERATION}&afterSequence=0&conversationId=${CONVERSATION_A}&conversationOwner=tertiary&conversationId=${CONVERSATION_B}&conversationOwner=tertiary`,
      path,
    )).toEqual({ kind: "invalid" });
  });
});

describe("watcher event scoping", () => {
  const LINK = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const watcherEvents: RuntimeMutationEvent[] = [
    { type: "watcher.link.removed", linkId: LINK },
    {
      type: "watcher.live", linkId: LINK, watcherConversationId: CONVERSATION_B, turnId: "turn",
      phase: "reading", label: "Read src/a.ts", at: "2030-01-01T00:00:00.000Z",
    },
  ];

  it("publishes watcher events in shell scope to every subscription", () => {
    const sequencer = new RuntimeSequencer({ runtimeGeneration: GENERATION });
    for (const event of watcherEvents) {
      expect(runtimeMutationScope(event)).toEqual({ kind: "shell" });
      const frame = sequencer.commit(() => event).event;
      expect(projectRuntimeFrame(frame, { conversationIds: [] })).toBe(frame);
    }
    const replay = sequencer.replay(GENERATION, 0, { conversationIds: [CONVERSATION_A] });
    expect(replay.kind === "replay" ? replay.frames.map((frame) => frame.type) : []).toEqual(["runtime.event", "runtime.event"]);
  });
});
