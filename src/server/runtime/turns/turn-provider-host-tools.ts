import {
  providerNativeBackendProfile,
  providerNativeHarnessId,
} from "../../../shared/model-routing";
import { KIMI_CLAUDE_BUILTIN_PROFILE_ID } from "../../../shared/claude-backend-profiles";
import type { ProviderId } from "../../../shared/contracts";
import type { ModelBackendProfile } from "../../../shared/model-routing";
import type { ProviderHostToolBridge } from "../../provider/contracts";
import { AGENT_CONTEXT_TOOL_NAME } from "../agent-context-tool";
import { DESKTOP_INSTRUCTION, DESKTOP_TOOL_NAMES } from "../desktop-host-tools";
import {
  annotateExposure,
  claudeProfileUsesNativeToolSearch,
  codexSupportsDeferLoading,
  withDeferredProxy,
} from "../../provider/host-tool-exposure";
import type { RuntimeStore } from "../../database";
import { importedSession } from "../../cli-import/resume-cwd";
import type { ActiveTurn, TurnControllerHooks, TurnProviderRuntime } from "./turn-controller-types";
import { withoutInternalProviderInstructions } from "./request-context";

export function applyTurnHostToolExposure(
  bridge: ProviderHostToolBridge,
  input: {
    providerId: ProviderId;
    harnessId: string;
    backendProfile: ModelBackendProfile;
    installedVersion?: string | null;
  },
): ProviderHostToolBridge {
  if (bridge.definitions.every(({ name }) => name === AGENT_CONTEXT_TOOL_NAME)) return bridge;
  if (input.harnessId === "claude-agent-sdk") {
    return claudeProfileUsesNativeToolSearch(input.backendProfile.id)
      ? annotateExposure(bridge)
      : withDeferredProxy(bridge);
  }
  if (input.harnessId === "codex-app-server") {
    return codexSupportsDeferLoading(input.installedVersion)
      ? annotateExposure(bridge)
      : withDeferredProxy(bridge);
  }
  if (input.harnessId === "pi-rpc") {
    return annotateExposure(bridge);
  }
  return withDeferredProxy(bridge);
}

export function cursorSdkDesktopRoute(input: Parameters<typeof routeUsesTrustedHostBridge>[0]): boolean {
  const profile = input.backendProfile;
  const native = providerNativeBackendProfile("cursor");
  return input.providerId === "cursor" && input.harnessId === "cursor-sdk"
    && profile.source === "built-in" && profile.enabled && profile.id === native.id
    && profile.protocol === native.protocol && profile.configurationRevision === native.configurationRevision
    && profile.endpointIdentity === null;
}

function cursorSdkDesktopTools(bridge: ProviderHostToolBridge): ProviderHostToolBridge | undefined {
  const instructions = bridge.instructions?.filter(({ label }) => label === DESKTOP_INSTRUCTION.label);
  const definitions = bridge.definitions.filter(({ name }) => DESKTOP_TOOL_NAMES.has(name));
  if (!instructions?.length || !definitions.length) return undefined;
  return {
    instructions, definitions,
    invoke: async (call) => definitions.some(({ name }) => name === call.tool)
      ? bridge.invoke({ ...call, imageInputAvailable: false })
      : { success: false, text: "That Inertia tool is unavailable on this connection." },
  };
}

export function inputForTurnHostTools(
  { providerInput, capabilityOffer }: ActiveTurn,
  hostTools: ProviderHostToolBridge | undefined,
): ActiveTurn["providerInput"] {
  if (hostTools || !capabilityOffer || !cursorSdkDesktopRoute(providerInput)) return providerInput;
  return { ...providerInput, prompt: withoutInternalProviderInstructions(providerInput.prompt, [DESKTOP_INSTRUCTION]) };
}

export function resolveTurnHostTools(
  active: ActiveTurn,
  hooks: TurnControllerHooks,
  store: Pick<RuntimeStore, "cliConversationImport">,
  providers: Pick<TurnProviderRuntime, "providerCapabilityAvailable">,
): ProviderHostToolBridge | undefined {
  if (!active.capabilityOffer) return undefined;
  if (cursorSdkDesktopRoute(active.providerInput)) {
    if (!providers.providerCapabilityAvailable(active.providerInput, "host-tool-bridge", ["host-tool-bridge"])) return undefined;
    const bridge = hooks.hostToolsForTurn?.({ conversation: active.conversation, turn: active.turn, offer: active.capabilityOffer });
    return bridge && cursorSdkDesktopTools(bridge);
  }
  const provider = hooks.providerInfo().find(
    ({ id }) => id === active.providerInput.providerId,
  );
  const capabilityContract = provider?.capabilityContract;
  const hostToolsAttested = capabilityContract !== undefined
    && capabilityContract.installationVerified
    && capabilityContract.hostToolBridgeAvailable
    && capabilityContract.harnessId === active.providerInput.harnessId
    && routeUsesTrustedHostBridge({
      providerId: active.providerInput.providerId,
      harnessId: active.providerInput.harnessId,
      backendProfile: active.providerInput.backendProfile,
    });
  if (!hostToolsAttested) return undefined;
  if (active.providerInput.providerId === "codex" && importedSession(store, active.conversation.id, active.providerInput.sessionId)) return undefined;
  const bridge = hooks.hostToolsForTurn?.({
    conversation: active.conversation,
    turn: active.turn,
    offer: active.capabilityOffer,
  });
  if (!bridge) return undefined;
  return applyTurnHostToolExposure(bridge, {
    providerId: active.providerInput.providerId,
    harnessId: active.providerInput.harnessId,
    backendProfile: active.providerInput.backendProfile,
    installedVersion: capabilityContract.installedVersion ?? provider?.version,
  });
}

/**
 * Host callbacks are provider authority, not a protocol-level capability.
 * Besides each provider's native profile, the only alternate trusted route is
 * Inertia's immutable built-in Kimi preset executed by the Claude SDK.
 */
export function routeUsesTrustedHostBridge(input: {
  providerId: ProviderId;
  harnessId: string;
  backendProfile: ModelBackendProfile;
}): boolean {
  if (input.backendProfile.source !== "built-in") return false;
  if (
    input.harnessId === providerNativeHarnessId(input.providerId)
    && input.backendProfile.id
      === providerNativeBackendProfile(input.providerId).id
  ) {
    return true;
  }
  return input.providerId === "claude"
    && input.harnessId === "claude-agent-sdk"
    && input.backendProfile.id === KIMI_CLAUDE_BUILTIN_PROFILE_ID;
}
