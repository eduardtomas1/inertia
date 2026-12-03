import { describe, expect, it } from "vitest";

import type { AgentActivity, ChatMessage, SubagentTrace } from "../../src/shared/contracts";
import { buildTurnExecutionStream } from "../../src/renderer/src/utils/response-timeline/execution";
import {
  runningSubagentsAtTail,
  withDelegatedWork,
  withSubagentGroups,
} from "../../src/renderer/src/utils/response-timeline/subagentGroups";
import type { SubagentCallEntry } from "../../src/renderer/src/utils/response-timeline/subagentCalls";
import { taskTrace } from "./background-task-fixtures";
import { summary } from "./delegation-fixtures";

const at = (seconds: number): string => `2030-01-01T00:00:${String(seconds).padStart(2, "0")}.000Z`;

type Entry =
  | { kind: "commentary"; id: string; createdAt: string }
  | { kind: "activity-group"; id: string; createdAt: string; activities: AgentActivity[] };

function prose(id: string, seconds: number): Entry {
  return { kind: "commentary", id, createdAt: at(seconds) };
}

function tools(id: string, seconds: number, activityIds: string[]): Entry {
  return {
    kind: "activity-group",
    id,
    createdAt: at(seconds),
    activities: activityIds.map((activityId, index) => ({
      id: activityId,
      conversationId: "conversation-1",
      runId: "run-1",
      turnId: "turn-1",
      kind: "tool",
      title: "Agent",
      detail: null,
      status: "completed",
      createdAt: at(seconds + index),
    })),
  };
}

function codexChild(id: string, seconds: number, update: Partial<SubagentTrace> = {}): SubagentTrace {
  return taskTrace({ id, providerId: "codex", activityId: null, createdAt: at(seconds), ...update });
}

function order(placed: ReadonlyArray<{ kind: string; id: string; traces?: SubagentTrace[] }>): string[] {
  return placed.map((entry) => entry.kind === "subagent-group"
    ? `group(${entry.traces!.map(({ id }) => id).join(",")})`
    : entry.id);
}

const stream: Entry[] = [prose("plan", 2), tools("reads", 4, ["read-a", "agent-call", "read-b"]), prose("wrap-up", 20)];

describe("delegated task placement in a turn's transcript", () => {
  it("leaves a turn without delegated tasks untouched", () => {
    expect(withSubagentGroups(stream, { traces: [], compact: [], foldable: true })).toBe(stream);
  });

  it("places a task with no tool row of its own where it started, not after later work", () => {
    const child = codexChild("child", 10);
    expect(order(withSubagentGroups(stream, { traces: [child], compact: [child], foldable: false })))
      .toEqual(["plan", "reads", "group(child)", "wrap-up"]);
    expect(order(withSubagentGroups(stream, { traces: [codexChild("early", 1)], compact: [], foldable: false })))
      .toEqual(["group(early)", "plan", "reads", "wrap-up"]);
  });

  it("places a task right after the work group holding the tool call that started it", () => {
    const linked = taskTrace({ id: "linked", activityId: "agent-call", createdAt: at(30) });
    expect(order(withSubagentGroups(stream, { traces: [linked], compact: [], foldable: false })))
      .toEqual(["plan", "reads", "group(linked)", "wrap-up"]);
  });

  it("lets a native agent's card stand in for the tool row that started it, as T3 does", () => {
    const linked = taskTrace({ id: "linked", activityId: "agent-call", createdAt: at(30) });
    const placed = withSubagentGroups(stream, { traces: [linked], compact: [], foldable: false });
    const reads = placed.find((entry) => entry.id === "reads") as Extract<Entry, { kind: "activity-group" }>;
    expect(reads.activities.map(({ id }) => id)).toEqual(["read-a", "read-b"]);
    const alone = withSubagentGroups([tools("spawn", 4, ["agent-call"])], { traces: [linked], compact: [], foldable: false });
    expect(order(alone)).toEqual(["group(linked)"]);
  });

  it("falls back to the start time when the tool call is not in the transcript", () => {
    const hidden = taskTrace({ id: "hidden", activityId: "failed-agent-call", createdAt: at(3) });
    expect(order(withSubagentGroups(stream, { traces: [hidden], compact: [], foldable: false })))
      .toEqual(["plan", "group(hidden)", "reads", "wrap-up"]);
  });

  it("keeps a task where it started once it finishes, long after later work", () => {
    const running = codexChild("child", 10);
    const finished = { ...running, status: "completed" as const, isLive: false, sequence: 4, updatedAt: at(59) };
    const place = (trace: SubagentTrace): string[] =>
      order(withSubagentGroups(stream, { traces: [trace], compact: [trace], foldable: true }));
    expect(place(finished)).toEqual(place(running));
  });

  it("shares one group between tasks started together and splits tasks started apart", () => {
    const traces = [codexChild("first", 10), codexChild("second", 11), codexChild("later", 25)];
    expect(order(withSubagentGroups(stream, { traces, compact: traces, foldable: false })))
      .toEqual(["plan", "reads", "group(first,second)", "wrap-up", "group(later)"]);
  });

  it("keeps a task started by another task in its parent's group", () => {
    const parent = codexChild("parent", 10);
    const nested = codexChild("nested", 30, { parentTraceId: "parent" });
    expect(order(withSubagentGroups(stream, { traces: [parent, nested], compact: [parent, nested], foldable: false })))
      .toEqual(["plan", "reads", "group(parent,nested)", "wrap-up"]);
  });

  it("names a group after its first task and carries only its own compact rows and fold rule", () => {
    const linked = taskTrace({ id: "linked", activityId: "agent-call", createdAt: at(5) });
    const child = codexChild("child", 6);
    const [group] = withSubagentGroups(stream, { traces: [linked, child], compact: [child], foldable: true })
      .filter((entry) => entry.kind === "subagent-group");
    expect(group).toMatchObject({
      id: "subagent-group:linked",
      turnId: "turn-1",
      createdAt: at(5),
      foldable: true,
    });
    expect(group!.kind === "subagent-group" && group.compact.map(({ id }) => id)).toEqual(["child"]);
  });

  it("places called agents and other tasks in one chronological pass", () => {
    const call = {
      kind: "subagent-call",
      id: "subagent-call:called",
      createdAt: at(3),
    } as SubagentCallEntry;
    const child = codexChild("child", 10);
    expect(order(withDelegatedWork(stream, { calls: [call], traces: [child], compact: [child], tasks: [], foldable: false })))
      .toEqual(["plan", "subagent-call:called", "reads", "group(child)", "wrap-up"]);
  });

  it("places a delegated task in the group of the native agent started with it", () => {
    const linked = taskTrace({ id: "linked", activityId: "agent-call", createdAt: at(5) });
    const delegated = summary(1, { createdAt: at(6), sourceTurnId: "turn-1" });
    const placed = withSubagentGroups(stream, { traces: [linked], compact: [], tasks: [delegated], foldable: false });
    expect(order(placed)).toEqual(["plan", "reads", "group(linked)", "wrap-up"]);
    const group = placed.find((entry) => entry.kind === "subagent-group");
    expect(group?.kind === "subagent-group" && group.tasks.map(({ taskId }) => taskId)).toEqual([delegated.taskId]);
  });

  it("keeps the group's identity when a native agent joins a delegated task that started first", () => {
    const delegated = summary(1, { createdAt: at(5), sourceTurnId: "turn-1" });
    const alone = withSubagentGroups(stream, { traces: [], compact: [], tasks: [delegated], foldable: false })
      .find((entry) => entry.kind === "subagent-group");
    const linked = taskTrace({ id: "linked", activityId: "agent-call", createdAt: at(6) });
    const joined = withSubagentGroups(stream, { traces: [linked], compact: [], tasks: [delegated], foldable: false })
      .find((entry) => entry.kind === "subagent-group");
    expect(alone?.id).toBe(`subagent-group:task:${delegated.taskId}`);
    expect(joined).toMatchObject({ id: alone?.id, createdAt: at(5) });
  });

  it("gives a turn that only delegated its own group, where the task started", () => {
    const delegated = summary(1, { createdAt: at(10), sourceTurnId: "turn-1" });
    const placed = withSubagentGroups(stream, { traces: [], compact: [], tasks: [delegated], foldable: true });
    expect(order(placed)).toEqual(["plan", "reads", "group()", "wrap-up"]);
    expect(placed.find((entry) => entry.kind === "subagent-group")).toMatchObject({
      id: `subagent-group:task:${delegated.taskId}`,
      turnId: "turn-1",
      createdAt: at(10),
      foldable: true,
      traces: [],
      tasks: [delegated],
    });
  });
});

const ms = (value: number): string => new Date(Date.UTC(2030, 0, 1, 0, 0, 0) + value).toISOString();

function delegateCall(id: string, at: number, taskId: string | null, status: AgentActivity["status"] = "completed"): AgentActivity {
  return {
    id,
    conversationId: "conversation-1",
    runId: "run-1",
    turnId: "turn-1",
    kind: "tool",
    title: "inertia_delegate_task",
    detail: taskId === null ? null : `Output:\n{"taskId":"${taskId}","status":"running","next":"Completion wakes this thread."}`,
    status,
    createdAt: ms(at),
  };
}

function message(id: string, at: number, role: ChatMessage["role"], content: string, taskIds?: string[]): ChatMessage {
  return {
    id,
    conversationId: "conversation-1",
    turnId: "turn-1",
    role,
    content,
    attachments: [],
    createdAt: ms(at),
    ...(taskIds ? { delegatedCompletion: { parentConversationId: "10101010-1010-4010-8010-101010101010", generation: 1, taskIds } } : {}),
  };
}

function sayHiTurn(details: boolean) {
  const tasks = [21_754, 22_868, 24_010, 24_952].map((spawn, index) =>
    summary(index + 1, { createdAt: ms(spawn + 40), updatedAt: ms(spawn + 900), sourceTurnId: "turn-1", status: "completed" }));
  const activities = [21_754, 22_868, 24_010, 24_952].map((spawn, index) =>
    delegateCall(`delegate-${index + 1}`, spawn, details ? tasks[index]!.taskId : null));
  const notices = [23_336, 23_731, 24_876, 27_552].map((steered, index) =>
    message(`notice-${index + 1}`, steered, "user", `Delegated task ${tasks[index]!.taskId} (Task ${index + 1}) [completed]:\nhi`, [tasks[index]!.taskId]));
  const turn = {
    id: "turn-1",
    agentTurn: { updatedAt: ms(30_000) },
    activities,
    followUpMessages: notices,
    commentaryMessages: [message("plan", 20_000, "assistant", "Spawning four agents to say hi."), message("done", 28_000, "assistant", "All four said hi.")],
  } as unknown as Parameters<typeof buildTurnExecutionStream>[0];
  return { turn, tasks };
}

describe("one turn's delegated tasks, as T3 groups them", () => {
  it("merges four tasks spawned a second apart, with steered results between them, into one group", () => {
    const { turn, tasks } = sayHiTurn(true);
    const placed = withSubagentGroups(buildTurnExecutionStream(turn), { traces: [], compact: [], tasks, foldable: false });
    expect(placed.map((entry) => entry.kind === "subagent-group" ? `group(${entry.tasks.length})` : entry.id))
      .toEqual(["plan", "group(4)", "done"]);
    const group = placed.find((entry) => entry.kind === "subagent-group");
    expect(group?.kind === "subagent-group" && group.tasks.map(({ title }) => title)).toEqual(["Task 1", "Task 2", "Task 3", "Task 4"]);
    expect(group?.id).toBe(`subagent-group:task:${tasks[0]!.taskId}`);
  });

  it("keeps one group when the tool rows carry no task id, placing by start time", () => {
    const { turn, tasks } = sayHiTurn(false);
    const placed = withSubagentGroups(buildTurnExecutionStream(turn), { traces: [], compact: [], tasks, foldable: false });
    expect(placed.filter((entry) => entry.kind === "subagent-group")).toHaveLength(1);
    expect(placed.some((entry) => entry.kind === "follow-up")).toBe(false);
  });

  it("anchors a task to the tool call the server names, and hides that call", () => {
    const { turn, tasks } = sayHiTurn(false);
    const anchored = tasks.map((task, index) => ({ ...task, sourceActivityId: `delegate-${index + 1}` }));
    const placed = withSubagentGroups(buildTurnExecutionStream(turn), { traces: [], compact: [], tasks: anchored, foldable: false });
    expect(placed.map((entry) => entry.kind === "subagent-group" ? `group(${entry.tasks.length})` : entry.id))
      .toEqual(["plan", "group(4)", "done"]);
  });

  it("keeps a failed delegate call visible and does not let it hide its neighbours' card", () => {
    const task = summary(1, { createdAt: ms(1_100), sourceTurnId: "turn-1" });
    const stream = [{
      kind: "activity-group" as const,
      id: "activity-group:delegate-1",
      createdAt: ms(1_000),
      activities: [delegateCall("delegate-1", 1_000, task.taskId), delegateCall("delegate-2", 1_050, "f".repeat(64), "failed")],
    }];
    const placed = withSubagentGroups(stream, { traces: [], compact: [], tasks: [task], foldable: false });
    expect(placed.map((entry) => entry.kind)).toEqual(["activity-group", "subagent-group"]);
    const tools = placed[0]!;
    expect(tools.kind === "activity-group" && tools.activities.map(({ id }) => id)).toEqual(["delegate-2"]);
    expect(withSubagentGroups(stream, { traces: [], compact: [], tasks: [task], foldable: false })[0]).toBe(tools);
  });

  it("keeps an errored call of a task whose card exists", () => {
    const task = summary(1, { createdAt: ms(1_100), sourceTurnId: "turn-1" });
    const stream = [{ kind: "activity-group" as const, id: "a", createdAt: ms(1_000), activities: [delegateCall("delegate-1", 1_000, task.taskId, "failed")] }];
    expect(withSubagentGroups(stream, { traces: [], compact: [], tasks: [task], foldable: false }).map((entry) => entry.kind))
      .toEqual(["activity-group", "subagent-group"]);
  });

  it("counts the running subagents a live turn waits on at its tail", () => {
    const running = summary(1, { createdAt: ms(1_100), sourceTurnId: "turn-1" });
    const done = summary(2, { createdAt: ms(1_200), sourceTurnId: "turn-1", status: "completed" });
    const placed = withSubagentGroups([prose("plan", 1)], { traces: [], compact: [], tasks: [running, done], foldable: false });
    expect(runningSubagentsAtTail(placed)).toBe(1);
    expect(runningSubagentsAtTail([...placed, { kind: "activity-group" }])).toBe(0);
  });
});
