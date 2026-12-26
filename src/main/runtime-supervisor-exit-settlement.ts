import type { RuntimeAttachmentBrokerCoordinator } from "./runtime-attachment-broker.js";
import {
  recoverUnconfirmedRuntimeCleanup,
  shouldRecoverUnconfirmedWindowsTree,
} from "./runtime-supervisor-process-record.js";
import type { RuntimeSupervisorRecycle } from "./runtime-supervisor-recycle.js";
import type { RuntimeSupervisorState } from "./runtime-supervisor-state.js";
import type { RuntimeProcessRecord, RuntimeSupervisorOptions } from "./runtime-supervisor-types.js";
import { runtimeSupervisorDefaults, unconfirmedRuntimeCleanupMessage } from "./runtime-supervisor-values.js";

export interface RuntimeExitSettlementHost {
  readonly state: RuntimeSupervisorState;
  readonly systemBootId: string;
  readonly recoveryWaitMs: number;
  readonly recoverOwnedProcesses: NonNullable<RuntimeSupervisorOptions["recoverOwnedProcesses"]>;
  readonly attachmentRequests: Pick<RuntimeAttachmentBrokerCoordinator<RuntimeProcessRecord>, "clear">;
  readonly testRecycle: Pick<RuntimeSupervisorRecycle, "sourceIs" | "bindReplacement">;
  clearShutdownTimers(): void;
  rejectTestRecycle(record: RuntimeProcessRecord, message: string, cleanupRejected: boolean): void;
  emitState(): void;
  scheduleRestart(): void;
  spawnNext(): void;
  settleStopped(record: RuntimeProcessRecord): void;
  completeGenerationCleanup(record: RuntimeProcessRecord): boolean;
  requiresExplicitModernDarwinRecovery(): boolean;
}

export function settleDrainedRuntimeExit(
  host: RuntimeExitSettlementHost,
  record: RuntimeProcessRecord,
  code: number,
  secureFileCleanupConfirmed: boolean,
): void {
  const { state } = host;
  if (state.current !== record) return;
  if (!secureFileCleanupConfirmed) {
    record.cleanupConfirmed = false;
    record.utilityCleanupUnconfirmed = true;
    state.current = null;
    host.clearShutdownTimers();
    state.quarantined.add(record);
    state.restartBlocked = true;
    state.desiredRunning = false;
    state.phase = "stopped";
    state.lastError = "Conversation attachment storage shutdown could not be confirmed.";
    host.rejectTestRecycle(record, state.lastError, true);
    state.resolveStop?.(false);
    state.resolveStop = null;
    host.emitState();
    return;
  }
  if (!record.cleanupConfirmed && !record.processTreeTermination) {
    recoverOwnedProcessesOfUnconfirmedExit(host, record, code);
    return;
  }
  if (record.processTreeTermination) {
    if (!record.processTreeTerminationSettled) {
      state.phase = state.desiredRunning ? "restarting" : "stopping";
      host.emitState();
      void record.processTreeTermination.then((confirmed) =>
        continueAfterTermination(host, record, code, confirmed));
      return;
    }
    continueAfterTermination(host, record, code, record.processTreeTerminationConfirmed);
    return;
  }
  continueAfterTermination(host, record, code, record.cleanupConfirmed);
}

function recoverOwnedProcessesOfUnconfirmedExit(
  host: RuntimeExitSettlementHost,
  record: RuntimeProcessRecord,
  code: number,
): void {
  const { state } = host;
  state.phase = state.desiredRunning ? "restarting" : "stopping";
  host.emitState();
  const deadlineAt = record.shutdownDeadlineAt
    ?? Date.now() + host.recoveryWaitMs;
  const finishRecovery = (confirmed: boolean): void => {
    if (state.current !== record) return;
    if (confirmed) {
      record.cleanupConfirmed = true;
      record.processTreeTerminationConfirmed = true;
      record.processTreeTerminationSettled = true;
      settleDrainedRuntimeExit(host, record, code, true);
      return;
    }
    state.current = null;
    host.clearShutdownTimers();
    state.quarantined.add(record);
    state.lastError = unconfirmedRuntimeCleanupMessage(host.systemBootId,
      "The runtime exited before complete process-tree cleanup was confirmed.");
    if (!state.desiredRunning) {
      state.phase = "stopped";
      state.restartBlocked = true;
      state.resolveStop?.(false);
      state.resolveStop = null;
    } else if (
      host.requiresExplicitModernDarwinRecovery()
      || state.unconfirmedRestarts
        >= runtimeSupervisorDefaults.maxUnconfirmedRestarts
    ) {
      state.phase = "stopped";
      state.restartBlocked = true;
      state.liveModernDarwinRecoveryEligible =
        host.requiresExplicitModernDarwinRecovery();
      state.desiredRunning = false;
    } else {
      state.unconfirmedRestarts += 1;
      host.scheduleRestart();
    }
    host.emitState();
  };
  let recovery: boolean | Promise<boolean> | null;
  try {
    recovery = host.recoverOwnedProcesses(record.runtimeGenerationId, host.systemBootId, deadlineAt);
  } catch { // An unreadable journal cannot admit a replacement; retain cleanup authority.
    state.desiredRunning = false;
    finishRecovery(false);
    return;
  }
  if (typeof recovery === "boolean") finishRecovery(recovery);
  else if (recovery) void recovery.catch(() => false).then(finishRecovery);
  else finishRecovery(false);
}

function continueAfterTermination(
  host: RuntimeExitSettlementHost,
  record: RuntimeProcessRecord,
  code: number,
  confirmed: boolean,
  exactRecoveryAttempted = false,
): void {
  const { state } = host;
  if (state.current !== record) return;
  if (shouldRecoverUnconfirmedWindowsTree(record, confirmed, exactRecoveryAttempted)) {
    recoverUnconfirmedWindowsTree(host, record, code);
    return;
  }
  if (confirmed && record.cleanupConfirmed
    && !host.completeGenerationCleanup(record)) return;
  host.clearShutdownTimers();
  if (!confirmed) {
    if (!state.desiredRunning) {
      host.settleStopped(record);
      return;
    }
    state.current = null;
    host.rejectTestRecycle(record, "The recycled runtime process tree could not be confirmed stopped.", false);
    state.quarantined.add(record);
    state.restartBlocked = true;
    state.liveModernDarwinRecoveryEligible =
      host.requiresExplicitModernDarwinRecovery();
    state.desiredRunning = false;
    state.phase = "stopped";
    state.lastError = "The runtime process tree could not be confirmed stopped.";
    host.emitState();
    return;
  }
  if (!record.cleanupConfirmed && record.cleanupRecoveryRequired) {
    recoverRequiredCleanup(host, record, code);
    return;
  }
  if (!record.cleanupConfirmed) {
    recoverUnreportedCleanup(host, record, code);
    return;
  }
  if (!state.desiredRunning) {
    host.settleStopped(record);
    return;
  }
  state.current = null;
  host.attachmentRequests.clear(record);
  if (host.testRecycle.sourceIs(record)) {
    state.lastError = null;
    state.restartAttempt = 0;
    host.spawnNext();
    const replacement = host.state.current;
    if (!replacement || !host.testRecycle.bindReplacement(replacement)) {
      host.rejectTestRecycle(record, "The clean runtime replacement could not be started.", false);
    }
    return;
  }
  state.lastError = record.reportedFailure
    ?? state.lastError
    ?? `The runtime process exited unexpectedly (code ${code}).`;
  host.scheduleRestart();
}

function recoverUnconfirmedWindowsTree(
  host: RuntimeExitSettlementHost,
  record: RuntimeProcessRecord,
  code: number,
): void {
  const { state } = host;
  state.phase = state.desiredRunning ? "restarting" : "stopping";
  host.emitState();
  recoverUnconfirmedRuntimeCleanup({
    record,
    systemBootId: host.systemBootId,
    recoverOwnedProcesses: host.recoverOwnedProcesses,
    deadlineAt: record.shutdownDeadlineAt ?? Date.now() + host.recoveryWaitMs,
    isCurrent: () => state.current === record,
    onSettled: (outcome) => {
      const recovered = outcome === "recovered";
      if (recovered) {
        record.processTreeTerminationConfirmed = true;
        record.processTreeTerminationSettled = true;
        state.lastError = null;
      }
      continueAfterTermination(host, record, code, recovered, true);
    },
  });
}

function recoverRequiredCleanup(
  host: RuntimeExitSettlementHost,
  record: RuntimeProcessRecord,
  code: number,
): void {
  const { state } = host;
  state.phase = state.desiredRunning ? "restarting" : "stopping";
  host.emitState();
  recoverUnconfirmedRuntimeCleanup({
    record,
    recoverOwnedProcesses: host.recoverOwnedProcesses,
    systemBootId: host.systemBootId,
    deadlineAt: record.shutdownDeadlineAt
      ?? Date.now() + host.recoveryWaitMs,
    isCurrent: () => state.current === record,
    onSettled: (outcome) => {
      if (outcome === "recovered") {
        continueAfterTermination(host, record, code, true);
        return;
      }
      state.current = null;
      state.quarantined.add(record);
      host.clearShutdownTimers();
      state.lastError = unconfirmedRuntimeCleanupMessage(host.systemBootId,
        "The runtime process tree was stopped, but prior detached work could not be confirmed cleaned up.");
      state.restartBlocked = true;
      state.liveModernDarwinRecoveryEligible =
        host.requiresExplicitModernDarwinRecovery();
      state.desiredRunning = false;
      state.phase = "stopped";
      state.resolveStop?.(false);
      state.resolveStop = null;
      host.emitState();
    },
  });
}

function recoverUnreportedCleanup(
  host: RuntimeExitSettlementHost,
  record: RuntimeProcessRecord,
  code: number,
): void {
  const { state } = host;
  state.phase = state.desiredRunning ? "restarting" : "stopping";
  host.emitState();
  recoverUnconfirmedRuntimeCleanup({
    record,
    recoverOwnedProcesses: host.recoverOwnedProcesses,
    systemBootId: host.systemBootId,
    deadlineAt: record.shutdownDeadlineAt ?? Date.now() + host.recoveryWaitMs,
    isCurrent: () => state.current === record,
    onSettled: (outcome) => {
      if (outcome === "recovered") {
        continueAfterTermination(host, record, code, true);
        return;
      }
      if (!state.desiredRunning) {
        host.settleStopped(record);
        return;
      }
      state.current = null;
      state.quarantined.add(record);
      state.lastError = unconfirmedRuntimeCleanupMessage(host.systemBootId,
        "The runtime process tree was stopped, but prior detached work could not be confirmed cleaned up.");
      if (
        host.requiresExplicitModernDarwinRecovery()
        || state.unconfirmedRestarts
          >= runtimeSupervisorDefaults.maxUnconfirmedRestarts
      ) {
        state.restartBlocked = true;
        state.liveModernDarwinRecoveryEligible =
          host.requiresExplicitModernDarwinRecovery();
        state.desiredRunning = false;
        state.phase = "stopped";
        host.emitState();
        return;
      }
      state.unconfirmedRestarts += 1;
      host.scheduleRestart();
    },
  });
}
