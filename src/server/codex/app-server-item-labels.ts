import { commandExecutionLabel } from "./app-server-config";
import { boundedText, stringValue, type JsonObject } from "./protocol";
import { CODEX_CONTEXT_COMPACTION_TITLE } from "../provider/context-compaction-activity";
import { plainObjectOrNull } from "../../shared/plain-object";

export function codexMcpToolLabel(item: JsonObject): string {
  const server = boundedText(item.server, 120);
  const tool = boundedText(item.tool, 160);
  return server && tool
    ? `MCP · ${server}/${tool}`
    : tool ? `MCP · ${tool}` : "MCP tool";
}

const PROXIED_HOST_TOOL = /^inertia_[a-z0-9_]{1,80}$/u;
const QUEUE_ACTION = /^(list|read|edit|cancel|reorder|promote_to_steer)$/u;

export function codexDynamicToolLabel(item: JsonObject): string {
  const tool = boundedText(item.tool, 160);
  if (tool === "inertia_tool_call") {
    const call = plainObjectOrNull(item.arguments);
    const inner = stringValue(call?.name);
    if (inner && PROXIED_HOST_TOOL.test(inner) && inner !== "inertia_tool_call" && inner !== "inertia_tool_search") {
      const action = inner === "inertia_queue" ? stringValue(plainObjectOrNull(call?.arguments)?.action) : undefined;
      return action && QUEUE_ACTION.test(action) ? `Tool · ${inner}: ${action}` : `Tool · ${inner}`;
    }
  }
  return tool ? `Tool · ${tool}` : "Dynamic tool";
}

export function codexWebSearchActivity(
  item: JsonObject,
): { label: string; detail?: string } {
  const action = plainObjectOrNull(item.action);
  const actionType = stringValue(action?.type);
  if (actionType === "openPage") {
    const url = boundedText(action?.url, 4_000);
    return { label: "Open web page", ...(url ? { detail: `URL:\n${url}` } : {}) };
  }
  if (actionType === "findInPage") {
    const url = boundedText(action?.url, 4_000);
    const pattern = boundedText(action?.pattern, 1_000);
    const detail = [
      url ? `URL:\n${url}` : null,
      pattern ? `Pattern:\n${pattern}` : null,
    ].filter((part): part is string => Boolean(part)).join("\n\n");
    return { label: "Find on web page", ...(detail ? { detail } : {}) };
  }
  const query = boundedText(action?.query, 4_000)
    ?? boundedText(item.query, 4_000);
  return {
    label: "Search the web",
    ...(query ? { detail: `Query:\n${query}` } : {}),
  };
}

export function codexItemActivityLabel(item: JsonObject): string | null {
  switch (stringValue(item.type)) {
    case "reasoning":
      return "Thinking";
    case "commandExecution":
      return commandExecutionLabel(item);
    case "fileChange":
      return "File change";
    case "mcpToolCall":
      return codexMcpToolLabel(item);
    case "dynamicToolCall":
      return codexDynamicToolLabel(item);
    case "webSearch":
      return codexWebSearchActivity(item).label;
    case "imageView":
      return "View image";
    case "imageGeneration":
      return "Generate image";
    case "contextCompaction":
      return CODEX_CONTEXT_COMPACTION_TITLE;
    default:
      return null;
  }
}

function firstChangePath(item: JsonObject): string | null {
  if (!Array.isArray(item.changes)) return null;
  for (const entry of item.changes.slice(0, 16)) {
    const path = boundedText(plainObjectOrNull(entry)?.path, 2_000);
    if (path) return path;
  }
  return null;
}

/**
 * The step label of one delegated-agent item: what it does and one key input,
 * never output, diffs or file contents. Thinking and messages are not steps.
 */
export function codexSubagentStep(item: JsonObject): { tool: string; keyInput: string | null } | null {
  switch (stringValue(item.type)) {
    case "commandExecution": {
      const command = boundedText(item.command, 4_000)
        ?? boundedText(item.cmd, 4_000)
        ?? (Array.isArray(item.command)
          ? item.command.filter((part): part is string => typeof part === "string").join(" ")
          : null);
      return { tool: "Command", keyInput: command || null };
    }
    case "fileChange":
      return { tool: "File change", keyInput: firstChangePath(item) };
    case "mcpToolCall":
      return { tool: codexMcpToolLabel(item), keyInput: null };
    case "dynamicToolCall":
      return { tool: codexDynamicToolLabel(item), keyInput: null };
    case "webSearch": {
      const activity = codexWebSearchActivity(item);
      return { tool: activity.label, keyInput: activity.detail?.split("\n")[1] ?? null };
    }
    case "imageView":
      return { tool: "View image", keyInput: boundedText(item.path, 2_000) ?? null };
    case "imageGeneration":
      return { tool: "Generate image", keyInput: null };
    default:
      return null;
  }
}

export function codexSubagentStepFailed(item: JsonObject): boolean {
  const status = stringValue(item.status);
  return status === "failed"
    || status === "declined"
    || (typeof item.exitCode === "number" && item.exitCode !== 0);
}
