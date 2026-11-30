import type { SubagentTaskKind, SubagentTrace } from "./contracts/agent";

export const MAX_LISTED_AGENT_TRACES = 256;
export const MAX_LISTED_AGENT_DESCRIPTION_CHARS = 400;
export const LISTED_AGENT_TRACE_KINDS = ["agent", "workflow", "remote"] as const satisfies readonly SubagentTaskKind[];

const LISTED_KINDS = new Set<string>(LISTED_AGENT_TRACE_KINDS);

export function isListedAgentTraceKind(kind: SubagentTaskKind): boolean {
  return LISTED_KINDS.has(kind);
}

export function isListedAgentTrace(trace: Pick<SubagentTrace, "taskKind">): boolean {
  return isListedAgentTraceKind(trace.taskKind);
}
