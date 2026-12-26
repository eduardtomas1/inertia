import { readFileSync } from "node:fs";

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { ResponseTimeline } from "../../src/renderer/src/components/ResponseTimeline";
import type { ResponseTimelineProps } from "../../src/renderer/src/components/ResponseTimeline";
import { LiveElapsed } from "../../src/renderer/src/components/response-timeline/activity";
import { TurnEditSurfaceProvider } from "../../src/renderer/src/components/response-timeline/turnEditSurface";
import type { ForkCommandRunner } from "../../src/renderer/src/components/orchestration/fork-surface";
import {
  registerComposerEditRestoreTarget,
  type ComposerEditDraft,
  type ComposerEditRestoreDetail,
} from "../../src/renderer/src/utils/composerEditRestore";
import { PROVIDER_STOP_NOTICE_TITLE } from "../../src/shared/activity-display";
import type {
  AgentActivity,
  AgentApprovalRequest,
  AgentReasoning,
  AgentTurn,
  ChatMessage,
  SubagentTrace,
  TurnGitArtifact,
} from "../../src/shared/contracts";

const conversationId = "16161616-1616-4161-8161-161616161616";
const css = readFileSync("src/renderer/src/styles.css", "utf8")
  .replace(/\r\n?/gu, "\n");

function at(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `2030-05-01T10:${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}.000Z`;
}

function twin(trace: SubagentTrace): SubagentTrace[] {
  return [trace, { ...trace, id: `${trace.id}-twin`, providerName: "Twin" }];
}

function cssBlock(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} should exist`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

interface TurnFixture {
  id: string;
  status?: AgentTurn["status"];
  providerId?: AgentTurn["providerId"];
  completedAt?: string | null;
  answer?: string | null;
  request?: string;
  requestAttachments?: ChatMessage["attachments"];
  commentary?: Array<[string, string, number]>;
  activities?: Array<Partial<AgentActivity> & { id: string }>;
  reasoning?: string;
  start?: number;
}

function agentTurn(fixture: TurnFixture): AgentTurn {
  const start = fixture.start ?? 0;
  const status = fixture.status ?? "completed";
  const active = status === "running";
  const completedAt = fixture.completedAt === undefined
    ? active ? null : at(start + 62)
    : fixture.completedAt;
  return {
    id: fixture.id,
    conversationId,
    runId: `run-${fixture.id}`,
    userMessageId: `request-${fixture.id}`,
    terminalAssistantMessageId: fixture.answer === null || active ? null : `answer-${fixture.id}`,
    providerId: fixture.providerId ?? "codex",
    modelSelection: {
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      backendProfileDisplayName: "Codex App Server",
      backendConfigurationRevision: 1,
      modelId: "gpt-5.6",
      alias: null,
      reasoningEffort: "high",
      contextWindowOverride: null,
      providerOptions: {},
      capabilities: [],
    },
    continuationIdentity: {
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      backendConfigurationRevision: 1,
      endpointIdentity: null,
      modelIdentity: "gpt-5.6",
    },
    harnessId: "codex-app-server",
    backendProfileId: "native:codex:app-server",
    model: "gpt-5.6",
    modelAlias: null,
    reasoningEffort: "high",
    interactionMode: "build",
    accessMode: "supervised",
    providerSessionBefore: null,
    providerSessionAfter: null,
    requestedAt: at(start),
    startedAt: at(start),
    completedAt,
    status,
    terminalReason: null,
    checkpointId: null,
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: 1,
    association: "authoritative",
    createdAt: at(start),
    updatedAt: completedAt ?? at(start + 5),
  };
}

function message(
  turnId: string,
  id: string,
  role: ChatMessage["role"],
  content: string,
  seconds: number,
  attachments: ChatMessage["attachments"] = [],
): ChatMessage {
  return { id, conversationId, turnId, role, content, attachments, createdAt: at(seconds) };
}

function records(fixture: TurnFixture): {
  turn: AgentTurn;
  messages: ChatMessage[];
  activities: AgentActivity[];
  reasonings: AgentReasoning[];
} {
  const turn = agentTurn(fixture);
  const start = fixture.start ?? 0;
  const messages = [
    message(turn.id, turn.userMessageId, "user", fixture.request ?? "Tidy the parser.", start, fixture.requestAttachments),
    ...(fixture.commentary ?? []).map(([id, content, seconds]) =>
      message(turn.id, id, "assistant", content, start + seconds)),
  ];
  if (turn.terminalAssistantMessageId) {
    messages.push(message(turn.id, turn.terminalAssistantMessageId, "assistant", fixture.answer ?? "The parser is tidy.", start + 61));
  }
  const activities = (fixture.activities ?? []).map((activity, index): AgentActivity => ({
    conversationId,
    runId: turn.runId,
    turnId: turn.id,
    kind: "tool",
    title: "Read parser",
    detail: null,
    status: "completed",
    createdAt: at(start + 10 + index),
    ...activity,
  }));
  const reasonings: AgentReasoning[] = fixture.reasoning
    ? [{
        id: `reasoning-${turn.id}`,
        conversationId,
        runId: turn.runId,
        turnId: turn.id,
        content: fixture.reasoning,
        status: "completed",
        createdAt: at(start + 2),
      }]
    : [];
  return { turn, messages, activities, reasonings };
}

const noop = (): void => undefined;
const respond = async (): Promise<void> => undefined;

function props(
  fixtures: TurnFixture[],
  update: Partial<ResponseTimelineProps> = {},
): ResponseTimelineProps {
  const built = fixtures.map(records);
  return {
    turns: built.map(({ turn }) => turn),
    messages: built.flatMap(({ messages }) => messages),
    activities: built.flatMap(({ activities }) => activities),
    reasonings: built.flatMap(({ reasonings }) => reasonings),
    plans: [],
    checkpoints: [],
    projectRoot: "/workspace",
    projectId: "project-fold",
    conversationId,
    streamingText: "",
    streamingReasoning: "",
    streamingChannel: null,
    approvals: [],
    inputRequests: [],
    showTimestamps: true,
    showThinking: true,
    defaultCodeWrap: false,
    autoCollapseWorkLog: true,
    showChangedFileSummaries: true,
    checkpointRestoreDisabled: false,
    onRespondToApproval: respond,
    onRespondToInput: respond,
    onRevertCheckpoint: noop,
    onOpenTurnDiff: noop,
    onCompareTurnArtifacts: noop,
    onOpenTurnFile: noop,
    onStop: noop,
    ...update,
  };
}

function gitArtifact(turnId: string): TurnGitArtifact {
  return {
    id: `artifact-${turnId}`,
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
    capturedAt: at(62),
    terminalAssistantMessageId: null,
    failureReason: null,
    insertions: 3,
    deletions: 1,
    files: [{
      path: "src/parser.ts",
      previousPath: null,
      status: "M",
      insertions: 3,
      deletions: 1,
      binary: false,
      untracked: false,
      staged: false,
      unstaged: true,
      indexStatus: " ",
      worktreeStatus: "M",
    }],
  } as TurnGitArtifact;
}

const working: TurnFixture = {
  id: "turn-worked",
  requestAttachments: [{
    id: "11111111-1111-4111-8111-111111111111",
    name: "parser.png",
    path: "/workspace/parser.png",
    mimeType: "image/png",
    size: 2_048,
  }],
  commentary: [["interim", "Reading the parser before editing it.", 5]],
  activities: [
    { id: "read-parser" },
    { id: "run-tests", kind: "command", title: "Run tests", detail: "Command:\nnpm test" },
    { id: "compacted", kind: "status", title: "Context compacted", createdAt: at(30) },
  ],
  reasoning: "**Plan**\nRead first, then edit.",
};

function foldToggle(turnId: string): HTMLButtonElement {
  const section = document.querySelector<HTMLElement>(`[data-turn-id='${turnId}']`);
  if (!section) throw new Error(`Missing turn ${turnId}`);
  return within(section).getByRole("button", { name: /^(?:Worked|Stopped)/u }) as HTMLButtonElement;
}

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, "inertia");
});

describe("finished-turn fold", () => {
  it("folds interim prose, routine work, thinking and settled subagents behind one row", () => {
    render(<ResponseTimeline {...props([working], {
      gitArtifacts: [gitArtifact(working.id)],
      subagents: [{ id: "trace-1", turnId: working.id, isLive: false, status: "completed" } as SubagentTrace],
    })} />);

    const toggle = foldToggle(working.id);
    expect(toggle).toHaveAccessibleName("Worked for 1m 2s");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle.closest(".turn-fold-row")?.querySelector("time"))
      .toHaveAttribute("dateTime", at(0));
    expect(screen.queryByText("Reading the parser before editing it.")).not.toBeInTheDocument();
    expect(document.querySelector("[data-activity-group]")).toBeNull();
    expect(document.querySelector(".turn-thinking")).toBeNull();
    expect(document.querySelector(".subagent-group")).toBeNull();

    expect(screen.getByText("Tidy the parser.")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Request attachments" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Final assistant answer" })).toHaveTextContent("The parser is tidy.");
    expect(document.querySelector(".turn-changed-files")).not.toBeNull();
    expect(document.querySelector(".context-compaction-separator")).not.toBeNull();
    const answer = screen.getByRole("article", { name: "Final assistant answer" });
    expect(toggle.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps a live or failed subagent in view while the rest of the work folds", () => {
    const view = render(<ResponseTimeline {...props([working], {
      subagents: twin({ id: "trace-live", turnId: working.id, isLive: true, status: "running" } as SubagentTrace),
    })} />);

    expect(foldToggle(working.id)).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "2 subagents, 2 working" })).toBeVisible();
    expect(document.querySelector(".turn-fold-body .subagent-group")).toBeNull();

    view.rerender(<ResponseTimeline {...props([working], {
      subagents: twin({ id: "trace-failed", turnId: working.id, isLive: false, status: "failed" } as SubagentTrace),
    })} />);
    expect(foldToggle(working.id)).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "2 subagents, 2 failed" })).toBeVisible();
    expect(document.querySelector(".turn-fold-body .subagent-group")).toBeNull();
  });

  it("moves a settled subagent group into the fold body, where the agent started in the turn's work", async () => {
    const user = userEvent.setup();
    const trace = { id: "trace-done", turnId: working.id, isLive: false, status: "completed", createdAt: at(7), updatedAt: at(40) } as SubagentTrace;
    render(<ResponseTimeline {...props([working], { subagents: twin(trace) })} />);

    expect(document.querySelector(".subagent-group")).toBeNull();
    await user.click(foldToggle(working.id));
    const body = document.getElementById(foldToggle(working.id).getAttribute("aria-controls")!)!;
    const group = within(body).getByRole("button", { name: "2 subagents, 2 done" });
    expect(document.querySelectorAll(".subagent-group")).toHaveLength(1);
    const before = within(body).getByText("Reading the parser before editing it.");
    const after = body.querySelector("[data-activity-group]")!;
    expect(before.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(group.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(group.closest(".subagent-group")).toHaveClass("is-idle");

    await user.click(foldToggle(working.id));
    expect(document.querySelector(".subagent-group")).toBeNull();
  });

  it("keeps the fold for a settled turn whose only work is its subagents", async () => {
    const user = userEvent.setup();
    const quiet: TurnFixture = { id: "turn-agents-only" };
    const trace = { id: "trace-only", turnId: quiet.id, isLive: false, status: "completed" } as SubagentTrace;
    render(<ResponseTimeline {...props([quiet], { subagents: [trace] })} />);

    expect(foldToggle(quiet.id)).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector(".subagent-group")).toBeNull();
    await user.click(foldToggle(quiet.id));
    expect(document.querySelector(".turn-fold-body .subagent-group")).not.toBeNull();
  });

  it("keeps a called custom agent beside the answer and out of the subagent group's count", async () => {
    const user = userEvent.setup();
    const call = {
      id: "trace-called",
      turnId: working.id,
      customAgentId: "agent-reviewer",
      providerName: "Code reviewer",
      isLive: false,
      status: "completed",
      createdAt: at(4),
      updatedAt: at(5),
    } as SubagentTrace;
    const helper = { id: "trace-helper", turnId: working.id, isLive: false, status: "completed", createdAt: at(6) } as SubagentTrace;
    const view = render(<ResponseTimeline {...props([working], { subagents: [call, ...twin(helper)] })} />);

    const calledAgent = screen.getByRole("region", { name: "Called agent Code reviewer" });
    expect(calledAgent.closest(".turn-fold-body")).toBeNull();
    expect(document.querySelector(".subagent-group")).toBeNull();
    await user.click(foldToggle(working.id));
    const body = document.getElementById(foldToggle(working.id).getAttribute("aria-controls")!)!;
    expect(within(body).getByRole("button", { name: "2 subagents, 2 done" })).toBeVisible();
    expect(screen.getAllByRole("region", { name: /^Called agent / })).toHaveLength(1);

    view.rerender(<ResponseTimeline {...props([working], { subagents: [call] })} />);
    expect(document.querySelector(".subagent-group")).toBeNull();
    expect(screen.getByRole("region", { name: "Called agent Code reviewer" }).closest(".turn-fold-body")).toBeNull();
  });

  it("keeps a called custom agent out of the subagent group once the group is open", async () => {
    const user = userEvent.setup();
    const call = {
      id: "trace-called-open",
      turnId: working.id,
      customAgentId: "agent-reviewer",
      providerName: "Code reviewer",
      isLive: false,
      status: "completed",
      createdAt: at(4),
      updatedAt: at(5),
    } as SubagentTrace;
    const helper = {
      id: "trace-helper-open",
      turnId: working.id,
      providerName: "Helper",
      isLive: false,
      status: "completed",
      createdAt: at(6),
    } as SubagentTrace;
    render(<ResponseTimeline {...props([working], { subagents: [call, ...twin(helper)], onOpenSurface: vi.fn() })} />);

    await user.click(foldToggle(working.id));
    await user.click(screen.getByRole("button", { name: "2 subagents, 2 done" }));
    const list = screen.getByRole("list", { name: "Subagents" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).queryByText("Code reviewer")).toBeNull();
    expect(screen.getByRole("button", { name: "2 subagents, 2 done" })).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps a group that was live while watched outside the fold until the turn mounts again", async () => {
    const user = userEvent.setup();
    const live = { id: "trace-live", turnId: working.id, isLive: true, status: "running" } as SubagentTrace;
    const view = render(<ResponseTimeline {...props([working], { subagents: twin(live) })} />);

    await user.click(foldToggle(working.id));
    const group = screen.getByRole("button", { name: "2 subagents, 2 working" });
    expect(group.closest(".turn-fold-body")).toBeNull();
    expect(group.closest(".subagent-group")).toHaveAttribute("data-subagent-group", "live");
    expect(foldToggle(working.id).compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    group.focus();

    const done = { ...live, isLive: false, status: "completed" } as SubagentTrace;
    view.rerender(<ResponseTimeline {...props([working], { subagents: twin(done) })} />);
    const settled = screen.getByRole("button", { name: "2 subagents, 2 done" });
    expect(settled).toBe(group);
    expect(settled).toHaveFocus();
    expect(settled.closest(".turn-fold-body")).toBeNull();
    expect(document.querySelectorAll(".subagent-group")).toHaveLength(1);

    await user.click(foldToggle(working.id));
    expect(screen.getByRole("button", { name: "2 subagents, 2 done" })).toBeVisible();

    view.unmount();
    render(<ResponseTimeline {...props([working], { subagents: twin(done) })} />);
    expect(document.querySelector(".subagent-group")).toBeNull();
    await user.click(foldToggle(working.id));
    expect(screen.getByRole("button", { name: "2 subagents, 2 done" }).closest(".turn-fold-body")).not.toBeNull();
  });

  it("moves focus to the fold toggle when a focused group or agent row leaves the transcript", async () => {
    const user = userEvent.setup();
    const quiet: TurnFixture = { id: "turn-review", activities: [{ id: "read-review" }] };
    const review = { id: "trace-review", turnId: quiet.id, isLive: false, status: "unknown", providerName: "Checker" } as SubagentTrace;
    const view = render(<ResponseTimeline {...props([quiet], { subagents: twin(review), onOpenSurface: vi.fn() })} />);

    const group = screen.getByRole("button", { name: "2 subagents, 2 need review" });
    expect(group.closest(".turn-fold-body")).toBeNull();
    expect(foldToggle(quiet.id)).toHaveAttribute("aria-expanded", "false");
    group.focus();
    view.rerender(<ResponseTimeline {...props([quiet], {
      subagents: twin({ ...review, status: "completed" }),
      onOpenSurface: vi.fn(),
    })} />);
    expect(document.querySelector(".subagent-group")).toBeNull();
    await waitFor(() => expect(foldToggle(quiet.id)).toHaveFocus());

    view.rerender(<ResponseTimeline {...props([quiet], { subagents: twin(review), onOpenSurface: vi.fn() })} />);
    await user.click(screen.getByRole("button", { name: "2 subagents, 2 need review" }));
    const row = screen.getByRole("button", { name: "Open Checker in Background tasks, Needs review" });
    row.focus();
    view.rerender(<ResponseTimeline {...props([quiet], {
      subagents: twin({ ...review, status: "completed" }),
      onOpenSurface: vi.fn(),
    })} />);
    expect(row.isConnected).toBe(false);
    await waitFor(() => expect(foldToggle(quiet.id)).toHaveFocus());
  });

  it("shows a running turn's group live, outside any fold", () => {
    const running: TurnFixture = { id: "turn-running", status: "running", activities: [{ id: "read-running", status: "running" }] };
    const live = { id: "trace-running", turnId: running.id, isLive: true, status: "running" } as SubagentTrace;
    render(<ResponseTimeline {...props([running], { subagents: twin(live) })} />);

    const group = screen.getByRole("button", { name: "2 subagents, 2 working" });
    expect(group.closest(".turn-fold-body")).toBeNull();
    expect(document.querySelector(".turn-fold-row")).toBeNull();
    expect(group.closest(".subagent-group")).not.toHaveClass("is-idle");
  });

  it("never folds failure rows, pending approvals, a failed turn or the handoff divider", () => {
    const recovered: TurnFixture = {
      id: "turn-recovered",
      activities: [
        { id: "read-recovered" },
        { id: "failed-build", kind: "command", title: "Build failed", status: "failed" },
        { id: "provider-error", kind: "error", title: "Provider stream dropped", status: "failed" },
      ],
    };
    const failed: TurnFixture = { id: "turn-failed", status: "failed", answer: null, start: 120, activities: [{ id: "read-failed" }] };
    const waiting: TurnFixture = { id: "turn-waiting", start: 240, activities: [{ id: "read-waiting" }] };
    const handedOff: TurnFixture = { id: "turn-handed-off", providerId: "claude", start: 360, activities: [{ id: "read-handed-off" }] };
    const approval: AgentApprovalRequest = {
      id: "approval-1",
      providerId: "codex",
      conversationId,
      runId: "run-turn-waiting",
      turnId: "turn-waiting",
      kind: "command",
      title: "Approve the parser tests",
      detail: null,
      command: "npm test",
      cwd: "/workspace",
      reason: null,
      networkScope: null,
      permissionRoots: [],
      availableDecisions: ["approve", "deny", "cancel"],
    };
    render(<ResponseTimeline {...props([recovered, failed, waiting, handedOff], {
      approvals: [approval],
    })} />);

    const recoveredTurn = document.querySelector<HTMLElement>("[data-turn-id='turn-recovered']")!;
    expect(foldToggle("turn-recovered")).toHaveAttribute("aria-expanded", "false");
    const failureHeading = recoveredTurn.querySelector<HTMLElement>(".turn-fold-failure .turn-failure-heading")!;
    expect(within(failureHeading).getByText("Failed")).toBeVisible();
    expect(within(failureHeading).getByText("Provider stream dropped")).toHaveClass("turn-failure-reason");
    expect(recoveredTurn.textContent?.match(/Provider stream dropped/gu)).toHaveLength(1);
    expect(recoveredTurn.querySelector("[data-activity-group='activity-group:attention:turn-recovered']"))
      .not.toBeNull();

    const failedTurn = document.querySelector<HTMLElement>("[data-turn-id='turn-failed']")!;
    expect(failedTurn.querySelector(".turn-fold-toggle")).toBeNull();
    const failedHeading = failedTurn.querySelector<HTMLElement>(".turn-settled-summary .turn-failure-heading")!;
    expect(failedHeading.querySelector("strong")).toHaveTextContent("Failed after 1m 2s");
    expect(failedHeading.querySelector(".turn-failure-reason")).toBeNull();

    const waitingTurn = document.querySelector<HTMLElement>("[data-turn-id='turn-waiting']")!;
    expect(waitingTurn.querySelector(".turn-fold-toggle")).toBeNull();
    expect(waitingTurn.querySelector("[data-agent-request-state='approval']")).not.toBeNull();

    expect(document.querySelector("[data-response-row-id='handoff:turn-handed-off']")).not.toBeNull();
    expect(foldToggle("turn-handed-off")).toBeInTheDocument();
  });

  it("draws the provider stop notice as a visible warning, outside the folded work", () => {
    const reason = "Stop hook (project): Tests are still failing.";
    // Realistic times: the answer is written at 61 s and the notice with the settlement at 62 s.
    render(<ResponseTimeline {...props([{ id: "turn-hook-stopped", answer: "Partial report.", activities: [
      { id: "read-hook-stopped" },
      { id: "stop-notice", kind: "status", title: PROVIDER_STOP_NOTICE_TITLE, detail: reason, status: "completed",
        createdAt: at(62) },
    ] }])} />);
    const section = document.querySelector<HTMLElement>("[data-turn-id='turn-hook-stopped']")!;
    expect(foldToggle("turn-hook-stopped")).toHaveAttribute("aria-expanded", "false");
    const attention = section.querySelector<HTMLElement>("[data-activity-group='activity-group:attention:turn-hook-stopped']");
    expect(attention).not.toBeNull();
    // T3 shows the notice as a warning: drawn outside the fold, announced as one, its reason one disclosure away.
    const row = attention!.querySelector<HTMLElement>(".agent-activity")!;
    expect(row).toHaveAttribute("data-activity-severity", "warning");
    expect(row.querySelector(".agent-activity-copy")).toHaveTextContent(`Warning: ${PROVIDER_STOP_NOTICE_TITLE}`);
    expect(row.querySelector(".agent-activity-title")).toBeVisible();
    const details = within(row).getByRole("button", { name: `Details: ${PROVIDER_STOP_NOTICE_TITLE}` });
    expect(details).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(details);
    expect(details).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(details.getAttribute("aria-controls")!)).toHaveTextContent(reason);
    // Recorded difference from T3, which shows the notice after the answer: Inertia draws a turn's attention group
    // with its work, above the final answer, and moving it below would restructure the timeline's rows.
    const answer = within(section).getByText("Partial report.");
    expect(row.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("labels the fold by how the turn ended and leaves the footer without a duration", () => {
    render(<ResponseTimeline {...props([
      working,
      { id: "turn-stopped", status: "cancelled", answer: null, start: 120, completedAt: at(132), activities: [{ id: "read-stopped" }] },
      { id: "turn-untimed", start: 240, completedAt: null, activities: [{ id: "read-untimed" }] },
      { id: "turn-answer-only", start: 360 },
    ])} />);

    expect(foldToggle(working.id)).toHaveAccessibleName("Worked for 1m 2s");
    expect(foldToggle("turn-stopped")).toHaveAccessibleName("Stopped after 12s");
    expect(foldToggle("turn-untimed")).toHaveAccessibleName("Worked");

    const workedFooter = document.querySelector(`[data-turn-id='${working.id}'] .turn-meta`)!;
    expect(workedFooter.querySelector(".turn-duration")).toBeNull();
    expect(workedFooter.querySelector("time")).not.toBeNull();
    expect(within(workedFooter as HTMLElement).getByRole("button", { name: "Run details" })).toBeInTheDocument();
    expect(document.querySelector("[data-turn-id='turn-stopped'] .turn-meta [data-turn-status]")).toBeNull();
    expect(document.querySelector("[data-turn-id='turn-stopped'] .turn-fold-row")).toHaveAttribute("data-turn-status", "cancelled");
    expect(document.querySelectorAll(`[data-turn-id='${working.id}'] [data-turn-status]`)).toHaveLength(1);

    const answerOnly = document.querySelector<HTMLElement>("[data-turn-id='turn-answer-only']")!;
    expect(answerOnly.querySelector(".turn-fold-toggle")).toBeNull();
    expect(answerOnly.querySelector(".turn-duration")).toHaveTextContent(/^Worked for 1m 2s$/u);
  });

  it("keeps the duration as a static row when a completed turn has neither work nor an answer", () => {
    render(<ResponseTimeline {...props([{ id: "turn-silent", answer: null }])} />);

    const silent = document.querySelector<HTMLElement>("[data-turn-id='turn-silent']")!;
    expect(silent.querySelector(".turn-fold-toggle")).toBeNull();
    expect(silent.querySelector("[data-turn-fold-row='static']")).toHaveTextContent("Worked for 1m 2s");
    expect(silent.querySelector(".turn-meta")).toBeNull();
  });

  it("expands with the keyboard, restores the chronology, and keeps the choice for the session", async () => {
    const user = userEvent.setup();
    const other: TurnFixture = { id: "turn-other", start: 120, activities: [{ id: "read-other" }] };
    const view = render(<ResponseTimeline {...props([working, other])} />);
    const toggle = foldToggle(working.id);

    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const body = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(body).not.toHaveAttribute("hidden");
    const interim = within(body).getByText("Reading the parser before editing it.");
    expect(interim.closest("article")?.querySelector(".turn-block-time time"))
      .toHaveAttribute("dateTime", at(5));
    expect(body.querySelector("[data-activity-group]")).not.toBeNull();
    expect(body.querySelector(".turn-thinking")).not.toBeNull();
    expect(foldToggle("turn-other")).toHaveAttribute("aria-expanded", "false");

    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Reading the parser before editing it.")).not.toBeInTheDocument();

    await user.keyboard("{Enter}");
    view.unmount();
    render(<ResponseTimeline {...props([working, other])} />);
    expect(foldToggle(working.id)).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Reading the parser before editing it.")).toBeInTheDocument();
    expect(foldToggle("turn-other")).toHaveAttribute("aria-expanded", "false");
  });

  it("reaches the fold row in the timeline's tab order", async () => {
    const user = userEvent.setup();
    render(<ResponseTimeline {...props([{ ...working, requestAttachments: [] }])} />);

    await user.tab();
    expect(screen.getByRole("button", { name: "Copy message" })).toHaveFocus();
    await user.tab();
    expect(foldToggle(working.id)).toHaveFocus();
  });

  it("follows the work-log setting until the reader chooses", () => {
    render(<ResponseTimeline {...props([working], { autoCollapseWorkLog: false })} />);

    expect(foldToggle(working.id)).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Reading the parser before editing it.")).toBeInTheDocument();
  });

  it("swaps the running header for the fold row in the same place", () => {
    const running: TurnFixture = { ...working, status: "running" };
    const view = render(<ResponseTimeline {...props([running])} />);
    const rail = document.querySelector(".turn-execution-rail");
    expect(rail).toHaveClass("is-live");
    expect(rail?.firstElementChild).toHaveClass("turn-working-state");

    view.rerender(<ResponseTimeline {...props([working])} />);
    const settledRail = document.querySelector(".turn-execution-rail");
    expect(settledRail).toBe(rail);
    expect(settledRail).toHaveAttribute("data-turn-fold", "closed");
    expect(document.querySelector(".turn-working-state")).toBeNull();
    expect(settledRail?.querySelector(".turn-fold-row")).not.toBeNull();
    expect(document.querySelector(`[data-turn-id='${working.id}']`)).toHaveClass("is-settling");

    for (const selector of [".turn-working-state", ".turn-fold-row"]) {
      expect(cssBlock(selector)).toContain("min-height: var(--ledger-row)");
    }
    expect(cssBlock(".turn-working-state")).toContain("border-bottom: 1px solid var(--transcript-rule)");
    expect(cssBlock(".turn-fold-row")).not.toContain("border");
    expect(cssBlock(".response-turn.is-settling .turn-execution-rail.is-settled"))
      .toContain("animation: quiet-ledger-settle-in var(--dur) var(--ease) both");
    const keyframes = css.slice(css.indexOf("@keyframes quiet-ledger-settle-in"));
    expect(keyframes.slice(0, keyframes.indexOf("}\n}"))).not.toContain("transform");
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain(".response-turn.is-settling .turn-execution-rail.is-settled");
  });

  it("gives every failure summary the same two-line block with no rule under it", () => {
    expect(cssBlock(".turn-work-log.is-settled .turn-settled-summary")).not.toContain("border-bottom");
    expect(cssBlock(".turn-work-log.is-settled .turn-settled-summary:has(.turn-failure-reason)"))
      .toContain("align-items: flex-start");
    expect(cssBlock(".turn-failure-heading > strong")).toContain("color: var(--status-failed)");
    expect(css).not.toContain(".turn-fold-failure > .turn-settled-summary:has(");
  });

  it("styles the fold row as quiet chrome with a rotating chevron and a revealed time", () => {
    expect(cssBlock(".turn-fold-row")).toContain("font-size: var(--text-sm)");
    expect(cssBlock(".turn-fold-row")).toContain("color: var(--text-muted)");
    expect(cssBlock(".turn-fold-row")).toContain("font-weight: 400");
    expect(cssBlock(".turn-fold-chevron")).toContain("transition: transform var(--dur) var(--ease)");
    expect(cssBlock('.turn-fold-toggle[aria-expanded="true"] .turn-fold-chevron'))
      .toContain("transform: rotate(90deg)");
    expect(cssBlock(".turn-fold-time")).toContain("opacity: 0");
    expect(cssBlock(".turn-fold-row:is(:hover, :focus-within) .turn-fold-time")).toContain("opacity: 1");
    expect(css).toMatch(/@media \(pointer: coarse\) \{\n {2}\.turn-fold-time,\n {2}\.turn-block-time \{\n {4}opacity: 1;/u);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\n {2}\.turn-fold-chevron,\n {2}\.turn-fold-time,\n {2}\.turn-block-time \{\n {4}transition: none;/u);
  });

  it("renders summaries of grouped work as sentences inside the open fold", async () => {
    const user = userEvent.setup();
    render(<ResponseTimeline {...props([{
      id: "turn-sentences",
      activities: [
        { id: "first-command", kind: "command", title: "Run tests", detail: "Command:\nnpm test" },
        { id: "second-command", kind: "command", title: "Run lint", detail: "Command:\nnpm run lint" },
        { id: "read-file", detail: "Path:\nsrc/parser.ts" },
        { id: "read-again", detail: "Path:\nsrc/parser.ts" },
      ],
    }, {
      id: "turn-unnamed-reads",
      start: 120,
      activities: [
        { id: "unnamed-command", kind: "command", title: "Run tests", detail: "Command:\nnpm test" },
        { id: "unnamed-read" },
        { id: "unnamed-read-2" },
      ],
    }])} />);

    await user.click(foldToggle("turn-sentences"));
    const summary = screen.getByRole("button", { name: "Ran 2 commands, read 1 file" });
    expect(summary).toHaveTextContent("Ran 2 commands, read 1 file");
    expect(summary.querySelector(".lucide-check")).not.toBeNull();
    await user.click(foldToggle("turn-unnamed-reads"));
    expect(screen.getByRole("button", { name: "Ran 1 command, did 2 reads" }))
      .toHaveTextContent("Ran 1 command, did 2 reads");
  });

  it("unmounts the fold row when an approval arrives on an already folded turn and shows the approval", async () => {
    const user = userEvent.setup();
    const view = render(<ResponseTimeline {...props([working])} />);
    await user.click(foldToggle(working.id));
    expect(foldToggle(working.id)).toHaveAttribute("aria-expanded", "true");
    const approval: AgentApprovalRequest = {
      id: "approval-late",
      providerId: "codex",
      conversationId,
      runId: `run-${working.id}`,
      turnId: working.id,
      kind: "command",
      title: "Approve the cleanup",
      detail: null,
      command: "npm run clean",
      cwd: "/workspace",
      reason: null,
      networkScope: null,
      permissionRoots: [],
      availableDecisions: ["approve", "deny", "cancel"],
    };
    view.rerender(<ResponseTimeline {...props([working], { approvals: [approval] })} />);
    const turn = document.querySelector<HTMLElement>(`[data-turn-id='${working.id}']`)!;
    expect(turn.querySelector(".turn-fold-row")).toBeNull();
    expect(turn.querySelector(".turn-fold-toggle")).toBeNull();
    expect(turn.querySelector("[data-agent-request-state='approval']")).not.toBeNull();
    expect(within(turn).getByRole("group", { name: "Approve the cleanup" })).toBeVisible();
    expect(within(turn).getByText("npm run clean")).toBeVisible();
  });

  it("shows No file changes in Run details for a quiet turn whose capture found none", async () => {
    const user = userEvent.setup();
    const quiet: TurnFixture = { id: "turn-unchanged" };
    render(<ResponseTimeline {...props([quiet], {
      gitArtifacts: [{ ...gitArtifact(quiet.id), files: [], insertions: 0, deletions: 0 }],
    })} />);
    const turn = document.querySelector<HTMLElement>(`[data-turn-id='${quiet.id}']`)!;
    expect(within(turn).queryByText("No file changes")).toBeNull();
    await user.click(within(turn).getByRole("button", { name: "Run details" }));
    expect(within(turn).getByText("No file changes")).toBeVisible();
  });
});

describe("subagent group inside a turn", () => {
  const runningTurn: TurnFixture = {
    id: "turn-live-agents",
    status: "running",
    activities: [{ id: "read-live", status: "running" }],
  };
  const liveTrace = (update: Partial<SubagentTrace> = {}): SubagentTrace => ({
    id: "trace-live-agent",
    turnId: runningTurn.id,
    providerId: "codex",
    providerName: "Explorer",
    providerRole: null,
    isLive: true,
    status: "running",
    description: "Map the parser.",
    progress: "Reading lexer.ts",
    result: null,
    durationMs: null,
    createdAt: at(1),
    updatedAt: at(2),
    ...update,
  } as SubagentTrace);

  function transcriptAt(distanceFromLatest: number): { current: HTMLDivElement } {
    const element = document.createElement("div");
    Object.defineProperties(element, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1_400 },
      scrollTop: { configurable: true, writable: true, value: 1_000 - distanceFromLatest },
    });
    return { current: element };
  }

  it("keeps following the latest output when the group is toggled at the bottom of the running turn", async () => {
    const user = userEvent.setup();
    const onReaderNavigationIntent = vi.fn();
    const scrollElementRef = transcriptAt(0);
    const view = render(<ResponseTimeline {...props([runningTurn], {
      subagents: twin(liveTrace()),
      followsLatest: true,
      scrollElementRef,
      onReaderNavigationIntent,
    })} />);
    const group = screen.getByRole("button", { name: "2 subagents, 2 working" });
    await user.click(group);
    expect(group).toHaveAttribute("aria-expanded", "true");
    await user.click(group);
    expect(group).toHaveAttribute("aria-expanded", "false");
    expect(onReaderNavigationIntent).not.toHaveBeenCalled();

    view.rerender(<ResponseTimeline {...props([runningTurn], {
      subagents: twin(liveTrace()),
      followsLatest: false,
      scrollElementRef,
      onReaderNavigationIntent,
    })} />);
    await user.click(group);
    expect(onReaderNavigationIntent).toHaveBeenCalledTimes(1);
  });

  it("treats a group or fold toggle in a settled turn as reading history only away from the latest message", async () => {
    const user = userEvent.setup();
    const onReaderNavigationIntent = vi.fn();
    const settledTurn: TurnFixture = { id: runningTurn.id, activities: [{ id: "read-settled" }] };
    const atLatest = transcriptAt(0);
    const view = render(<ResponseTimeline {...props([settledTurn], {
      subagents: twin(liveTrace({ status: "failed", isLive: false })),
      followsLatest: true,
      scrollElementRef: atLatest,
      onReaderNavigationIntent,
    })} />);
    await user.click(screen.getByRole("button", { name: "2 subagents, 2 failed" }));
    await user.click(foldToggle(settledTurn.id));
    expect(foldToggle(settledTurn.id)).toHaveAttribute("aria-expanded", "true");
    expect(onReaderNavigationIntent).not.toHaveBeenCalled();

    view.rerender(<ResponseTimeline {...props([settledTurn], {
      subagents: twin(liveTrace({ status: "failed", isLive: false })),
      followsLatest: true,
      scrollElementRef: transcriptAt(400),
      onReaderNavigationIntent,
    })} />);
    await user.click(screen.getByRole("button", { name: "2 subagents, 2 failed" }));
    expect(onReaderNavigationIntent).toHaveBeenCalledTimes(1);
    await user.click(foldToggle(settledTurn.id));
    expect(onReaderNavigationIntent).toHaveBeenCalledTimes(2);
  });

  it("shows a collapsed group's latest line once opened and its new state once an agent finishes", async () => {
    const user = userEvent.setup();
    const base = props([runningTurn], { subagents: twin(liveTrace()), onOpenSurface: vi.fn() });
    const view = render(<ResponseTimeline {...base} />);

    view.rerender(<ResponseTimeline {...base} subagents={twin(liveTrace({ progress: "Reading parser.ts", updatedAt: at(3) }))} />);
    expect(screen.getByRole("button", { name: "2 subagents, 2 working" })).toHaveAttribute("aria-expanded", "false");

    await user.click(screen.getByRole("button", { name: "2 subagents, 2 working" }));
    const row = screen.getByRole("button", { name: "Open Explorer in Background tasks, Running" });
    expect(row).toHaveAccessibleDescription("Reading parser.ts");

    view.rerender(<ResponseTimeline {...base} subagents={twin(liveTrace({ progress: "Writing the summary", updatedAt: at(4) }))} />);
    expect(screen.getByRole("button", { name: "Open Explorer in Background tasks, Running" }))
      .toHaveAccessibleDescription("Writing the summary");

    view.rerender(<ResponseTimeline {...base} subagents={twin(liveTrace({ isLive: false, status: "completed", progress: "Writing the summary", updatedAt: at(5) }))} />);
    expect(screen.getByRole("button", { name: "2 subagents, 2 done" })).toBeInTheDocument();
  });
});

describe("running timer", () => {
  it("writes elapsed time to the DOM every second without re-rendering", async () => {
    vi.useFakeTimers();
    const startedAt = "2030-05-01T10:00:00.000Z";
    vi.setSystemTime(new Date(startedAt));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const commits = vi.fn();
    const view = render(
      <Profiler id="elapsed" onRender={commits}>
        <LiveElapsed startedAt={startedAt} />
      </Profiler>,
    );
    const initialCommits = commits.mock.calls.length;

    await act(async () => vi.advanceTimersByTime(3_000));
    expect(view.getByText("3s")).toBeInTheDocument();
    expect(commits).toHaveBeenCalledTimes(initialCommits);
  });
});

describe("user request meta", () => {
  it("shows the time and a Copy button beneath the bubble and copies the full message", async () => {
    const copyText = vi.fn(async () => true);
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { copyText } as unknown as typeof window.inertia,
    });
    const long = `${"A long pasted requirement. ".repeat(120)}End.`;
    render(<ResponseTimeline {...props([{ ...working, request: long }])} />);

    const bubble = screen.getByRole("article", { name: "Your request" });
    const meta = bubble.nextElementSibling as HTMLElement;
    expect(meta).toHaveClass("turn-user-request-meta");
    expect(meta.querySelector("time")).toHaveAttribute("dateTime", at(0));
    expect(bubble.querySelector("time")).toBeNull();

    fireEvent.click(within(meta).getByRole("button", { name: "Copy message" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith(long));
    expect(await within(meta).findByRole("button", { name: "Message copied" })).toBeInTheDocument();
    expect(within(meta).getByRole("status")).toHaveTextContent("Message copied.");
  });

  it("keeps Copy without the time when message timestamps are off", () => {
    render(<ResponseTimeline {...props([working], { showTimestamps: false })} />);

    const meta = document.querySelector(".turn-user-request-meta")!;
    expect(meta.querySelector("time")).toBeNull();
    expect(within(meta as HTMLElement).getByRole("button", { name: "Copy message" })).toBeInTheDocument();
  });

  it("reveals the meta row on hover or focus without shifting the transcript", () => {
    const footerCss = readFileSync("src/renderer/src/components/response-timeline/TurnFooter.css", "utf8").replace(/\r\n/gu, "\n");
    const block = (selector: string): string => {
      const start = footerCss.indexOf(`${selector} {`);
      expect(start, `${selector} should exist`).toBeGreaterThanOrEqual(0);
      return footerCss.slice(footerCss.indexOf("{", start) + 1, footerCss.indexOf("}", start));
    };
    const meta = block(".turn-user-request-meta");
    expect(meta).toContain("min-height: 26px");
    expect(meta).toContain("opacity: 0");
    expect(meta).toContain("font-size: var(--text-xs)");
    expect(meta).toContain("color: var(--text-muted)");
    expect(meta).toContain("transition: opacity 200ms var(--ease-fade)");
    expect(meta).not.toMatch(/(?:^|\s)height:/u);
    expect(block(".turn-user-request:is(:hover, :focus-within) + .turn-user-request-meta,\n.turn-user-request-meta:is(:hover, :focus-within),\n.turn-user-request-meta[data-editing],\n.turn-user-request-meta:has(> .turn-edit-outcome)"))
      .toContain("opacity: 1");
    expect(footerCss).toMatch(/@media \(pointer: coarse\) \{\n {2}\.turn-user-request-meta \{\n {4}opacity: 1;/u);
    expect(footerCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\n {2}\.turn-user-request-meta,\n {2}\.turn-meta-primary,\n {2}\.turn-run-diagnostics-toggle svg \{\n {4}transition: none;/u);
    expect(footerCss).toMatch(/@media \(forced-colors: active\) \{\n {2}\.turn-user-request-meta,\n {2}\.turn-meta-primary \{\n {4}opacity: 1;/u);
  });
});

describe("edit from here", () => {
  function rollbackResult(retainedTurnId: string | null, outcome: "unchanged" | "restored" = "unchanged") {
    return {
      type: "request.result",
      result: {
        kind: "conversation.rollback",
        conversationId,
        rollbackId: "rollback-1",
        retainedTurnId,
        rolledBackTurns: 1,
        transfer: "native",
        reason: null,
        files: { outcome, message: null },
      },
    } as never;
  }

  function renderEditable(
    fixtures: TurnFixture[],
    run: ForkCommandRunner,
    update: Partial<ResponseTimelineProps> = {},
    rolledBackTurnIds?: string[],
    surface: { canRollBackToStart?: boolean; hasOlderHistory?: boolean } = {},
  ) {
    return render(
      <TurnEditSurfaceProvider conversationId={conversationId} run={run} rolledBackTurnIds={rolledBackTurnIds}
        canRollBackToStart={surface.canRollBackToStart ?? true} hasOlderHistory={surface.hasOlderHistory ?? false}>
        <ResponseTimeline {...props(fixtures, update)} />
      </TurnEditSurfaceProvider>,
    );
  }

  function composerTarget(draft: ComposerEditDraft = { text: false, extras: false }, attached = true) {
    const restored = vi.fn<(detail: ComposerEditRestoreDetail) => void>();
    const unregister = registerComposerEditRestoreTarget(conversationId, {
      draft: () => draft,
      restore: async (detail) => {
        restored(detail);
        return {
          status: "restored",
          attachmentsRestored: attached ? detail.attachments.length : 0,
          attachmentFailure: attached ? null : "This file is no longer stored. Attach the original file again.",
        };
      },
    });
    return { restored, unregister };
  }

  const first: TurnFixture = { id: "turn-first", request: "Draft the parser." };
  const second: TurnFixture = { id: "turn-second", request: "Now add tests.", start: 120 };

  it("orders time, Edit from here and Copy under the bubble and marks only the latest turn", () => {
    renderEditable([first, second], vi.fn());
    const meta = document.querySelector<HTMLElement>("[data-turn-id='turn-second'] .turn-user-request-meta")!;
    const names = within(meta).getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    expect(names).toEqual(["Edit from here (Turn 2)", "Copy message"]);
    expect(meta.firstElementChild?.querySelector("time")).not.toBeNull();
    expect(document.querySelector("[data-turn-id='turn-second']")).toHaveAttribute("data-latest-turn", "true");
    expect(document.querySelector("[data-turn-id='turn-first']")).not.toHaveAttribute("data-latest-turn");
  });

  it("confirms inline, rewinds to the turn before this message and returns the prompt to the composer", async () => {
    const user = userEvent.setup();
    const run = vi.fn<ForkCommandRunner>(async () => rollbackResult("turn-first"));
    const { restored, unregister } = composerTarget();
    try {
      renderEditable([first, second], run);
      const trigger = screen.getByRole("button", { name: "Edit from here (Turn 2)" });
      await user.click(trigger);
      const group = screen.getByRole("group", { name: "Confirm edit from here" });
      const confirm = within(group).getByRole("button", { name: "Rewind and edit" });
      expect(confirm).toHaveFocus();
      expect(run).not.toHaveBeenCalled();
      await user.click(confirm);
      await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
      expect(run).toHaveBeenCalledWith("conversation.rollback", {
        type: "conversation.rollback",
        payload: { conversationId, turnId: "turn-first", restoreFiles: false },
      }, { reportError: false });
      expect(restored).toHaveBeenCalledWith({
        conversationId,
        messageId: "request-turn-second",
        text: "Now add tests.",
        attachments: [],
      });
      expect(await screen.findByText("Your prompt is back in the composer.")).toHaveAttribute("role", "status");
    } finally {
      unregister();
    }
  });

  it("returns the message's attachments with the prompt and reports any that could not come back", async () => {
    const user = userEvent.setup();
    const run = vi.fn<ForkCommandRunner>(async () => rollbackResult("turn-first"));
    const withFile: TurnFixture = { ...second, requestAttachments: working.requestAttachments };
    const target = composerTarget();
    try {
      const { unmount } = renderEditable([first, withFile], run);
      await user.click(screen.getByRole("button", { name: "Edit from here (Turn 2)" }));
      await user.click(screen.getByRole("button", { name: "Rewind and edit" }));
      expect(await screen.findByText("Your prompt is back in the composer with 1 attachment.")).toBeInTheDocument();
      expect(target.restored).toHaveBeenCalledWith(expect.objectContaining({
        attachments: [{ id: "11111111-1111-4111-8111-111111111111", name: "parser.png", mimeType: "image/png", size: 2_048 }],
      }));
      unmount();
    } finally {
      target.unregister();
    }
    const failing = composerTarget({ text: false, extras: false }, false);
    try {
      renderEditable([first, withFile], run);
      await user.click(screen.getByRole("button", { name: "Edit from here (Turn 2)" }));
      await user.click(screen.getByRole("button", { name: "Rewind and edit" }));
      expect(await screen.findByText(
        "Your prompt is back in the composer, but 1 attachment could not be restored. This file is no longer stored. Attach the original file again.",
      )).toHaveAttribute("data-warning", "true");
    } finally {
      failing.unregister();
    }
  });

  it("says what happens to a draft already in the composer before rewinding", async () => {
    const user = userEvent.setup();
    const target = composerTarget({ text: true, extras: true });
    try {
      renderEditable([first, second], vi.fn<ForkCommandRunner>());
      await user.click(screen.getByRole("button", { name: "Edit from here (Turn 2)" }));
      const confirm = screen.getByRole("button", { name: "Rewind and edit" });
      expect(confirm).toHaveAccessibleDescription(
        "Rewind the chat to before this message. Your prompt returns to the composer."
          + " It replaces the current draft text, which you can get back with ↓ in the composer."
          + " Attachments and context already in the composer stay there and are sent with it.",
      );
    } finally {
      target.unregister();
    }
  });

  it("asks for earlier messages instead of rewinding to the chat start when older history is not loaded", async () => {
    const user = userEvent.setup();
    const run = vi.fn<ForkCommandRunner>(async () => rollbackResult("turn-first"));
    renderEditable([first, second], run, {}, undefined, { hasOlderHistory: true });
    const earliest = screen.getByRole("button", { name: "Edit from here (Turn 1)" });
    expect(earliest).toHaveAttribute("aria-disabled", "true");
    expect(earliest).toHaveAccessibleDescription("Load earlier messages to edit from here");
    await user.click(earliest);
    expect(screen.queryByRole("group", { name: "Confirm edit from here" })).toBeNull();
    const later = screen.getByRole("button", { name: "Edit from here (Turn 2)" });
    expect(later).not.toHaveAttribute("aria-disabled");
    await user.click(later);
    await user.click(screen.getByRole("button", { name: "Rewind and edit" }));
    await waitFor(() => expect(run).toHaveBeenCalledWith("conversation.rollback", {
      type: "conversation.rollback",
      payload: { conversationId, turnId: "turn-first", restoreFiles: false },
    }, { reportError: false }));
  });

  it("keeps the chat-start rewind behind the same guard as the history rollback", () => {
    renderEditable([first, second], vi.fn<ForkCommandRunner>(), {}, undefined, { canRollBackToStart: false });
    const earliest = screen.getByRole("button", { name: "Edit from here (Turn 1)" });
    expect(earliest).toHaveAttribute("aria-disabled", "true");
    expect(earliest).toHaveAccessibleDescription("Stop the active run before editing from here");
    expect(screen.getByRole("button", { name: "Edit from here (Turn 2)" })).not.toHaveAttribute("aria-disabled");
  });

  it("rewinds the first turn to the chat start and can restore files", async () => {
    const user = userEvent.setup();
    const run = vi.fn<ForkCommandRunner>(async () => rollbackResult(null, "restored"));
    const target = composerTarget();
    onTestFinished(target.unregister);
    renderEditable([first, second], run);
    await user.click(screen.getByRole("button", { name: "Edit from here (Turn 1)" }));
    await user.click(screen.getByRole("checkbox", { name: "Also restore files" }));
    await user.click(screen.getByRole("button", { name: "Rewind and edit" }));
    await waitFor(() => expect(run).toHaveBeenCalledWith("conversation.rollback", {
      type: "conversation.rollback",
      payload: { conversationId, turnId: null, restoreFiles: true },
    }, { reportError: false }));
    expect(await screen.findByText("Your prompt is back in the composer. Files restored.")).toBeInTheDocument();
  });

  it("cancels with Escape and returns focus to the pencil", async () => {
    const user = userEvent.setup();
    const run = vi.fn<ForkCommandRunner>();
    renderEditable([first], run);
    const trigger = screen.getByRole("button", { name: "Edit from here (Turn 1)" });
    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Confirm edit from here" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit from here (Turn 1)" })).toHaveFocus());
    expect(run).not.toHaveBeenCalled();
  });

  it("reports a refused rewind and keeps the prompt out of the composer", async () => {
    const user = userEvent.setup();
    const run = vi.fn<ForkCommandRunner>(async () => ({ type: "request.error", message: "nope" }) as never);
    renderEditable([first], run);
    await user.click(screen.getByRole("button", { name: "Edit from here (Turn 1)" }));
    await user.click(screen.getByRole("button", { name: "Rewind and edit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The service did not confirm the rewind.");
  });

  it("stays inert while a run is active, skips rolled-back turns and hides without a fork runner", async () => {
    const user = userEvent.setup();
    const run = vi.fn<ForkCommandRunner>(async () => rollbackResult(null));
    const { unmount } = renderEditable([first, second], run, { checkpointRestoreDisabled: true });
    const disabled = screen.getByRole("button", { name: "Edit from here (Turn 2)" });
    expect(disabled).toHaveAttribute("aria-disabled", "true");
    expect(disabled).toHaveAccessibleDescription("Stop the active run before editing from here");
    await user.click(disabled);
    expect(screen.queryByRole("group", { name: "Confirm edit from here" })).toBeNull();
    unmount();

    const third: TurnFixture = { id: "turn-third", request: "Then the docs.", start: 240 };
    const rerun = renderEditable([first, second, third], run, {}, ["turn-second"]);
    expect(screen.queryByRole("button", { name: "Edit from here (Turn 2)" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit from here (Turn 3)" }));
    await user.click(screen.getByRole("button", { name: "Rewind and edit" }));
    await waitFor(() => expect(run).toHaveBeenLastCalledWith("conversation.rollback", {
      type: "conversation.rollback",
      payload: { conversationId, turnId: "turn-first", restoreFiles: false },
    }, { reportError: false }));
    rerun.unmount();

    render(<ResponseTimeline {...props([first])} />);
    expect(screen.queryByRole("button", { name: /Edit from here/u })).toBeNull();
  });
});
