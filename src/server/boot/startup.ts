import { storeMascotStatus } from "../runtime/mascot-status";
import { prepareRuntimeStartupRecovery, runtimeSafetyError } from "../runtime-startup-recovery";
import { RuntimeStartupBlockerError } from "../../shared/runtime-startup-diagnostics";
import type { RuntimeOptions } from "../runtime-types";
import type { RuntimeBootState } from "./boot-state";

export function prepareRuntimeStartup(options: RuntimeOptions, boot: RuntimeBootState) {
  const mascotStatus = storeMascotStatus(options.onMascotStatus, () => boot.store);
  const runtimeStartedAt = new Date().toISOString();
  const startupRecovery = prepareRuntimeStartupRecovery(options);
  const {
    dataDirectory,
    manuallyRetiredGenerations,
    authorizedModernGenerationIds,
    runtimeSafetyLock,
  } = startupRecovery;
  if (runtimeSafetyLock) {
    throw new RuntimeStartupBlockerError(
      "prior-runtime-cleanup-unconfirmed",
      runtimeSafetyError("Runtime startup is blocked."),
    );
  }
  return {
    mascotStatus, runtimeStartedAt, startupRecovery, dataDirectory, manuallyRetiredGenerations,
    authorizedModernGenerationIds, runtimeSafetyLock,
  };
}

export type StartupStage = ReturnType<typeof prepareRuntimeStartup>;
