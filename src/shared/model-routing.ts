import { z } from "zod";

import {
  assembleProviderNativeModelSelection,
  type ProviderNativeModelSelectionInput,
} from "./model-route-policy";
import {
  BACKEND_AUTHENTICATION_MODES,
  type ContinuationIdentity,
  type HarnessId,
  type JsonValue,
  type KnownHarnessId,
  MODEL_BACKEND_PROTOCOLS,
  type ModelBackendProfile,
  type ModelCapability,
  type ModelSelection,
} from "./model-routing-types";
import type { ProviderId } from "./provider";

export * from "./model-route-policy";
export * from "./model-routing-types";

export const KNOWN_HARNESS_IDS = [
  "codex-app-server",
  "codex-cli",
  "claude-agent-sdk",
  "claude-cli",
  "cursor-acp",
  "cursor-cli",
  "kimi-acp",
  "opencode-sdk",
  "opencode-cli",
] as const;

export const CURRENT_KNOWN_HARNESS_IDS = [
  ...KNOWN_HARNESS_IDS,
  "cursor-sdk",
  "antigravity-acp",
  "antigravity-cli",
  "grok-acp",
  "pi-rpc",
] as const;

export const MODEL_CAPABILITY_IDS = [
  "streaming",
  "tools",
  "images",
  "reasoning",
  "prompt-caching",
  "structured-output",
  "usage",
  "subagents",
  "compaction",
  "web-fetch",
  "tool-search",
  "session-continuation",
] as const;

export const MODEL_CAPABILITY_STATES = [
  "verified",
  "partially-compatible",
  "user-declared",
  "unavailable",
  "unknown",
] as const;

export function fastModeProviderValue(
  selection: Pick<ModelSelection, "providerOptions">,
): string | null {
  const value = selection.providerOptions.fastMode;
  return typeof value === "string" && value.length > 0 ? value : null;
}

const boundedIdentitySchema = z.string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z][A-Za-z0-9._:-]*$/u);
const opaqueIdentitySchema = z.string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const boundedLabelSchema = z.string().min(1).max(200);
const boundedModelSchema = z.string().min(1).max(300);
const boundedOptionKeySchema = z.string().min(1).max(100);

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string().max(16_384),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema).max(100),
    z.record(boundedOptionKeySchema, jsonValueSchema),
  ]));

const SECRET_OPTION_KEY = /(^|[-_.])(api[-_.]?key|key|token|secret|password|authorization|credential|cookie|session)($|[-_.])/iu;

function containsSecretLikeOptionKey(value: JsonValue): boolean {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(containsSecretLikeOptionKey);
  return Object.entries(value).some(
    ([key, child]) => SECRET_OPTION_KEY.test(key) || containsSecretLikeOptionKey(child),
  );
}

const safeProviderOptionsSchema = z.record(boundedOptionKeySchema, jsonValueSchema)
  .superRefine((value, context) => {
    if (containsSecretLikeOptionKey(value)) {
      context.addIssue({
        code: "custom",
        message: "Provider options cannot contain credentials or authentication material.",
      });
    }
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 32_768) {
      context.addIssue({
        code: "custom",
        message: "Provider options cannot exceed 32768 bytes.",
      });
    }
  });

export const harnessIdSchema = boundedIdentitySchema;
export const knownHarnessIdSchema = z.enum(KNOWN_HARNESS_IDS);
/** Current runtime schema; the legacy export remains pinned by migration lineage. */
export const currentKnownHarnessIdSchema = z.enum(CURRENT_KNOWN_HARNESS_IDS);
export const modelBackendProfileIdSchema = boundedIdentitySchema;
export const modelBackendProtocolSchema = z.enum(MODEL_BACKEND_PROTOCOLS);
export const backendAuthenticationModeSchema = z.enum(BACKEND_AUTHENTICATION_MODES);
export const modelCapabilityStateSchema = z.enum(MODEL_CAPABILITY_STATES);

export const modelCapabilitySchema = z.object({
  id: z.enum(MODEL_CAPABILITY_IDS),
  state: modelCapabilityStateSchema,
  provenance: z.enum(["provider", "harness", "probe", "user", "built-in", "unknown"]),
  detail: z.string().max(1_000).nullable(),
}).strict();

export const modelBackendProfileSchema = z.object({
  id: modelBackendProfileIdSchema,
  displayName: boundedLabelSchema,
  protocol: modelBackendProtocolSchema,
  authenticationMode: backendAuthenticationModeSchema,
  source: z.enum(["built-in", "custom"]),
  enabled: z.boolean(),
  configurationRevision: z.number().int().nonnegative(),
  endpointIdentity: opaqueIdentitySchema.nullable(),
}).strict();

export const modelSelectionSchema = z.object({
  harnessId: harnessIdSchema,
  backendProfileId: modelBackendProfileIdSchema,
  backendProfileDisplayName: boundedLabelSchema,
  modelId: boundedModelSchema,
  alias: boundedModelSchema.nullable(),
  reasoningEffort: z.string().max(100).nullable(),
  contextWindowOverride: z.number().int().positive().max(100_000_000).nullable(),
  providerOptions: safeProviderOptionsSchema,
  capabilities: z.array(modelCapabilitySchema).max(MODEL_CAPABILITY_IDS.length),
  backendConfigurationRevision: z.number().int().nonnegative(),
}).strict();

export const continuationIdentitySchema = z.object({
  harnessId: harnessIdSchema,
  backendProfileId: modelBackendProfileIdSchema,
  backendConfigurationRevision: z.number().int().nonnegative(),
  modelIdentity: boundedModelSchema.nullable(),
  endpointIdentity: opaqueIdentitySchema.nullable(),
  performanceModeIdentity: z.enum(["fast:priority", "fast:fast"])
    .nullable()
    .optional(),
}).strict();

/**
 * Current continuation records add an installation/capability-bound token.
 * Keep the legacy schema above immutable because released migration 24 uses
 * it to decode historical rows; changing that implementation would rewrite
 * migration lineage for already-published databases.
 */
export const versionedContinuationIdentitySchema = continuationIdentitySchema
  .extend({
    providerCompatibilityToken: z.string().regex(/^[0-9a-f]{64}$/u)
      .nullable()
      .optional(),
  })
  .strict();

// @ts-expect-error New providers are appended below without rewriting this migration-pinned declaration.
const NATIVE_HARNESS: Readonly<Record<ProviderId, KnownHarnessId>> = {
  codex: "codex-app-server",
  claude: "claude-agent-sdk",
  cursor: "cursor-acp",
  kimi: "kimi-acp",
  opencode: "opencode-sdk",
};

// @ts-expect-error New providers are appended below without rewriting this migration-pinned declaration.
const NATIVE_BACKENDS: Readonly<Record<ProviderId, ModelBackendProfile>> = {
  codex: {
    id: "builtin:openai",
    displayName: "OpenAI",
    protocol: "openai-responses",
    authenticationMode: "harness-managed",
    source: "built-in",
    enabled: true,
    configurationRevision: 0,
    endpointIdentity: null,
  },
  claude: {
    id: "builtin:anthropic",
    displayName: "Anthropic",
    protocol: "anthropic-messages",
    authenticationMode: "harness-managed",
    source: "built-in",
    enabled: true,
    configurationRevision: 0,
    endpointIdentity: null,
  },
  cursor: {
    id: "builtin:cursor",
    displayName: "Cursor",
    protocol: "cursor-managed",
    authenticationMode: "harness-managed",
    source: "built-in",
    enabled: true,
    configurationRevision: 0,
    endpointIdentity: null,
  },
  kimi: {
    id: "builtin:kimi",
    displayName: "Kimi Code",
    protocol: "kimi-managed",
    authenticationMode: "harness-managed",
    source: "built-in",
    enabled: true,
    configurationRevision: 0,
    endpointIdentity: null,
  },
  opencode: {
    id: "builtin:opencode",
    displayName: "OpenCode",
    protocol: "opencode-native",
    authenticationMode: "harness-managed",
    source: "built-in",
    enabled: true,
    configurationRevision: 0,
    endpointIdentity: null,
  },
};

export function nativeHarnessId(providerId: ProviderId): KnownHarnessId {
  return NATIVE_HARNESS[providerId];
}

export function nativeBackendProfile(providerId: ProviderId): ModelBackendProfile {
  return { ...NATIVE_BACKENDS[providerId] };
}

export function legacyProviderIdForHarness(harnessId: HarnessId): ProviderId | null {
  if (harnessId.startsWith("codex-")) return "codex";
  if (harnessId.startsWith("claude-")) return "claude";
  if (harnessId.startsWith("cursor-")) return "cursor";
  if (harnessId.startsWith("kimi-")) return "kimi";
  if (harnessId.startsWith("opencode-")) return "opencode";
  return null;
}

export function nativeModelSelection(input: {
  providerId: ProviderId;
  modelId?: string | null;
  alias?: string | null;
  reasoningEffort?: string | null;
  contextWindowOverride?: number | null;
  providerOptions?: Readonly<Record<string, JsonValue>>;
  capabilities?: readonly ModelCapability[];
}): ModelSelection {
  const backend = nativeBackendProfile(input.providerId);
  return modelSelectionSchema.parse({
    harnessId: nativeHarnessId(input.providerId),
    backendProfileId: backend.id,
    backendProfileDisplayName: backend.displayName,
    modelId: input.modelId || "provider-default",
    alias: input.alias || null,
    reasoningEffort: input.reasoningEffort || null,
    contextWindowOverride: input.contextWindowOverride ?? null,
    providerOptions: input.providerOptions ?? {},
    capabilities: input.capabilities ?? [],
    backendConfigurationRevision: backend.configurationRevision,
  });
}

export function providerNativeModelSelection(
  input: ProviderNativeModelSelectionInput,
): ModelSelection {
  return modelSelectionSchema.parse(assembleProviderNativeModelSelection(input));
}

export function continuationIdentityForSelection(
  selection: ModelSelection,
  endpointIdentity: string | null = null,
  modelIdentityRequired = true,
): ContinuationIdentity {
  const fastMode = fastModeProviderValue(selection);
  return continuationIdentitySchema.parse({
    harnessId: selection.harnessId,
    backendProfileId: selection.backendProfileId,
    backendConfigurationRevision: selection.backendConfigurationRevision,
    modelIdentity: modelIdentityRequired ? selection.modelId : null,
    endpointIdentity,
    ...(fastMode ? { performanceModeIdentity: `fast:${fastMode}` } : {}),
  });
}

export function versionedContinuationIdentityForSelection(
  selection: ModelSelection,
  endpointIdentity: string | null,
  modelIdentityRequired: boolean,
  providerCompatibilityToken: string | null,
): ContinuationIdentity {
  return versionedContinuationIdentitySchema.parse({
    ...continuationIdentityForSelection(
      selection,
      endpointIdentity,
      modelIdentityRequired,
    ),
    ...(providerCompatibilityToken ? { providerCompatibilityToken } : {}),
  });
}
