import type {
  ContinuationIdentity,
  HarnessBackendCompatibility,
  HarnessBackendCompatibilityEvidence,
  HarnessBackendProbeEvidence,
  HarnessId,
  JsonValue,
  KnownHarnessId,
  ModelBackendProfile,
  ModelBackendProtocol,
  ModelCapability,
  ModelCapabilityId,
  ModelCapabilityProvenance,
  ModelCapabilityState,
  ModelSelection,
} from "./model-routing-types";
import { plainObject } from "./plain-object";
import type { ProviderId } from "./provider";

export const BACKEND_CREDENTIAL_REQUIRED_MESSAGE =
  "Add an API key or bearer token to use this backend.";

export function claudeBackendRequiresCredential(
  profile: Pick<ModelBackendProfile, "protocol" | "source" | "authenticationMode">,
): boolean {
  return profile.protocol === "anthropic-messages"
    && profile.source === "custom"
    && (profile.authenticationMode === "none" || profile.authenticationMode === "harness-managed");
}

export const BACKEND_PROBE_AUTHORITY_SCHEMA_VERSION = 1;

export const BACKEND_PROBE_FRESHNESS_MS = 7 * 24 * 60 * 60 * 1_000;

export const BACKEND_PROBE_RENEWAL_MS = 24 * 60 * 60 * 1_000;

export function backendProbeAuthorityIsCurrent(
  probe: Pick<HarnessBackendProbeEvidence, "checkedAt" | "authority">,
  evaluatedAt: Date = new Date(),
): boolean {
  const checkedAt = Date.parse(probe.checkedAt ?? "");
  const expiresAt = Date.parse(probe.authority?.expiresAt ?? "");
  const now = evaluatedAt.getTime();
  return probe.authority?.schemaVersion === BACKEND_PROBE_AUTHORITY_SCHEMA_VERSION
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
      .test(probe.authority.operationId)
    && Number.isSafeInteger(probe.authority.admissionSequence)
    && probe.authority.admissionSequence > 0
    && Number.isFinite(checkedAt)
    && Number.isFinite(expiresAt)
    && expiresAt > checkedAt
    && expiresAt - checkedAt <= BACKEND_PROBE_FRESHNESS_MS
    // A backward wall-clock jump fails closed instead of extending evidence.
    && now >= checkedAt
    && now < expiresAt;
}

function probeMatchesBackendRoute(
  probe: HarnessBackendProbeEvidence,
  profile: ModelBackendProfile,
  modelId: string,
  evaluatedAt?: Date,
): boolean {
  return probe.profileId === profile.id
    && probe.backendConfigurationRevision === profile.configurationRevision
    && probe.endpointIdentity === profile.endpointIdentity
    && probe.protocol === profile.protocol
    && probe.modelId === modelId
    && backendProbeAuthorityIsCurrent(probe, evaluatedAt);
}

export function selectedFastMode(
  selection: Pick<ModelSelection, "providerOptions">,
): string | null {
  const value = selection.providerOptions.fastMode;
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function modelSelectionUsesFastMode(
  selection: Pick<ModelSelection, "providerOptions">,
): boolean {
  return selectedFastMode(selection) !== null;
}

export function routeSupportsNativeFastModeIdentity(
  route: Pick<ModelSelection, "harnessId" | "backendProfileId">,
): boolean {
  return (
    route.harnessId === "codex-app-server"
    && route.backendProfileId === "builtin:openai"
  ) || (
    route.harnessId === "claude-agent-sdk"
    && route.backendProfileId === "builtin:anthropic"
  );
}

export function withModelSelectionFastMode(
  selection: ModelSelection,
  providerValue: string | null,
): ModelSelection {
  const providerOptions = { ...selection.providerOptions };
  delete providerOptions.fastMode;
  if (providerValue !== null) {
    providerOptions.fastMode = providerValue;
  }
  return { ...selection, providerOptions };
}

const CURRENT_NATIVE_HARNESS: Readonly<Record<ProviderId, KnownHarnessId>> = {
  codex: "codex-app-server",
  claude: "claude-agent-sdk",
  cursor: "cursor-acp",
  kimi: "kimi-acp",
  opencode: "opencode-sdk",
  antigravity: "antigravity-acp",
  grok: "grok-acp",
  pi: "pi-rpc",
};

function builtInBackend(
  id: string,
  displayName: string,
  protocol: ModelBackendProtocol,
): ModelBackendProfile {
  return {
    id: `builtin:${id}`,
    displayName,
    protocol,
    authenticationMode: "harness-managed",
    source: "built-in",
    enabled: true,
    configurationRevision: 0,
    endpointIdentity: null,
  };
}

const CURRENT_NATIVE_BACKENDS: Readonly<Record<ProviderId, ModelBackendProfile>> = {
  codex: builtInBackend("openai", "OpenAI", "openai-responses"),
  claude: builtInBackend("anthropic", "Anthropic", "anthropic-messages"),
  cursor: builtInBackend("cursor", "Cursor", "cursor-managed"),
  kimi: builtInBackend("kimi", "Kimi Code", "kimi-managed"),
  opencode: builtInBackend("opencode", "OpenCode", "opencode-native"),
  antigravity: builtInBackend("antigravity", "Google Antigravity", "antigravity-managed"),
  grok: builtInBackend("grok", "Grok", "grok-managed"),
  pi: builtInBackend("pi", "Pi", "pi-native"),
};

const HARNESS_FAMILIES: readonly ProviderId[] = [
  "codex",
  "claude",
  "cursor",
  "kimi",
  "opencode",
];

const EXPECTED_PROTOCOL: Readonly<Partial<Record<KnownHarnessId, ModelBackendProtocol>>> = {
  "codex-app-server": "openai-responses",
  "codex-cli": "openai-responses",
  "claude-agent-sdk": "anthropic-messages",
  "claude-cli": "anthropic-messages",
  "cursor-acp": "cursor-managed",
  "cursor-cli": "cursor-managed",
  "kimi-acp": "kimi-managed",
  "opencode-sdk": "opencode-native",
  "opencode-cli": "opencode-native",
  "antigravity-acp": "antigravity-managed",
  "antigravity-cli": "antigravity-managed",
  "grok-acp": "grok-managed",
  "pi-rpc": "pi-native",
  "cursor-sdk": "cursor-managed",
};

const CAPABILITY_IDS: Readonly<Record<ModelCapabilityId, true>> = {
  streaming: true,
  tools: true,
  images: true,
  reasoning: true,
  "prompt-caching": true,
  "structured-output": true,
  usage: true,
  subagents: true,
  compaction: true,
  "web-fetch": true,
  "tool-search": true,
  "session-continuation": true,
};

const CAPABILITY_STATES: Readonly<Record<ModelCapabilityState, true>> = {
  verified: true,
  "partially-compatible": true,
  "user-declared": true,
  unavailable: true,
  unknown: true,
};

const CAPABILITY_PROVENANCES: Readonly<Record<ModelCapabilityProvenance, true>> = {
  provider: true,
  harness: true,
  probe: true,
  user: true,
  "built-in": true,
  unknown: true,
};

const CREDENTIAL_OPTION_KEY =
  /(^|[-_.])(api[-_.]?key|key|token|secret|password|authorization|credential|cookie|session)($|[-_.])/iu;

const MODEL_SELECTION_FIELDS = 10;

const BOUNDED_IDENTITY = /^[A-Za-z][A-Za-z0-9._:-]*$/u;

function isBoundedText(value: unknown, max: number, min = 1): value is string {
  return typeof value === "string" && value.length >= min && value.length <= max;
}

function isRevision(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function isMember<Member extends string>(
  members: Readonly<Record<Member, true>>,
  value: unknown,
): value is Member {
  return typeof value === "string" && Object.hasOwn(members, value);
}

function holdsCredentialOption(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  return Object.entries(value).some(([key, child]) =>
    (!Array.isArray(value) && CREDENTIAL_OPTION_KEY.test(key)) || holdsCredentialOption(child));
}

function isBoundedJson(value: unknown): value is JsonValue {
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "string") return value.length <= 16_384;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 100 && value.every(isBoundedJson);
  return plainObject(value)
    && Object.entries(value).every(([key, child]) => isBoundedText(key, 100) && isBoundedJson(child));
}

function isModelCapability(value: unknown): value is ModelCapability {
  return plainObject(value)
    && Object.keys(value).length === 4
    && isMember(CAPABILITY_IDS, value.id)
    && isMember(CAPABILITY_STATES, value.state)
    && isMember(CAPABILITY_PROVENANCES, value.provenance)
    && (value.detail === null || isBoundedText(value.detail, 1_000, 0));
}

export function isModelSelection(value: unknown): value is ModelSelection {
  return plainObject(value)
    && Object.keys(value).length === MODEL_SELECTION_FIELDS
    && [value.harnessId, value.backendProfileId].every((id) =>
      isBoundedText(id, 200) && BOUNDED_IDENTITY.test(id))
    && isBoundedText(value.backendProfileDisplayName, 200)
    && isBoundedText(value.modelId, 300)
    && (value.alias === null || isBoundedText(value.alias, 300))
    && (value.reasoningEffort === null || isBoundedText(value.reasoningEffort, 100, 0))
    && (value.contextWindowOverride === null || (
      isRevision(value.contextWindowOverride)
      && value.contextWindowOverride > 0
      && value.contextWindowOverride <= 100_000_000
    ))
    && plainObject(value.providerOptions)
    && isBoundedJson(value.providerOptions)
    && !holdsCredentialOption(value.providerOptions)
    && new TextEncoder().encode(JSON.stringify(value.providerOptions)).byteLength <= 32_768
    && Array.isArray(value.capabilities)
    && value.capabilities.length <= Object.keys(CAPABILITY_IDS).length
    && value.capabilities.every(isModelCapability)
    && isRevision(value.backendConfigurationRevision);
}

/**
 * Returns only capability evidence produced by the privileged compatibility
 * probe. User hints and partially compatible declarations are informative,
 * but cannot authorize an optional provider operation.
 */
export function modelSelectionHasVerifiedProbeCapability(
  selection: Pick<ModelSelection, "capabilities">,
  capabilityId: ModelCapabilityId,
): boolean {
  return selection.capabilities.some((capability) =>
    capability.id === capabilityId
    && capability.state === "verified"
    && capability.provenance === "probe");
}

export function providerNativeHarnessId(providerId: ProviderId): KnownHarnessId {
  return CURRENT_NATIVE_HARNESS[providerId];
}

export function providerNativeBackendProfile(
  providerId: ProviderId,
): ModelBackendProfile {
  return { ...CURRENT_NATIVE_BACKENDS[providerId] };
}

export function providerIdForHarness(harnessId: HarnessId): ProviderId | null {
  if (harnessId === "cursor-sdk") return "cursor";
  if (harnessId === "pi-rpc") return "pi";
  if (harnessId === "antigravity-acp" || harnessId === "antigravity-cli") return "antigravity";
  if (harnessId === "grok-acp") return "grok";
  return HARNESS_FAMILIES.find((family) => harnessId.startsWith(`${family}-`)) ?? null;
}

export interface ProviderNativeModelSelectionInput {
  providerId: ProviderId;
  modelId?: string | null;
  alias?: string | null;
  reasoningEffort?: string | null;
  contextWindowOverride?: number | null;
  providerOptions?: Readonly<Record<string, JsonValue>>;
  capabilities?: readonly ModelCapability[];
}

export function assembleProviderNativeModelSelection(
  input: ProviderNativeModelSelectionInput,
): ModelSelection {
  const backend = providerNativeBackendProfile(input.providerId);
  return {
    harnessId: providerNativeHarnessId(input.providerId),
    backendProfileId: backend.id,
    backendProfileDisplayName: backend.displayName,
    modelId: input.modelId || "provider-default",
    alias: input.alias || null,
    reasoningEffort: input.reasoningEffort || null,
    contextWindowOverride: input.contextWindowOverride ?? null,
    providerOptions: input.providerOptions ?? {},
    capabilities: input.capabilities ?? [],
    backendConfigurationRevision: backend.configurationRevision,
  };
}

/**
 * Built-in pairs are verified. A matching protocol on a custom profile is
 * unknown until Task 23 probes it. Every other pair is unavailable.
 */
export function resolveHarnessBackendCompatibility(
  harnessId: KnownHarnessId,
  profile: ModelBackendProfile,
  evidence: HarnessBackendCompatibilityEvidence = {},
): HarnessBackendCompatibility {
  const providerId = providerIdForHarness(harnessId);
  const native = providerId ? CURRENT_NATIVE_BACKENDS[providerId] : null;
  const expected = EXPECTED_PROTOCOL[harnessId];
  if (claudeBackendRequiresCredential(profile)) {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unavailable",
      provenance: "built-in",
      allowsModelSwitchWithinSession: false,
      reasonCode: "credential-required",
      reason: BACKEND_CREDENTIAL_REQUIRED_MESSAGE,
    };
  }
  if (!profile.enabled) {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unavailable",
      provenance: "built-in",
      allowsModelSwitchWithinSession: false,
      reasonCode: "profile-disabled",
      reason: "This backend profile is disabled.",
    };
  }
  if (native && profile.id === native.id && profile.protocol === native.protocol) {
    const cursorManaged = harnessId === "cursor-sdk" || harnessId === "cursor-acp" || harnessId === "cursor-cli";
    const kimiManaged = harnessId === "kimi-acp";
    const grokManaged = harnessId === "grok-acp";
    const antigravityManaged = harnessId === "antigravity-acp" || harnessId === "antigravity-cli";
    const openCodeNative = harnessId === "opencode-sdk" || harnessId === "opencode-cli";
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "verified",
      provenance: "built-in",
      allowsModelSwitchWithinSession: (
        harnessId === "codex-app-server"
        || harnessId === "claude-agent-sdk"
        || harnessId === "kimi-acp"
        || harnessId === "grok-acp"
        || harnessId === "antigravity-acp"
        || harnessId === "opencode-sdk"
        || harnessId === "pi-rpc"
      ),
      reasonCode: cursorManaged
        ? "cursor-managed"
        : kimiManaged
          ? "kimi-managed"
        : grokManaged
          ? "grok-managed"
        : antigravityManaged
          ? "antigravity-managed"
        : openCodeNative
          ? "opencode-native-catalog"
          : "native-backend",
      reason: cursorManaged
        ? "Cursor manages its backend; model selection is available only when ACP advertises it."
        : kimiManaged
          ? "Kimi Code manages its backend; model and thinking selection follow the active ACP session."
        : grokManaged
          ? "Grok manages its backend; model and effort follow the active ACP session."
        : antigravityManaged
          ? harnessId === "antigravity-acp"
            ? "Antigravity manages its backend; model and effort follow the active ACP session."
            : "Antigravity manages its backend; each turn uses the model and effort selected for it."
        : openCodeNative
          ? "OpenCode provides its native provider and model catalog."
          : "Built-in native harness and backend pairing.",
    };
  }
  if (expected !== profile.protocol) {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unavailable",
      provenance: "built-in",
      allowsModelSwitchWithinSession: false,
      reasonCode: "protocol-mismatch",
      reason: "This harness does not support the selected backend protocol.",
    };
  }

  if (
    harnessId === "pi-rpc"
    || harnessId === "cursor-sdk"
    || harnessId === "cursor-acp"
    || harnessId === "cursor-cli"
    || harnessId === "kimi-acp"
    || harnessId === "grok-acp"
    || harnessId === "antigravity-acp"
    || harnessId === "antigravity-cli"
    || harnessId === "opencode-sdk"
    || harnessId === "opencode-cli"
  ) {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unavailable",
      provenance: "built-in",
      allowsModelSwitchWithinSession: false,
      reasonCode: harnessId === "pi-rpc" ? "native-backend" : harnessId.startsWith("cursor-")
        ? "cursor-managed"
        : harnessId.startsWith("kimi-")
          ? "kimi-managed"
        : harnessId.startsWith("grok-")
          ? "grok-managed"
        : harnessId.startsWith("antigravity-")
          ? "antigravity-managed"
          : "opencode-native-catalog",
      reason: harnessId === "pi-rpc" ? "Pi models come from its native configuration." : harnessId.startsWith("cursor-")
        ? "Cursor controls its backend; Inertia does not inject external backend profiles."
        : harnessId.startsWith("kimi-")
          ? "Kimi Code controls its backend; Inertia does not inject external backend profiles."
        : harnessId.startsWith("grok-")
          ? "Grok controls its backend; Inertia does not inject external backend profiles."
        : harnessId.startsWith("antigravity-")
          ? "Antigravity controls its backend; Inertia does not inject external backend profiles."
          : "Select a provider and model from OpenCode's native catalog.",
    };
  }

  if (harnessId === "codex-cli" || harnessId === "claude-cli") {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unavailable",
      provenance: "built-in",
      allowsModelSwitchWithinSession: false,
      reasonCode: "protocol-mismatch",
      reason: "Custom backends require the provider's native rich harness.",
    };
  }

  const modelId = evidence.modelId?.trim();
  if (!modelId || !evidence.probe) {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unknown",
      provenance: "unknown",
      allowsModelSwitchWithinSession: false,
      reasonCode: "probe-required",
      reason: harnessId === "codex-app-server"
        ? "Verify this backend's Responses API and selected model before using it with Codex."
        : "Verify this backend's Anthropic Messages API and selected model before using it with Claude.",
    };
  }
  if (!probeMatchesBackendRoute(
    evidence.probe,
    profile,
    modelId,
    evidence.evaluatedAt,
  )) {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unknown",
      provenance: "unknown",
      allowsModelSwitchWithinSession: false,
      reasonCode: "probe-stale",
      reason: "Compatibility evidence no longer matches this backend configuration and model.",
    };
  }
  if (evidence.probe.failure) {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unavailable",
      provenance: "probe",
      allowsModelSwitchWithinSession: false,
      reasonCode: "probe-failed",
      reason: "The latest compatibility check did not succeed.",
    };
  }
  if (
    !evidence.probe.protocolVerified
    || !evidence.probe.modelVerified
    || evidence.probe.compatibility === "unavailable"
  ) {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unavailable",
      provenance: "probe",
      allowsModelSwitchWithinSession: false,
      reasonCode: "probe-unverified",
      reason: "The selected protocol and model were not both verified.",
    };
  }
  const toolsVerified = evidence.probe.capabilities.some((capability) => (
    capability.id === "tools"
    && capability.state === "verified"
    && capability.provenance === "probe"
  ));
  if (harnessId === "codex-app-server" && !toolsVerified) {
    return {
      harnessId,
      backendProfileId: profile.id,
      backendProtocol: profile.protocol,
      state: "unavailable",
      provenance: "probe",
      allowsModelSwitchWithinSession: false,
      reasonCode: "responses-tools-unverified",
      reason: "Codex requires this Responses backend to pass the inert tool-call compatibility check.",
    };
  }
  return {
    harnessId,
    backendProfileId: profile.id,
    backendProtocol: profile.protocol,
    // A text probe verifies routing, not every provider-specific Codex or
    // Claude capability. Keep the richer harness contract honest.
    state: evidence.officialEndpoint ? "verified" : "partially-compatible",
    provenance: "probe",
    allowsModelSwitchWithinSession: false,
    reasonCode: harnessId === "codex-app-server"
      ? "responses-probe-verified"
      : "anthropic-probe-verified",
    reason: evidence.officialEndpoint
      ? "The provider's official API and the selected model were verified."
      : harnessId === "codex-app-server"
        ? "The Responses API and selected model were verified; provider-specific features may vary."
        : "The Anthropic Messages API and selected model were verified; provider-specific features may vary.",
  };
}

export function continuationIdentityMatchesRoute(
  identity: Pick<ContinuationIdentity, "harnessId" | "backendProfileId" | "backendConfigurationRevision" | "modelIdentity">,
  selection: Pick<ModelSelection, "harnessId" | "backendProfileId" | "backendConfigurationRevision" | "modelId">,
): boolean {
  return identity.harnessId === selection.harnessId
    && identity.backendProfileId === selection.backendProfileId
    && identity.backendConfigurationRevision === selection.backendConfigurationRevision
    && (identity.modelIdentity === null || identity.modelIdentity === selection.modelId);
}
