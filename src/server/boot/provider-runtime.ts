import { join } from "node:path";
import { ProviderManager } from "../providers";
import { providerCleanupIncident } from "../provider/run-cleanup-settlement";
import type { RuntimeOptions } from "../runtime-types";
import type { RuntimeBootState, RuntimePersistence } from "./boot-state";
import type { StartupStage } from "./startup";
import type { AdmissionStage } from "./admission";
import type { StorageStage } from "./store";
import type { ServicesStage } from "./workspace-services";

export function createProviderRuntime(
  options: RuntimeOptions,
  boot: RuntimeBootState,
  stages: {
    startup: StartupStage;
    admission: AdmissionStage;
    storage: StorageStage;
    persistence: RuntimePersistence;
    services: ServicesStage;
  },
) {
  const { startupRecovery, dataDirectory, runtimeSafetyLock } = stages.startup;
  const { runtimeLifetimeAbort, commandIncidents } = stages.admission;
  const { store } = stages.storage;
  const { providerMaintenanceJournal } = stages.persistence;
  const {
    providerInstallationLeases, metadataCache, savedSettings, backendProfileController,
  } = stages.services;
  boot.recoveryBlockedProviders = new Set(providerMaintenanceJournal.pending().map(
    (record) => record.installationIdentity.providerId,
  ));
  const providers = ProviderManager.createProduction({
    dataDirectory,
    cursorSdk: { stateRoot: join(dataDirectory, "providers"), credentials: options.backendCredentials },
    providerRecoveryPending: (providerId) => boot.recoveryBlockedProviders.has(providerId),
    metadataCache,
    installationLeases: providerInstallationLeases,
    lifetimeSignal: runtimeLifetimeAbort.signal,
    conversationProviderGate: (conversationId, providerId) => store.assertConversationProvider(conversationId, providerId),
    onRunCleanupUnconfirmed: (identity, reason) => commandIncidents.report(providerCleanupIncident(identity, reason)),
    onRunCleanupConfirmedLate: (identity) => {
      boot.isolatedRuns?.providerCleanupConfirmedLate(identity);
      boot.turns?.providerCleanupConfirmedLate(identity);
    },
    commands: options.codexBinaryPath
      ? { codex: options.codexBinaryPath }
      : savedSettings.codexBinaryPath
        ? { codex: savedSettings.codexBinaryPath }
        : undefined,
    ...backendProfileController.providerManagerOptions(),
  }, options.agentHarnessRegistry);
  backendProfileController.attachProviderManager(providers);
  const maintenanceCleanupAuthorities = !runtimeSafetyLock
    && options.enableProviders !== false
    ? new Set([
        ...startupRecovery.confirmedGenerations,
        ...startupRecovery.manuallyRetiredGenerations,
        ...startupRecovery.authorizedModernGenerationIds,
      ])
    : new Set<string>();
  return { providers, maintenanceCleanupAuthorities };
}

export type ProviderRuntimeStage = ReturnType<typeof createProviderRuntime>;
