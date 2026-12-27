import type { ProviderInfo, ProviderMaintenanceProviderId } from "../../shared/contracts";
import type { ProviderMetadata } from "../provider/metadata";
import { createRateLimitChangeSignal } from "../runtime/provider-usage-refresh";
import { ProviderMaintenanceController } from "../provider/maintenance-controller";
import type { ProviderMaintenanceTarget } from "../provider/maintenance-capabilities";
import { createProviderInfoRefresh } from "../provider/provider-info-refresh";
import type { RuntimeOptions } from "../runtime-types";
import type { RuntimeBootState, RuntimePersistence, ProviderMaintenanceRecovery } from "./boot-state";
import type { StartupStage } from "./startup";
import type { AdmissionStage } from "./admission";
import type { ServicesStage } from "./workspace-services";
import type { ProviderRuntimeStage } from "./provider-runtime";
import type { SnapshotsStage } from "./snapshots";

export function createProviderMaintenance(
  options: RuntimeOptions,
  boot: RuntimeBootState,
  stages: {
    startup: StartupStage;
    admission: AdmissionStage;
    persistence: RuntimePersistence;
    services: ServicesStage;
    providerRuntime: ProviderRuntimeStage;
    providerMaintenanceRecovery: ProviderMaintenanceRecovery;
    snapshots: SnapshotsStage;
  },
) {
  const { dataDirectory } = stages.startup;
  const { runtimeLifetimeAbort, trackRuntimeOperation, commandIncidents } = stages.admission;
  const { providerMaintenanceJournal } = stages.persistence;
  const { testOnlyProviderRefresh, providerInstallationLeases, backendProfileController } = stages.services;
  const { providers } = stages.providerRuntime;
  const { enableProviders, broadcast, broadcastSnapshot } = stages.snapshots;
  const { providerMaintenanceRecovery } = stages;
  const rateLimitChanges = createRateLimitChangeSignal();
  const applyProviderMetadata = (providerId: ProviderInfo["id"], metadata: ProviderMetadata): void => {
    boot.providerInfo = boot.providerInfo.map((current) => current.id === providerId ? {
      ...current,
      models: metadata.models,
      rateLimits: metadata.rateLimits,
      metadataState: metadata.metadataState,
    } : current);
    rateLimitChanges.notify();
  };
  const refreshProviderInfo = createProviderInfoRefresh({
    enabled: enableProviders,
    providers,
    defaultWorkspacePath: options.defaultWorkspacePath,
    lifetimeSignal: runtimeLifetimeAbort.signal,
    providerInfo: () => boot.providerInfo,
    replaceProviderInfo: (value) => { boot.providerInfo = value; rateLimitChanges.notify(); },
    reportIncident: commandIncidents.report,
    broadcastSnapshot,
    isClosed: () => boot.closed,
    track: trackRuntimeOperation,
    beforeRefresh: testOnlyProviderRefresh,
    onActivityChange: (delta) => { boot.activeProviderRefreshes += delta; },
  });
  boot.refreshProviderInfo = refreshProviderInfo;
  const maintenanceTarget = (
    providerId: ProviderMaintenanceProviderId,
  ): ProviderMaintenanceTarget => {
    const provider = boot.providerInfo.find((candidate) => candidate.id === providerId);
    return {
      providerId,
      executable: provider?.executable ?? null,
      installedVersion: provider?.version ?? null,
      installed: provider?.installState === "installed" && provider.available,
    };
  };
  const providerMaintenance: ProviderMaintenanceController = new ProviderMaintenanceController({
    dataDirectory,
    installationLeases: providerInstallationLeases,
    maintenanceJournal: providerMaintenanceJournal,
    startupRecoveryOperationIds: new Set(providerMaintenanceRecovery.map(({ operationId }) => operationId)),
    installationIdentity: (target) =>
      providers.providerInstallationIdentityForMaintenance(
        target.providerId,
        target.executable,
        target.installedVersion,
      ),
    target: maintenanceTarget,
    capabilityAvailable: ({ providerId, executable }, capabilities) => providers.providerMaintenanceCapabilityAvailable(providerId, executable, capabilities.update !== null),
    refreshTarget: async (providerId, verificationAuthority) => {
      if (!verificationAuthority) throw new Error("Provider maintenance verification requires exact installation authority.");
      await providers.verifyInstallationConformance(providerId, options.defaultWorkspacePath, verificationAuthority);
      await refreshProviderInfo(
        providerId,
        true,
        true,
        verificationAuthority,
      );
      return maintenanceTarget(providerId);
    },
    invalidateInstallationEvidence: (providerId) =>
      providers.invalidateInstallationEvidence(providerId),
    onStatus: (status) => {
      boot.providerInfo = boot.providerInfo.map((provider) => provider.id === status.providerId
        ? { ...provider, maintenance: status }
        : provider);
      if (!boot.closed) {
        broadcast({
          type: "provider.maintenance.updated",
          providers: providerMaintenance.current(),
        });
      }
    },
    onOperation: (operation) => {
      if (!boot.closed) {
        broadcast({ type: "provider.maintenance.operation", operation });
      }
    },
  });
  boot.providerMaintenance = providerMaintenance;
  backendProfileController.attachProviderMutationGuard((providerId) => providerMaintenance.hasBlockingAuthority(providerId));
  return { providerMaintenance, rateLimitChanges, applyProviderMetadata, refreshProviderInfo };
}

export type MaintenanceStage = ReturnType<typeof createProviderMaintenance>;
