import { readTurnExecutionManifest } from "./helpers/turn-execution-manifest";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  KIMI_CLAUDE_BUILTIN_PROFILE_ID,
  builtInKimiClaudeBackendProfile,
  claudeHarnessBackendCompatibility,
  createKimiClaudeModelSelection,
} from "../../src/shared/claude-backend-profiles";
import {
  continuationIdentityForSelection,
  providerNativeBackendProfile,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import { defaultProjectPreferences } from "../../src/shared/project-preference-defaults";
import type { RuntimeStore } from "../../src/server/database";
import { AgentThreadManager } from "../../src/server/runtime/agent-thread-manager";
import { DESKTOP_INSTRUCTION, DESKTOP_TOOL_DEFINITIONS, DESKTOP_TOOL_NAMES } from "../../src/server/runtime/desktop-host-tools";
import { WORKSPACE_TOOL_DEFINITIONS } from "../../src/server/runtime/workspace-host-tools";
import {
  INERTIA_TOOL_CALL,
  INERTIA_TOOL_SEARCH,
  type ProviderHostToolBridge,
  type ProviderHostToolCall,
} from "../../src/server/provider/contracts";
import { FULL_HARNESS_CAPABILITY_OFFER } from "../../src/server/runtime/harness-capabilities";
import { cursorSdkDesktopRoute, routeUsesTrustedHostBridge } from "../../src/server/runtime/turns/turn-provider-host-tools";
import {
  cleanupTurnControllerTestDirectories,
  createTurnControllerTestRuntime,
  flushTurnControllerTestPromises,
  turnControllerTestIdentity,
  turnControllerTestProviderInfo,
} from "../support/turn-controller-runtime";

afterEach(cleanupTurnControllerTestDirectories);

/**
 * A turn controller wired to a real AgentThreadManager exactly as the runtime
 * wires it: the offer is snapshotted at prompt assembly and handed back at
 * provider start.
 */
async function offerRuntime(providerId: "codex" | "claude" = "codex", codexVersion = "0.172.0") {
  let store: RuntimeStore | undefined;
  let manager: AgentThreadManager | undefined;
  const baseProvider = turnControllerTestProviderInfo();
  const runtime = await createTurnControllerTestRuntime({
    capabilityOfferForTurn: ({ conversation }) => manager!.capabilityOfferForTurn(conversation),
    hostToolsForTurn: ({ conversation, turn, offer }) =>
      manager!.bridgeFor({ conversation, turn }, offer),
    providerInfo: () => [providerId === "claude"
      ? {
          ...baseProvider,
          id: "claude" as const,
          label: "Claude",
          command: "fake-claude",
          capabilityContract: {
            ...baseProvider.capabilityContract!,
            harnessId: "claude-agent-sdk",
          },
        }
      : {
          ...baseProvider,
          version: codexVersion,
          capabilityContract: {
            ...baseProvider.capabilityContract!,
            installedVersion: codexVersion,
          },
        }],
  }, providerId === "claude"
    ? { modelSelection: providerNativeModelSelection({ providerId: "claude", modelId: "gpt-test" }) }
    : {});
  store = runtime.store;
  manager = new AgentThreadManager({
    store,
    agentBrowser: { perform: vi.fn() },
    providerInfo: () => [providerId === "codex"
      ? {
          ...baseProvider,
          version: codexVersion,
          capabilityContract: {
            ...baseProvider.capabilityContract!,
            installedVersion: codexVersion,
          },
        }
      : baseProvider],
    broadcastSnapshot: vi.fn(),
    broadcastConversationShell: vi.fn(),
    broadcast: vi.fn(),
  } as never);
  return { runtime, manager };
}

function setBrowserAccess(store: RuntimeStore, conversationId: string, browserAccess: boolean | null): void {
  const { projectId } = store.conversation(conversationId);
  store.updateProject(projectId, {
    preferences: { ...defaultProjectPreferences(), browserAccess },
  });
}

function offeredFrontend(runtime: Awaited<ReturnType<typeof offerRuntime>>["runtime"]) {
  // Claude and Codex take the offer's instruction block at system level;
  // either way it is delivered once with this first turn of the session.
  const hidden = [runtime.provider.input?.sessionInstruction, runtime.provider.input?.prompt].join(" ");
  expect(hidden).toContain("[inertia-orchestration]");
  // Browser access never withholds the read-only workspace pack.
  expect(hidden).toContain("[inertia-workspace]");
  expect(hidden).toContain("[inertia-chat]");
  const tools = runtime.provider.callbacks?.hostTools?.definitions.map(({ name }) => name) ?? [];
  expect(tools).toContain("inertia_render_html");
  expect(tools).toEqual(expect.arrayContaining(WORKSPACE_TOOL_DEFINITIONS.map(({ name }) => name)));
  return {
    instructions: hidden.includes("[inertia-frontend-workbench]"),
    tools: tools.some((name) => name.startsWith("inertia_browser_")),
  };
}

describe("turn provider host-tool route authority", () => {
  it("restricts SDK desktop access to the unchanged built-in Cursor profile", () => {
    const backendProfile = providerNativeBackendProfile("cursor");
    const route = { providerId: "cursor" as const, harnessId: "cursor-sdk", backendProfile };
    expect(cursorSdkDesktopRoute(route)).toBe(true);
    expect(routeUsesTrustedHostBridge(route)).toBe(false);
    expect(cursorSdkDesktopRoute({ ...route, backendProfile: { ...backendProfile, source: "custom" } })).toBe(false);
    expect(cursorSdkDesktopRoute({ ...route, backendProfile: { ...backendProfile, enabled: false } })).toBe(false);
    expect(cursorSdkDesktopRoute({ ...route, backendProfile: { ...backendProfile, id: "custom:cursor" } })).toBe(false);
  });

  it.each([
    { enabled: true, trusted: true },
    { enabled: false, trusted: true },
    { enabled: true, trusted: false },
  ])("exposes only opted-in text desktop tools to an attested Cursor SDK ($enabled, $trusted)", async ({ enabled, trusted }) => {
    const invoke = vi.fn<ProviderHostToolBridge["invoke"]>(async () => ({ success: true, text: "{}" }));
    const unrelated = WORKSPACE_TOOL_DEFINITIONS[0]!;
    const instructions = [{ label: "unrelated", text: "UNRELATED_TOOLS" }, ...(enabled ? [DESKTOP_INSTRUCTION] : [])];
    const bridge: ProviderHostToolBridge = {
      definitions: [...DESKTOP_TOOL_DEFINITIONS, unrelated], instructions, invoke,
    };
    const base = turnControllerTestProviderInfo();
    const runtime = await createTurnControllerTestRuntime({
      providerInfo: () => [{
        ...base,
        id: "cursor",
        label: "Cursor",
        command: "fake-cursor",
        models: [{ ...base.models[0]!, id: "sdk-fixture" }],
        capabilityContract: { ...base.capabilityContract!, harnessId: "cursor-acp" },
      }],
      capabilityOfferForTurn: () => ({ instructions, offer: FULL_HARNESS_CAPABILITY_OFFER }),
      hostToolsForTurn: () => bridge,
    }, {
      modelSelection: { ...providerNativeModelSelection({ providerId: "cursor", modelId: "sdk-fixture" }), harnessId: "cursor-sdk" },
    });
    vi.spyOn(runtime.provider, "providerCapabilityAvailable").mockReturnValue(trusted);
    const first = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Remember the active window." });
    runtime.controller.start(first.turn.id);
    runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "session", sessionId: "saved-session" });
    runtime.provider.resolve({ status: "completed", sessionId: "saved-session", text: "Ready." });
    await flushTurnControllerTestPromises();
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Use my desktop." });
    expect(runtime.controller.start(queued.turn.id)).toBe(true);
    const tools = runtime.provider.callbacks?.hostTools;
    expect(runtime.provider.input?.prompt).not.toContain("UNRELATED_TOOLS");
    expect(runtime.provider.input?.sessionId).toBe("saved-session");
    const fallback = runtime.provider.freshSession();
    expect(fallback?.prompt).toContain("Use my desktop.");
    expect(fallback?.prompt.includes(DESKTOP_INSTRUCTION.text)).toBe(enabled && trusted);
    if (enabled && trusted) {
      expect(runtime.provider.input?.prompt).toContain(`[${DESKTOP_INSTRUCTION.label}]\n${DESKTOP_INSTRUCTION.text}`);
      expect(tools?.definitions.map(({ name }) => name)).toEqual([...DESKTOP_TOOL_NAMES]);
      expect(tools?.instructions).toEqual([DESKTOP_INSTRUCTION]);
      const call: ProviderHostToolCall = {
        providerThreadId: "thread", providerTurnId: "turn", toolCallId: "call",
        tool: "inertia_desktop_observe", arguments: {}, signal: new AbortController().signal,
        requestApproval: vi.fn(), imageInputAvailable: true,
      };
      expect((await tools!.invoke({ ...call, tool: unrelated.name })).success).toBe(false);
      expect((await tools!.invoke(call)).success).toBe(true);
      expect(invoke).toHaveBeenCalledOnce();
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ imageInputAvailable: false }));
    } else {
      expect(tools).toBeUndefined();
      expect(runtime.provider.input?.prompt).not.toContain(DESKTOP_INSTRUCTION.text);
    }
    runtime.provider.resolve();
    await flushTurnControllerTestPromises();
    runtime.store.close();
  });

  it("preserves host tools and instructions for built-in Kimi through Claude", async () => {
    const hostTools: ProviderHostToolBridge = {
      definitions: [],
      invoke: vi.fn(async () => ({ success: true, text: "unused" })),
    };
    const hostToolsForTurn = vi.fn(() => hostTools);
    const capabilityOfferForTurn = vi.fn(() => ({
      instructions: [{
        label: "kimi-host-tools",
        text: "TRUSTED_KIMI_HOST_TOOLS_ARE_AVAILABLE",
      }],
      offer: FULL_HARNESS_CAPABILITY_OFFER,
    }));
    const kimiProfile = builtInKimiClaudeBackendProfile(
      "secret:kimi-host-bridge-test",
    );
    const kimiSelection = createKimiClaudeModelSelection({
      profile: kimiProfile,
      modelId: "k3",
    });
    const compatibility = claudeHarnessBackendCompatibility(
      kimiProfile,
      "claude-agent-sdk",
      { modelId: kimiSelection.modelId },
    );
    const baseProvider = turnControllerTestProviderInfo();
    const runtime = await createTurnControllerTestRuntime({
      providerInfo: () => [{
        ...baseProvider,
        id: "claude",
        label: "Claude",
        command: "fake-claude",
        models: [{
          ...baseProvider.models[0]!,
          id: "k3",
          label: "K3",
          isDefault: true,
        }],
        capabilityContract: {
          ...baseProvider.capabilityContract!,
          harnessId: "claude-agent-sdk",
        },
      }],
      capabilityOfferForTurn,
      hostToolsForTurn,
    }, {
      modelSelection: kimiSelection,
      resolveModelRoute: () => ({
        providerId: "claude",
        harnessId: "claude-agent-sdk",
        backendProfile: kimiProfile,
        compatibility,
        continuationIdentity: continuationIdentityForSelection(
          kimiSelection,
          kimiProfile.endpointIdentity,
          !compatibility.allowsModelSwitchWithinSession,
        ),
      }),
    });
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Use the trusted built-in route.",
    });

    expect(readTurnExecutionManifest(runtime.store, queued.turn.id))
      .toMatchObject({ internalInstructionCount: 1 });
    expect(runtime.controller.start(queued.turn.id)).toBe(true);
    expect(runtime.provider.input?.prompt)
      .not.toContain("TRUSTED_KIMI_HOST_TOOLS_ARE_AVAILABLE");
    expect(runtime.provider.input?.sessionInstruction).toBe([
      "[kimi-host-tools]\nTRUSTED_KIMI_HOST_TOOLS_ARE_AVAILABLE",
      `[inertia-chat]\nThis chat's id is ${runtime.conversationId}.`,
    ].join("\n\n"));
    expect(capabilityOfferForTurn).toHaveBeenCalledTimes(1);
    expect(hostToolsForTurn).toHaveBeenCalledTimes(1);
    expect(runtime.provider.callbacks?.hostTools).toBe(hostTools);

    runtime.provider.resolve();
    await flushTurnControllerTestPromises();
    runtime.store.close();
  });

  it.each([
    { browserAccess: false, frontend: false },
    { browserAccess: null, frontend: true },
  ])("offers the frontend pack's instructions and tools per project (browserAccess=$browserAccess)", async ({
    browserAccess,
    frontend,
  }) => {
    const { runtime, manager } = await offerRuntime();
    setBrowserAccess(runtime.store, runtime.conversationId, browserAccess);
    const digest = manager.capabilityManifest().definitionDigest;
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Check the page.",
    });

    expect(runtime.controller.start(queued.turn.id)).toBe(true);
    expect(offeredFrontend(runtime)).toEqual({ instructions: frontend, tools: frontend });
    expect(runtime.provider.callbacks?.hostTools?.instructions?.map(({ label }) => label)).toEqual(frontend
      ? ["inertia-frontend-workbench", "inertia-orchestration", "inertia-workspace"]
      : ["inertia-orchestration", "inertia-workspace"]);
    expect(manager.capabilityManifest().definitionDigest).toBe(digest);

    runtime.provider.resolve();
    await flushTurnControllerTestPromises();
    runtime.store.close();
  });

  it.each([
    { providerId: "codex" as const, before: null, after: false },
    { providerId: "codex" as const, before: false, after: true },
    { providerId: "claude" as const, before: null, after: false },
    { providerId: "claude" as const, before: false, after: true },
  ])("keeps $providerId's prompt and tools on the offer snapshotted at assembly when Browser access changes before start ($before -> $after)", async ({
    providerId,
    before,
    after,
  }) => {
    const { runtime } = await offerRuntime(providerId);
    setBrowserAccess(runtime.store, runtime.conversationId, before);
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Check the page.",
    });
    setBrowserAccess(runtime.store, runtime.conversationId, after);

    expect(runtime.controller.start(queued.turn.id)).toBe(true);
    expect(runtime.provider.input?.harnessId).toBe(
      providerId === "codex" ? "codex-app-server" : "claude-agent-sdk",
    );
    const offeredAtAssembly = before !== false;
    expect(offeredFrontend(runtime)).toEqual({
      instructions: offeredAtAssembly,
      tools: offeredAtAssembly,
    });

    runtime.provider.resolve();
    await flushTurnControllerTestPromises();
    runtime.store.close();
  });

  it("denies a custom profile even when it spoofs the built-in Kimi identity", () => {
    const builtIn = builtInKimiClaudeBackendProfile(
      "secret:kimi-host-bridge-test",
    );
    expect(routeUsesTrustedHostBridge({
      providerId: "claude",
      harnessId: "claude-agent-sdk",
      backendProfile: {
        ...builtIn,
        id: KIMI_CLAUDE_BUILTIN_PROFILE_ID,
        source: "custom",
      },
    })).toBe(false);
  });

  it("wraps older Codex versions in the deferred proxy instead of emitting deferLoading", async () => {
    const { runtime } = await offerRuntime("codex", "0.161.0");
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Check tools on older Codex.",
    });

    expect(runtime.controller.start(queued.turn.id)).toBe(true);
    const names = runtime.provider.callbacks?.hostTools?.definitions.map(({ name }) => name) ?? [];
    expect(names).toContain(INERTIA_TOOL_SEARCH);
    expect(names).toContain(INERTIA_TOOL_CALL);
    expect(names).not.toContain("inertia_create_conversation");
    expect(runtime.provider.input?.sessionInstruction).toContain("inertia_tool_search");

    runtime.provider.resolve();
    await flushTurnControllerTestPromises();
    runtime.store.close();
  });
});
