import type { SubagentTaskKind, SubagentTrace } from "./contracts/agent";
import { subagentTrace } from "./contracts/subagent-trace-schema";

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

export function listedAgentTracesCoherent(value: unknown, conversationId: string): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_LISTED_AGENT_TRACES) return false;
  const ids = new Set<string>();
  for (const trace of value) {
    if (!subagentTrace(trace)) return false;
    const listed = trace as SubagentTrace;
    if (listed.conversationId !== conversationId || !isListedAgentTrace(listed) || ids.has(listed.id)) return false;
    if (listed.description !== null && listed.description.length > MAX_LISTED_AGENT_DESCRIPTION_CHARS) return false;
    ids.add(listed.id);
  }
  return true;
}
