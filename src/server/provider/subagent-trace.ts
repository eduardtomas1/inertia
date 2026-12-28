import { redactCredentialText as scrubSubagentSecrets } from "../../node/credential-redaction";
import type { SubagentTaskStep, SubagentTraceStatus } from "../../shared/contracts";
import { clipCodeUnits } from "../../shared/code-units";
import {
  MAX_SUBAGENT_LABEL_CHARS,
  MAX_SUBAGENT_STEP_LABEL_CHARS,
  MAX_SUBAGENT_STEPS,
  MAX_SUBAGENT_STEPS_JSON_CHARS,
} from "../../shared/subagent-task-limits";

export {
  MAX_SUBAGENT_ACTIVITY_ID_CHARS,
  MAX_SUBAGENT_COMMAND_CHARS,
  MAX_SUBAGENT_DESCRIPTION_CHARS,
  MAX_SUBAGENT_LABEL_CHARS,
  MAX_SUBAGENT_PROGRESS_CHARS,
  MAX_SUBAGENT_RESULT_CHARS,
} from "../../shared/subagent-task-limits";

export const MAX_SUBAGENT_TRACES_PER_TURN = 128;
/**
 * Background commands, monitors and MCP tasks share the per-turn trace cap
 * with delegated agents but may never take more than half of it.
 */
export const MAX_SUBAGENT_NON_AGENT_TRACES_PER_TURN = 64;
export const MAX_SUBAGENT_TOOL_USE_COUNT = 1_000_000;
export const MAX_SUBAGENT_DURATION_MS = 31 * 24 * 60 * 60 * 1_000;

const TERMINAL_SUBAGENT_STATUSES = new Set<SubagentTraceStatus>([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "lost",
]);

export { scrubSubagentSecrets };

export function isTerminalSubagentStatus(status: SubagentTraceStatus): boolean {
  return TERMINAL_SUBAGENT_STATUSES.has(status);
}

export function boundedSubagentText(
  value: unknown,
  maxChars: number,
): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\0/gu, "").trim();
  if (!text) return null;
  return clipCodeUnits(scrubSubagentSecrets(text), maxChars);
}

export function boundedSubagentIdentifier(
  value: unknown,
  maxChars = 1_000,
): string | null {
  if (typeof value !== "string") return null;
  const identifier = value.replace(/\0/gu, "").trim();
  return identifier ? identifier.slice(0, maxChars) : null;
}

export function boundedSubagentCount(
  value: unknown,
  maximum: number,
): number | null {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value >= 0
    && value <= maximum
    ? value
    : null;
}

export function boundedSubagentLabel(
  value: string | null | undefined,
  maxChars = MAX_SUBAGENT_LABEL_CHARS,
): string | null {
  const text = value?.trim();
  if (!text) return null;
  if (text.length <= maxChars) return text;
  return clipCodeUnits(text, maxChars).trim() || null;
}

const SUBAGENT_STEP_STATUSES = new Set<SubagentTaskStep["status"]>([
  "running",
  "completed",
  "failed",
]);

/**
 * Keeps at most the most recent allowed steps whose labels survive the given
 * scrubber, and drops the oldest until the serialized form fits its column.
 */
export function boundedSubagentSteps(
  value: unknown,
  label: (text: string) => string | null,
): SubagentTaskStep[] | null {
  if (!Array.isArray(value)) return null;
  const steps: SubagentTaskStep[] = [];
  for (const candidate of value.slice(-MAX_SUBAGENT_STEPS)) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const { label: rawLabel, status } = candidate as Record<string, unknown>;
    if (typeof rawLabel !== "string" || !SUBAGENT_STEP_STATUSES.has(status as SubagentTaskStep["status"])) continue;
    const text = boundedSubagentLabel(label(rawLabel), MAX_SUBAGENT_STEP_LABEL_CHARS);
    if (text) steps.push({ label: text, status: status as SubagentTaskStep["status"] });
  }
  while (steps.length > 0 && JSON.stringify(steps).length > MAX_SUBAGENT_STEPS_JSON_CHARS) {
    steps.shift();
  }
  return steps.length > 0 ? steps : null;
}

export function subagentTaskStepsFromJson(value: string | null): SubagentTaskStep[] | null {
  if (value === null) return null;
  try {
    return boundedSubagentSteps(JSON.parse(value), (text) => text);
  } catch {
    return null;
  }
}
