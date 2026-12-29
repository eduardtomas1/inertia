import { describe, expect, it } from "vitest";

import {
  responseTimelineArticleLabel,
  sameTurnTimelineProps,
  type ResponseTimelineProps,
} from "../../src/renderer/src/components/ResponseTimeline";
import type {
  AgentActivity,
  AgentApprovalRequest,
  AgentInputRequest,
  AgentTurn,
  ChatMessage,
  SubagentTrace,
  TurnGitArtifact,
} from "../../src/shared/contracts";
import { virtualWindowCoversViewport } from "../../src/renderer/src/components/response-timeline/useViewportSyncedVirtualizer";
import { taskTrace } from "./background-task-fixtures";
import {
  buildResponseTimeline,
  buildTimelineMinimapMarkers,
  estimateTimelineItemRenderWeight,
  estimateTimelineRowSize,
  isTurnGitArtifactWithoutChanges,
  shouldAdjustTimelineScrollPosition,
  shouldFollowTimeline,
  shouldShowTurnGitArtifactSummary,
  shouldVirtualizeTimeline,
  stabilizeResponseTimeline,
  updateResponseTimelineForActivityDelta,
  type ResponseTimelineItem,
  type ResponseTurn,
} from "../../src/renderer/src/utils/responseTimeline";
import {
  createTimelineMinimapSelector,
  estimateCompletedTurnSpacing,
  groupSubagentsByTurn,
  readerScrollReachesLatest,
  subagentEstimateSignature,
} from "../../src/renderer/src/utils/response-timeline/virtualization";

const conversationId = "22222222-2222-4222-8222-222222222222";
const requestedAt = "2026-07-26T10:00:00.000Z";
const startedAt = "2026-07-26T10:00:01.000Z";
const completedAt = "2026-07-26T10:00:04.000Z";

function agentTurn(
  id: string,
  status: AgentTurn["status"] = "completed",
  terminalAssistantMessageId: string | null = `${id}-answer`,
): AgentTurn {
  return {
    id,
    conversationId,
    runId: `${id}-run`,
    userMessageId: `${id}-request`,
    terminalAssistantMessageId,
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
      backendConfigurationRevision: 1,
    },
    continuationIdentity: {
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      backendConfigurationRevision: 1,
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
    requestedAt,
    startedAt,
    completedAt: status === "running" || status === "waiting-for-approval" || status === "waiting-for-input"
      ? null
      : completedAt,
    status,
    terminalReason: status === "completed" ? "provider-completed" : null,
    checkpointId: null,
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: 1,
    association: "authoritative",
    createdAt: requestedAt,
    updatedAt: completedAt,
  };
}

function message(
  id: string,
  turnId: string,
  role: ChatMessage["role"],
  content: string,
): ChatMessage {
  return {
    id,
    conversationId,
    turnId,
    role,
    content,
    attachments: [],
    createdAt: role === "user" ? requestedAt : completedAt,
  };
}

function activity(
  id: string,
  turnId: string,
  update: Partial<AgentActivity> = {},
): AgentActivity {
  return {
    id,
    conversationId,
    runId: `${turnId}-run`,
    turnId,
    kind: "tool",
    title: "Read a source file",
    detail: null,
    status: "completed",
    createdAt: completedAt,
    ...update,
  };
}

function artifact(turnId: string, fileCount: number): TurnGitArtifact {
  return {
    id: `${turnId}-artifact`,
    turnId,
    conversationId,
    runId: `${turnId}-run`,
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
    capturedAt: completedAt,
    terminalAssistantMessageId: `${turnId}-answer`,
    failureReason: null,
    insertions: fileCount,
    deletions: 0,
    files: Array.from({ length: fileCount }, (_, index) => ({
      path: `src/file-${index}.ts`,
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
    })),
  };
}

function approval(turnId: string): AgentApprovalRequest {
  return {
    id: `${turnId}-approval`,
    providerId: "codex",
    conversationId,
    runId: `${turnId}-run`,
    turnId,
    kind: "command",
    title: "Approve the verification command",
    detail: null,
    command: "npm run typecheck\nnpm run test",
    cwd: "/workspace/inertia",
    reason: "The command needs supervised execution.",
    networkScope: null,
    permissionRoots: [],
    availableDecisions: ["approve", "deny", "cancel"],
  };
}

function inputRequest(turnId: string): AgentInputRequest {
  return {
    id: `${turnId}-input`,
    providerId: "codex",
    conversationId,
    runId: `${turnId}-run`,
    turnId,
    autoResolutionMs: null,
    questions: [{
      id: "question-1",
      header: "Direction",
      question: "Which implementation should be used for the long-history fixture?",
      isOther: true,
      isSecret: false,
      allowMultiple: false,
      options: [
        { id: "quiet", label: "Quiet ledger", description: "Keep successful operational work collapsed." },
        { id: "expanded", label: "Expanded", description: "Show the complete work history." },
      ],
    }],
  };
}

function buildItem({
  id,
  request = "Please fix this.",
  answer = "Done.",
  status = "completed",
  activities = [],
  commentary = [],
  approvals = [],
  inputRequests = [],
  gitArtifact,
}: {
  id: string;
  request?: string;
  answer?: string;
  status?: AgentTurn["status"];
  activities?: AgentActivity[];
  commentary?: string[];
  approvals?: AgentApprovalRequest[];
  inputRequests?: AgentInputRequest[];
  gitArtifact?: TurnGitArtifact;
}): ResponseTimelineItem {
  const terminalAnswerId = answer ? `${id}-answer` : null;
  const turn = agentTurn(id, status, terminalAnswerId);
  const timeline = buildResponseTimeline({
    turns: [turn],
    messages: [
      message(`${id}-request`, id, "user", request),
      ...commentary.map((content, index) =>
        message(`${id}-commentary-${index}`, id, "assistant", content)),
      ...(answer ? [message(`${id}-answer`, id, "assistant", answer)] : []),
    ],
    activities,
    reasonings: [],
    approvals,
    inputRequests,
    checkpoints: [],
    gitArtifacts: gitArtifact ? [gitArtifact] : [],
  });
  const item = timeline.find((candidate) => candidate.kind === "turn");
  if (!item) throw new Error(`Missing timeline item ${id}`);
  return item;
}

function responseTurns(items: ResponseTimelineItem[]): ResponseTurn[] {
  return items.flatMap((item) => item.kind === "turn" ? [item.turn] : []);
}

function observeIndexedReads<T>(values: T[]): {
  values: T[];
  readCount: () => number;
} {
  let reads = 0;
  return {
    values: new Proxy(values, {
      get(target, property, receiver) {
        if (
          typeof property === "string"
          && /^(?:0|[1-9]\d*)$/.test(property)
          && Number(property) < target.length
        ) reads += 1;
        return Reflect.get(target, property, receiver) as unknown;
      },
    }),
    readCount: () => reads,
  };
}

describe("quiet-ledger timeline virtualization estimates", () => {
  it("gives every virtualized feed article a stable request-derived name", () => {
    expect(responseTimelineArticleLabel(buildItem({
      id: "named",
      request: "  Preserve   focus\nacross the virtual window.  ",
    }))).toBe("Turn 1: Preserve focus across the virtual window.");
    expect(responseTimelineArticleLabel(buildItem({
      id: "bounded-name",
      request: "x".repeat(120),
    }))).toBe(`Turn 1: ${"x".repeat(95)}…`);
    expect(responseTimelineArticleLabel(buildItem({
      id: "empty-name",
      request: "  ",
    }))).toBe("Turn 1: Request");
  });

  it("names and sizes a provider handoff divider from its full description", () => {
    const handoff: ResponseTimelineItem = {
      kind: "handoff",
      id: "handoff:turn-b",
      handoff: {
        turnId: "turn-b",
        requestedAt,
        from: { providerId: "claude", backend: null, model: "claude-sonnet" },
        to: { providerId: "codex", backend: null, model: null },
        sessionRecovery: { restoredMessageCount: 1, omittedMessageCount: 0 },
      },
    };
    expect(responseTimelineArticleLabel(handoff))
      .toBe("Context handoff: Claude · claude-sonnet to Codex · 1 earlier message carried");
    expect(responseTimelineArticleLabel(handoff, { codex: "Team Codex" }))
      .toBe("Context handoff: Claude · claude-sonnet to Team Codex · 1 earlier message carried");
    expect(estimateTimelineRowSize(handoff)).toBeLessThan(estimateTimelineRowSize(buildItem({ id: "sized" })));
    expect(estimateTimelineItemRenderWeight(handoff)).toBe(1);
  });

  it("names and sizes the watcher note divider and keeps a check's digest out of the row estimate", () => {
    const forwarded = agentTurn("watcher-note-turn");
    const note = {
      linkId: "44444444-4444-4444-8444-444444444444",
      wakeId: "66666666-6666-4666-8666-000000000004",
      watcherConversationId: "33333333-3333-4333-8333-333333333333",
      preset: "scope-guard" as const,
      watcherLabel: "Team Codex fixture-model",
      delivery: "queue" as const,
    };
    const timeline = buildResponseTimeline({
      turns: [forwarded],
      messages: [
        { ...message("watcher-note-turn-request", "watcher-note-turn", "user", "Two call sites still use the old name."), watcherNote: note },
        message("watcher-note-turn-answer", "watcher-note-turn", "assistant", "Fixed both."),
      ],
      activities: [],
      reasonings: [],
      checkpoints: [],
    });
    expect(timeline.map(({ kind, id }) => `${kind}:${id}`))
      .toEqual(["watcher-note:watcher-note:watcher-note-turn", "turn:watcher-note-turn"]);
    const divider = timeline[0]!;
    expect(responseTimelineArticleLabel(divider)).toBe("Note from watcher · Scope guard · Team Codex fixture-model");
    expect(estimateTimelineRowSize(divider)).toBe(64);
    expect(estimateTimelineItemRenderWeight(divider)).toBe(1);
    expect(stabilizeResponseTimeline(buildResponseTimeline({
      turns: [forwarded],
      messages: timeline[1]!.kind === "turn"
        ? [timeline[1]!.turn.userMessage, timeline[1]!.turn.terminalAssistantMessage!]
        : [],
      activities: [],
      reasonings: [],
      checkpoints: [],
    }), timeline)).toBe(timeline);

    const digest = "Check 4 · digest line\n".repeat(600);
    const check = agentTurn("watcher-check-turn");
    const checkTimeline = buildResponseTimeline({
      turns: [check],
      messages: [
        message("watcher-check-turn-request", "watcher-check-turn", "user", digest),
        message("watcher-check-turn-answer", "watcher-check-turn", "assistant", "SILENT"),
      ],
      activities: [],
      reasonings: [],
      checkpoints: [],
      watcherWakes: [{
        wakeId: note.wakeId,
        turnId: "watcher-check-turn",
        sequence: 4,
        trigger: "activity",
        outcome: "silent",
        eventsCovered: 9,
        itemsTruncated: 0,
        itemsOmitted: 0,
        guardState: "clean",
      }],
    });
    const checkItem = checkTimeline[0]!;
    expect(checkItem.kind === "turn" && checkItem.turn.watcherWake?.sequence).toBe(4);
    expect(responseTimelineArticleLabel(checkItem)).toBe("Turn 1: Check 4 · 9 events");
    const plain = buildItem({ id: "plain-digest", request: digest, answer: "SILENT" });
    expect(estimateTimelineRowSize(checkItem)).toBeLessThan(estimateTimelineRowSize(plain));
    expect(estimateTimelineItemRenderWeight(checkItem)).toBeLessThan(estimateTimelineItemRenderWeight(plain));
    expect(buildTimelineMinimapMarkers([checkItem])[0]?.label)
      .toBe("Check 4 · 9 events");
  });

  it("retains the index through stream updates and redacts bounded previews", () => {
    const item = buildItem({
      id: "index", request: "Check password=sensitive and [docs](https://example.com/" + "a".repeat(1200) + ")",
      answer: "See https://dev:hidden@example.org and ghp_1234567890 " + "x".repeat(1000),
    });
    if (item.kind !== "turn") throw new Error("Missing turn");
    const select = createTimelineMinimapSelector();
    const first = select([item]);
    expect(first[0].label).toBe("Check [redacted] and docs");
    expect(first[0].summary).not.toMatch(/hidden|ghp_|1234567890/u);
    expect(first[0].summary).toHaveLength(240);
    expect(select([{ ...item, turn: { ...item.turn, toolCallCount: 9 } }])).toBe(first);
    const next = select([{ ...item, turn: { ...item.turn, terminalAssistantMessage: null } }]);
    expect(next).not.toBe(first);
    expect(next[0].summary).toBeNull();
  });

  it("sizes a flagged Duo judge brief as its compact card, not as the long prompt", () => {
    const prompt = "# Independent Duo comparison\n".repeat(600);
    const judge = agentTurn("duo-judge-turn");
    const [item] = buildResponseTimeline({
      turns: [judge],
      messages: [
        {
          ...message("duo-judge-turn-request", "duo-judge-turn", "user", prompt),
          duoComparison: {
            launchId: "launch-1",
            sides: [
              { conversationId: "side-a", providerId: "codex", title: "A", status: "completed", filesChanged: 1 },
              { conversationId: "side-b", providerId: "claude", title: "B", status: "completed", filesChanged: 2 },
            ],
          },
        },
        message("duo-judge-turn-answer", "duo-judge-turn", "assistant", "A is stronger."),
      ],
      activities: [],
      reasonings: [],
      checkpoints: [],
    });
    const plain = buildItem({ id: "duo-plain", request: prompt, answer: "A is stronger." });
    const flagged = estimateTimelineRowSize(item!);
    expect(flagged).toBeLessThan(estimateTimelineRowSize(plain));
    expect(flagged).toBeLessThan(estimateTimelineRowSize(buildItem({ id: "duo-short", answer: "A is stronger." })) + 136);
    expect(responseTimelineArticleLabel(item!)).toBe("Turn 1: Comparing A and B");
    expect(buildTimelineMinimapMarkers([item!])[0]?.label).toBe("Comparing A and B");
  });

  it("virtualizes short histories with bounded input scans when content is heavy", () => {
    const turns = Array.from({ length: 36 }, (_, index) =>
      agentTurn(`weighted-${index}`));
    const messages = turns.flatMap((turn, index) => {
      const commentaryCount = index < 29 ? 3 : 2;
      return [
        message(turn.userMessageId, turn.id, "user", `Request ${index}`),
        ...Array.from({ length: commentaryCount }, (_, commentaryIndex) =>
          message(
            `${turn.id}-commentary-${commentaryIndex}`,
            turn.id,
            "assistant",
            `Commentary ${index}.${commentaryIndex}`,
          )),
        message(turn.terminalAssistantMessageId!, turn.id, "assistant", `Answer ${index}`),
      ];
    });
    const activities = turns.flatMap((turn, turnIndex) =>
      Array.from({ length: 34 }, (_, activityIndex) =>
        activity(`weighted-${turnIndex}-${activityIndex}`, turn.id, {
          detail: "x".repeat(2_778),
        })));
    const observedTurns = observeIndexedReads(turns);
    const observedMessages = observeIndexedReads(messages);
    const observedActivities = observeIndexedReads(activities);
    const timeline = buildResponseTimeline({
      turns: observedTurns.values,
      messages: observedMessages.values,
      activities: observedActivities.values,
      reasonings: [],
      checkpoints: [],
    });
    const weight = timeline.reduce(
      (total, item) => total + estimateTimelineItemRenderWeight(item),
      0,
    );
    const inputRecordCount = turns.length + messages.length + activities.length;
    const indexedReads = observedTurns.readCount()
      + observedMessages.readCount()
      + observedActivities.readCount();

    expect(timeline).toHaveLength(36);
    expect(messages.filter(({ role }) => role === "assistant")).toHaveLength(137);
    expect(activities).toHaveLength(1_224);
    expect(activities.reduce(
      (total, entry) => total + (entry.detail?.length ?? 0),
      0,
    )).toBeGreaterThan(3_400_000);
    expect(shouldVirtualizeTimeline(timeline.length)).toBe(true);
    expect(weight).toBeGreaterThan(40);
    expect(shouldVirtualizeTimeline(timeline.length, weight)).toBe(true);
    expect(shouldVirtualizeTimeline(9, 9)).toBe(false);
    expect(shouldVirtualizeTimeline(9, 10)).toBe(false);
    expect(shouldVirtualizeTimeline(10, 10)).toBe(true);
    // Each collection may be indexed and grouped, then checked once for
    // compatibility history. This deterministic linear bound catches the
    // per-turn rescanning regression that the old wall-clock assertion was
    // intended to guard without depending on shared-runner scheduling.
    expect(indexedReads).toBeLessThanOrEqual(inputRecordCount * 3);
  });

  it("keeps compact answers compact and scales with structurally long Markdown", () => {
    const short = buildItem({ id: "short" });
    const longMarkdown = Array.from({ length: 36 }, (_, index) => [
      `## Section ${index + 1}`,
      "",
      "This paragraph explains a focused implementation detail with enough text to wrap naturally in the editorial answer column.",
      "",
      "- Preserve stable row identities",
      "- Measure rendered content",
      "- Keep the reader's scroll anchor",
      "",
      "```ts",
      `const section${index + 1} = "verified";`,
      "```",
    ].join("\n")).join("\n\n");
    const long = buildItem({ id: "long", answer: longMarkdown });

    const shortEstimate = estimateTimelineRowSize(short);
    const longEstimate = estimateTimelineRowSize(long);
    expect(shortEstimate).toBeLessThan(320);
    expect(longEstimate).toBeGreaterThan(shortEstimate * 8);
    expect(longEstimate).toBeLessThanOrEqual(12_400);
  });

  it("prices Markdown blocks by the rendered answer typography", () => {
    const lead = Array.from({ length: 8 }, (_, index) =>
      `Paragraph ${index} keeps this answer above the minimum row height.`).join("\n\n");
    const estimate = (body: string): number =>
      estimateTimelineRowSize(buildItem({ id: "typography", answer: `${lead}\n\n${body}` }));
    const list = (items: number): string =>
      Array.from({ length: items }, (_, index) => `- Item ${index}`).join("\n");
    const table = (rows: number): string => [
      "| File | Status |",
      "| --- | --- |",
      ...Array.from({ length: rows }, (_, index) => `| src/file-${index}.ts | modified |`),
    ].join("\n");
    const wrapped = (lines: number): string => "word ".repeat(18 * lines).trim();

    expect(estimate(wrapped(3)) - estimate(wrapped(1))).toBe(2 * 23);
    expect(estimate(list(6)) - estimate(list(1))).toBe(5 * (23 + 6));
    expect(estimate(table(5)) - estimate(table(1))).toBe(4 * 36);
    expect(estimate("# Heading") - estimate("## Heading")).toBe(30 - 24);
    expect(estimate("## Heading") - estimate("### Heading")).toBe(24 - 20);
  });

  it("estimates a settled follow-up exchange that stays visible outside the work details", () => {
    const exchange = (earlierAnswer: string): ResponseTimelineItem => {
      const turn = agentTurn("exchange", "completed", "exchange-answer");
      const at = (second: number) => `2026-07-26T10:00:0${second}.000Z`;
      const item = buildResponseTimeline({
        turns: [turn],
        messages: [
          { ...message("exchange-request", turn.id, "user", "Fix the parser."), createdAt: at(1) },
          { ...message("exchange-earlier", turn.id, "assistant", earlierAnswer), createdAt: at(2) },
          { ...message("exchange-follow-up", turn.id, "user", "Also rename the file."), createdAt: at(3) },
          { ...message("exchange-answer", turn.id, "assistant", "Renamed it."), createdAt: at(4) },
        ],
        activities: [],
        reasonings: [],
        checkpoints: [],
      }).find((candidate) => candidate.kind === "turn");
      if (!item) throw new Error("Missing exchange turn.");
      return item;
    };
    const longAnswer = Array.from({ length: 20 }, (_, index) =>
      `Paragraph ${index + 1} explains one part of the parser fix in enough words to wrap.`).join("\n\n");

    expect(estimateTimelineRowSize(exchange(longAnswer)) - estimateTimelineRowSize(exchange("Fixed.")))
      .toBeGreaterThan(400);
  });

  it("estimates a running follow-up bubble as its padding and text without a speaker line", () => {
    const running = (followUp: string | null): ResponseTimelineItem => {
      const turn = agentTurn("follow-up-bubble", "running", null);
      const at = (second: number) => `2026-07-26T10:00:0${second}.000Z`;
      const item = buildResponseTimeline({
        turns: [turn],
        messages: [
          { ...message("follow-up-bubble-request", turn.id, "user", "Fix the parser.\n".repeat(8).trim()), createdAt: at(1) },
          ...(followUp === null
            ? []
            : [{ ...message("follow-up-bubble-message", turn.id, "user", followUp), createdAt: at(2) }]),
        ],
        activities: [],
        reasonings: [],
        checkpoints: [],
      }).find((candidate) => candidate.kind === "turn");
      if (!item) throw new Error("Missing running turn.");
      return item;
    };

    expect(estimateTimelineRowSize(running("Also rename the file.")) - estimateTimelineRowSize(running(null)))
      .toBe(14 + 18);
  });

  it("accounts for wrapping, interface scale, and response density using integer CSS-pixel estimates", () => {
    const item = buildItem({
      id: "scaled",
      request: "Review the Linux fractional-pixel layout and preserve the visible anchor.",
      answer: Array.from({ length: 18 }, () =>
        "Measured editorial wrapping ".repeat(10).trim()).join("\n\n"),
    });
    const widths = [760, 760 / 1.25, 760 / 1.5];
    const estimates = widths.map((availableWidth) =>
      estimateTimelineRowSize(item, { availableWidth: availableWidth + 0.25 }));

    expect(estimates.every(Number.isFinite)).toBe(true);
    expect(estimates.every(Number.isInteger)).toBe(true);
    expect(estimates[1]).toBeGreaterThan(estimates[0]!);
    expect(estimates[2]).toBeGreaterThan(estimates[1]!);

    const compact = estimateTimelineRowSize(item, {
      availableWidth: 720,
      interfaceScale: "compact",
      responseDensity: "compact",
    });
    const defaultSize = estimateTimelineRowSize(item, {
      availableWidth: 720,
      interfaceScale: "default",
      responseDensity: "default",
    });
    const largeComfortable = estimateTimelineRowSize(item, {
      availableWidth: 720,
      interfaceScale: "large",
      responseDensity: "comfortable",
    });
    expect(compact).toBeLessThan(defaultSize);
    expect(largeComfortable).toBeGreaterThan(defaultSize);
  });

  it("prices completed layer, footer, and artifact gaps without collapsing exceptional work", () => {
    const clean = buildItem({
      id: "completed-spacing-clean",
      answer: "A concise successful answer.",
      activities: [activity("clean-tool", "completed-spacing-clean")],
      gitArtifact: artifact("completed-spacing-clean", 1),
    });
    const exceptional = buildItem({
      id: "completed-spacing-exceptional",
      answer: "A concise answer with an actionable failure.",
      activities: [
        activity("exception-tool", "completed-spacing-exceptional"),
        activity("exception-failure", "completed-spacing-exceptional", {
          kind: "command",
          title: "Verification failed",
          detail: "One focused assertion failed.",
          status: "failed",
        }),
      ],
      gitArtifact: artifact("completed-spacing-exceptional", 1),
    });

    expect(estimateCompletedTurnSpacing("compact").layer)
      .toBeLessThan(estimateCompletedTurnSpacing("default").layer);
    expect(estimateCompletedTurnSpacing("default").layer)
      .toBeLessThan(estimateCompletedTurnSpacing("comfortable").layer);
    expect(estimateTimelineRowSize(exceptional))
      .toBeGreaterThan(estimateTimelineRowSize(clean) + 24);
    expect(estimateTimelineRowSize(clean, { responseDensity: "compact" }))
      .toBeLessThan(estimateTimelineRowSize(clean));
    expect(estimateTimelineRowSize(clean, { responseDensity: "comfortable" }))
      .toBeGreaterThan(estimateTimelineRowSize(clean));
  });

  it("prices nested disclosures by their actual collapsed and expanded states", () => {
    const turnId = "details";
    const activities = Array.from({ length: 120 }, (_, index) =>
      activity(`activity-${index}`, turnId));
    const item = buildItem({ id: turnId, activities });
    const collapsed = estimateTimelineRowSize(item);
    const expandedWork = estimateTimelineRowSize(item, { turnFoldExpanded: true });
    const expandedGroups = estimateTimelineRowSize(item, {
      turnFoldExpanded: true,
      activityGroupsExpanded: true,
    });
    const expandedRun = estimateTimelineRowSize(item, { runDetailsExpanded: true });

    expect(collapsed).toBeLessThan(380);
    expect(estimateTimelineRowSize(item, { workDetailsExpanded: true })).toBe(collapsed);
    expect(expandedWork).toBeGreaterThan(collapsed);
    expect(expandedWork).toBeLessThan(collapsed + 200);
    expect(expandedGroups).toBeGreaterThan(expandedWork + 2_000);
    const runDetailsCost = expandedRun - collapsed;
    expect(runDetailsCost).toBeGreaterThan(30);
    expect(runDetailsCost).toBeLessThan(40);
    for (const availableWidth of [600, 400]) {
      const narrowCost = estimateTimelineRowSize(item, { availableWidth, runDetailsExpanded: true })
        - estimateTimelineRowSize(item, { availableWidth });
      expect(Math.abs(narrowCost - runDetailsCost)).toBeLessThanOrEqual(1);
    }

    const oneFile = buildItem({ id: "one-file", gitArtifact: artifact("one-file", 1) });
    const manyFiles = buildItem({ id: "many-files", gitArtifact: artifact("many-files", 80) });
    expect(estimateTimelineRowSize(manyFiles)).toBe(estimateTimelineRowSize(oneFile));
    expect(estimateTimelineRowSize(manyFiles, { changedFilesExpanded: true }))
      .toBeGreaterThan(estimateTimelineRowSize(manyFiles) + 300);
  });

  it("keeps raw tool output virtualization bounded to the compact preview", () => {
    const bounded = buildItem({
      id: "bounded-output",
      activities: [activity("bounded-command", "bounded-output", {
        kind: "command",
        title: "Run verification",
        detail: `Command:\nnpm test\nOutput:\n${"x".repeat(32 * 1024)}`,
      })],
    });
    const enormous = buildItem({
      id: "enormous-output",
      activities: [activity("enormous-command", "enormous-output", {
        kind: "command",
        title: "Run verification",
        detail: `Command:\nnpm test\nOutput:\n${"x".repeat(1024 * 1024)}`,
      })],
    });

    expect(estimateTimelineRowSize(enormous, { workDetailsExpanded: true }))
      .toBe(estimateTimelineRowSize(bounded, { workDetailsExpanded: true }));
  });

  it("keeps attention inside one bounded live window without expanding adjacent calls", () => {
    const successActivities = Array.from({ length: 8 }, (_, index) =>
      activity(`success-${index}`, "successes", {
        createdAt: `2026-07-26T10:00:${String(index).padStart(2, "0")}.000Z`,
      }));
    const boundedActivities = successActivities.map((item, index) =>
      index === 3
        ? {
            ...item,
            id: "warning-boundary",
            kind: "status" as const,
            title: "Unsupported option skipped",
          }
        : index === 6
          ? {
              ...item,
              id: "failure-boundary",
              title: "Verification failed",
              status: "failed" as const,
            }
          : item);
    const collapsedSuccesses = buildItem({
      id: "successes",
      status: "running",
      answer: "",
      activities: successActivities,
    });
    const collapsedBoundaries = buildItem({
      id: "boundaries",
      status: "running",
      answer: "",
      activities: boundedActivities.map((item) => ({ ...item, turnId: "boundaries" })),
    });

    expect(estimateTimelineRowSize(collapsedSuccesses)).toBeLessThan(380);
    expect(estimateTimelineRowSize(collapsedBoundaries))
      .toBe(estimateTimelineRowSize(collapsedSuccesses));
    expect(estimateTimelineRowSize(collapsedBoundaries, { activityGroupsExpanded: true }))
      .toBeGreaterThan(estimateTimelineRowSize(collapsedBoundaries));
  });

  it("reserves one fold row for settled success and no rail for a bare answer", () => {
    const bare = buildItem({ id: "bare-settled-estimate" });
    const quiet = buildItem({
      id: "quiet-settled-estimate",
      activities: [activity("quiet-read", "quiet-settled-estimate")],
    });
    const warning = buildItem({
      id: "warning-settled-estimate",
      activities: [
        activity("warning-read", "warning-settled-estimate"),
        activity("warning-boundary", "warning-settled-estimate", {
          kind: "status",
          title: "Warning: optional provider feature skipped",
        }),
      ],
    });

    const quietEstimate = estimateTimelineRowSize(quiet);
    const foldCost = quietEstimate - estimateTimelineRowSize(bare);
    expect(foldCost).toBeGreaterThanOrEqual(32);
    expect(foldCost).toBeLessThan(56);
    expect(estimateTimelineRowSize(warning)).toBeGreaterThanOrEqual(quietEstimate + 30);
    expect(estimateTimelineRowSize(quiet, { runDetailsExpanded: true }))
      .toBeGreaterThan(quietEstimate + 30);
    expect(estimateTimelineRowSize(quiet, { turnFoldExpanded: true }))
      .toBeGreaterThan(quietEstimate + 20);
  });

  it("estimates a turn whose only folded work is its settled subagents with the fold row", () => {
    const agentsOnly = buildItem({ id: "agents-only-estimate" });
    const bareEstimate = estimateTimelineRowSize(agentsOnly);
    const folded = estimateTimelineRowSize(agentsOnly, { settledSubagentsFoldable: true });
    expect(folded - bareEstimate).toBeGreaterThanOrEqual(32);
    expect(folded - bareEstimate).toBeLessThan(56);
    const opened = estimateTimelineRowSize(agentsOnly, {
      settledSubagentsFoldable: true,
      turnFoldExpanded: true,
    });
    expect(opened - folded).toBeGreaterThanOrEqual(40);
    expect(estimateTimelineRowSize(agentsOnly, { turnFoldExpanded: true })).toBe(bareEstimate);
  });

  it("counts a turn's subagents as their group row in its estimate", () => {
    const owner = "turn-delegated";
    const running = buildItem({
      id: owner,
      status: "running",
      answer: "",
      activities: [activity("agent-call", owner, { title: "Agent", status: "running" })],
    });
    const linked = taskTrace({
      id: "trace-linked",
      turnId: owner,
      activityId: "agent-call",
      steps: [{ label: "Read · src/index.ts", status: "running" }],
    });
    const plain = estimateTimelineRowSize(running);
    const withLinked = estimateTimelineRowSize(running, { subagents: [linked] });
    expect(withLinked - plain).toBeGreaterThanOrEqual(40);
    const settledLinked = { ...linked, isLive: false, status: "completed" as const };
    expect(estimateTimelineRowSize(running, { subagents: [settledLinked] })).toBe(withLinked);
    expect(estimateTimelineRowSize(running, { subagents: [linked, { ...linked, id: "trace-second" }] })).toBe(withLinked);
    expect(subagentEstimateSignature([linked])).toBe(subagentEstimateSignature([{ ...linked, sequence: 9 }]));

    const settled = buildItem({ id: "turn-codex" });
    const codex = taskTrace({ id: "trace-codex", turnId: "turn-codex", providerId: "codex", status: "completed" });
    expect(estimateTimelineRowSize(settled, { subagents: [codex] }) - estimateTimelineRowSize(settled))
      .toBeGreaterThanOrEqual(40);
  });

  it("adds nothing under a folded turn's subagents beyond their group row", () => {
    const owner = "turn-agent-details";
    const settled = buildItem({ id: owner });
    const trace = taskTrace({ id: "trace-details", turnId: owner, activityId: null, status: "completed" });
    const folded = { subagents: [trace], settledSubagentsFoldable: true };
    expect(estimateTimelineRowSize(settled, folded)).toBe(estimateTimelineRowSize(settled, { settledSubagentsFoldable: true }));
    expect(estimateTimelineRowSize(settled, { ...folded, turnFoldExpanded: true }))
      .toBe(estimateTimelineRowSize(settled, { settledSubagentsFoldable: true, turnFoldExpanded: true }));
  });

  it("groups delegated tasks by turn and keeps an unchanged turn's array", () => {
    const first = taskTrace({ id: "trace-a", turnId: "turn-a" });
    const second = taskTrace({ id: "trace-b", turnId: "turn-b" });
    const third = taskTrace({ id: "trace-c", turnId: "turn-a" });
    const grouped = groupSubagentsByTurn([first, second, third], new Map());
    expect(grouped.get("turn-a")).toEqual([first, third]);
    expect(grouped.get("turn-b")).toEqual([second]);

    const updated = { ...second, status: "completed" as const };
    const regrouped = groupSubagentsByTurn([first, updated, third], grouped);
    expect(regrouped.get("turn-a")).toBe(grouped.get("turn-a"));
    expect(regrouped.get("turn-b")).not.toBe(grouped.get("turn-b"));
    expect(regrouped.get("turn-b")).toEqual([updated]);
    expect(groupSubagentsByTurn([first], regrouped).get("turn-a")).toEqual([first]);
  });

  it("models commentary growth without inflating collapsed settled history", () => {
    const shortActive = buildItem({
      id: "commentary-short",
      status: "running",
      answer: "",
      commentary: ["Inspecting the current virtual window."],
    });
    const longActive = buildItem({
      id: "commentary-long",
      status: "running",
      answer: "",
      commentary: [Array.from({ length: 24 }, () =>
        "Streaming commentary grows while the reader remains anchored.").join(" ")],
    });
    const settled = buildItem({
      id: "commentary-settled",
      commentary: Array.from({ length: 18 }, (_, index) =>
        `Persisted commentary segment ${index + 1} with enough text to wrap.`),
    });

    expect(estimateTimelineRowSize(longActive))
      .toBeGreaterThan(estimateTimelineRowSize(shortActive) + 250);
    expect(estimateTimelineRowSize(settled)).toBeLessThan(380);
    expect(estimateTimelineRowSize(settled, { turnFoldExpanded: true }))
      .toBeGreaterThan(estimateTimelineRowSize(settled) + 500);
  });

  it("reserves a pointer row for approvals and the question in the status surface, full space for an inline question, and folds failures behind their row", () => {
    const base = buildItem({ id: "base-active", status: "running", answer: "" });
    const approvalItem = buildItem({
      id: "approval",
      status: "waiting-for-approval",
      answer: "",
      approvals: [approval("approval")],
    });
    const questionItem = buildItem({
      id: "question",
      status: "waiting-for-input",
      answer: "",
      inputRequests: [inputRequest("question")],
    });
    const inlineQuestionItem = buildItem({
      id: "inline-question",
      status: "waiting-for-input",
      answer: "",
      inputRequests: [inputRequest("inline-question"), { ...inputRequest("inline-question"), id: "inline-question-second" }],
    });
    const failedItem = buildItem({
      id: "failure",
      status: "failed",
      answer: "",
      activities: [
        activity("failed-command", "failure", {
          kind: "command",
          title: "Verification failed",
          detail: "The renderer returned an actionable failure that must remain visible.",
          status: "failed",
        }),
        activity("warning", "failure", {
          kind: "status",
          title: "Unsupported option skipped",
        }),
        activity("blocked-command", "failure", {
          kind: "command",
          title: "Upload blocked",
        }),
      ],
    });
    const failedBase = buildItem({ id: "failed-base", status: "failed", answer: "" });

    const baseEstimate = estimateTimelineRowSize(base);
    expect(estimateTimelineRowSize(base, { runDetailsExpanded: true })).toBe(baseEstimate);
    expect(estimateTimelineRowSize(approvalItem)).toBe(baseEstimate + 36);
    const besideComposer = { statusQuestionIds: new Set(["question-input"]) };
    expect(estimateTimelineRowSize(questionItem, besideComposer)).toBe(baseEstimate + 36);
    expect(estimateTimelineRowSize(questionItem)).toBeGreaterThan(baseEstimate + 36 + 90);
    expect(estimateTimelineRowSize(questionItem, { statusQuestionIds: new Set(["a-question-in-an-earlier-turn"]) }))
      .toBe(estimateTimelineRowSize(questionItem));
    expect(estimateTimelineRowSize(inlineQuestionItem, { statusQuestionIds: new Set(["inline-question-input"]) }))
      .toBeGreaterThan(estimateTimelineRowSize(questionItem, besideComposer) + 90);
    expect(estimateTimelineRowSize(failedItem)).toBe(estimateTimelineRowSize(failedBase));
    const opened = { workDetailsExpanded: true };
    expect(estimateTimelineRowSize(failedItem, opened))
      .toBeGreaterThan(estimateTimelineRowSize(failedBase, opened));
    const answered = Array.from({ length: 6 }, () =>
      "The verification stopped at one actionable renderer failure.").join("\n\n");
    const answeredBase = buildItem({ id: "answered-base", status: "failed", answer: answered });
    const diagnosedItem = buildItem({
      id: "diagnosed",
      status: "failed",
      answer: answered,
      activities: [activity("diagnosed-error", "diagnosed", {
        kind: "error",
        title: "The provider connection closed before verification completed.",
        status: "failed",
        detail: [
          "Reason: transport-closed",
          "Phase: running",
          "Exit code: 17",
          "Signal: not reported",
          "Terminal event: not received",
          "Activity: renderer-verification",
          "Cleanup: confirmed",
          "Cause: RPC transport closed",
          "Stack:",
          "    at verify (<workspace>/src/renderer/verification.ts:41:9)",
          "",
          "Recent provider context:",
          "Renderer assertion 17 did not settle before the transport closed.",
          "The diagnostic tail was retained after redaction.",
        ].join("\n"),
      })],
    });
    expect(estimateTimelineRowSize(diagnosedItem)).toBe(estimateTimelineRowSize(answeredBase));
    const openPanel = estimateTimelineRowSize(diagnosedItem, opened)
      - estimateTimelineRowSize(answeredBase, opened);
    expect(openPanel).toBeGreaterThanOrEqual(420);
    expect(openPanel).toBeLessThanOrEqual(506);
    const narrowPanel = estimateTimelineRowSize(diagnosedItem, { ...opened, availableWidth: 600 })
      - estimateTimelineRowSize(answeredBase, { ...opened, availableWidth: 600 });
    expect(narrowPanel).toBeGreaterThan(openPanel + 100);
  });

  it("does not reserve a hidden row for an expected non-Git artifact absence", () => {
    const unavailable = {
      ...artifact("not-repository", 0),
      repositoryIdentity: null,
      worktreeIdentity: null,
      beforeFingerprint: null,
      afterFingerprint: null,
      status: "unavailable" as const,
      completeness: "unavailable" as const,
      patchState: "none" as const,
      patchDigest: null,
      absenceReason: "not-repository" as const,
      failureReason: "No Git repository was found.",
    };
    const item = buildItem({
      id: "not-repository",
      gitArtifact: unavailable,
    });

    expect(shouldShowTurnGitArtifactSummary(unavailable)).toBe(false);
    expect(estimateTimelineRowSize(item, { showChangedFiles: true }))
      .toBe(estimateTimelineRowSize(item, { showChangedFiles: false }));
  });

  it("does not reserve a changed-files row for a complete capture without changes", () => {
    const unchanged = artifact("unchanged", 0);
    const pending = { ...artifact("pending", 0), status: "pending" as const, completeness: "partial" as const };
    const partial = { ...artifact("partial", 0), status: "partial" as const, completeness: "partial" as const };
    const item = buildItem({ id: "unchanged", gitArtifact: unchanged });

    expect(isTurnGitArtifactWithoutChanges(unchanged)).toBe(true);
    expect(shouldShowTurnGitArtifactSummary(unchanged)).toBe(false);
    expect(shouldShowTurnGitArtifactSummary(artifact("changed", 2))).toBe(true);
    expect(shouldShowTurnGitArtifactSummary(pending)).toBe(true);
    expect(shouldShowTurnGitArtifactSummary(partial)).toBe(true);
    expect(estimateTimelineRowSize(item, { showChangedFiles: true }))
      .toBe(estimateTimelineRowSize(item, { showChangedFiles: false }));
    expect(estimateTimelineRowSize(item, { runDetailsExpanded: true }))
      .toBeGreaterThan(estimateTimelineRowSize(buildItem({ id: "changed", gitArtifact: artifact("changed", 2) }), {
        runDetailsExpanded: true,
        showChangedFiles: false,
      }));
  });

  it("preserves user-controlled scroll during streaming and resize measurement changes", () => {
    const base = {
      scrollOffset: 1_000,
      scrollDirection: "forward" as const,
      manuallyAnchored: false,
    };

    expect(shouldAdjustTimelineScrollPosition({
      ...base,
      itemStart: 700,
      itemSize: 500,
      firstMeasurement: false,
    })).toBe(false);
    expect(shouldAdjustTimelineScrollPosition({
      ...base,
      itemStart: 700,
      itemSize: 200,
      firstMeasurement: false,
    })).toBe(true);
    expect(shouldAdjustTimelineScrollPosition({
      ...base,
      itemStart: 700,
      itemSize: 200,
      firstMeasurement: false,
      scrollDirection: "backward",
    })).toBe(false);
    expect(shouldAdjustTimelineScrollPosition({
      ...base,
      itemStart: 700,
      itemSize: 500,
      firstMeasurement: true,
    })).toBe(true);
    expect(shouldAdjustTimelineScrollPosition({
      ...base,
      itemStart: 700,
      itemSize: 200,
      firstMeasurement: true,
      manuallyAnchored: true,
    })).toBe(false);

    expect(shouldFollowTimeline(1_380, 500, 2_000)).toBe(true);
    expect(shouldFollowTimeline(1_200, 500, 2_000)).toBe(false);
  });

  it("follows a reader's own scroll only at the latest content, with a downward rejoin margin while live", () => {
    const reach = (scrollTop: number, previousScrollTop: number | null, live: boolean) =>
      readerScrollReachesLatest({ scrollTop, clientHeight: 500, scrollHeight: 2_000, previousScrollTop, live });

    expect(reach(1_500, 1_400, false)).toBe(true);
    expect(reach(1_498, 1_400, false)).toBe(true);
    expect(reach(1_440, 1_300, false)).toBe(false);
    expect(reach(1_400, 1_500, false)).toBe(false);
    expect(reach(1_480, 1_300, true)).toBe(true);
    expect(reach(1_480, null, true)).toBe(true);
    expect(reach(1_460, 1_300, true)).toBe(false);
    expect(reach(1_490, 1_500, true)).toBe(false);
    expect(reach(1_499, 1_500, true)).toBe(true);
  });

  it("keeps hundreds of rows and thousands of events bounded, keyed, and memoizable", () => {
    const count = 600;
    const turns = Array.from({ length: count }, (_, index) =>
      agentTurn(`turn-${String(index).padStart(3, "0")}`));
    const messages = turns.flatMap((turn, index) => [
      message(turn.userMessageId, turn.id, "user", `Request ${index}`),
      message(turn.terminalAssistantMessageId!, turn.id, "assistant", index % 100 === 0
        ? Array.from({ length: 80 }, () => "Long historical answer paragraph.").join("\n\n")
        : `Final answer ${index}.`),
    ]);
    const activities = turns.flatMap((turn, turnIndex) =>
      Array.from({ length: 5 }, (_, activityIndex) =>
        activity(`activity-${turnIndex}-${activityIndex}`, turn.id, {
          createdAt: new Date(
            Date.parse(startedAt) + activityIndex * 100,
          ).toISOString(),
        })));
    const timeline = buildResponseTimeline({
      turns,
      messages,
      activities,
      reasonings: [],
      checkpoints: [],
    });
    const estimates = timeline.map((item) => estimateTimelineRowSize(item, {
      availableWidth: 704.25,
    }));

    expect(timeline).toHaveLength(count);
    expect(activities).toHaveLength(3_000);
    expect(timeline[0]?.id).toBe("turn-000");
    expect(timeline.at(-1)?.id).toBe("turn-599");
    expect(shouldVirtualizeTimeline(timeline.length)).toBe(true);
    expect(buildTimelineMinimapMarkers(timeline)).toHaveLength(count);
    expect(estimates.every((estimate) => Number.isInteger(estimate) && estimate >= 160)).toBe(true);
    expect(estimates.reduce((total, estimate) => total + estimate, 0)).toBeLessThan(count * 430);

    const stable = stabilizeResponseTimeline(timeline, []);
    expect(stabilizeResponseTimeline(timeline, stable)).toBe(stable);

    const changedActivities = activities.map((item) =>
      item.id === "activity-599-4"
        ? { ...item, detail: "Only the newest event changed." }
        : item);
    const advancedBuild = updateResponseTimelineForActivityDelta({
      turns,
      messages,
      activities: changedActivities,
      reasonings: [],
      checkpoints: [],
    }, activities, stable);
    expect(advancedBuild).not.toBeNull();
    const advanced = stabilizeResponseTimeline(advancedBuild!, stable);
    expect(advanced).not.toBe(stable);
    expect(advanced.slice(0, -1).every((item, index) => item === stable[index])).toBe(true);
    expect(advanced.at(-1)).not.toBe(stable.at(-1));

    const orphanedActivities = [
      ...changedActivities,
      {
        ...activity("orphan", "turn-599", {
          detail: "Compatibility activity.",
        }),
        turnId: null,
      },
    ];
    expect(updateResponseTimelineForActivityDelta({
      turns,
      messages,
      activities: orphanedActivities,
      reasonings: [],
      checkpoints: [],
    }, changedActivities, advanced)).toBeNull();
  });

  it("memoizes settled rows across provider refreshes and isolates live-stream invalidation", () => {
    const settled = responseTurns([buildItem({ id: "memo-settled" })])[0]!;
    const active = responseTurns([buildItem({
      id: "memo-active",
      status: "running",
      answer: "",
    })])[0]!;
    const baseProps = {
      turns: [],
      streamingText: "first",
      streamingReasoning: "reasoning",
      showTimestamps: false,
      showThinking: false,
      defaultCodeWrap: false,
      autoCollapseWorkLog: true,
      showChangedFileSummaries: true,
      checkpointRestoreDisabled: false,
    } as unknown as ResponseTimelineProps;
    const memoInput = (
      turn: ResponseTurn,
      props: ResponseTimelineProps,
      subagents?: SubagentTrace[],
    ) => ({
      turn,
      props,
      previousArtifactTurnId: null,
      subagents,
    });

    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps),
      memoInput(settled, { ...baseProps, providerIdentityLabels: {} }),
    )).toBe(false);
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps),
      memoInput(settled, { ...baseProps, streamingText: "second" }),
    )).toBe(true);
    expect(sameTurnTimelineProps(
      memoInput(active, baseProps),
      memoInput(active, { ...baseProps, streamingText: "second" }),
    )).toBe(false);
    expect(sameTurnTimelineProps(
      memoInput(active, { ...baseProps, streamingChannel: "reasoning" }),
      memoInput(active, { ...baseProps, streamingChannel: null }),
    )).toBe(false);
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps),
      memoInput(settled, { ...baseProps, showTimestamps: true }),
    )).toBe(false);
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps),
      memoInput(settled, { ...baseProps, turns: [{} as AgentTurn] }),
    )).toBe(false);
    const localSubagents: SubagentTrace[] = [];
    expect(sameTurnTimelineProps(
      memoInput(settled, {
        ...baseProps,
        subagents: [],
      }, localSubagents),
      memoInput(settled, {
        ...baseProps,
        subagents: [],
      }, localSubagents),
    )).toBe(true);
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps, localSubagents),
      memoInput(settled, baseProps, [...localSubagents]),
    )).toBe(true);
    const settledTrace = taskTrace({ id: "settled", status: "completed" });
    const working = { ...settledTrace, id: "working", status: "running" as const, isLive: true };
    const waiting = { ...settledTrace, id: "waiting", status: "waiting" as const, isLive: true };
    const stableTraces = [working, settledTrace];
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps, stableTraces),
      memoInput(settled, baseProps, stableTraces),
    )).toBe(true);
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps, [working, settledTrace]),
      memoInput(settled, baseProps, [{ ...working }, { ...settledTrace }]),
    )).toBe(true);
    const calledTrace = { ...working, customAgentId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1" };
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps, [calledTrace, settledTrace]),
      memoInput(settled, baseProps, [{ ...calledTrace, activity: "Editing", sequence: 9 }, settledTrace]),
    )).toBe(false);
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps, [working, settledTrace]),
      memoInput(settled, baseProps, [{ ...working, activity: "Editing", toolUseCount: 4, sequence: 9 }, settledTrace]),
    )).toBe(false);
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps, [working, settledTrace]),
      memoInput(settled, baseProps, [working, { ...settledTrace, status: "failed", sequence: 2 }]),
    )).toBe(false);
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps, [working, settledTrace]),
      memoInput(settled, baseProps, [{ ...waiting, id: "working", sequence: 2 }, settledTrace]),
    )).toBe(false);
    expect(sameTurnTimelineProps(
      memoInput(settled, baseProps, [working]),
      memoInput(settled, baseProps, [working, settledTrace]),
    )).toBe(false);
  });
});

describe("virtual window viewport coverage", () => {
  const rendered = { start: 1_000, end: 6_000, totalSize: 40_000 };

  it("lets a scroll inside the rendered rows paint before React re-renders", () => {
    expect(virtualWindowCoversViewport(rendered, 1_000, 700, 40_000)).toBe(true);
    expect(virtualWindowCoversViewport(rendered, 5_300, 700, 40_000)).toBe(true);
  });

  it("renders synchronously when the viewport leaves the rendered rows", () => {
    expect(virtualWindowCoversViewport(rendered, 999, 700, 40_000)).toBe(false);
    expect(virtualWindowCoversViewport(rendered, 5_301, 700, 40_000)).toBe(false);
    expect(virtualWindowCoversViewport(rendered, 20_000, 700, 40_000)).toBe(false);
  });

  it("renders synchronously after a measurement changed the layout", () => {
    expect(virtualWindowCoversViewport(rendered, 2_000, 700, 39_880)).toBe(false);
  });

  it("renders synchronously before anything was rendered or measured", () => {
    expect(virtualWindowCoversViewport(null, 2_000, 700, 40_000)).toBe(false);
    expect(virtualWindowCoversViewport(rendered, null, 700, 40_000)).toBe(false);
    expect(virtualWindowCoversViewport(rendered, 2_000, undefined, 40_000)).toBe(false);
  });
});
