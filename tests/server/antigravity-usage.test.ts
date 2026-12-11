// @inertia-test-suite portable
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Counts real owned-process spawns while passing every call through, so a
// test can prove a read started no process at all.
const ownedSpawns = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../src/node/runtime-owned-processes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/node/runtime-owned-processes")>();
  return {
    ...actual,
    spawnRuntimeOwnedProcess: ((...args: Parameters<typeof actual.spawnRuntimeOwnedProcess>) => {
      ownedSpawns.count += 1;
      return actual.spawnRuntimeOwnedProcess(...args);
    }) as typeof actual.spawnRuntimeOwnedProcess,
  };
});

import { RuntimeOwnedProcessJournal } from "../../src/node/runtime-owned-processes";
import { parseAntigravityUsage, readAntigravityUsage, remainingPercent } from "../../src/server/provider/antigravity-usage";
import { NativeSubscriptionReader } from "../../src/server/usage/native-subscriptions";
import { usageAccountSchema, type UsageAccount } from "../../src/shared/provider-usage-limits";
import { activatePreparedRuntimeOwnedProcessRegistry } from "../helpers/prepared-runtime-owned-process-registry";
import { executableProcessExists } from "../helpers/executable-process";
import { portableFixtureRoot, portableNodeExecutable, removePortableFixture, waitFor, writeNodeFlagExecutable, writeNodeSubcommand } from "../helpers/portable-provider-fixture";

/** The shape `agy usage --json` reports, with invented groups, models and values. */
const REPORT = {
  conversation_id: "",
  status: "SUCCESS",
  response: "Alpha Models\tWeekly Limit Remaining\t37%\t2027-01-05T10:30:00Z\n",
  duration_seconds: 0,
  num_turns: 0,
  usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
  future_top_level_field: { nested: true },
  command: {
    name: "usage",
    data: {
      description: "Within each group, models share a weekly limit and a 5-hour limit.",
      groups: [
        {
          name: "Alpha Models",
          description: "Models within this group: Alpha One Fast, Alpha One Pro",
          buckets: [
            { id: "alpha-weekly", name: "Weekly Limit Remaining", description: "Refreshes later.", window: "weekly", remaining_fraction: 0.37, reset_time: "2027-01-05T10:30:00Z" },
            { id: "alpha-5h", name: "Five Hour Limit Remaining", description: "Does not currently apply.", window: "5h", disabled: true, remaining_fraction: 1 },
          ],
        },
        {
          name: "Partner models",
          description: "Models within this group: Partner Large, Partner Small",
          buckets: [
            { id: "partner-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.82, reset_time: "1970-01-01T00:00:00Z", future_bucket_field: 3 },
            { id: "partner-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.55 },
          ],
        },
      ],
    },
  },
};
const OUTPUT = JSON.stringify(REPORT);
const EXPECTED = [
  { id: "antigravity:alpha-models:alpha-weekly", label: "Alpha Models · Weekly", remainingPercent: 37, windowMinutes: 10_080, resetsAt: "2027-01-05T10:30:00.000Z" },
  { id: "antigravity:alpha-models:alpha-5h", label: "Alpha Models · Session · not in effect", remainingPercent: null, windowMinutes: 300, resetsAt: null },
  { id: "antigravity:partner-models:partner-weekly", label: "Partner models · Weekly", remainingPercent: 82, windowMinutes: 10_080, resetsAt: null },
  { id: "antigravity:partner-models:partner-5h", label: "Partner models · Session", remainingPercent: 55, windowMinutes: 300, resetsAt: null },
];
const SECRET = "private-account-data";
const ERROR = "Antigravity did not report account quota.";
const environment = { ...process.env, NO_COLOR: "1" };
const roots: string[] = [];
const deactivators: Array<() => void> = [];

function withGroups(groups: unknown[]): string {
  return JSON.stringify({ ...REPORT, command: { ...REPORT.command, data: { ...REPORT.command.data, groups } } });
}

function fixture(source: string): { root: string; executable: string } {
  const root = portableFixtureRoot("Antigravity usage");
  roots.push(root);
  const executable = portableNodeExecutable(root, "agy");
  writeNodeSubcommand(root, "usage", source);
  return { root, executable };
}

function ownProcesses(root: string): { journal: RuntimeOwnedProcessJournal; generation: string } {
  const registryRoot = join(root, "owned");
  mkdirSync(registryRoot);
  chmodSync(registryRoot, 0o700);
  const generation = "65000000-0000-4000-8000-000000000453:1";
  const deactivate = activatePreparedRuntimeOwnedProcessRegistry(
    registryRoot, generation, "test:65000000-0000-4000-8000-000000000453",
    (process.platform === "darwin" || process.platform === "linux")
      ? { darwinGuardianPath: join(process.cwd(), "resources/generated/runtime-process-guardian/runtime-process-guardian") }
      : {},
  );
  if (deactivate) deactivators.push(deactivate);
  return { journal: new RuntimeOwnedProcessJournal(registryRoot), generation };
}

afterEach(async () => {
  while (deactivators.length) deactivators.pop()?.();
  await Promise.all(roots.splice(0).map(removePortableFixture));
});

describe("Antigravity usage report", () => {
  it("reads both groups, keeps a disabled bucket out of effect and treats the epoch as no reset", () => {
    expect(parseAntigravityUsage(OUTPUT)).toEqual(EXPECTED);
    expect(parseAntigravityUsage(`﻿${OUTPUT}\n`)).toEqual(EXPECTED);
  });

  it("produces windows the Limits contract accepts", () => {
    const account: UsageAccount = { id: "native:antigravity", providerId: "antigravity", providerLabel: "Antigravity", label: "Antigravity account",
      email: null, plan: null, identityKey: null, sources: ["This computer"], status: "ready", detail: null,
      updatedAt: null, checkedAt: null, windows: parseAntigravityUsage(OUTPUT), credits: null, canReset: false };
    expect(usageAccountSchema.parse(account).windows).toHaveLength(4);
  });

  it("skips malformed groups and buckets while keeping valid ones", () => {
    const valid = REPORT.command.data.groups[1]!;
    const groups = [
      { name: "Bad‮Name", buckets: [{ id: "hidden", window: "weekly", remaining_fraction: 0.5 }] },
      { name: "x".repeat(81), buckets: [{ id: "long", window: "weekly", remaining_fraction: 0.5 }] },
      { name: "---", buckets: [{ id: "empty-key", window: "weekly", remaining_fraction: 0.5 }] },
      { name: "Too many", buckets: Array.from({ length: 17 }, (_, index) => ({ id: `b${index}`, window: "weekly", remaining_fraction: 0.5 })) },
      { name: "Missing buckets" },
      "not a group",
      {
        name: "Mixed",
        buckets: [
          { id: "fraction-high", window: "weekly", remaining_fraction: 1.2 },
          { id: "fraction-text", window: "weekly", remaining_fraction: "0.4" },
          { id: "fraction-missing", window: "weekly" },
          { id: "bad id", window: "weekly", remaining_fraction: 0.5 },
          { id: "unknown-unnamed", window: "monthly", remaining_fraction: 0.5 },
          { id: "unknown-named", name: "Monthly Limit Remaining", window: "monthly", remaining_fraction: 0.25, reset_time: "not a time" },
          { id: "kept", window: "weekly", remaining_fraction: 0, reset_time: "2027-02-01T00:00:00+01:00" },
          { id: "kept", window: "weekly", remaining_fraction: 0.9 },
        ],
      },
      valid,
    ];
    expect(parseAntigravityUsage(withGroups(groups))).toEqual([
      { id: "antigravity:mixed:unknown-named", label: "Mixed · Monthly Limit Remaining", remainingPercent: 25, windowMinutes: null, resetsAt: null },
      { id: "antigravity:mixed:kept", label: "Mixed · Weekly", remainingPercent: 0, windowMinutes: 10_080, resetsAt: "2027-01-31T23:00:00.000Z" },
      ...EXPECTED.slice(2),
    ]);
    expect(parseAntigravityUsage(withGroups([]))).toEqual([]);
  });

  it("caps the number of windows at the Limits contract", () => {
    const groups = Array.from({ length: 16 }, (_, group) => ({
      name: `Group ${group}`,
      buckets: Array.from({ length: 16 }, (_, bucket) => ({ id: `b${bucket}`, window: "weekly", remaining_fraction: 0.5 })),
    }));
    expect(parseAntigravityUsage(withGroups(groups))).toHaveLength(32);
  });

  it.each([
    ["malformed JSON", `${OUTPUT.slice(0, -2)}`],
    ["sign-in text", "Please sign in to Antigravity to view usage."],
    ["a failed status", JSON.stringify({ ...REPORT, status: "ERROR" })],
    ["a missing status", JSON.stringify({ ...REPORT, status: undefined })],
    ["another command", JSON.stringify({ ...REPORT, command: { ...REPORT.command, name: "models" } })],
    ["missing data", JSON.stringify({ ...REPORT, command: { name: "usage" } })],
    ["non-array groups", withGroups({ length: 1 } as unknown as unknown[])],
    ["too many groups", withGroups(Array.from({ length: 17 }, () => REPORT.command.data.groups[0]))],
    ["oversized output", " ".repeat(65_537)],
  ])("rejects %s without echoing it", (_case, output) => {
    expect(() => parseAntigravityUsage(output)).toThrow(ERROR);
  });
});

describe("Antigravity usage process", () => {
  it("runs `usage --json` without a shell, input, auto-update or unrelated secrets", async () => {
    const root = portableFixtureRoot("Antigravity usage arguments");
    roots.push(root);
    const capture = join(root, "capture.json");
    const executable = writeNodeFlagExecutable(root, "agy", `
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(),
  autoUpdate: process.env.AGY_CLI_DISABLE_AUTO_UPDATE, noColor: process.env.NO_COLOR,
  secret: process.env.OPENAI_API_KEY, injected: process.env.NODE_OPTIONS }));
process.stdin.resume();
process.stdin.once("end", () => { process.stderr.write("Checking quota...\\n"); process.stdout.write(${JSON.stringify(OUTPUT)}); });
`);
    const windows = await readAntigravityUsage(executable, {
      ...environment, OPENAI_API_KEY: "fixture-secret", NODE_OPTIONS: "--invalid-fixture-option", AGY_CLI_DISABLE_AUTO_UPDATE: "false",
    }, root);
    expect(windows).toEqual(EXPECTED);
    const captured = JSON.parse(readFileSync(capture, "utf8"));
    expect(captured).toEqual({ args: ["usage", "--json"], cwd: expect.any(String), autoUpdate: "true", noColor: "1" });
    expect(captured.cwd.toLowerCase()).toContain("antigravity usage arguments");
  });

  it.each([
    ["a non-zero exit", `process.stdout.write(${JSON.stringify(OUTPUT)}); process.stderr.write("${SECRET}"); process.exitCode = 1;`],
    ["a failed status", `process.stdout.write(${JSON.stringify(JSON.stringify({ ...REPORT, status: "ERROR", response: SECRET }))});`],
    ["malformed JSON", `process.stdout.write("{\\"status\\":\\"SUCCESS\\",\\"response\\":\\"${SECRET}\\"");`],
    ["signed-out text", `process.stdout.write("${SECRET} is not signed in");`],
    ["stdout over the cap", `process.stdout.write("${SECRET}" + "x".repeat(70_000)); setInterval(() => {}, 1000);`],
    ["stderr over the cap", `process.stdout.write(${JSON.stringify(OUTPUT)}); process.stderr.write("${SECRET}" + "x".repeat(70_000)); setInterval(() => {}, 1000);`],
  ])("reports %s neutrally", async (_case, source) => {
    const { root, executable } = fixture(source);
    const error = await readAntigravityUsage(executable, environment, root).then(() => null, (failure: unknown) => failure);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(ERROR);
    expect(JSON.stringify({ message: (error as Error).message, stack: (error as Error).stack })).not.toContain(SECRET);
  });

  it("reports a missing executable neutrally", async () => {
    const root = portableFixtureRoot("Antigravity usage missing");
    roots.push(root);
    await expect(readAntigravityUsage(join(root, "missing-agy"), environment, root)).rejects.toThrow(ERROR);
  });

  it.each([
    { mode: "timeout", descendants: true },
    { mode: "cancel", descendants: false },
  ])("bounds $mode and retires the whole process tree (descendants=$descendants)", async ({ mode, descendants }) => {
    const { root, executable } = fixture(`
const fs = require("node:fs");
const pids = [process.pid];
if (${descendants}) {
  const child = require("node:child_process").spawn(process.execPath, ["-e", "require('node:fs').writeFileSync('child-ready', 'ready'); setInterval(() => {}, 1000)"], { stdio: "ignore" });
  pids.push(child.pid);
}
fs.writeFileSync("pids.json", JSON.stringify(pids));
process.stdout.write(${JSON.stringify(OUTPUT)});
setInterval(() => {}, 1000);
`);
    const { journal, generation } = ownProcesses(root);
    const controller = new AbortController();
    let expire!: () => void;
    const read = readAntigravityUsage(executable, environment, root, {
      signal: controller.signal,
      scheduleDeadline: (onDeadline, timeoutMs) => {
        expect(timeoutMs).toBe(8_000);
        expire = onDeadline;
        return { cancel: () => undefined };
      },
    });
    const outcome = read.then(() => null, (error: unknown) => error);
    try {
      await waitFor("usage subprocess", () => existsSync(join(root, "pids.json")), 15_000);
      if (descendants) await waitFor("usage descendant readiness", () => existsSync(join(root, "child-ready")), 15_000);
      if (mode === "cancel") controller.abort();
      else expire();
      expect(await outcome).toMatchObject({ message: ERROR });
      const pids: number[] = JSON.parse(readFileSync(join(root, "pids.json"), "utf8"));
      for (const pid of pids) expect(executableProcessExists(pid)).toBe(false);
      expect(journal.records(generation)).toHaveLength(0);
    } finally {
      controller.abort();
      await outcome;
    }
  }, 30_000);

  it("does not spawn after cancellation", async () => {
    const root = portableFixtureRoot("antigravity usage cancelled");
    roots.push(root);
    const marker = join(root, "spawned.log");
    const command = portableNodeExecutable(root, "agy");
    writeNodeSubcommand(root, "usage", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "spawned");`);
    const before = ownedSpawns.count;
    await expect(readAntigravityUsage(command, environment, root, { signal: AbortSignal.abort() })).rejects.toThrow(ERROR);
    expect(ownedSpawns.count).toBe(before);
    expect(existsSync(marker)).toBe(false);
    // Control: the same read without cancellation does spawn, so the count is live.
    await readAntigravityUsage(command, environment, root).catch(() => undefined);
    expect(ownedSpawns.count).toBe(before + 1);
  });

  it.each([[0, 0], [0.004, 1], [0.29, 29], [0.37, 37], [0.996, 99], [1, 100]])(
    "shows %s of the quota left as %s%% without overstating it",
    (fraction, percent) => {
      expect(remainingPercent(fraction)).toBe(percent);
    },
  );
});

describe("Antigravity Limits account", () => {
  const base: UsageAccount = { id: "native:antigravity", providerId: "antigravity", providerLabel: "Antigravity", label: "Antigravity account",
    email: null, plan: null, identityKey: null, sources: ["This computer"], status: "unavailable", detail: null,
    updatedAt: null, checkedAt: null, credits: null, canReset: false, windows: [] };
  const read = (reader: NativeSubscriptionReader) => reader.read(base, "alpha-one-pro", new AbortController().signal, "/chat/workspace");

  it("reports ready windows without inventing an identity or reading other credentials", async () => {
    const antigravityUsage = vi.fn(async () => parseAntigravityUsage(OUTPUT));
    const openCodeAccount = vi.fn(async () => null);
    const accountKey = vi.fn(async () => "per-install-key");
    const result = await read(new NativeSubscriptionReader({ antigravityUsage, openCodeAccount, accountKey }));
    expect(result).toMatchObject({ status: "ready", detail: null, windows: EXPECTED, email: null, plan: null, identityKey: null, canReset: false,
      updatedAt: expect.any(String), checkedAt: expect.any(String) });
    expect(result.credentialFingerprint).toBeUndefined();
    expect(antigravityUsage).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(openCodeAccount).not.toHaveBeenCalled();
    expect(accountKey).not.toHaveBeenCalled();
  });

  it("reports an empty report as unavailable and any failure as a neutral error", async () => {
    expect(await read(new NativeSubscriptionReader({ antigravityUsage: async () => [] })))
      .toMatchObject({ status: "unavailable", windows: [], detail: "The provider did not report quota windows." });
    const failed = await read(new NativeSubscriptionReader({ antigravityUsage: async () => { throw new Error(SECRET); } }));
    expect(failed).toMatchObject({ status: "error", windows: [], updatedAt: null });
    expect(failed.detail).toMatch(/^Antigravity did not report account quota\./u);
    expect(JSON.stringify(failed)).not.toContain(SECRET);
    expect(await read(new NativeSubscriptionReader({})))
      .toMatchObject({ status: "unavailable", windows: [], detail: "Usage is not reported by this agent." });
  });
});
