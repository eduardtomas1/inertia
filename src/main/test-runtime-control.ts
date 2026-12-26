import type { PreviewBroker } from "./preview-broker.js";
import type { RuntimeSupervisor } from "./runtime-supervisor.js";
import type { createTestPrivilegedCleanupController } from "./test-privileged-cleanup-controller.js";

interface TestRuntimeControlOptions {
  runtime(): RuntimeSupervisor | null;
  previewBroker: Pick<PreviewBroker, "perform">;
  privilegedCleanup: ReturnType<typeof createTestPrivilegedCleanupController>;
  quit(): void;
}

export function installTestRuntimeControl(options: TestRuntimeControlOptions): void {
  Object.defineProperty(globalThis, "__inertiaTestRuntime", {
    configurable: true,
    value: Object.freeze({
      snapshot: () => options.runtime()?.snapshot() ?? null,
      crash: () => {
        const snapshot = options.runtime()?.snapshot();
        if (!snapshot?.pid) throw new Error("The test runtime is not running");
        process.kill(snapshot.pid, "SIGKILL");
        return snapshot;
      },
      recycle: () => options.runtime()?.testOnlyRecycle()
        ?? Promise.reject(new Error("The test runtime is not running")),
      agentBrowser: (
        id: Parameters<PreviewBroker["perform"]>[0],
        command: Parameters<PreviewBroker["perform"]>[1],
      ) => options.previewBroker.perform(id, command),
      ...options.privilegedCleanup,
      quit: () => {
        const snapshot = options.runtime()?.snapshot() ?? null;
        setTimeout(() => options.quit(), 100);
        return snapshot;
      },
    }),
  });
}
