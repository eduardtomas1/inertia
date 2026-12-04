import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type {
  AgentActivity,
  AgentReasoning,
  AgentTurn,
  ChatMessage,
  CheckpointSummary,
} from "../../src/shared/contracts";
import { providerNativeBackendProfile, providerNativeModelSelection } from "../../src/shared/model-routing";
import {
  ResponseTimeline,
  turnGitArtifactCompletenessWarning,
  turnGitArtifactPatchAvailable,
} from "../../src/renderer/src/components/ResponseTimeline";
import { FollowUpRow } from "../../src/renderer/src/components/response-timeline/activity";
import { TurnMetadata } from "../../src/renderer/src/components/response-timeline/metadata";
import {
  activityNeedsAttention,
  buildResponseTimeline,
  buildTurnExecutionStream,
  buildTimelineMinimapMarkers,
  formatElapsed,
  resolveTimelineKeyboardIntent,
  isQuietSettledTurn,
  shouldFollowTimeline,
  shouldShowTimelineMinimap,
  shouldVirtualizeTimeline,
  stabilizeResponseTimeline,
  turnExecutionElapsedMs,
  updateResponseTimelineForActivityDelta,
  workSummaryLabel,
  type ResponseTurn,
  type TurnGitArtifactSummary,
} from "../../src/renderer/src/utils/responseTimeline";

const conversationId = "11111111-1111-4111-8111-111111111111";

function message(
  id: string,
  turnId: string | null,
  role: ChatMessage["role"],
  content: string,
  createdAt: string,
): ChatMessage {
  return { id, conversationId, turnId, role, content, attachments: [], createdAt };
}

function agentTurn(id: string, userMessageId: string, update: Partial<AgentTurn> = {}): AgentTurn {
  return {
    id,
    conversationId,
    runId: `run-${id}`,
    userMessageId,
    terminalAssistantMessageId: null,
    providerId: "codex",
    modelSelection: {
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      backendProfileDisplayName: "Codex App Server",
      modelId: "gpt-5.6",
      alias: "latest",
      reasoningEffort: "xhigh",
      contextWindowOverride: null,
      providerOptions: {},
      capabilities: [],
      backendConfigurationRevision: 3,
    },
    continuationIdentity: {
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      backendConfigurationRevision: 3,
      modelIdentity: "gpt-5.6",
      endpointIdentity: null,
    },
    harnessId: "codex-app-server",
    backendProfileId: "native:codex:app-server",
    model: "gpt-5.6",
    modelAlias: "latest",
    reasoningEffort: "xhigh",
    interactionMode: "build",
    accessMode: "auto-edit",
    providerSessionBefore: null,
    providerSessionAfter: "session-after",
    requestedAt: "2026-07-23T10:00:00.000Z",
    startedAt: "2026-07-23T10:00:05.000Z",
    completedAt: "2026-07-23T10:00:12.000Z",
    status: "completed",
    terminalReason: "provider-completed",
    checkpointId: null,
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: 3,
    association: "authoritative",
    createdAt: "2026-07-23T10:00:00.000Z",
    updatedAt: "2026-07-23T10:00:12.000Z",
    ...update,
  };
}

function activity(id: string, turnId: string | null, update: Partial<AgentActivity> = {}): AgentActivity {
  return {
    id,
    conversationId,
    runId: turnId ? `run-${turnId}` : "orphan-run",
    turnId,
    kind: "tool",
    title: "Read files",
    detail: null,
    status: "completed",
    createdAt: "2026-07-23T10:00:07.000Z",
    ...update,
  };
}

function timelineTurn(items: ReturnType<typeof buildResponseTimeline>, id: string): ResponseTurn {
  const item = items.find((candidate) => candidate.kind === "turn" && candidate.turn.id === id);
  expect(item?.kind).toBe("turn");
  if (item?.kind !== "turn") throw new Error(`Missing turn ${id}`);
  return item.turn;
}

function artifact(
  id: string,
  turnId: string,
  path: string,
  update: Partial<TurnGitArtifactSummary> = {},
): TurnGitArtifactSummary {
  return {
    id,
    turnId,
    conversationId,
    runId: `run-${turnId}`,
    repositoryIdentity: "a".repeat(64),
    worktreeIdentity: "b".repeat(64),
    branch: "main",
    beforeCheckpointId: null,
    beforeFingerprint: "c".repeat(64),
    afterFingerprint: "d".repeat(64),
    status: "ready",
    completeness: "complete",
    patchState: "available",
    patchDigest: "e".repeat(64),
    capturedAt: "2026-07-23T10:00:12.000Z",
    terminalAssistantMessageId: null,
    failureReason: null,
    insertions: 1,
    deletions: 0,
    files: [{
      path,
      previousPath: null,
      status: "M",
      insertions: 1,
      deletions: 0,
      binary: false,
      untracked: false,
      staged: false,
      unstaged: true,
      indexStatus: " ",
      worktreeStatus: "M",
    }],
    ...update,
  };
}

describe("authoritative response timeline", () => {
  it("uses explicit turn ownership for close timestamps and delayed old events", () => {
    const turn1 = agentTurn("turn-1", "user-1", {
      requestedAt: "2026-07-23T10:00:00.000Z",
      startedAt: "2026-07-23T10:00:00.002Z",
      completedAt: "2026-07-23T10:00:00.008Z",
    });
    const turn2 = agentTurn("turn-2", "user-2", {
      requestedAt: "2026-07-23T10:00:00.001Z",
      startedAt: "2026-07-23T10:00:00.003Z",
      completedAt: "2026-07-23T10:00:00.009Z",
    });
    const timeline = buildResponseTimeline({
      turns: [turn2, turn1],
      messages: [
        message("user-1", "turn-1", "user", "First", turn1.requestedAt),
        message("user-2", "turn-2", "user", "Second", turn2.requestedAt),
        message("assistant-1", "turn-1", "assistant", "First done", "2026-07-23T10:00:00.008Z"),
        message("assistant-2", "turn-2", "assistant", "Second done", "2026-07-23T10:00:00.009Z"),
      ],
      activities: [
        activity("delayed-old", "turn-1", { createdAt: "2026-07-23T10:30:00.000Z" }),
        activity("new", "turn-2", { createdAt: "2026-07-23T10:00:00.004Z" }),
      ],
      reasonings: [],
      checkpoints: [],
    });

    expect(timeline.filter(({ kind }) => kind === "turn").map(({ id }) => id)).toEqual(["turn-1", "turn-2"]);
    expect(timelineTurn(timeline, "turn-1").activities.map(({ id }) => id)).toEqual(["delayed-old"]);
    expect(timelineTurn(timeline, "turn-2").activities.map(({ id }) => id)).toEqual(["new"]);
  });

  it("keeps multiple assistant messages and identifies only the persisted terminal answer", () => {
    const turn = agentTurn("turn-1", "user-1", { terminalAssistantMessageId: "assistant-final" });
    const timeline = buildResponseTimeline({
      turns: [turn],
      messages: [
        message("user-1", turn.id, "user", "Inspect this", turn.requestedAt),
        message("assistant-commentary-1", turn.id, "assistant", "I am checking.", "2026-07-23T10:00:06.000Z"),
        message("assistant-final", turn.id, "assistant", "Done.", "2026-07-23T10:00:10.000Z"),
        message("assistant-commentary-2", turn.id, "assistant", "One more detail.", "2026-07-23T10:00:11.000Z"),
      ],
      activities: [],
      reasonings: [],
      checkpoints: [],
    });
    const response = timelineTurn(timeline, turn.id);
    expect(response.assistantMessages.map(({ id }) => id)).toEqual([
      "assistant-commentary-1",
      "assistant-final",
      "assistant-commentary-2",
    ]);
    expect(response.commentaryMessages.map(({ id }) => id)).toEqual([
      "assistant-commentary-1",
      "assistant-commentary-2",
    ]);
    expect(response.terminalAssistantMessage?.id).toBe("assistant-final");
  });

  it("keeps parent follow-ups inside their authoritative turn and execution order", () => {
    const turn = agentTurn("turn-follow-up", "user-primary", {
      status: "running",
      completedAt: null,
    });
    const timeline = buildResponseTimeline({
      turns: [turn],
      messages: [
        message("user-primary", turn.id, "user", "Start the investigation.", "2026-07-23T10:00:00.000Z"),
        message("commentary-before", turn.id, "assistant", "I found the relevant path.", "2026-07-23T10:00:02.000Z"),
        message("user-follow-up", turn.id, "user", "Please include the Windows path too.", "2026-07-23T10:00:04.000Z"),
        message("commentary-after", turn.id, "assistant", "I am checking both platforms.", "2026-07-23T10:00:06.000Z"),
      ],
      activities: [
        activity("call-before", turn.id, { createdAt: "2026-07-23T10:00:03.000Z" }),
        activity("call-after", turn.id, { createdAt: "2026-07-23T10:00:05.000Z" }),
      ],
      reasonings: [],
      checkpoints: [],
    });
    const response = timelineTurn(timeline, turn.id);
    const compatibility = timeline.find(({ kind }) => kind === "compatibility");

    expect(response.followUpMessages.map(({ id }) => id)).toEqual(["user-follow-up"]);
    expect(compatibility).toBeUndefined();
    expect(buildTurnExecutionStream(response).map((entry) => (
      entry.kind === "activity-group" ? entry.activities[0]?.id : entry.id
    ))).toEqual([
      "commentary-before",
      "call-before",
      "user-follow-up",
      "call-after",
      "commentary-after",
    ]);
  });

  it("keeps a settled follow-up exchange visible with the earlier answer presented as an answer", () => {
    const turn = agentTurn("turn-exchange", "user-exchange", { terminalAssistantMessageId: "reply" });
    const messages = [
      message("user-exchange", turn.id, "user", "Fix the parser.", "2026-07-23T10:00:00.000Z"),
      message("note", turn.id, "assistant", "Reading the parser.", "2026-07-23T10:00:01.000Z"),
      message("earlier-answer", turn.id, "assistant", "The parser is fixed.", "2026-07-23T10:00:03.000Z"),
      message("follow-up", turn.id, "user", "Also rename the file.", "2026-07-23T10:00:04.000Z"),
      message("reply", turn.id, "assistant", "Renamed it.", "2026-07-23T10:00:06.000Z"),
    ];
    const activities = [
      activity("read", turn.id, { createdAt: "2026-07-23T10:00:02.000Z" }),
      activity("rename", turn.id, { kind: "command", title: "mv a b", createdAt: "2026-07-23T10:00:05.000Z" }),
    ];
    const response = timelineTurn(buildResponseTimeline({
      turns: [turn], messages, activities, reasonings: [], checkpoints: [],
    }), turn.id);

    expect(isQuietSettledTurn(response, false)).toBe(false);
    expect(buildTurnExecutionStream(response).flatMap((entry) =>
      entry.kind === "commentary" ? [`${entry.id}:${entry.answer === true ? "answer" : "commentary"}`] : []))
      .toEqual(["note:commentary", "earlier-answer:answer"]);

    const html = renderToStaticMarkup(createElement(ResponseTimeline, {
      turns: [turn],
      messages,
      activities,
      reasonings: [],
      plans: [],
      checkpoints: [],
      projectRoot: "/workspace",
      projectId: "project-1",
      conversationId,
      streamingText: "",
      streamingReasoning: "",
      approvals: [],
      inputRequests: [],
      showTimestamps: false,
      showThinking: false,
      defaultCodeWrap: false,
      autoCollapseWorkLog: true,
      showChangedFileSummaries: false,
      checkpointRestoreDisabled: false,
      onRespondToApproval: async () => undefined,
      onRespondToInput: async () => undefined,
      onRevertCheckpoint: () => undefined,
      onOpenTurnDiff: () => undefined,
      onCompareTurnArtifacts: () => undefined,
      onOpenTurnFile: () => undefined,
      onStop: () => undefined,
    }));
    const detailsEnd = html.indexOf('id="turn-fold-turn-exchange"');
    const earlierAnswer = html.indexOf("The parser is fixed.");
    expect(detailsEnd).toBeGreaterThan(0);
    const followUp = html.indexOf('data-follow-up-message-id="follow-up"');
    const finalAnswer = html.indexOf('data-turn-layer="final-answer"');
    expect(html).not.toContain("Reading the parser.");
    expect(html).toContain('class="turn-commentary-row is-answer"');
    expect(earlierAnswer).toBeGreaterThan(detailsEnd);
    expect(followUp).toBeGreaterThan(earlierAnswer);
    expect(finalAnswer).toBeGreaterThan(followUp);
  });

  it("renders accepted follow-up images with the shared sent-media treatment", () => {
    const followUp: ChatMessage = {
      ...message(
        "user-follow-up-image",
        "turn-follow-up-image",
        "user",
        "Inspect this reference too",
        "2026-07-23T10:00:06.000Z",
      ),
      attachments: [{
        id: "attachment-follow-up",
        name: "follow-up.png",
        path: "attachment-follow-up",
        mimeType: "image/png",
        size: 512,
      }],
    };
    const html = renderToStaticMarkup(createElement(FollowUpRow, {
      entry: {
        kind: "follow-up",
        id: followUp.id,
        createdAt: followUp.createdAt,
        message: followUp,
      },
    }));

    expect(html).toContain('aria-label="Follow-up attachments"');
    expect(html).toContain("follow-up.png");
    expect(html).toContain('aria-label="Preview attachment follow-up.png"');
    expect(html).toContain('class="sent-attachment-thumbnail"');
    expect(html).not.toContain("<img");
  });

  it("places context compaction where it happened and merges its adjacent provider records", () => {
    const turn = agentTurn("turn-compaction", "user-compaction", {
      status: "running",
      completedAt: null,
    });
    const status = (id: string, title: string, update: Partial<AgentActivity> = {}) =>
      activity(id, turn.id, { kind: "status", title, ...update });
    const response = timelineTurn(buildResponseTimeline({
      turns: [turn],
      messages: [
        message("user-compaction", turn.id, "user", "Keep going", "2026-07-23T10:00:00.000Z"),
      ],
      activities: [
        activity("call-before", turn.id, { createdAt: "2026-07-23T10:00:02.000Z" }),
        status("compacting", "Claude compacted context", { createdAt: "2026-07-23T10:00:03.000Z" }),
        status("boundary", "Claude compacted context", {
          detail: "Trigger: auto\nBefore: 173000 tokens\nAfter: 5690 tokens",
          createdAt: "2026-07-23T10:00:04.000Z",
        }),
        activity("call-after", turn.id, { createdAt: "2026-07-23T10:00:05.000Z" }),
        status("requesting", "Claude received a response", { createdAt: "2026-07-23T10:00:06.000Z" }),
        status("interrupted", "Interrupted · Context compaction", {
          status: "failed",
          createdAt: "2026-07-23T10:00:07.000Z",
        }),
      ],
      reasonings: [],
      checkpoints: [],
    }), turn.id);

    expect(buildTurnExecutionStream(response).map(({ kind }) => kind)).toEqual([
      "activity-group",
    ]);
    const stream = buildTurnExecutionStream(response, { includeCompactions: true });
    expect(stream.map((entry) => entry.kind === "commentary" || entry.kind === "follow-up" || entry.kind === "sent-message" || entry.kind === "secret-request"
      ? entry.kind
      : `${entry.kind}:${entry.activities.map(({ id }) => id).join("+")}`)).toEqual([
      "activity-group:call-before",
      "compaction:compacting+boundary",
      "activity-group:call-after+interrupted",
    ]);
  });

  it("keeps separate compaction episodes apart and ignores open-ended compaction notices", () => {
    const turn = agentTurn("turn-compaction-episodes", "user-compaction-episodes", {
      status: "running",
      completedAt: null,
    });
    const status = (id: string, title: string, update: Partial<AgentActivity> = {}) =>
      activity(id, turn.id, { kind: "status", title, ...update });
    const response = timelineTurn(buildResponseTimeline({
      turns: [turn],
      messages: [
        message("user-compaction-episodes", turn.id, "user", "Keep going", "2026-07-23T10:00:00.000Z"),
      ],
      activities: [
        status("first", "Claude compacted context", {
          detail: "Before: 180000 tokens\nAfter: 40000 tokens",
          createdAt: "2026-07-23T10:00:01.000Z",
        }),
        status("between", "Claude received a response", { createdAt: "2026-07-23T10:00:02.000Z" }),
        status("second", "Claude compacted context", {
          detail: "Before: 170000 tokens\nAfter: 38000 tokens",
          createdAt: "2026-07-23T10:00:03.000Z",
        }),
        status("third", "Cursor is compacting session context", {
          status: "running",
          createdAt: "2026-07-23T10:00:04.000Z",
        }),
        status("unknown", "Cursor reported a context compaction update", {
          detail: "Status: future_paused",
          createdAt: "2026-07-23T10:00:05.000Z",
        }),
        status("cancelled", "Cursor cancelled session context compaction", {
          createdAt: "2026-07-23T10:00:06.000Z",
        }),
      ],
      reasonings: [],
      checkpoints: [],
    }), turn.id);

    const stream = buildTurnExecutionStream(response, { includeCompactions: true });
    expect(stream.map((entry) => entry.kind === "commentary" || entry.kind === "follow-up" || entry.kind === "sent-message" || entry.kind === "secret-request"
      ? entry.kind
      : `${entry.kind}:${entry.activities.map(({ id }) => id).join("+")}`)).toEqual([
      "compaction:first",
      "compaction:second",
      "compaction:third",
      "activity-group:cancelled",
    ]);
  });

  it("groups only adjacent calls and preserves commentary between work phases", () => {
    const turn = agentTurn("turn-interleaved", "user-interleaved", {
      status: "running",
      completedAt: null,
    });
    const response = timelineTurn(buildResponseTimeline({
      turns: [turn],
      messages: [
        message("user-interleaved", turn.id, "user", "Investigate", "2026-07-23T10:00:00.000Z"),
        message("commentary-one", turn.id, "assistant", "I found the entry point.", "2026-07-23T10:00:02.000Z"),
        message("commentary-two", turn.id, "assistant", "The first check passed.", "2026-07-23T10:00:05.000Z"),
      ],
      activities: [
        activity("call-one", turn.id, { createdAt: "2026-07-23T10:00:03.000Z" }),
        activity("call-two", turn.id, { createdAt: "2026-07-23T10:00:04.000Z" }),
        activity("call-three", turn.id, { createdAt: "2026-07-23T10:00:06.000Z" }),
      ],
      reasonings: [],
      checkpoints: [],
    }), turn.id);

    const stream = buildTurnExecutionStream(response, { liveContent: "Preparing the answer." });
    expect(stream.map(({ kind }) => kind)).toEqual([
      "commentary",
      "activity-group",
      "commentary",
      "activity-group",
      "commentary",
    ]);
    expect(stream[1]).toMatchObject({
      kind: "activity-group",
      activities: [{ id: "call-one" }, { id: "call-two" }],
    });
    expect(stream[3]).toMatchObject({
      kind: "activity-group",
      activities: [{ id: "call-three" }],
    });
    expect(stream.at(-1)).toMatchObject({
      kind: "commentary",
      content: "Preparing the answer.",
      streaming: true,
    });
  });

  it("renders the terminal answer outside collapsed work while preserving exact historical configuration", () => {
    const turn = agentTurn("turn-1", "user-1", { terminalAssistantMessageId: "assistant-final" });
    const html = renderToStaticMarkup(createElement(ResponseTimeline, {
      turns: [turn],
      messages: [
        {
          ...message("user-1", turn.id, "user", "Build it", turn.requestedAt),
          attachments: [{
            id: "attachment-1",
            name: "reference.png",
            path: "/workspace/reference.png",
            mimeType: "image/png",
            size: 1_024,
          }],
        },
        message("assistant-commentary", turn.id, "assistant", "Working note", "2026-07-23T10:00:07.000Z"),
        message("assistant-final", turn.id, "assistant", "Terminal answer stays visible", "2026-07-23T10:00:11.000Z"),
      ],
      activities: [activity("tool", turn.id)],
      reasonings: [],
      plans: [],
      checkpoints: [],
      gitArtifacts: [artifact("artifact-1", turn.id, "src/history.ts")],
      projectRoot: "/workspace",
      projectId: "project-1",
      conversationId,
      streamingText: "",
      streamingReasoning: "",
      approvals: [],
      inputRequests: [],
      showTimestamps: false,
      showThinking: true,
      defaultCodeWrap: false,
      autoCollapseWorkLog: true,
      showChangedFileSummaries: true,
      checkpointRestoreDisabled: false,
      onRespondToApproval: async () => undefined,
      onRespondToInput: async () => undefined,
      onRevertCheckpoint: () => undefined,
      onOpenTurnDiff: () => undefined,
      onCompareTurnArtifacts: () => undefined,
      onOpenTurnFile: () => undefined,
      onStop: () => undefined,
    }));

    expect(html).toContain('data-terminal-answer-id="assistant-final"');
    expect(html).toContain('data-turn-request-context="turn-1"');
    expect(html).toContain('data-turn-layer="user-request"');
    expect(html).toContain('data-turn-layer="agent-execution"');
    expect(html).toContain('data-turn-layer="final-answer"');
    expect(html).toContain('data-turn-layer="supporting-ledger"');
    expect(html).toContain('data-answer-phase="persisted"');
    expect(html).toContain("reference.png");
    expect(html).toContain("Run details");
    expect(html).toContain("Terminal answer stays visible");
    expect(html).not.toContain("Working note");
    expect(html).not.toContain("<dt>Harness ID</dt>");
    expect(html).toContain("Changed by this turn");
    expect(html).toContain("Open exact turn diff");
    expect(html).toContain("src/history.ts");
    expect(html.indexOf('data-turn-layer="agent-execution"'))
      .toBeGreaterThan(html.indexOf('data-turn-layer="user-request"'));
    expect(html.indexOf('data-turn-layer="final-answer"'))
      .toBeGreaterThan(html.indexOf('data-turn-layer="agent-execution"'));
    expect(html.indexOf('data-turn-layer="supporting-ledger"'))
      .toBeGreaterThan(html.indexOf('data-turn-layer="final-answer"'));
  });

  it("interleaves commentary with adjacent call groups, a bounded live window, and secondary work in Details", () => {
    const turn = agentTurn("turn-active-rail", "user-active-rail", {
      status: "running",
      completedAt: null,
    });
    const at = (seconds: number) => `2026-07-23T10:00:${String(seconds).padStart(2, "0")}.000Z`;
    const html = renderToStaticMarkup(createElement(ResponseTimeline, {
      turns: [turn],
      messages: [
        message("user-active-rail", turn.id, "user", "Build the rail", turn.requestedAt),
        message("commentary-active-rail", turn.id, "assistant", "Checking the existing presentation.", at(2)),
      ],
      activities: [
        activity("old-running", turn.id, { title: "Inspect package", status: "running", createdAt: at(1) }),
        activity("recent-read", turn.id, { title: "Read source", status: "running", createdAt: at(2) }),
        activity("older-duplicate", turn.id, { kind: "command", title: "Run tests", status: "running", createdAt: at(3) }),
        activity("recent-edit", turn.id, { kind: "file", title: "Edit layer", status: "running", createdAt: at(4) }),
        activity("completed-command", turn.id, { kind: "command", title: "Completed command", createdAt: at(5) }),
        activity("neutral-status", turn.id, { kind: "status", title: "Provider heartbeat", status: "running", createdAt: at(6) }),
        activity("failed-command", turn.id, { kind: "command", title: "Build failed", status: "failed", createdAt: at(7) }),
        activity("warning", turn.id, { kind: "status", title: "Unsupported option skipped", createdAt: at(8) }),
        activity("recent-command", turn.id, { kind: "command", title: "Run tests", status: "running", createdAt: at(9) }),
      ],
      reasonings: [{
        id: "reasoning-active-rail",
        conversationId,
        runId: turn.runId,
        turnId: turn.id,
        content: "Private working summary",
        status: "running",
        createdAt: at(2),
      }],
      plans: [{
        conversationId,
        runId: turn.runId,
        turnId: turn.id,
        explanation: "Keep the live surface quiet",
        steps: [{ step: "Render recent work", status: "inProgress" }],
      }],
      checkpoints: [],
      projectRoot: "/workspace",
      projectId: "project-1",
      conversationId,
      streamingText: "",
      streamingReasoning: "",
      approvals: [],
      inputRequests: [],
      showTimestamps: false,
      showThinking: true,
      defaultCodeWrap: false,
      autoCollapseWorkLog: true,
      showChangedFileSummaries: false,
      checkpointRestoreDisabled: true,
      onRespondToApproval: async () => undefined,
      onRespondToInput: async () => undefined,
      onRevertCheckpoint: () => undefined,
      onOpenTurnDiff: () => undefined,
      onCompareTurnArtifacts: () => undefined,
      onOpenTurnFile: () => undefined,
      onStop: () => undefined,
    }));

    expect(html).toContain("turn-execution-rail is-live");
    expect(html).toContain("Codex · Codex App Server is running a command");
    expect(html.match(/Codex · Codex App Server is running a command/g))
      .toHaveLength(2);
    expect(html).toContain('<strong class="visually-hidden">Codex · Codex App Server is running a command</strong>');
    expect(html).toMatch(/<p class="turn-working-live-line" aria-hidden="true" data-live-phase="command"><span>Codex · Codex App Server is running a command<\/span>/u);
    expect(html).toContain('<span class="turn-working-heading" aria-hidden="true">Working for</span>');
    expect(html).toContain('data-active-work-region=""');
    expect(html).toContain('data-active-work-state="running"');
    expect(html).toContain('data-active-agent-phase="command"');
    expect(html).toContain('data-work-identity-source="persisted-model-selection"');
    expect(html).not.toContain("turn-stop-action");
    expect(html).not.toContain('aria-label="Stop Codex · Codex App Server run"');
    expect(html.match(/data-activity-group=/g)).toHaveLength(2);
    expect(html).toContain(
      'aria-label="Ran 4 commands, made 1 edit and 1 other action, 1 failed, 1 warning"',
    );
    expect(html).toContain('data-activity-group-state="live"');
    // Running calls remain visible even after falling outside the recent four.
    expect(html.match(/data-folded="false"/g)).toHaveLength(7);
    expect(html).not.toContain('data-folded="true"');
    const text = html.replace(/<[^>]+>/gu, "");
    expect(text).toContain("Read source");
    expect(text).toContain("Inspect package");
    expect(text).toContain("Checking the existing presentation.");
    expect(text.indexOf("Inspect package")).toBeLessThan(text.indexOf("Checking the existing presentation."));
    expect(text.indexOf("Checking the existing presentation.")).toBeLessThan(text.indexOf("Completed command"));
    expect(text.indexOf("Completed command")).toBeLessThan(text.indexOf("Build failed"));
    expect(text.indexOf("Build failed")).toBeLessThan(text.indexOf("Unsupported option skipped"));
    expect(text.indexOf("Unsupported option skipped"))
      .toBeLessThan(text.lastIndexOf("Run tests"));

    const detailsStart = html.indexOf('class="turn-work-details"');
    const detailsEnd = html.indexOf("</details>", detailsStart);
    const details = html.slice(detailsStart, detailsEnd);
    expect(html).toContain('aria-expanded="false"');
    expect(details).not.toContain("Provider heartbeat");
    expect(details).not.toContain("Private working summary");
    expect(details).not.toContain("Keep the live surface quiet");
    expect(details).not.toContain("Checking the existing presentation.");

    const failedIndex = html.indexOf("Build failed");
    const warningIndex = html.indexOf("Unsupported option skipped");
    expect(failedIndex).toBeLessThan(detailsStart);
    expect(warningIndex).toBeLessThan(detailsStart);
    expect(html.match(/data-activity-visibility="important"/g)).toHaveLength(2);
  });

  it("hides expected non-Git artifacts while preserving real capture failures", () => {
    const turn = agentTurn("turn-no-git", "user-no-git", {
      terminalAssistantMessageId: "assistant-no-git",
    });
    const renderArtifact = (gitArtifact: TurnGitArtifactSummary) => renderToStaticMarkup(
      createElement(ResponseTimeline, {
        turns: [turn],
        messages: [
          message("user-no-git", turn.id, "user", "Answer this", turn.requestedAt),
          message("assistant-no-git", turn.id, "assistant", "Done", turn.completedAt!),
        ],
        activities: [],
        reasonings: [],
        plans: [],
        checkpoints: [],
        gitArtifacts: [gitArtifact],
        projectRoot: "/workspace",
        projectId: "project-1",
        conversationId,
        streamingText: "",
        streamingReasoning: "",
        approvals: [],
        inputRequests: [],
        showTimestamps: false,
        showThinking: false,
        defaultCodeWrap: false,
        autoCollapseWorkLog: true,
        showChangedFileSummaries: true,
        checkpointRestoreDisabled: false,
        onRespondToApproval: async () => undefined,
        onRespondToInput: async () => undefined,
        onRevertCheckpoint: () => undefined,
        onOpenTurnDiff: () => undefined,
        onCompareTurnArtifacts: () => undefined,
        onOpenTurnFile: () => undefined,
        onStop: () => undefined,
      }),
    );
    const unavailable = {
      status: "unavailable" as const,
      completeness: "unavailable" as const,
      repositoryIdentity: null,
      worktreeIdentity: null,
      branch: null,
      patchState: "none" as const,
      patchDigest: null,
      capturedAt: null,
      files: [],
      insertions: 0,
      deletions: 0,
    };

    const nonGitHtml = renderArtifact(artifact("artifact-no-git", turn.id, "", {
      ...unavailable,
      failureReason: "This workspace is not a Git repository.",
      absenceReason: "not-repository",
    }));
    expect(nonGitHtml).toContain('aria-label="Final answer actions and run metadata"');
    expect(nonGitHtml).not.toContain("Turn changes unavailable");
    expect(nonGitHtml).not.toContain("This workspace is not a Git repository.");
    expect(nonGitHtml).not.toContain("<dt>Artifact completeness</dt>");

    const pendingHtml = renderArtifact(artifact("artifact-pending", turn.id, "", {
      status: "pending",
      completeness: "partial",
      afterFingerprint: null,
      patchState: "none",
      patchDigest: null,
      capturedAt: null,
      terminalAssistantMessageId: "assistant-no-git",
      files: [],
      insertions: 0,
      deletions: 0,
    }));
    expect(pendingHtml).toContain("Capturing changes…");
    expect(pendingHtml).not.toContain("Git history will appear here when ready.");
    expect(pendingHtml).not.toContain("is working");
    expect(pendingHtml).not.toContain(">Stop</span></button>");

    const untypedLegacyTextHtml = renderArtifact(artifact(
      "artifact-untyped-no-git-text",
      turn.id,
      "",
      {
        ...unavailable,
        failureReason: "This workspace is not a Git repository.",
        absenceReason: null,
      },
    ));
    expect(untypedLegacyTextHtml).toContain("Turn changes unavailable");

    const failedCaptureHtml = renderArtifact(artifact("artifact-failed", turn.id, "", {
      ...unavailable,
      failureReason: "The repository snapshot could not be captured.",
    }));
    expect(failedCaptureHtml).toContain("Turn changes unavailable");
    expect(failedCaptureHtml).toContain("The repository snapshot could not be captured.");

    const unchangedArtifact = artifact("artifact-unchanged", turn.id, "", {
      files: [],
      insertions: 0,
      deletions: 0,
    });
    const unchangedHtml = renderArtifact(unchangedArtifact);
    expect(unchangedHtml).toContain('aria-label="Final answer actions and run metadata"');
    expect(unchangedHtml).not.toContain("Changed by this turn");
    expect(unchangedHtml).not.toContain("files changed");
    expect(unchangedHtml).not.toContain("No file changes");

    const unchangedTurn = timelineTurn(buildResponseTimeline({
      turns: [turn],
      messages: [
        message("user-no-git", turn.id, "user", "Answer this", turn.requestedAt),
        message("assistant-no-git", turn.id, "assistant", "Done", turn.completedAt!),
      ],
      activities: [],
      reasonings: [],
      checkpoints: [],
      gitArtifacts: [unchangedArtifact],
    }), turn.id);
    const runDetailsHtml = renderToStaticMarkup(createElement(TurnMetadata, {
      turn: unchangedTurn,
      terminalAnswer: unchangedTurn.terminalAssistantMessage,
      showTimestamp: false,
    }));
    expect(runDetailsHtml).toContain('aria-expanded="false"');
    expect(runDetailsHtml).not.toContain("No file changes");
  });

  it("renders changed files as a quiet disclosure with exact actions and completeness context", () => {
    const turn = agentTurn("turn-files", "user-files", {
      terminalAssistantMessageId: "assistant-files",
    });
    const firstFile = artifact("artifact-files", turn.id, "src/history.ts").files[0]!;
    const gitArtifact = artifact("artifact-files", turn.id, firstFile.path, {
      status: "partial",
      completeness: "truncated",
      patchState: "truncated",
      failureReason: "The diff for this turn was too large to keep in full. The file list is complete.",
      insertions: 84,
      deletions: 21,
      files: [
        { ...firstFile, status: "modified", insertions: 64, deletions: 9 },
        {
          ...firstFile,
          path: "src/OrderService.java",
          status: "added",
          insertions: 20,
          deletions: 12,
        },
      ],
    });
    const html = renderToStaticMarkup(createElement(ResponseTimeline, {
      turns: [turn],
      messages: [
        message("user-files", turn.id, "user", "Change the files", turn.requestedAt),
        message("assistant-files", turn.id, "assistant", "Changed.", turn.completedAt!),
      ],
      activities: [],
      reasonings: [],
      plans: [],
      checkpoints: [],
      gitArtifacts: [gitArtifact],
      projectRoot: "/workspace",
      projectId: "project-1",
      conversationId,
      streamingText: "",
      streamingReasoning: "",
      approvals: [],
      inputRequests: [],
      showTimestamps: false,
      showThinking: false,
      defaultCodeWrap: false,
      autoCollapseWorkLog: true,
      showChangedFileSummaries: true,
      checkpointRestoreDisabled: false,
      onRespondToApproval: async () => undefined,
      onRespondToInput: async () => undefined,
      onRevertCheckpoint: () => undefined,
      onOpenTurnDiff: () => undefined,
      onCompareTurnArtifacts: () => undefined,
      onOpenTurnFile: () => undefined,
      onStop: () => undefined,
    }));

    expect(html).toContain('class="turn-changed-files"');
    expect(html).toContain('aria-label="Changed by this turn"');
    expect(html).toContain('data-expanded="true"');
    expect(html).toContain('class="turn-changed-files-disclosure" aria-expanded="true"');
    expect(html).toContain('<strong>2 files changed</strong><small><span class="turn-changed-files-insertions">+84</span> <span class="turn-changed-files-deletions">−21</span><span class="turn-changed-files-branch"> · main</span></small>');
    expect(html).toContain("<span>Review</span>");
    expect(html).toContain('class="turn-changed-files-list"');
    expect(html).toContain('+64</span> <span class="turn-changed-files-deletions">−9</span><span class="visually-hidden"> · modified</span>');
    expect(html).toContain('+20</span> <span class="turn-changed-files-deletions">−12</span><span class="visually-hidden"> · added</span>');
    expect(html).toContain('data-language-family="java"');
    expect(html).not.toMatch(/<span[^>]*\btitle="[^"]*"[^>]*role="listitem"/u);
    expect(html).toContain("Open exact turn diff");
    expect(html).toContain('aria-label="Open src/history.ts"');
    expect(html).toContain("The diff for this turn was too large to keep in full. The file list is complete.");
    expect(html).not.toContain("Show ");
    expect(html.indexOf("2 files changed")).toBeLessThan(html.indexOf('aria-label="Final answer actions and run metadata"'));

    const expired = {
      ...gitArtifact,
      failureReason: null,
      completeness: "complete" as const,
      patchState: "expired" as const,
    };
    expect(turnGitArtifactPatchAvailable(expired)).toBe(false);
    expect(turnGitArtifactCompletenessWarning(expired)).toBe(
      "The diff for this turn is no longer kept. The file list is still here.",
    );
    expect(turnGitArtifactCompletenessWarning({
      ...expired,
      completeness: "partial",
    })).toBe(
      "Only some of this turn's changes were recorded. The diff for this turn is no longer kept. The file list is still here.",
    );
    expect(turnGitArtifactPatchAvailable({
      ...expired,
      patchState: "truncated",
    })).toBe(true);
  });

  it("offers comparison with the nearest earlier compatible worktree", () => {
    const turns = [
      agentTurn("turn-1", "user-1"),
      agentTurn("turn-2", "user-2"),
      agentTurn("turn-3", "user-3"),
    ];
    const first = artifact("artifact-1", turns[0]!.id, "src/first.ts");
    const unrelated = artifact("artifact-2", turns[1]!.id, "src/unrelated.ts", {
      repositoryIdentity: "f".repeat(64),
      worktreeIdentity: "e".repeat(64),
    });
    const compatible = artifact("artifact-3", turns[2]!.id, "src/latest.ts");
    const html = renderToStaticMarkup(createElement(ResponseTimeline, {
      turns,
      messages: turns.map((turn, index) => message(
        `user-${index + 1}`,
        turn.id,
        "user",
        `Request ${index + 1}`,
        turn.requestedAt,
      )),
      activities: [],
      reasonings: [],
      plans: [],
      checkpoints: [],
      gitArtifacts: [first, unrelated, compatible],
      projectRoot: "/workspace",
      projectId: "project-1",
      conversationId,
      streamingText: "",
      streamingReasoning: "",
      approvals: [],
      inputRequests: [],
      showTimestamps: false,
      showThinking: false,
      defaultCodeWrap: false,
      autoCollapseWorkLog: true,
      showChangedFileSummaries: true,
      checkpointRestoreDisabled: false,
      onRespondToApproval: async () => undefined,
      onRespondToInput: async () => undefined,
      onRevertCheckpoint: () => undefined,
      onOpenTurnDiff: () => undefined,
      onCompareTurnArtifacts: () => undefined,
      onOpenTurnFile: () => undefined,
      onStop: () => undefined,
    }));

    expect(html.match(/aria-label="More changed-file actions"/gu)).toHaveLength(1);
    expect(html.indexOf('aria-label="More changed-file actions"')).toBeGreaterThan(html.indexOf('data-turn-git-artifact-id="artifact-3"'));
    expect(html).not.toContain("Compare with previous turn");
  });

  it("labels a historical Kimi turn from its persisted selection", () => {
    const turn = agentTurn("turn-kimi", "user-kimi", {
      providerId: "claude",
      harnessId: "claude-agent-sdk",
      backendProfileId: "kimi:historical",
      model: "k3",
      modelAlias: null,
      reasoningEffort: "high",
      terminalAssistantMessageId: "assistant-kimi",
      modelSelection: {
        harnessId: "claude-agent-sdk",
        backendProfileId: "kimi:historical",
        backendProfileDisplayName: "Kimi",
        modelId: "k3",
        alias: null,
        reasoningEffort: "high",
        contextWindowOverride: 1_048_576,
        providerOptions: {},
        capabilities: [],
        backendConfigurationRevision: 7,
      },
      continuationIdentity: {
        harnessId: "claude-agent-sdk",
        backendProfileId: "kimi:historical",
        backendConfigurationRevision: 7,
        modelIdentity: "k3",
        endpointIdentity: "kimi-code:anthropic-messages-v1",
      },
      configurationRevision: 7,
    });
    const previous = agentTurn("turn-codex", "user-codex", {
      terminalAssistantMessageId: "assistant-codex",
    });
    const html = renderToStaticMarkup(createElement(ResponseTimeline, {
      turns: [previous, turn],
      messages: [
        message("user-codex", previous.id, "user", "Start with Codex", previous.requestedAt),
        message("assistant-codex", previous.id, "assistant", "Codex answer", previous.completedAt!),
        message("user-kimi", turn.id, "user", "Use Kimi", turn.requestedAt),
        message("assistant-kimi", turn.id, "assistant", "Kimi answer", turn.completedAt!),
      ],
      activities: [],
      reasonings: [],
      plans: [],
      checkpoints: [],
      projectRoot: "/workspace",
      projectId: "project-1",
      conversationId,
      streamingText: "",
      streamingReasoning: "",
      approvals: [],
      inputRequests: [],
      showTimestamps: false,
      showThinking: false,
      defaultCodeWrap: false,
      autoCollapseWorkLog: true,
      showChangedFileSummaries: false,
      checkpointRestoreDisabled: false,
      onRespondToApproval: async () => undefined,
      onRespondToInput: async () => undefined,
      onRevertCheckpoint: () => undefined,
      onOpenTurnDiff: () => undefined,
      onCompareTurnArtifacts: () => undefined,
      onOpenTurnFile: () => undefined,
      onStop: () => undefined,
    }));

    expect(html).toContain('data-final-answer-identity="historical-model-selection">Claude · Kimi · K3</span>');
    expect(html.match(/data-final-answer-identity=/gu)).toHaveLength(1);
    expect(html.indexOf("data-final-answer-identity")).toBeGreaterThan(html.indexOf("Codex answer"));
    expect(html).toContain('<span class="visually-hidden">Run details</span>');
    expect(html).not.toContain("Claude harness ·");
  });

  it("keeps answer actions quiet and exposes persisted technical metadata through an accessible Run details disclosure", () => {
    const turn = agentTurn("turn-footer", "user-footer", {
      harnessId: "legacy-harness-projection",
      backendProfileId: "legacy-backend-projection",
      model: "legacy-model-projection",
      reasoningEffort: "legacy-reasoning-projection",
      providerSessionBefore: "provider-session-before-secret",
      providerSessionAfter: "provider-session-after-secret",
      configurationRevision: 987,
      terminalAssistantMessageId: "assistant-footer",
      modelSelection: {
        harnessId: "vendor-harness-v2",
        backendProfileId: "custom:acme",
        backendProfileDisplayName: "Acme Gateway",
        modelId: "acme/code-pro",
        alias: "Code Pro",
        reasoningEffort: "medium",
        contextWindowOverride: null,
        providerOptions: {},
        capabilities: [],
        backendConfigurationRevision: 42,
      },
    });
    const gitArtifact = artifact("artifact-footer", turn.id, "src/footer.ts", {
      status: "partial",
      completeness: "partial",
      patchState: "available",
    });
    const html = renderToStaticMarkup(createElement(ResponseTimeline, {
      turns: [turn],
      messages: [
        message("user-footer", turn.id, "user", "Polish the footer", turn.requestedAt),
        message("assistant-footer", turn.id, "assistant", "Footer complete.", turn.completedAt!),
      ],
      activities: [],
      reasonings: [],
      plans: [],
      checkpoints: [],
      gitArtifacts: [gitArtifact],
      projectRoot: "/workspace",
      projectId: "project-1",
      conversationId,
      streamingText: "",
      streamingReasoning: "",
      approvals: [],
      inputRequests: [],
      showTimestamps: true,
      showThinking: false,
      defaultCodeWrap: false,
      autoCollapseWorkLog: true,
      showChangedFileSummaries: true,
      checkpointRestoreDisabled: false,
      onRespondToApproval: async () => undefined,
      onRespondToInput: async () => undefined,
      onRevertCheckpoint: () => undefined,
      onOpenTurnDiff: () => undefined,
      onCompareTurnArtifacts: () => undefined,
      onOpenTurnFile: () => undefined,
      onStop: () => undefined,
    }));

    const footerStart = html.indexOf('aria-label="Final answer actions and run metadata"');
    const primaryEnd = html.indexOf("</div>", footerStart);
    const detailsEnd = html.indexOf("</footer>", primaryEnd);
    const footerPrimary = html.slice(footerStart, primaryEnd);
    const runDetails = html.slice(primaryEnd, detailsEnd);

    expect(footerStart).toBeGreaterThan(html.indexOf("Footer complete."));
    expect(html.indexOf("1 file changed")).toBeLessThan(footerStart);
    expect(html.indexOf("1 file changed")).toBeGreaterThan(html.indexOf('data-turn-layer="supporting-ledger"'));
    expect(footerPrimary).toContain('aria-label="Copy final answer"');
    expect(footerPrimary).toContain(`dateTime="${turn.completedAt}"`);
    expect(footerPrimary).not.toContain(">Completed</span>");
    expect(footerPrimary).toContain('class="turn-duration" data-turn-status="completed">Worked for 7s</span>');
    expect(footerPrimary).toContain('aria-expanded="false"');
    expect(footerPrimary).toContain('aria-controls="turn-run-details-turn-footer"');
    expect(footerPrimary).toContain('<span class="visually-hidden">Run details</span>');
    expect(footerPrimary).not.toContain("vendor-harness-v2");
    expect(runDetails).toContain(
      'id="turn-run-details-turn-footer" aria-labelledby="turn-run-details-turn-footer-label" hidden=""',
    );
    expect(runDetails).not.toContain("<dt>");
    expect(html).not.toContain("provider-session-before-secret");
    expect(html).not.toContain("provider-session-after-secret");
    expect(html).not.toContain("legacy-harness-projection");
    expect(html).not.toContain("legacy-backend-projection");
    expect(html).not.toContain("legacy-model-projection");
    expect(html).not.toContain("legacy-reasoning-projection");
    expect(html).not.toContain(">987<");
    expect(html).not.toContain(">42<");
  });

  it("keeps completed timing and configuration immutable after unrelated conversation mutation and activity", () => {
    const turn = agentTurn("turn-1", "user-1");
    const base = {
      turns: [turn],
      messages: [message("user-1", turn.id, "user", "Run it", turn.requestedAt)],
      activities: [],
      reasonings: [],
      checkpoints: [],
    };
    const first = timelineTurn(buildResponseTimeline(base), turn.id);
    const mutatedConversation = {
      title: "Renamed later",
      archivedAt: "2030-01-01T00:00:00.000Z",
      model: "future-model",
      updatedAt: "2030-01-01T00:00:00.000Z",
    };
    const second = timelineTurn(buildResponseTimeline({
      ...base,
      activities: [activity("later-orphan", null, { createdAt: mutatedConversation.updatedAt })],
    }), turn.id);

    expect(second.completedAt).toBe(first.completedAt);
    expect(second.agentTurn.model).toBe("gpt-5.6");
    expect(second.agentTurn.harnessId).toBe("codex-app-server");
    expect(second.activities).toEqual([]);
  });

  it("says a turn stopped at its usage limit instead of calling it a failure", () => {
    const failed = (usageLimited: boolean) => {
      const turn = { ...agentTurn("limited", "limited-user", { status: "failed" }), ...(usageLimited ? { usageLimited: true as const } : {}) };
      return timelineTurn(buildResponseTimeline({
        turns: [turn],
        messages: [message("limited-user", turn.id, "user", "Run it", turn.requestedAt)],
        activities: [],
        reasonings: [],
        checkpoints: [],
      }), turn.id);
    };
    expect(workSummaryLabel(failed(true))).toBe("Usage limit reached after 7s");
    expect(workSummaryLabel(failed(false))).toBe("Failed after 7s");
    const unstarted = { ...failed(true), startedAt: null };
    expect(workSummaryLabel(unstarted)).toBe("Usage limit reached");
  });

  it("excludes persisted system suspend time from completed work duration", () => {
    const turn = {
      ...agentTurn("turn-1", "user-1"),
      suspendedDurationMs: 5_000,
    };
    const response = timelineTurn(buildResponseTimeline({
      turns: [turn],
      messages: [message("user-1", turn.id, "user", "Run it", turn.requestedAt)],
      activities: [],
      reasonings: [],
      checkpoints: [],
    }), turn.id);

    expect(turnExecutionElapsedMs(response)).toBe(2_000);
  });

  it("renders plans only for their explicit owning turn and quarantines nullable legacy plans", () => {
    const first = agentTurn("first", "first-user");
    const second = agentTurn("second", "second-user");
    const secondPlan = {
      conversationId,
      runId: second.runId,
      turnId: second.id,
      explanation: "Second turn plan",
      steps: [{ step: "Implement", status: "inProgress" as const }],
    };
    const legacyPlan = {
      conversationId,
      runId: "legacy-run",
      turnId: null,
      explanation: "Unowned legacy plan",
      steps: [],
    };
    const timeline = buildResponseTimeline({
      turns: [first, second],
      messages: [
        message("first-user", first.id, "user", "First", first.requestedAt),
        message("second-user", second.id, "user", "Second", second.requestedAt),
      ],
      activities: [],
      reasonings: [],
      plans: [secondPlan, legacyPlan],
      checkpoints: [],
    });

    expect(timelineTurn(timeline, first.id).plans).toEqual([]);
    expect(timelineTurn(timeline, second.id).plans).toEqual([secondPlan]);
    const compatibility = timeline.find(({ kind }) => kind === "compatibility");
    expect(compatibility?.kind).toBe("compatibility");
    if (compatibility?.kind === "compatibility") {
      expect(compatibility.compatibility.plans).toEqual([legacyPlan]);
    }
  });

  it("leaves a plan whose turn is on an older history page out of the compatibility section", () => {
    const latest = agentTurn("latest", "latest-user");
    const olderPagePlan = {
      conversationId,
      runId: "older-run",
      turnId: "older-turn",
      explanation: "Plan from an older page",
      steps: [{ step: "Implement", status: "completed" as const }],
    };
    const legacyPlan = {
      conversationId,
      runId: "legacy-run",
      turnId: null,
      explanation: "Unowned legacy plan",
      steps: [],
    };
    const input = {
      turns: [latest],
      messages: [message("latest-user", latest.id, "user", "Latest", latest.requestedAt)],
      activities: [],
      reasonings: [],
      checkpoints: [],
    };

    const paged = buildResponseTimeline({ ...input, plans: [olderPagePlan] });
    expect(paged.map(({ kind }) => kind)).toEqual(["turn"]);
    expect(timelineTurn(paged, latest.id).plans).toEqual([]);

    const legacy = buildResponseTimeline({ ...input, plans: [olderPagePlan, legacyPlan] });
    expect(legacy[0]?.kind).toBe("compatibility");
    if (legacy[0]?.kind === "compatibility") {
      expect(legacy[0].compatibility.plans).toEqual([legacyPlan]);
    }
  });

  it("keeps the plan of a loaded turn that could not be built in the compatibility section", () => {
    const authoritative = agentTurn("authoritative", "authoritative-user");
    const malformed = agentTurn("malformed", "missing-user");
    const malformedPlan = {
      conversationId,
      runId: malformed.runId,
      turnId: malformed.id,
      explanation: "Plan of a malformed turn",
      steps: [],
    };
    const timeline = buildResponseTimeline({
      turns: [authoritative, malformed],
      messages: [message("authoritative-user", authoritative.id, "user", "Request", authoritative.requestedAt)],
      activities: [],
      reasonings: [],
      plans: [malformedPlan],
      checkpoints: [],
    });

    expect(timeline[0]?.kind).toBe("compatibility");
    if (timeline[0]?.kind === "compatibility") {
      expect(timeline[0].compatibility.plans).toEqual([malformedPlan]);
    }
  });

  it("quarantines inferred turns and every unowned record in one compatibility section", () => {
    const authoritative = agentTurn("authoritative", "authoritative-user");
    const inferred = agentTurn("inferred", "inferred-user", { association: "inferred" });
    const malformed = agentTurn("malformed", "missing-user");
    const orphanReasoning: AgentReasoning = {
      id: "orphan-reasoning",
      conversationId,
      runId: "legacy-run",
      turnId: null,
      content: "Recovered reasoning",
      status: "completed",
      createdAt: "2026-07-23T10:00:07.000Z",
    };
    const timeline = buildResponseTimeline({
      turns: [authoritative, inferred, malformed],
      messages: [
        message("authoritative-user", authoritative.id, "user", "New request", authoritative.requestedAt),
        message("inferred-user", inferred.id, "user", "Old request", inferred.requestedAt),
        message("orphan-assistant", null, "assistant", "Unowned answer", "2026-07-23T10:00:06.000Z"),
      ],
      activities: [activity("orphan-activity", null)],
      reasonings: [orphanReasoning],
      checkpoints: [],
    });

    expect(timeline).toHaveLength(2);
    expect(timeline[0]?.kind).toBe("compatibility");
    if (timeline[0]?.kind !== "compatibility") return;
    expect(timeline[0].compatibility.inferredTurns.map(({ id }) => id)).toEqual(["inferred"]);
    expect(timeline[0].compatibility.malformedTurns.map(({ id }) => id)).toEqual(["malformed"]);
    expect(timeline[0].compatibility.messages.map(({ id }) => id)).toEqual(["orphan-assistant"]);
    expect(timeline[0].compatibility.activities.map(({ id }) => id)).toEqual(["orphan-activity"]);
    expect(timeline[0].compatibility.reasonings.map(({ id }) => id)).toEqual(["orphan-reasoning"]);
    expect(timeline[1]).toMatchObject({ kind: "turn", id: "authoritative" });
  });

  it("accepts only exact turn-owned Git artifacts and never current workspace changes", () => {
    const oldTurn = agentTurn("old", "old-user");
    const newTurn = agentTurn("new", "new-user");
    const timeline = buildResponseTimeline({
      turns: [oldTurn, newTurn],
      messages: [
        message("old-user", oldTurn.id, "user", "Old", oldTurn.requestedAt),
        message("new-user", newTurn.id, "user", "New", newTurn.requestedAt),
      ],
      activities: [],
      reasonings: [],
      checkpoints: [],
      gitArtifacts: [artifact("old-artifact", oldTurn.id, "historical.ts")],
    });

    expect(timelineTurn(timeline, oldTurn.id).gitArtifact?.files[0]?.path).toBe("historical.ts");
    expect(timelineTurn(timeline, newTurn.id).gitArtifact).toBeNull();
  });

  it("never folds failures or important warnings into the successful work row", () => {
    const warning = activity("warning", "turn", { kind: "status", title: "Unsupported interaction was skipped" });
    const failure = activity("failure", "turn", { kind: "error", title: "Command failed", status: "failed" });
    const success = activity("success", "turn");
    const turn = agentTurn("turn", "user", { status: "failed" });
    const timeline = buildResponseTimeline({
      turns: [turn],
      messages: [message("user", turn.id, "user", "Try it", turn.requestedAt)],
      activities: [success, warning, failure],
      reasonings: [],
      checkpoints: [],
    });
    const response = timelineTurn(timeline, turn.id);
    expect(response.foldableActivities.map(({ id }) => id)).toEqual(["success"]);
    expect(response.importantActivities.map(({ id }) => id)).toEqual(["failure", "warning"]);
    expect(activityNeedsAttention(warning)).toBe(true);
  });

  it("keeps the missing checkpoint notice out of the turn's work", () => {
    const notice = activity("checkpoint", "turn", {
      kind: "status",
      title: "No checkpoint for this turn",
      detail: "Skipped: the checkpoint operation timed out.",
    });
    const success = activity("success", "turn");
    const turn = agentTurn("turn", "user");
    const timeline = buildResponseTimeline({
      turns: [turn],
      messages: [message("user", turn.id, "user", "Try it", turn.requestedAt)],
      activities: [notice, success],
      reasonings: [],
      checkpoints: [],
    });
    const response = timelineTurn(timeline, turn.id);
    expect(response.checkpointUnavailableReason)
      .toBe("Skipped: the checkpoint operation timed out.");
    expect(response.activities.map(({ id }) => id)).toEqual(["success"]);
    expect(response.foldableActivities.map(({ id }) => id)).toEqual(["success"]);
    expect(response.importantActivities).toEqual([]);
  });

  it("associates checkpoints only through explicit turn identity, never turn index", () => {
    const turn = agentTurn("turn", "user");
    const checkpoint: CheckpointSummary = {
      id: "checkpoint",
      conversationId,
      turnId: null,
      ref: "refs/checkpoint",
      label: "Misleading ordinal",
      turnIndex: 1,
      filesChanged: 0,
      insertions: 0,
      deletions: 0,
      createdAt: "2026-07-23T09:59:00.000Z",
    };
    const timeline = buildResponseTimeline({
      turns: [turn],
      messages: [message("user", turn.id, "user", "Try it", turn.requestedAt)],
      activities: [],
      reasonings: [],
      checkpoints: [checkpoint],
    });
    expect(timelineTurn(timeline, turn.id).checkpoint).toBeNull();
    expect(timeline[0]?.kind).toBe("compatibility");
  });

  it("keeps recovery checkpoints attributed to a turn on that turn, oldest first", () => {
    const own: CheckpointSummary = {
      id: "own",
      conversationId,
      turnId: "turn",
      ref: "refs/own",
      label: "Turn 1",
      turnIndex: 1,
      filesChanged: 1,
      insertions: 1,
      deletions: 0,
      createdAt: "2026-07-23T10:00:00.000Z",
    };
    const later = { ...own, id: "later", ref: "refs/later", label: "Before checkpoint restore", createdAt: "2026-07-23T10:05:00.000Z" };
    const earlier = { ...own, id: "earlier", ref: "refs/earlier", label: "Before file restore", createdAt: "2026-07-23T10:02:00.000Z" };
    const foreign = { ...own, id: "foreign", conversationId: "22222222-2222-4222-8222-222222222222" };
    const turn = agentTurn("turn", "user", { checkpointId: own.id });
    const timeline = buildResponseTimeline({
      turns: [turn],
      messages: [message("user", turn.id, "user", "Try it", turn.requestedAt)],
      activities: [],
      reasonings: [],
      checkpoints: [later, own, earlier, foreign],
    });
    const response = timelineTurn(timeline, turn.id);
    expect(response.checkpoint).toBe(own);
    expect(response.extraCheckpoints).toEqual([earlier, later]);
    expect(timeline.some(({ kind }) => kind === "compatibility")).toBe(false);
  });

  it("reuses settled row objects while allowing the active turn to advance", () => {
    const settled = agentTurn("settled", "settled-user", {
      requestedAt: "2026-07-23T09:00:00.000Z",
    });
    const active = agentTurn("active", "active-user", {
      requestedAt: "2026-07-23T10:00:00.000Z",
      completedAt: null,
      status: "running",
    });
    const settledRequest = message("settled-user", settled.id, "user", "Settled", settled.requestedAt);
    const activeRequest = message("active-user", active.id, "user", "Active", active.requestedAt);
    const firstBuilt = buildResponseTimeline({
      turns: [settled, active],
      messages: [settledRequest, activeRequest],
      activities: [],
      reasonings: [],
      checkpoints: [],
    });
    const first = stabilizeResponseTimeline(firstBuilt, []);
    const repeated = stabilizeResponseTimeline(buildResponseTimeline({
      turns: [settled, active],
      messages: [settledRequest, activeRequest],
      activities: [],
      reasonings: [],
      checkpoints: [],
    }), first);
    expect(repeated).toBe(first);

    const advancedActive = { ...active, updatedAt: "2026-07-23T10:00:01.000Z" };
    const activeAnswer = message(
      "active-answer",
      active.id,
      "assistant",
      "Streaming persistence advanced",
      advancedActive.updatedAt,
    );
    const advanced = stabilizeResponseTimeline(buildResponseTimeline({
      turns: [settled, advancedActive],
      messages: [settledRequest, activeRequest, activeAnswer],
      activities: [],
      reasonings: [],
      checkpoints: [],
    }), first);

    expect(advanced).not.toBe(first);
    expect(advanced.find(({ id }) => id === settled.id)).toBe(first.find(({ id }) => id === settled.id));
    expect(advanced.find(({ id }) => id === active.id)).not.toBe(first.find(({ id }) => id === active.id));
    expect(timelineTurn(advanced, active.id).assistantMessages).toEqual([activeAnswer]);
  });

  it("bounds the minimap and exposes deterministic keyboard navigation", () => {
    const turns = Array.from({ length: 120 }, (_, index) => {
      const turn = agentTurn(`turn-${String(index).padStart(3, "0")}`, `user-${index}`, {
        requestedAt: new Date(Date.parse("2026-07-23T10:00:00.000Z") + index * 1_000).toISOString(),
      });
      return timelineTurn(buildResponseTimeline({
        turns: [turn],
        messages: [message(
          `user-${index}`,
          turn.id,
          "user",
          `Request ${index} with a stable label`,
          turn.requestedAt,
        )],
        activities: [],
        reasonings: [],
        checkpoints: [],
      }), turn.id);
    });
    const markers = buildTimelineMinimapMarkers(turns);
    expect(markers).toHaveLength(40);
    expect(markers[0]).toMatchObject({
      index: 0,
      id: "turn-000",
      label: "Request 0 with a stable label",
    });
    expect(markers.at(-1)).toMatchObject({ index: 119, id: "turn-119" });
    expect(shouldVirtualizeTimeline(9)).toBe(false);
    expect(shouldVirtualizeTimeline(10)).toBe(true);
    expect(shouldShowTimelineMinimap(120, 47)).toBe(false);
    expect(shouldShowTimelineMinimap(120, 48)).toBe(true);

    const keyboard = (key: string, update: Partial<KeyboardEvent> = {}) => ({
      key,
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...update,
    });
    expect(resolveTimelineKeyboardIntent(keyboard("ArrowDown"), 12, 120))
      .toEqual({ index: 13, target: "turn" });
    expect(resolveTimelineKeyboardIntent(keyboard("ArrowUp"), 0, 120))
      .toEqual({ index: 0, target: "turn" });
    expect(resolveTimelineKeyboardIntent(keyboard("Home"), 12, 120))
      .toEqual({ index: 12, target: "request" });
    expect(resolveTimelineKeyboardIntent(keyboard("End"), 12, 120))
      .toEqual({ index: 12, target: "final" });
    expect(resolveTimelineKeyboardIntent(keyboard("g"), 12, 120))
      .toEqual({ index: 12, target: "artifact" });
    expect(resolveTimelineKeyboardIntent(keyboard("ArrowDown", { altKey: false }), 12, 120))
      .toBeNull();
  });

  it("follows only near the bottom and formats bounded elapsed labels", () => {
    expect(shouldFollowTimeline(Number.NaN, 500, 2_000)).toBe(true);
    expect(formatElapsed(42_000)).toBe("42s");
    expect(formatElapsed(125_000)).toBe("2m 5s");
    expect(formatElapsed(3_720_000)).toBe("1h 2m");
    expect(formatElapsed(190_900, true)).toBe("3m 10s");
    expect(formatElapsed(42_900, true)).toBe("42s");
  });
});

describe("provider handoff divider", () => {
  const claudeSelection = providerNativeModelSelection({ providerId: "claude", modelId: "claude-sonnet" });
  const codexBackend = providerNativeBackendProfile("codex");

  function handoffTurns(): { turns: AgentTurn[]; messages: ChatMessage[] } {
    const first = agentTurn("turn-a", "user-a", {
      providerId: "claude",
      modelSelection: claudeSelection,
      model: "claude-sonnet",
      modelAlias: null,
      requestedAt: "2026-07-23T10:00:00.000Z",
    });
    const second = agentTurn("turn-b", "user-b", {
      providerId: "claude",
      modelSelection: claudeSelection,
      model: "claude-sonnet",
      modelAlias: null,
      requestedAt: "2026-07-23T10:01:00.000Z",
    });
    const third = agentTurn("turn-c", "user-c", {
      modelSelection: {
        ...agentTurn("x", "y").modelSelection,
        backendProfileId: codexBackend.id,
        backendProfileDisplayName: codexBackend.displayName,
      },
      requestedAt: "2026-07-23T10:02:00.000Z",
      continuationReasonCode: "harness-changed",
      sessionRecovery: { restoredMessageCount: 4, omittedMessageCount: 1 },
    });
    const fourth = agentTurn("turn-d", "user-d", {
      model: "",
      modelAlias: null,
      modelSelection: { ...agentTurn("x", "y").modelSelection, modelId: "gpt-fallback" },
      requestedAt: "2026-07-23T10:03:00.000Z",
    });
    const turns = [fourth, second, third, first];
    return {
      turns,
      messages: turns.map((turn) => message(turn.userMessageId, turn.id, "user", turn.id, turn.requestedAt)),
    };
  }

  it("derives one divider immediately before each turn that changed provider", () => {
    const timeline = buildResponseTimeline({ ...handoffTurns(), activities: [], reasonings: [], checkpoints: [] });

    expect(timeline.map(({ id }) => id)).toEqual(["turn-a", "turn-b", "handoff:turn-c", "turn-c", "turn-d"]);
    const handoff = timeline[2];
    expect(handoff?.kind).toBe("handoff");
    if (handoff?.kind !== "handoff") throw new Error("Expected the handoff item.");
    expect(handoff.handoff).toEqual({
      turnId: "turn-c",
      requestedAt: "2026-07-23T10:02:00.000Z",
      from: { providerId: "claude", backend: null, model: "claude-sonnet" },
      to: { providerId: "codex", backend: null, model: "latest" },
      sessionRecovery: { restoredMessageCount: 4, omittedMessageCount: 1 },
    });
    expect(timeline.flatMap((item) => item.kind === "turn" && item.turn.providerChanged ? [item.id] : []))
      .toEqual(["turn-c"]);
  });

  it("keeps the provider change on a turn rebuilt from an activity update", () => {
    const base = { ...handoffTurns(), activities: [] as AgentActivity[], reasonings: [], checkpoints: [] };
    const previous = buildResponseTimeline(base);
    const next = updateResponseTimelineForActivityDelta(
      { ...base, activities: [activity("live", "turn-c")] },
      base.activities,
      previous,
    );
    expect(next).not.toBeNull();
    expect(timelineTurn(next!, "turn-c")).toMatchObject({ providerChanged: true, activities: [{ id: "live" }] });
    expect(next!.map(({ id }) => id)).toEqual(previous.map(({ id }) => id));
  });

  it("adds no divider for a chat that stays on one provider or has a single turn", () => {
    const { turns, messages } = handoffTurns();
    const sameProvider = turns.filter(({ providerId }) => providerId === "codex");
    expect(buildResponseTimeline({ turns: sameProvider, messages, activities: [], reasonings: [], checkpoints: [] })
      .some(({ kind }) => kind === "handoff")).toBe(false);
    expect(buildResponseTimeline({ turns: turns.slice(0, 1), messages, activities: [], reasonings: [], checkpoints: [] })
      .some(({ kind }) => kind === "handoff")).toBe(false);
  });

  it("prefers the model alias, falls back to the model id, omits the provider default, and keeps the divider identity across rebuilds", () => {
    const { turns, messages } = handoffTurns();
    const back = agentTurn("turn-e", "user-e", {
      providerId: "claude",
      modelSelection: { ...claudeSelection, modelId: "provider-default" },
      model: "provider-default",
      modelAlias: null,
      requestedAt: "2026-07-23T10:04:00.000Z",
    });
    const input = {
      turns: [...turns, back],
      messages: [...messages, message("user-e", back.id, "user", "Back", back.requestedAt)],
      activities: [],
      reasonings: [],
      checkpoints: [],
    };
    const first = stabilizeResponseTimeline(buildResponseTimeline(input), []);
    const handoffs = first.flatMap((item) => item.kind === "handoff" ? [item.handoff] : []);
    expect(handoffs.map(({ turnId, from, to }) => [turnId, from.model, to.model])).toEqual([
      ["turn-c", "claude-sonnet", "latest"],
      ["turn-e", "gpt-fallback", null],
    ]);
    const rebuilt = stabilizeResponseTimeline(buildResponseTimeline(input), first);
    expect(rebuilt).toBe(first);
  });
});
