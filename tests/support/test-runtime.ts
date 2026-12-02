import { testWindowsTerminalAuthority } from "./windows-terminal-authority";
import { chmodSync, mkdirSync } from "node:fs";

import { RuntimeGenerationLeaseJournal } from "../../src/node/runtime-generation-leases";
import {
  startRuntime,
  type RunningRuntime,
} from "../../src/server";
import type { RuntimeOptions } from "../../src/server/runtime-types";

/** Mirrors the main supervisor's required pre-fork generation lease in tests. */
export async function startTestRuntime(options: RuntimeOptions): Promise<RunningRuntime> {
  mkdirSync(options.dataDirectory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(options.dataDirectory, 0o700);
  const leases = new RuntimeGenerationLeaseJournal(options.dataDirectory);
  if (
    !leases.publish(options.runtimeGenerationId, options.systemBootId)
    && !leases.publishWithLegacyRecoveryReserve(
      options.runtimeGenerationId,
      options.systemBootId,
      options.manuallyRetiredRuntimeGenerationIds ?? [],
    )
  ) {
    throw new Error("The test runtime generation lease could not be published.");
  }
  const runtime = await startRuntime({ windowsTerminalAuthority: testWindowsTerminalAuthority(), ...options });
  await runtime.startPostReadyWork();
  return runtime;
}
