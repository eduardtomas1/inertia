import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ResponseTimeline } from "../../src/renderer/src/components/ResponseTimeline";
import { DelegatedAgentOpenerProvider } from "../../src/renderer/src/components/orchestration/delegated-agent-opener";
import { DelegationSurfaceProvider } from "../../src/renderer/src/components/orchestration/delegation-surface";
import { SubagentGroup } from "../../src/renderer/src/components/response-timeline/SubagentGroup";
import type { AgentActivity, AgentTurn, ChatMessage, SubagentTrace } from "../../src/shared/contracts";
import type { ConversationDelegation, DelegatedTaskSummary } from "../../src/shared/orchestration-delegation";
import { taskTrace, taskTurn } from "./background-task-fixtures";
import { childId, finished, parentDelegation, PARENT_ID, SOURCE_TURN_ID, summary, taskId } from "./delegation-fixtures";

const NOW = Date.parse("2030-01-01T00:01:00.000Z");
const line = { conversationId: PARENT_ID, turnId: SOURCE_TURN_ID };
const solRoute = { providerId: "codex", harnessId: "codex-app-server", modelId: "gpt-6.2-sol", reasoningEffort: "low" };

const opus = taskTrace({
  id: "opus",
  conversationId: PARENT_ID,
  turnId: SOURCE_TURN_ID,
  providerId: "claude",
  providerName: "Check CPU usage",
  status: "completed",
  result: "CPU at 12%.",
  durationMs: 15_000,
  createdAt: "2030-01-01T00:00:00.000Z",
});

function sol(overrides: Partial<DelegatedTaskSummary> & { progress?: string | null } = {}): DelegatedTaskSummary {
  return summary(1, {
    title: "Check CPU model",
    route: solRoute,
    createdAt: "2030-01-01T00:00:01.000Z",
    updatedAt: "2030-01-01T00:00:01.000Z",
    ...overrides,
  });
}

function groupButton(): HTMLElement {
  return screen.getByRole("button", { name: /^\d+ subagents?, /u });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("delegated tasks in a turn's subagent group", () => {
  it("lists a delegated task beside the native agent started with it", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    render(<SubagentGroup {...line} subagents={[opus]} tasks={[sol()]} onOpenSurface={vi.fn()} />);
    const button = screen.getByRole("button", { name: "2 subagents, 1 working · 1 done" });
    const avatars = [...button.querySelectorAll(".subagent-group-avatars [data-provider-id]")];
    expect(avatars.map((avatar) => avatar.getAttribute("data-provider-id"))).toEqual(["claude", "codex"]);
    fireEvent.click(button);
    const list = screen.getByRole("list", { name: "Subagents" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Check CPU usage");
    const delegated = rows[1]!.querySelector(".subagent-group-agent")!;
    expect(delegated).toHaveAttribute("data-subagent-tone", "working");
    expect(delegated.querySelector(".subagent-group-agent-name")).toHaveTextContent(/^Check CPU model$/u);
    expect(delegated.querySelector(".subagent-group-agent-detail")).toHaveTextContent(/^Running$/u);
    expect(delegated.querySelector(".subagent-group-agent-status")).toBeNull();
    expect(delegated.querySelector(".visually-hidden")).toHaveTextContent(/^Running$/u);
    expect(delegated.querySelector(".subagent-elapsed")).toHaveTextContent(/^59s$/u);
    expect(delegated.querySelector("[data-provider-id]")).toHaveAttribute("data-provider-id", "codex");
  });

  it("orders rows by when each agent started", async () => {
    const user = userEvent.setup();
    const early = sol({ createdAt: "2029-12-31T23:59:59.000Z" });
    render(<SubagentGroup {...line} subagents={[opus]} tasks={[early]} />);
    await user.click(groupButton());
    const names = [...document.querySelectorAll(".subagent-group-agent-name")].map((name) => name.textContent);
    expect(names).toEqual(["Check CPU model", "Check CPU usage"]);
  });

  it("draws a turn's only delegated task as its member row, with its result as the detail", () => {
    render(<SubagentGroup {...line} subagents={[]} tasks={[finished(1, { title: "Check CPU model", route: solRoute, resultPreview: "**CPU**: [Ryzen 7](https://example.com) 7840U" })]} />);
    expect(screen.queryByRole("button", { name: /subagent/u })).toBeNull();
    const row = document.querySelector(".subagent-group.is-single .subagent-group-agent")!;
    expect(row).toHaveAttribute("data-subagent-tone", "done");
    expect(row.querySelector(".subagent-group-agent-detail")).toHaveTextContent(/^\*\*CPU\*\*: Ryzen 7 7840U$/u);
  });

  it("shows a running task's progress, and a failed task's reason in the failed colour", () => {
    const view = render(<SubagentGroup {...line} subagents={[]} tasks={[sol({ progress: "Reading /proc/cpuinfo" })]} />);
    expect(document.querySelector(".subagent-group-agent-detail")).toHaveTextContent(/^Reading \/proc\/cpuinfo$/u);
    expect(document.querySelector(".subagent-group-agent-status")).toHaveTextContent(/^Running$/u);
    view.unmount();
    render(<SubagentGroup {...line} subagents={[]} tasks={[finished(1, { title: "Check CPU model", route: solRoute, status: "failed", resultPreview: "Codex rejected a protocol request: model not found" })]} />);
    const detail = document.querySelector(".subagent-group-agent-detail")!;
    expect(detail).toHaveTextContent(/^Codex rejected a protocol request: model not found$/u);
    expect(detail).toHaveAttribute("data-failed");
    expect(document.querySelector(".subagent-group-agent-status")).toHaveTextContent(/^Failed$/u);
  });

  it("opens the delegated task's child chat through the delegated agent opener", async () => {
    const user = userEvent.setup();
    const openAgent = vi.fn(() => true);
    render(
      <DelegatedAgentOpenerProvider value={openAgent} openNativeAgent={null}>
        <SubagentGroup {...line} subagents={[opus]} tasks={[sol()]} onOpenSurface={vi.fn()} />
      </DelegatedAgentOpenerProvider>,
    );
    await user.click(groupButton());
    const row = screen.getByRole("button", { name: "Open agent for Check CPU model, Running" });
    expect(row).toHaveAccessibleDescription("Running");
    expect(row.querySelector(".subagent-group-agent-chevron")).not.toBeNull();
    await user.click(row);
    expect(openAgent).toHaveBeenCalledWith(childId(1), "panel");
    row.focus();
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(openAgent).toHaveBeenLastCalledWith(childId(1), "main");
  });

  it("draws a delegated task as a plain row when nothing can open it", async () => {
    const user = userEvent.setup();
    render(<SubagentGroup {...line} subagents={[]} tasks={[sol(), sol({ taskId: "b".repeat(64), title: "Check memory" })]} />);
    await user.click(groupButton());
    const list = screen.getByRole("list", { name: "Subagents" });
    expect(within(list).queryByRole("button")).toBeNull();
    expect(list.querySelector(".subagent-group-agent-chevron")).toBeNull();
  });

  it.each([
    ["running", "working", "Running"],
    ["completed", "done", "Completed"],
    ["failed", "failed", "Failed"],
    ["interrupted", "failed", "Interrupted"],
    ["cancelled", "stopped", "Stopped"],
  ] as const)("shows a %s delegated task in the %s tone", async (status, tone, word) => {
    const user = userEvent.setup();
    const task = status === "running" ? sol() : finished(1, { title: "Check CPU model", route: solRoute, status });
    render(<SubagentGroup {...line} subagents={[]} tasks={[task]} />);
    expect(screen.queryByRole("button", { name: /subagent/u })).toBeNull();
    await user.hover(document.querySelector(".subagent-group-agent")!);
    const row = document.querySelector(".subagent-group-agent")!;
    expect(row).toHaveAttribute("data-subagent-tone", tone);
    expect(row.querySelector(".visually-hidden")).toHaveTextContent(word);
  });

  it("freezes a finished task's elapsed at when it finished, not at later delivery updates", async () => {
    const user = userEvent.setup();
    const task = finished(1, {
      title: "Check CPU model",
      route: solRoute,
      createdAt: "2030-01-01T00:00:00.000Z",
      finishedAt: "2030-01-01T00:00:12.000Z",
      updatedAt: "2030-01-01T00:04:00.000Z",
    });
    render(<SubagentGroup {...line} subagents={[opus]} tasks={[task]} />);
    expect(document.querySelector(".subagent-group-elapsed")).toHaveTextContent(/^15s$/u);
    await user.click(groupButton());
    expect(document.querySelector('[data-subagent-member^="task:"] .subagent-elapsed')).toHaveTextContent(/^12s$/u);
  });
});

describe("delegated tasks in a whole turn", () => {
  const at = (seconds: number): string => `2030-01-01T00:00:${String(seconds).padStart(2, "0")}.000Z`;
  const owner = (status: AgentTurn["status"]): AgentTurn => taskTurn({
    id: SOURCE_TURN_ID,
    conversationId: PARENT_ID,
    providerId: "claude",
    status,
    userMessageId: "user-1",
    terminalAssistantMessageId: status === "completed" ? "answer-1" : null,
    completedAt: status === "completed" ? at(50) : null,
  });
  const messages = (turn: AgentTurn): ChatMessage[] => [
    { id: "user-1", conversationId: PARENT_ID, turnId: turn.id, role: "user", content: "Check the CPU.", attachments: [], createdAt: at(0) },
    { id: "before", conversationId: PARENT_ID, turnId: turn.id, role: "assistant", content: "Spawning two helpers.", attachments: [], createdAt: at(2) },
    { id: "after", conversationId: PARENT_ID, turnId: turn.id, role: "assistant", content: "Both are on it.", attachments: [], createdAt: at(20) },
    ...(turn.terminalAssistantMessageId
      ? [{ id: "answer-1", conversationId: PARENT_ID, turnId: turn.id, role: "assistant" as const, content: "Done.", attachments: [], createdAt: at(50) }]
      : []),
  ];
  const native = (turn: AgentTurn, update: Partial<SubagentTrace> = {}): SubagentTrace => taskTrace({
    id: "opus",
    conversationId: PARENT_ID,
    runId: turn.runId,
    turnId: turn.id,
    providerId: "codex",
    providerName: "Check CPU usage",
    activityId: null,
    createdAt: at(8),
    updatedAt: at(8),
    ...update,
  });

  function timeline(turn: AgentTurn, subagents: SubagentTrace[], delegation: ConversationDelegation | undefined,
    extra: { activities?: AgentActivity[]; messages?: ChatMessage[] } = {}) {
    return (
      <DelegationSurfaceProvider conversationId={PARENT_ID} delegation={delegation} conversations={[]}
        run={undefined} openConversation={undefined}>
        <ResponseTimeline
          turns={[turn]}
          messages={[...messages(turn), ...(extra.messages ?? [])]}
          activities={extra.activities ?? []}
          reasonings={[]}
          plans={[]}
          checkpoints={[]}
          projectRoot="/workspace"
          projectId="project-1"
          conversationId={PARENT_ID}
          streamingText=""
          streamingReasoning=""
          streamingChannel={null}
          approvals={[]}
          inputRequests={[]}
          showTimestamps={false}
          showThinking
          defaultCodeWrap={false}
          autoCollapseWorkLog={false}
          showChangedFileSummaries={false}
          checkpointRestoreDisabled
          subagents={subagents}
          onRespondToApproval={async () => undefined}
          onRespondToInput={async () => undefined}
          onRevertCheckpoint={() => undefined}
          onOpenTurnDiff={() => undefined}
          onCompareTurnArtifacts={() => undefined}
          onOpenTurnFile={() => undefined}
          onStop={vi.fn()}
          onOpenSurface={vi.fn()}
        />
      </DelegationSurfaceProvider>
    );
  }

  const follows = (first: Element, second: Element): boolean =>
    Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

  it("counts the turn's delegated task in the group of its native agent, and follows its status", () => {
    const turn = owner("running");
    const task = sol({ createdAt: at(9), updatedAt: at(9) });
    const view = render(timeline(turn, [native(turn)], parentDelegation([task])));
    const group = screen.getByRole("button", { name: "2 subagents, 2 working" });
    expect(document.querySelectorAll(".subagent-group")).toHaveLength(1);
    expect(follows(screen.getByText("Spawning two helpers."), group)).toBe(true);
    expect(follows(group, screen.getByText("Both are on it."))).toBe(true);
    act(() => {
      view.rerender(timeline(turn, [native(turn)], parentDelegation([
        finished(1, { ...task, status: "completed", updatedAt: at(30), finishedAt: at(30) }),
      ])));
    });
    expect(screen.getByRole("button", { name: "2 subagents, 1 working · 1 done" })).toBeVisible();
  });

  it("gives a settled turn that only delegated a group, and leaves other turns' tasks out", () => {
    const turn = owner("completed");
    const other = summary(2, { sourceTurnId: "50505050-5050-4050-8050-505050505050", createdAt: at(9) });
    render(timeline(turn, [], parentDelegation([
      finished(1, { title: "Check CPU model", route: solRoute, createdAt: at(9), finishedAt: at(30), updatedAt: at(40) }),
      other,
    ])));
    expect(document.querySelectorAll(".subagent-group")).toHaveLength(1);
    expect(document.querySelector(".subagent-group.is-single .subagent-group-agent-name")).toHaveTextContent(/^Check CPU model$/u);
  });

  it("keeps four tasks spawned one by one in one group, hiding their tool rows and the steered results between them", () => {
    const turn = owner("running");
    const activityId = (index: number): string => `7070707${index}-7070-4070-8070-707070707070`;
    const call = (index: number, seconds: number): AgentActivity => ({
      id: activityId(index), conversationId: PARENT_ID, runId: turn.runId, turnId: turn.id, kind: "tool",
      title: "inertia_delegate_task", detail: `{"title":"Say hi ${index}"}`, status: "completed", createdAt: at(seconds),
    });
    const steered = (index: number, seconds: number): ChatMessage => ({
      id: `steer-${index}`, conversationId: PARENT_ID, turnId: turn.id, role: "user",
      content: `Delegated task "Say hi ${index}" finished`, attachments: [], createdAt: at(seconds),
      delegatedCompletion: { parentConversationId: PARENT_ID, generation: index, taskIds: [taskId(index)] },
    });
    const spawns = [3, 5, 7, 9];
    const activities = spawns.map((seconds, index) => call(index + 1, seconds));
    const notices = [4, 6, 8, 10].map((seconds, index) => steered(index + 1, seconds));
    const tasks = spawns.map((seconds, index) => finished(index + 1, {
      title: `Say hi ${index + 1}`, sourceActivityId: activityId(index + 1),
      status: index === 1 ? "failed" : "completed", resultPreview: index === 1 ? "Codex rejected the model." : "Hi!",
      createdAt: at(seconds), updatedAt: at(seconds + 1), finishedAt: at(seconds + 1),
    }));
    const view = render(timeline(turn, [], undefined, { activities, messages: notices }));
    expect(document.querySelector("[data-activity-group]")).not.toBeNull();
    view.rerender(timeline(turn, [], parentDelegation(tasks), { activities, messages: notices }));
    expect(document.querySelectorAll(".subagent-group")).toHaveLength(1);
    const group = screen.getByRole("button", { name: "4 subagents, 3 done · 1 failed" });
    expect(follows(screen.getByText("Spawning two helpers."), group)).toBe(true);
    expect(follows(group, screen.getByText("Both are on it."))).toBe(true);
    expect(document.querySelector("[data-activity-group]")).toBeNull();
    expect(screen.queryByText(/^Delegated task "Say hi/u)).toBeNull();
    expect(screen.queryByRole("button", { name: /Show results/u })).toBeNull();
  });

  it("draws no group for a turn without delegated work", () => {
    const turn = owner("completed");
    render(timeline(turn, [], undefined));
    expect(document.querySelector(".subagent-group")).toBeNull();
  });
});
