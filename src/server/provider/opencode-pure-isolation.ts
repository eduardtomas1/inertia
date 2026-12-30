import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  credentialFreeProviderEnvironment,
  type ProviderEnvironment,
} from "../environment";
import type { ProcessTreeTerminator } from "../process-lifecycle";
import {
  createOwnedOpenCodeClient,
  ownedOpenCodeCredentials,
  ownedOpenCodeEnvironment,
} from "./opencode-boundary";
import { CappedProviderBuffer } from "./io";
import {
  acquirePersistentNpmCache,
  hasPersistedIsolationProof,
  persistIsolationProof,
} from "./opencode-isolation-state";
import { OpenCode2Client } from "./opencode2-client";
import { openCode2Environment } from "./opencode2-server";
import {
  OpenCodeServerCleanupUnconfirmedError,
  OpenCodeServerTimeoutError,
  startOwnedOpenCodeServer,
  waitForOpenCodeHealth,
  withOpenCodeRequestDeadline,
} from "./opencode-owned-server";

const PROOF_TIMEOUT_MS = 10_000;
// With project plugins allowed, OpenCode 1.x installs @opencode-ai/plugin into
// every config directory before provider.list answers. isolatedEnvironment
// keeps that to two installs (the global config folder and the project's
// .opencode): about 63 s with a cold npm cache on macOS arm64 for 1.19.6,
// against 97 s for the three installs a separate OPENCODE_CONFIG_DIR causes.
// Only that positive control waits this long; the --pure run, which is the
// security proof, keeps PROOF_TIMEOUT_MS.
const PLUGIN_ALLOWED_PROOF_TIMEOUT_MS = 120_000;
const PLUGIN_OBSERVATION_MS = 5_000;
const MAX_PROOF_CACHE_ENTRIES = 16;
const CLEANUP_FAILURE_RETRY_MS = 60_000;
// Offline or behind a blocking proxy, the plugin-allowed control waits out its
// whole deadline on every refresh. Remember that timeout for the same
// executable, in memory only, and never as a verified result.
const PLUGIN_ALLOWED_TIMEOUT_RETRY_MS = 10 * 60_000;
const proofCache = new Set<string>();
const cleanupFailureCache = new Map<string, number>();
const pluginAllowedTimeoutCache = new Map<string, number>();
const inFlightProofs = new Map<string, Promise<void>>();
const lifetimeInFlightProofs = new WeakMap<AbortSignal, Map<string, Promise<void>>>();

type OpenCodePureIsolationOutcome =
  | "verified"
  | "incompatible"
  | "timed-out"
  | "cancelled"
  | "operational-error";

interface OpenCodePureIsolationProof {
  readonly cleanupConfirmed: boolean;
  readonly outcome: OpenCodePureIsolationOutcome;
}

interface OpenCodePureIsolationProbeOptions {
  /** Test-only observation shortening; production always uses the full window. */
  readonly pluginObservationMs?: number;
  /** Test-only request-deadline shortening; production always uses the full deadline. */
  readonly requestTimeoutMs?: number;
  /** Test-only plugin-allowed deadline shortening; production always uses the full deadline. */
  readonly pluginAllowedRequestTimeoutMs?: number;
  /** Cancels proofs owned by this runtime lifetime without affecting another runtime. */
  readonly signal?: AbortSignal;
  /** Inertia's data directory; holds the proof's persistent npm cache. */
  readonly dataDirectory?: string;
}

export type OpenCodePureIsolationProbe = (
  executable: string,
  version: string | undefined,
  environment: ProviderEnvironment,
  terminateProcessTree: ProcessTreeTerminator,
  options?: OpenCodePureIsolationProbeOptions,
) => Promise<OpenCodePureIsolationProof>;

class OpenCodePureIsolationIncompatibleError extends Error {}

/** The plugin-allowed control's plugin load outlasted its deadline. */
class OpenCodePluginAllowedTimeoutError extends OpenCodeServerTimeoutError {}

class OpenCodePureIsolationCleanupError extends Error {
  constructor(cause: unknown) {
    super("OpenCode isolation-proof cleanup could not be confirmed.", { cause });
    this.name = "OpenCodePureIsolationCleanupError";
  }
}

async function executableIdentity(
  executable: string,
  version: string,
): Promise<string> {
  const resolved = await realpath(executable);
  const metadata = await stat(resolved, { bigint: true });
  if (!metadata.isFile() || metadata.size <= 0n) {
    throw new Error("The selected OpenCode executable is not a regular file.");
  }
  return [
    resolved,
    version,
    metadata.dev,
    metadata.ino,
    metadata.size,
    metadata.mtimeNs,
    // A same-size rewrite in place can restore the old mtime (`touch -r`);
    // the inode change time cannot be set back. Birth time, where the
    // platform reports it, also separates a re-created file.
    metadata.ctimeNs,
    metadata.birthtimeNs,
  ].join("\0");
}

function isolatedEnvironment(
  root: string,
  source: NodeJS.ProcessEnv,
  npmCache: string,
  version2: boolean,
): NodeJS.ProcessEnv {
  // The credential-free base drops every inherited npm_config_* spelling, so
  // these are the child's only npm settings on case-insensitive Windows.
  // OpenCode's embedded npm install can hang in its audit step until the
  // plugin-allowed deadline, which also keeps an app update from installing.
  // The proof root is discarded, so an audit of it has no use.
  const environment = credentialFreeProviderEnvironment(source);
  const home = join(root, "home");
  const temporary = join(root, "tmp");
  const xdgConfig = join(root, "xdg-config");
  // OpenCode 1.x reads config from, and installs @opencode-ai/plugin into,
  // both $XDG_CONFIG_HOME/opencode and OPENCODE_CONFIG_DIR. Both are empty
  // folders inside the proof root, so pointing them at one folder loads the
  // same (absent) global config with one install fewer. The 2.x proof writes
  // its global plugin into a folder of its own, so it keeps a separate one.
  const configDirectory = version2 ? join(root, "opencode-config") : join(xdgConfig, "opencode");
  return {
    ...environment,
    APPDATA: join(root, "appdata"),
    HOME: home,
    LOCALAPPDATA: join(root, "local-appdata"),
    npm_config_audit: "false",
    npm_config_cache: npmCache,
    OPENCODE_CONFIG_DIR: configDirectory,
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    TEMP: temporary,
    TMP: temporary,
    TMPDIR: temporary,
    USERPROFILE: home,
    XDG_CACHE_HOME: join(root, "xdg-cache"),
    XDG_CONFIG_HOME: xdgConfig,
    XDG_DATA_HOME: join(root, "xdg-data"),
  };
}

async function waitForSentinel(
  sentinel: string,
  shouldExist: boolean,
  observationMs: number,
  signal?: AbortSignal,
): Promise<void> {
  const sentinelExists = async (): Promise<boolean> => {
    try {
      await stat(sentinel);
      return true;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error
        && error.code === "ENOENT") return false;
      throw error;
    }
  };
  const deadline = performance.now() + observationMs;
  do {
    if (signal?.aborted) {
      throw new Error("OpenCode isolation proof was cancelled.");
    }
    const exists = await sentinelExists();
    if (exists === shouldExist) {
      if (shouldExist) return;
    } else if (!shouldExist) {
      throw new OpenCodePureIsolationIncompatibleError("OpenCode --pure executed an external project plugin.");
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  } while (performance.now() < deadline);
  const exists = await sentinelExists();
  if (shouldExist && !exists) {
    throw new OpenCodePureIsolationIncompatibleError("OpenCode did not discover the isolation-proof project plugin.");
  }
  if (!shouldExist && exists) {
    throw new OpenCodePureIsolationIncompatibleError("OpenCode --pure executed an external project plugin.");
  }
}

async function exerciseServer(
  executable: string,
  root: string,
  environment: NodeJS.ProcessEnv,
  terminateProcessTree: ProcessTreeTerminator,
  pure: boolean,
  sentinel: string,
  expectedVersion: string,
  observationMs: number,
  requestTimeoutMs: number,
  pluginLoadTimeoutMs: number,
  signal: AbortSignal,
): Promise<void> {
  const credentials = ownedOpenCodeCredentials(environment);
  const version2 = expectedVersion.replace(/^v/u, "").startsWith("2.");
  const serverEnvironment = version2
    ? pure ? openCode2Environment(environment, environment.OPENCODE_CONFIG_DIR!, credentials.password, expectedVersion)
      : { ...environment, OPENCODE_PASSWORD: credentials.password }
    : ownedOpenCodeEnvironment(environment, credentials);
  let started: Awaited<ReturnType<typeof startOwnedOpenCodeServer>>;
  try {
    started = await startOwnedOpenCodeServer(
      executable,
      root,
      serverEnvironment,
      new CappedProviderBuffer(16 * 1024),
      terminateProcessTree,
      "OpenCode isolation-proof server process tree",
      signal,
      pure && !version2,
    );
  } catch (error) {
    if (error instanceof OpenCodeServerCleanupUnconfirmedError) {
      throw new OpenCodePureIsolationCleanupError(error);
    }
    throw error;
  }
  let operationError: unknown;
  try {
    if (version2) {
      const client = new OpenCode2Client(started.url, credentials.password, { signal, timeoutMs: requestTimeoutMs });
      const info = await client.request("GET", "/api/info");
      if (!info || typeof info !== "object" || !("version" in info) || info.version !== expectedVersion.replace(/^v/u, "")) {
        throw new OpenCodePureIsolationIncompatibleError("OpenCode isolation proof observed a different executable version.");
      }
      await client.request("GET", `/api/model?directory=${encodeURIComponent(root)}`);
      await waitForSentinel(sentinel, !pure, observationMs, signal);
      await waitForSentinel(`${sentinel}-global`, !pure, observationMs, signal);
    } else {
    const client = createOwnedOpenCodeClient(started.url, root, credentials);
    await waitForOpenCodeHealth(
      client,
      started.child,
      requestTimeoutMs,
      signal,
    );
    const health = await withOpenCodeRequestDeadline(
      requestTimeoutMs,
      "Timed out reading the OpenCode isolation-proof version.",
      async (signal) => await client.global.health({ signal, throwOnError: true }),
      signal,
    );
    if (health.data?.version?.replace(/^v/u, "") !== expectedVersion.replace(/^v/u, "")) {
      throw new OpenCodePureIsolationIncompatibleError("OpenCode isolation proof observed a different executable version.");
    }
    await withOpenCodeRequestDeadline(
      pluginLoadTimeoutMs,
      "Timed out exercising the OpenCode isolation-proof server.",
      async (signal) => {
        await client.provider.list(
          { directory: root },
          { signal, throwOnError: true },
        );
        await client.app.agents(
          { directory: root },
          { signal, throwOnError: true },
        );
      },
      signal,
    ).catch((error: unknown) => {
      if (!pure && error instanceof OpenCodeServerTimeoutError && !signal.aborted) {
        throw new OpenCodePluginAllowedTimeoutError(error.message, { cause: error });
      }
      throw error;
    });
    await waitForSentinel(sentinel, !pure, observationMs, signal);
    }
  } catch (error) {
    operationError = error;
  }
  try {
    await started.terminate(true);
  } catch (cleanupError) {
    throw new OpenCodePureIsolationCleanupError(new AggregateError(
      operationError ? [operationError, cleanupError] : [cleanupError],
      "OpenCode isolation proof and cleanup failed.",
    ));
  }
  if (operationError) throw operationError;
}

async function runProof(
  executable: string,
  version: string,
  environment: ProviderEnvironment,
  terminateProcessTree: ProcessTreeTerminator,
  observationMs: number,
  requestTimeoutMs: number,
  pluginAllowedRequestTimeoutMs: number,
  signal: AbortSignal,
  dataDirectory: string | undefined,
): Promise<void> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "inertia-opencode-isolation-")));
  let preserveForCleanupFailure = false;
  // Without a usable data directory the cache stays inside the discarded
  // proof root, as before: never the user's own ~/.npm.
  const persistentCache = dataDirectory
    ? await acquirePersistentNpmCache(dataDirectory, version).catch(() => undefined)
    : undefined;
  try {
    if (process.platform !== "win32") await chmod(root, 0o700);
    const pluginDirectory = join(root, ".opencode", "plugins");
    const sentinel = join(root, `plugin-${randomUUID()}`);
    await mkdir(pluginDirectory, { recursive: true, mode: 0o700 });
    const plugin = join(pluginDirectory, "inertia-isolation-proof.js");
    const version2 = version.replace(/^v/u, "").startsWith("2.");
    await writeFile(plugin, [
      'import { writeFileSync } from "node:fs";',
      `writeFileSync(${JSON.stringify(sentinel)}, "executed", "utf8");`,
      "export const InertiaIsolationProof = async () => ({});",
      ...(version2 ? ['export default { id: "inertia-isolation-proof", setup: async () => {} };'] : []),
      "",
    ].join("\n"), { encoding: "utf8", mode: 0o600 });
    const proofEnvironment = isolatedEnvironment(
      root,
      environment.env,
      persistentCache?.path ?? join(root, "npm-cache"),
      version2,
    );
    for (const path of [
      proofEnvironment.APPDATA,
      proofEnvironment.HOME,
      proofEnvironment.LOCALAPPDATA,
      proofEnvironment.OPENCODE_CONFIG_DIR,
      proofEnvironment.TMPDIR,
      proofEnvironment.XDG_CACHE_HOME,
      proofEnvironment.XDG_CONFIG_HOME,
      proofEnvironment.XDG_DATA_HOME,
    ]) {
      if (path) await mkdir(path, { recursive: true, mode: 0o700 });
    }
    if (version2) {
      proofEnvironment.OPENCODE_DISABLE_MODELS_FETCH = "1";
      proofEnvironment.OPENCODE_DB = join(root, "proof.db");
      const globalPlugins = join(proofEnvironment.OPENCODE_CONFIG_DIR!, "plugins");
      await mkdir(globalPlugins, { recursive: true, mode: 0o700 });
      await writeFile(join(globalPlugins, "inertia-global-proof.js"), [
        'import { writeFileSync } from "node:fs";',
        `writeFileSync(${JSON.stringify(`${sentinel}-global`)}, "executed", "utf8");`,
        'export default { id: "inertia-global-isolation-proof", setup: async () => {} };',
      ].join("\n"), { mode: 0o600 });
    }
    await exerciseServer(
      executable,
      root,
      proofEnvironment,
      terminateProcessTree,
      false,
      sentinel,
      version,
      observationMs,
      requestTimeoutMs,
      pluginAllowedRequestTimeoutMs,
      signal,
    );
    await unlink(sentinel);
    if (version2) await unlink(`${sentinel}-global`);
    await exerciseServer(
      executable,
      root,
      proofEnvironment,
      terminateProcessTree,
      true,
      sentinel,
      version,
      observationMs,
      requestTimeoutMs,
      requestTimeoutMs,
      signal,
    );
  } catch (error) {
    preserveForCleanupFailure = error instanceof OpenCodePureIsolationCleanupError;
    throw error;
  } finally {
    persistentCache?.release();
    if (!preserveForCleanupFailure) {
      await rm(root, { recursive: true, force: true });
    }
  }
}

function rememberProof(identity: string): void {
  if (proofCache.has(identity)) return;
  if (proofCache.size >= MAX_PROOF_CACHE_ENTRIES) {
    proofCache.delete(proofCache.values().next().value as string);
  }
  proofCache.add(identity);
}

export function openCodePureIsolationProbeWithDataDirectory(
  dataDirectory: string,
): OpenCodePureIsolationProbe {
  return async (executable, version, environment, terminateProcessTree, options) =>
    await probeOpenCodePureIsolation(
      executable,
      version,
      environment,
      terminateProcessTree,
      { ...options, dataDirectory },
    );
}

/** The user's Refresh: forget remembered failures, never verified proofs. */
export function clearOpenCodePureIsolationFailures(): void {
  cleanupFailureCache.clear();
  pluginAllowedTimeoutCache.clear();
}

export const probeOpenCodePureIsolation: OpenCodePureIsolationProbe = async (
  executable,
  version,
  environment,
  terminateProcessTree,
  options,
) => {
  let identity: string | undefined;
  try {
    if (options?.signal?.aborted) {
      throw new Error("OpenCode isolation proof was cancelled.");
    }
    if (!version) throw new OpenCodePureIsolationIncompatibleError("OpenCode did not report a usable version.");
    const observationMs = process.env.NODE_ENV === "test"
      && Number.isSafeInteger(options?.pluginObservationMs)
      && (options?.pluginObservationMs ?? 0) > 0
      ? Math.min(options?.pluginObservationMs ?? PLUGIN_OBSERVATION_MS, PLUGIN_OBSERVATION_MS)
      : PLUGIN_OBSERVATION_MS;
    const requestTimeoutMs = process.env.NODE_ENV === "test"
      && Number.isSafeInteger(options?.requestTimeoutMs)
      && (options?.requestTimeoutMs ?? 0) > 0
      ? Math.min(options?.requestTimeoutMs ?? PROOF_TIMEOUT_MS, PROOF_TIMEOUT_MS)
      : PROOF_TIMEOUT_MS;
    const pluginAllowedRequestTimeoutMs = process.env.NODE_ENV === "test"
      && Number.isSafeInteger(options?.pluginAllowedRequestTimeoutMs)
      && (options?.pluginAllowedRequestTimeoutMs ?? 0) > 0
      ? Math.min(
        options?.pluginAllowedRequestTimeoutMs ?? PLUGIN_ALLOWED_PROOF_TIMEOUT_MS,
        PLUGIN_ALLOWED_PROOF_TIMEOUT_MS,
      )
      : PLUGIN_ALLOWED_PROOF_TIMEOUT_MS;
    identity = await executableIdentity(executable, version);
    const cleanupFailedAt = cleanupFailureCache.get(identity);
    if (
      cleanupFailedAt !== undefined
      && performance.now() - cleanupFailedAt < CLEANUP_FAILURE_RETRY_MS
    ) {
      return { cleanupConfirmed: false, outcome: "operational-error" };
    }
    cleanupFailureCache.delete(identity);
    if (proofCache.has(identity)) {
      return { cleanupConfirmed: true, outcome: "verified" };
    }
    if (
      options?.dataDirectory
      && await hasPersistedIsolationProof(options.dataDirectory, identity)
    ) {
      rememberProof(identity);
      return { cleanupConfirmed: true, outcome: "verified" };
    }
    const pluginAllowedTimedOutAt = pluginAllowedTimeoutCache.get(identity);
    if (
      pluginAllowedTimedOutAt !== undefined
      && performance.now() - pluginAllowedTimedOutAt < PLUGIN_ALLOWED_TIMEOUT_RETRY_MS
    ) {
      return { cleanupConfirmed: true, outcome: "timed-out" };
    }
    pluginAllowedTimeoutCache.delete(identity);
    const proofKey = identity;
    const lifetimeSignal = options?.signal;
    let scopedProofs = lifetimeSignal
      ? lifetimeInFlightProofs.get(lifetimeSignal)
      : inFlightProofs;
    if (!scopedProofs && lifetimeSignal) {
      scopedProofs = new Map<string, Promise<void>>();
      lifetimeInFlightProofs.set(lifetimeSignal, scopedProofs);
    }
    if (!scopedProofs) throw new Error("OpenCode isolation proof scope is unavailable.");
    let proof = scopedProofs.get(proofKey);
    if (!proof) {
      const proofSignal = lifetimeSignal ?? new AbortController().signal;
      proof = (async () => {
        await runProof(
          executable,
          version,
          environment,
          terminateProcessTree,
          observationMs,
          requestTimeoutMs,
          pluginAllowedRequestTimeoutMs,
          proofSignal,
          options?.dataDirectory,
        );
        if (await executableIdentity(executable, version) !== proofKey) {
          throw new Error("The selected OpenCode executable changed during isolation proof.");
        }
        rememberProof(proofKey);
        if (options?.dataDirectory) {
          await persistIsolationProof(options.dataDirectory, proofKey);
        }
      })();
      scopedProofs.set(proofKey, proof);
      void proof.then(
        () => {
          if (scopedProofs.get(proofKey) === proof) {
            scopedProofs.delete(proofKey);
          }
        },
        () => {
          if (scopedProofs.get(proofKey) === proof) {
            scopedProofs.delete(proofKey);
          }
        },
      );
    }
    await proof;
    if (options?.signal?.aborted) {
      throw new Error("OpenCode isolation proof was cancelled.");
    }
    return { cleanupConfirmed: true, outcome: "verified" };
  } catch (error) {
    if (identity && error instanceof OpenCodePureIsolationCleanupError) {
      cleanupFailureCache.set(identity, performance.now());
    }
    if (
      identity
      && error instanceof OpenCodePluginAllowedTimeoutError
      && !options?.signal?.aborted
    ) {
      if (pluginAllowedTimeoutCache.size >= MAX_PROOF_CACHE_ENTRIES) {
        pluginAllowedTimeoutCache.delete(pluginAllowedTimeoutCache.keys().next().value as string);
      }
      pluginAllowedTimeoutCache.set(identity, performance.now());
    }
    if (error instanceof OpenCodePureIsolationCleanupError) {
      return { cleanupConfirmed: false, outcome: "operational-error" };
    }
    return {
      cleanupConfirmed: true,
      outcome: options?.signal?.aborted ? "cancelled"
        : error instanceof OpenCodePureIsolationIncompatibleError ? "incompatible"
          : error instanceof OpenCodeServerTimeoutError ? "timed-out"
            : "operational-error",
    };
  }
};
