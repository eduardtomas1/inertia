import type { SubagentTrace } from "@shared/contracts";
import type { DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { agentRequestProviderName } from "./agentInput";
import { middleTruncate } from "./fileChipReference";
import { isBackgroundCommandTrace, subagentIdentityLabel, subagentKindLabel } from "./subagentTaskPresentation";

export interface TurnAgentStatus {
  live: number;
  waiting: number;
  queued: number;
  total: number;
  done: number;
  stopped: number;
  failed: number;
  review: number;
  remote: number;
  agents: number;
  commands: number;
  held: number;
}

export type SubagentTone =
  | "working"
  | "waiting"
  | "queued"
  | "done"
  | "stopped"
  | "failed"
  | "review"
  | "remote";

const FAILED_STATUSES: ReadonlySet<SubagentTrace["status"]> = new Set(["failed", "interrupted", "lost"]);

type SubagentToneTrace = Pick<SubagentTrace, "isLive" | "status"> & Partial<Pick<SubagentTrace, "taskKind">>;

function stillRunningRemotely(trace: SubagentToneTrace): boolean {
  return !trace.isLive && trace.status === "unknown" && trace.taskKind === "remote";
}

export function subagentTone(trace: SubagentToneTrace): SubagentTone {
  if (trace.isLive) {
    if (trace.status === "waiting") return "waiting";
    return trace.status === "queued" ? "queued" : "working";
  }
  if (FAILED_STATUSES.has(trace.status)) return "failed";
  if (stillRunningRemotely(trace)) return "remote";
  if (trace.status === "unknown") return "review";
  return trace.status === "cancelled" ? "stopped" : "done";
}

export type TurnDelegatedTask = Pick<DelegatedTaskSummary,
  "taskId" | "childConversationId" | "sourceTurnId" | "title" | "route" | "status" | "workState" | "createdAt" | "updatedAt">
  & Partial<Pick<DelegatedTaskSummary, "needsAction" | "finishedAt" | "resultPreview">>
  & { sourceActivityId?: string | null; progress?: string | null };

const NO_TASKS: readonly TurnDelegatedTask[] = [];

export function delegatedTaskTone(
  task: Pick<TurnDelegatedTask, "status" | "needsAction"> & Partial<Pick<TurnDelegatedTask, "workState">>,
): SubagentTone {
  if (task.status === "running") return task.needsAction ? "waiting" : "working";
  if (task.status === "completed") return "done";
  return task.status === "cancelled" ? "stopped" : "failed";
}

const STATUS_KEYS: Record<SubagentTone, Exclude<keyof TurnAgentStatus, "total" | "agents" | "commands">> = {
  working: "live",
  waiting: "waiting",
  queued: "queued",
  done: "done",
  stopped: "stopped",
  failed: "failed",
  review: "review",
  remote: "remote",
};

export function turnAgentStatus(
  traces: readonly SubagentTrace[],
  tasks: readonly TurnDelegatedTask[] = NO_TASKS,
): TurnAgentStatus | null {
  if (traces.length === 0 && tasks.length === 0) return null;
  const status: TurnAgentStatus = {
    live: 0,
    waiting: 0,
    queued: 0,
    total: traces.length + tasks.length,
    done: 0,
    stopped: 0,
    failed: 0,
    review: 0,
    remote: 0,
    agents: 0,
    commands: 0,
    held: 0,
  };
  for (const trace of traces) {
    status[STATUS_KEYS[subagentTone(trace)]] += 1;
    if (isBackgroundCommandTrace(trace)) status.commands += 1;
    else status.agents += 1;
  }
  for (const task of tasks) {
    status[STATUS_KEYS[delegatedTaskTone(task)]] += 1;
    status.agents += 1;
    if (task.status === "running") status.held += 1;
  }
  return status;
}

export function sameSubagentRevisions(
  previous: readonly SubagentTrace[] | undefined,
  next: readonly SubagentTrace[] | undefined,
): boolean {
  if (previous === next) return true;
  const left = previous ?? [];
  const right = next ?? [];
  return left.length === right.length
    && left.every((trace, index) => trace.id === right[index]!.id
      && trace.sequence === right[index]!.sequence
      && trace.updatedAt === right[index]!.updatedAt);
}

export function subagentGroupNeedsReview(status: TurnAgentStatus): boolean {
  return status.failed + status.review > 0;
}

export function subagentGroupFoldable(status: TurnAgentStatus | null): boolean {
  return status !== null && status.live === 0 && status.held === 0 && !subagentGroupNeedsReview(status);
}

export function subagentGroupSettledDone(status: TurnAgentStatus): boolean {
  return status.total > 0 && status.done + status.remote === status.total;
}

function sameCollapsedTrace(left: SubagentTrace, right: SubagentTrace): boolean {
  return left === right || (
    left.id === right.id
    && left.status === right.status
    && left.isLive === right.isLive
    && left.providerId === right.providerId
    && left.createdAt === right.createdAt
    && left.durationMs === right.durationMs
    && (left.isLive || left.updatedAt === right.updatedAt)
  );
}

function samePanelTrace(left: SubagentTrace, right: SubagentTrace): boolean {
  return left === right || (
    sameCollapsedTrace(left, right)
    && left.providerName === right.providerName
    && left.providerRole === right.providerRole
    && left.description === right.description
    && left.progress === right.progress
    && left.result === right.result
  );
}

function sameTraces(
  previous: readonly SubagentTrace[] | undefined,
  next: readonly SubagentTrace[] | undefined,
  same: (left: SubagentTrace, right: SubagentTrace) => boolean,
): boolean {
  if (previous === next) return true;
  const left = previous ?? [];
  const right = next ?? [];
  return left.length === right.length
    && left.every((trace, index) => same(trace, right[index]!));
}

export function sameSubagentPanelTraces(
  previous: readonly SubagentTrace[] | undefined,
  next: readonly SubagentTrace[] | undefined,
): boolean {
  return sameTraces(previous, next, samePanelTrace);
}

function sameDelegatedTask(left: TurnDelegatedTask, right: TurnDelegatedTask): boolean {
  return left === right || (
    left.taskId === right.taskId
    && left.childConversationId === right.childConversationId
    && left.title === right.title
    && left.status === right.status
    && left.workState === right.workState
    && (left.needsAction?.kind ?? null) === (right.needsAction?.kind ?? null)
    && left.route.providerId === right.route.providerId
    && left.route.modelId === right.route.modelId
    && left.route.reasoningEffort === right.route.reasoningEffort
    && left.createdAt === right.createdAt
    && left.updatedAt === right.updatedAt
    && (left.finishedAt ?? null) === (right.finishedAt ?? null)
    && (left.resultPreview ?? null) === (right.resultPreview ?? null)
    && (left.progress ?? null) === (right.progress ?? null)
    && (left.sourceActivityId ?? null) === (right.sourceActivityId ?? null)
  );
}

export function sameDelegatedTasks(
  previous: readonly TurnDelegatedTask[] | undefined,
  next: readonly TurnDelegatedTask[] | undefined,
): boolean {
  if (previous === next) return true;
  const left = previous ?? NO_TASKS;
  const right = next ?? NO_TASKS;
  return left.length === right.length
    && left.every((task, index) => sameDelegatedTask(task, right[index]!));
}

export function subagentCountLabel(status: Pick<TurnAgentStatus, "agents" | "commands">): string {
  return [
    status.agents > 0 ? `${status.agents} ${status.agents === 1 ? "subagent" : "subagents"}` : null,
    status.commands > 0 ? `${status.commands} ${status.commands === 1 ? "background command" : "background commands"}` : null,
  ].filter(Boolean).join(" · ");
}

export interface TurnAgentStatusPart {
  tone: SubagentTone;
  text: string;
}

export function subagentGroupWorking(status: TurnAgentStatus): number {
  return status.live + status.waiting + status.queued + status.remote;
}

export function turnAgentStatusParts(status: TurnAgentStatus): TurnAgentStatusPart[] {
  return ([
    ["working", subagentGroupWorking(status), "working", "working"],
    ["done", status.done, "done", "done"],
    ["failed", status.failed, "failed", "failed"],
    ["stopped", status.stopped, "stopped", "stopped"],
    ["review", status.review, "needs review", "need review"],
  ] as const).flatMap(([tone, count, one, many]) =>
    count > 0 ? [{ tone, text: `${count} ${count === 1 ? one : many}` }] : []);
}

export function turnAgentStatusText(status: TurnAgentStatus): string {
  return turnAgentStatusParts(status).map(({ text }) => text).join(" · ");
}

const LIVE_WORDS: Partial<Record<SubagentTrace["status"], string>> = {
  queued: "Queued",
  waiting: "Waiting",
};

const SETTLED_WORDS: Partial<Record<SubagentTrace["status"], string>> = {
  completed: "Completed",
  cancelled: "Stopped",
  failed: "Failed",
  interrupted: "Interrupted",
  lost: "Lost",
  unknown: "Needs review",
};

export function subagentStatusWord(trace: SubagentToneTrace): string {
  if (stillRunningRemotely(trace)) return "Running in the cloud";
  return trace.isLive
    ? LIVE_WORDS[trace.status] ?? "Running"
    : SETTLED_WORDS[trace.status] ?? "Completed";
}

export function delegatedTaskStatusWord(
  task: Pick<TurnDelegatedTask, "status" | "needsAction"> & Partial<Pick<TurnDelegatedTask, "workState">>,
): string {
  if (task.status === "running") return task.needsAction || task.workState === "waiting_for_children" ? "Waiting" : "Running";
  return SETTLED_WORDS[task.status] ?? "Completed";
}

export function delegatedTaskModelLine(task: Pick<TurnDelegatedTask, "route">): string {
  const { providerId, modelId, reasoningEffort } = task.route;
  const model = modelId === "provider-default" ? agentRequestProviderName(providerId) : modelId;
  return [model, reasoningEffort].filter(Boolean).join(" · ");
}

export function subagentRowName(trace: SubagentTrace): string {
  if (isBackgroundCommandTrace(trace)) return subagentKindLabel(trace);
  return subagentIdentityLabel(trace) ?? subagentKindLabel(trace);
}

const MAX_DETAIL_CHARS = 280;
const MAX_PATH_CHARS = 40;
const PATH_LIKE = /[\\/]/u;
const MARKDOWN_LINK = /!?\[([^\]]+)\]\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)/gu;

export function subagentCardDetail(detail: string | null | undefined): string | null {
  if (!detail || /^Child task ended with status\b/iu.test(detail)) return null;
  const plain = detail
    .replace(MARKDOWN_LINK, "$1")
    .replace(/`/gu, "")
    .replace(/^[ \t]*[-*][ \t]+/gmu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (!plain) return null;
  const line = plain
    .split(" ")
    .map((token) => token.length > MAX_PATH_CHARS && PATH_LIKE.test(token)
      ? middleTruncate(token, MAX_PATH_CHARS)
      : token)
    .join(" ");
  const characters = Array.from(line);
  return characters.length <= MAX_DETAIL_CHARS
    ? line
    : `${characters.slice(0, MAX_DETAIL_CHARS - 1).join("").trimEnd()}…`;
}

export function subagentRowDetail(
  trace: Pick<SubagentTrace, "isLive" | "progress" | "result">,
): string | null {
  const progress = trace.progress?.trim();
  const result = trace.result?.trim();
  return subagentCardDetail(trace.isLive ? progress || result : result || progress);
}

export function delegatedTaskRowDetail(
  task: Pick<TurnDelegatedTask, "status"> & Partial<Pick<TurnDelegatedTask, "progress" | "resultPreview">>,
): string | null {
  const progress = task.progress?.trim();
  const result = task.resultPreview?.trim();
  return subagentCardDetail(task.status === "running" ? progress || result : result || progress);
}

export interface SubagentGroupSpan {
  startedAt: number;
  endedAt: number | null;
}

function traceEnd(trace: SubagentTrace, startedAt: number): number {
  if (trace.durationMs !== null) return startedAt + trace.durationMs;
  return trace.status === "lost" ? Number.NaN : Date.parse(trace.updatedAt);
}

export function delegatedTaskSpan(task: TurnDelegatedTask): SubagentGroupSpan | null {
  return subagentGroupSpan([], [task]);
}

export function subagentGroupSpan(
  traces: readonly SubagentTrace[],
  tasks: readonly TurnDelegatedTask[] = NO_TASKS,
): SubagentGroupSpan | null {
  let startedAt = Number.POSITIVE_INFINITY;
  let endedAt = Number.NEGATIVE_INFINITY;
  let live = false;
  const include = (start: number, working: boolean, end: () => number): void => {
    if (!Number.isFinite(start)) return;
    startedAt = Math.min(startedAt, start);
    if (working) live = true;
    else {
      const ended = end();
      if (Number.isFinite(ended)) endedAt = Math.max(endedAt, ended);
    }
  };
  for (const trace of traces) {
    const start = Date.parse(trace.createdAt);
    include(start, subagentTone(trace) === "working", () => traceEnd(trace, start));
  }
  for (const task of tasks) {
    include(Date.parse(task.createdAt), task.status === "running",
      () => Date.parse(task.finishedAt ?? task.updatedAt));
  }
  if (!Number.isFinite(startedAt)) return null;
  if (live) return { startedAt, endedAt: null };
  return Number.isFinite(endedAt) ? { startedAt, endedAt } : null;
}

export function subagentGroupElapsedMs(span: SubagentGroupSpan, now: number): number {
  return Math.max(0, (span.endedAt ?? now) - span.startedAt);
}
