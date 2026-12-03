import type { SubagentTrace } from "@shared/contracts";

/*
 * The small part of delegated-task presentation that the timeline's height
 * estimate needs on first load. Titles, state words and names stay with the
 * rows that render them.
 */

export function isBackgroundCommandTrace(trace: SubagentTrace): boolean {
  return trace.taskKind === "shell" || trace.taskKind === "monitor" || trace.taskKind === "mcp";
}

/** The step the agent is on now: its latest step while live. */
export function subagentCurrentStep(trace: SubagentTrace): string | null {
  if (!trace.isLive) return null;
  return trace.steps?.at(-1)?.label ?? trace.activity ?? trace.progress;
}

export function linkedSubagentTraces(
  traces: readonly SubagentTrace[],
): ReadonlyMap<string, SubagentTrace> {
  const linked = new Map<string, SubagentTrace>();
  for (const trace of traces) {
    if (trace.activityId && !linked.has(trace.activityId)) linked.set(trace.activityId, trace);
  }
  return linked;
}
