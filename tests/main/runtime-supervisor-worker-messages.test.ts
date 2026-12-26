import type { UtilityProcess } from "electron";
import { describe, expect, it, vi } from "vitest";
import { createRuntimeProcessRecord } from "../../src/main/runtime-supervisor-process-record";
import { createRuntimeSupervisorState } from "../../src/main/runtime-supervisor-state";
import {
  handleRuntimeWorkerMessage,
  type RuntimeWorkerMessageHost,
} from "../../src/main/runtime-supervisor-worker-messages";

const CURRENT_GENERATION = "11111111-1111-4111-8111-111111111111:2";
const RETIRED_GENERATION = "11111111-1111-4111-8111-111111111111:1";
const READY = { type: "runtime.ready", websocketUrl: `ws://127.0.0.1:4100/runtime/${"a".repeat(43)}` };

function fakeTimer(name: string, calls: string[]) {
  let pending: (() => void) | null = null;
  let delay: number | null = null;
  return {
    clear: () => { calls.push(`${name}.clear`); pending = null; },
    schedule: (expired: () => void, delayMs: number) => {
      calls.push(`${name}.schedule`);
      pending = expired;
      delay = delayMs;
    },
    fire: () => { const expired = pending; pending = null; expired?.(); },
    delay: () => delay,
  };
}

function harness(recordOptions: { cleanupReceiptIds?: readonly string[] } = {}) {
  const calls: string[] = [];
  const log = <Result>(name: string, result: Result) => vi.fn(() => { calls.push(name); return result; });
  const state = createRuntimeSupervisorState();
  const child = {} as UtilityProcess;
  const record = createRuntimeProcessRecord({
    child,
    generation: 2,
    runtimeGenerationId: CURRENT_GENERATION,
    cleanupReceiptIds: recordOptions.cleanupReceiptIds ?? [],
  });
  state.current = record;
  state.desiredRunning = true;
  state.phase = "starting";
  const restartTimer = fakeTimer("restartTimer", calls);
  const startupTimer = fakeTimer("startupTimer", calls);
  const stableTimer = fakeTimer("stableTimer", calls);
  const coordinators = {
    credentials: { handle: log("credentials.handle", undefined), clear: log("credentials.clear", undefined) },
    secureFiles: { handle: log("secureFiles.handle", undefined), clear: log("secureFiles.clear", undefined) },
    attachmentRequests: { handle: log("attachmentRequests.handle", undefined) },
    updatePreparation: { handle: log("updatePreparation.handle", undefined) },
    queries: { handle: vi.fn(() => false) },
    htmlRenders: { handle: vi.fn(() => false) },
    agentSecrets: { handle: vi.fn(() => false), ready: log("agentSecrets.ready", undefined) },
    privateConnectRequests: { handle: log("privateConnectRequests.handle", undefined) },
    databaseRecoveryRequests: { handle: log("databaseRecoveryRequests.handle", undefined) },
    privateConnectPrompts: { handle: log("privateConnectPrompts.handle", undefined) },
  };
  const host = {
    state,
    coordinators,
    incidents: { accept: log("incidents.accept", undefined), startupBlocked: log("incidents.startupBlocked", undefined) },
    testRecycle: { cleanupAllowed: vi.fn(() => true), succeed: log("testRecycle.succeed", true) },
    cleanupReceipts: { has: vi.fn(() => true), consume: vi.fn(() => true) },
    recoveryAdmission: {
      consume: vi.fn((): { handled: boolean; consumed?: boolean; error?: string } => ({ handled: true })),
    },
    restartTimer,
    startupTimer,
    stableTimer,
    shutdownGraceMs: 750,
    stableUptimeMs: 9_000,
    onRestartRequested: vi.fn(),
    onMascotStatus: vi.fn(),
    onSystemSuspendResult: vi.fn(),
    emitState: log("emitState", undefined),
    forceTerminate: log("forceTerminate", undefined),
    rejectTestRecycle: log("rejectTestRecycle", undefined),
    startReadinessDeadline: log("startReadinessDeadline", undefined),
    post: log("post", true),
  };
  const send = (message: unknown): void => {
    handleRuntimeWorkerMessage(host as unknown as RuntimeWorkerMessageHost, record, message);
  };
  return { calls, state, record, child, host, coordinators, restartTimer, startupTimer, stableTimer, send };
}

describe("handleRuntimeWorkerMessage", () => {
  it("ignores every message from a generation that is no longer current", () => {
    const runtime = harness();
    runtime.state.current = null;

    runtime.send(READY);
    runtime.send({ type: "not-a-lifecycle-message" });

    expect(runtime.calls).toEqual([]);
    expect(runtime.record.ready).toBe(false);
    expect(runtime.state.phase).toBe("starting");
  });

  it("terminates a generation that sends an invalid lifecycle message", () => {
    const runtime = harness();

    runtime.send({ type: "runtime.ready", websocketUrl: "https://example.test/" });

    expect(runtime.state.lastError).toBe("The runtime process sent an invalid lifecycle message.");
    expect(runtime.record.acceptingReady).toBe(false);
    expect(runtime.host.rejectTestRecycle).toHaveBeenCalledWith(
      runtime.record, "The runtime process sent an invalid lifecycle message.", true);
    expect(runtime.host.forceTerminate).toHaveBeenCalledWith(runtime.child);
    expect(runtime.calls).toEqual(["rejectTestRecycle", "startupTimer.clear", "forceTerminate", "emitState"]);
  });

  it("keeps the lifecycle untouched by malformed incident and mascot messages", () => {
    const runtime = harness();

    runtime.send({ type: "runtime.incident", incident: "malformed" });
    runtime.send({ type: "runtime.mascot-status", malformed: true });

    expect(runtime.calls).toEqual([]);
    expect(runtime.host.onMascotStatus).toHaveBeenCalledTimes(1);
    expect(runtime.host.onMascotStatus).toHaveBeenCalledWith(null);
    expect(runtime.record.acceptingReady).toBe(true);
    expect(runtime.state.lastError).toBeNull();
  });

  it("publishes readiness and resets the restart backoff only after stable uptime", () => {
    const runtime = harness();
    runtime.state.restartAttempt = 3;
    runtime.state.lastError = "previous failure";
    runtime.state.startupBlockerCode = "prior-runtime-cleanup-unconfirmed";

    runtime.send(READY);

    expect(runtime.record.ready).toBe(true);
    expect(runtime.state).toMatchObject({
      websocketUrl: READY.websocketUrl,
      databaseRecoveryReport: null,
      databaseRecoveryNoticePending: false,
      lastError: null,
      startupBlockerCode: null,
      phase: "ready",
      restartAttempt: 3,
    });
    expect(runtime.calls).toEqual([
      "startupTimer.clear", "stableTimer.schedule", "testRecycle.succeed", "agentSecrets.ready", "emitState",
    ]);
    expect(runtime.stableTimer.delay()).toBe(9_000);

    runtime.stableTimer.fire();

    expect(runtime.state.restartAttempt).toBe(0);
    expect(runtime.calls.at(-1)).toBe("emitState");
    expect(runtime.host.emitState).toHaveBeenCalledTimes(2);
  });

  it("keeps the restart backoff when the generation is replaced before stable uptime", () => {
    const runtime = harness();
    runtime.state.restartAttempt = 3;
    runtime.send(READY);

    runtime.state.current = null;
    runtime.stableTimer.fire();

    expect(runtime.state.restartAttempt).toBe(3);
    expect(runtime.host.emitState).toHaveBeenCalledTimes(1);
  });

  it("accepts readiness once and only while the runtime is wanted", () => {
    const stopping = harness();
    stopping.state.desiredRunning = false;
    stopping.send(READY);
    expect(stopping.record.ready).toBe(false);
    expect(stopping.calls).toEqual([]);

    const repeated = harness();
    repeated.send(READY);
    repeated.calls.length = 0;
    repeated.send({ type: "runtime.ready", websocketUrl: `ws://127.0.0.1:4200/runtime/${"b".repeat(43)}` });
    expect(repeated.state.websocketUrl).toBe(READY.websocketUrl);
    expect(repeated.calls).toEqual([]);
  });

  it("refuses readiness while a startup recovery authority is still unconsumed", () => {
    const runtime = harness({ cleanupReceiptIds: [RETIRED_GENERATION] });

    runtime.send(READY);

    expect(runtime.record.ready).toBe(false);
    expect(runtime.record.acceptingReady).toBe(false);
    expect(runtime.state.websocketUrl).toBeNull();
    expect(runtime.state.lastError).toBe(
      "The runtime did not consume every startup recovery authority before startup.");
    expect(runtime.calls).toEqual(["forceTerminate", "emitState"]);
  });

  it("lets a broker coordinator that claims an event stop lifecycle handling", () => {
    const runtime = harness();
    runtime.coordinators.htmlRenders.handle.mockReturnValue(true);

    runtime.send(READY);

    expect(runtime.coordinators.queries.handle).toHaveBeenCalledWith(runtime.record, READY);
    expect(runtime.coordinators.agentSecrets.handle).not.toHaveBeenCalled();
    expect(runtime.record.ready).toBe(false);
    expect(runtime.calls).toEqual([]);
  });

  it("reports a system suspend result with the generation that recorded it", () => {
    const runtime = harness();
    const id = "22222222-2222-4222-8222-222222222222";

    runtime.send({ type: "runtime.system-suspend-result", id, recorded: true });

    expect(runtime.host.onSystemSuspendResult).toHaveBeenCalledWith(id, 2, true);
    expect(runtime.calls).toEqual([]);
  });

  it("withdraws the connection when the runtime requests a restart", () => {
    const runtime = harness();
    runtime.send(READY);
    runtime.calls.length = 0;

    runtime.send({ type: "runtime.restart-requested", reason: "uncaught-exception" });
    runtime.send({ type: "runtime.restart-requested", reason: "uncaught-exception" });

    expect(runtime.host.onRestartRequested).toHaveBeenCalledTimes(1);
    expect(runtime.host.onRestartRequested).toHaveBeenCalledWith(
      { type: "runtime.restart-requested", reason: "uncaught-exception" }, 2);
    expect(runtime.record.ready).toBe(false);
    expect(runtime.record.acceptingReady).toBe(false);
    expect(runtime.state.websocketUrl).toBeNull();
    expect(runtime.state.phase).toBe("restarting");
    expect(runtime.state.lastError).toBe(runtime.record.reportedFailure);
    expect(runtime.state.lastError).not.toBeNull();
    expect(runtime.calls).toEqual(["stableTimer.clear", "emitState", "stableTimer.clear", "emitState"]);
  });

  it("reports a requested restart as stopping when the runtime is no longer wanted", () => {
    const runtime = harness();
    runtime.state.desiredRunning = false;

    runtime.send({ type: "runtime.restart-requested", reason: "uncaught-exception" });

    expect(runtime.state.phase).toBe("stopping");
  });

  it("bounds the cleanup of a generation that reported a startup failure", () => {
    const runtime = harness();
    const message = "The local runtime could not start.";

    runtime.send({ type: "runtime.startup-failed", message });

    expect(runtime.state.lastError).toBe(message);
    expect(runtime.state.startupBlockerCode).toBeNull();
    expect(runtime.state.desiredRunning).toBe(true);
    expect(runtime.state.restartBlocked).toBe(false);
    expect(runtime.state.phase).toBe("starting");
    expect(runtime.record.acceptingReady).toBe(false);
    expect(runtime.host.rejectTestRecycle).toHaveBeenCalledWith(runtime.record, message, true);
    expect(runtime.calls).toEqual([
      "rejectTestRecycle", "startupTimer.schedule", "credentials.clear", "secureFiles.clear", "emitState",
    ]);
    expect(runtime.startupTimer.delay()).toBe(750);
    expect(runtime.host.forceTerminate).not.toHaveBeenCalled();

    runtime.startupTimer.fire();

    expect(runtime.host.forceTerminate).toHaveBeenCalledWith(runtime.child);
  });

  it("does not terminate a replaced generation when the startup failure grace expires", () => {
    const runtime = harness();
    runtime.send({ type: "runtime.startup-failed", message: "The local runtime could not start." });

    runtime.state.current = null;
    runtime.startupTimer.fire();

    expect(runtime.host.forceTerminate).not.toHaveBeenCalled();
  });

  it("closes replacement admission when startup is blocked for a coded reason", () => {
    const runtime = harness();
    const message = "Provider installation recovery requires manual attention.";

    runtime.send({
      type: "runtime.startup-failed",
      message,
      blockerCode: "provider-installation-quarantined",
    });

    expect(runtime.host.incidents.startupBlocked).toHaveBeenCalledWith(
      CURRENT_GENERATION, "provider-installation-quarantined");
    expect(runtime.state).toMatchObject({
      lastError: message,
      startupBlockerCode: "provider-installation-quarantined",
      desiredRunning: false,
      restartBlocked: true,
      phase: "stopping",
    });
    expect(runtime.calls).toEqual([
      "incidents.startupBlocked", "restartTimer.clear", "rejectTestRecycle", "startupTimer.schedule",
      "credentials.clear", "secureFiles.clear", "emitState",
    ]);
  });

  it("terminates a generation whose shutdown could not be confirmed", () => {
    const runtime = harness();
    runtime.send(READY);
    runtime.calls.length = 0;

    runtime.send({ type: "runtime.shutdown-unconfirmed", reason: "runtime-close" });

    expect(runtime.record.acceptingReady).toBe(false);
    expect(runtime.record.cleanupRecoveryRequired).toBe(true);
    expect(runtime.state.websocketUrl).toBeNull();
    expect(runtime.state.phase).toBe("restarting");
    expect(runtime.state.lastError).not.toBeNull();
    expect(runtime.host.rejectTestRecycle).toHaveBeenCalledWith(runtime.record, runtime.state.lastError, true);
    expect(runtime.calls).toEqual([
      "rejectTestRecycle", "startupTimer.clear", "credentials.clear", "secureFiles.clear",
      "forceTerminate", "emitState",
    ]);
  });

  it("acknowledges confirmed cleanup and settles a tree that never needed termination", () => {
    const runtime = harness();
    runtime.record.processTreeTerminationConfirmed = false;

    runtime.send({ type: "runtime.stopped" });

    expect(runtime.record).toMatchObject({
      acceptingReady: false,
      cleanupConfirmed: true,
      processTreeTerminationConfirmed: true,
      processTreeTerminationSettled: true,
    });
    expect(runtime.host.post).toHaveBeenCalledWith(runtime.child, { type: "runtime.stopped-acknowledged" });
    expect(runtime.calls).toEqual(["credentials.clear", "secureFiles.clear", "post"]);
  });

  it("leaves a pending tree termination to settle on its own evidence", () => {
    const runtime = harness();
    runtime.record.processTreeTerminationConfirmed = false;
    runtime.record.processTreeTermination = Promise.resolve(false);

    runtime.send({ type: "runtime.stopped" });

    expect(runtime.record.cleanupConfirmed).toBe(true);
    expect(runtime.record.processTreeTerminationConfirmed).toBe(false);
    expect(runtime.record.processTreeTerminationSettled).toBe(false);
  });

  it("does not accept cleanup confirmation from a generation whose recycle cleanup was rejected", () => {
    const runtime = harness();
    runtime.host.testRecycle.cleanupAllowed.mockReturnValue(false);

    runtime.send({ type: "runtime.stopped" });

    expect(runtime.record.cleanupConfirmed).toBe(false);
    expect(runtime.record.acceptingReady).toBe(true);
    expect(runtime.calls).toEqual([]);
  });

  it("consumes the final cleanup receipt and grants one fresh readiness deadline", () => {
    const runtime = harness({ cleanupReceiptIds: [RETIRED_GENERATION] });
    const consumed = {
      type: "runtime.cleanup-receipt-consumed",
      receiptRuntimeGenerationId: RETIRED_GENERATION,
      currentRuntimeGenerationId: CURRENT_GENERATION,
    };

    runtime.send(consumed);
    runtime.send(consumed);

    expect(runtime.host.cleanupReceipts.consume).toHaveBeenCalledTimes(1);
    expect(runtime.host.cleanupReceipts.consume).toHaveBeenCalledWith(RETIRED_GENERATION);
    expect(runtime.record.cleanupReceiptIds.size).toBe(0);
    expect(runtime.calls).toEqual(["startReadinessDeadline"]);
  });

  it("ignores a cleanup receipt this generation was never handed", () => {
    const runtime = harness();

    runtime.send({
      type: "runtime.cleanup-receipt-consumed",
      receiptRuntimeGenerationId: RETIRED_GENERATION,
      currentRuntimeGenerationId: CURRENT_GENERATION,
    });

    expect(runtime.host.cleanupReceipts.consume).not.toHaveBeenCalled();
    expect(runtime.calls).toEqual([]);
  });

  it("terminates the generation when a cleanup receipt cannot be consumed", () => {
    const runtime = harness({ cleanupReceiptIds: [RETIRED_GENERATION] });
    runtime.host.cleanupReceipts.consume.mockReturnValue(false);

    runtime.send({
      type: "runtime.cleanup-receipt-consumed",
      receiptRuntimeGenerationId: RETIRED_GENERATION,
      currentRuntimeGenerationId: CURRENT_GENERATION,
    });

    expect(runtime.record.acceptingReady).toBe(false);
    expect(runtime.record.cleanupReceiptIds.has(RETIRED_GENERATION)).toBe(true);
    expect(runtime.state.lastError).toBe("The runtime cleanup receipt could not be consumed safely.");
    expect(runtime.calls).toEqual(["forceTerminate", "emitState"]);
  });

  it("terminates the generation when a recovery authority is refused", () => {
    const runtime = harness();
    runtime.host.recoveryAdmission.consume.mockReturnValue({ handled: true, error: "authority refused" });

    runtime.send({
      type: "runtime.legacy-recovery-authority-consumed",
      retiredRuntimeGenerationId: RETIRED_GENERATION,
      currentRuntimeGenerationId: CURRENT_GENERATION,
    });

    expect(runtime.record.acceptingReady).toBe(false);
    expect(runtime.state.lastError).toBe("authority refused");
    expect(runtime.calls).toEqual(["forceTerminate", "emitState"]);
  });

  it("grants a fresh readiness deadline once the last recovery authority is consumed", () => {
    const runtime = harness();
    runtime.host.recoveryAdmission.consume.mockReturnValue({ handled: true, consumed: true });

    runtime.send({
      type: "runtime.legacy-recovery-authority-consumed",
      retiredRuntimeGenerationId: RETIRED_GENERATION,
      currentRuntimeGenerationId: CURRENT_GENERATION,
    });

    expect(runtime.calls).toEqual(["startReadinessDeadline"]);
    expect(runtime.host.startReadinessDeadline).toHaveBeenCalledWith(runtime.record);
  });
});
