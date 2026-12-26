import { prepareGitExecutable } from "./git/runner";
import { recoverProviderMaintenanceJournal } from "./provider/maintenance-recovery";
import { PrivateGeneratedAttachmentStore } from "./runtime/attachments/private-generated-attachments";
import type { RunningRuntime, RuntimeOptions } from "./runtime-types";
import { initializeRuntimePersistence } from "./runtime-startup-recovery";
import { RuntimeStartupBlockerError } from "../shared/runtime-startup-diagnostics";
import { createRuntimeAdmission } from "./boot/admission";
import { RuntimeBootState } from "./boot/boot-state";
import { createCommandBoundary } from "./boot/command-boundary";
import { createPrivateConnectBoundary } from "./boot/private-connect";
import { createProviderMaintenance } from "./boot/provider-maintenance";
import { createProviderRuntime } from "./boot/provider-runtime";
import { createRunControllers } from "./boot/run-controllers";
import { createRunningRuntime } from "./boot/running-runtime";
import { createRuntimeSnapshots } from "./boot/snapshots";
import { prepareRuntimeStartup } from "./boot/startup";
import { openRuntimeStore } from "./boot/store";
import { createTurnRuntime } from "./boot/turn-runtime";
import { createWorkspaceServices } from "./boot/workspace-services";
export type { RunningRuntime } from "./runtime-types";
export async function startRuntime(options: RuntimeOptions): Promise<RunningRuntime> {
  const boot = new RuntimeBootState();
  const startup = prepareRuntimeStartup(options, boot);
  await prepareGitExecutable();
  const generatedAttachments = await PrivateGeneratedAttachmentStore.create(
    startup.dataDirectory,
    {
      preserveExisting: startup.runtimeSafetyLock
        || startup.manuallyRetiredGenerations.length > 0
        || startup.authorizedModernGenerationIds.size > 0
        || startup.startupRecovery.exitedUnconfirmedGenerations.length > 0,
    },
  );
  const admission = createRuntimeAdmission(options, boot, { startup });
  const storage = openRuntimeStore(options, boot, { admission });
  const persistence = await initializeRuntimePersistence(options, startup.startupRecovery, storage.store);
  const services = createWorkspaceServices(options, boot, { startup, admission, storage, persistence });
  const providerRuntime = createProviderRuntime(options, boot, { startup, admission, storage, persistence, services });
  const providerMaintenanceRecovery = await recoverProviderMaintenanceJournal({
    journal: persistence.providerMaintenanceJournal,
    installationLeases: services.providerInstallationLeases,
    runtime: providerRuntime.providers,
    cwd: options.defaultWorkspacePath,
    confirmedRuntimeGenerationIds: providerRuntime.maintenanceCleanupAuthorities,
    currentSystemBootId: options.systemBootId,
    priorBootCleanupConfirmed: !startup.runtimeSafetyLock
      && options.enableProviders !== false
      && startup.startupRecovery.priorBootLeasesCleared,
    verificationEnabled: options.enableProviders !== false,
  }).catch(() => {
    throw new RuntimeStartupBlockerError(
      "provider-installation-quarantined",
      "Provider installation recovery requires manual attention.",
    );
  });
  const snapshots = createRuntimeSnapshots(options, boot, {
    startup, admission, storage, services, providerRuntime, providerMaintenanceRecovery,
  });
  const runControllers = createRunControllers(options, boot, {
    startup, admission, storage, services, providerRuntime, snapshots,
  });
  const maintenance = createProviderMaintenance(options, boot, {
    startup, admission, persistence, services, providerRuntime, providerMaintenanceRecovery, snapshots,
  });
  if (!startup.runtimeSafetyLock) await services.backendProfileController.initialize(boot.recoveryBlockedProviders);
  const turnRuntime = createTurnRuntime(options, boot, {
    startup, generatedAttachments, admission, storage, persistence, services, providerRuntime, snapshots,
    runControllers, maintenance,
  });
  const commandBoundary = createCommandBoundary(options, boot, {
    startup, admission, storage, persistence, services, providerRuntime, snapshots, runControllers,
    maintenance, turnRuntime,
  });
  const { server } = snapshots;
  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: Error): void => rejectListen(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => { server.off("error", onError); resolveListen(); });
  }).catch((error: unknown) => { storage.store.close(); throw error; });

  const address = server.address();
  if (!address || typeof address === "string") { storage.store.close(); throw new Error("Runtime did not receive a local port."); }
  const websocketUrl = `ws://127.0.0.1:${address.port}${snapshots.websocketPath}`; snapshots.detachedChatRuntimeSecurity.activate(websocketUrl);

  const privateConnect = createPrivateConnectBoundary(boot, {
    startup, admission, storage, services, snapshots, runControllers, turnRuntime,
  });

  await turnRuntime.agentThreads.secrets.whenRestored();
  return createRunningRuntime(options, boot, {
    startup, admission, storage, persistence, services, providerRuntime, snapshots, runControllers,
    maintenance, turnRuntime, commandBoundary, websocketUrl, privateConnect,
  });
}
