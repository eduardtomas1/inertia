import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import {
  RuntimeDiagnostics,
  runtimeDiagnosticsDirectory,
} from "../../src/main/runtime-diagnostics";
import { sanitizeRuntimeDiagnosticText } from "../../src/main/runtime-diagnostic-records";

const roots: string[] = [];
const OWNED_PROCESS_RESTART_FAILURES = [
  "The runtime restarted because owned process containment could not be confirmed.",
  "The runtime restarted because owned process cleanup could not be confirmed.",
] as const;

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "inertia-runtime-diagnostics-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function signedRecord(record: Record<string, unknown>): string {
  const payload = JSON.stringify(Object.fromEntries(
    Object.entries(record).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0),
  ));
  return JSON.stringify({
    ...record,
    recordDigest: createHash("sha256").update(payload).digest("hex"),
  });
}

describe("runtime diagnostics", () => {
  it("retains a fixed first-cause probe through journal reload and support export", () => {
    const directory = runtimeDiagnosticsDirectory(fixture());
    const diagnostics = new RuntimeDiagnostics(directory);
    diagnostics.recordRestartRequested({ type: "runtime.restart-requested", reason: "owned-process-tainted",
      diagnostic: { stage: "linux-stop", probe: "codex-control" } }, 1);
    const report = new RuntimeDiagnostics(directory).supportReport({
      version: "0.0.54", platform: "linux", architecture: "x64", runtime: null,
    });
    expect(report.eventCount).toBe(1);
    expect(report.text).toContain("stage=linux-stop");
    expect(report.text).toContain("probe=codex-control");
  });

  it("logs only allowlisted lifecycle fields and redacts unsafe failure values", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    // This timestamp gives the sanitized record a digest containing "1234".
    const at = "2026-09-08T00:00:01.094Z";
    const diagnostics = new RuntimeDiagnostics(directory, { now: () => Date.parse(at) });
    diagnostics.record("runtime.failure", {
      phase: "restarting",
      generation: 2,
      message: "prompt='rewrite secret' source=/home/alice/private.ts token=ghp_1234567890 password=hunter2 user=dev@example.com",
      prompt: "must never be serialized",
      source: "export const secret = true",
      tokens: 1234,
      credential: "hunter2",
      websocketUrl: "ws://127.0.0.1/runtime/sensitive-capability",
    });

    const content = readFileSync(join(directory, "runtime.log"), "utf8");
    const { recordDigest, ...payload } = JSON.parse(content) as Record<string, unknown>;
    expect(payload).toEqual({
      schemaVersion: 1,
      at,
      event: "runtime.failure",
      phase: "restarting",
      generation: 2,
      message: "Runtime lifecycle failure detail omitted.",
    });
    expect(recordDigest).toBe(JSON.parse(signedRecord(payload)).recordDigest);
    expect(recordDigest).toContain("1234");
  });

  it("drops invalid restart detail and unrelated fields from persisted evidence", () => {
    const directory = runtimeDiagnosticsDirectory(fixture());
    const diagnostics = new RuntimeDiagnostics(directory);
    diagnostics.record("runtime.restart-requested", { generation: 1, reason: "owned-process-tainted",
      stage: "PRIVATE", signal: "PRIVATE", exitCode: 256, probe: "/PRIVATE/provider", argv: ["PRIVATE"] });
    diagnostics.record("runtime.restart-requested", { generation: 2, reason: "owned-process-cleanup-unconfirmed",
      stage: "darwin-guardian-close", signal: "SIGKILL", stderr: "PRIVATE" });
    diagnostics.record("runtime.restart-requested", { generation: -1, reason: "owned-process-tainted" });
    diagnostics.record("runtime.restart-requested", { generation: 3, reason: ["owned-process-tainted"] });
    const content = readFileSync(join(directory, "runtime.log"), "utf8");
    expect(content.trim().split("\n")).toHaveLength(2);
    expect(content).not.toMatch(/PRIVATE|stage|signal|exitCode|argv|stderr/u);
    expect(diagnostics.supportReport({ version: "test", platform: "darwin", architecture: "x64", runtime: null }).eventCount).toBe(2);
  });

  it("redacts credentials, content-shaped fields, paths, and control characters", () => {
    const sanitized = sanitizeRuntimeDiagnosticText(
      "Bearer abc.def prompt:hello source='private code' tokens=987 credential=my-secret at C:\\Users\\Alice\\project, /tmp/inertia/source.ts, and /mnt/customer/private.txt\u0000",
    );
    expect(sanitized).not.toContain("abc.def");
    expect(sanitized).not.toContain("hello");
    expect(sanitized).not.toContain("private code");
    expect(sanitized).not.toContain("987");
    expect(sanitized).not.toContain("my-secret");
    expect(sanitized).not.toContain("Alice");
    expect(sanitized).not.toContain("source.ts");
    expect(sanitized).not.toContain("customer");
    expect(sanitized).not.toContain("private.txt");
    expect(sanitized).not.toContain("\u0000");
  });

  it("retains allowlisted lifecycle failure detail without admitting raw errors", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    const diagnostics = new RuntimeDiagnostics(directory);
    diagnostics.record("runtime.failure", {
      phase: "stopping",
      message: "Runtime shutdown could not confirm owned-process cleanup.",
    });
    diagnostics.record("runtime.failure", {
      phase: "stopped",
      message: "arbitrary provider failure detail",
    });
    diagnostics.record("runtime.failure", {
      phase: "stopping",
      message: "The runtime process tree could not be confirmed stopped. prompt=private source=/mnt/customer/private.txt",
    });

    const content = readFileSync(join(directory, "runtime.log"), "utf8");
    expect(content).toContain(
      "Runtime shutdown could not confirm owned-process cleanup.",
    );
    expect(content).not.toContain("arbitrary provider failure detail");
    expect(content).not.toContain("customer");
    expect(content).not.toContain("private.txt");
    expect(content).toContain(
      "The runtime process tree could not be confirmed stopped.",
    );
    expect(content).toContain("Runtime lifecycle failure detail omitted.");
  });

  it.each(OWNED_PROCESS_RESTART_FAILURES)("preserves the fixed supervisor restart cause: %s", (message) => {
    const directory = runtimeDiagnosticsDirectory(fixture());
    const diagnostics = new RuntimeDiagnostics(directory);
    diagnostics.recordState({
      phase: "restarting", generation: 2, pid: null, websocketUrl: null,
      runtimeGenerationHash: null, lastError: message, startupBlockerCode: null,
      restartAttempt: 1, restartScheduled: true,
    });

    expect(JSON.parse(readFileSync(join(directory, "runtime.log"), "utf8")))
      .toMatchObject({ event: "runtime.failure", message });
    const report = diagnostics.supportReport({
      version: "0.0.52", platform: "linux", architecture: "x64", runtime: null,
    });
    expect(report.eventCount).toBe(1);
    expect(report.text).toContain(message);
    expect(report.text).not.toContain("Runtime lifecycle failure detail omitted.");
  });

  it.each([
    "Runtime initialization failed (git-timeout). Runtime shutdown could not confirm cleanup after incomplete startup.",
    "The runtime restarted because owned process containment could not be confirmed. (stage=linux-stop, probe=codex-control)",
    "Runtime startup completion failed (filesystem-permission). Runtime shutdown failed while closing local resources.",
    "The runtime restarted because owned process containment could not be confirmed. (stage=darwin-readiness, signal=SIGKILL, exit-code=1) Runtime shutdown could not confirm cleanup after incomplete startup.",
  ])("retains the validated initiating failure in persisted support evidence: %s", (message) => {
    const directory = runtimeDiagnosticsDirectory(fixture());
    const diagnostics = new RuntimeDiagnostics(directory);
    diagnostics.record("runtime.failure", { phase: "restarting", message });
    expect(JSON.parse(readFileSync(join(directory, "runtime.log"), "utf8")))
      .toMatchObject({ event: "runtime.failure", message });
    expect(diagnostics.supportReport({
      version: "0.0.53", platform: "linux", architecture: "x64", runtime: null,
    }).text).toContain(message);
  });

  it("omits unknown categories, stages, signals and arbitrary composed suffixes", () => {
    const directory = runtimeDiagnosticsDirectory(fixture());
    const diagnostics = new RuntimeDiagnostics(directory);
    const taint = "The runtime restarted because owned process containment could not be confirmed.";
    for (const message of [
      "Runtime initialization failed (private-value).",
      "Runtime initialization failed (git-timeout). private-value",
      `${taint} (stage=private-value, signal=SIGKILL)`,
      `${taint} (stage=darwin-readiness, signal=private-value)`,
      `${taint} (stage=darwin-readiness, exit-code=999)`,
      `${taint} (stage=darwin-readiness, signal=SIGKILL) private-value`,
      "Runtime initialization failed (git-timeout). Runtime shutdown could not confirm cleanup after incomplete startup. private-value",
    ]) diagnostics.record("runtime.failure", { phase: "restarting", message });
    const records = readFileSync(join(directory, "runtime.log"), "utf8").trim().split("\n")
      .map((line) => JSON.parse(line) as { message: string });
    expect(records).toHaveLength(7);
    expect(records.every((record) => record.message === "Runtime lifecycle failure detail omitted.")).toBe(true);
    expect(diagnostics.supportReport({
      version: "0.0.53", platform: "linux", architecture: "x64", runtime: null,
    }).text).not.toContain("private-value");
  });

  it.each(OWNED_PROCESS_RESTART_FAILURES)("does not allow arbitrary suffixes on a fixed restart cause: %s", (message) => {
    const directory = runtimeDiagnosticsDirectory(fixture());
    const diagnostics = new RuntimeDiagnostics(directory);
    const unsafeMessages = [
      `${message} arbitrary provider detail`,
      `${message} prompt='private draft' source=/mnt/customer/private.txt token=ghp_1234567890`,
    ];
    for (const unsafeMessage of unsafeMessages) {
      diagnostics.record("runtime.failure", { phase: "restarting", message: unsafeMessage });
    }
    const logPath = join(directory, "runtime.log");
    const records = readFileSync(logPath, "utf8").trim().split("\n")
      .map((line) => JSON.parse(line) as { message: string });
    expect(records.map((record) => record.message)).toEqual(
      unsafeMessages.map(() => "Runtime lifecycle failure detail omitted."),
    );
    const reportInput = {
      version: "0.0.52", platform: "linux", architecture: "x64", runtime: null,
    };
    expect(diagnostics.supportReport(reportInput)).toMatchObject({ eventCount: 2 });

    // A valid digest must not make an appended raw message safe to import.
    writeFileSync(logPath, unsafeMessages.map((unsafeMessage) => signedRecord({
      schemaVersion: 1, at: new Date().toISOString(), event: "runtime.failure",
      phase: "restarting", message: unsafeMessage,
    })).join("\n"), { mode: 0o600 });
    const report = diagnostics.supportReport(reportInput);
    expect(report.eventCount).toBe(0);
    expect(report.text).not.toContain(message);
    expect(report.text).not.toContain("arbitrary provider detail");
    expect(report.text).not.toContain("private draft");
    expect(report.text).not.toContain("customer");
    expect(report.text).not.toContain("ghp_1234567890");
  });

  it("keeps Browser operation failures to an allowlisted phase and category", () => {
    const root = fixture();
    const diagnostics = new RuntimeDiagnostics(runtimeDiagnosticsDirectory(root));
    diagnostics.record("browser.operation-failure", {
      phase: "privacy-check",
      category: "timeout",
      url: "http://127.0.0.1:8091/private-route?token=secret-value",
      message: "The page contained API_KEY=sk-private-browser-value",
      title: "Private page title",
    });
    diagnostics.record("browser.operation-failure", { phase: "page-freeze", category: "failed" });
    diagnostics.record("browser.operation-failure", { phase: "http://127.0.0.1:8091/", category: "timeout" });
    diagnostics.record("browser.operation-failure", { phase: "page-snapshot", category: "page text" });
    diagnostics.record("browser.operation-failure", { phase: "page-snapshot" });

    const lines = readFileSync(join(runtimeDiagnosticsDirectory(root), "runtime.log"), "utf8")
      .trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.map(({ event, phase, category }) => ({ event, phase, category }))).toEqual([
      { event: "browser.operation-failure", phase: "privacy-check", category: "timeout" },
      { event: "browser.operation-failure", phase: "page-freeze", category: "failed" },
    ]);
    for (const line of lines) {
      expect(Object.keys(line).sort()).toEqual(["at", "category", "event", "phase", "recordDigest", "schemaVersion"]);
    }

    const report = diagnostics.supportReport({
      version: "0.0.56",
      platform: "linux",
      architecture: "x64",
      runtime: null,
    });
    expect(report.eventCount).toBe(2);
    expect(report.text).toContain("browser.operation-failure · phase=privacy-check · category=timeout");
    expect(report.text).toContain("browser.operation-failure · phase=page-freeze · category=failed");
    expect(report.text).not.toContain("127.0.0.1");
    expect(report.text).not.toContain("secret-value");
    expect(report.text).not.toContain("sk-private-browser-value");
    expect(report.text).not.toContain("Private page title");
  });

  it("rejects Browser operation records outside the phase and category allowlists", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    new RuntimeDiagnostics(directory).ensureDirectory();
    const at = new Date().toISOString();
    writeFileSync(join(directory, "runtime.log"), [
      signedRecord({ schemaVersion: 1, at, event: "browser.operation-failure", phase: "page-hover", category: "timeout" }),
      signedRecord({ schemaVersion: 1, at, event: "browser.operation-failure", phase: "ready", category: "timeout" }),
      signedRecord({ schemaVersion: 1, at, event: "browser.operation-failure", phase: "page-hover", category: "slow" }),
      signedRecord({ schemaVersion: 1, at, event: "browser.operation-failure", phase: "page-hover", category: "timeout", url: "http://127.0.0.1:8091/" }),
    ].join("\n") + "\n", { mode: 0o600 });

    const report = new RuntimeDiagnostics(directory).supportReport({
      version: "0.0.56",
      platform: "linux",
      architecture: "x64",
      runtime: null,
    });
    expect(report.eventCount).toBe(1);
    expect(report.text).toContain("phase=page-hover · category=timeout");
    expect(report.text).not.toContain("phase=ready");
    expect(report.text).not.toContain("category=slow");
    expect(report.text).not.toContain("127.0.0.1");
  });

  it("exposes only classified detached-draft recovery diagnostics", () => {
    const root = fixture();
    const diagnostics = new RuntimeDiagnostics(runtimeDiagnosticsDirectory(root));
    diagnostics.record("detached-draft.recovery", {
      reason: "invalid-json",
      outcome: "recovered",
      evidencePreserved: true,
      draft: "private draft text",
      path: "/Users/alice/private/detached-chat-pending-drafts.json",
      error: "raw filesystem detail",
      message: "message containing another private detached draft",
      phase: "ready",
      generation: 42,
      restartScheduled: true,
    });

    const report = diagnostics.supportReport({
      version: "0.0.41",
      platform: "darwin",
      architecture: "arm64",
      runtime: null,
    });

    expect(report.text).toContain("detached-draft.recovery");
    expect(report.text).toContain("reason=invalid-json");
    expect(report.text).toContain("outcome=recovered");
    expect(report.text).toContain("evidence=preserved");
    expect(report.text).not.toContain("private draft text");
    expect(report.text).not.toContain("alice");
    expect(report.text).not.toContain("pending-drafts");
    expect(report.text).not.toContain("raw filesystem detail");
    expect(report.text).not.toContain("another private detached draft");
    expect(report.text).not.toContain("phase=ready");
    expect(report.text).not.toContain("generation=42");
    expect(report.text).not.toContain("scheduled=yes");
  });

  it("records snapshot failures as an allowlisted phase and category only", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    const diagnostics = new RuntimeDiagnostics(directory);
    diagnostics.record("snapshot.failure", {
      phase: "accessibility", category: "accessibility-unavailable",
      windowTitle: "Private roadmap", message: "Accessibility not enabled for Google Chrome", processId: 4242, pixels: "base64-pixels",
    });
    diagnostics.record("snapshot.failure", { phase: "/home/alice", category: "timed-out" });
    diagnostics.record("snapshot.failure", { phase: "foreground", category: "Google Chrome" });
    writeFileSync(join(directory, "runtime.log"), `${readFileSync(join(directory, "runtime.log"), "utf8")}${[
      signedRecord({ schemaVersion: 1, at: new Date().toISOString(), event: "snapshot.failure", category: "changed", windowTitle: "TOP_SECRET" }),
      signedRecord({ schemaVersion: 1, at: new Date().toISOString(), event: "snapshot.failure", category: "changed", phase: "TOP_SECRET" }),
      signedRecord({ schemaVersion: 1, at: new Date().toISOString(), event: "snapshot.failure", phase: "screenshot" }),
    ].join("\n")}\n`, { mode: 0o600 });

    const report = diagnostics.supportReport({ version: "0.0.56", platform: "linux", architecture: "x64", runtime: null });
    expect(report.eventCount).toBe(2);
    expect(report.text).toContain("snapshot.failure · phase=accessibility · category=accessibility-unavailable");
    expect(report.text).toMatch(/snapshot\.failure · category=timed-out\n/u);
    for (const hidden of ["Private roadmap", "Google Chrome", "4242", "base64-pixels", "alice", "TOP_SECRET"]) expect(report.text).not.toContain(hidden);
  });

  it("rotates within fixed file and byte bounds and removes expired generations", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    const now = Date.now();
    const diagnostics = new RuntimeDiagnostics(directory, {
      maxFileBytes: 480,
      maxFiles: 3,
      retentionMs: 60_000,
      now: () => now,
    });
    diagnostics.ensureDirectory();
    const expired = join(directory, "runtime.2.log");
    writeFileSync(expired, "{\"event\":\"expired\"}\n", { mode: 0o600 });
    const old = new Date(now - 120_000);
    utimesSync(expired, old, old);

    for (let index = 0; index < 40; index += 1) {
      diagnostics.record("runtime.failure", { phase: "restarting", generation: index, message: "bounded failure detail" });
    }

    const files = readdirSync(directory).filter((name) => name.endsWith(".log")).sort();
    expect(files).toEqual(["runtime.1.log", "runtime.2.log", "runtime.log"]);
    expect(files.every((name) => statSync(join(directory, name)).size <= 480)).toBe(true);
    if (process.platform !== "win32") {
      expect(files.every((name) => (statSync(join(directory, name)).mode & 0o777) === 0o600)).toBe(true);
    }
    expect(files.map((name) => readFileSync(join(directory, name), "utf8")).join("")).not.toContain("expired");
  });

  it("expires sparse records from the active log after the retention window", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    let now = Date.parse("2030-01-01T00:00:00.000Z");
    const diagnostics = new RuntimeDiagnostics(directory, {
      retentionMs: 1_000,
      now: () => now,
    });
    diagnostics.record("app.start");
    now += 1_001;
    diagnostics.record("app.stop");

    const content = readFileSync(join(directory, "runtime.log"), "utf8");
    expect(content).not.toContain('"event":"app.start"');
    expect(content).toContain('"event":"app.stop"');
    const current = new Date(now);
    utimesSync(join(directory, "runtime.log"), current, current);
    expect(diagnostics.supportReport({
      version: "0.0.50",
      platform: "win32",
      architecture: "x64",
      runtime: null,
    })).toMatchObject({ eventCount: 1 });
  });

  it("uses a dedicated directory with private directory and file permissions", () => {
    if (process.platform === "win32") return;
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    const diagnostics = new RuntimeDiagnostics(directory);
    diagnostics.record("app.start");

    expect(directory).toBe(join(root, "logs", "runtime"));
    expect(statSync(directory).isDirectory()).toBe(true);
    expect(statSync(directory).mode & 0o777).toBe(0o700);
    expect(statSync(join(directory, "runtime.log")).mode & 0o777).toBe(0o600);

    chmodSync(directory, 0o755);
    diagnostics.ensureDirectory();
    expect(statSync(directory).mode & 0o777).toBe(0o700);
  });

  it("uses one locale-independent canonical digest across platforms", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    const diagnostics = new RuntimeDiagnostics(directory, {
      now: () => Date.parse("2030-01-01T00:00:00.000Z"),
    });

    diagnostics.record("app.start");

    expect(JSON.parse(
      readFileSync(join(directory, "runtime.log"), "utf8"),
    )).toEqual({
      schemaVersion: 1,
      at: "2030-01-01T00:00:00.000Z",
      event: "app.start",
      recordDigest:
        "6d8cf0b874fc99e4b4134bd60092572f3459f58f7afd7d2bd5de92843b327c65",
    });
  });

  it("finishes bounded short writes before publishing a diagnostic record", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    const writes: number[] = [];
    const diagnostics = new RuntimeDiagnostics(directory, {
      write: (descriptor, buffer, offset, length) => {
        const boundedLength = Math.min(7, length);
        writes.push(boundedLength);
        return writeSync(
          descriptor,
          buffer,
          offset,
          boundedLength,
        );
      },
    });

    diagnostics.record("app.start");

    const content = readFileSync(join(directory, "runtime.log"), "utf8");
    expect(writes.length).toBeGreaterThan(1);
    expect(content.endsWith("\n")).toBe(true);
    expect(diagnostics.supportReport({
      version: "0.0.10",
      platform: "linux",
      architecture: "x64",
      runtime: null,
    })).toMatchObject({ eventCount: 1 });
  });

  it("rejects a crash-truncated tail and resumes at the next record boundary", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    const diagnostics = new RuntimeDiagnostics(directory);
    diagnostics.ensureDirectory();
    writeFileSync(
      join(directory, "runtime.log"),
      '{"schemaVersion":1,"at":"2030-01-01T00:00:00.000Z"',
      { mode: 0o600 },
    );

    diagnostics.record("app.start");
    diagnostics.record("app.stop");

    const report = diagnostics.supportReport({
      version: "0.0.10",
      platform: "linux",
      architecture: "x64",
      runtime: null,
    });
    expect(report.eventCount).toBe(1);
    expect(report.text).not.toContain("app.start");
    expect(report.text).toContain("app.stop");
  });

  it("builds a bounded support summary from allowlisted lifecycle fields only", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    const diagnostics = new RuntimeDiagnostics(directory, {
      now: Date.now,
    });
    diagnostics.record("runtime.failure", {
      phase: "restarting",
      generation: 7,
      restartAttempt: 2,
      restartScheduled: true,
      message:
        "prompt=private source=/Users/alice/project.ts token=secret credential=hunter2 exited unexpectedly (code 9)",
      providerOutput: "must never appear",
      websocketUrl: "ws://127.0.0.1/private-capability",
    });

    const report = diagnostics.supportReport({
      version: "0.0.10",
      platform: "darwin",
      architecture: "arm64",
      runtime: {
        phase: "restarting",
        generation: 7,
        pid: 1234,
        websocketUrl: "ws://127.0.0.1/private-capability",
        runtimeGenerationHash: null,
        lastError: "private runtime error",
        startupBlockerCode: null,
        restartAttempt: 2,
        restartScheduled: true,
      },
    });

    expect(report.eventCount).toBe(1);
    expect(report.text).toContain("Version: 0.0.10");
    expect(report.text).toContain("Channel: stable");
    expect(report.text).toContain("Platform: darwin");
    expect(report.text).toContain("Runtime: restarting");
    expect(report.text).toContain("Runtime generation: 7");
    expect(report.text).toContain("Runtime process exited unexpectedly (code 9).");
    expect(report.text).not.toContain("private");
    expect(report.text).not.toContain("alice");
    expect(report.text).not.toContain("project.ts");
    expect(report.text).not.toContain("hunter2");
    expect(report.text).not.toContain("providerOutput");
    expect(report.text).not.toContain("127.0.0.1");
    expect(report.text).not.toContain("1234");
    expect(Buffer.byteLength(report.text)).toBeLessThanOrEqual(64 * 1_024);
  });

  it("rejects legacy, tampered, and non-strict diagnostic records", () => {
    const root = fixture();
    const directory = runtimeDiagnosticsDirectory(root);
    const diagnostics = new RuntimeDiagnostics(directory);
    diagnostics.ensureDirectory();
    diagnostics.record("app.start");
    const valid = readFileSync(join(directory, "runtime.log"), "utf8").trim();
    const strictButUnsafe = signedRecord({
      schemaVersion: 1,
      at: new Date().toISOString(),
      event: "runtime.state",
      phase: "prompt=TOP_SECRET /mnt/customer/roadmap.txt",
    });
    writeFileSync(
      join(directory, "runtime.log"),
      [
        "not-json",
        JSON.stringify({ at: new Date().toISOString(), event: "provider.output", message: "secret output" }),
        JSON.stringify({ at: "invalid", event: "app.start" }),
        JSON.stringify({ at: new Date().toISOString(), event: "app.start" }),
        strictButUnsafe,
        JSON.stringify({
          ...JSON.parse(valid),
          event: "runtime.state",
        }),
        signedRecord({
          schemaVersion: 1,
          at: new Date().toISOString(),
          event: "app.start",
          prompt: "TOP_SECRET",
        }),
        valid,
      ].join("\n"),
      { mode: 0o600 },
    );

    const report = diagnostics.supportReport({
      version: "0.0.10",
      platform: "linux",
      architecture: "x64",
      runtime: null,
    });
    expect(report.eventCount).toBe(1);
    expect(report.text).toContain("app.start");
    expect(report.text).not.toContain("provider.output");
    expect(report.text).not.toContain("secret output");
    expect(report.text).not.toContain("TOP_SECRET");
    expect(report.text).not.toContain("roadmap.txt");
  });

  it("keeps long-session support summaries to the newest bounded lifecycle window", () => {
    const root = fixture();
    const diagnostics = new RuntimeDiagnostics(runtimeDiagnosticsDirectory(root), {
      maxFileBytes: 4 * 1_024 * 1_024,
    });
    // This case exercises reading a long history, not 500 durable appends.
    // Writer, short-write, rotation and retention behavior have real-I/O cases.
    const directory = diagnostics.ensureDirectory();
    const at = new Date().toISOString();
    const history = Array.from({ length: 500 }, (_, index) => signedRecord({
      schemaVersion: 1,
      at,
      event: "runtime.state",
      phase: "ready",
      generation: index + 1,
      restartAttempt: 0,
    })).join("\n");
    writeFileSync(join(directory, "runtime.log"), `${history}\n`, { mode: 0o600 });

    const report = diagnostics.supportReport({
      version: "0.0.10",
      platform: "linux",
      architecture: "x64",
      runtime: null,
    });

    expect(report.eventCount).toBe(120);
    expect(report.text).toContain("generation=500");
    expect(report.text).toContain("generation=381");
    expect(report.text).not.toContain("generation=380 ·");
    expect(Buffer.byteLength(report.text)).toBeLessThanOrEqual(64 * 1_024);
  });

  it("includes only the strict lifecycle and handoff projection in support reports", () => {
    const root = fixture();
    const diagnostics = new RuntimeDiagnostics(runtimeDiagnosticsDirectory(root));
    const report = diagnostics.supportReport({
      version: "0.0.10",
      platform: "linux",
      architecture: "x64",
      lifecycle: {
        schemaVersion: 1,
        capturedAt: "2030-01-01T00:00:05.000Z",
        runtimeStartedAt: "2030-01-01T00:00:00.000Z",
        runtimeUptimeMs: 5_000,
        runtimeGenerationHash: "123456789abc",
        buildMetadata: null,
        systemBootRelationship: "current",
        startupBlockerCodes: ["provider-cleanup-pending"],
        quarantineReason: null,
        cleanupProofMethod: "current-generation-lease",
        ownedResources: {
          providerRuns: 1,
          turns: 1,
          terminals: 0,
          workspaceRuns: 0,
          interactions: 1,
          maintenanceOperations: 0,
        },
        activeProviders: [{
          providerId: "codex",
          harnessId: "codex-app-server",
          version: "1.2.3",
          capabilityManifestDigest: "a".repeat(64),
          installationVerified: true,
          maintenanceState: "idle",
        }],
        providerMaintenance: [],
        updateHandoffPhase: null,
        unresolvedTurnCount: 1,
        unresolvedInteractionCount: 1,
        actionableState: "waiting-for-provider-cleanup",
      },
      updateHandoff: {
        state: "active",
        phase: "candidate-bootstrap-validated",
        platform: "linux",
        channel: "stable",
        oldVersion: "0.0.9",
        newVersion: "0.0.10",
        operationTag: "operation-safe-tag",
        oldRuntimeGenerationTag: "generation-safe-tag",
        revision: 3,
        createdAt: "2030-01-01T00:00:00.000Z",
        deadlineAt: "2030-01-01T01:00:00.000Z",
        transitionedAt: "2030-01-01T00:00:04.000Z",
        expired: false,
      },
      updatePreparation: {
        phase: "blocked",
        blocker: "active-work",
      },
      buildMetadata: {
        source: "github-actions",
        sourceRevision: "b".repeat(40),
        runId: "1234567890",
        runAttempt: 2,
        releaseTag: "v0.0.10",
      },
      runtime: {
        phase: "ready",
        generation: 1,
        pid: 1234,
        websocketUrl: "ws://127.0.0.1:1234/runtime-capability",
        runtimeGenerationHash: "123456789abc",
        restartAttempt: 0,
        restartScheduled: false,
        lastError: null,
        startupBlockerCode: null,
      },
    });

    expect(report.text).toContain("Lifecycle state: waiting-for-provider-cleanup");
    expect(report.text).toContain("Runtime generation hash: 123456789abc");
    expect(report.text).toContain("codex/codex-app-server@1.2.3");
    expect(report.text).toContain(
      `Build metadata: github-actions revision=${"b".repeat(40)} run=1234567890 attempt=2 release=v0.0.10`,
    );
    expect(report.text).toContain(
      "Update preparation: blocked blocker=active-work",
    );
    expect(report.text).toContain("Update handoff: candidate-bootstrap-validated");
    expect(report.text).not.toContain("operation-safe-tag");
    expect(report.text).not.toContain("generation-safe-tag");
  });

  it("drops malformed update and build diagnostic objects", () => {
    const root = fixture();
    const diagnostics = new RuntimeDiagnostics(runtimeDiagnosticsDirectory(root));
    const report = diagnostics.supportReport({
      version: "0.0.10",
      platform: "linux",
      architecture: "x64",
      runtime: null,
      updatePreparation: {
        phase: "blocked",
        blocker: "prompt=/home/person/private",
      } as never,
      buildMetadata: {
        source: "github-actions",
        sourceRevision: "secret=/home/person/private",
        runId: "private-run",
        runAttempt: 1,
        releaseTag: null,
      } as never,
    });

    expect(report.text).toContain("Build metadata: unavailable");
    expect(report.text).toContain("Update preparation: unavailable");
    expect(report.text).not.toContain("person");
    expect(report.text).not.toContain("private-run");
  });

  it("omits arbitrary state messages from both new logs and support summaries", () => {
    const root = fixture();
    const diagnostics = new RuntimeDiagnostics(runtimeDiagnosticsDirectory(root), {
      maxFileBytes: 4 * 1_024 * 1_024,
    });
    for (let generation = 1; generation <= 120; generation += 1) {
      diagnostics.record("runtime.state", {
        phase: "ready",
        generation,
        message: "🌟".repeat(400),
      });
    }

    const report = diagnostics.supportReport({
      version: "0.0.10",
      platform: "darwin",
      architecture: "arm64",
      runtime: null,
    });

    expect(report.eventCount).toBeGreaterThan(0);
    expect(report.eventCount).toBe(120);
    expect(Buffer.byteLength(report.text, "utf8")).toBeLessThanOrEqual(64 * 1_024);
    expect(report.text).not.toContain("\uFFFD");
    expect(report.text).not.toContain("🌟");
    expect(report.text).toContain("generation=120");
    expect(report.text).not.toContain("generation=1 ·");
    expect(report.text).toContain("Recent lifecycle events (120):");
    expect(report.text).toContain("Privacy: prompts, source, project paths");
  });
});
