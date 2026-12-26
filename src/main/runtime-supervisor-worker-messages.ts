import type { UtilityProcess } from "electron";
import {
  parseRuntimeWorkerEvent,
  type RuntimeWorkerCommand,
  type RuntimeWorkerEvent,
} from "../node/runtime-process-protocol.js";
import type { RuntimeCleanupReceiptJournal } from "./runtime-cleanup-receipts.js";
import { isRuntimeIncidentMessage, type RuntimeIncidentObserver } from "./runtime-incident-observer.js";
import { isRuntimeSecureFileBrokerEvent } from "./runtime-secure-file-coordinator.js";
import type { createRuntimeSupervisorCoordinators } from "./runtime-supervisor-coordinators.js";
import {
  claimStartupRecoveryDeadlineExtension,
  recordRuntimeRestartRequested,
  recordRuntimeShutdownFailure,
} from "./runtime-supervisor-process-record.js";
import type { RuntimeSupervisorRecoveryAdmission } from "./runtime-supervisor-recovery-admission.js";
import type { RuntimeSupervisorRecycle } from "./runtime-supervisor-recycle.js";
import type { RuntimeSupervisorState } from "./runtime-supervisor-state.js";
import type { RuntimeProcessRecord, RuntimeSupervisorOptions } from "./runtime-supervisor-types.js";
import { isRuntimeMascotStatusMessage, type SupervisorTimer } from "./runtime-supervisor-values.js";

type Coordinators = ReturnType<typeof createRuntimeSupervisorCoordinators>;
type WorkerEvent<Type extends RuntimeWorkerEvent["type"]> = Extract<RuntimeWorkerEvent, { type: Type }>;

export interface RuntimeWorkerMessageCoordinators {
  readonly credentials: Pick<Coordinators["credentials"], "handle" | "clear">;
  readonly secureFiles: Pick<Coordinators["secureFiles"], "handle" | "clear">;
  readonly attachmentRequests: Pick<Coordinators["attachmentRequests"], "handle">;
  readonly updatePreparation: Pick<Coordinators["updatePreparation"], "handle">;
  readonly queries: Pick<Coordinators["queries"], "handle">;
  readonly htmlRenders: Pick<Coordinators["htmlRenders"], "handle">;
  readonly agentSecrets: Pick<Coordinators["agentSecrets"], "handle" | "ready">;
  readonly privateConnectRequests: Pick<Coordinators["privateConnectRequests"], "handle">;
  readonly databaseRecoveryRequests: Pick<Coordinators["databaseRecoveryRequests"], "handle">;
  readonly privateConnectPrompts: Pick<Coordinators["privateConnectPrompts"], "handle">;
}

export interface RuntimeWorkerMessageHost {
  readonly state: RuntimeSupervisorState;
  readonly coordinators: RuntimeWorkerMessageCoordinators;
  readonly incidents: Pick<RuntimeIncidentObserver, "accept" | "startupBlocked">;
  readonly testRecycle: Pick<RuntimeSupervisorRecycle, "cleanupAllowed" | "succeed">;
  readonly cleanupReceipts: Pick<RuntimeCleanupReceiptJournal, "has" | "consume">;
  readonly recoveryAdmission: Pick<RuntimeSupervisorRecoveryAdmission, "consume">;
  readonly restartTimer: Pick<SupervisorTimer, "clear">;
  readonly startupTimer: Pick<SupervisorTimer, "clear" | "schedule">;
  readonly stableTimer: Pick<SupervisorTimer, "clear" | "schedule">;
  readonly shutdownGraceMs: number;
  readonly stableUptimeMs: number;
  readonly onRestartRequested: RuntimeSupervisorOptions["onRestartRequested"];
  readonly onMascotStatus: RuntimeSupervisorOptions["onMascotStatus"];
  readonly onSystemSuspendResult: RuntimeSupervisorOptions["onSystemSuspendResult"];
  emitState(): void;
  forceTerminate(child: UtilityProcess): void;
  rejectTestRecycle(record: RuntimeProcessRecord, message: string, cleanupRejected: boolean): void;
  startReadinessDeadline(record: RuntimeProcessRecord): void;
  post(child: UtilityProcess, command: RuntimeWorkerCommand): boolean;
}

export function handleRuntimeWorkerMessage(
  host: RuntimeWorkerMessageHost,
  record: RuntimeProcessRecord,
  message: unknown,
): void {
  const { state, coordinators } = host;
  if (state.current !== record) return;
  const event = parseRuntimeWorkerEvent(message);
  if (event?.type === "runtime.incident") return host.incidents.accept(event.incident, record.runtimeGenerationId);
  if (isRuntimeIncidentMessage(message)) return; // Invalid diagnostics cannot break lifecycle.
  if (!event && isRuntimeMascotStatusMessage(message)) return host.onMascotStatus?.(null);
  if (!event) {
    state.lastError = "The runtime process sent an invalid lifecycle message.";
    host.rejectTestRecycle(record, state.lastError, true);
    record.acceptingReady = false;
    host.startupTimer.clear();
    host.forceTerminate(record.child);
    host.emitState();
    return;
  }
  if (event.type === "runtime.mascot-status") {
    const { type: _type, ...feed } = event;
    host.onMascotStatus?.(feed);
    return;
  }
  if (event.type === "runtime.credential-request") {
    coordinators.credentials.handle(record, event);
    return;
  }
  if (isRuntimeSecureFileBrokerEvent(event)) {
    coordinators.secureFiles.handle(record, event);
    return;
  }
  if (
    event.type === "runtime.attachment-request"
    || event.type === "runtime.attachment-release-request"
    || event.type === "runtime.attachment-cleanup-request"
    || event.type === "runtime.attachment-relinquish-request"
  ) {
    coordinators.attachmentRequests.handle(record, event);
    return;
  }
  if (
    event.type === "runtime.prepare-update-result"
    || event.type === "runtime.release-update-preparation-result"
  ) {
    coordinators.updatePreparation.handle(record, event);
    return;
  }
  if (coordinators.queries.handle(record, event)) return;
  if (coordinators.htmlRenders.handle(record, event)) return;
  if (coordinators.agentSecrets.handle(record, event)) return;
  if (event.type === "runtime.private-connect-response") {
    coordinators.privateConnectRequests.handle(record, event);
    return;
  }
  if (event.type === "runtime.database-recovery-result") {
    coordinators.databaseRecoveryRequests.handle(record, event);
    return;
  }
  if (event.type === "runtime.system-suspend-result") {
    host.onSystemSuspendResult?.(event.id, record.generation, event.recorded);
    return;
  }
  if (event.type === "runtime.private-connect-prompt-result") {
    coordinators.privateConnectPrompts.handle(record, event);
    return;
  }
  if (event.type === "runtime.restart-requested") return restartRequested(host, record, event);
  if (event.type === "runtime.startup-failed") return startupFailed(host, record, event);
  if (event.type === "runtime.shutdown-unconfirmed") return shutdownUnconfirmed(host, record, event);
  if (event.type === "runtime.stopped") return stopped(host, record);
  if (event.type === "runtime.cleanup-receipt-consumed") return cleanupReceiptConsumed(host, record, event);
  if (
    event.type === "runtime.legacy-recovery-authority-consumed"
    || event.type
      === "runtime.modern-darwin-recovery-authority-acknowledged"
  ) return recoveryAuthorityConsumed(host, record, event);
  ready(host, record, event);
}

function restartRequested(
  host: RuntimeWorkerMessageHost,
  record: RuntimeProcessRecord,
  event: WorkerEvent<"runtime.restart-requested">,
): void {
  const { state } = host;
  recordRuntimeRestartRequested(record, event, host.onRestartRequested);
  record.acceptingReady = false;
  record.ready = false;
  state.websocketUrl = null;
  host.stableTimer.clear();
  state.phase = state.desiredRunning ? "restarting" : "stopping";
  state.lastError = record.reportedFailure;
  host.emitState();
}

function startupFailed(
  host: RuntimeWorkerMessageHost,
  record: RuntimeProcessRecord,
  event: WorkerEvent<"runtime.startup-failed">,
): void {
  const { state, coordinators } = host;
  record.initiatingFailure ??= event.message;
  record.reportedFailure ??= record.initiatingFailure;
  record.acceptingReady = false;
  state.lastError = record.reportedFailure;
  state.startupBlockerCode = event.blockerCode ?? null;
  if (event.blockerCode) {
    host.incidents.startupBlocked(record.runtimeGenerationId, event.blockerCode);
    // A reason-coded startup blocker is an authoritative safety decision,
    // not a transient crash. Let this generation finish its own bounded
    // cleanup, but close replacement admission before its exit can enter
    // the ordinary restart path and repeatedly probe the same quarantine.
    state.desiredRunning = false;
    state.restartBlocked = true;
    host.restartTimer.clear();
    state.phase = "stopping";
  }
  host.rejectTestRecycle(record, event.message, true);
  // The worker normally exits after reporting startup failure, but its
  // partial cleanup can itself stall. Preserve a bounded grace window so
  // one wedged generation cannot leave the supervisor starting forever.
  host.startupTimer.schedule(() => {
    if (state.current !== record || record.ready) return;
    host.forceTerminate(record.child);
  }, host.shutdownGraceMs);
  coordinators.credentials.clear(record);
  coordinators.secureFiles.clear(record);
  host.emitState();
}

function shutdownUnconfirmed(
  host: RuntimeWorkerMessageHost,
  record: RuntimeProcessRecord,
  event: WorkerEvent<"runtime.shutdown-unconfirmed">,
): void {
  const { state, coordinators } = host;
  record.acceptingReady = false;
  record.cleanupRecoveryRequired = true;
  state.websocketUrl = null;
  state.phase = state.desiredRunning ? "restarting" : "stopping";
  state.lastError = recordRuntimeShutdownFailure(record, event.reason);
  host.rejectTestRecycle(record, state.lastError, true);
  host.startupTimer.clear();
  coordinators.credentials.clear(record);
  coordinators.secureFiles.clear(record);
  host.forceTerminate(record.child);
  host.emitState();
}

function stopped(host: RuntimeWorkerMessageHost, record: RuntimeProcessRecord): void {
  if (!host.testRecycle.cleanupAllowed(record)) return;
  record.acceptingReady = false;
  record.cleanupConfirmed = true;
  if (!record.processTreeTermination) {
    record.processTreeTerminationConfirmed = true;
    record.processTreeTerminationSettled = true;
  }
  host.coordinators.credentials.clear(record);
  host.coordinators.secureFiles.clear(record);
  host.post(record.child, { type: "runtime.stopped-acknowledged" });
}

function cleanupReceiptConsumed(
  host: RuntimeWorkerMessageHost,
  record: RuntimeProcessRecord,
  event: WorkerEvent<"runtime.cleanup-receipt-consumed">,
): void {
  if (
    event.currentRuntimeGenerationId !== record.runtimeGenerationId
    || !record.cleanupReceiptIds.has(event.receiptRuntimeGenerationId)
    || !host.cleanupReceipts.has(event.receiptRuntimeGenerationId)
  ) return;
  if (!host.cleanupReceipts.consume(event.receiptRuntimeGenerationId)) {
    record.acceptingReady = false;
    host.state.lastError = "The runtime cleanup receipt could not be consumed safely.";
    host.forceTerminate(record.child);
    host.emitState();
    return;
  }
  record.cleanupReceiptIds.delete(event.receiptRuntimeGenerationId);
  if (claimStartupRecoveryDeadlineExtension(record)) host.startReadinessDeadline(record);
}

function recoveryAuthorityConsumed(
  host: RuntimeWorkerMessageHost,
  record: RuntimeProcessRecord,
  event: WorkerEvent<
    | "runtime.legacy-recovery-authority-consumed"
    | "runtime.modern-darwin-recovery-authority-acknowledged"
  >,
): void {
  const recovery = host.recoveryAdmission.consume(record, event);
  if (recovery.error) {
    record.acceptingReady = false;
    host.state.lastError = recovery.error;
    host.forceTerminate(record.child);
    host.emitState();
  }
  if (recovery.consumed && claimStartupRecoveryDeadlineExtension(record)) host.startReadinessDeadline(record);
}

function ready(
  host: RuntimeWorkerMessageHost,
  record: RuntimeProcessRecord,
  event: WorkerEvent<"runtime.ready">,
): void {
  const { state } = host;
  if (!state.desiredRunning || !record.acceptingReady || record.ready) return;
  if (
    record.cleanupReceiptIds.size > 0
    || record.legacyRecoveryAuthorityIds.size > 0
    || record.modernDarwinRecoveryAuthority !== null
  ) {
    record.acceptingReady = false;
    state.lastError =
      "The runtime did not consume every startup recovery authority before startup.";
    host.forceTerminate(record.child);
    host.emitState();
    return;
  }
  record.ready = true;
  state.websocketUrl = event.websocketUrl;
  state.databaseRecoveryReport = event.databaseRecovery ?? null;
  state.databaseRecoveryNoticePending =
    event.databaseRecovery?.outcome === "restored"
    || event.databaseRecovery?.outcome === "created-empty";
  state.lastError = null;
  state.startupBlockerCode = null;
  state.phase = "ready";
  host.startupTimer.clear();
  host.stableTimer.schedule(() => {
    if (state.current !== record || !record.ready || !state.desiredRunning) return;
    state.restartAttempt = 0;
    host.emitState();
  }, host.stableUptimeMs);
  host.testRecycle.succeed(record);
  host.coordinators.agentSecrets.ready(record);
  host.emitState();
}
