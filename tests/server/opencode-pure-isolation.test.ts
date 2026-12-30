import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const NPM_CACHE_NAME = "npm-cache";

const proofFixture = vi.hoisted(() => ({
  clientCreationFails: false,
  cleanupFails: false,
  controlSkipsPlugin: false,
  controlProviderListDelayMs: 0,
  deadlines: [] as Array<{ pure: boolean | undefined; timeoutMs: number }>,
  healthVersion: "1.18.26",
  neverResolveVersionHealth: false,
  pureLoadsPlugin: false,
  pureLoadsPluginAfterMs: null as number | null,
  pureProviderListDelayMs: 0,
  pureWallClockStepMs: 0,
  restoreWallClock: (): void => undefined,
  startupTimesOut: false,
  starts: [] as Array<{
    environment: NodeJS.ProcessEnv;
    executable: string;
    npmCacheExisted: boolean;
    pure: boolean;
    root: string;
  }>,
  terminateCalls: 0,
}));

vi.mock("../../src/server/provider/opencode-boundary", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("../../src/server/provider/opencode-boundary")
  >();
  return {
    ...original,
    createOwnedOpenCodeClient: () => {
      if (proofFixture.clientCreationFails) {
        throw new Error("fixture client construction failed");
      }
      return {
        app: {
          agents: vi.fn(async () => ({ data: [] })),
        },
        global: {
          health: vi.fn(async () => proofFixture.neverResolveVersionHealth
            ? await new Promise<never>(() => undefined)
            : { data: { healthy: true, version: proofFixture.healthVersion } }),
        },
        provider: {
          list: vi.fn(async () => {
            const delayMs = proofFixture.starts.at(-1)?.pure
              ? proofFixture.pureProviderListDelayMs
              : proofFixture.controlProviderListDelayMs;
            if (delayMs > 0) {
              await new Promise((resolve) => setTimeout(resolve, delayMs).unref());
            }
            return { data: { all: [], connected: [], default: {} } };
          }),
        },
      };
    },
  };
});

vi.mock("../../src/server/provider/opencode-owned-server", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("../../src/server/provider/opencode-owned-server")
  >();
  return {
    ...original,
    startOwnedOpenCodeServer: vi.fn(async (
      executable: string,
      root: string,
      environment: NodeJS.ProcessEnv,
      _output: unknown,
      _terminate: unknown,
      _subject: string,
      _signal: AbortSignal | undefined,
      pure: boolean,
    ) => {
      const npmCache = environment.npm_config_cache;
      proofFixture.starts.push({
        environment,
        executable,
        npmCacheExisted: npmCache !== undefined && existsSync(npmCache),
        pure,
        root,
      });
      if (proofFixture.startupTimesOut) {
        throw new original.OpenCodeServerTimeoutError(
          "Timed out waiting for the OpenCode server to start.",
        );
      }
      const plugin = readFileSync(
        join(root, ".opencode", "plugins", "inertia-isolation-proof.js"),
        "utf8",
      );
      const encodedSentinel = /writeFileSync\(("(?:[^"\\]|\\.)*")/u.exec(plugin)?.[1];
      if (!encodedSentinel) throw new Error("The proof fixture could not find its sentinel.");
      if (pure ? proofFixture.pureLoadsPlugin : !proofFixture.controlSkipsPlugin) {
        writeFileSync(JSON.parse(encodedSentinel) as string, "executed", "utf8");
      }
      const delayedPluginMs = proofFixture.pureLoadsPluginAfterMs;
      if (pure && delayedPluginMs !== null) {
        setTimeout(() => {
          void writeFile(JSON.parse(encodedSentinel) as string, "executed", "utf8")
            .catch(() => undefined);
        }, delayedPluginMs);
      }
      if (pure && proofFixture.pureWallClockStepMs !== 0) {
        const wallClockNow = Date.now.bind(Date);
        let steps = 0;
        const wallClock = vi.spyOn(Date, "now").mockImplementation(() => {
          steps += 1;
          return wallClockNow() + steps * proofFixture.pureWallClockStepMs;
        });
        proofFixture.restoreWallClock = () => wallClock.mockRestore();
      }
      return {
        child: { exitCode: null, signalCode: null },
        terminate: async () => {
          proofFixture.terminateCalls += 1;
          if (proofFixture.cleanupFails) throw new Error("fixture cleanup failed");
        },
        url: "http://127.0.0.1:1",
      };
    }),
    waitForOpenCodeHealth: vi.fn(async (_client: unknown, _child: unknown, timeoutMs: number) => {
      proofFixture.deadlines.push({ pure: proofFixture.starts.at(-1)?.pure, timeoutMs });
    }),
    withOpenCodeRequestDeadline: vi.fn(async (
      timeoutMs: number,
      ...rest: Parameters<typeof original.withOpenCodeRequestDeadline> extends [unknown, ...infer Rest] ? Rest : never
    ) => {
      proofFixture.deadlines.push({ pure: proofFixture.starts.at(-1)?.pure, timeoutMs });
      return await original.withOpenCodeRequestDeadline(timeoutMs, ...rest);
    }),
  };
});

import {
  clearOpenCodePureIsolationFailures,
  openCodePureIsolationProbeWithDataDirectory,
  probeOpenCodePureIsolation,
} from "../../src/server/provider/opencode-pure-isolation";

describe("selected OpenCode semantic isolation", () => {
  const roots: string[] = [];
  const selectedExecutable = (): string => {
    const root = mkdtempSync(join(tmpdir(), "inertia-opencode-selected-"));
    roots.push(root);
    const executable = join(root, "opencode");
    writeFileSync(executable, "selected executable", "utf8");
    return executable;
  };

  afterEach(() => {
    proofFixture.clientCreationFails = false;
    proofFixture.cleanupFails = false;
    proofFixture.controlSkipsPlugin = false;
    proofFixture.controlProviderListDelayMs = 0;
    proofFixture.deadlines = [];
    proofFixture.healthVersion = "1.18.26";
    proofFixture.neverResolveVersionHealth = false;
    proofFixture.pureLoadsPlugin = false;
    proofFixture.pureLoadsPluginAfterMs = null;
    proofFixture.pureProviderListDelayMs = 0;
    proofFixture.pureWallClockStepMs = 0;
    proofFixture.restoreWallClock();
    proofFixture.restoreWallClock = () => undefined;
    proofFixture.startupTimesOut = false;
    proofFixture.starts.length = 0;
    proofFixture.terminateCalls = 0;
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("proves the exact selected executable once and reuses its successful proof", async () => {
    const executable = selectedExecutable();
    const prove = async () => await probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    );
    await expect(prove()).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
    await expect(prove()).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
    expect(proofFixture.starts.map(({ executable, pure }) => ({ executable, pure })))
      .toEqual([
        { executable, pure: false },
        { executable, pure: true },
      ]);
    expect(proofFixture.terminateCalls).toBe(2);
  });

  it("points OpenCode 1.x's config folder at XDG_CONFIG_HOME/opencode so the plugin installs once there", async () => {
    await expect(probeOpenCodePureIsolation(
      selectedExecutable(),
      "1.18.26",
      { env: { ...process.env, OPENCODE_CONFIG_DIR: "/user/opencode", XDG_CONFIG_HOME: "/user/config" }, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
    expect(proofFixture.starts).toHaveLength(2);
    for (const { environment, root } of proofFixture.starts) {
      expect(environment.XDG_CONFIG_HOME).toBe(join(root, "xdg-config"));
      expect(environment.OPENCODE_CONFIG_DIR).toBe(join(root, "xdg-config", "opencode"));
      expect(environment.HOME).toBe(join(root, "home"));
    }
  });

  it("shares one proof across concurrent callers", async () => {
    const executable = selectedExecutable();
    const prove = async () => await probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    );

    await expect(Promise.all(Array.from({ length: 12 }, prove))).resolves.toEqual(
      Array.from(
        { length: 12 },
        () => ({ cleanupConfirmed: true, outcome: "verified" }),
      ),
    );
    expect(proofFixture.starts.map(({ executable, pure }) => ({ executable, pure })))
      .toEqual([
        { executable, pure: false },
        { executable, pure: true },
      ]);
    expect(proofFixture.terminateCalls).toBe(2);
  });

  it("cancels only the proof owned by the matching runtime lifetime", async () => {
    const executable = selectedExecutable();
    proofFixture.neverResolveVersionHealth = true;
    const firstLifetime = new AbortController();
    const secondLifetime = new AbortController();
    const prove = (signal: AbortSignal) => probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1, requestTimeoutMs: 5_000, signal },
    );

    const first = prove(firstLifetime.signal);
    const second = prove(secondLifetime.signal);
    await vi.waitFor(() => expect(proofFixture.starts).toHaveLength(2), { timeout: 10_000 });
    firstLifetime.abort();
    await expect(first).resolves.toEqual({
      cleanupConfirmed: true,
      outcome: "cancelled",
    });
    expect(proofFixture.terminateCalls).toBe(1);

    secondLifetime.abort();
    await expect(second).resolves.toEqual({
      cleanupConfirmed: true,
      outcome: "cancelled",
    });
    expect(proofFixture.terminateCalls).toBe(2);
  });

  it("invalidates successful proofs on executable identity or version changes", async () => {
    const executable = selectedExecutable();
    const prove = async (version: string) => await probeOpenCodePureIsolation(
      executable,
      version,
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    );
    await expect(prove("1.18.26")).resolves.toMatchObject({ outcome: "verified" });
    const changedTime = new Date(Date.now() + 60_000);
    utimesSync(executable, changedTime, changedTime);
    await expect(prove("1.18.26")).resolves.toMatchObject({ outcome: "verified" });
    writeFileSync(executable, "changed selected executable identity", "utf8");
    await expect(prove("1.18.26")).resolves.toMatchObject({ outcome: "verified" });
    const replacement = `${executable}.replacement`;
    writeFileSync(replacement, "replacement selected executable", "utf8");
    rmSync(executable);
    renameSync(replacement, executable);
    await expect(prove("1.18.26")).resolves.toMatchObject({ outcome: "verified" });
    proofFixture.healthVersion = "1.18.27";
    await expect(prove("1.18.27")).resolves.toMatchObject({ outcome: "verified" });
    expect(proofFixture.starts).toHaveLength(10);
  });

  it("rejects a pure server that executes the project plugin", async () => {
    const executable = selectedExecutable();
    proofFixture.pureLoadsPlugin = true;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "incompatible" });
    proofFixture.pureLoadsPlugin = false;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
    expect(proofFixture.starts).toHaveLength(4);
  });

  it("rejects version substitution and distinguishes unconfirmed cleanup", async () => {
    const executable = selectedExecutable();
    proofFixture.healthVersion = "1.18.25";
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "incompatible" });

    proofFixture.healthVersion = "1.18.26";
    proofFixture.cleanupFails = true;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    )).resolves.toEqual({ cleanupConfirmed: false, outcome: "operational-error" });
    const startsAfterCleanupFailure = proofFixture.starts.length;
    const terminationsAfterCleanupFailure = proofFixture.terminateCalls;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    )).resolves.toEqual({ cleanupConfirmed: false, outcome: "operational-error" });
    expect(proofFixture.starts).toHaveLength(startsAfterCleanupFailure);
    expect(proofFixture.terminateCalls).toBe(terminationsAfterCleanupFailure);
  });

  it.each(["the retry window passes", "Refresh clears it"] as const)(
    "proves the executable again after a cleanup failure once %s",
    async (recovery) => {
      const executable = selectedExecutable();
      const prove = async () => await probeOpenCodePureIsolation(
        executable,
        "1.18.26",
        { env: process.env, pathEntries: [] },
        vi.fn(),
        { pluginObservationMs: 1 },
      );
      proofFixture.cleanupFails = true;
      await expect(prove()).resolves.toEqual({ cleanupConfirmed: false, outcome: "operational-error" });
      proofFixture.cleanupFails = false;
      await expect(prove()).resolves.toEqual({ cleanupConfirmed: false, outcome: "operational-error" });
      const startsBeforeRecovery = proofFixture.starts.length;

      const monotonicNow = performance.now.bind(performance);
      const clock = recovery === "the retry window passes"
        ? vi.spyOn(performance, "now").mockImplementation(() => monotonicNow() + 60_001)
        : null;
      if (!clock) clearOpenCodePureIsolationFailures();
      try {
        await expect(prove()).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      } finally {
        clock?.mockRestore();
      }
      expect(proofFixture.starts.length).toBeGreaterThan(startsBeforeRecovery);
    },
  );

  it("bounds a version health request that never resolves and still cleans up", async () => {
    const executable = selectedExecutable();
    proofFixture.neverResolveVersionHealth = true;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1, requestTimeoutMs: 5 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "timed-out" });
    expect(proofFixture.starts).toHaveLength(1);
    expect(proofFixture.terminateCalls).toBe(1);
  });

  it("lets the plugin-allowed control outlast the --pure request deadline", async () => {
    // OpenCode 1.19 installs its plugin package before provider.list answers
    // in a fresh home; the control run must not inherit the --pure deadline.
    const executable = selectedExecutable();
    proofFixture.healthVersion = "1.19.6";
    proofFixture.controlProviderListDelayMs = 300;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.19.6",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1, requestTimeoutMs: 50, pluginAllowedRequestTimeoutMs: 5_000 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
    expect(proofFixture.starts.map(({ pure }) => pure)).toEqual([false, true]);
    expect(proofFixture.terminateCalls).toBe(2);
  });

  it("still times out a slow --pure run and stops both servers", async () => {
    const executable = selectedExecutable();
    proofFixture.healthVersion = "1.19.6";
    proofFixture.pureProviderListDelayMs = 300;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.19.6",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1, requestTimeoutMs: 50, pluginAllowedRequestTimeoutMs: 5_000 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "timed-out" });
    expect(proofFixture.starts.map(({ pure }) => pure)).toEqual([false, true]);
    expect(proofFixture.terminateCalls).toBe(2);
  });

  it("bounds a plugin-allowed control that never finishes loading", async () => {
    const executable = selectedExecutable();
    proofFixture.healthVersion = "1.19.6";
    proofFixture.controlProviderListDelayMs = 5_000;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.19.6",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1, requestTimeoutMs: 50, pluginAllowedRequestTimeoutMs: 100 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "timed-out" });
    expect(proofFixture.starts).toHaveLength(1);
    expect(proofFixture.terminateCalls).toBe(1);
  });

  it("waits 120 s for the plugin-allowed control's plugin load and 10 s for every other request", async () => {
    // No test overrides: the production deadlines.
    const executable = selectedExecutable();
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
    expect(proofFixture.deadlines).toEqual([
      { pure: false, timeoutMs: 10_000 },
      { pure: false, timeoutMs: 10_000 },
      { pure: false, timeoutMs: 120_000 },
      { pure: true, timeoutMs: 10_000 },
      { pure: true, timeoutMs: 10_000 },
      { pure: true, timeoutMs: 10_000 },
    ]);
  });

  describe("plugin-allowed timeouts", () => {
    const timingOut = (executable: string, version = "1.19.6") => async () =>
      await probeOpenCodePureIsolation(
        executable,
        version,
        { env: process.env, pathEntries: [] },
        vi.fn(),
        { pluginObservationMs: 1, requestTimeoutMs: 50, pluginAllowedRequestTimeoutMs: 100 },
      );
    const timedOut = { cleanupConfirmed: true, outcome: "timed-out" };

    it("does not wait out the same executable's plugin load again for ten minutes", async () => {
      const prove = timingOut(selectedExecutable());
      proofFixture.healthVersion = "1.19.6";
      proofFixture.controlProviderListDelayMs = 5_000;
      await expect(prove()).resolves.toEqual(timedOut);
      expect(proofFixture.starts).toHaveLength(1);
      await expect(prove()).resolves.toEqual(timedOut);
      expect(proofFixture.starts).toHaveLength(1);

      proofFixture.controlProviderListDelayMs = 0;
      const monotonicNow = performance.now.bind(performance);
      const clock = vi.spyOn(performance, "now").mockImplementation(() => monotonicNow() + 9 * 60_000);
      try {
        await expect(prove()).resolves.toEqual(timedOut);
        expect(proofFixture.starts).toHaveLength(1);
        clock.mockImplementation(() => monotonicNow() + 10 * 60_000 + 1);
        await expect(prove()).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      } finally {
        clock.mockRestore();
      }
      expect(proofFixture.starts).toHaveLength(3);
    });

    it("forgets a remembered timeout when the user refreshes", async () => {
      const prove = timingOut(selectedExecutable());
      proofFixture.healthVersion = "1.19.6";
      proofFixture.controlProviderListDelayMs = 5_000;
      await expect(prove()).resolves.toEqual(timedOut);
      proofFixture.controlProviderListDelayMs = 0;
      clearOpenCodePureIsolationFailures();
      await expect(prove()).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      expect(proofFixture.starts).toHaveLength(3);
    });

    it("never persists a timeout and never remembers a --pure timeout", async () => {
      const data = realpathSync(mkdtempSync(join(tmpdir(), "inertia-opencode-data-")));
      roots.push(data);
      const executable = selectedExecutable();
      proofFixture.healthVersion = "1.19.6";
      proofFixture.controlProviderListDelayMs = 5_000;
      const persistent = openCodePureIsolationProbeWithDataDirectory(data);
      const options = { pluginObservationMs: 1, requestTimeoutMs: 50, pluginAllowedRequestTimeoutMs: 100 };
      await expect(persistent(executable, "1.19.6", { env: process.env, pathEntries: [] }, vi.fn(), options))
        .resolves.toEqual(timedOut);
      expect(existsSync(join(data, "providers", "opencode-isolation", "verified-proofs.json"))).toBe(false);
      // A restart forgets it.
      vi.resetModules();
      const restarted = await import("../../src/server/provider/opencode-pure-isolation");
      await expect(restarted.openCodePureIsolationProbeWithDataDirectory(data)(
        executable, "1.19.6", { env: process.env, pathEntries: [] }, vi.fn(), options,
      )).resolves.toEqual(timedOut);
      expect(proofFixture.starts).toHaveLength(2);

      const pureTimeout = timingOut(selectedExecutable());
      proofFixture.controlProviderListDelayMs = 0;
      proofFixture.pureProviderListDelayMs = 300;
      await expect(pureTimeout()).resolves.toEqual(timedOut);
      await expect(pureTimeout()).resolves.toEqual(timedOut);
      expect(proofFixture.starts.slice(2).map(({ pure }) => pure)).toEqual([false, true, false, true]);
    });
  });

  describe("npm cache", () => {
    const dataDirectory = (): string => {
      const root = mkdtempSync(join(tmpdir(), "inertia-opencode-data-"));
      roots.push(root);
      return realpathSync(root);
    };
    const npmCaches = (): Array<string | undefined> =>
      proofFixture.starts.map(({ environment }) => environment.npm_config_cache);
    const cacheRoot = (data: string): string =>
      join(data, "providers", "opencode-isolation", "npm-cache");
    const prove = async (
      data: string | undefined,
      version = "1.19.6",
      env: NodeJS.ProcessEnv = process.env,
    ) => {
      proofFixture.healthVersion = version;
      const probe = data
        ? openCodePureIsolationProbeWithDataDirectory(data)
        : probeOpenCodePureIsolation;
      return await probe(
        selectedExecutable(),
        version,
        { env, pathEntries: [] },
        vi.fn(),
        { pluginObservationMs: 1 },
      );
    };

    it("keeps one persistent owner-only cache per OpenCode version in the data directory", async () => {
      const data = dataDirectory();
      await expect(prove(data, "1.19.6", {
        ...process.env,
        NPM_CONFIG_CACHE: "/user/npm-cache",
        npm_config_cache: "/user/other-npm-cache",
      })).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      const [cache] = npmCaches();
      expect(cache).toBeDefined();
      expect(cache!.startsWith(`${cacheRoot(data)}${sep}`)).toBe(true);
      expect(npmCaches()).toEqual([cache, cache]);
      for (const { environment } of proofFixture.starts) {
        expect(Object.keys(environment).filter((key) => key.toUpperCase() === "NPM_CONFIG_CACHE"))
          .toEqual(["npm_config_cache"]);
      }
      expect(existsSync(cache!)).toBe(true);
      if (process.platform !== "win32") {
        for (const path of [
          join(data, "providers"),
          join(data, "providers", "opencode-isolation"),
          cacheRoot(data),
          cache!,
        ]) {
          expect(statSync(path).mode & 0o777).toBe(0o700);
        }
      }

      // A later proof of another executable with the same version reuses the
      // warm cache even though each proof root is discarded.
      writeFileSync(join(cache!, "warm"), "cached", "utf8");
      await expect(prove(data)).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      expect(npmCaches().slice(2)).toEqual([cache, cache]);
      expect(proofFixture.starts[2]!.npmCacheExisted).toBe(true);
      expect(readFileSync(join(cache!, "warm"), "utf8")).toBe("cached");
    });

    it("turns off the npm audit that can hang OpenCode's plugin install", async () => {
      await expect(prove(dataDirectory(), "1.19.6", {
        ...process.env,
        NPM_CONFIG_AUDIT: "true",
        npm_config_audit: "true",
      })).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      expect(proofFixture.starts).toHaveLength(2);
      for (const { environment } of proofFixture.starts) {
        expect(Object.entries(environment).filter(([key]) => key.toUpperCase() === "NPM_CONFIG_AUDIT"))
          .toEqual([["npm_config_audit", "false"]]);
      }
    });

    it("removes the cache of a version that is no longer being proven", async () => {
      const data = dataDirectory();
      await prove(data, "1.19.6");
      const previous = npmCaches()[0]!;
      expect(existsSync(previous)).toBe(true);
      await expect(prove(data, "1.19.7")).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      const current = npmCaches()[2]!;
      expect(current).not.toBe(previous);
      expect(existsSync(current)).toBe(true);
      expect(existsSync(previous)).toBe(false);
    });

    it.runIf(process.platform !== "win32")("tightens a group-readable cache directory to owner-only", async () => {
      const data = dataDirectory();
      mkdirSync(cacheRoot(data), { recursive: true, mode: 0o755 });
      chmodSync(cacheRoot(data), 0o755);
      await expect(prove(data)).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      expect(statSync(cacheRoot(data)).mode & 0o777).toBe(0o700);
    });

    it("refuses a symlinked state directory and keeps the cache inside the discarded proof root", async () => {
      const data = dataDirectory();
      const elsewhere = dataDirectory();
      mkdirSync(join(data, "providers"), { mode: 0o700 });
      symlinkSync(elsewhere, join(data, "providers", "opencode-isolation"), "junction");
      await expect(prove(data)).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      for (const { environment, root } of proofFixture.starts) {
        expect(environment.npm_config_cache).toBe(join(root, "npm-cache"));
      }
      expect(existsSync(join(elsewhere, NPM_CACHE_NAME))).toBe(false);
    });

    it("never uses the user's npm cache when no data directory is available", async () => {
      await expect(prove(undefined, "1.19.6", { ...process.env, npm_config_cache: "/user/npm-cache" }))
        .resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      for (const { environment, root } of proofFixture.starts) {
        expect(environment.npm_config_cache).toBe(join(root, "npm-cache"));
      }
    });
  });

  describe("remembered proofs", () => {
    const dataDirectory = (): string => {
      const root = mkdtempSync(join(tmpdir(), "inertia-opencode-data-"));
      roots.push(root);
      return realpathSync(root);
    };
    const proofsFile = (data: string): string =>
      join(data, "providers", "opencode-isolation", "verified-proofs.json");
    // A restart: fresh module state, so only the data directory remembers.
    const freshRuntimeProbe = async (data: string) => {
      vi.resetModules();
      const isolation = await import("../../src/server/provider/opencode-pure-isolation");
      return isolation.openCodePureIsolationProbeWithDataDirectory(data);
    };
    const prove = async (
      probe: Awaited<ReturnType<typeof freshRuntimeProbe>>,
      executable: string,
      version = "1.18.26",
    ) => await probe(
      executable,
      version,
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    );

    it("reuses a proof of the same executable identity after a restart", async () => {
      const data = dataDirectory();
      const executable = selectedExecutable();
      await expect(prove(await freshRuntimeProbe(data), executable))
        .resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      expect(proofFixture.starts).toHaveLength(2);
      if (process.platform !== "win32") {
        expect(statSync(proofsFile(data)).mode & 0o777).toBe(0o600);
      }
      expect(readFileSync(proofsFile(data), "utf8")).not.toContain(executable);

      await expect(prove(await freshRuntimeProbe(data), executable))
        .resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      expect(proofFixture.starts).toHaveLength(2);
    });

    it("proves a replaced executable or a new version again after a restart", async () => {
      const data = dataDirectory();
      const executable = selectedExecutable();
      await prove(await freshRuntimeProbe(data), executable);
      expect(proofFixture.starts).toHaveLength(2);

      const modified = new Date(Date.now() + 60_000);
      utimesSync(executable, modified, modified);
      await expect(prove(await freshRuntimeProbe(data), executable))
        .resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      expect(proofFixture.starts).toHaveLength(4);

      writeFileSync(executable, "selected executable, replaced", "utf8");
      utimesSync(executable, modified, modified);
      await prove(await freshRuntimeProbe(data), executable);
      expect(proofFixture.starts).toHaveLength(6);

      proofFixture.healthVersion = "1.18.27";
      await prove(await freshRuntimeProbe(data), executable, "1.18.27");
      expect(proofFixture.starts).toHaveLength(8);
    });

    it("never remembers a failed proof", async () => {
      const data = dataDirectory();
      const executable = selectedExecutable();
      proofFixture.pureLoadsPlugin = true;
      await expect(prove(await freshRuntimeProbe(data), executable))
        .resolves.toEqual({ cleanupConfirmed: true, outcome: "incompatible" });
      expect(existsSync(proofsFile(data))).toBe(false);
      await expect(prove(await freshRuntimeProbe(data), executable))
        .resolves.toEqual({ cleanupConfirmed: true, outcome: "incompatible" });
      expect(proofFixture.starts).toHaveLength(4);
    });

    it("proves again after Inertia itself is upgraded", async () => {
      const data = dataDirectory();
      const executable = selectedExecutable();
      const runtimeOfInertia = async (version: string) => {
        vi.doMock("../../src/shared/version", () => ({ INERTIA_VERSION: version }));
        try { return await freshRuntimeProbe(data); } finally { vi.doUnmock("../../src/shared/version"); }
      };
      await prove(await runtimeOfInertia("0.0.92"), executable);
      expect(proofFixture.starts).toHaveLength(2);
      await prove(await runtimeOfInertia("0.0.92"), executable);
      expect(proofFixture.starts).toHaveLength(2);
      await expect(prove(await runtimeOfInertia("0.0.93"), executable))
        .resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      expect(proofFixture.starts).toHaveLength(4);
    });

    it("proves an executable rewritten in place with its modification time restored", async () => {
      const data = dataDirectory();
      const executable = selectedExecutable();
      // Whole seconds, so utimes can restore the modification time exactly.
      const modified = new Date("2026-01-01T00:00:00.000Z");
      utimesSync(executable, modified, modified);
      const before = statSync(executable, { bigint: true });
      await prove(await freshRuntimeProbe(data), executable);
      expect(proofFixture.starts).toHaveLength(2);

      // Same size, same inode, same mtime (`touch -r`): only ctime moves.
      let after = before;
      for (let attempt = 0; attempt < 50 && after.ctimeNs === before.ctimeNs; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        writeFileSync(executable, "SELECTED EXECUTABLE", "utf8");
        utimesSync(executable, modified, modified);
        after = statSync(executable, { bigint: true });
      }
      expect([after.ino, after.size, after.mtimeNs]).toEqual([before.ino, before.size, before.mtimeNs]);
      expect(after.ctimeNs).not.toBe(before.ctimeNs);
      await expect(prove(await freshRuntimeProbe(data), executable))
        .resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
      expect(proofFixture.starts).toHaveLength(4);
    });

    it("ignores remembered proofs it cannot trust and keeps the record bounded", async () => {
      const data = dataDirectory();
      const executable = selectedExecutable();
      await prove(await freshRuntimeProbe(data), executable);
      const remembered = readFileSync(proofsFile(data), "utf8");
      const restart = async (contents: string, mode = 0o600) => {
        writeFileSync(proofsFile(data), contents, { encoding: "utf8", mode });
        chmodSync(proofsFile(data), mode);
        const before = proofFixture.starts.length;
        await prove(await freshRuntimeProbe(data), executable);
        return proofFixture.starts.length - before;
      };
      // An earlier proof revision, malformed JSON and an oversized record.
      expect(await restart(remembered.replace('"revision":1', '"revision":0'))).toBe(2);
      expect(await restart("{")).toBe(2);
      expect(await restart(`${remembered.trimEnd()}${" ".repeat(5_000)}`)).toBe(2);
      if (process.platform !== "win32") {
        expect(await restart(remembered, 0o666)).toBe(2);
      }
      expect(await restart(remembered)).toBe(0);

      const probe = await freshRuntimeProbe(data);
      for (let index = 0; index < 20; index += 1) {
        await prove(probe, selectedExecutable());
      }
      const record = JSON.parse(readFileSync(proofsFile(data), "utf8")) as { proofs: string[] };
      expect(record.proofs).toHaveLength(16);
      const before = proofFixture.starts.length;
      await prove(await freshRuntimeProbe(data), executable);
      expect(proofFixture.starts.length - before).toBe(2);
    });

    it.runIf(process.platform !== "win32")("does not follow a symlinked proof record", async () => {
      const data = dataDirectory();
      const executable = selectedExecutable();
      await prove(await freshRuntimeProbe(data), executable);
      const elsewhere = join(dataDirectory(), "proofs.json");
      renameSync(proofsFile(data), elsewhere);
      symlinkSync(elsewhere, proofsFile(data));
      await prove(await freshRuntimeProbe(data), executable);
      expect(proofFixture.starts).toHaveLength(4);
    });
  });

  it("always terminates a started server when SDK client construction throws", async () => {
    const executable = selectedExecutable();
    proofFixture.clientCreationFails = true;
    const prove = async () => await probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    );

    await expect(prove()).resolves.toEqual({ cleanupConfirmed: true, outcome: "operational-error" });
    expect(proofFixture.starts).toHaveLength(1);
    expect(proofFixture.terminateCalls).toBe(1);

    proofFixture.cleanupFails = true;
    await expect(prove()).resolves.toEqual({ cleanupConfirmed: false, outcome: "operational-error" });
    expect(proofFixture.starts).toHaveLength(2);
    expect(proofFixture.terminateCalls).toBe(2);
  });

  it("reports a control server that never loads the project plugin as incompatible", async () => {
    const executable = selectedExecutable();
    proofFixture.controlSkipsPlugin = true;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "incompatible" });
    expect(proofFixture.starts).toHaveLength(1);
    expect(proofFixture.terminateCalls).toBe(1);
  });

  it("reports a server startup timeout as timed out and retries it later", async () => {
    const executable = selectedExecutable();
    const prove = async () => await probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    );
    proofFixture.startupTimesOut = true;
    await expect(prove()).resolves.toEqual({ cleanupConfirmed: true, outcome: "timed-out" });
    proofFixture.startupTimesOut = false;
    await expect(prove()).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
    expect(proofFixture.starts).toHaveLength(3);
  });

  it("reports an unusable version as incompatible without starting a server", async () => {
    await expect(probeOpenCodePureIsolation(
      selectedExecutable(),
      undefined,
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 1 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "incompatible" });
    expect(proofFixture.starts).toHaveLength(0);
  });

  it("keeps the full plugin observation window when the wall clock jumps forward", async () => {
    const executable = selectedExecutable();
    proofFixture.pureLoadsPluginAfterMs = 150;
    proofFixture.pureWallClockStepMs = 3_600_000;
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 400 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "incompatible" });
    expect(proofFixture.terminateCalls).toBe(2);
  });

  it("ends the plugin observation window when the wall clock jumps backward", async () => {
    const executable = selectedExecutable();
    proofFixture.pureWallClockStepMs = -3_600_000;
    const startedAt = performance.now();
    await expect(probeOpenCodePureIsolation(
      executable,
      "1.18.26",
      { env: process.env, pathEntries: [] },
      vi.fn(),
      { pluginObservationMs: 200 },
    )).resolves.toEqual({ cleanupConfirmed: true, outcome: "verified" });
    expect(performance.now() - startedAt).toBeLessThan(3_000);
  }, 10_000);
});
