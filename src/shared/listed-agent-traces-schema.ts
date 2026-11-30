import type { SubagentTrace } from "./contracts/agent";
import { subagentTrace } from "./contracts/subagent-trace-schema";
import {
  isListedAgentTrace,
  MAX_LISTED_AGENT_DESCRIPTION_CHARS,
  MAX_LISTED_AGENT_TRACES,
} from "./listed-agent-traces";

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
