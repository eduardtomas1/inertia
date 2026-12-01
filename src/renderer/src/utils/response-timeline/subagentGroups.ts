import type { SubagentTrace } from "@shared/contracts";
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

interface PlaceableEntry {
  createdAt: string;
  activities?: readonly { id: string }[];
}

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

/**
 * The gap before stream entry `n` that a task opens in: right after the work
 * group holding the tool call that started it, or else before the first entry
 * that began at or after the task started.
 */
function startGap(
  trace: SubagentTrace,
  stream: readonly PlaceableEntry[],
  entryByActivityId: ReadonlyMap<string, number>,
): number {
  const linked = trace.activityId ? entryByActivityId.get(trace.activityId) : undefined;
  return linked === undefined ? timeGap(trace.createdAt, stream) : linked + 1;
}

function timeGap(createdAt: string, stream: readonly PlaceableEntry[], after = false): number {
  const started = timestamp(createdAt);
  const next = stream.findIndex((entry) => after ? timestamp(entry.createdAt) > started : timestamp(entry.createdAt) >= started);
  return next < 0 ? stream.length : next;
}

/**
 * Places each delegated task where it started. Tasks that start with nothing
 * else in between share one group, as parallel agents do, and a task started
 * by another task stays in its parent's group.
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
  const byId = new Map(work.traces.map((trace) => [trace.id, trace]));
  const compactIds = new Set(work.compact.map(({ id }) => id));
  const groups = new Map<number, SubagentGroupEntry>();
  const groupAt = (gap: number, id: string, createdAt: string, turnId: string): SubagentGroupEntry => {
    const existing = groups.get(gap);
    if (existing) {
      if (timestamp(createdAt) < timestamp(existing.createdAt)) {
        existing.id = `subagent-group:${id}`;
        existing.createdAt = createdAt;
      }
      return existing;
    }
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
    groups.set(gap, group);
    return group;
  };
  for (const trace of work.traces) {
    const root = rootTrace(trace, byId);
    const group = groupAt(startGap(root, stream, entryByActivityId), root.id, root.createdAt, root.turnId);
    group.traces.push(trace);
    if (compactIds.has(trace.id)) group.compact.push(trace);
  }
  for (const task of tasks) {
    groupAt(timeGap(task.createdAt, stream, true), `task:${task.taskId}`, task.createdAt, task.sourceTurnId).tasks.push(task);
  }
  const placed: Array<T | SubagentGroupEntry> = [];
  for (let gap = 0; gap <= stream.length; gap += 1) {
    const group = groups.get(gap);
    if (group) placed.push(group);
    if (gap < stream.length) placed.push(stream[gap]!);
  }
  return placed;
}

export function withDelegatedWork<T extends PlaceableEntry>(
  stream: readonly T[],
  work: DelegatedWork,
): Array<T | SubagentCallEntry | SubagentGroupEntry> {
  return withSubagentGroups(mergeSubagentCalls(stream, work.calls), work);
}
