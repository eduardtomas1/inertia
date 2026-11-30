import type { AgentTurn, SubagentTrace } from "@shared/contracts";
import { isListedAgentTrace } from "@shared/listed-agent-traces";
import type { DelegatedAgentStatus } from "../orchestration/delegated-agents-contract";

export interface NativeAgentSource {
  ownerConversationId: string;
  traces: readonly SubagentTrace[];
  fullTraceIds: ReadonlySet<string>;
  turns: readonly AgentTurn[];
}

const STATUS: Record<SubagentTrace["status"], DelegatedAgentStatus> = {
  queued: "running",
  spawned: "running",
  running: "running",
  waiting: "waiting",
  completed: "completed",
  failed: "failed",
  lost: "failed",
  cancelled: "stopped",
  interrupted: "stopped",
  unknown: "idle",
};

export function nativeAgentStatus(trace: Pick<SubagentTrace, "status" | "isLive">): DelegatedAgentStatus {
  if (trace.isLive && STATUS[trace.status] === "idle") return "running";
  const status = STATUS[trace.status];
  if (!trace.isLive && (status === "running" || status === "waiting")) return "idle";
  return status;
}

function fresher(listed: SubagentTrace, full: SubagentTrace): SubagentTrace {
  if (full.sequence >= listed.sequence) return full;
  return {
    ...full,
    status: listed.status,
    isLive: listed.isLive,
    providerStatus: listed.providerStatus,
    model: listed.model ?? full.model,
    effort: listed.effort ?? full.effort,
    durationMs: listed.durationMs ?? full.durationMs,
    toolUseCount: listed.toolUseCount ?? full.toolUseCount,
    sequence: listed.sequence,
    updatedAt: listed.updatedAt,
  };
}

export function mergeNativeAgentTraces(
  ownerConversationId: string,
  listed: readonly SubagentTrace[] | undefined,
  full: readonly SubagentTrace[],
): Pick<NativeAgentSource, "traces" | "fullTraceIds"> {
  const byId = new Map<string, SubagentTrace>();
  const fullTraceIds = new Set<string>();
  for (const trace of listed ?? []) {
    if (trace.conversationId === ownerConversationId && isListedAgentTrace(trace)) byId.set(trace.id, trace);
  }
  for (const trace of full) {
    if (trace.conversationId !== ownerConversationId || !isListedAgentTrace(trace)) continue;
    const known = byId.get(trace.id);
    byId.set(trace.id, known ? fresher(known, trace) : trace);
    fullTraceIds.add(trace.id);
  }
  const traces = [...byId.values()].sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt, "en") || left.sequence - right.sequence || left.id.localeCompare(right.id, "en"));
  return { traces, fullTraceIds };
}

export function nativeAgentChildren(
  traces: readonly SubagentTrace[],
  parentTraceId: string | null,
): SubagentTrace[] {
  if (parentTraceId !== null) return traces.filter((trace) => trace.parentTraceId === parentTraceId);
  const ids = new Set(traces.map(({ id }) => id));
  return traces.filter((trace) => trace.parentTraceId === null || !ids.has(trace.parentTraceId) || trace.parentTraceId === trace.id);
}
