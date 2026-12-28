import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  builtInKimiClaudeBackendProfile,
  createCustomClaudeBackendProfile,
  nativeAnthropicBackendProfile,
} from "../../src/shared/claude-backend-profiles";
import { providerNativeBackendProfile } from "../../src/shared/model-routing";
import {
  INERTIA_TOOL_CALL,
  INERTIA_TOOL_SEARCH,
  type ProviderHostToolBridge,
  type ProviderHostToolCall,
  type ProviderHostToolDefinition,
} from "../../src/server/provider/contracts";
import {
  annotateExposure,
  CODEX_DEFER_LOADING_MIN_VERSION,
  codexSupportsDeferLoading,
  EAGER_TOOLS,
  MAX_PROXY_SEARCH_BYTES,
  PROXY_EXPOSURE_INSTRUCTION,
  SUBAGENT_WITHHELD_TOOL_NAMES,
  SUBAGENT_WITHHELD_TOOLS,
  SUBAGENT_WITHHOLDING,
  toolExposure,
  withDeferredProxy,
  withRunImageCapability,
} from "../../src/server/provider/host-tool-exposure";
import { harnessCapabilityPacksOf } from "../../src/server/runtime/harness-capabilities";
import { ProviderHostToolRuntime } from "../../src/server/provider/host-tool-runtime";
import {
  AGENT_THREAD_TOOL_DEFINITIONS,
  createSchema,
  stopSchema,
} from "../../src/server/runtime/agent-thread-tool-definitions";
import {
  createInertiaHarnessCapabilities,
  INERTIA_ORCHESTRATION_PACK_ID,
  inertiaCapabilityOfferForProject,
  orchestrationInstruction,
} from "../../src/server/runtime/inertia-harness-capabilities";
import { applyTurnHostToolExposure } from "../../src/server/runtime/turns/turn-provider-host-tools";
import { createSurfaceRuntime } from "../helpers/agent-tool-surface";

function makeDefinition(
  name: string,
  description: string,
  extraProperties: Record<string, unknown> = {},
): ProviderHostToolDefinition {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        value: { type: "string" },
        ...extraProperties,
      },
    },
    inputValidator: z.object({}).passthrough(),
    readOnly: name.includes("list") || name.includes("status"),
  };
}

function makeCall(
  tool: string,
  args: unknown,
  requestApproval: ProviderHostToolCall["requestApproval"] = async () => "approve",
): ProviderHostToolCall {
  return {
    providerThreadId: "thread-1",
    providerTurnId: "turn-1",
    toolCallId: `call-${tool}`,
    tool,
    arguments: args,
    signal: new AbortController().signal,
    requestApproval,
  };
}

describe("host-tool exposure tiers and deferred proxy", () => {
  it("classifies the exact five eager tools and defers every other tool", () => {
    expect([...EAGER_TOOLS]).toEqual([
      "inertia_list_models",
      "inertia_delegate_task",
      "inertia_get_task_status",
      "inertia_request_secret",
      "inertia_send_to_user",
    ]);
    for (const name of EAGER_TOOLS) expect(toolExposure(name)).toBe("eager");
    expect(toolExposure("inertia_create_conversation")).toBe("deferred");
    expect(toolExposure("inertia_wait_for_task")).toBe("deferred");
    expect(toolExposure("inertia_cancel_task")).toBe("deferred");
    expect(toolExposure("inertia_browser_snapshot")).toBe("deferred");
  });

  it("gates Codex deferLoading on the verified minimum version 0.172.0", () => {
    expect(CODEX_DEFER_LOADING_MIN_VERSION).toBe("0.172.0");
    expect(codexSupportsDeferLoading("0.172.0")).toBe(true);
    expect(codexSupportsDeferLoading("codex-cli 0.172.0")).toBe(true);
    expect(codexSupportsDeferLoading("v0.172.1")).toBe(true);
    expect(codexSupportsDeferLoading("0.173.0-rc.1")).toBe(true);
    expect(codexSupportsDeferLoading("1.0.0")).toBe(true);
    expect(codexSupportsDeferLoading("0.172.0-alpha.1")).toBe(false);
    expect(codexSupportsDeferLoading("0.171.9")).toBe(false);
    expect(codexSupportsDeferLoading("0.161.0")).toBe(false);
    expect(codexSupportsDeferLoading("test")).toBe(false);
    expect(codexSupportsDeferLoading(null)).toBe(false);
    expect(codexSupportsDeferLoading(undefined)).toBe(false);
  });

  it("advertises eager tools plus proxy pair, ranks search results, and stays under 8 KB", async () => {
    const bigSchema = {
      type: "string",
      description: "x".repeat(3_500),
    };
    const inner: ProviderHostToolBridge = {
      definitions: [
        makeDefinition("inertia_list_models", "List available models."),
        makeDefinition("inertia_delegate_task", "Delegate work to a subagent."),
        makeDefinition("inertia_create_conversation", "Starts a top-level chat in the sidebar."),
        makeDefinition("inertia_browser_snapshot", "Snapshot the browser DOM.", { a: bigSchema }),
        makeDefinition("inertia_browser_click", "Click a browser element.", { b: bigSchema }),
        makeDefinition("inertia_browser_navigate", "Navigate the browser to a URL.", { c: bigSchema }),
        makeDefinition("inertia_schedule_task", "Schedule recurring or one-shot work."),
        makeDefinition("inertia_extra_helper", "Mentions inertia_browser_click in description."),
      ],
      invoke: vi.fn(async (call) => ({ success: true, text: JSON.stringify({ invoked: call.tool, args: call.arguments }) })),
    };
    const proxied = withDeferredProxy(inner);
    expect(proxied.definitions.map(({ name }) => name)).toEqual([
      "inertia_list_models",
      "inertia_delegate_task",
      INERTIA_TOOL_SEARCH,
      INERTIA_TOOL_CALL,
    ]);

    const exact = await proxied.invoke(makeCall(INERTIA_TOOL_SEARCH, { query: "inertia_browser_click" }));
    expect(exact.success).toBe(true);
    const exactTools = (JSON.parse(exact.text) as { tools: Array<{ name: string }> }).tools;
    expect(exactTools[0]?.name).toBe("inertia_browser_click");
    expect(exactTools[1]?.name).toBe("inertia_extra_helper");

    const budgeted = await proxied.invoke(makeCall(INERTIA_TOOL_SEARCH, { query: "browser", limit: 10 }));
    expect(budgeted.success).toBe(true);
    expect(Buffer.byteLength(budgeted.text, "utf8")).toBeLessThanOrEqual(MAX_PROXY_SEARCH_BYTES);
    const budgetedTools = (JSON.parse(budgeted.text) as { tools: Array<{ name: string; inputSchema?: unknown }> }).tools;
    expect(budgetedTools.length).toBeGreaterThanOrEqual(2);
    expect(budgetedTools.some((tool) => tool.inputSchema !== undefined)).toBe(true);

    const limited = await proxied.invoke(makeCall(INERTIA_TOOL_SEARCH, { query: "browser", limit: 1 }));
    expect((JSON.parse(limited.text) as { tools: unknown[] }).tools).toHaveLength(1);

    const reminder = await proxied.invoke(makeCall(INERTIA_TOOL_SEARCH, { query: "reminder" }));
    expect((JSON.parse(reminder.text) as { tools: Array<{ name: string }> }).tools.map(({ name }) => name))
      .toContain("inertia_schedule_task");
  });

  it("truncates a single oversized tool description to remain within the 8 KB search budget", async () => {
    const inner: ProviderHostToolBridge = {
      definitions: [
        makeDefinition("inertia_huge_tool", "d".repeat(9_000), { payload: { type: "string", description: "p".repeat(5_000) } }),
      ],
      invoke: vi.fn(async () => ({ success: true, text: "{}" })),
    };
    const proxied = withDeferredProxy(inner);
    const result = await proxied.invoke(makeCall(INERTIA_TOOL_SEARCH, { query: "huge" }));
    expect(result.success).toBe(true);
    expect(Buffer.byteLength(result.text, "utf8")).toBeLessThanOrEqual(MAX_PROXY_SEARCH_BYTES);
    const parsed = JSON.parse(result.text) as { tools: Array<{ name: string; description: string; inputSchema?: unknown }> };
    expect(parsed.tools).toHaveLength(1);
    expect(parsed.tools[0]?.description).toContain("Truncated");
    expect(parsed.tools[0]?.inputSchema).toBeUndefined();
  });

  it("passes approvals through inertia_tool_call, rejects unknown tools, and keeps real names callable", async () => {
    const approvals: string[] = [];
    const inner: ProviderHostToolBridge = {
      definitions: [
        makeDefinition("inertia_list_models", "List models."),
        makeDefinition("inertia_create_conversation", "Create top-level chat."),
      ],
      invoke: async (call) => {
        if (call.tool === "inertia_create_conversation") {
          const decision = await call.requestApproval({
            title: "Create chat",
            detail: "Supervised approval",
            reason: "Needs approval",
            permissionRoots: [],
          });
          return decision === "approve"
            ? { success: true, text: JSON.stringify({ tool: call.tool, args: call.arguments }) }
            : { success: false, text: decision };
        }
        return { success: true, text: JSON.stringify({ tool: call.tool }) };
      },
    };
    const proxied = withDeferredProxy(inner);
    const runtime = new ProviderHostToolRuntime({
      bridge: proxied,
      conversationId: "conv-1",
      turnId: "turn-1",
      cwd: "/project",
      onApproval: (request) => {
        approvals.push(request.title);
        queueMicrotask(() => runtime.respondToApproval(request.requestId, "approve"));
      },
      onApprovalResolved: () => undefined,
    });

    const viaProxy = await runtime.invoke({
      callId: "c-1",
      tool: INERTIA_TOOL_CALL,
      arguments: { name: "inertia_create_conversation", arguments: { title: "New" } },
    });
    expect(viaProxy).toEqual({
      success: true,
      text: JSON.stringify({ tool: "inertia_create_conversation", args: { title: "New" } }),
    });
    expect(approvals).toEqual(["Create chat"]);

    const direct = await runtime.invoke({
      callId: "c-2",
      tool: "inertia_create_conversation",
      arguments: { title: "Direct" },
    });
    expect(direct).toEqual({
      success: true,
      text: JSON.stringify({ tool: "inertia_create_conversation", args: { title: "Direct" } }),
    });
    expect(approvals).toEqual(["Create chat", "Create chat"]);

    const unknown = await runtime.invoke({
      callId: "c-3",
      tool: INERTIA_TOOL_CALL,
      arguments: { name: "inertia_does_not_exist", arguments: {} },
    });
    expect(unknown.success).toBe(false);
    expect(JSON.parse(unknown.text)).toMatchObject({ error: { code: "unknown_tool" } });

    const recursive = await runtime.invoke({
      callId: "c-4",
      tool: INERTIA_TOOL_CALL,
      arguments: { name: INERTIA_TOOL_CALL, arguments: {} },
    });
    expect(recursive.success).toBe(false);
    expect(JSON.parse(recursive.text)).toMatchObject({ error: { code: "invalid_arguments" } });

    runtime.settle();
  });

  it("selects native annotation vs deferred proxy per provider harness and profile", () => {
    const inner: ProviderHostToolBridge = {
      definitions: [
        makeDefinition("inertia_list_models", "List models."),
        makeDefinition("inertia_create_conversation", "Create chat."),
      ],
      invoke: async () => ({ success: true, text: "{}" }),
    };

    const claudeNative = applyTurnHostToolExposure(inner, {
      providerId: "claude",
      harnessId: "claude-agent-sdk",
      backendProfile: nativeAnthropicBackendProfile(),
    });
    expect(claudeNative.definitions.map(({ name, exposure }) => [name, exposure])).toEqual([
      ["inertia_list_models", "eager"],
      ["inertia_create_conversation", "deferred"],
    ]);

    const claudeKimi = applyTurnHostToolExposure(inner, {
      providerId: "claude",
      harnessId: "claude-agent-sdk",
      backendProfile: builtInKimiClaudeBackendProfile("secret:kimi"),
    });
    expect(claudeKimi.definitions.map(({ name }) => name)).toEqual([
      "inertia_list_models",
      INERTIA_TOOL_SEARCH,
      INERTIA_TOOL_CALL,
    ]);

    const claudeCustomSearch = applyTurnHostToolExposure(inner, {
      providerId: "claude",
      harnessId: "claude-agent-sdk",
      backendProfile: createCustomClaudeBackendProfile({
        id: "custom:tool-search",
        displayName: "Custom",
        baseUrl: "https://example.com/v1",
        authenticationMode: "api-key",
        secretReference: "secret:custom",
        primaryModelId: "claude-sonnet",
        runtimeOptions: { enableToolSearch: true },
      }),
    });
    expect(claudeCustomSearch.definitions.map(({ name }) => name)).toEqual([
      "inertia_list_models",
      INERTIA_TOOL_SEARCH,
      INERTIA_TOOL_CALL,
    ]);

    const codexNew = applyTurnHostToolExposure(inner, {
      providerId: "codex",
      harnessId: "codex-app-server",
      backendProfile: providerNativeBackendProfile("codex"),
      installedVersion: "0.172.0",
    });
    expect(codexNew.definitions.map(({ name, exposure }) => [name, exposure])).toEqual([
      ["inertia_list_models", "eager"],
      ["inertia_create_conversation", "deferred"],
    ]);

    const codexOld = applyTurnHostToolExposure(inner, {
      providerId: "codex",
      harnessId: "codex-app-server",
      backendProfile: providerNativeBackendProfile("codex"),
      installedVersion: "0.161.0",
    });
    expect(codexOld.definitions.map(({ name }) => name)).toEqual([
      "inertia_list_models",
      INERTIA_TOOL_SEARCH,
      INERTIA_TOOL_CALL,
    ]);

    const piBridge = applyTurnHostToolExposure(inner, {
      providerId: "pi",
      harnessId: "pi-rpc",
      backendProfile: providerNativeBackendProfile("pi"),
    });
    expect(piBridge.definitions.map(({ name, exposure }) => [name, exposure])).toEqual([
      ["inertia_list_models", "eager"],
      ["inertia_create_conversation", "deferred"],
    ]);

    for (const [providerId, harnessId] of [
      ["antigravity", "antigravity-acp"],
      ["cursor", "cursor-acp"],
      ["cursor", "cursor-sdk"],
      ["kimi", "kimi-acp"],
      ["grok", "grok-acp"],
      ["opencode", "opencode-sdk"],
    ] as const) {
      const wrapped = applyTurnHostToolExposure(inner, {
        providerId,
        harnessId,
        backendProfile: providerNativeBackendProfile(providerId),
      });
      expect(wrapped.definitions.map(({ name }) => name), harnessId).toEqual([
        "inertia_list_models",
        INERTIA_TOOL_SEARCH,
        INERTIA_TOOL_CALL,
      ]);
    }
  });

  it("withholds creation and schedule tools from subagent surfaces, proxy search, and direct or proxied calls", async () => {
    const runtime = await createSurfaceRuntime({ subagent: true });
    try {
      const names = runtime.bridge.definitions.map(({ name }) => name);
      for (const withheld of SUBAGENT_WITHHELD_TOOL_NAMES) {
        expect(names).not.toContain(withheld);
      }

      const proxied = withDeferredProxy(runtime.bridge);
      for (const query of ["create_conversation", "fork", "schedule"]) {
        const found = await proxied.invoke(makeCall(INERTIA_TOOL_SEARCH, { query }));
        expect(found.success).toBe(true);
        const foundNames = (JSON.parse(found.text) as { tools: Array<{ name: string }> }).tools.map(({ name }) => name);
        for (const withheld of SUBAGENT_WITHHELD_TOOL_NAMES) {
          expect(foundNames, `query=${query}`).not.toContain(withheld);
        }
      }

      const directRefusal = await runtime.bridge.invoke(
        makeCall("inertia_create_conversation", { title: "Leaked", prompt: "Should fail" }),
      );
      expect(directRefusal.success).toBe(false);
      expect(JSON.parse(directRefusal.text)).toEqual({ error: SUBAGENT_WITHHOLDING });

      const proxiedRefusal = await proxied.invoke(
        makeCall(INERTIA_TOOL_CALL, {
          name: "inertia_create_conversation",
          arguments: { title: "Leaked", prompt: "Should fail" },
        }),
      );
      expect(proxiedRefusal.success).toBe(false);
      expect(JSON.parse(proxiedRefusal.text)).toEqual({ error: SUBAGENT_WITHHOLDING });

      const scheduleRefusal = await proxied.invoke(
        makeCall(INERTIA_TOOL_CALL, { name: "inertia_schedule_task", arguments: {} }),
      );
      expect(scheduleRefusal.success).toBe(false);
      expect(JSON.parse(scheduleRefusal.text)).toEqual({ error: SUBAGENT_WITHHOLDING });

      const offerTopLevel = inertiaCapabilityOfferForProject({ browserAccess: true }, { subagent: false });
      const offerSubagent = inertiaCapabilityOfferForProject({ browserAccess: true }, { subagent: true });
      expect(offerTopLevel).not.toBe(offerSubagent);
      expect(offerSubagent.withheldTools).toBe(SUBAGENT_WITHHELD_TOOLS);
    } finally {
      await runtime.close();
    }
  });

  it("orders eager orchestration tools first, updates schemas and descriptions, and bounds every instruction variant under 4 KB", () => {
    expect(AGENT_THREAD_TOOL_DEFINITIONS.slice(0, 3).map(({ name }) => name)).toEqual([
      "inertia_list_models",
      "inertia_delegate_task",
      "inertia_get_task_status",
    ]);
    const createDef = AGENT_THREAD_TOOL_DEFINITIONS.find(({ name }) => name === "inertia_create_conversation")!;
    expect(createDef.description).toBe(
      "Starts a top-level chat in the sidebar, only when the user asks for a new chat. For subagents use inertia_delegate_task.",
    );
    expect(createSchema.parse({ title: "New", prompt: "Do it", clientRequestId: "req-1" }).clientRequestId).toBe("req-1");
    expect(stopSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000001",
      clientRequestId: "stop-1",
    }).clientRequestId).toBe("stop-1");

    const registry = createInertiaHarnessCapabilities({
      orchestrationTools: AGENT_THREAD_TOOL_DEFINITIONS,
      browserEnabled: true,
      invoke: async () => ({ success: true, text: "{}" }),
    });
    expect(registry.manifest().packs.find(({ id }) => id === INERTIA_ORCHESTRATION_PACK_ID)?.revision).toBe(10);

    expect(Buffer.byteLength(PROXY_EXPOSURE_INSTRUCTION, "utf8")).toBeLessThanOrEqual(300);
    for (const nativeSubagents of [true, false]) {
      for (const subagent of [true, false]) {
        for (const exposure of ["claude", "codex-native", "proxy"] as const) {
          const instruction = orchestrationInstruction({ nativeSubagents, subagent, exposure });
          expect(instruction.label).toBe("inertia-orchestration");
          expect(Buffer.byteLength(instruction.text, "utf8")).toBeLessThan(4_000);
          expect(instruction.text).not.toContain("again after each timeout");
          expect(instruction.text).toContain("Ordinary coding tasks need no Inertia tools.");
          if (nativeSubagents) {
            expect(instruction.text).toContain("Claude `Agent`, run_in_background false; Codex `spawn_agent`, then wait");
          } else {
            expect(instruction.text).toContain("use inertia_delegate_task for every subagent");
          }
          if (subagent) {
            expect(instruction.text).toContain("As a delegated agent, do the work yourself");
            expect(instruction.text).not.toContain("inertia_create_conversation starts a top-level chat");
          } else {
            expect(instruction.text).toContain("inertia_create_conversation starts a top-level chat");
          }
          if (exposure === "claude") expect(instruction.text).toContain("ToolSearch");
          if (exposure === "codex-native") expect(instruction.text).toContain("through tool search.");
          if (exposure === "proxy") expect(instruction.text).toContain(PROXY_EXPOSURE_INSTRUCTION);
        }
      }
    }
  });

  it("keeps the proxy pair callable on an annotated bridge without advertising it", async () => {
    const invoke = vi.fn(async (call: ProviderHostToolCall) => ({ success: true, text: JSON.stringify({ ran: call.tool, args: call.arguments }) }));
    const annotated = annotateExposure({
      definitions: [
        makeDefinition("inertia_list_models", "List models."),
        makeDefinition("inertia_create_conversation", "Create a chat."),
      ],
      invoke,
    });
    expect(annotated.definitions.map(({ name }) => name)).toEqual(["inertia_list_models", "inertia_create_conversation"]);
    const runtime = new ProviderHostToolRuntime({
      bridge: annotated,
      conversationId: "conv-1",
      turnId: "turn-1",
      cwd: "/project",
      onApproval: (request) => { queueMicrotask(() => runtime.respondToApproval(request.requestId, "approve")); },
      onApprovalResolved: () => undefined,
    });
    const called = await runtime.invoke({ callId: "p-1", tool: INERTIA_TOOL_CALL, arguments: { name: "inertia_create_conversation", arguments: { value: "x" } } });
    expect(JSON.parse(called.text)).toEqual({ ran: "inertia_create_conversation", args: { value: "x" } });
    const searched = await runtime.invoke({ callId: "p-2", tool: INERTIA_TOOL_SEARCH, arguments: { query: "chat" } });
    expect(JSON.parse(searched.text).tools.map(({ name }: { name: string }) => name)).toEqual(["inertia_create_conversation"]);
    const unknown = await runtime.invoke({ callId: "p-3", tool: INERTIA_TOOL_CALL, arguments: { name: "inertia_missing" } });
    expect(unknown.success).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);
    runtime.settle();
  });

  it("forwards the inner bridge's retired names through inertia_tool_call like a direct call", async () => {
    const invoke = vi.fn(async (call: ProviderHostToolCall) => ({
      success: false,
      text: JSON.stringify({ error: { code: "retired", message: `${call.tool} was retired.` } }),
    }));
    const inner: ProviderHostToolBridge = {
      definitions: [makeDefinition("inertia_list_models", "List models."), makeDefinition("inertia_create_conversation", "Create a chat.")],
      retiredToolNames: new Set(["inertia_old_tool"]),
      invoke,
    };
    for (const bridge of [withDeferredProxy(inner), annotateExposure(inner)]) {
      invoke.mockClear();
      const direct = await bridge.invoke(makeCall("inertia_old_tool", {}));
      const proxied = await bridge.invoke(makeCall(INERTIA_TOOL_CALL, { name: "inertia_old_tool", arguments: { value: "x" } }));
      expect(proxied).toEqual(direct);
      expect(invoke).toHaveBeenLastCalledWith(expect.objectContaining({ tool: "inertia_old_tool", arguments: { value: "x" } }));
      const missing = await bridge.invoke(makeCall(INERTIA_TOOL_CALL, { name: "inertia_never_existed" }));
      expect(JSON.parse(missing.text)).toMatchObject({ error: { code: "unknown_tool" } });
    }
  });

  it("annotates definitions without losing pack metadata", () => {
    const registry = createInertiaHarnessCapabilities({
      orchestrationTools: AGENT_THREAD_TOOL_DEFINITIONS,
      browserEnabled: true,
      invoke: async () => ({ success: true, text: "{}" }),
    });
    const raw = registry.bridgeFor({ conversation: {} as never, turn: {} as never });
    const annotated = withRunImageCapability(annotateExposure(raw), () => true);
    expect(harnessCapabilityPacksOf(annotated)?.map(({ id }) => id)).toEqual(harnessCapabilityPacksOf(raw)?.map(({ id }) => id));
    expect(annotated.definitions.find(({ name }) => name === "inertia_delegate_task")?.exposure).toBe("eager");
    expect(annotated.definitions.find(({ name }) => name === "inertia_create_conversation")?.exposure).toBe("deferred");
  });
});
