import type { AgentActivity, SubagentTrace } from "@shared/contracts";
import { hostToolName } from "@shared/activity-display";
import type { TurnDelegatedTask } from "../turnAgentStatus";
import { mergeSubagentCalls, type SubagentCallEntry } from "./subagentCalls";

/**
 * The delegated tasks a turn started at one point of its transcript. A group
 * sits where its tasks started, among the prose and tool calls around them,
 * and keeps that place while they run and after they finish.
 */
export interface SubagentGroupEntry {
  kind: "subagent-group";
  id: string;
  createdAt: string;
  turnId: string;
  /** Every task started here, in trace order; nested tasks stay with their root. */
  traces: SubagentTrace[];
  /** The ones with no timeline row of their own, drawn as compact rows. */
  compact: SubagentTrace[];
  tasks: TurnDelegatedTask[];
  /** Whether a settled turn's fold may hide this group. */
  foldable: boolean;
}

/** A turn's delegated work, placed into its transcript by `withDelegatedWork`. */
export interface DelegatedWork {
  /** Called custom agents, each drawn as its own block. */
  calls: readonly SubagentCallEntry[];
  /** Every other task of the turn, in trace order. */
  traces: readonly SubagentTrace[];
  /** The subset of `traces` drawn as compact rows. */
  compact: readonly SubagentTrace[];
  tasks: readonly TurnDelegatedTask[];
  foldable: boolean;
}

export const NO_DELEGATED_WORK: DelegatedWork = { calls: [], traces: [], compact: [], tasks: [], foldable: false };

export const DELEGATE_TASK_TOOL = "inertia_delegate_task";

type PlaceableActivity = Pick<AgentActivity, "id"> & Partial<Pick<AgentActivity, "kind" | "title" | "detail" | "status">>;

interface PlaceableEntry {
  kind?: string;
  createdAt: string;
  activities?: readonly PlaceableActivity[];
}

const TASK_ID = /[0-9a-f]{64}/gu;

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function rootTrace(trace: SubagentTrace, byId: ReadonlyMap<string, SubagentTrace>): SubagentTrace {
  const seen = new Set([trace.id]);
  let root = trace;
  while (root.parentTraceId) {
    const parent = byId.get(root.parentTraceId);
    if (!parent || seen.has(parent.id)) break;
    seen.add(parent.id);
    root = parent;
  }
  return root;
}

function timeGap(createdAt: string, stream: readonly PlaceableEntry[], after = false): number {
  const started = timestamp(createdAt);
  const next = stream.findIndex((entry) => after ? timestamp(entry.createdAt) > started : timestamp(entry.createdAt) >= started);
  return next < 0 ? stream.length : next;
}

function linkedGap(
  activityId: string | null | undefined,
  entryByActivityId: ReadonlyMap<string, number>,
): number | undefined {
  const linked = activityId ? entryByActivityId.get(activityId) : undefined;
  return linked === undefined ? undefined : linked + 1;
}

/** The task a delegate_task tool row started, read from the task id its result names. */
function delegatedTaskOfActivity(
  activity: PlaceableActivity,
  taskIds: ReadonlySet<string>,
): string | null {
  if (!activity.kind || !activity.title || hostToolName({ kind: activity.kind, title: activity.title, detail: activity.detail ?? null }) !== DELEGATE_TASK_TOOL) {
    return null;
  }
  for (const [match] of (activity.detail ?? "").matchAll(TASK_ID)) {
    if (taskIds.has(match)) return match;
  }
  return null;
}

interface DelegateCalls {
  activityByTask: Map<string, string>;
  hidden: Set<string>;
}

/**
 * Pairs each delegated task with the tool row that started it. A row whose
 * task has a card is hidden, as T3 does; a failed call stays visible.
 */
export function delegateCallRows(
  stream: readonly PlaceableEntry[],
  tasks: readonly TurnDelegatedTask[],
): DelegateCalls {
  const activityByTask = new Map<string, string>();
  const hidden = new Set<string>();
  if (tasks.length === 0) return { activityByTask, hidden };
  const taskIds = new Set(tasks.map(({ taskId }) => taskId));
  const taskByActivity = new Map<string, string>();
  for (const task of tasks) if (task.sourceActivityId) taskByActivity.set(task.sourceActivityId, task.taskId);
  for (const entry of stream) {
    for (const activity of entry.activities ?? []) {
      const taskId = taskByActivity.get(activity.id) ?? delegatedTaskOfActivity(activity, taskIds);
      if (!taskId) continue;
      if (!activityByTask.has(taskId)) activityByTask.set(taskId, activity.id);
      if (activity.status !== "failed") hidden.add(activity.id);
    }
  }
  return { activityByTask, hidden };
}

const trimmedEntries = new WeakMap<object, { key: string; entry: object }>();

function withoutActivities<T extends PlaceableEntry>(entry: T, hidden: ReadonlySet<string>): T | null {
  const activities = entry.activities;
  if (!activities || hidden.size === 0 || !activities.some(({ id }) => hidden.has(id))) return entry;
  const kept = activities.filter(({ id }) => !hidden.has(id));
  if (kept.length === 0) return null;
  const key = kept.map(({ id }) => id).join("\n");
  const cached = trimmedEntries.get(entry);
  if (cached?.key === key) return cached.entry as T;
  const next = { ...entry, activities: kept } as T;
  trimmedEntries.set(entry, { key, entry: next });
  return next;
}

function isGroup(entry: object): entry is SubagentGroupEntry {
  return (entry as { kind?: string }).kind === "subagent-group";
}

function mergeInto(target: SubagentGroupEntry, source: SubagentGroupEntry): void {
  if (timestamp(source.createdAt) < timestamp(target.createdAt)) {
    target.id = source.id;
    target.createdAt = source.createdAt;
  }
  target.traces.push(...source.traces);
  target.compact.push(...source.compact);
  target.tasks.push(...source.tasks);
}

/**
 * Places each delegated task where it started: after the tool call that
 * started it when the transcript shows it, else at its start time. The tool
 * rows of tasks with a card give way to the card, and tasks with nothing
 * visible between them share one group, as T3 groups the subagents one turn
 * started together. A task started by another task stays in its parent's group.
 */
export function withSubagentGroups<T extends PlaceableEntry>(
  stream: readonly T[],
  work: Pick<DelegatedWork, "traces" | "compact" | "foldable"> & Partial<Pick<DelegatedWork, "tasks">>,
): Array<T | SubagentGroupEntry> {
  const tasks = work.tasks ?? [];
  if (work.traces.length === 0 && tasks.length === 0) return stream as T[];
  const entryByActivityId = new Map<string, number>();
  stream.forEach((entry, index) => {
    entry.activities?.forEach(({ id }) => entryByActivityId.set(id, index));
  });
  const calls = delegateCallRows(stream, tasks);
  const byId = new Map(work.traces.map((trace) => [trace.id, trace]));
  const compactIds = new Set(work.compact.map(({ id }) => id));
  const groups = new Map<number, SubagentGroupEntry>();
  const groupAt = (gap: number, id: string, createdAt: string, turnId: string): SubagentGroupEntry => {
    const group: SubagentGroupEntry = {
      kind: "subagent-group" as const,
      id: `subagent-group:${id}`,
      createdAt,
      turnId,
      traces: [],
      compact: [],
      tasks: [],
      foldable: work.foldable,
    };
    const existing = groups.get(gap);
    if (existing) {
      mergeInto(existing, group);
      return existing;
    }
    groups.set(gap, group);
    return group;
  };
  for (const trace of work.traces) {
    const root = rootTrace(trace, byId);
    const gap = linkedGap(root.activityId, entryByActivityId) ?? timeGap(root.createdAt, stream);
    const group = groupAt(gap, root.id, root.createdAt, root.turnId);
    group.traces.push(trace);
    if (compactIds.has(trace.id)) group.compact.push(trace);
  }
  for (const task of tasks) {
    const gap = linkedGap(task.sourceActivityId ?? calls.activityByTask.get(task.taskId), entryByActivityId)
      ?? timeGap(task.createdAt, stream, true);
    groupAt(gap, `task:${task.taskId}`, task.createdAt, task.sourceTurnId).tasks.push(task);
  }
  const placed: Array<T | SubagentGroupEntry> = [];
  const place = (entry: T | SubagentGroupEntry): void => {
    const previous = placed.at(-1);
    if (previous && isGroup(entry) && isGroup(previous)) mergeInto(previous, entry);
    else placed.push(entry);
  };
  for (let gap = 0; gap <= stream.length; gap += 1) {
    const group = groups.get(gap);
    if (group) place(group);
    if (gap >= stream.length) continue;
    const entry = withoutActivities(stream[gap]!, calls.hidden);
    if (entry) place(entry);
  }
  for (const entry of placed) {
    if (isGroup(entry) && entry.tasks.length > 1) {
      entry.tasks.sort((left, right) => timestamp(left.createdAt) - timestamp(right.createdAt));
    }
  }
  return placed;
}

export function withDelegatedWork<T extends PlaceableEntry>(
  stream: readonly T[],
  work: DelegatedWork,
): Array<T | SubagentCallEntry | SubagentGroupEntry> {
  return withSubagentGroups(mergeSubagentCalls(stream, work.calls), work);
}

function isLiveGroupMember(member: SubagentTrace | TurnDelegatedTask): boolean {
  return "taskId" in member ? member.status === "running" : member.isLive;
}

/**
 * The subagents a live turn is parked on: running members of the groups at
 * the end of its transcript, past only the turn's own finished prose.
 */
export function runningSubagentsAtTail(
  stream: ReadonlyArray<{ kind: string; streaming?: boolean } | SubagentGroupEntry>,
): number {
  let running = 0;
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const entry = stream[index]!;
    if (entry.kind === "commentary" && !("streaming" in entry && entry.streaming)) continue;
    if (!isGroup(entry)) break;
    running += entry.traces.filter(isLiveGroupMember).length + entry.tasks.filter(isLiveGroupMember).length;
  }
  return running;
}

export function waitingOnSubagentsLabel(count: number): string {
  return count === 1 ? "Waiting on a subagent" : `Waiting on ${count} subagents`;
}
