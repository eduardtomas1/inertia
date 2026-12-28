import { z } from "zod";

import { NATIVE_ANTHROPIC_PROFILE_ID } from "../../shared/claude-backend-profiles";

import {
  copyHarnessCapabilityMetadata,
  harnessCapabilityWithheldToolsOf,
  type HarnessCapabilityWithholding,
} from "../runtime/harness-capabilities";
import {
  INERTIA_TOOL_CALL,
  INERTIA_TOOL_SEARCH,
  unknownProviderHostToolMessage,
  type ProviderHostToolBridge,
  type ProviderHostToolCall,
  type ProviderHostToolDefinition,
  type ProviderHostToolResult,
} from "./contracts";

export function withRunImageCapability(bridge: ProviderHostToolBridge, available: () => boolean): ProviderHostToolBridge {
  const wrapped: ProviderHostToolBridge = {
    ...bridge,
    invoke: (call) => bridge.invoke({ ...call, imageInputAvailable: available() }),
  };
  copyHarnessCapabilityMetadata(bridge, wrapped);
  return wrapped;
}

export const EAGER_TOOLS: ReadonlySet<string> = new Set([
  "inertia_list_models",
  "inertia_delegate_task",
  "inertia_get_task_status",
  "inertia_request_secret",
  "inertia_send_to_user",
]);

export const SUBAGENT_WITHHOLDING: HarnessCapabilityWithholding = Object.freeze({
  code: "subagent_scope",
  message: "Delegated agents cannot start top-level chats or schedules; finish your task and report back.",
});

export const SUBAGENT_WITHHELD_TOOL_NAMES: readonly string[] = Object.freeze([
  "inertia_create_conversation",
  "inertia_fork_conversation",
  "inertia_merge_back_fork",
  "inertia_group_conversation",
  "inertia_schedule_task",
  "inertia_run_scheduled_task_now",
  "inertia_delete_scheduled_task",
  "inertia_list_scheduled_tasks",
]);

export const SUBAGENT_WITHHELD_TOOLS: ReadonlyMap<string, HarnessCapabilityWithholding> = new Map(
  SUBAGENT_WITHHELD_TOOL_NAMES.map((name) => [name, SUBAGENT_WITHHOLDING]),
);

export const CODEX_DEFER_LOADING_MIN_VERSION = "0.172.0";

export const PROXY_EXPOSURE_INSTRUCTION =
  "Other Inertia tools load on demand: call `inertia_tool_search` with what you need, then `inertia_tool_call({name, arguments})`.";

export const MAX_PROXY_SEARCH_BYTES = 8_000;
const MAX_PROXY_SEARCH_RESULTS = 10;
const MAX_PROXY_SEARCH_QUERY_CHARS = 200;
const SEMVER_IN_VERSION = /(?:^|[^0-9.])v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?/u;

const toolSearchSchema = z.object({
  query: z.string().trim().min(1).max(MAX_PROXY_SEARCH_QUERY_CHARS),
  limit: z.number().int().min(1).max(MAX_PROXY_SEARCH_RESULTS).optional(),
}).strict();

const toolCallSchema = z.object({
  name: z.string().trim().min(1).max(128),
  arguments: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const INERTIA_TOOL_SEARCH_DEFINITION: ProviderHostToolDefinition = Object.freeze({
  name: INERTIA_TOOL_SEARCH,
  description: "Search on-demand Inertia tools by name or keyword to inspect their schemas before calling inertia_tool_call.",
  inputSchema: Object.freeze({
    type: "object",
    additionalProperties: false,
    properties: {
      query: { type: "string", minLength: 1, maxLength: MAX_PROXY_SEARCH_QUERY_CHARS },
      limit: { type: "integer", minimum: 1, maximum: MAX_PROXY_SEARCH_RESULTS },
    },
    required: ["query"],
  }),
  inputValidator: toolSearchSchema,
  readOnly: true,
  idempotent: true,
  exposure: "eager",
});

export const INERTIA_TOOL_CALL_DEFINITION: ProviderHostToolDefinition = Object.freeze({
  name: INERTIA_TOOL_CALL,
  description: "Invoke an on-demand Inertia tool by exact name (find schemas with inertia_tool_search first).",
  inputSchema: Object.freeze({
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 128 },
      arguments: { type: "object" },
    },
    required: ["name"],
  }),
  inputValidator: toolCallSchema,
  readOnly: false,
  idempotent: false,
  exposure: "eager",
});

export function toolExposure(name: string): "eager" | "deferred" {
  return EAGER_TOOLS.has(name) ? "eager" : "deferred";
}

export function claudeProfileUsesNativeToolSearch(backendProfileId: string | null | undefined): boolean {
  return (backendProfileId ?? NATIVE_ANTHROPIC_PROFILE_ID) === NATIVE_ANTHROPIC_PROFILE_ID;
}

export function codexSupportsDeferLoading(version: string | null | undefined): boolean {
  if (!version) return false;
  const match = SEMVER_IN_VERSION.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const prerelease = match[4] !== undefined;
  if (major !== 0) return major > 0;
  if (minor !== 172) return minor > 172;
  if (patch !== 0) return patch > 0;
  return !prerelease;
}

export function isDeferredProxyBridge(bridge: ProviderHostToolBridge): boolean {
  return bridge.definitions.some(({ name }) => name === INERTIA_TOOL_CALL);
}

function withExposureAnnotation(
  definition: ProviderHostToolDefinition,
): ProviderHostToolDefinition {
  return Object.freeze({
    ...definition,
    exposure: toolExposure(definition.name),
  });
}

export function annotateExposure(bridge: ProviderHostToolBridge): ProviderHostToolBridge {
  const innerByName = new Map(bridge.definitions.map((definition) => [definition.name, definition]));
  const wrapped: ProviderHostToolBridge = {
    definitions: Object.freeze(bridge.definitions.map(withExposureAnnotation)),
    retiredToolNames: new Set([...(bridge.retiredToolNames ?? []), INERTIA_TOOL_SEARCH, INERTIA_TOOL_CALL]),
    ...(bridge.instructions ? { instructions: bridge.instructions } : {}),
    invoke: async (call) => {
      if (!innerByName.has(call.tool)) {
        const proxied = await invokeProxyTool(bridge, innerByName, call);
        if (proxied) return proxied;
      }
      return await bridge.invoke(call);
    },
  };
  copyHarnessCapabilityMetadata(bridge, wrapped, withExposureAnnotation);
  return wrapped;
}

interface SearchResultEntry {
  name: string;
  description: string;
  inputSchema?: Readonly<Record<string, unknown>>;
}

function scoreTool(
  tool: Pick<ProviderHostToolDefinition, "name" | "description">,
  terms: readonly string[],
): number {
  const name = tool.name.toLowerCase();
  const description = tool.description.toLowerCase();
  let total = 0;
  for (const term of terms) {
    if (term === name) total += 100;
    else if (name.includes(term)) total += 3;
    else if (description.includes(term)) total += 1;
  }
  return total;
}

function utf8Bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function proxyError(code: string, message: string): ProviderHostToolResult {
  return {
    success: false,
    text: JSON.stringify({ error: { code, message } }),
  };
}

function searchDefinitions(
  definitions: readonly ProviderHostToolDefinition[],
  query: string,
  limit: number,
): ProviderHostToolResult {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/u)
    .filter(Boolean);
  if (terms.some((term) => term === "remind" || term === "reminder" || term === "reminders")) {
    terms.push("inertia_schedule_task");
  }
  const matched = definitions
    .filter(({ name }) => name !== INERTIA_TOOL_SEARCH && name !== INERTIA_TOOL_CALL)
    .map((tool, index) => ({ tool, score: scoreTool(tool, terms), index }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, limit)
    .map(({ tool }) => tool);
  const results: SearchResultEntry[] = [];
  for (const tool of matched) {
    const full: SearchResultEntry = {
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    };
    if (utf8Bytes({ tools: [...results, full] }) <= MAX_PROXY_SEARCH_BYTES) {
      results.push(full);
      continue;
    }
    const compact: SearchResultEntry = {
      name: tool.name,
      description: tool.description,
    };
    if (utf8Bytes({ tools: [...results, compact] }) <= MAX_PROXY_SEARCH_BYTES) {
      results.push(compact);
      continue;
    }
    if (results.length === 0) {
      results.push({
        name: tool.name,
        description: `${tool.description.slice(0, 200)} (Truncated: exceeds response budget.)`,
      });
    }
    break;
  }
  return {
    success: true,
    text: JSON.stringify({ tools: results }),
  };
}

async function invokeProxyTool(
  bridge: ProviderHostToolBridge,
  innerByName: ReadonlyMap<string, ProviderHostToolDefinition>,
  call: ProviderHostToolCall,
): Promise<ProviderHostToolResult | null> {
  if (call.tool === INERTIA_TOOL_SEARCH) {
    const parsed = toolSearchSchema.safeParse(call.arguments);
    if (!parsed.success) {
      return proxyError("invalid_arguments", "inertia_tool_search requires a non-empty query (at most 200 characters) and optional limit (1-10).");
    }
    return searchDefinitions(
      bridge.definitions,
      parsed.data.query,
      parsed.data.limit ?? MAX_PROXY_SEARCH_RESULTS,
    );
  }
  if (call.tool !== INERTIA_TOOL_CALL) return null;
  const parsed = toolCallSchema.safeParse(call.arguments);
  if (!parsed.success) {
    return proxyError("invalid_arguments", "inertia_tool_call requires a tool name and an optional arguments object.");
  }
  const { name, arguments: innerArguments } = parsed.data;
  if (name === INERTIA_TOOL_SEARCH || name === INERTIA_TOOL_CALL) {
    return proxyError("invalid_arguments", `Cannot invoke '${name}' via inertia_tool_call.`);
  }
  if (innerByName.has(name) || bridge.retiredToolNames?.has(name) === true) {
    return await bridge.invoke({
      ...call,
      tool: name,
      arguments: innerArguments ?? {},
    });
  }
  const withheld = harnessCapabilityWithheldToolsOf(bridge)?.get(name);
  if (withheld) return withheld;
  return proxyError("unknown_tool", unknownProviderHostToolMessage(bridge, name));
}

export function withDeferredProxy(bridge: ProviderHostToolBridge): ProviderHostToolBridge {
  if (isDeferredProxyBridge(bridge)) return bridge;
  const eager: ProviderHostToolDefinition[] = [];
  const deferred: ProviderHostToolDefinition[] = [];
  for (const definition of bridge.definitions) {
    if (EAGER_TOOLS.has(definition.name)) eager.push(definition);
    else deferred.push(definition);
  }
  if (deferred.length === 0) return bridge;
  const innerByName = new Map(bridge.definitions.map((definition) => [definition.name, definition]));
  const definitions = Object.freeze([
    ...eager.map((definition) => Object.freeze({ ...definition, exposure: "eager" as const })),
    INERTIA_TOOL_SEARCH_DEFINITION,
    INERTIA_TOOL_CALL_DEFINITION,
  ]);
  const retiredToolNames = new Set<string>([
    ...(bridge.retiredToolNames ?? []),
    ...deferred.map(({ name }) => name),
  ]);
  const wrapped: ProviderHostToolBridge = {
    definitions,
    retiredToolNames,
    ...(bridge.instructions ? { instructions: bridge.instructions } : {}),
    invoke: async (call) => await invokeProxyTool(bridge, innerByName, call) ?? await bridge.invoke(call),
  };
  copyHarnessCapabilityMetadata(bridge, wrapped);
  return wrapped;
}
