import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

import {
  awaitRuntimeOwnedProcessStopped,
  runtimeOwnedProcessInvocation,
  spawnRuntimeOwnedProcess,
} from "../../node/runtime-owned-processes";
import { providerChildEnvironment } from "../environment";
import {
  createOwnedProcessTreeTermination,
  ProcessTreeTerminationError,
  type ProcessTreeTerminator,
} from "../process-lifecycle";
import { providerProcessInvocation } from "./process";

const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_TIMEOUT_MS = 20_000;

export interface AntigravityCommandOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  terminateProcessTree?: ProcessTreeTerminator;
  /** Deterministic deadline seam; production starts its deadline at spawn. */
  scheduleDeadline?: (onDeadline: () => void, timeoutMs: number) => { cancel(): void };
}

export interface AntigravityCommandSpec<T> {
  args: readonly string[];
  /** Names the process tree in cleanup failures; never includes output. */
  subject: string;
  defaultTimeoutMs: number;
  /** The only error a failed read reports. Output never reaches it. */
  failure(): Error;
  /** Receives bounded stdout from a zero exit; throw to reject it. */
  parse(stdout: string): T;
}

function scheduleDeadline(onDeadline: () => void, timeoutMs: number): { cancel(): void } {
  const timer = setTimeout(onDeadline, timeoutMs);
  timer.unref();
  return { cancel: () => clearTimeout(timer) };
}

/**
 * Run one read-only `agy` metadata command without a shell and with automatic
 * updates disabled: stdin closed, stdout and stderr bounded together, the whole tree retired on timeout or
 * cancellation, and the result published only after the tree has stopped.
 */
export async function runAntigravityMetadataCommand<T>(
  executable: string,
  environment: NodeJS.ProcessEnv,
  cwd: string,
  spec: AntigravityCommandSpec<T>,
  options: AntigravityCommandOptions = {},
): Promise<T> {
  if (options.signal?.aborted) throw spec.failure();
  const requestedTimeout = options.timeoutMs ?? spec.defaultTimeoutMs;
  const timeoutMs = Number.isFinite(requestedTimeout)
    ? Math.max(1, Math.min(requestedTimeout, MAX_TIMEOUT_MS)) : spec.defaultTimeoutMs;
  return await new Promise<T>((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      // Like detection and runs, a metadata read must never self-update the binary.
      const env = {
        ...providerChildEnvironment("antigravity", environment),
        AGY_CLI_DISABLE_AUTO_UPDATE: "true",
        NO_COLOR: "1",
      };
      const invocation = providerProcessInvocation(executable, [...spec.args], env);
      const owned = runtimeOwnedProcessInvocation(invocation.command, invocation.args);
      child = spawnRuntimeOwnedProcess(() => spawn(owned.command, owned.args, {
        cwd, env, shell: false, detached: process.platform !== "win32",
        windowsHide: true, windowsVerbatimArguments: invocation.windowsVerbatimArguments,
        stdio: ["pipe", "pipe", "pipe"],
      }), "provider-capability");
    } catch {
      reject(spec.failure());
      return;
    }

    const terminate = createOwnedProcessTreeTermination(
      child, spec.subject, options.terminateProcessTree,
    );
    const stdout: Buffer[] = [];
    let outputBytes = 0;
    let settled = false;
    let stopping = false;
    let closing = false;
    let failed = false;
    let deadline: { cancel(): void } | undefined;
    const finish = (error?: Error, value?: { result: T }): void => {
      if (settled) return;
      settled = true;
      deadline?.cancel();
      options.signal?.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(value!.result);
    };
    const stop = (): void => {
      failed = true;
      if (settled || stopping || closing) return;
      stopping = true;
      deadline?.cancel();
      void terminate(true).then(
        () => finish(spec.failure()),
        () => finish(new ProcessTreeTerminationError(spec.subject)),
      );
    };
    const abort = (): void => stop();
    const append = (chunk: Buffer, capture: boolean): void => {
      if (settled || stopping) return;
      outputBytes += chunk.byteLength;
      if (outputBytes > MAX_OUTPUT_BYTES) stop();
      else if (capture) stdout.push(chunk);
    };
    child.stdout.on("data", (chunk: Buffer) => append(chunk, true));
    child.stderr.on("data", (chunk: Buffer) => append(chunk, false));
    child.stdin.on("error", stop);
    child.stdout.on("error", stop);
    child.stderr.on("error", stop);
    child.once("error", stop);
    child.once("close", (code) => {
      if (settled || stopping) return;
      closing = true;
      deadline?.cancel();
      // A successful exit is not enough: join the guardian's retirement before
      // publishing metadata or releasing the installation lease.
      void awaitRuntimeOwnedProcessStopped(child).then((confirmed) => {
        if (!confirmed) return finish(new ProcessTreeTerminationError(spec.subject));
        if (failed || options.signal?.aborted || code !== 0) return finish(spec.failure());
        try {
          finish(undefined, { result: spec.parse(Buffer.concat(stdout).toString("utf8")) });
        } catch {
          finish(spec.failure());
        }
      }, () => finish(new ProcessTreeTerminationError(spec.subject)));
    });
    deadline = (options.scheduleDeadline ?? scheduleDeadline)(stop, timeoutMs);
    options.signal?.addEventListener("abort", abort, { once: true });
    child.stdin.end();
    if (options.signal?.aborted) abort();
  });
}
