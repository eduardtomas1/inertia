import type { AgentTurn, SubagentTrace } from "@shared/contracts";
import { canStopSubagentTrace } from "../../utils/subagentDisclosure";
import { subagentTaskTitle } from "../../utils/subagentTaskPresentation";
import { delegatedAgentPreview, type DelegatedAgentEntry } from "../orchestration/delegated-agents-model";
import type { DelegatedAgentTabView } from "../delegated-agents/delegatedAgentTabs";
import type { NativeAgentRef } from "./native-agents-contract";
import { nativeAgentChildren, nativeAgentStatus, type NativeAgentSource } from "./nativeAgentsModel";

export function nativeAgentStartedAt(trace: Pick<SubagentTrace, "createdAt">): string {
  return trace.createdAt;
}

export function nativeAgentCompletedAt(trace: Pick<SubagentTrace, "status" | "isLive" | "createdAt" | "updatedAt" | "durationMs">): string | null {
  const status = nativeAgentStatus(trace);
  if (status === "running" || status === "waiting") return null;
  const started = Date.parse(trace.createdAt);
  if (trace.durationMs !== null && Number.isFinite(started)) return new Date(started + trace.durationMs).toISOString();
  return trace.updatedAt;
}

export function nativeAgentTitle(trace: SubagentTrace): string {
  return subagentTaskTitle(trace);
}

export function nativeAgentPreview(trace: Pick<SubagentTrace, "isLive" | "progress" | "result" | "activity">): string | null {
  return delegatedAgentPreview(trace.isLive ? trace.activity ?? trace.progress : trace.result ?? trace.progress);
}

export function canStopNativeAgent(trace: SubagentTrace, turns: readonly AgentTurn[]): boolean {
  return canStopSubagentTrace(trace, turns);
}

export function nativeAgentRow(trace: SubagentTrace, ownerConversationId: string, turns: readonly AgentTurn[]): DelegatedAgentEntry {
  const ref: NativeAgentRef = { ownerConversationId, traceId: trace.id };
  return {
    childConversationId: trace.id,
    archived: false,
    waitingFor: null,
    turnId: trace.turnId,
    reasoningEffort: trace.effort,
    fast: false,
    branch: null,
    worktreePath: null,
    title: nativeAgentTitle(trace),
    providerId: trace.providerId,
    modelLabel: trace.model,
    status: nativeAgentStatus(trace),
    createdAt: trace.createdAt,
    startedAt: nativeAgentStartedAt(trace),
    completedAt: nativeAgentCompletedAt(trace),
    native: {
      ...ref,
      canStop: canStopNativeAgent(trace, turns),
      preview: nativeAgentPreview(trace),
    },
  };
}

export function nativeAgentRows(source: NativeAgentSource | null | undefined): DelegatedAgentEntry[] {
  if (!source) return [];
  return nativeAgentChildren(source.traces, null)
    .map((trace) => nativeAgentRow(trace, source.ownerConversationId, source.turns));
}

export function nativeAgentTabView(trace: SubagentTrace | null): DelegatedAgentTabView {
  if (!trace) return { title: "Subagent", providerId: null, status: "idle", waitingFor: null, state: null };
  const status = nativeAgentStatus(trace);
  return {
    title: nativeAgentTitle(trace),
    providerId: trace.providerId,
    status,
    waitingFor: null,
    state: status === "running" || status === "waiting" ? "running" : null,
  };
}
