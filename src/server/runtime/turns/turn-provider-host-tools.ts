import {
  providerNativeBackendProfile,
  providerNativeHarnessId,
} from "../../../shared/model-routing";
import {
  KIMI_CLAUDE_BUILTIN_PROFILE_ID,
  NATIVE_ANTHROPIC_PROFILE_ID,
} from "../../../shared/claude-backend-profiles";
import type { ProviderId } from "../../../shared/contracts";
import type { ModelBackendProfile } from "../../../shared/model-routing";
import type { ProviderHostToolBridge } from "../../provider/contracts";
import {
  annotateExposure,
  codexSupportsDeferLoading,
  withDeferredProxy,
} from "../../provider/host-tool-exposure";
import type { RuntimeStore } from "../../database";
import { importedSession } from "../../cli-import/resume-cwd";
import type { ActiveTurn, TurnControllerHooks } from "./turn-controller-types";

function claudeBackendEnablesToolSearch(profile: ModelBackendProfile): boolean {
  const runtimeOptions = (profile as { runtimeOptions?: { enableToolSearch?: unknown } }).runtimeOptions;
  if (typeof runtimeOptions?.enableToolSearch === "boolean") {
    return runtimeOptions.enableToolSearch;
  }
  return profile.id === NATIVE_ANTHROPIC_PROFILE_ID;
}

export function applyTurnHostToolExposure(
  bridge: ProviderHostToolBridge,
  input: {
    providerId: ProviderId;
    harnessId: string;
    backendProfile: ModelBackendProfile;
    installedVersion?: string | null;
  },
): ProviderHostToolBridge {
  if (input.harnessId === "claude-agent-sdk") {
    return claudeBackendEnablesToolSearch(input.backendProfile)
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

export function resolveTurnHostTools(
  active: ActiveTurn,
  hooks: TurnControllerHooks,
  store: Pick<RuntimeStore, "cliConversationImport">,
): ProviderHostToolBridge | undefined {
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
  if (!hostToolsAttested || !active.capabilityOffer) return undefined;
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
