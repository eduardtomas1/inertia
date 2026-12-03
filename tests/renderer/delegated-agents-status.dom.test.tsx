import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  agentStopKey,
  DelegatedAgentsLineage,
} from "../../src/renderer/src/components/orchestration/DelegatedAgentsLineage";
import {
  delegatedAgentGroups,
  delegatedAgentRow,
  delegatedAgentStatus,
} from "../../src/renderer/src/components/orchestration/delegated-agents-model";
import { SubagentGroup } from "../../src/renderer/src/components/response-timeline/SubagentGroup";
import {
  delegatedTaskStatusWord,
  delegatedTaskTone,
  turnAgentStatus,
  type TurnDelegatedTask,
} from "../../src/renderer/src/utils/turnAgentStatus";
import { NOW, PARENT, child, minutesAgo, parentShell, turn } from "./delegated-agents-fixtures";
import { parentDelegation, summary, taskId } from "./delegation-fixtures";
import { serverReply } from "./delegation-responses";
import type { DelegationCommandRunner } from "../../src/renderer/src/components/orchestration/delegation-model";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeTurnTask(overrides: Partial<TurnDelegatedTask> = {}): TurnDelegatedTask {
  return {
    taskId: taskId(1),
    childConversationId: child(1).id,
    sourceTurnId: "11111111-1111-4111-8111-111111111111",
    title: "Refactor service",
    route: { providerId: "claude", harnessId: "claude-agent-sdk", modelId: "claude-sonnet-4", reasoningEffort: null },
    status: "running",
    workState: "waiting_for_children",
    createdAt: new Date(NOW - 60_000).toISOString(),
    updatedAt: new Date(NOW).toISOString(),
    ...overrides,
  };
}

describe("waiting_for_children status presentation", () => {
  it("maps waiting_for_children to active tone and Waiting for its agents word", () => {
    const waitingTask = makeTurnTask({ status: "running", workState: "waiting_for_children" });
    expect(delegatedTaskTone(waitingTask)).toBe("working");
    expect(delegatedTaskStatusWord(waitingTask)).toBe("Waiting for its agents");

    const status = turnAgentStatus([], [waitingTask]);
    expect(status).toMatchObject({ live: 1, held: 1, done: 0, agents: 1 });
  });

  it("renders Waiting for its agents in SubagentGroup for waiting_for_children tasks", async () => {
    const user = userEvent.setup();
    const task = makeTurnTask({ status: "running", workState: "waiting_for_children" });
    render(
      <SubagentGroup
        conversationId={PARENT}
        turnId="turn-1"
        subagents={[]}
        tasks={[task]}
      />,
    );
    await user.click(screen.getByRole("button", { name: /1 subagent, 1 working/u }));
    expect(screen.getAllByText(/Waiting for its agents/u).length).toBeGreaterThanOrEqual(1);
  });

  it("keeps rows active in delegated-agents-model while workState is waiting_for_children or working even if latestTurn is terminal", () => {
    const completedChild = child(1, { latestTurn: turn("completed", minutesAgo(10), minutesAgo(2)) });
    const waitingSummary = summary(1, {
      childConversationId: completedChild.id,
      status: "running",
      workState: "waiting_for_children",
    });
    const workingSummary = summary(2, {
      childConversationId: child(2).id,
      status: "running",
      workState: "working",
    });
    const completedChild2 = child(2, { latestTurn: turn("completed", minutesAgo(8), minutesAgo(1)) });

    expect(delegatedAgentStatus(completedChild, waitingSummary)).toBe("running");
    expect(delegatedAgentRow(completedChild, waitingSummary)).toMatchObject({
      status: "running",
      completedAt: null,
      taskId: waitingSummary.taskId,
      workState: "waiting_for_children",
    });

    const groups = delegatedAgentGroups(
      [parentShell, completedChild, completedChild2],
      PARENT,
      [],
      [],
      parentDelegation([waitingSummary, workingSummary]),
    );
    expect(groups.active.map((row) => row.childConversationId)).toEqual(
      expect.arrayContaining([completedChild.id, completedChild2.id]),
    );
    expect(groups.active).toHaveLength(2);
    expect(groups.previous).toHaveLength(0);
  });

  it("sends delegation.task.cancel from lineage Stop when an unresolved task exists and falls back to agent.stop otherwise", async () => {
    const user = userEvent.setup();
    const run = vi.fn<DelegationCommandRunner>(async (_key, command) => serverReply(command));
    const withTaskChild = child(1, { latestTurn: turn("completed", minutesAgo(5), minutesAgo(1)) });
    const withoutTaskChild = child(2, { latestTurn: turn("running", minutesAgo(3)) });
    const task = summary(1, {
      childConversationId: withTaskChild.id,
      status: "running",
      workState: "waiting_for_children",
    });

    const rowWithTask = delegatedAgentRow(withTaskChild, task);
    expect(agentStopKey(rowWithTask)).toBe(`delegation.task.cancel:${task.taskId}`);
    const rowWithoutTask = delegatedAgentRow(withoutTaskChild);
    expect(agentStopKey(rowWithoutTask)).toBe(`agent.stop:${withoutTaskChild.id}`);

    render(
      <DelegatedAgentsLineage
        conversationId={PARENT}
        conversations={[parentShell, withTaskChild, withoutTaskChild]}
        openAgent={vi.fn()}
        delegation={parentDelegation([task])}
        run={run}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Stop Agent 1" }));
    expect(run).toHaveBeenLastCalledWith(
      `delegation.task.cancel:${task.taskId}`,
      { type: "delegation.task.cancel", payload: { taskId: task.taskId } },
      { reportError: false },
    );

    await user.click(screen.getByRole("button", { name: "Stop Agent 2" }));
    expect(run).toHaveBeenLastCalledWith(
      `agent.stop:${withoutTaskChild.id}`,
      {
        type: "agent.stop",
        payload: { conversationId: withoutTaskChild.id, expectedTurnId: withoutTaskChild.latestTurn!.id },
      },
      { reportError: false },
    );
  });
});
