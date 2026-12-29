import type { OpencodeClient, PermissionRuleset } from "@opencode-ai/sdk/v2";

import { readOnlyCommandPathProblem } from "../runtime/watcher/read-only-command-paths";
import { classifyReadOnlyCommand, type ReadOnlyCommandContext } from "../runtime/watcher/read-only-commands";
import type { ProviderHostToolBridge, ProviderRunInput } from "./contracts";
import type { AgentApprovalDecision, AgentApprovalRequest } from "./interactions";
import { SECRET_REQUEST_TOOL_NAME } from "../../node/agent-secrets";
import {
  INERTIA_HOST_MCP_NAME,
  INERTIA_SECRET_MCP_NAME,
  INERTIA_WAIT_MCP_NAME,
  OPENCODE_SECRET_MCP_TIMEOUT_MS,
  OPENCODE_WAIT_HOST_TOOLS,
  OPENCODE_WAIT_MCP_TIMEOUT_MS,
  openCodeHostMcpConfig,
} from "./host-tool-mcp-config";
import {
  createProviderHostToolMcpSession,
  type ProviderHostToolMcpConnection,
  type ProviderHostToolMcpSession,
} from "./host-tool-mcp-http";
import { ProviderHostToolRuntime } from "./host-tool-runtime";
import { redactHostToolPayload } from "./host-tool-redaction";
import { withOpenCodeRequestDeadline } from "./opencode-owned-server";

const MCP_DISCONNECT_TIMEOUT_MS = 2_000;

export class OpenCodeHostToolDisconnectError extends Error {
  constructor() {
    super("OpenCode Inertia chat tools could not be disconnected.");
    this.name = "OpenCodeHostToolDisconnectError";
  }
}

type Initializer = <T>(
  label: string,
  operation: (signal: AbortSignal) => Promise<T>,
) => Promise<T>;

export interface OpenCodeHostTools {
  install(client: OpencodeClient, initialize: Initializer): Promise<void>;
  hasPendingCalls(): boolean;
  settle(): void;
  revoke(): Promise<void>;
  cleanup(client: OpencodeClient | undefined): Promise<void>;
  redact(value: string): string;
  redactPayload<T>(value: T): T;
  respondToApproval(requestId: string, decision: AgentApprovalDecision): boolean;
}

export function openCodeHostMcpPermissionAllowed(
  permission: string,
  bridge: ProviderHostToolBridge | undefined,
): boolean {
  if (!bridge || bridge.definitions.length === 0) return false;
  const secretPrefix = `${INERTIA_SECRET_MCP_NAME}_`;
  if (permission.startsWith(secretPrefix)) {
    const tool = permission.slice(secretPrefix.length);
    return tool === SECRET_REQUEST_TOOL_NAME
      && bridge.definitions.some(({ name }) => name === SECRET_REQUEST_TOOL_NAME);
  }
  const waitPrefix = `${INERTIA_WAIT_MCP_NAME}_`;
  if (permission.startsWith(waitPrefix)) {
    const tool = permission.slice(waitPrefix.length);
    return OPENCODE_WAIT_HOST_TOOLS.has(tool)
      && bridge.definitions.some(({ name }) => name === tool);
  }
  const hostPrefix = `${INERTIA_HOST_MCP_NAME}_`;
  if (permission.startsWith(hostPrefix)) {
    const tool = permission.slice(hostPrefix.length);
    return tool.length > 0 && bridge.definitions.some(({ name }) => name === tool);
  }
  return false;
}

const OPENCODE_WATCHER_READ_TOOLS = ["read", "glob", "grep", "list"] as const;
const OPENCODE_WATCHER_DENIED_READS = [".env", "*.env", "*.env.*"] as const;

export function openCodePermissions(
  access: "full" | "supervised" | "auto-edit",
  interactionMode: "build" | "plan",
  readOnlyProfile?: "watcher",
  toolPolicy?: ProviderRunInput["toolPolicy"],
): PermissionRuleset {
  if (toolPolicy === "none") return [{ permission: "*", pattern: "*", action: "deny" }];
  if (readOnlyProfile === "watcher") {
    return [
      { permission: "*", pattern: "*", action: "deny" },
      { permission: "bash", pattern: "*", action: "ask" },
      ...OPENCODE_WATCHER_READ_TOOLS.map((permission) => ({ permission, pattern: "*", action: "allow" } as const)),
      ...OPENCODE_WATCHER_DENIED_READS.map((pattern) => ({ permission: "read", pattern, action: "deny" } as const)),
      { permission: `${INERTIA_HOST_MCP_NAME}_*`, pattern: "*", action: "allow" },
      { permission: `${INERTIA_WAIT_MCP_NAME}_*`, pattern: "*", action: "allow" },
    ];
  }
  const planEdits = interactionMode === "plan"
    ? [{ permission: "edit", pattern: "*", action: "deny" } as const]
    : [];
  if (access === "full") return [{ permission: "*", pattern: "*", action: "allow" }, ...planEdits];
  return [
    { permission: "*", pattern: "*", action: "ask" },
    ...(access === "auto-edit" ? [{ permission: "edit", pattern: "*", action: "allow" } as const] : []),
    { permission: "question", pattern: "*", action: "allow" },
    { permission: "todowrite", pattern: "*", action: "allow" },
    {
      // OpenCode 1.18.18's McpCatalog.toolName emits
      // `${sanitize(server)}_${sanitize(tool)}` and evaluates the last
      // matching rule. Keep this after the catch-all so the host manager,
      // rather than a second native prompt, owns the one exact approval.
      permission: `${INERTIA_HOST_MCP_NAME}_*`,
      pattern: "*",
      action: "allow",
    },
    { permission: `${INERTIA_WAIT_MCP_NAME}_*`, pattern: "*", action: "allow" },
    { permission: `${INERTIA_SECRET_MCP_NAME}_*`, pattern: "*", action: "allow" },
    ...planEdits,
  ];
}

export function openCodeWatcherCommandAllowed(
  permission: string,
  properties: Record<string, unknown>,
  input: Pick<ProviderRunInput, "cwd" | "readOnlyProfile" | "toolPolicy">,
): boolean {
  const command = openCodePermissionCommand(properties);
  return input.toolPolicy !== "none" && input.readOnlyProfile === "watcher"
    && permission === "bash"
    && command !== undefined
    && classifyReadOnlyCommand(command, openCodeWatcherCommandContext(input)).allowed;
}

export async function openCodeWatcherCommandContained(
  properties: Record<string, unknown>,
  input: Pick<ProviderRunInput, "cwd">,
): Promise<boolean> {
  const command = openCodePermissionCommand(properties);
  return command !== undefined && await readOnlyCommandPathProblem(command, openCodeWatcherCommandContext(input)) === null;
}

function openCodePermissionCommand(properties: Record<string, unknown>): string | undefined {
  const metadata = properties.metadata;
  const command = typeof metadata === "object" && metadata !== null
    ? (metadata as Record<string, unknown>).command
    : undefined;
  return typeof command === "string" ? command : undefined;
}

function openCodeWatcherCommandContext(input: Pick<ProviderRunInput, "cwd">): ReadOnlyCommandContext {
  return { cwd: input.cwd, windows: process.platform === "win32", powershell: true };
}

interface OpenCodeHostMcpServer {
  name: string;
  timeout?: number;
  session: ProviderHostToolMcpSession;
}

export function createOpenCodeHostTools(input: {
  bridge: ProviderHostToolBridge | undefined;
  conversationId: string;
  turnId: string | undefined;
  cwd: string;
  onApproval(request: AgentApprovalRequest): void;
  onApprovalResolved(
    requestId: string,
    decision: AgentApprovalDecision | "cancelled",
  ): void;
  onCallStarted?(): void;
  onCallsSettled?(): void;
}): OpenCodeHostTools | undefined {
  if (!input.bridge || !input.turnId) return undefined;
  const sourceBridge = input.bridge;
  let pendingCalls = 0;
  const trackedBridge: ProviderHostToolBridge = {
    ...sourceBridge,
    invoke: async (call) => {
      pendingCalls += 1;
      if (pendingCalls === 1) input.onCallStarted?.();
      try {
        return await sourceBridge.invoke(call);
      } finally {
        pendingCalls -= 1;
        if (pendingCalls === 0) input.onCallsSettled?.();
      }
    },
  };
  const runtime = new ProviderHostToolRuntime({
    bridge: trackedBridge,
    conversationId: input.conversationId,
    turnId: input.turnId,
    cwd: input.cwd,
    onApproval: input.onApproval,
    onApprovalResolved: input.onApprovalResolved,
  });
  const servesSecrets = sourceBridge.definitions.some(({ name }) => name === SECRET_REQUEST_TOOL_NAME);
  const servesWaits = sourceBridge.definitions.some(({ name }) => OPENCODE_WAIT_HOST_TOOLS.has(name));
  const servers: OpenCodeHostMcpServer[] = [
    {
      name: INERTIA_HOST_MCP_NAME,
      session: createProviderHostToolMcpSession(runtime, {}, {
        destructiveHints: true,
        includes: (tool) => tool !== SECRET_REQUEST_TOOL_NAME && !OPENCODE_WAIT_HOST_TOOLS.has(tool),
      }),
    },
    ...(servesWaits
      ? [{
        name: INERTIA_WAIT_MCP_NAME,
        timeout: OPENCODE_WAIT_MCP_TIMEOUT_MS,
        session: createProviderHostToolMcpSession(runtime, {}, {
          destructiveHints: true,
          includes: (tool: string) => OPENCODE_WAIT_HOST_TOOLS.has(tool),
        }),
      }]
      : []),
    ...(servesSecrets
      ? [{
        name: INERTIA_SECRET_MCP_NAME,
        timeout: OPENCODE_SECRET_MCP_TIMEOUT_MS,
        session: createProviderHostToolMcpSession(runtime, {}, {
          destructiveHints: true,
          includes: (tool: string) => tool === SECRET_REQUEST_TOOL_NAME,
        }),
      }]
      : []),
  ];
  const connections: ProviderHostToolMcpConnection[] = [];
  const installed = new Set<string>();
  let cleanupPromise: Promise<void> | undefined;
  const closeSessions = async (): Promise<void> => {
    const closed = await Promise.allSettled(servers.map(({ session }) => session.close()));
    if (closed.some(({ status }) => status === "rejected")) {
      throw new Error("OpenCode Inertia chat tools could not be cleaned up.");
    }
  };

  return {
    install: async (client, initialize) => {
      for (const server of servers) {
        const connection = await server.session.start();
        connections.push(connection);
        const response = await initialize(
          "Inertia chat-tool connection",
          async (signal) => await client.mcp.add({
            directory: input.cwd,
            name: server.name,
            config: openCodeHostMcpConfig(connection, server.timeout),
          }, { signal, throwOnError: true }),
        );
        // A completed add mutates the owned server even when its returned status
        // is unexpected, so cleanup must still disconnect it.
        installed.add(server.name);
        if (response.data?.[server.name]?.status !== "connected") {
          throw new Error("OpenCode did not connect the scoped Inertia chat tools.");
        }
      }
    },
    hasPendingCalls: () => pendingCalls > 0 && !runtime.isSettled(),
    settle: () => runtime.settle(),
    revoke: () => closeSessions(),
    cleanup: (client) => {
      cleanupPromise ??= (async () => {
        runtime.settle();
        let disconnected = true;
        for (const server of servers) {
          if (!client || !installed.has(server.name)) continue;
          try {
            await withOpenCodeRequestDeadline(
              MCP_DISCONNECT_TIMEOUT_MS,
              "Timed out disconnecting OpenCode Inertia chat tools.",
              async (signal) => await client.mcp.disconnect({
                directory: input.cwd,
                name: server.name,
              }, { signal, throwOnError: true }),
            );
          } catch {
            disconnected = false;
          }
          installed.delete(server.name);
        }
        await closeSessions();
        if (!disconnected) throw new OpenCodeHostToolDisconnectError();
      })();
      return cleanupPromise;
    },
    redact: (value) => connections.reduce(
      (text, connection) => text
        .replaceAll(connection.bearerToken, "[redacted]")
        .replaceAll(connection.url, "[redacted]"),
      value,
    ),
    redactPayload: (value) => connections.length > 0
      ? redactHostToolPayload(value, connections.flatMap(({ bearerToken, url }) => [bearerToken, url]))
      : value,
    respondToApproval: (requestId, decision) =>
      runtime.respondToApproval(requestId, decision),
  };
}
