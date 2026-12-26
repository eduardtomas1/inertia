import type { AgentRunState } from "@shared/run-state";
import type { ActiveAgentPhase } from "../../utils/response-timeline/active-state";

const WORKING_PHASES: ReadonlySet<string> = new Set<ActiveAgentPhase>([
  "thinking",
  "searching",
  "coding",
  "command",
  "tool",
  "responding",
  "working",
]);

const LIFECYCLE_TITLES: Partial<Record<ActiveAgentPhase, string>> = {
  compacting: "Compacting context",
  queued: "Queued",
  starting: "Starting",
  delegated: "Delegating",
  retrying: "Retrying",
  cancelling: "Stopping",
  "waiting-for-approval": "Waiting for approval",
  "waiting-for-input": "Waiting for input",
};

const LIVE_RUN_STATES: ReadonlySet<AgentRunState> = new Set<AgentRunState>([
  "queued",
  "starting",
  "running",
  "delegated",
  "retrying",
  "waiting-for-approval",
  "waiting-for-input",
  "cancelling",
]);

const PROVIDER_OUTPUT_STATES: ReadonlySet<AgentRunState> = new Set<AgentRunState>([
  "starting",
  "running",
  "delegated",
  "retrying",
]);

export function isWorkingPhase(phase: string): boolean {
  return WORKING_PHASES.has(phase);
}

export function runStateIsLive(state: AgentRunState): boolean {
  return LIVE_RUN_STATES.has(state);
}

export function runStateExpectsProviderOutput(state: AgentRunState): boolean {
  return PROVIDER_OUTPUT_STATES.has(state);
}

export function workingPhaseForRunState(state: AgentRunState): ActiveAgentPhase {
  return state === "running" || !runStateIsLive(state) ? "working" : state as ActiveAgentPhase;
}

export function workingStatusTitle(phase: ActiveAgentPhase): string {
  return LIFECYCLE_TITLES[phase] ?? "Working";
}

export function workingStatusAnimated(phase: ActiveAgentPhase): boolean {
  return phase !== "waiting-for-approval" && phase !== "waiting-for-input";
}
