import type { AgentActivity } from "./contracts/agent";
import {
  formatHostToolLabel,
  HOST_TOOL_LABEL_SPECS,
  INERTIA_QUEUE_ACTION_SPECS,
  INERTIA_SCHEDULE_TASK_UPDATE_SPEC,
  type HostToolLabelSpec,
} from "./host-tool-labels";

const SHELL_WRAPPER_PATTERN =
  /^(?:(?:\/usr)?\/bin\/)?(?:ba|z|da)?sh\s+-l?c\s+([\s\S]+)$/u;
const LEADING_CD_PATTERN = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*&&\s*/u;
const SETUP_LINE_PATTERN =
  /^(?:#|export\s+[A-Za-z_][A-Za-z0-9_]*=|set\s+[-+][a-zA-Z]+|cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*$|source\s+\S+\s*$|\.\s+\S+\s*$)/u;
const HOST_TOOL_TITLE =
  /^(?:Tool\s*·\s*)?(?:(?:mcp_{1,2})?(?:inertia-chat-(?:manager|secrets|waits)(?:_{1,2}|[./]|\s*:\s*)|inertia_[0-9a-f]{32}(?:_{1,2}|[./]|\s*:\s*)|inertia(?:_{1,2}|[./]|\s*:\s*)))?(inertia_[a-z0-9_]+)(?:\s*:\s*(.*))?$/u;
const QUEUE_ACTION_DETAIL = /(?:"action"\s*:\s*"|action\s*[:=]\s*"?)(list|read|edit|cancel|reorder|promote_to_steer)\b/u;
const QUEUE_ACTION_SUFFIX = /^(list|read|edit|cancel|reorder|promote_to_steer)\b/u;
const SCHEDULE_TASK_UPDATE_DETAIL = /(?:"scheduledTaskId"\s*:\s*"[^"]+"|scheduledTaskId\s*[:=]\s*[^\s,}]+)/u;
const SCHEDULE_TASK_UPDATE_SUFFIX = /^update\b/iu;
const PROXY_CALL_TARGET_NAME = /^inertia_[a-z0-9_]+$/u;
const PROXY_CALL_TARGET_VALUE = /^\s*:\s*"(inertia_[a-z0-9_]+)"/u;

function proxyCallTarget(detail: string): string | undefined {
  const trimmed = detail.trimStart();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    const name = (JSON.parse(trimmed) as { name?: unknown } | null)?.name;
    return typeof name === "string" && PROXY_CALL_TARGET_NAME.test(name) ? name : undefined;
  } catch {
    return truncatedTopLevelName(trimmed);
  }
}

function jsonStringEnd(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") index += 1;
    else if (char === "\"") return index;
  }
  return -1;
}

function truncatedTopLevelName(text: string): string | undefined {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\"") {
      const end = jsonStringEnd(text, index);
      if (end < 0) return undefined;
      if (depth === 1 && text.slice(index + 1, end) === "name") {
        const value = PROXY_CALL_TARGET_VALUE.exec(text.slice(end + 1));
        if (value) return value[1];
        if (/^\s*:/u.test(text.slice(end + 1))) return undefined;
      }
      index = end;
    } else if (char === "{" || char === "[") {
      depth += 1;
    } else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth <= 0) return undefined;
    }
  }
  return undefined;
}

/** T3's title for the notice that shows why the provider stopped a run (a Codex hook stop). */
export const PROVIDER_STOP_NOTICE_TITLE = "Stopped by the provider";

/**
 * The runtime's provider stop notice, written with the run's settlement. T3 shows it as a visible warning, so it is
 * classified by kind and title, never by its detail (the provider's reason).
 */
export function isProviderStopNotice(activity: Pick<AgentActivity, "kind" | "title">): boolean {
  return activity.kind === "status" && activity.title === PROVIDER_STOP_NOTICE_TITLE;
}

export function unwrapShellCommand(command: string): string {
  const trimmed = command.trim();
  const match = SHELL_WRAPPER_PATTERN.exec(trimmed);
  if (!match) return trimmed;
  let body = match[1]!.trim();
  const quote = body[0];
  if (
    (quote === "'" || quote === "\"")
    && body.length >= 2
    && body.endsWith(quote)
  ) {
    body = body.slice(1, -1);
  }
  return body.replace(/'"'"'/gu, "'").trim();
}

export function commandDisplayText(command: string): string {
  const lines = unwrapShellCommand(command)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const meaningful = lines.find((line) => !SETUP_LINE_PATTERN.test(line))
    ?? lines[0]
    ?? "";
  return meaningful.replace(LEADING_CD_PATTERN, "");
}

export function hostToolName(
  activity: Pick<AgentActivity, "kind" | "title"> & Partial<Pick<AgentActivity, "detail">>,
): string | null {
  if (activity.kind !== "tool") return null;
  const name = HOST_TOOL_TITLE.exec(activity.title.trim())?.[1];
  if (name === "inertia_tool_call") return proxyCallTarget(activity.detail ?? "") ?? name;
  return name ?? null;
}

export function hostToolActivityTitle(
  activity: Pick<AgentActivity, "kind" | "title" | "status"> & Partial<Pick<AgentActivity, "detail">>,
): string | null {
  if (activity.kind !== "tool") return null;
  const match = HOST_TOOL_TITLE.exec(activity.title.trim());
  const name = match?.[1];
  if (name === undefined) return null;
  const key = name.slice(8);
  const suffix = match?.[2]?.trim() ?? "";
  const detail = activity.detail ?? "";
  let spec: HostToolLabelSpec | undefined;
  if (key === "tool_call") {
    const target = proxyCallTarget(detail)?.slice(8);
    spec = (target && target !== "tool_call" && target !== "tool_search" ? hostToolSpec(target, detail, "") : undefined)
      ?? HOST_TOOL_LABEL_SPECS[key];
  } else {
    spec = hostToolSpec(key, detail, suffix);
  }
  return spec ? formatHostToolLabel(spec, activity.status) : null;
}

function hostToolSpec(key: string, detail: string, suffix: string): HostToolLabelSpec | undefined {
  if (key === "queue") {
    const action = QUEUE_ACTION_DETAIL.exec(detail)?.[1] ?? QUEUE_ACTION_SUFFIX.exec(suffix)?.[1];
    return (action ? INERTIA_QUEUE_ACTION_SPECS[action] : undefined) ?? HOST_TOOL_LABEL_SPECS[key];
  }
  if (key === "schedule_task") {
    const isUpdate = SCHEDULE_TASK_UPDATE_DETAIL.test(detail) || SCHEDULE_TASK_UPDATE_SUFFIX.test(suffix);
    return isUpdate ? INERTIA_SCHEDULE_TASK_UPDATE_SPEC : HOST_TOOL_LABEL_SPECS[key];
  }
  return HOST_TOOL_LABEL_SPECS[key];
}

export type ActivityExecutionCategory =
  | "searching"
  | "coding"
  | "command"
  | "reasoning"
  | "tool"
  | "attention";

const CANONICAL_SEARCH_ACTIVITY_PATTERN = /^web (?:fetch|search)$/iu;
const CANONICAL_CODING_ACTIVITY_PATTERN = /^(?:edit|notebook edit|write)$/iu;
const SEARCH_ACTIVITY_PHRASE_PATTERN =
  /^(?:browse|find online|look up|lookup|search)\b/iu;
const CODING_ACTIVITY_PHRASE_PATTERN =
  /^(?:apply (?:a )?patch|create (?:a )?file|edit|file change|refactor|write (?:a )?file)\b/iu;

function normalizedActivityTitle(title: string): string {
  return title
    .replace(/([a-z\d])([A-Z])/gu, "$1 $2")
    .replace(/[_-]+/gu, " ")
    .trim();
}

export function activityExecutionCategory(
  activity: Pick<AgentActivity, "kind" | "title" | "status">,
): ActivityExecutionCategory {
  if (activity.status === "failed" || activity.kind === "error") {
    return "attention";
  }
  if (activity.kind === "reasoning") return "reasoning";
  if (activity.kind === "command") return "command";
  if (activity.kind === "file") return "coding";
  const normalizedTitle = normalizedActivityTitle(activity.title);
  if (
    CANONICAL_SEARCH_ACTIVITY_PATTERN.test(normalizedTitle)
    || SEARCH_ACTIVITY_PHRASE_PATTERN.test(normalizedTitle)
  ) return "searching";
  if (
    CANONICAL_CODING_ACTIVITY_PATTERN.test(normalizedTitle)
    || CODING_ACTIVITY_PHRASE_PATTERN.test(normalizedTitle)
  ) {
    return "coding";
  }
  return "tool";
}
