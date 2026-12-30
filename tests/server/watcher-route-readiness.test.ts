import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { backendEndpointIdentity } from "../../src/shared/backend-endpoint-identity";
import {
  modelSelectionForBackendProfile,
  persistedModelBackendProfileSchema,
} from "../../src/shared/backend-profile-settings";
import type { ModelSelection, ProviderInfo } from "../../src/shared/contracts";
import { CURSOR_SDK_VERSION } from "../../src/shared/cursor-sdk-auth";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import { RuntimeStore } from "../../src/server/database";
import { ProviderManager } from "../../src/server/providers";
import * as sdkInstallation from "../../src/server/provider/cursor-sdk-installation";
import * as sdkService from "../../src/server/provider/cursor-sdk-service";
import { providerInstallationIdentity } from "../../src/server/provider/installation-lease";
import { providerCapabilityManifest } from "../../src/server/provider/capability-manifest";
import { providerInstallationVerifier } from "../../src/server/provider/provider-info-refresh";
import { BackendProfileController } from "../../src/server/runtime/backends/backend-profile-controller";
import { watcherRouteReadiness } from "../../src/server/runtime/watcher/watcher-route";
import type { TurnProviderRuntime } from "../../src/server/runtime/turns/turn-controller-types";
import { cleanupWatcherFixtures, createWatcherFixture, WATCHER_TEST_PROVIDERS } from "../support/watcher-runtime-fixture";

const MESSAGE = "Claude Code 2.1.150 is installed. Inertia needs 2.1.309 or newer because older versions ignore the restrictions Inertia sets and can write outside the project. Update Claude Code and refresh.";
const directories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupWatcherFixtures();
  await Promise.all(directories.splice(0).map(async (directory) => await rm(directory, { recursive: true, force: true })));
});

function outdatedClaude(): ProviderInfo {
  const metadata = {
    freshness: "unavailable" as const,
    provenance: null,
    updatedAt: null,
    lastAttemptedAt: null,
    refreshing: false,
  };
  return {
    id: "claude",
    label: "Claude",
    command: "claude",
    available: true,
    version: "2.1.150",
    executable: "/opt/bin/claude",
    installState: "installed",
    authState: "unknown",
    canRun: false,
    updateRequired: { installedVersion: "2.1.150", minimumVersion: "2.1.309" },
    statusMessage: MESSAGE,
    models: [],
    rateLimits: [],
    metadataState: { models: metadata, rateLimits: metadata },
  };
}

function apiKeyProfile() {
  const timestamp = "2026-10-26T08:00:00.000Z";
  return persistedModelBackendProfileSchema.parse({
    id: "custom:watcher-floor",
    displayName: "Anthropic API key",
    harnessId: "claude-agent-sdk",
    protocol: "anthropic-messages",
    authenticationMode: "api-key",
    source: "custom",
    enabled: true,
    configurationRevision: 1,
    endpointIdentity: backendEndpointIdentity("https://gateway.example.test/v1"),
    preset: "custom",
    baseUrl: "https://gateway.example.test/v1",
    allowInsecureLocalhost: false,
    credentialGeneration: "generation:watcher",
    models: [{
      id: "watcher-model",
      displayName: "Watcher model",
      contextWindowTokens: null,
      reasoningOptions: [],
      capabilities: [],
    }],
    routing: { mode: "simple", primaryModelId: "watcher-model" },
    capabilityHints: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

describe("watcher route readiness", () => {
  it("recovers a Cursor SDK watcher and delivers a queued note without a Cursor CLI installation", async () => {
    const selection = { ...providerNativeModelSelection({ providerId: "cursor", modelId: "sdk-test" }), harnessId: "cursor-sdk" };
    const node = "/fixture/node";
    const identity = providerInstallationIdentity({
      providerId: "cursor", executable: node, installationRootIdentity: null, packageIdentity: "@cursor/sdk",
      version: CURSOR_SDK_VERSION, directFileIdentity: "sdk-test", replacementBoundaryIdentity: "sdk-test",
    });
    vi.spyOn(sdkInstallation, "inspectCursorSdkInstallation").mockReturnValue({
      node, identity, fingerprint: identity.fingerprint,
      evidence: { executable: node, version: CURSOR_SDK_VERSION, harnessId: "cursor-sdk",
        manifestDigest: providerCapabilityManifest("cursor-sdk")!.digest, installationFingerprint: identity.fingerprint },
    });
    vi.spyOn(sdkService, "cursorSdkStatus").mockResolvedValue({ available: true, hasCredential: true, sdkVersion: CURSOR_SDK_VERSION });
    const models = vi.spyOn(sdkService, "cursorSdkModels").mockResolvedValue([{ id: "sdk-test", displayName: "SDK Test" }]);
    const providers = ProviderManager.createForTests({ cursorSdk: { stateRoot: "/fixture",
      credentials: { resolve: async () => null, status: async () => ({ hasSecret: true, credentialGeneration: "generation" }) } } });
    const f = await createWatcherFixture({
      watchedSelection: selection,
      providerInfo: () => WATCHER_TEST_PROVIDERS.map((provider) => provider.id === "cursor" ? { ...provider, canRun: false } : provider),
      backendProfiles: (store) => {
        const controller = BackendProfileController.open({ store });
        controller.attachProviderManager(providers);
        return controller;
      },
    });
    try {
      f.provider.resolveModelRoute = providers.resolveModelRoute.bind(providers);
      const refresh = vi.fn(async () => undefined);
      f.interaction.verifyProviderInstallation = providerInstallationVerifier(providers, refresh);
      const signal = new AbortController().signal;
      await providers.cursorSdkStatus(signal);
      await providers.cursorSdkModels(signal);
      const link = await f.attach({ modelSelection: selection, delivery: "auto" });
      await f.startWatchedTurn();
      providers.invalidateInstallationEvidence("cursor");
      f.restartRuntime().resume();
      await f.command("watcher.wake", { linkId: link.id });
      await f.advance(2100);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      expect(f.provider.input(link.watcherConversationId)).toMatchObject({ harnessId: "cursor-sdk", readOnlyProfile: "watcher" });
      await f.finishTurn(link.watcherConversationId, "A new edge case needs a test.");
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(1);
      providers.invalidateInstallationEvidence("cursor");
      await f.finishTurn(f.watched.id, "Done.");
      await vi.waitFor(() => expect(f.provider.runs.has(f.watched.id)).toBe(true));
      expect(f.provider.input(f.watched.id)).toMatchObject({ harnessId: "cursor-sdk", prompt: expect.stringContaining("A new edge case") });
      expect(refresh).not.toHaveBeenCalled();
      expect(models).toHaveBeenCalledTimes(3);
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(0);
    } finally {
      await f.close();
      await providers.disposeAll();
    }
  });

  it("refuses an API-key watcher on a Claude Code below Inertia's minimum version with the discovery reason", async () => {
    const directory = await mkdtemp(join(tmpdir(), "inertia-watcher-floor-"));
    directories.push(directory);
    const store = new RuntimeStore(join(directory, "runtime.sqlite"), directory);
    try {
      const profile = store.saveModelBackendProfile(apiKeyProfile()).profile;
      const backendProfiles = BackendProfileController.open({ store });
      await expect(watcherRouteReadiness({
        backendProfiles,
        providers: {
          resolveModelRoute: (selection: ModelSelection) => ({
            providerId: "claude",
            harnessId: selection.harnessId,
          }) as ReturnType<TurnProviderRuntime["resolveModelRoute"]>,
        },
        providerInfo: () => [outdatedClaude()],
      }, modelSelectionForBackendProfile(profile, "watcher-model"))).resolves.toEqual({ ready: false, message: MESSAGE });
    } finally {
      store.close();
    }
  });
});
