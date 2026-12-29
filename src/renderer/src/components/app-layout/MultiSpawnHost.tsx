import { Suspense } from "react";
import type { AppSettings } from "@shared/contracts";

import type { MultiSpawnController } from "../../hooks/useMultiSpawn";
import { DialogPresence } from "../DialogPresence";
import { loadMultiSpawnDialog } from "../lazySurfaceLoaders";
import type { AppLayoutActions, Connection } from "./types";
import { lazySurface } from "../lazySurface";
import { failedDialog } from "../surfaceFailure";

const MultiSpawnDialog = lazySurface(async () => ({
  default: (await loadMultiSpawnDialog()).MultiSpawnDialog,
}), failedDialog("Compare models"));

export function MultiSpawnHost({ multiSpawn, connection, settings, actions }: {
  multiSpawn: MultiSpawnController;
  connection: Connection;
  settings: AppSettings;
  actions: Pick<AppLayoutActions, "openProviderSetup" | "openBackendSetup">;
}): React.JSX.Element {
  return (
    <DialogPresence open={multiSpawn.open}>
      <Suspense fallback={null}>
        <MultiSpawnDialog
          open={multiSpawn.open}
          snapshot={connection.snapshot}
          settings={settings}
          submitting={multiSpawn.submitting}
          cancelling={multiSpawn.cancelling}
          launchBlocked={multiSpawn.launchBlocked}
          offline={connection.status !== "online"}
          error={multiSpawn.error}
          recoveryGuidance={multiSpawn.recoveryGuidance}
          recoveryStatus={multiSpawn.recoveryStatus}
          setupRecovery={multiSpawn.setupRecovery}
          recheckingRecovery={multiSpawn.recheckingRecovery}
          acknowledgingRecovery={multiSpawn.acknowledgingRecovery}
          retryingComparison={multiSpawn.retryingComparison}
          cancellingComparison={multiSpawn.cancellingComparison}
          onClose={multiSpawn.closeDialog}
          onSubmit={multiSpawn.submit}
          onRecheckRecovery={multiSpawn.recheckRecovery}
          onAcknowledgeRecovery={multiSpawn.acknowledgeRecovery}
          onRetryComparison={multiSpawn.retryComparison}
          onCancelComparison={multiSpawn.cancelComparison}
          onOpenJudge={multiSpawn.openJudge}
          onOpenProviderSetup={actions.openProviderSetup}
          onOpenBackendSetup={actions.openBackendSetup}
        />
      </Suspense>
    </DialogPresence>
  );
}
