import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ProviderHostToolDefinition } from "./contracts";
import type { ProviderHostToolRuntime } from "./host-tool-runtime";

const MCP_DEFAULT_PROTOCOL_VERSION = "2025-11-25";
const MCP_SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const MAX_MCP_BATCH_MESSAGES = 32;

type JsonRpcId = string | number;
type JsonRpcResponse = Record<string, unknown>;

type ParsedMessage =
  | { kind: "request"; id: JsonRpcId; method: string; params: Record<string, unknown> }
  | { kind: "notification"; method: string; params: Record<string, unknown> }
  | { kind: "response" }
  | { kind: "invalid"; id: JsonRpcId | null };

export interface ProviderMcpProtocolResult {
  status: number;
  body?: JsonRpcResponse | JsonRpcResponse[];
}

export interface ProviderMcpToolOptions {
  destructiveHints?: boolean;
  alwaysLoadMeta?: boolean;
  exposureMeta?: boolean;
  includes?(tool: string): boolean;
}

export function providerMcpTools(
  definitions: readonly ProviderHostToolDefinition[],
  options: ProviderMcpToolOptions = {},
): Tool[] {
  return definitions.map(({ name, description, inputSchema, readOnly, destructive, idempotent, alwaysLoad, exposure }) => {
    if (inputSchema.type !== "object") {
      throw new Error(`Inertia host tool '${name}' must accept an object.`);
    }
    const meta: Record<string, unknown> = {};
    if (options.alwaysLoadMeta === true && (alwaysLoad === true || exposure === "eager")) {
      meta["anthropic/alwaysLoad"] = true;
    }
    if (options.exposureMeta === true && exposure !== undefined) {
      meta["inertia/exposure"] = exposure;
    }
    return {
      name,
      description,
      inputSchema: { ...inputSchema, type: "object" },
      annotations: {
        readOnlyHint: readOnly,
        destructiveHint: options.destructiveHints === true && destructive === true,
        idempotentHint: idempotent ?? readOnly,
        openWorldHint: false,
      },
      ...(Object.keys(meta).length > 0 ? { _meta: meta } : {}),
    };
  });
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function response(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function error(
  id: JsonRpcId | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function parse(raw: unknown): ParsedMessage {
  const value = record(raw);
  if (!value || value.jsonrpc !== "2.0") return { kind: "invalid", id: null };
  const rawId = value.id;
  const id = typeof rawId === "string" || typeof rawId === "number"
    ? rawId
    : null;
  if (typeof value.method !== "string" || value.method.length < 1 || value.method.length > 128) {
    if ("result" in value || "error" in value) return { kind: "response" };
    return { kind: "invalid", id };
  }
  const params = record(value.params) ?? {};
  if (rawId === undefined) {
    return { kind: "notification", method: value.method, params };
  }
  if (id === null) return { kind: "invalid", id: null };
  return { kind: "request", id, method: value.method, params };
}

function idKey(id: JsonRpcId): string {
  return `${typeof id}:${String(id)}`;
}

function callId(id: JsonRpcId): string {
  return `mcp:${idKey(id)}`;
}

function initializeResult(requested: unknown): Record<string, unknown> {
  const protocolVersion = typeof requested === "string"
    && MCP_SUPPORTED_PROTOCOL_VERSIONS.has(requested)
    ? requested
    : MCP_DEFAULT_PROTOCOL_VERSION;
  return {
    protocolVersion,
    capabilities: { tools: { listChanged: false } },
    serverInfo: {
      name: "inertia-chat-manager",
      title: "Inertia host tools",
      version: "1.0.0",
    },
  };
}

async function handleRequest(
  message: Extract<ParsedMessage, { kind: "request" }>,
  runtime: ProviderHostToolRuntime,
  signal: AbortSignal,
  options: ProviderMcpToolOptions,
): Promise<JsonRpcResponse> {
  switch (message.method) {
    case "initialize":
      return response(message.id, initializeResult(message.params.protocolVersion));
    case "ping":
      return response(message.id, {});
    case "tools/list":
      return response(message.id, {
        tools: providerMcpTools(
          runtime.definitions().filter(({ name }) => options.includes?.(name) ?? true),
          message.params.includeExposureMeta === true
            ? { ...options, exposureMeta: true }
            : options,
        ),
      });
    case "tools/call": {
      const tool = message.params.name;
      const args = message.params.arguments;
      if (typeof tool !== "string" || tool.length < 1 || tool.length > 128) {
        return error(message.id, -32602, "Missing or invalid tool name.");
      }
      if (options.includes && !options.includes(tool)) {
        return error(message.id, -32602, `Tool "${tool}" is not served here.`);
      }
      if (args !== undefined && record(args) === null) {
        return error(message.id, -32602, "Tool arguments must be an object.");
      }
      const result = await runtime.invoke({
        callId: callId(message.id),
        tool,
        arguments: args ?? {},
        signal,
      });
      return response(message.id, {
        content: [
          { type: "text", text: result.text },
          ...(result.images ?? []).map((image) => ({
            type: "image",
            mimeType: image.mimeType,
            data: image.data,
          })),
        ],
        ...(result.success ? {} : { isError: true }),
      });
    }
    default:
      return error(message.id, -32601, `Method "${message.method}" is not supported.`);
  }
}

export async function handleProviderMcpBody(
  body: unknown,
  runtime: ProviderHostToolRuntime,
  signal: AbortSignal,
  options: ProviderMcpToolOptions = {},
): Promise<ProviderMcpProtocolResult> {
  const rawMessages = Array.isArray(body) ? body : [body];
  if (rawMessages.length === 0 || rawMessages.length > MAX_MCP_BATCH_MESSAGES) {
    return {
      status: 400,
      body: error(null, -32600, rawMessages.length === 0
        ? "Empty JSON-RPC batch."
        : `JSON-RPC batches may contain at most ${MAX_MCP_BATCH_MESSAGES} messages.`),
    };
  }
  const messages = rawMessages.map(parse);
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.kind !== "request") continue;
    const key = idKey(message.id);
    if (ids.has(key)) {
      return {
        status: 400,
        body: error(message.id, -32600, "Duplicate JSON-RPC request id in one batch."),
      };
    }
    ids.add(key);
  }

  const batchedToolCalls = Array.isArray(body)
    && rawMessages.length > 1
    && messages.some((message) => (
      message.kind === "request" && message.method === "tools/call"
    ));

  const slots = messages.map((message) => {
    if (message.kind === "request") {
      if (batchedToolCalls && message.method === "tools/call") {
        return Promise.resolve(error(
          message.id,
          -32600,
          "Send batched tools/call requests as separate MCP messages.",
        ));
      }
      return handleRequest(message, runtime, signal, options);
    }
    if (message.kind === "invalid") {
      return Promise.resolve(error(message.id, -32600, "Invalid JSON-RPC request."));
    }
    return null;
  });
  for (const message of messages) {
    if (
      message.kind === "notification"
      && message.method === "notifications/cancelled"
      && (typeof message.params.requestId === "string" || typeof message.params.requestId === "number")
    ) {
      runtime.cancelCall(callId(message.params.requestId));
    }
  }
  const settled = await Promise.all(slots.map(async (slot) => slot ? await slot : null));
  const responses = settled.filter((value): value is JsonRpcResponse => value !== null);
  if (responses.length === 0) return { status: 204 };
  return {
    status: 200,
    body: Array.isArray(body) ? responses : responses[0],
  };
}
