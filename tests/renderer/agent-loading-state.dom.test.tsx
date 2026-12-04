import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ResponseTimeline } from "../../src/renderer/src/components/ResponseTimeline";
import { ActivityGroup } from "../../src/renderer/src/components/response-timeline/activity";
import { PROVIDER_SILENCE_NOTICE_MS } from "../../src/renderer/src/components/response-timeline/ProviderSilenceNote";
import { PROVIDER_ACTIVITY_PUBLISH_INTERVAL_MS } from "../../src/shared/run-state";
import {
  THINKING_LINE_MAX_DWELL_MS,
  THINKING_LINE_MIN_DWELL_MS,
  thinkingLineDwellMs,
} from "../../src/renderer/src/utils/reasoningSummary";
import type {
  AgentActivity,
  AgentReasoning,
  AgentTurn,
  ChatMessage,
  SubagentTrace,
} from "../../src/shared/contracts";

const conversationId = "33333333-3333-4333-8333-333333333333";

function agentTurn(
  status: AgentTurn["status"] = "running",
  runState?: AgentTurn["runState"],
): AgentTurn {
  return {
    id: "turn-agent-loading",
    conversationId,
    runId: "run-agent-loading",
    userMessageId: "user-agent-loading",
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
      backendConfigurationRevision: 4,
    },
    continuationIdentity: {
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      backendConfigurationRevision: 4,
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
    providerSessionAfter: null,
    requestedAt: "2026-08-12T12:00:00.000Z",
    startedAt: status === "queued" ? null : "2026-08-12T12:00:02.000Z",
    completedAt: null,
    status,
    ...(runState ? { runState } : {}),
    terminalReason: null,
    checkpointId: null,
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: 4,
    association: "authoritative",
    createdAt: "2026-08-12T12:00:00.000Z",
    updatedAt: "2026-08-12T12:00:08.000Z",
  };
}

function userMessage(): ChatMessage {
  return {
    id: "user-agent-loading",
    conversationId,
    turnId: "turn-agent-loading",
    role: "user",
    content: "Inspect the live agent state.",
    attachments: [],
    createdAt: "2026-08-12T12:00:00.000Z",
  };
}

function commentaryMessage(content: string): ChatMessage {
  return {
    id: "commentary-agent-loading",
    conversationId,
    turnId: "turn-agent-loading",
    role: "assistant",
    content,
    attachments: [],
    createdAt: "2026-08-12T12:00:04.000Z",
  };
}

function activity(title: string, kind: AgentActivity["kind"] = "tool"): AgentActivity {
  return {
    id: "activity-agent-loading",
    conversationId,
    runId: "run-agent-loading",
    turnId: "turn-agent-loading",
    kind,
    title,
    detail: null,
    status: "running",
    createdAt: "2026-08-12T12:00:06.000Z",
  };
}

function reasoning(): AgentReasoning {
  return {
    id: "reasoning-agent-loading",
    conversationId,
    runId: "run-agent-loading",
    turnId: "turn-agent-loading",
    content: "**Inspecting state ownership**\nThe provider summary is safe to show.",
    status: "running",
    createdAt: "2026-08-12T12:00:05.000Z",
  };
}

interface StateInput {
  status?: AgentTurn["status"];
  runState?: AgentTurn["runState"];
  activities?: AgentActivity[];
  reasonings?: AgentReasoning[];
  showThinking?: boolean;
  streamingText?: string;
  streamingReasoning?: string;
  streamingChannel?: "text" | "reasoning" | null;
  commentaryContent?: string;
}

function stateProps(
  input: StateInput,
  onStop: () => void,
): React.ComponentProps<typeof ResponseTimeline> {
  return {
    turns: [agentTurn(input.status, input.runState)],
    messages: [
      userMessage(),
      ...(input.commentaryContent
        ? [commentaryMessage(input.commentaryContent)]
        : []),
    ],
    activities: input.activities ?? [],
    reasonings: input.reasonings ?? [],
    plans: [],
    checkpoints: [],
    projectRoot: "/workspace",
    projectId: "project-agent-loading",
    conversationId,
    streamingText: input.streamingText ?? "",
    streamingReasoning: input.streamingReasoning ?? "",
    streamingChannel: input.streamingChannel ?? null,
    approvals: [],
    inputRequests: [],
    showTimestamps: false,
    showThinking: input.showThinking ?? true,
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
    onStop,
  };
}

function renderState(input: StateInput = {}) {
  const onStop = vi.fn<() => void>();
  const result = render(<ResponseTimeline {...stateProps(input, onStop)} />);
  return { ...result, onStop };
}

afterEach(() => cleanup());

describe("agent loading and trace DOM", () => {
  it("reveals older running operations independently of completed history and folds them after settlement", () => {
    const activities = Array.from({ length: 20 }, (_, index) => ({
      ...activity(`Operation ${index}`), id: `operation-${index}`,
      status: index < 8 ? "running" as const : "completed" as const,
    }));
    const entry = { kind: "activity-group" as const, id: "active-group", createdAt: activities[0]!.createdAt, activities };
    const view = render(<ActivityGroup entry={entry} settled />);
    const visible = (): Element[] => [...view.container.querySelectorAll('[data-folded="false"]')];
    expect(visible()).toHaveLength(8);
    expect(visible()[0]).toHaveTextContent("Operation 0");
    fireEvent.click(screen.getByRole("button", { name: "Show 4 more running operations" }));
    expect(visible()).toHaveLength(12);
    expect(view.container).not.toHaveTextContent("Operation 10");
    fireEvent.click(screen.getByRole("button", { name: "Show fewer running operations" }));
    expect(visible()).toHaveLength(8);
    view.rerender(<ActivityGroup entry={{ ...entry, activities: activities.map((row) => ({ ...row, status: "completed" })) }} settled />);
    expect(visible()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /running operations/u })).not.toBeInTheDocument();
  });

  it("renders an inert pixel grid, a Working for header, the exact activity on the live line, and a quiet timer", () => {
    const { container, onStop } = renderState({
      activities: [activity("Web search")],
    });
    const rail = container.querySelector("[data-active-work-region]");
    const grid = container.querySelector(".agent-pixel-loader");

    expect(rail).toHaveAttribute("data-active-agent-phase", "searching");
    expect(container.querySelector(".turn-working-status")).toHaveTextContent(
      "Codex · Codex App Server is searching",
    );
    expect(container.querySelector(".turn-working-copy small")).toBeNull();
    expect(container.querySelector(".turn-working-copy strong"))
      .toHaveClass("visually-hidden");
    expect(container.querySelector(".turn-working-heading")).toHaveTextContent("Working for");
    expect(container.querySelector(".turn-working-separator")).toBeNull();
    const liveLine = container.querySelector(".turn-working-live-line")!;
    expect(liveLine).toHaveAttribute("aria-hidden", "true");
    expect(liveLine).toHaveTextContent("Codex · Codex App Server is searchingWeb search");
    expect(liveLine.querySelector(".turn-working-detail")).toHaveTextContent("Web search");
    expect(rail!.lastElementChild === liveLine || liveLine.compareDocumentPosition(rail!.querySelector(".turn-work-log")!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(container.querySelector(".turn-working-detail-chip")).toBeNull();
    expect(grid).toHaveAttribute("aria-hidden", "true");
    expect(grid).toHaveAttribute("data-animated", "true");
    expect(grid).toHaveAttribute("data-phase", "searching");
    expect(grid?.querySelectorAll(":scope > span")).toHaveLength(9);
    expect(container.querySelector(".turn-working-elapsed"))
      .toHaveAttribute("aria-live", "off");
    expect(container.querySelector('[data-activity-category="searching"]'))
      .toBeInTheDocument();

    expect(screen.queryByRole("button", { name: /^Stop /u })).toBeNull();
    expect(container.querySelector(".turn-stop-action")).toBeNull();
    expect(onStop).not.toHaveBeenCalled();
  });

  it("keeps a bounded live window under one summary control that expands and folds the full history", () => {
    const activities = [
      "Read package metadata",
      "Read response timeline",
      "Grep activity rows",
      "Inspect layers",
      "Inspect viewport",
      "Inspect motion",
    ].map((title, index) => ({
      ...activity(title),
      id: `activity-history-${index + 1}`,
      status: index < 2 ? "completed" as const : "running" as const,
    }));
    const { container } = renderState({ activities });
    const group = container.querySelector(".turn-activity-group");
    const rows = () => [...(group?.querySelectorAll<HTMLElement>(".turn-activity-group-row") ?? [])];
    const summary = screen.getByRole("button", {
      name: "Did 2 reads, searched 1 time and 3 other actions",
    });

    expect(group).toHaveAttribute("data-activity-group-state", "live");
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(rows()).toHaveLength(5);
    expect(rows().filter((row) => row.dataset.folded === "false")).toHaveLength(4);
    const folded = rows().find((row) => row.dataset.folded === "true");
    expect(folded).toHaveAttribute("aria-hidden", "true");
    expect(folded?.hasAttribute("inert")).toBe(true);
    expect(screen.queryByText("package metadata")).toBeNull();

    fireEvent.click(summary);

    expect(group).toHaveAttribute("data-activity-group-expanded", "true");
    expect(summary).toHaveAttribute("aria-expanded", "true");
    expect(rows()).toHaveLength(6);
    expect(rows().every((row) => row.dataset.folded === "false")).toBe(true);
    expect(rows().every((row) => row.getAttribute("style") === null)).toBe(true);

    fireEvent.click(summary);

    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(rows().filter((row) => row.dataset.folded === "false")).toHaveLength(4);
  });

  it("keeps historical reasoning collapsed without claiming current thought", () => {
    const { container } = renderState({ reasonings: [reasoning()] });

    expect(container.querySelector("[data-active-agent-phase=working]"))
      .toBeInTheDocument();
    const trace = container.querySelector("[data-agent-trace=reasoning] > summary");
    expect(trace).not.toBeNull();
    if (!trace) throw new Error("Expected a reasoning trace disclosure.");
    expect(trace).toHaveTextContent("Thoughtreasoning summary");
    expect(trace).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Inspecting state ownership")).not
      .toBeInTheDocument();

    fireEvent.click(trace);
    expect(trace).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Inspecting state ownership"))
      .toBeInTheDocument();
    expect(screen.getByText("The provider summary is safe to show."))
      .toBeInTheDocument();
  });

  it("claims current thought only while a live reasoning delta owns the channel", () => {
    const { container } = renderState({
      reasonings: [reasoning()],
      streamingReasoning: "Live provider summary",
      streamingChannel: "reasoning",
    });

    expect(container.querySelector("[data-active-agent-phase=thinking]"))
      .toBeInTheDocument();
    expect(container.querySelector(".agent-pixel-loader"))
      .toHaveAttribute("data-phase", "thinking");
    expect(container.querySelectorAll(".turn-working-status .agent-pixel-loader > span"))
      .toHaveLength(9);
    expect(container.querySelector("[data-agent-trace=thinking] > summary"))
      .toHaveTextContent(/^Thinking·\s*\d+\.\ds\s*Live provider summary/u);
  });

  it("streams the newest readable reasoning sentence in a paced brain strip, then folds to its duration", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-08-12T12:00:10.000Z"));
    try {
      const first = "**Tracing ownership**\nReading the pane reducer.";
      const firstDwell = thinkingLineDwellMs("Reading the pane reducer.");
      const { container, onStop, rerender } = renderState({
        streamingReasoning: first,
        streamingChannel: "reasoning",
      });
      const summary = container.querySelector<HTMLElement>(
        '[data-thinking-state="live"] > summary',
      );
      if (!summary) throw new Error("Expected a live thinking strip.");
      const entering = (): Element | null =>
        summary.querySelector(".turn-thinking-line > .is-entering");
      expect(summary.querySelector(".turn-thinking-label")).toHaveTextContent("Thinking");
      expect(summary.querySelector(".turn-thinking-line")).toHaveAttribute("aria-hidden", "true");
      expect(summary.querySelector(".agent-pixel-loader")).toBeNull();
      expect(container.querySelectorAll(".agent-pixel-loader")).toHaveLength(1);
      const pulse = summary.querySelector(".turn-thinking-pulse");
      const brain = pulse?.firstElementChild;
      expect(brain).toHaveClass("lucide-brain", "turn-thinking-icon");
      expect(brain).toHaveAttribute("aria-hidden", "true");
      expect(brain?.nextElementSibling).toHaveClass("turn-thinking-label");
      const elapsed = pulse?.querySelector(".turn-thinking-elapsed");
      expect(elapsed).toHaveTextContent(/^·\s*\d+\.\ds$/u);
      expect(
        elapsed!.compareDocumentPosition(summary.querySelector(".turn-thinking-line")!)
          & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(entering()).toHaveTextContent("Reading the pane reducer.");

      rerender(<ResponseTimeline {...stateProps({
        streamingReasoning: `${first} Checking the drop plans.`,
        streamingChannel: "reasoning",
      }, onStop)} />);
      expect(entering()).toHaveTextContent("Reading the pane reducer.");
      act(() => {
        vi.advanceTimersByTime(firstDwell - 1);
      });
      expect(entering()).toHaveTextContent("Reading the pane reducer.");
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(entering()).toHaveTextContent("Checking the drop plans.");
      expect(summary.querySelector(".turn-thinking-line > .is-leaving"))
        .toHaveTextContent("Reading the pane reducer.");

      act(() => {
        vi.advanceTimersByTime(12_000 - firstDwell);
      });
      rerender(<ResponseTimeline {...stateProps({
        streamingReasoning: `${first} Checking the drop plans.`,
        streamingChannel: null,
      }, onStop)} />);
      const folded = container.querySelector<HTMLElement>(
        '[data-thinking-state="folded"] > summary',
      );
      expect(folded).toBe(summary);
      expect(folded).toHaveTextContent(/^Thought for 12s/u);
      expect(folded?.querySelector(".turn-thinking-elapsed")).toBeNull();
      expect(folded?.querySelector(".turn-thinking-line")).toBeNull();
      expect(screen.queryByText("Tracing ownership")).not.toBeInTheDocument();
      fireEvent.click(summary);
      expect(screen.getByText("Tracing ownership")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds a mid-sentence fragment back until it finishes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-08-12T12:00:10.000Z"));
    try {
      const first = "**Tracing ownership**\nReading the pane reducer.";
      const { container, onStop, rerender } = renderState({
        streamingReasoning: first,
        streamingChannel: "reasoning",
      });
      const summary = container.querySelector<HTMLElement>(
        '[data-thinking-state="live"] > summary',
      );
      if (!summary) throw new Error("Expected a live thinking strip.");
      const entering = (): Element | null =>
        summary.querySelector(".turn-thinking-line > .is-entering");
      expect(entering()).toHaveTextContent("Reading the pane reducer.");

      rerender(<ResponseTimeline {...stateProps({
        streamingReasoning: `${first} Checking`,
        streamingChannel: "reasoning",
      }, onStop)} />);
      act(() => {
        vi.advanceTimersByTime(THINKING_LINE_MAX_DWELL_MS * 4);
      });
      expect(entering()).toHaveTextContent("Reading the pane reducer.");
      expect(summary.querySelector(".turn-thinking-line > .is-leaving")).toBeNull();

      rerender(<ResponseTimeline {...stateProps({
        streamingReasoning: `${first} Checking the drop plans.`,
        streamingChannel: "reasoning",
      }, onStop)} />);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(entering()).toHaveTextContent("Checking the drop plans.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives a short finished sentence its minimum reading time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-08-12T12:00:10.000Z"));
    try {
      const first = "**Tracing ownership**\nRun tests.";
      const { container, onStop, rerender } = renderState({
        streamingReasoning: first,
        streamingChannel: "reasoning",
      });
      const summary = container.querySelector<HTMLElement>(
        '[data-thinking-state="live"] > summary',
      );
      if (!summary) throw new Error("Expected a live thinking strip.");
      const entering = (): Element | null =>
        summary.querySelector(".turn-thinking-line > .is-entering");
      expect(entering()).toHaveTextContent("Run tests.");

      rerender(<ResponseTimeline {...stateProps({
        streamingReasoning: `${first} Read the failures.`,
        streamingChannel: "reasoning",
      }, onStop)} />);
      act(() => {
        vi.advanceTimersByTime(THINKING_LINE_MIN_DWELL_MS - 1);
      });
      expect(entering()).toHaveTextContent("Run tests.");
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(entering()).toHaveTextContent("Read the failures.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the last sentence through a pause, then folds once it has been readable", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-08-12T12:00:10.000Z"));
    try {
      const first = "Reading the pane reducer.";
      const second = `${first} Checking the drop plans.`;
      const { container, onStop, rerender } = renderState({
        streamingReasoning: first,
        streamingChannel: "reasoning",
      });
      const details = container.querySelector<HTMLElement>("details.turn-thinking");
      if (!details) throw new Error("Expected a thinking disclosure.");
      const entering = (): Element | null =>
        details.querySelector(".turn-thinking-line > .is-entering");
      const elapsed = (): string =>
        details.querySelector(".turn-thinking-elapsed")?.textContent ?? "";

      act(() => {
        vi.advanceTimersByTime(500);
      });
      rerender(<ResponseTimeline {...stateProps({
        streamingReasoning: first,
        streamingChannel: null,
      }, onStop)} />);
      expect(details).toHaveAttribute("data-thinking-state", "live");
      expect(details).toHaveAttribute("data-thinking-hold", "");
      expect(details).toHaveAttribute("data-agent-trace", "reasoning");
      expect(details.querySelector(".turn-thinking-label")).toHaveTextContent("Thinking");
      expect(entering()).toHaveTextContent(first);
      const paused = elapsed();
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(elapsed()).toBe(paused);

      rerender(<ResponseTimeline {...stateProps({
        streamingReasoning: second,
        streamingChannel: "reasoning",
      }, onStop)} />);
      expect(details).not.toHaveAttribute("data-thinking-hold");
      expect(details).toHaveAttribute("data-agent-trace", "thinking");
      expect(entering()).toHaveTextContent(first);
      act(() => {
        vi.advanceTimersByTime(thinkingLineDwellMs(first) - 1_500);
      });
      expect(entering()).toHaveTextContent("Checking the drop plans.");

      rerender(<ResponseTimeline {...stateProps({
        streamingReasoning: second,
        streamingChannel: null,
      }, onStop)} />);
      expect(details).toHaveAttribute("data-thinking-hold", "");
      act(() => {
        vi.advanceTimersByTime(thinkingLineDwellMs("Checking the drop plans.") - 1);
      });
      expect(details).toHaveAttribute("data-thinking-state", "live");
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(details).toHaveAttribute("data-thinking-state", "folded");
      expect(details).not.toHaveAttribute("data-thinking-hold");
      expect(details.querySelector("summary")).toHaveTextContent(
        /^Thought for \d+sreasoning summary/u,
      );
      expect(details.querySelector(".turn-thinking-line")).toBeNull();

      act(() => {
        vi.advanceTimersByTime(20_000);
      });
      rerender(<ResponseTimeline {...stateProps({
        streamingReasoning: `${second}\n\nThe tests pass`,
        streamingChannel: "reasoning",
      }, onStop)} />);
      expect(details).toHaveAttribute("data-thinking-state", "live");
      expect(entering()).toHaveTextContent("The tests pass");
      expect(details.querySelector(".turn-thinking-line > .is-leaving")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks automatic compaction where it happens with the thinking sweep, then settles it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-08-12T12:00:10.000Z"));
    try {
      const readFile = {
        ...activity("Read file"),
        id: "read-before-compaction",
        status: "completed" as const,
        createdAt: "2026-08-12T12:00:05.000Z",
      };
      const compacting = {
        ...activity("Claude is compacting context", "status"),
        id: "claude-compacting",
        createdAt: "2026-08-12T12:00:06.000Z",
      };
      const tests = {
        ...activity("npm test", "command"),
        id: "command-after-compaction",
        createdAt: "2026-08-12T12:00:09.000Z",
      };
      const { container, onStop, rerender } = renderState({
        activities: [readFile, compacting, tests],
      });
      const stream = container.querySelector(".turn-execution-stream");
      const live = screen.getByRole("separator", { name: "Compacting context" });
      expect(stream).toContainElement(live);
      expect(live).toHaveAttribute("data-compaction-state", "live");
      expect(live.querySelector(".context-compaction-marker"))
        .toHaveTextContent("Compacting context·4.0s");
      expect(live.querySelector(".context-compaction-marker")).toHaveAttribute("aria-hidden", "true");
      expect(live.closest("[role=status], [aria-live]")).toBeNull();
      const rows = [...stream!.querySelectorAll('[role="listitem"]')];
      expect(rows.map((row) => row.querySelector("[role=separator]") ? "compaction" : row.textContent))
        .toEqual([expect.stringContaining("Read file"), "compaction", expect.stringContaining("npm test")]);

      rerender(<ResponseTimeline {...stateProps({
        activities: [
          readFile,
          { ...compacting, title: "Claude compacted context", status: "completed" },
          {
            ...compacting,
            id: "claude-compact-boundary",
            title: "Claude compacted context",
            status: "completed",
            detail: "Trigger: auto\nBefore: 173000 tokens\nAfter: 5690 tokens\nDuration: 1200 ms",
            createdAt: "2026-08-12T12:00:07.000Z",
          },
          tests,
        ],
      }, onStop)} />);
      const settled = screen.getByRole("separator", {
        name: "Compacted context 173K → 5.69K tokens",
      });
      expect(settled).toHaveAttribute("data-compaction-state", "settled");
      expect(settled.querySelector(".context-compaction-marker"))
        .toHaveTextContent("Compacted context·173K → 5.69K tokens");
      expect(screen.getAllByRole("separator")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a settled turn's compaction visible outside its folded work", () => {
    const compaction = {
      ...activity("Context compaction", "status"),
      id: "codex-compaction",
      status: "completed" as const,
      createdAt: "2026-08-12T12:00:06.000Z",
    };
    const { container } = renderState({
      status: "failed",
      activities: [
        {
          ...activity("Read file"),
          id: "read-before-compaction",
          status: "completed",
          createdAt: "2026-08-12T12:00:05.000Z",
        },
        compaction,
      ],
    });
    const marker = screen.getByRole("separator", { name: "Compacted context" });
    expect(marker.parentElement).toHaveAttribute("data-turn-layer", "agent-execution");
    expect(container.querySelector(".turn-work-log.is-settled details"))
      .not.toHaveAttribute("open");

    fireEvent.click(container.querySelector(".turn-work-log.is-settled details > summary")!);
    expect(container.querySelector(".turn-work-log.is-settled details"))
      .toHaveAttribute("open");
    expect(screen.getAllByRole("separator", { name: "Compacted context" })).toHaveLength(1);
  });

  it("shows a manual compaction in the conversation until its receipt takes its place", () => {
    const receipt = (id: string, createdAt: string): ChatMessage => ({
      id,
      conversationId,
      turnId: null,
      role: "system",
      content: "/compact keep the API decisions",
      attachments: [],
      createdAt,
      compaction: {
        providerId: "claude",
        beforeTokens: 173_000,
        afterTokens: 5_690,
        instructionForwarded: true,
      },
    });
    const onStop = vi.fn<() => void>();
    const settled = stateProps({ status: "completed" }, onStop);
    const older = receipt("older-receipt", "2026-08-12T12:00:30.000Z");
    const { container, rerender } = render(<ResponseTimeline
      {...settled}
      messages={[...settled.messages, older]}
      compactingSince="2026-08-12T12:01:00.000Z"
    />);
    const pending = container.querySelector("[data-compaction-pending]");
    expect(pending).not.toBeNull();
    expect(pending?.querySelector("[role=separator]"))
      .toHaveAttribute("data-compaction-state", "live");
    expect(within(pending as HTMLElement).getByRole("separator", { name: "Compacting context" }))
      .toBeInTheDocument();
    expect(
      container.querySelector('[data-turn-id="turn-agent-loading"]')!
        .compareDocumentPosition(pending!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    rerender(<ResponseTimeline
      {...settled}
      messages={[...settled.messages, older, receipt("new-receipt", "2026-08-12T12:01:04.000Z")]}
      compactingSince="2026-08-12T12:01:00.000Z"
    />);
    expect(container.querySelector("[data-compaction-pending]")).toBeNull();
    expect(screen.queryByRole("separator", { name: "Compacting context" })).toBeNull();
    expect(screen.getAllByRole("separator", {
      name: "Compacted context 173K → 5.69K tokens",
    })).toHaveLength(2);
    expect(screen.getAllByText("/compact keep the API decisions")).toHaveLength(2);
  });

  it("presents retained reconnect text as historical until text owns the channel", () => {
    const input = {
      streamingText: [
        "Visible before reconnect.",
        "",
        "```ts",
        "const historical = true;",
        "```",
        "",
        "| State | Live |",
        "| --- | --- |",
        "| Retained | No |",
      ].join("\n"),
    };
    const { onStop, rerender } = renderState(input);

    const historical = screen.getByLabelText("Agent update");
    expect(historical).not.toHaveClass("is-streaming");
    expect(historical).not.toHaveAttribute("role", "status");
    expect(historical).not.toHaveAttribute("aria-live");
    expect(historical.querySelector("[aria-live]")).toBeNull();
    expect(historical.querySelector("[role=status]")).toBeNull();
    expect(within(historical).getByRole("button", { name: "Copy" })).toBeInTheDocument();
    expect(within(historical).getByRole("button", { name: "Markdown" }))
      .toBeInTheDocument();
    expect(historical.querySelector(".response-markdown"))
      .not.toHaveClass("is-streaming");
    expect(screen.queryByLabelText("Live agent update")).not
      .toBeInTheDocument();

    rerender(<ResponseTimeline {...stateProps({
      ...input,
      streamingChannel: "text",
    }, onStop)} />);

    const live = screen.getByLabelText("Live agent update");
    expect(live).toHaveClass("is-streaming");
    expect(live.querySelector(".response-markdown"))
      .toHaveClass("is-streaming");
  });

  it("retains copy-feedback announcements for persisted commentary", () => {
    const { container } = renderState({
      commentaryContent: [
        "```ts",
        "const persisted = true;",
        "```",
        "",
        "| State |",
        "| --- |",
        "| Persisted |",
      ].join("\n"),
    });
    const persisted = container.querySelector(
      '[data-assistant-commentary-id="commentary-agent-loading"]',
    );
    expect(persisted).not.toBeNull();
    expect(persisted?.querySelectorAll('[role="status"][aria-live="polite"]'))
      .toHaveLength(2);
  });

  it("rerenders a channel-only transition back to honest generic work", () => {
    const input = {
      reasonings: [reasoning()],
      streamingReasoning: "Live provider summary",
    };
    const { container, onStop, rerender } = renderState({
      ...input,
      streamingChannel: "reasoning",
    });
    expect(container.querySelector("[data-active-agent-phase=thinking]"))
      .toBeInTheDocument();

    rerender(<ResponseTimeline {...stateProps({
      ...input,
      streamingChannel: null,
    }, onStop)} />);

    expect(container.querySelector("[data-active-agent-phase=working]"))
      .toBeInTheDocument();
    expect(container.querySelector("[data-agent-trace=reasoning]"))
      .toBeInTheDocument();
  });

  it("removes live work and Stop for projected terminal outcomes", () => {
    const { container, onStop, rerender } = renderState({
      status: "completed",
    });

    expect(container.querySelector("[data-active-work-region]"))
      .not.toBeInTheDocument();
    expect(container.querySelector(".turn-working-status"))
      .not.toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: "Stop Codex · Codex App Server run",
    })).not.toBeInTheDocument();

    rerender(<ResponseTimeline {...stateProps({ status: "failed" }, onStop)} />);

    expect(container.querySelector("[data-active-work-region]"))
      .not.toBeInTheDocument();
    expect(container.querySelector(".turn-working-status"))
      .not.toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: "Stop Codex · Codex App Server run",
    })).not.toBeInTheDocument();
  });

  it("settles nested subagent controls while a newer turn remains active", () => {
    const baseTurn = agentTurn();
    const staleTurn: AgentTurn = {
      ...baseTurn,
      id: "turn-stale-projected",
      runId: "run-stale-projected",
      userMessageId: "user-stale-projected",
      providerId: "claude",
      harnessId: "claude-agent-sdk",
      backendProfileId: "builtin:claude",
      model: "sonnet",
      modelAlias: null,
      modelSelection: {
        ...baseTurn.modelSelection,
        harnessId: "claude-agent-sdk",
        backendProfileId: "builtin:claude",
        backendProfileDisplayName: "Claude",
        modelId: "sonnet",
        alias: null,
      },
      continuationIdentity: {
        harnessId: "claude-agent-sdk",
        backendProfileId: "builtin:claude",
        backendConfigurationRevision: 4,
        endpointIdentity: "native:claude",
        modelIdentity: null,
      },
    };
    const currentTurn: AgentTurn = {
      ...baseTurn,
      id: "turn-current-active",
      runId: "run-current-active",
      userMessageId: "user-current-active",
      requestedAt: "2026-08-12T12:01:00.000Z",
      startedAt: "2026-08-12T12:01:02.000Z",
      createdAt: "2026-08-12T12:01:00.000Z",
      updatedAt: "2026-08-12T12:01:08.000Z",
    };
    const delegated: SubagentTrace = {
      id: "trace-stale-projected",
      conversationId,
      runId: staleTurn.runId,
      turnId: staleTurn.id,
      providerId: "claude",
      providerTaskId: "task-stale-projected",
      providerAgentId: "agent-stale-projected",
      parentTraceId: null,
      parentProviderAgentId: null,
      parentProviderToolUseId: null,
      providerToolUseId: "tool-stale-projected",
      providerRole: "reviewer",
      providerName: "Settled reviewer",
      providerStatus: "running",
      status: "running",
      isLive: true,
      description: "Review the prior turn.",
      progress: "Waiting for terminal persistence.",
      result: null,
      model: null,
      activity: null,
      usage: null,
      toolUseCount: null,
      durationMs: null,
      modelSource: null,
      taskKind: "agent",
      background: null,
      command: null,
      effort: null,
      activityId: null,
      steps: null,
      sequence: 1,
      createdAt: "2026-08-12T12:00:03.000Z",
      updatedAt: "2026-08-12T12:00:07.000Z",
    };
    const onStop = vi.fn<() => void>();
    const owner = `${staleTurn.runId}\0${staleTurn.id}`;

    const { container } = render(<ResponseTimeline
      {...stateProps({}, onStop)}
      turns={[staleTurn, currentTurn]}
      messages={[
        {
          ...userMessage(),
          id: staleTurn.userMessageId,
          turnId: staleTurn.id,
        },
        {
          ...userMessage(),
          id: currentTurn.userMessageId,
          turnId: currentTurn.id,
          content: "Continue with the next turn.",
          createdAt: currentTurn.createdAt,
        },
      ]}
      subagents={[delegated]}
      terminalProjections={{
        [owner]: { owner, status: "completed", terminalReason: null },
      }}
      onOpenSurface={vi.fn()}
    />);

    expect(container.querySelector(
      `[data-turn-id="${staleTurn.id}"] [data-active-work-region]`,
    )).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop Settled reviewer" }))
      .not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guide parent" }))
      .not.toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: "Stop Codex · Codex App Server run",
    })).not.toBeInTheDocument();
    expect(container.querySelector("[data-active-work-region] .turn-working-heading")).toHaveTextContent("Working for");
  });

  it("renders delegated, retrying, and exact-process cancellation as live states", () => {
    const { container, onStop, rerender } = renderState({
      runState: {
        state: "delegated",
        providerState: "thread/running",
        revision: 3,
      },
    });
    expect(container.querySelector("[data-active-work-region]"))
      .toHaveAttribute("data-active-work-state", "delegated");
    expect(container.querySelector(".turn-working-status"))
      .toHaveTextContent("Codex · Codex App Server delegating");

    rerender(<ResponseTimeline {...stateProps({
      runState: {
        state: "retrying",
        providerState: "error/willRetry",
        revision: 4,
      },
    }, onStop)} />);
    expect(container.querySelector("[data-active-agent-phase=retrying]"))
      .toBeInTheDocument();
    expect(container.querySelector(".turn-working-status"))
      .toHaveTextContent("Codex · Codex App Server retrying");

    rerender(<ResponseTimeline {...stateProps({
      runState: {
        state: "cancelling",
        providerState: "cancel/requested",
        revision: 5,
      },
    }, onStop)} />);
    expect(container.querySelector("[data-active-work-state=cancelling]"))
      .toBeInTheDocument();
    expect(container.querySelector(".turn-working-status"))
      .toHaveTextContent("Codex · Codex App Server stopping");
    expect(container.querySelector(".turn-working-state")).toHaveAttribute("data-working-header", "lifecycle");
    expect(container.querySelector(".turn-working-copy strong")).not.toHaveClass("visually-hidden");
    expect(container.querySelector(".turn-working-live-line")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Stop /u })).toBeNull();
    expect(onStop).not.toHaveBeenCalled();
  });

  it("says how long the provider has been silent on the working line once it passes three minutes", () => {
    vi.useFakeTimers();
    try {
      const now = Date.parse("2026-08-12T12:10:00.000Z");
      vi.setSystemTime(now);
      const onStop = vi.fn<() => void>();
      const summary = (providerActivityAt: string, runState?: AgentTurn["runState"], id = "turn-agent-loading") => ({
        conversationId,
        turn: {
          ...agentTurn("running", runState),
          id,
          providerActivityAt,
        } as unknown as NonNullable<React.ComponentProps<typeof ResponseTimeline>["latestTurnSummary"]>["turn"],
      });
      const quietSince = new Date(now - PROVIDER_SILENCE_NOTICE_MS - PROVIDER_ACTIVITY_PUBLISH_INTERVAL_MS).toISOString();
      const props = (latestTurnSummary: ReturnType<typeof summary>, runState?: AgentTurn["runState"]) => ({
        ...stateProps({ runState }, onStop),
        latestTurnSummary,
      });
      const elapsed = (container: HTMLElement) => container.querySelector(".turn-working-elapsed");

      const { container, rerender } = render(<ResponseTimeline {...props(summary(quietSince))} />);
      expect(elapsed(container)).toHaveTextContent("No output for 3 min");
      expect(container.querySelector(".turn-working-silence")).toHaveAttribute("aria-live", "polite");

      act(() => { vi.advanceTimersByTime(60_000); });
      expect(elapsed(container)).toHaveTextContent("No output for 4 min");

      rerender(<ResponseTimeline {...props(summary(new Date(Date.now()).toISOString()))} />);
      expect(elapsed(container)).not.toHaveTextContent("No output");

      rerender(<ResponseTimeline {...props(summary(quietSince, undefined, "another-turn"))} />);
      expect(elapsed(container)).not.toHaveTextContent("No output");

      const waiting = { state: "waiting-for-approval" as const, providerState: null, revision: 2 };
      rerender(<ResponseTimeline {...props(summary(quietSince, waiting), waiting)} />);
      expect(container).not.toHaveTextContent("No output");

      const cancelling = { state: "cancelling" as const, providerState: null, revision: 3 };
      rerender(<ResponseTimeline {...props(summary(quietSince, cancelling), cancelling)} />);
      expect(container).not.toHaveTextContent("No output");
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the bottom live line while the answer itself streams", () => {
    const { container } = renderState({ streamingChannel: "text", streamingText: "Here is the plan" });
    expect(container.querySelector("[data-active-work-region]")).toHaveAttribute("data-active-agent-phase", "responding");
    expect(container.querySelector(".turn-working-heading")).toHaveTextContent("Working for");
    expect(container.querySelector(".turn-working-live-line")).toBeNull();
  });

  it("leaves stopping to the composer while the live header keeps the stopping state", () => {
    const { container, onStop } = renderState({
      runState: { state: "cancelling", providerState: "cancel/requested", revision: 5 },
    });
    expect(container.querySelector(".turn-working-status")).toHaveTextContent("Codex · Codex App Server stopping");
    expect(container.querySelector(".turn-working-separator")).toHaveTextContent("·");
    expect(screen.queryByRole("button", { name: /^Stop /u })).toBeNull();
    expect(onStop).not.toHaveBeenCalled();
  });
});
