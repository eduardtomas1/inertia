export type KnownHarnessId =
  | "codex-app-server"
  | "codex-cli"
  | "claude-agent-sdk"
  | "claude-cli"
  | "cursor-acp"
  | "cursor-cli"
  | "kimi-acp"
  | "opencode-sdk"
  | "opencode-cli"
  | "cursor-sdk"
  | "antigravity-acp"
  | "antigravity-cli"
  | "grok-acp"
  | "pi-rpc";

/** Open persisted identity; unknown historical harnesses remain renderable. */
export type HarnessId = string;

export const MODEL_BACKEND_PROTOCOLS = [
  "openai-responses",
  "anthropic-messages",
  "cursor-managed",
  "kimi-managed",
  "opencode-native",
  "antigravity-managed",
  "grok-managed",
  "pi-native",
] as const;

export type ModelBackendProtocol = (typeof MODEL_BACKEND_PROTOCOLS)[number];

export const BACKEND_AUTHENTICATION_MODES = [
  "harness-managed",
  "api-key",
  "bearer-token",
  "none",
] as const;

export type BackendAuthenticationMode = (typeof BACKEND_AUTHENTICATION_MODES)[number];

export type ModelCapabilityId =
  | "streaming"
  | "tools"
  | "images"
  | "reasoning"
  | "prompt-caching"
  | "structured-output"
  | "usage"
  | "subagents"
  | "compaction"
  | "web-fetch"
  | "tool-search"
  | "session-continuation";

export type ModelCapabilityState =
  | "verified"
  | "partially-compatible"
  | "user-declared"
  | "unavailable"
  | "unknown";
export type ModelCapabilityProvenance =
  | "provider"
  | "harness"
  | "probe"
  | "user"
  | "built-in"
  | "unknown";

export interface ModelCapability {
  id: ModelCapabilityId;
  state: ModelCapabilityState;
  provenance: ModelCapabilityProvenance;
  detail: string | null;
}

export type ModelBackendProfileId = string;

/**
 * Safe backend metadata. Credentials and mutable endpoint configuration do
 * not belong in this contract or in historical turn snapshots.
 */
export interface ModelBackendProfile {
  id: ModelBackendProfileId;
  displayName: string;
  protocol: ModelBackendProtocol;
  authenticationMode: BackendAuthenticationMode;
  source: "built-in" | "custom";
  enabled: boolean;
  configurationRevision: number;
  /** Opaque non-secret identity used to invalidate session continuation. */
  endpointIdentity: string | null;
}

export interface HarnessBackendCompatibility {
  harnessId: HarnessId;
  backendProfileId: ModelBackendProfileId;
  backendProtocol: ModelBackendProtocol;
  state: ModelCapabilityState;
  provenance: "built-in" | "probe" | "user" | "unknown";
  allowsModelSwitchWithinSession: boolean;
  reasonCode: HarnessBackendCompatibilityReasonCode;
  reason: string;
}

export const HARNESS_BACKEND_COMPATIBILITY_REASON_CODES = [
  "native-backend",
  "profile-disabled",
  "protocol-mismatch",
  "probe-required",
  "probe-stale",
  "probe-failed",
  "probe-unverified",
  "responses-tools-unverified",
  "responses-probe-verified",
  "anthropic-probe-verified",
  "claude-provider-documented",
  "cursor-managed",
  "kimi-managed",
  "opencode-native-catalog",
  "antigravity-managed",
  "grok-managed",
  "credential-required",
] as const;

export type HarnessBackendCompatibilityReasonCode =
  (typeof HARNESS_BACKEND_COMPATIBILITY_REASON_CODES)[number];

export interface HarnessBackendCompatibilityEvidence {
  modelId?: string | null;
  probe?: HarnessBackendProbeEvidence | null;
  /** Deterministic evaluation seam; production callers use the current time. */
  evaluatedAt?: Date;
  officialEndpoint?: boolean;
}

export interface HarnessBackendProbeAuthority {
  schemaVersion: 1;
  operationId: string;
  admissionSequence: number;
  /** Exact verified harness installation; null evidence cannot authorize a run. */
  installationFingerprint: string | null;
  expiresAt: string;
}

export interface HarnessBackendProbeEvidence {
  profileId: string;
  backendConfigurationRevision: number;
  endpointIdentity: string | null;
  protocol: ModelBackendProtocol;
  modelId: string;
  compatibility: "protocol-compatible" | "partially-compatible" | "unavailable";
  protocolVerified: boolean;
  modelVerified: boolean;
  capabilities: readonly ModelCapability[];
  failure: unknown | null;
  checkedAt?: string;
  authority?: HarnessBackendProbeAuthority;
}

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | { readonly [key: string]: JsonValue }
  | readonly JsonValue[];

export interface ModelSelection {
  harnessId: HarnessId;
  backendProfileId: ModelBackendProfileId;
  /** Safe historical label retained even when the profile is later removed. */
  backendProfileDisplayName: string;
  modelId: string;
  alias: string | null;
  reasoningEffort: string | null;
  /** Present only when the value came from an authoritative source. */
  contextWindowOverride: number | null;
  providerOptions: Readonly<Record<string, JsonValue>>;
  capabilities: readonly ModelCapability[];
  backendConfigurationRevision: number;
}

/**
 * Provider sessions may resume only when this complete identity still
 * matches. Endpoint identity is an opaque, non-secret digest or stable id.
 */
export interface ContinuationIdentity {
  harnessId: HarnessId;
  backendProfileId: ModelBackendProfileId;
  backendConfigurationRevision: number;
  modelIdentity: string | null;
  endpointIdentity: string | null;
  /**
   * Opaque server-generated digest binding the provider executable/version,
   * protocol revision, harness implementation and capability manifest. Custom
   * backends reuse provider-owned session state only while it is present and
   * unchanged; native providers keep their saved session across a change.
   */
  providerCompatibilityToken?: string | null;
  /** Missing historical values are equivalent to Standard provider speed. */
  performanceModeIdentity?: string | null;
}
