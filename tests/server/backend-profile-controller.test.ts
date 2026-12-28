import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { backendEndpointIdentity } from "../../src/shared/backend-endpoint-identity";
import {
  modelSelectionForBackendProfile,
  persistedModelBackendProfileSchema,
  type ModelBackendProfileDraft,
  type PersistedModelBackendProfile,
} from "../../src/shared/backend-profile-settings";
import {
  continuationIdentityForSelection,
  MODEL_CAPABILITY_IDS,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import type { ProviderId, ProviderInfo } from "../../src/shared/contracts";
import { RuntimeStore } from "../../src/server/database";
import { ProviderManager } from "../../src/server/providers";
import { resolveNativeModelRoute } from "./model-route-fixture";
import {
  BackendProfileController,
  type BackendCredentialBroker,
} from "../../src/server/runtime/backends/backend-profile-controller";
import { backendProbeTestAuthority } from "../helpers/backend-probe-authority";
import { parseAntigravityModels } from "../../src/server/provider/antigravity-models";

const temporaryDirectories: string[] = [];

async function store(): Promise<RuntimeStore> {
  const directory = await mkdtemp(join(tmpdir(), "inertia-backend-profile-"));
  temporaryDirectories.push(directory);
  return new RuntimeStore(join(directory, "runtime.sqlite"), directory);
}

function draft(overrides: Partial<ModelBackendProfileDraft> = {}): ModelBackendProfileDraft {
  return {
    displayName: "Team gateway",
    harnessId: "claude-agent-sdk",
    protocol: "anthropic-messages",
    authenticationMode: "api-key",
    preset: "custom",
    baseUrl: "https://gateway.example.test/v1",
    allowInsecureLocalhost: false,
    models: [
      {
        id: "primary-model",
        displayName: "Primary model with a deliberately long readable label",
        contextWindowTokens: 200_000,
        reasoningOptions: [],
        capabilities: [],
      },
      {
        id: "secondary-model-with-a-deliberately-long-identifier",
        displayName: "Secondary model",
        contextWindowTokens: null,
        reasoningOptions: [],
        capabilities: [],
      },
    ],
    routing: {
      mode: "advanced",
      primaryModelId: "primary-model",
      tierModels: {
        fable: "secondary-model-with-a-deliberately-long-identifier",
        opus: "primary-model",
        sonnet: "primary-model",
        haiku: "secondary-model-with-a-deliberately-long-identifier",
      },
      subagentModelId: "secondary-model-with-a-deliberately-long-identifier",
    },
    capabilityHints: [],
    ...overrides,
  };
}

function persistedCredentialProfile(): PersistedModelBackendProfile {
  const timestamp = "2026-07-25T08:00:00.000Z";
  return persistedModelBackendProfileSchema.parse({
    id: "custom:generation-test",
    displayName: "Credential gateway",
    harnessId: "claude-agent-sdk",
    protocol: "anthropic-messages",
    authenticationMode: "api-key",
    source: "custom",
    enabled: true,
    configurationRevision: 7,
    endpointIdentity: backendEndpointIdentity("https://credential.example.test/v1"),
    preset: "custom",
    baseUrl: "https://credential.example.test/v1",
    allowInsecureLocalhost: false,
    credentialGeneration: "generation:old",
    models: [{
      id: "credential-model",
      displayName: "Credential model",
      contextWindowTokens: null,
      reasoningOptions: [],
      capabilities: [],
    }],
    routing: { mode: "simple", primaryModelId: "credential-model" },
    capabilityHints: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function nativeProvider(): ProviderInfo {
  return {
    id: "codex",
    label: "Codex",
    command: "codex",
    available: true,
    version: "1.0.0",
    executable: "/opt/bin/codex",
    installState: "installed",
    authState: "authenticated",
    canRun: true,
    statusMessage: "Connected",
    models: [{
      id: "gpt-authoritative",
      label: "GPT Authoritative",
      description: "Authoritative native catalog model",
      isDefault: true,
      inputModalities: ["text"],
      reasoningOptions: [{
        value: "high",
        label: "High",
        description: "Deep reasoning",
      }],
      defaultReasoningEffort: "high",
      fastMode: {
        providerValue: "priority",
        label: "Fast",
        description: "Faster responses with increased usage.",
        isDefault: false,
      },
    }],
    rateLimits: [],
    metadataState: {
      models: {
        freshness: "fresh",
        provenance: "provider",
        updatedAt: "2026-08-01T08:00:00.000Z",
        lastAttemptedAt: "2026-08-01T08:00:00.000Z",
        refreshing: false,
      },
      rateLimits: {
        freshness: "unavailable",
        provenance: null,
        updatedAt: null,
        lastAttemptedAt: null,
        refreshing: false,
      },
    },
  };
}

function compatibleProbe(
  profile: PersistedModelBackendProfile,
) {
  const checkedAt = "2026-08-01T09:00:00.000Z";
  return {
    profileId: profile.id,
    backendConfigurationRevision: profile.configurationRevision,
    endpointIdentity: profile.endpointIdentity,
    protocol: profile.protocol,
    modelId: profile.models[0]!.id,
    compatibility: "protocol-compatible" as const,
    protocolVerified: true,
    modelVerified: true,
    capabilities: MODEL_CAPABILITY_IDS.map((id) => ({
      id,
      state: "verified" as const,
      provenance: "probe" as const,
      detail: null,
      checkedAt,
    })),
    contextWindow: {
      tokens: 200_000,
      state: "verified" as const,
      provenance: "probe" as const,
      detail: null,
      checkedAt,
    },
    failure: null,
    checkedAt,
    authority: backendProbeTestAuthority(checkedAt),
  };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })),
  );
});

describe("model backend profile controller", () => {
  it("preserves recovery guidance when an external backend's harness is blocked", async () => {
    const runtimeStore = await store();
    try {
      const profile = runtimeStore.saveModelBackendProfile(persistedCredentialProfile()).profile;
      const controller = BackendProfileController.open({ store: runtimeStore });
      const message = "Provider update recovery requires attention. Restart Inertia to retry recovery.";
      await expect(controller.readiness(modelSelectionForBackendProfile(profile, "credential-model"), {
        ...nativeProvider(), id: "claude", installState: "recovery-required",
        available: false, canRun: false, executable: null, statusMessage: message,
      })).resolves.toEqual({ ready: false, message });
    } finally {
      runtimeStore.close();
    }
  });
  it("refuses an external backend whose harness is older than Inertia supports", async () => {
    const runtimeStore = await store();
    try {
      const profile = runtimeStore.saveModelBackendProfile(persistedCredentialProfile()).profile;
      const controller = BackendProfileController.open({ store: runtimeStore });
      const message = "Claude Code 2.1.150 is installed. Inertia needs 2.1.309 or newer because older versions ignore the restrictions Inertia sets and can write outside the project. Update Claude Code and refresh.";
      await expect(controller.readiness(modelSelectionForBackendProfile(profile, "credential-model"), {
        ...nativeProvider(), id: "claude", installState: "installed", available: true,
        executable: "/opt/bin/claude", version: "2.1.150", authState: "unknown", canRun: false,
        updateRequired: { installedVersion: "2.1.150", minimumVersion: "2.1.309" },
        statusMessage: message,
      })).resolves.toEqual({ ready: false, message });
    } finally {
      runtimeStore.close();
    }
  });
  it("reads credential status without mutating a recovery-blocked harness", async () => {
    const runtimeStore = await store();
    try {
      const profile = runtimeStore.saveModelBackendProfile(persistedCredentialProfile()).profile;
      const status = vi.fn(async () => ({ hasSecret: false, credentialGeneration: "generation:new" }));
      const controller = BackendProfileController.open({
        store: runtimeStore,
        credentials: { resolve: async () => null, status, forget: async () => true },
      });
      controller.attachProviderMutationGuard((providerId) => providerId === "claude");
      await controller.initialize(new Set(["claude"]));
      expect(status).toHaveBeenCalled();
      expect(controller.profiles([]).find(({ id }) => id === profile.id)?.authState).toBe("missing");
      expect(runtimeStore.modelBackendProfile(profile.id).profile).toEqual(profile);
    } finally {
      runtimeStore.close();
    }
  });
  it("defers startup credential reconciliation until maintenance is recovered", async () => {
    const runtimeStore = await store();
    const profile = runtimeStore.saveModelBackendProfile(
      persistedCredentialProfile(),
    ).profile;
    const status = vi.fn(async () => ({
      hasSecret: true,
      credentialGeneration: "generation:new",
    }));
    const controller = BackendProfileController.open({
      store: runtimeStore,
      credentials: {
        resolve: async () => "credential-value",
        status,
        forget: async () => true,
      },
    });

    expect(status).not.toHaveBeenCalled();
    controller.attachProviderMutationGuard(() => true);
    await expect(controller.initialize()).rejects.toThrow(
      "cannot change while maintenance owns it",
    );
    expect(status).not.toHaveBeenCalled();
    expect(runtimeStore.modelBackendProfile(profile.id).profile).toMatchObject({
      credentialGeneration: "generation:old",
      configurationRevision: 7,
      enabled: true,
    });
    runtimeStore.close();
  });

  it("revalidates the provider maintenance guard after credential I/O", async () => {
    const runtimeStore = await store();
    let releaseStatus!: (status: {
      hasSecret: boolean;
      credentialGeneration: string;
    }) => void;
    const credentials: BackendCredentialBroker = {
      resolve: async () => "credential-value",
      status: async () => await new Promise((resolve) => {
        releaseStatus = resolve;
      }),
      forget: async () => true,
    };
    const controller = await BackendProfileController.create({
      store: runtimeStore,
      credentials,
    });
    let maintenanceBlocked = false;
    controller.attachProviderMutationGuard((providerId) =>
      providerId === "claude" && maintenanceBlocked);
    const profile = await controller.createProfile(draft({
      authenticationMode: "api-key",
    }));

    const reconciliation = controller.reconcileCredentialRevision(
      profile.id,
      "generation:new",
    );
    maintenanceBlocked = true;
    releaseStatus({
      hasSecret: true,
      credentialGeneration: "generation:new",
    });

    await expect(reconciliation).rejects.toThrow(
      "cannot change while maintenance owns it",
    );
    expect(runtimeStore.modelBackendProfile(profile.id).profile)
      .toMatchObject({ credentialGeneration: null, configurationRevision: 1 });
    runtimeStore.close();
  });

  it("publishes and validates the built-in Antigravity backend without a stored row", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const antigravity: ProviderInfo = {
      ...nativeProvider(),
      id: "antigravity",
      label: "Antigravity",
      command: "agy",
      executable: "/opt/bin/agy",
      authState: "unknown",
      models: [],
    };

    expect(controller.profiles([antigravity])).toContainEqual(expect.objectContaining({
      id: "builtin:antigravity",
      displayName: "Google Antigravity",
      harnessId: "antigravity-acp",
      protocol: "antigravity-managed",
    }));
    expect(controller.detail("builtin:antigravity")).toMatchObject({
      id: "builtin:antigravity",
      harnessId: "antigravity-acp",
    });
    expect(controller.validateSelection(
      providerNativeModelSelection({ providerId: "antigravity" }),
      { allowUnavailableNativeCatalog: true },
    )).toMatchObject({
      harnessId: "antigravity-acp",
      backendProfileId: "builtin:antigravity",
    });
    runtimeStore.close();
  });

  it("validates only catalogued Antigravity routes without inventing model capabilities", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const provider: ProviderInfo = {
      ...nativeProvider(),
      id: "antigravity",
      label: "Antigravity",
      command: "agy",
      models: parseAntigravityModels("gemini-test-high  Gemini Test (High)"),
    };
    const profile = controller.profiles([provider]).find(({ id }) => id === "builtin:antigravity");
    expect(profile?.models).toContainEqual(expect.objectContaining({ id: "gemini-test-high", contextWindowTokens: null, reasoningOptions: [] }));
    const selection = providerNativeModelSelection({ providerId: "antigravity", modelId: "gemini-test-high" });
    expect(controller.validateSelection(selection)).toMatchObject({ modelId: "gemini-test-high", reasoningEffort: null, contextWindowOverride: null });
    expect(() => controller.validateSelection({ ...selection, modelId: "unlisted-model" })).toThrow("no longer offered");
    expect(() => controller.validateSelection({ ...selection, reasoningEffort: "high" })).toThrow();
    expect(() => controller.validateSelection({ ...selection, providerOptions: { fastMode: "fast" } })).toThrow();
    runtimeStore.close();
  });

  it("validates a Pi chat's native selection from Pi's own configuration", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const pi: ProviderInfo = {
      ...nativeProvider(),
      id: "pi",
      label: "Pi",
      command: "pi",
      models: [{ id: "anthropic/claude-test", label: "Claude Test", description: "", isDefault: true, inputModalities: ["text"],
        reasoningOptions: [], defaultReasoningEffort: "" }],
    };
    expect(controller.profiles([pi]).map(({ id }) => id)).toContain("builtin:pi");
    const selection = providerNativeModelSelection({ providerId: "pi", modelId: "anthropic/claude-test" });
    expect(controller.validateSelection(selection)).toMatchObject({
      harnessId: "pi-rpc",
      backendProfileId: "builtin:pi",
      modelId: "anthropic/claude-test",
    });
    expect(controller.detail("builtin:pi")).toMatchObject({ id: "builtin:pi", protocol: "pi-native" });
    runtimeStore.close();
  });

  it("checks a concrete Cursor SDK model against its own discovery even without Cursor ACP", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const providers = ProviderManager.createForTests({});
    const selection = {
      ...providerNativeModelSelection({ providerId: "cursor", modelId: "sdk-test" }),
      harnessId: "cursor-sdk",
    };
    try {
      controller.attachProviderManager(providers);
      expect(() => controller.validateSelection(selection)).toThrow(/Cursor SDK/u);
      const resolve = vi.spyOn(providers, "resolveModelRoute").mockImplementation((input) => {
        if (input.modelId !== selection.modelId) throw new Error("Missing model");
        return resolveNativeModelRoute(input);
      });
      expect(controller.validateSelection({ ...selection, alias: "Untrusted", contextWindowOverride: 250_000 })).toEqual(selection);
      expect(await controller.readiness(selection, undefined)).toMatchObject({ ready: true });
      for (const invalid of [
        { modelId: "provider-default" }, { modelId: "default" }, { modelId: "missing" },
        { backendProfileId: "builtin:codex" }, { backendConfigurationRevision: selection.backendConfigurationRevision + 1 },
        { reasoningEffort: "high" }, { providerOptions: { fastMode: true } },
      ]) {
        expect(() => controller.validateSelection({ ...selection, ...invalid })).toThrow();
      }
      resolve.mockRestore();
      expect(await controller.readiness(selection, undefined)).toMatchObject({ ready: false });
      expect(() => controller.validateSelection(selection)).toThrow(/Cursor SDK/u);
    } finally {
      await providers.disposeAll();
      runtimeStore.close();
    }
  });

  it("classifies every canonical provider backend as native", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const providers: readonly ProviderId[] = [
      "codex",
      "claude",
      "cursor",
      "kimi",
      "opencode",
      "antigravity",
      "grok",
      "pi",
    ];

    for (const providerId of providers) {
      expect(controller.isExternalSelection(providerNativeModelSelection({ providerId })))
        .toBe(false);
      expect(controller.profiles([]).map(({ id }) => id)).toContain(providerNativeModelSelection({ providerId }).backendProfileId);
    }
    expect(controller.isExternalSelection(modelSelectionForBackendProfile(
      persistedCredentialProfile(),
      "credential-model",
    ))).toBe(true);
    runtimeStore.close();
  });

  it("canonicalizes native model metadata and rejects unsupported reasoning", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    controller.profiles([nativeProvider()]);
    const submitted = {
      ...providerNativeModelSelection({
        providerId: "codex",
        modelId: "gpt-authoritative",
        reasoningEffort: "high",
      }),
      alias: "Forged alias",
      contextWindowOverride: 99_000_000,
      capabilities: [{
        id: "images" as const,
        state: "verified" as const,
        provenance: "user" as const,
        detail: "Forged renderer capability",
      }],
    };

    expect(controller.validateSelection(submitted)).toEqual({
      ...providerNativeModelSelection({
        providerId: "codex",
        modelId: "gpt-authoritative",
        alias: "GPT Authoritative",
        reasoningEffort: "high",
      }),
      alias: "GPT Authoritative",
    });
    expect(() => controller.validateSelection({
      ...submitted,
      reasoningEffort: "unsupported",
    })).toThrow("not supported");
    runtimeStore.close();
  });

  it("uses a known stale native route but requires refresh before trusting an unknown one", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const concrete = providerNativeModelSelection({
      providerId: "codex",
      modelId: "gpt-authoritative",
      reasoningEffort: "high",
    });
    const stale = nativeProvider();
    stale.metadataState.models.freshness = "stale";
    controller.profiles([stale]);

    expect(controller.validateSelection(concrete)).toMatchObject({
      modelId: "gpt-authoritative",
      alias: "GPT Authoritative",
      reasoningEffort: "high",
    });
    expect(controller.validateSelection(concrete, {
      allowUnavailableNativeCatalog: true,
    })).toMatchObject({
      modelId: "gpt-authoritative",
      alias: "GPT Authoritative",
      reasoningEffort: "high",
    });
    expect(controller.validateSelection(providerNativeModelSelection({
      providerId: "codex",
      modelId: "provider-default",
    })).modelId).toBe("provider-default");

    const staleWithoutModel = nativeProvider();
    staleWithoutModel.models = [];
    staleWithoutModel.metadataState.models.freshness = "stale";
    controller.profiles([staleWithoutModel]);
    expect(() => controller.validateSelection(concrete))
      .toThrow("Refresh provider models");

    const freshWithoutModel = nativeProvider();
    freshWithoutModel.models = [];
    controller.profiles([freshWithoutModel]);
    expect(() => controller.validateSelection(concrete))
      .toThrow("no longer offered");
    runtimeStore.close();
  });

  it("accepts only the exact Fast mode value advertised by a native model", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    controller.profiles([nativeProvider()]);
    const fast = providerNativeModelSelection({
      providerId: "codex",
      modelId: "gpt-authoritative",
      reasoningEffort: "high",
      providerOptions: { fastMode: "priority" },
    });

    expect(controller.validateSelection(fast).providerOptions).toEqual({
      fastMode: "priority",
    });
    expect(controller.supportsNativeFastModeControl(fast)).toBe(true);
    expect(() => controller.validateSelection({
      ...fast,
      providerOptions: { fastMode: "fast" },
    })).toThrow("does not currently advertise Fast mode");
    expect(() => controller.validateSelection({
      ...fast,
      providerOptions: { fastMode: "priority", temperature: 0 },
    })).toThrow("native provider options are invalid");

    const malformed = nativeProvider();
    malformed.models[0]!.fastMode!.providerValue = "turbo";
    controller.profiles([malformed]);
    expect(() => controller.validateSelection({
      ...fast,
      providerOptions: { fastMode: "turbo" },
    })).toThrow("does not currently advertise Fast mode");

    const defaultFast = nativeProvider();
    defaultFast.models[0]!.fastMode!.isDefault = true;
    controller.profiles([defaultFast]);
    expect(controller.validateSelection(fast).providerOptions).toEqual({
      fastMode: "priority",
    });
    expect(controller.validateSelection({
      ...fast,
      providerOptions: {},
    }).providerOptions).toEqual({});

    const unsupported = nativeProvider();
    unsupported.models[0]!.fastMode = null;
    controller.profiles([unsupported]);
    expect(controller.supportsNativeFastModeControl(fast)).toBe(false);
    expect(() => controller.validateSelection(fast)).toThrow(
      "does not currently advertise Fast mode",
    );
    runtimeStore.close();
  });

  it("keeps historical display labels valid while canonicalizing external metadata", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const created = await controller.createProfile(draft({
      models: [{
        id: "primary-model",
        displayName: "Authoritative model",
        contextWindowTokens: 200_000,
        reasoningOptions: [{
          value: "high",
          label: "High",
          description: "Deep reasoning",
        }],
        capabilities: [{
          id: "reasoning",
          state: "user-declared",
          provenance: "user",
          detail: "Configured by the user",
        }],
      }],
      routing: { mode: "simple", primaryModelId: "primary-model" },
    }));
    const beforeRename = runtimeStore.modelBackendProfile(created.id).profile;
    const historical = modelSelectionForBackendProfile(
      beforeRename,
      "primary-model",
      "high",
    );
    await updateProfile(controller, created.id, {
      displayName: "Renamed team gateway",
    });

    const canonical = controller.validateSelection({
      ...historical,
      alias: "Forged alias",
      contextWindowOverride: 99_000_000,
      capabilities: [{
        id: "images",
        state: "verified",
        provenance: "user",
        detail: "Forged renderer capability",
      }],
    });
    expect(canonical).toMatchObject({
      backendProfileId: created.id,
      backendProfileDisplayName: "Renamed team gateway",
      backendConfigurationRevision: historical.backendConfigurationRevision,
      modelId: "primary-model",
      alias: "Authoritative model",
      reasoningEffort: "high",
      contextWindowOverride: 200_000,
      capabilities: [{
        id: "reasoning",
        state: "user-declared",
        provenance: "user",
        detail: "Configured by the user",
      }],
      providerOptions: {},
    });
    runtimeStore.close();
  });

  it("rejects unsupported external reasoning and provider options", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const created = await controller.createProfile(draft());
    const profile = runtimeStore.modelBackendProfile(created.id).profile;
    const selection = modelSelectionForBackendProfile(
      profile,
      "primary-model",
    );

    expect(() => controller.validateSelection({
      ...selection,
      reasoningEffort: "renderer-invented",
    })).toThrow("does not expose reasoning choices");
    expect(() => controller.validateSelection({
      ...selection,
      providerOptions: { temperature: 2 },
    })).toThrow("does not support provider options");
    runtimeStore.close();
  });

  it("keeps full endpoint URLs in scoped details rather than shell profiles", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const detail = await controller.createProfile(draft());
    const shell = controller.profiles([]).find(({ id }) => id === detail.id);

    expect(detail.baseUrl).toBe("https://gateway.example.test");
    expect(shell?.endpointHost).toBe("gateway.example.test");
    expect(shell).not.toHaveProperty("baseUrl");
    expect(JSON.stringify(shell)).not.toContain("https://gateway.example.test");
    runtimeStore.close();
  });

  it("invalidates execution revisions and defaults but not display-only edits", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    const created = await controller.createProfile(draft());
    const enabled = runtimeStore.saveModelBackendProfile({
      ...runtimeStore.modelBackendProfile(created.id).profile,
      enabled: true,
    }).profile;
    runtimeStore.saveModelBackendDefault(
      null,
      modelSelectionForBackendProfile(enabled, "primary-model"),
    );
    runtimeStore.recordModelBackendProbe(
      created.id,
      compatibleProbe(enabled),
    );

    const renamed = await updateProfile(controller, created.id, {
      displayName: "Renamed team gateway",
    });
    expect(renamed.configurationRevision).toBe(1);
    expect(renamed.enabled).toBe(true);
    expect(runtimeStore.modelBackendProfile(created.id).latestProbe)
      .not.toBeNull();
    expect(runtimeStore.listModelBackendDefaults()).toHaveLength(1);

    const unchanged = await updateProfile(controller, created.id, {
      models: renamed.models.map(({
        compatibility: _compatibility,
        latestProbe: _latestProbe,
        ...model
      }) => model),
    });
    expect(unchanged.configurationRevision).toBe(1);
    expect(unchanged.enabled).toBe(true);
    expect(runtimeStore.modelBackendProfile(created.id).latestProbe)
      .not.toBeNull();
    expect(runtimeStore.listModelBackendDefaults()).toHaveLength(1);

    const changed = await updateProfile(controller, created.id, {
      baseUrl: "https://replacement.example.test/v1/",
    });
    expect(changed.configurationRevision).toBe(2);
    expect(changed.enabled).toBe(false);
    expect(changed.baseUrl).toBe("https://replacement.example.test");
    expect(runtimeStore.modelBackendProfile(created.id).latestProbe).toBeNull();
    expect(runtimeStore.listModelBackendDefaults()).toEqual([]);
    runtimeStore.close();
  });

  it("reconciles secure-vault generation changes without retiring chats", async () => {
    const runtimeStore = await store();
    const profile = runtimeStore.saveModelBackendProfile(
      persistedCredentialProfile(),
    ).profile;
    runtimeStore.saveModelBackendDefault(
      null,
      modelSelectionForBackendProfile(profile, "credential-model"),
    );
    const credentials: BackendCredentialBroker = {
      resolve: async () => "credential-value",
      status: async () => ({
        hasSecret: true,
        credentialGeneration: "generation:new",
      }),
      forget: async () => true,
    };

    runtimeStore.recordModelBackendProbe(profile.id, {
      ...compatibleProbe(profile),
      modelId: "credential-model",
    });

    await BackendProfileController.create({ store: runtimeStore, credentials });
    const reconciled = runtimeStore.modelBackendProfile(profile.id);
    expect(reconciled.profile).toMatchObject({
      enabled: true,
      credentialGeneration: "generation:new",
      configurationRevision: 7,
    });
    expect(reconciled.latestProbe).toMatchObject({ modelId: "credential-model" });
    expect(reconciled.probeRenewalRequestedAt).toEqual(expect.any(String));
    expect(runtimeStore.listModelBackendDefaults()).toHaveLength(1);
    runtimeStore.close();
  });

  it("allows explicit IPv6 localhost HTTP without widening the exception", async () => {
    const runtimeStore = await store();
    const controller = await BackendProfileController.create({ store: runtimeStore });
    await expect(controller.createProfile(draft({
      baseUrl: "http://[::1]:11434/v1",
      allowInsecureLocalhost: true,
    }))).resolves.toMatchObject({
      baseUrl: "http://[::1]:11434",
    });
    await expect(controller.createProfile(draft({
      baseUrl: "http://10.0.0.8:11434/v1",
      allowInsecureLocalhost: true,
    }))).rejects.toThrow("except explicit localhost HTTP");
    await expect(controller.createProfile(draft({
      baseUrl: "http://localhost.example.test/v1",
      allowInsecureLocalhost: true,
    }))).rejects.toThrow("except explicit localhost HTTP");
    runtimeStore.close();
  });

  it("forgets deleted credentials while preserving safe historical turn identity", async () => {
    const runtimeStore = await store();
    const directory = temporaryDirectories.at(-1)!;
    const profile = runtimeStore.saveModelBackendProfile(
      persistedCredentialProfile(),
    ).profile;
    const selection = modelSelectionForBackendProfile(
      profile,
      "credential-model",
    );
    const project = runtimeStore.createProject("Historical project", directory);
    const conversation = runtimeStore.createConversation(
      project.id,
      "Historical credential-backed turn",
      { modelSelection: selection },
    );
    const queued = runtimeStore.beginAgentTurn({
      id: "turn-deleted-backend",
      conversationId: conversation.id,
      runId: "run-deleted-backend",
      content: "Keep this historical request.",
      providerId: "claude",
      modelSelection: selection,
      continuationIdentity: continuationIdentityForSelection(
        selection,
        profile.endpointIdentity,
        true,
      ),
      reasoningEffort: selection.reasoningEffort ?? "",
      interactionMode: "build",
      accessMode: "supervised",
      providerSessionBefore: null,
      usageAtStart: null,
      configurationRevision: selection.backendConfigurationRevision,
      association: "authoritative",
    });
    const forget = vi.fn(async (_reference: string) => true);
    const credentials: BackendCredentialBroker = {
      resolve: async () => "credential-secret-that-must-not-persist",
      status: async () => ({
        hasSecret: true,
        credentialGeneration: "generation:old",
      }),
      forget,
    };
    const controller = await BackendProfileController.create({
      store: runtimeStore,
      credentials,
    });

    await controller.deleteProfile(profile.id);
    expect(() => runtimeStore.modelBackendProfile(profile.id)).toThrow();
    expect(forget).toHaveBeenCalledTimes(1);
    expect(forget.mock.calls[0]?.[0]).toMatch(/^secret:backend:[a-f0-9]{64}$/u);
    expect(runtimeStore.agentTurn(queued.turn.id).modelSelection).toMatchObject({
      backendProfileId: profile.id,
      backendProfileDisplayName: "Credential gateway",
      modelId: "credential-model",
      backendConfigurationRevision: 7,
    });
    runtimeStore.close();

    const reopened = new RuntimeStore(join(directory, "runtime.sqlite"), directory);
    const historical = reopened.agentTurn(queued.turn.id);
    expect(historical.modelSelection).toMatchObject({
      backendProfileId: profile.id,
      backendProfileDisplayName: "Credential gateway",
      modelId: "credential-model",
    });
    expect(JSON.stringify({
      turn: historical,
      detail: reopened.conversationDetail(conversation.id),
    })).not.toContain("credential-secret-that-must-not-persist");
    reopened.close();
  });
});

async function updateProfile(
  controller: import("../../src/server/runtime/backends/backend-profile-controller").BackendProfileController,
  profileId: string,
  updateInput: unknown,
) {
  return (await controller.updateProfileWithOutcome(profileId, updateInput)).profile;
}
