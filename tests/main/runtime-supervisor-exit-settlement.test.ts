import type { UtilityProcess } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
  settleDrainedRuntimeExit,
  type RuntimeExitSettlementHost,
} from "../../src/main/runtime-supervisor-exit-settlement";
import { createRuntimeProcessRecord } from "../../src/main/runtime-supervisor-process-record";
import { createRuntimeSupervisorState } from "../../src/main/runtime-supervisor-state";
import type { RuntimeProcessRecord } from "../../src/main/runtime-supervisor-types";
import { runtimeSupervisorDefaults } from "../../src/main/runtime-supervisor-values";

const GENERATION = "11111111-1111-4111-8111-111111111111:2";
const BOOT_ID = "boot-1";
const DETACHED_WORK_UNCONFIRMED =
  "The runtime process tree was stopped, but prior detached work could not be confirmed cleaned up.";

function newRecord(generation = 2): RuntimeProcessRecord {
  return createRuntimeProcessRecord({
    child: {} as UtilityProcess,
    generation,
    runtimeGenerationId: `11111111-1111-4111-8111-111111111111:${generation}`,
    cleanupReceiptIds: [],
  });
}

function harness() {
  const calls: string[] = [];
  const log = <Result>(name: string, result: Result) => vi.fn(() => { calls.push(name); return result; });
  const state = createRuntimeSupervisorState();
  const record = newRecord();
  state.current = record;
  state.desiredRunning = true;
  state.phase = "ready";
  const resolveStop = vi.fn();
  state.resolveStop = resolveStop;
  const host = {
    state,
    systemBootId: BOOT_ID,
    recoveryWaitMs: 5_000,
    recoverOwnedProcesses: vi.fn((): boolean | Promise<boolean> | null => true),
    attachmentRequests: { clear: log("attachmentRequests.clear", undefined) },
    testRecycle: { sourceIs: vi.fn(() => false), bindReplacement: vi.fn(() => true) },
    clearShutdownTimers: log("clearShutdownTimers", undefined),
    rejectTestRecycle: log("rejectTestRecycle", undefined),
    emitState: log("emitState", undefined),
    scheduleRestart: log("scheduleRestart", undefined),
    spawnNext: log("spawnNext", undefined),
    settleStopped: log("settleStopped", undefined),
    completeGenerationCleanup: log("completeGenerationCleanup", true),
    requiresExplicitModernDarwinRecovery: vi.fn(() => false),
  };
  const settle = (code = 0, secureFileCleanupConfirmed = true): void => {
    settleDrainedRuntimeExit(host as unknown as RuntimeExitSettlementHost, record, code, secureFileCleanupConfirmed);
  };
  return { calls, state, record, host, resolveStop, settle };
}

function withConfirmedTree(record: RuntimeProcessRecord): void {
  record.processTreeTermination = Promise.resolve(true);
  record.processTreeTerminationSettled = true;
  record.processTreeTerminationConfirmed = true;
}

describe("settleDrainedRuntimeExit", () => {
  it("ignores the exit of a generation that is no longer current", () => {
    const runtime = harness();
    runtime.state.current = null;

    runtime.settle(0, false);

    expect(runtime.calls).toEqual([]);
    expect(runtime.state.phase).toBe("ready");
    expect(runtime.resolveStop).not.toHaveBeenCalled();
  });

  it("quarantines the generation when attachment storage shutdown is unconfirmed", () => {
    const runtime = harness();
    runtime.record.cleanupConfirmed = true;

    runtime.settle(0, false);

    expect(runtime.record.cleanupConfirmed).toBe(false);
    expect(runtime.record.utilityCleanupUnconfirmed).toBe(true);
    expect(runtime.state.current).toBeNull();
    expect(runtime.state.quarantined.has(runtime.record)).toBe(true);
    expect(runtime.state).toMatchObject({
      restartBlocked: true,
      desiredRunning: false,
      phase: "stopped",
      lastError: "Conversation attachment storage shutdown could not be confirmed.",
      resolveStop: null,
    });
    expect(runtime.host.rejectTestRecycle).toHaveBeenCalledWith(
      runtime.record, "Conversation attachment storage shutdown could not be confirmed.", true);
    expect(runtime.resolveStop).toHaveBeenCalledWith(false);
    expect(runtime.calls).toEqual(["clearShutdownTimers", "rejectTestRecycle", "emitState"]);
  });

  it("schedules a replacement after an unexpected exit whose cleanup was confirmed", () => {
    const runtime = harness();
    runtime.record.cleanupConfirmed = true;

    runtime.settle(7);

    expect(runtime.state.current).toBeNull();
    expect(runtime.state.lastError).toBe("The runtime process exited unexpectedly (code 7).");
    expect(runtime.host.attachmentRequests.clear).toHaveBeenCalledWith(runtime.record);
    expect(runtime.calls).toEqual([
      "completeGenerationCleanup", "clearShutdownTimers", "attachmentRequests.clear", "scheduleRestart",
    ]);
    expect(runtime.resolveStop).not.toHaveBeenCalled();
  });

  it("keeps the failure the generation reported over the generic exit message", () => {
    const reported = harness();
    reported.record.cleanupConfirmed = true;
    reported.record.reportedFailure = "reported failure";
    reported.state.lastError = "earlier error";
    reported.settle(7);
    expect(reported.state.lastError).toBe("reported failure");

    const earlier = harness();
    earlier.record.cleanupConfirmed = true;
    earlier.state.lastError = "earlier error";
    earlier.settle(7);
    expect(earlier.state.lastError).toBe("earlier error");
  });

  it("hands a confirmed exit to the stop settlement when the runtime is no longer wanted", () => {
    const runtime = harness();
    runtime.record.cleanupConfirmed = true;
    runtime.state.desiredRunning = false;

    runtime.settle();

    expect(runtime.host.settleStopped).toHaveBeenCalledWith(runtime.record);
    expect(runtime.state.current).toBe(runtime.record);
    expect(runtime.calls).toEqual(["completeGenerationCleanup", "clearShutdownTimers", "settleStopped"]);
  });

  it("stops when the confirmed cleanup could not be persisted", () => {
    const runtime = harness();
    runtime.record.cleanupConfirmed = true;
    runtime.host.completeGenerationCleanup.mockImplementation(() => {
      runtime.calls.push("completeGenerationCleanup");
      return false;
    });

    runtime.settle();

    expect(runtime.calls).toEqual(["completeGenerationCleanup"]);
    expect(runtime.state.current).toBe(runtime.record);
  });

  it("starts the clean replacement of a recycled generation immediately", () => {
    const runtime = harness();
    const replacement = newRecord(3);
    runtime.record.cleanupConfirmed = true;
    runtime.state.restartAttempt = 4;
    runtime.state.lastError = "earlier error";
    runtime.host.testRecycle.sourceIs.mockReturnValue(true);
    runtime.host.spawnNext.mockImplementation(() => {
      runtime.calls.push("spawnNext");
      runtime.state.current = replacement;
    });

    runtime.settle();

    expect(runtime.state.lastError).toBeNull();
    expect(runtime.state.restartAttempt).toBe(0);
    expect(runtime.host.testRecycle.bindReplacement).toHaveBeenCalledWith(replacement);
    expect(runtime.calls).toEqual([
      "completeGenerationCleanup", "clearShutdownTimers", "attachmentRequests.clear", "spawnNext",
    ]);
  });

  it("rejects the recycle when its clean replacement could not be started", () => {
    const runtime = harness();
    runtime.record.cleanupConfirmed = true;
    runtime.host.testRecycle.sourceIs.mockReturnValue(true);

    runtime.settle();

    expect(runtime.host.testRecycle.bindReplacement).not.toHaveBeenCalled();
    expect(runtime.host.rejectTestRecycle).toHaveBeenCalledWith(
      runtime.record, "The clean runtime replacement could not be started.", false);
    expect(runtime.host.scheduleRestart).not.toHaveBeenCalled();
  });

  it("recovers the owned processes of an exit that never confirmed cleanup before replacing it", () => {
    const runtime = harness();
    runtime.record.shutdownDeadlineAt = 123_456;

    runtime.settle(1);

    expect(runtime.host.recoverOwnedProcesses).toHaveBeenCalledWith(GENERATION, BOOT_ID, 123_456);
    expect(runtime.record).toMatchObject({
      cleanupConfirmed: true,
      processTreeTerminationConfirmed: true,
      processTreeTerminationSettled: true,
    });
    expect(runtime.state.current).toBeNull();
    expect(runtime.state.lastError).toBe("The runtime process exited unexpectedly (code 1).");
    expect(runtime.calls).toEqual([
      "emitState", "completeGenerationCleanup", "clearShutdownTimers", "attachmentRequests.clear",
      "scheduleRestart",
    ]);
  });

  it("retries after unrecovered cleanup until the unconfirmed restart limit blocks replacement", () => {
    const retried = harness();
    retried.host.recoverOwnedProcesses.mockReturnValue(false);

    retried.settle(1);

    expect(retried.state.current).toBeNull();
    expect(retried.state.quarantined.has(retried.record)).toBe(true);
    expect(retried.state.unconfirmedRestarts).toBe(1);
    expect(retried.state.restartBlocked).toBe(false);
    expect(retried.state.lastError).toContain(
      "The runtime exited before complete process-tree cleanup was confirmed.");
    expect(retried.calls).toEqual(["emitState", "clearShutdownTimers", "scheduleRestart", "emitState"]);

    const blocked = harness();
    blocked.host.recoverOwnedProcesses.mockReturnValue(null);
    blocked.state.unconfirmedRestarts = runtimeSupervisorDefaults.maxUnconfirmedRestarts;

    blocked.settle(1);

    expect(blocked.state).toMatchObject({
      phase: "stopped",
      restartBlocked: true,
      desiredRunning: false,
      liveModernDarwinRecoveryEligible: false,
      unconfirmedRestarts: runtimeSupervisorDefaults.maxUnconfirmedRestarts,
    });
    expect(blocked.host.scheduleRestart).not.toHaveBeenCalled();
    expect(blocked.resolveStop).not.toHaveBeenCalled();
  });

  it("requires explicit recovery instead of a retry where the guardian owns cleanup", () => {
    const runtime = harness();
    runtime.host.recoverOwnedProcesses.mockReturnValue(false);
    runtime.host.requiresExplicitModernDarwinRecovery.mockReturnValue(true);

    runtime.settle(1);

    expect(runtime.state).toMatchObject({
      phase: "stopped",
      restartBlocked: true,
      desiredRunning: false,
      liveModernDarwinRecoveryEligible: true,
      unconfirmedRestarts: 0,
    });
    expect(runtime.host.scheduleRestart).not.toHaveBeenCalled();
  });

  it("reports an unconfirmed stop when cleanup recovery fails while stopping", () => {
    const runtime = harness();
    runtime.state.desiredRunning = false;
    runtime.host.recoverOwnedProcesses.mockReturnValue(false);

    runtime.settle(0);

    expect(runtime.state).toMatchObject({ phase: "stopped", restartBlocked: true, resolveStop: null });
    expect(runtime.state.quarantined.has(runtime.record)).toBe(true);
    expect(runtime.resolveStop).toHaveBeenCalledWith(false);
    expect(runtime.calls).toEqual(["emitState", "clearShutdownTimers", "emitState"]);
  });

  it("withdraws the runtime when the owned-process journal cannot be read", () => {
    const runtime = harness();
    runtime.host.recoverOwnedProcesses.mockImplementation(() => { throw new Error("unreadable journal"); });

    runtime.settle(1);

    expect(runtime.state).toMatchObject({ desiredRunning: false, phase: "stopped", restartBlocked: true });
    expect(runtime.state.quarantined.has(runtime.record)).toBe(true);
    expect(runtime.resolveStop).toHaveBeenCalledWith(false);
    expect(runtime.host.scheduleRestart).not.toHaveBeenCalled();
  });

  it("treats a rejected recovery as unconfirmed and ignores one that settles after replacement", async () => {
    const rejected = harness();
    rejected.host.recoverOwnedProcesses.mockReturnValue(Promise.reject(new Error("recovery failed")));

    rejected.settle(1);
    expect(rejected.state.current).toBe(rejected.record);
    await vi.waitFor(() => expect(rejected.state.current).toBeNull());

    expect(rejected.state.unconfirmedRestarts).toBe(1);
    expect(rejected.host.scheduleRestart).toHaveBeenCalledTimes(1);

    const replaced = harness();
    let finish!: (confirmed: boolean) => void;
    replaced.host.recoverOwnedProcesses.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    replaced.settle(1);
    replaced.state.current = newRecord(3);
    replaced.calls.length = 0;

    finish(true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(replaced.calls).toEqual([]);
    expect(replaced.record.cleanupConfirmed).toBe(false);
  });

  it("waits for a pending tree termination before settling the exit", async () => {
    const runtime = harness();
    let finish!: (confirmed: boolean) => void;
    runtime.record.cleanupConfirmed = true;
    runtime.record.processTreeTermination = new Promise<boolean>((resolve) => { finish = resolve; });
    runtime.record.processTreeTerminationSettled = false;
    runtime.state.phase = "ready";

    runtime.settle(3);

    expect(runtime.state.phase).toBe("restarting");
    expect(runtime.calls).toEqual(["emitState"]);
    expect(runtime.state.current).toBe(runtime.record);

    finish(true);
    await vi.waitFor(() => expect(runtime.state.current).toBeNull());

    expect(runtime.calls).toEqual([
      "emitState", "completeGenerationCleanup", "clearShutdownTimers", "attachmentRequests.clear",
      "scheduleRestart",
    ]);
  });

  it("quarantines a generation whose process tree could not be confirmed stopped", () => {
    const runtime = harness();
    runtime.record.cleanupConfirmed = true;
    runtime.record.processTreeTermination = Promise.resolve(false);
    runtime.record.processTreeTerminationSettled = true;
    runtime.record.processTreeTerminationConfirmed = false;
    runtime.record.durableProcessContainment = null;

    runtime.settle(1);

    expect(runtime.state.current).toBeNull();
    expect(runtime.state.quarantined.has(runtime.record)).toBe(true);
    expect(runtime.state).toMatchObject({
      restartBlocked: true,
      desiredRunning: false,
      phase: "stopped",
      lastError: "The runtime process tree could not be confirmed stopped.",
    });
    expect(runtime.host.rejectTestRecycle).toHaveBeenCalledWith(
      runtime.record, "The recycled runtime process tree could not be confirmed stopped.", false);
    expect(runtime.host.completeGenerationCleanup).not.toHaveBeenCalled();
    expect(runtime.calls).toEqual(["clearShutdownTimers", "rejectTestRecycle", "emitState"]);
    expect(runtime.resolveStop).not.toHaveBeenCalled();
  });

  it("hands an unconfirmed tree to the stop settlement when the runtime is no longer wanted", () => {
    const runtime = harness();
    runtime.state.desiredRunning = false;
    runtime.record.cleanupConfirmed = true;
    runtime.record.processTreeTermination = Promise.resolve(false);
    runtime.record.processTreeTerminationSettled = true;
    runtime.record.processTreeTerminationConfirmed = false;

    runtime.settle(1);

    expect(runtime.calls).toEqual(["clearShutdownTimers", "settleStopped"]);
    expect(runtime.state.quarantined.size).toBe(0);
  });

  it("recovers required cleanup after the tree stopped and then replaces the generation", () => {
    const runtime = harness();
    withConfirmedTree(runtime.record);
    runtime.record.cleanupRecoveryRequired = true;

    runtime.settle(1);

    expect(runtime.record.cleanupConfirmed).toBe(true);
    expect(runtime.record.cleanupRecoveryRequired).toBe(false);
    expect(runtime.calls).toEqual([
      "clearShutdownTimers", "emitState", "completeGenerationCleanup", "clearShutdownTimers",
      "attachmentRequests.clear", "scheduleRestart",
    ]);
  });

  it("stops and reports an unconfirmed stop when required cleanup recovery is blocked", () => {
    const runtime = harness();
    withConfirmedTree(runtime.record);
    runtime.record.cleanupRecoveryRequired = true;
    runtime.host.recoverOwnedProcesses.mockReturnValue(false);

    runtime.settle(1);

    expect(runtime.state.current).toBeNull();
    expect(runtime.state.quarantined.has(runtime.record)).toBe(true);
    expect(runtime.state).toMatchObject({
      restartBlocked: true,
      desiredRunning: false,
      phase: "stopped",
      resolveStop: null,
    });
    expect(runtime.state.lastError).toContain(DETACHED_WORK_UNCONFIRMED);
    expect(runtime.resolveStop).toHaveBeenCalledWith(false);
    expect(runtime.calls).toEqual(["clearShutdownTimers", "emitState", "clearShutdownTimers", "emitState"]);
  });

  it("retries a stopped tree with unreported cleanup until the unconfirmed restart limit", () => {
    const retried = harness();
    withConfirmedTree(retried.record);
    retried.host.recoverOwnedProcesses.mockReturnValue(false);

    retried.settle(1);

    expect(retried.state.current).toBeNull();
    expect(retried.state.unconfirmedRestarts).toBe(1);
    expect(retried.state.lastError).toContain(DETACHED_WORK_UNCONFIRMED);
    expect(retried.calls).toEqual(["clearShutdownTimers", "emitState", "scheduleRestart"]);

    const blocked = harness();
    withConfirmedTree(blocked.record);
    blocked.host.recoverOwnedProcesses.mockReturnValue(false);
    blocked.state.unconfirmedRestarts = runtimeSupervisorDefaults.maxUnconfirmedRestarts;

    blocked.settle(1);

    expect(blocked.state).toMatchObject({ restartBlocked: true, desiredRunning: false, phase: "stopped" });
    expect(blocked.calls).toEqual(["clearShutdownTimers", "emitState", "emitState"]);
    expect(blocked.resolveStop).not.toHaveBeenCalled();
  });

  it("hands unreported cleanup to the stop settlement when the runtime is no longer wanted", () => {
    const runtime = harness();
    withConfirmedTree(runtime.record);
    runtime.state.desiredRunning = false;
    runtime.host.recoverOwnedProcesses.mockReturnValue(false);

    runtime.settle(0);

    expect(runtime.state.phase).toBe("stopping");
    expect(runtime.state.current).toBe(runtime.record);
    expect(runtime.calls).toEqual(["clearShutdownTimers", "emitState", "settleStopped"]);
  });
});
