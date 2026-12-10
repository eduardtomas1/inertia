// @inertia-test-suite portable
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";

import { spawnRuntimeOwnedProcess } from "../../src/node/runtime-owned-processes";
import { linuxProcessCanExecute } from "../../src/node/runtime-owned-process-posix";
import { providerEnvironment } from "../../src/server/environment";
import { AgentHarnessRegistry, detectProvider, ProviderManager } from "../../src/server/providers";
import { providerFailureMessage } from "../../src/server/provider/adapters";
import { createProcessLifecycleHarnessForTests } from "../helpers/providers/process-lifecycle-harness";
import {
  providerAuthLaunchEnvironment,
  providerAuthLoginArgs,
  providerAuthStatusArgs,
} from "../../src/server/provider/auth";
import { terminateProcessTreeAndWait } from "../../src/server/process-lifecycle";
import {
  portableFixtureRoot,
  portableNodeExecutable,
  removePortableFixture,
  waitFor,
  writeNodeFlagExecutable,
  writeNodeSubcommand,
} from "../helpers/portable-provider-fixture";
import { nativeProviderRunInput } from "./model-route-fixture";
import { activatePreparedRuntimeOwnedProcessRegistry as activateRuntimeOwnedProcessRegistry } from
  "../helpers/prepared-runtime-owned-process-registry";

const MUTATED_ENVIRONMENT_KEYS = [
  "CODEX_HOME",
  "CODEX_INSTALL_DIR",
  "HOME",
  "HTTPS_PROXY",
  "OPENAI_API_KEY",
  "PATH",
  "SHELL",
  "ZDOTDIR",
] as const;

describe("provider runtime", { concurrent: false }, () => {
  const roots: string[] = [];
  const descendantPids: number[] = [];
  const ownershipDeactivators: Array<() => void> = [];
  const originalEnvironment = Object.fromEntries(MUTATED_ENVIRONMENT_KEYS.map((key) => [key, process.env[key]]));

  afterEach(async () => {
    while (ownershipDeactivators.length > 0) ownershipDeactivators.pop()?.();
    for (const pid of descendantPids.splice(0)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // The process-tree cleanup under test may already have removed it.
      }
    }
    for (const key of MUTATED_ENVIRONMENT_KEYS) {
      const value = originalEnvironment[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await Promise.all(roots.splice(0).map(removePortableFixture));
    await providerEnvironment(true);
  });

  function temporaryRoot(): string {
    const root = portableFixtureRoot("provider runtime");
    roots.push(root);
    return root;
  }

  function nodeProgram(root: string, name: string, source: string): { command: string; program: string } {
    return {
      command: portableNodeExecutable(root, name),
      program: writeNodeSubcommand(root, `${name}-fixture`, source),
    };
  }

  function nodeCommand(root: string, name: string, source: string): string {
    const program = writeNodeSubcommand(root, `${name}.cjs`, source);
    if (process.platform === "win32") {
      const command = join(root, `${name}.cmd`);
      writeFileSync(
        command,
        `@"${process.execPath}" "${program}" %*\r\n`,
        "utf8",
      );
      return command;
    }
    const command = join(root, name);
    const shellLiteral = (value: string): string =>
      `'${value.replaceAll("'", "'\"'\"'")}'`;
    writeFileSync(
      command,
      `#!/bin/sh\nexec ${shellLiteral(process.execPath)} ${shellLiteral(program)} "$@"\n`,
      "utf8",
    );
    chmodSync(command, 0o700);
    return command;
  }

  function processExists(pid: number): boolean {
    if (process.platform === "linux") {
      const executable = linuxProcessCanExecute(pid);
      if (executable !== null) return executable;
    }
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  function codexExecutable(
    root: string,
    name: string,
    options: { authenticated?: boolean; result?: string; stayAlive?: boolean; appServer?: boolean } = {},
    executableDirectory = root,
  ): string {
    const authenticated = options.authenticated ?? true;
    const result = options.result ?? "A calm result.";
    const command = portableNodeExecutable(executableDirectory, name);
    writeNodeSubcommand(root, "login", `
if (${JSON.stringify(authenticated)}) {
  console.log("Logged in using ChatGPT");
  process.exit(0);
}
console.error("Not logged in");
process.exit(1);
`);
    writeNodeSubcommand(root, "app-server", `
const fs = require("node:fs");
const readline = require("node:readline");
const args = process.argv.slice(2);
if (args[0] === "--help") {
  ${options.appServer === false ? 'console.error("unknown subcommand app-server"); process.exit(2);' : 'console.log("Usage: codex app-server [OPTIONS] - Run the app server"); process.exit(0);'}
}
if (args.length === 0) {
  const messages = [];
  const capture = (message) => {
    if (!process.env.HOME) return;
    messages.push(message);
    fs.writeFileSync(
      require("node:path").join(process.env.HOME, "invocation.json"),
      JSON.stringify({ args: ["app-server", ...args], messages }),
    );
  };
  const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
  let threadId = "11111111-1111-4111-8111-111111111111";
  const turnId = "turn-1";
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    const message = JSON.parse(line);
    capture(message);
    if (message.method === "initialize") return send({ id: message.id, result: { userAgent: "fake" } });
    if (message.method === "initialized") return;
    if (message.method === "model/list") return send({ id: message.id, result: { data: [], nextCursor: null } });
    if (message.method === "account/rateLimits/read") return send({ id: message.id, result: { rateLimits: null, rateLimitsByLimitId: null } });
    if (message.method === "thread/start" || message.method === "thread/resume") {
      threadId = message.params.threadId || threadId;
      return send({ id: message.id, result: { thread: { id: threadId }, model: "fake" } });
    }
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: turnId, status: "inProgress", items: [], error: null } } });
      send({ method: "turn/started", params: { threadId, turn: { id: turnId, status: "inProgress", items: [], error: null } } });
      ${options.stayAlive ? "return;" : `const text = ${JSON.stringify(result)} + (process.env.CODEX_HOME ? ":" + process.env.CODEX_HOME : "");
      send({ method: "item/agentMessage/delta", params: { threadId, turnId, itemId: "message-1", delta: text } });
      return send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed", items: [], error: null } } });`}
    }
    if (message.method === "turn/interrupt") {
      send({ id: message.id, result: {} });
      return send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "interrupted", items: [], error: null } } });
    }
  });
  return;
}
process.stderr.write("Unexpected fake Codex invocation\\n");
process.exit(2);
`);
    return command;
  }

  function fakeCodex(): { root: string; command: string } {
    const root = temporaryRoot();
    return { root, command: codexExecutable(root, "fake-codex") };
  }

  it("detects, normalizes, and completes a streamed Codex-style session", async () => {
    const fake = fakeCodex();
    const manager = ProviderManager.createForTests({ commands: { codex: fake.command } });
    const detection = await manager.detect("codex", { cwd: fake.root });
    expect(detection).toMatchObject({ available: true, version: process.version, installState: "installed", authState: "authenticated", canRun: true });

    const text: string[] = [];
    const sessions: string[] = [];
    const result = await manager.run(
      nativeProviderRunInput({ providerId: "codex", conversationId: "conversation", cwd: fake.root, prompt: "Do the work", interactionMode: "build", access: "full" }),
      { onText: (event) => text.push(event.text), onSession: (event) => sessions.push(event.sessionId) },
    );
    expect(result).toMatchObject({ status: "completed", text: "A calm result.", sessionId: "11111111-1111-4111-8111-111111111111" });
    expect(text).toEqual(["A calm result."]);
    expect(sessions).toEqual(["11111111-1111-4111-8111-111111111111"]);
    await manager.disposeAll();
  });

  it("expands CODEX_HOME before launching a shell-free Codex App Server", async () => {
    const fake = fakeCodex();
    process.env.CODEX_HOME = "~/.codex-work";
    const manager = ProviderManager.createForTests({ commands: { codex: fake.command } });

    const result = await manager.run(
      nativeProviderRunInput({
        providerId: "codex",
        conversationId: "conversation-home-shorthand",
        cwd: fake.root,
        prompt: "Read the home path",
        interactionMode: "build",
        access: "full",
      }),
    );

    expect(result).toMatchObject({
      status: "completed",
      text: `A calm result.:${join(homedir(), ".codex-work")}`,
    });
    await manager.disposeAll();
  });

  it("selects the newest working candidate from a multi-install probe", async () => {
    const root = temporaryRoot();
    const older = join(root, "older provider", "codex");
    const newer = join(root, "newer provider", "codex");
    const detection = await detectProvider("codex", { command: "codex", cwd: root }, {
      executableCandidates: async () => [older, newer],
      probeProcess: async (executable, args) => ({
        started: true,
        timedOut: false,
        exitCode: 0,
        output: args[0] === "--version"
          ? `codex ${executable === newer ? "2.3.1" : "1.9.0"}`
          : args[0] === "login"
            ? "Logged in using ChatGPT"
            : "codex app-server - Run the app server",
        cleanupConfirmed: true,
      }),
    });

    expect(detection).toMatchObject({
      available: true,
      executable: newer,
      version: "2.3.1",
      authState: "authenticated",
      canRun: true,
    });
  });

  it("quarantines a provider discovery guardian once instead of tainting ownership when it closes by signal", async () => {
    const root = temporaryRoot();
    const executable = join(root, "codex");
    const identity = {
      platform: "darwin" as const,
      pid: 4_242,
      parentPid: process.pid,
      processGroupId: 4_242,
      sessionId: 4_242,
      startTimeSeconds: "1756100000",
      startTimeMicroseconds: 123_456,
    };
    const requestRecovery = vi.fn();
    const quarantined = vi.fn();
    const deactivate = activateRuntimeOwnedProcessRegistry(
      root,
      "40000000-0000-4000-8000-000000000004:1",
      "test:30000000-0000-4000-8000-000000000003",
      {
        platform: "darwin",
        darwinGuardianPath: "/trusted/runtime-process-guardian",
        readDarwinGuardianReadyAsync: async () => identity,
        readDarwinIdentity: () => identity,
        readDarwinSessionEmptyAsync: async () => true,
        readDarwinEscapeesAsync: async () => ({
          absent: false,
          remaining: [{ pid: 5_151, startTimeSeconds: "1756100001", startTimeMicroseconds: 7 }],
        }),
        onTainted: requestRecovery,
        onProcessFault: quarantined,
      },
    );
    if (deactivate) ownershipDeactivators.push(deactivate);
    const processKill = vi.spyOn(process, "kill").mockReturnValue(true);
    let closeHandler = (
      _code: number | null,
      _signal: NodeJS.Signals | null,
    ): void => { throw new Error("The close handler was not registered."); };
    const child = {
      pid: identity.pid,
      spawnfile: "/trusted/runtime-process-guardian",
      kill: vi.fn(() => true),
      once: vi.fn((event: string, listener: typeof closeHandler) => {
        if (event === "close") closeHandler = listener;
        return child;
      }),
    } as unknown as ChildProcess;
    let spawnedProbe = false;
    try {
      const detection = await detectProvider("codex", {
        command: executable,
        cwd: root,
      }, {
        executableCandidates: async () => [executable],
        probeProcess: async (_candidate, args) => {
          if (!spawnedProbe) {
            spawnedProbe = true;
            spawnRuntimeOwnedProcess(() => child);
            await vi.waitFor(() => {
              expect(processKill).toHaveBeenCalledWith(identity.pid, "SIGUSR1");
            });
            await new Promise<void>((resolve) => setImmediate(resolve));
            closeHandler(null, "SIGUSR2");
            closeHandler(null, "SIGUSR2");
          }
          return {
            started: true,
            timedOut: false,
            exitCode: 0,
            output: args[0] === "--version"
              ? "codex 2.3.1"
              : args[0] === "login"
                ? "Logged in using ChatGPT"
                : "codex app-server - Run the app server",
            cleanupConfirmed: true,
          };
        },
      });

      expect(detection).toMatchObject({ available: true, canRun: true });
      await vi.waitFor(() => expect(quarantined).toHaveBeenCalledOnce());
      expect(quarantined).toHaveBeenCalledWith({
        kind: "quarantined",
        diagnostic: { stage: "darwin-guardian-close", signal: "SIGUSR2" },
      });
      expect(requestRecovery).not.toHaveBeenCalled();
    } finally {
      processKill.mockRestore();
    }
  });

  it("checks installation readiness without probing or forwarding authentication", async () => {
    const root = temporaryRoot();
    const executable = join(root, "codex");
    const probes: string[][] = [];
    process.env.OPENAI_API_KEY = "must-not-reach-readiness-probe";
    process.env.CODEX_HOME = join(root, "custom-codex-home");
    process.env.CODEX_INSTALL_DIR = join(root, "custom-codex-install");

    const detection = await detectProvider("codex", {
      command: "codex",
      cwd: root,
      probeAuthentication: false,
      refreshEnvironment: true,
    }, {
      executableCandidates: async (_command, environment) => {
        expect(environment.env).toMatchObject({
          CODEX_HOME: process.env.CODEX_HOME,
          CODEX_INSTALL_DIR: process.env.CODEX_INSTALL_DIR,
        });
        expect(environment.env).not.toHaveProperty("OPENAI_API_KEY");
        return [executable];
      },
      probeProcess: async (_executable, args, environment) => {
        probes.push([...args]);
        expect(environment.env).not.toHaveProperty("OPENAI_API_KEY");
        expect(environment.env).not.toHaveProperty("HOME");
        expect(environment.env).not.toHaveProperty("HTTPS_PROXY");
        expect(environment.env).not.toHaveProperty("CODEX_HOME");
        expect(environment.env).not.toHaveProperty("CODEX_INSTALL_DIR");
        return {
          started: true,
          timedOut: false,
          exitCode: 0,
          output: args[0] === "--version"
            ? "codex 2.3.1"
            : "codex app-server - Run the app server",
          cleanupConfirmed: true,
        };
      },
    });

    expect(probes).toEqual([
      ["--version"],
      ["app-server", "--help"],
    ]);
    expect(detection).toMatchObject({
      available: true,
      version: "2.3.1",
      installState: "installed",
      authState: "unknown",
      canRun: false,
      statusMessage: "Codex is installed; authentication was not checked",
    });
  });

  it("isolates every candidate probe and authenticates only the verified selection", async () => {
    const root = temporaryRoot();
    const older = join(root, "adversarial-codex");
    const selected = join(root, "verified-codex");
    process.env.HOME = join(root, "private-home");
    process.env.HTTPS_PROXY = "https://user:password@proxy.example";
    process.env.OPENAI_API_KEY = "selected-auth-only";
    process.env.CODEX_HOME = join(root, "candidate-codex-home");
    process.env.CODEX_INSTALL_DIR = join(root, "candidate-codex-install");
    const calls: Array<{
      executable: string;
      args: readonly string[];
      environment: NodeJS.ProcessEnv;
    }> = [];

    const detection = await detectProvider("codex", {
      command: "codex",
      cwd: root,
      refreshEnvironment: true,
    }, {
      executableCandidates: async (_command, environment) => {
        expect(environment.env).toMatchObject({
          CODEX_HOME: process.env.CODEX_HOME,
          CODEX_INSTALL_DIR: process.env.CODEX_INSTALL_DIR,
        });
        expect(environment.env).not.toHaveProperty("HOME");
        expect(environment.env).not.toHaveProperty("HTTPS_PROXY");
        expect(environment.env).not.toHaveProperty("OPENAI_API_KEY");
        return [older, selected];
      },
      probeProcess: async (executable, args, environment) => {
        calls.push({ executable, args: [...args], environment: { ...environment.env } });
        if (args[0] === "login") {
          expect(executable).toBe(selected);
          expect(environment.env).toMatchObject({
            CODEX_HOME: process.env.CODEX_HOME,
            CODEX_INSTALL_DIR: process.env.CODEX_INSTALL_DIR,
            HOME: process.env.HOME,
            HTTPS_PROXY: process.env.HTTPS_PROXY,
            OPENAI_API_KEY: process.env.OPENAI_API_KEY,
          });
          return {
            started: true,
            timedOut: false,
            exitCode: 0,
            output: "Logged in using ChatGPT",
            cleanupConfirmed: true,
          };
        }
        expect(environment.env).not.toHaveProperty("HOME");
        expect(environment.env).not.toHaveProperty("HTTPS_PROXY");
        expect(environment.env).not.toHaveProperty("OPENAI_API_KEY");
        expect(environment.env).not.toHaveProperty("CODEX_HOME");
        expect(environment.env).not.toHaveProperty("CODEX_INSTALL_DIR");
        return {
          started: true,
          timedOut: false,
          exitCode: 0,
          output: args[0] === "--version"
            ? `codex ${executable === selected ? "2.0.0" : "1.0.0"}`
            : "codex app-server - Run the app server",
          cleanupConfirmed: true,
        };
      },
    });

    expect(detection).toMatchObject({
      executable: selected,
      authState: "authenticated",
      canRun: true,
    });
    expect(calls.filter(({ args }) => args[0] === "login")).toHaveLength(1);
    expect(calls.filter(({ executable }) => executable === older).every(
      ({ environment }) => environment.OPENAI_API_KEY === undefined,
    )).toBe(true);
  });

  it("uses the newest App Server-capable Codex candidate and prefers a native executable at the same version", async () => {
    const root = temporaryRoot();
    const oldCompatible = join(root, "codex-old.exe");
    const newUnsupported = join(root, "codex-new.cmd");
    const nativeTie = join(root, "codex-native.exe");
    const shimTie = join(root, "codex-shim.cmd");
    const probes = async (executable: string, args: readonly string[]) => ({
      started: true,
      timedOut: false,
      exitCode: args[0] === "app-server" && executable === newUnsupported ? 2 : 0,
      output: args[0] === "--version"
        ? `codex ${executable === oldCompatible ? "2.0.0" : executable === newUnsupported ? "3.0.0" : "4.0.0"}`
        : args[0] === "login"
          ? "Logged in using ChatGPT"
          : executable === newUnsupported ? "unknown subcommand" : "codex app-server",
      cleanupConfirmed: true,
    });

    const compatibleFallback = await detectProvider("codex", { command: "codex", cwd: root }, {
      executableCandidates: async () => [oldCompatible, newUnsupported],
      probeProcess: probes,
    });
    expect(compatibleFallback).toMatchObject({ executable: oldCompatible, version: "2.0.0", canRun: true });

    const nativePreference = await detectProvider("codex", { command: "codex", cwd: root }, {
      executableCandidates: async () => [shimTie, nativeTie],
      probeProcess: probes,
    });
    expect(nativePreference).toMatchObject({ executable: nativeTie, version: "4.0.0", canRun: true });
  });

  it("resolves and reuses an absolute command path and its discovered environment", async () => {
    const root = temporaryRoot();
    const selectedBin = join(root, "selected provider bin");
    mkdirSync(selectedBin, { recursive: true });
    const selectedCommand = codexExecutable(root, "codex", { result: "selected" }, selectedBin);
    const capturePath = join(root, "invocation.json");
    const path = [selectedBin, process.env.PATH ?? ""].filter(Boolean).join(delimiter);
    process.env.HOME = root;
    process.env.ZDOTDIR = root;
    process.env.PATH = path;
    process.env.CODEX_HOME = "from-discovery";

    const manager = ProviderManager.createForTests({ commands: { codex: "codex" } });
    const detection = await manager.detect("codex", { cwd: root, refreshEnvironment: true });
    expect(detection).toMatchObject({ available: true, version: process.version, executable: realpathSync.native(selectedCommand), authState: "authenticated" });

    process.env.PATH = root;
    process.env.CODEX_HOME = "after-discovery";
    const result = await manager.run(nativeProviderRunInput({
      providerId: "codex",
      conversationId: "resume-conversation",
      cwd: root,
      prompt: "Continue carefully",
      interactionMode: "build",
      access: "full",
      sessionId: "22222222-2222-4222-8222-222222222222",
      model: "test-model",
      imagePaths: [join(root, "reference.png")],
    }));

    expect(result).toMatchObject({ status: "completed", text: "selected:from-discovery" });
    const invocation = JSON.parse(readFileSync(capturePath, "utf8")) as { args: string[]; messages: Array<Record<string, unknown>> };
    expect(invocation.args).toEqual(["app-server"]);
    expect(invocation.messages.find(({ method }) => method === "thread/resume")).toMatchObject({
      params: {
        threadId: "22222222-2222-4222-8222-222222222222",
        approvalPolicy: "never",
        sandbox: "danger-full-access",
        model: "test-model",
      },
    });
    expect(invocation.messages.find(({ method }) => method === "turn/start")).toMatchObject({
      params: {
        approvalPolicy: "never",
        sandboxPolicy: { type: "dangerFullAccess" },
        model: "test-model",
        input: [
          { type: "text", text: "Continue carefully", text_elements: [] },
          { type: "localImage", path: join(root, "reference.png") },
        ],
      },
    });
    await manager.disposeAll();
  });

  it("reports a missing executable without attempting provider authentication", async () => {
    const root = temporaryRoot();
    const command = join(root, process.platform === "win32" ? "missing-codex.exe" : "missing-codex");

    const detection = await detectProvider("codex", { command, cwd: root, refreshEnvironment: true });

    expect(detection).toMatchObject({ available: false, installState: "not-installed", authState: "unknown", canRun: false });
    expect(detection.executable).toBeUndefined();
    expect(detection.statusMessage).toBe("Codex CLI not found");
  });

  it("removes descendants from a timed-out provider discovery probe", async () => {
    const root = temporaryRoot();
    const childPidPath = join(root, "discovery-child.pid");
    const descendantExecutable = portableNodeExecutable(
      root,
      "discovery-descendant",
    );
    const command = nodeCommand(root, "hanging-codex", `
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const descendant = spawn(
  ${JSON.stringify(descendantExecutable)},
  ["-e", "setInterval(() => {}, 1000)"],
  { stdio: "ignore" },
);
fs.writeFileSync(${JSON.stringify(childPidPath)}, String(descendant.pid));
setInterval(() => {}, 1000);
`);

    const deadlineControl: { fire: (() => void) | null } = { fire: null };
    let notifyDeadlineScheduled!: () => void;
    const deadlineScheduled = new Promise<void>((resolve) => {
      notifyDeadlineScheduled = resolve;
    });

    const detection = detectProvider("codex", {
      command,
      cwd: root,
      refreshEnvironment: true,
      timeoutMs: 250,
    }, {
      scheduleProbeDeadline: (onDeadline) => {
        deadlineControl.fire = onDeadline;
        notifyDeadlineScheduled();
        return {
          cancel: () => {
            deadlineControl.fire = null;
          },
        };
      },
    });

    await deadlineScheduled;
    let descendantPid = 0;
    let readinessError: unknown;
    try {
      await waitFor("the discovery descendant PID to be recorded", () => {
        try {
          descendantPid = Number(readFileSync(childPidPath, "utf8"));
          return Number.isSafeInteger(descendantPid) && descendantPid > 0;
        } catch {
          return false;
        }
      });
    } catch (error) {
      readinessError = error;
    }
    if (descendantPid > 0) descendantPids.push(descendantPid);
    const fireDeadline = deadlineControl.fire;
    expect(fireDeadline).not.toBeNull();
    fireDeadline?.();
    await expect(detection).resolves.toMatchObject({
      available: false,
      installState: "unresponsive",
      canRun: false,
      probeTimedOut: true,
    });
    if (readinessError) throw readinessError;

    expect(Number.isSafeInteger(descendantPid) && descendantPid > 0).toBe(true);
    if (process.platform === "win32") {
      // A stopped Windows PID can be recycled by another Vitest worker before
      // this assertion runs. The owned executable remains a stable identity:
      // Windows cannot delete it until the original descendant releases it.
      await waitFor("the discovery descendant executable to be released", () => {
        try {
          rmSync(descendantExecutable);
          return true;
        } catch {
          return false;
        }
      });
      // Executable release proves the owned process is gone, so do not retain
      // its now-recyclable PID for afterEach. If the assertion throws first,
      // the PID remains registered for best-effort failure-path cleanup.
      descendantPids.pop();
    } else {
      await waitFor(
        "the discovery descendant to stop",
        () => !processExists(descendantPid),
      );
    }
  });

  it("drains every concurrent discovery probe before aborted detection settles", async () => {
    const root = temporaryRoot();
    const candidates = [join(root, "codex-one"), join(root, "codex-two")];
    const cleanupResolvers = new Map<string, () => void>();
    const probeStarted = new Set<string>();
    const cleanupStarted = new Set<string>();
    const controller = new AbortController();
    const detection = detectProvider("codex", {
      cwd: root,
      signal: controller.signal,
    }, {
      executableCandidates: async () => candidates,
      probeProcess: async (executable, _args, _environment, _cwd, _timeoutMs, signal) => {
        probeStarted.add(executable);
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve();
          else signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        cleanupStarted.add(executable);
        await new Promise<void>((resolve) => {
          cleanupResolvers.set(executable, resolve);
        });
        return {
          started: true,
          timedOut: false,
          exitCode: null,
          output: "",
          cleanupConfirmed: executable === candidates[0],
          aborted: true,
        };
      },
    });
    let settled = false;
    const observed = detection.then(
      () => { settled = true; },
      (error: unknown) => {
        settled = true;
        throw error;
      },
    );

    await vi.waitFor(() => expect(probeStarted).toEqual(new Set(candidates)));
    controller.abort();
    await vi.waitFor(() => expect(cleanupStarted).toEqual(new Set(candidates)));
    cleanupResolvers.get(candidates[0]!)?.();
    await Promise.resolve();
    expect(settled).toBe(false);
    cleanupResolvers.get(candidates[1]!)?.();

    await expect(observed).rejects.toThrow(
      "Provider discovery process tree could not be confirmed stopped",
    );
    expect(settled).toBe(true);
  });

  it("reports an unconfirmed timed-out discovery cleanup instead of readiness", async () => {
    const root = temporaryRoot();
    const command = nodeCommand(
      root,
      "unconfirmed-codex",
      "setInterval(() => {}, 1000);",
    );

    await expect(detectProvider("codex", {
      command,
      cwd: root,
      refreshEnvironment: true,
      timeoutMs: 250,
    }, {
      terminateProcessTree: async (child, force) => {
        await terminateProcessTreeAndWait(child, force);
        return false;
      },
    })).resolves.toMatchObject({
      available: false,
      installState: "error",
      canRun: false,
      statusMessage: "Codex probe timed out, and its process tree could not be confirmed stopped",
    });
  });

  it("does not report readiness after unconfirmed auth-probe cleanup", async () => {
    const root = temporaryRoot();
    const command = join(root, "codex");

    await expect(detectProvider("codex", { command, cwd: root }, {
      executableCandidates: async () => [command],
      probeProcess: async (_executable, args) => args[0] === "login"
        ? {
            started: true,
            timedOut: true,
            exitCode: null,
            output: "",
            cleanupConfirmed: false,
          }
        : {
            started: true,
            timedOut: false,
            exitCode: 0,
            output: args[0] === "--version"
              ? "codex 1.2.3"
              : "codex app-server - Run the app server",
            cleanupConfirmed: true,
          },
    })).resolves.toMatchObject({
      available: true,
      installState: "installed",
      canRun: false,
      statusMessage: "Codex connection probe timed out, and its process tree could not be confirmed stopped",
    });
  });

  it("blocks admission when any discovered candidate has unconfirmed cleanup", async () => {
    const root = temporaryRoot();
    const unconfirmed = join(root, "old-codex");
    const selected = join(root, "new-codex");
    let authenticationProbes = 0;

    await expect(detectProvider("codex", { cwd: root }, {
      executableCandidates: async () => [unconfirmed, selected],
      probeProcess: async (executable, args) => {
        if (args[0] === "login") authenticationProbes += 1;
        if (executable === unconfirmed) {
          return {
            started: true,
            timedOut: true,
            exitCode: null,
            output: "",
            cleanupConfirmed: false,
          };
        }
        return {
          started: true,
          timedOut: false,
          exitCode: 0,
          output: args[0] === "--version"
            ? "codex 2.0.0"
            : args[0] === "app-server"
            ? "codex app-server - Run the app server"
            : "Logged in using ChatGPT",
          cleanupConfirmed: true,
        };
      },
    })).resolves.toMatchObject({
      available: true,
      authState: "unknown",
      canRun: false,
      cleanupConfirmed: false,
      statusMessage: "Codex probe cleanup could not be confirmed stopped",
    });
    expect(authenticationProbes).toBe(0);
  });

  it("reports a candidate with a failing version probe as an installation error", async () => {
    const root = temporaryRoot();
    const command = portableNodeExecutable(root, "broken-codex");
    const detection = await detectProvider("codex", { command, cwd: root }, {
      probeProcess: async () => ({
        started: true,
        timedOut: false,
        cleanupConfirmed: true,
        exitCode: 7,
        output: "version probe failed",
      }),
    });

    expect(detection).toMatchObject({ available: false, installState: "error", authState: "unknown", canRun: false });
    expect(detection.statusMessage).toBe("Codex CLI was found but failed to start");
  });

  it("distinguishes authenticated and unauthenticated provider probes", async () => {
    const authenticatedRoot = temporaryRoot();
    const unauthenticatedRoot = temporaryRoot();
    const authenticated = codexExecutable(authenticatedRoot, "connected-codex", { authenticated: true });
    const unauthenticated = codexExecutable(unauthenticatedRoot, "signed-out-codex", { authenticated: false });

    // Probe the freshly copied Windows executables independently. Running
    // both copies at once can race host scanning and turn a valid fixture
    // into an unrelated launch error.
    const connected = await detectProvider("codex", {
      command: authenticated,
      cwd: authenticatedRoot,
    });
    const signedOut = await detectProvider("codex", {
      command: unauthenticated,
      cwd: unauthenticatedRoot,
    });

    expect(connected).toMatchObject({ installState: "installed", authState: "authenticated", canRun: true, statusMessage: "Connected" });
    expect(signedOut).toMatchObject({ installState: "installed", authState: "unauthenticated", canRun: false, statusMessage: "Sign in required" });
  });

  it("requires an app-server-compatible Codex CLI", async () => {
    const root = temporaryRoot();
    const command = codexExecutable(root, "old-codex", { authenticated: true, appServer: false });

    await expect(detectProvider("codex", { command, cwd: root })).resolves.toMatchObject({
      installState: "installed",
      authState: "unknown",
      canRun: false,
      statusMessage: "Codex App Server is unsupported; update the selected CLI",
    });
  });

  it("parses Claude authentication JSON", async () => {
    const connectedRoot = temporaryRoot();
    const signedOutRoot = temporaryRoot();
    const connected = portableNodeExecutable(connectedRoot, "claude-connected");
    const signedOut = portableNodeExecutable(signedOutRoot, "claude-signed-out");
    writeNodeSubcommand(connectedRoot, "auth", `console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }));`);
    writeNodeSubcommand(signedOutRoot, "auth", `console.log(JSON.stringify({ loggedIn: false }));`);

    await expect(detectProvider("claude", { command: connected, cwd: connectedRoot })).resolves.toMatchObject({ authState: "authenticated", canRun: true });
    await expect(detectProvider("claude", { command: signedOut, cwd: signedOutRoot })).resolves.toMatchObject({ authState: "unauthenticated", canRun: false });
  });

  it("does not treat OpenCode's successful zero-credential listing as runnable", async () => {
    const executable = join(temporaryRoot(), "opencode");
    await expect(detectProvider("opencode", { command: executable }, {
      executableCandidates: async () => [executable],
      probeOpenCodePureIsolation: async () => ({
        cleanupConfirmed: true,
        outcome: "verified",
      }),
      probeProcess: async (_candidate, args) => ({
        exitCode: 0,
        output: args[0] === "--version"
          ? "opencode 1.18.26"
          : args[0] === "serve"
            ? "--pure run without external plugins"
            : "Credentials\n0 credentials",
        started: true,
        timedOut: false,
        cleanupConfirmed: true,
      }),
    })).resolves.toMatchObject({
      available: true,
      installState: "installed",
      authState: "unknown",
      canRun: false,
      statusMessage: "Installed; connection not confirmed",
    });
  });

  it("recognizes OpenCode credentials supplied through its active environment", async () => {
    const executable = join(temporaryRoot(), "opencode");
    await expect(detectProvider("opencode", { command: executable }, {
      executableCandidates: async () => [executable],
      probeOpenCodePureIsolation: async () => ({
        cleanupConfirmed: true,
        outcome: "verified",
      }),
      probeProcess: async (_candidate, args) => ({
        exitCode: 0,
        output: args[0] === "--version"
          ? "opencode 1.18.26"
          : args[0] === "serve"
            ? "--pure run without external plugins"
          : "Credentials\n0 credentials\nEnvironment\n1 environment variable",
        started: true,
        timedOut: false,
        cleanupConfirmed: true,
      }),
    })).resolves.toMatchObject({ authState: "configured", canRun: true, statusMessage: "Configured" });
  });

  it("rejects OpenCode CLIs without secure plugin-free serve mode", async () => {
    const executable = join(temporaryRoot(), "opencode");
    const probes: string[][] = [];
    await expect(detectProvider("opencode", { command: executable }, {
      executableCandidates: async () => [executable],
      probeProcess: async (_candidate, args) => {
        probes.push([...args]);
        return {
          exitCode: 0,
          output: args[0] === "--version"
            ? "opencode 1.18.26"
            : "serve --hostname --port",
          started: true,
          timedOut: false,
          cleanupConfirmed: true,
        };
      },
    })).resolves.toMatchObject({
      available: true,
      executable,
      version: "1.18.26",
      installState: "installed",
      authState: "unknown",
      canRun: false,
      cleanupConfirmed: true,
      statusMessage: "OpenCode CLI found, but secure plugin-free serve mode is unavailable; update the selected CLI",
    });
    expect(probes).toEqual([
      ["--version"],
      ["serve", "--help"],
    ]);
  });

  it.each([
    "serve --hostname --port --cors --service --stdio",
    "serve --pure --hostname --port",
  ])("admits verified OpenCode 2 without a background auth probe when serve help is %s", async (serveHelp) => {
    const executable = join(temporaryRoot(), "opencode");
    const probes: string[][] = [];
    const detection = detectProvider("opencode", { command: executable }, {
      executableCandidates: async () => [executable],
      probeOpenCodePureIsolation: async () => ({
        cleanupConfirmed: true,
        outcome: "verified",
      }),
      probeProcess: async (_candidate, args) => {
        probes.push([...args]);
        return {
          exitCode: 0,
          output: args[0] === "--version" ? "2.0.22" : serveHelp,
          started: true,
          timedOut: false,
          cleanupConfirmed: true,
        };
      },
    });
    await expect(detection).resolves.toMatchObject({
      executable,
      available: true,
      installState: "installed",
      authState: "unknown",
      canRun: true,
      cleanupConfirmed: true,
      statusMessage: "Installed; OpenCode verifies authentication when a request starts",
    });
    expect(probes).toEqual([
      ["--version"],
      ["serve", "--help"],
    ]);
  });

  it("normalizes the v-prefixed OpenCode 2 version and takes the v2 path", async () => {
    const root = temporaryRoot();
    // Captured from the real `@opencode/cli` 2.5.1 `--version` and `serve --help`.
    const executable = writeNodeFlagExecutable(root, "opencode", `
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(join(root, "argv.log"))}, JSON.stringify(args) + "\\n");
if (args[0] === "--version") {
  process.stdout.write("opencode v2.5.1\\n");
} else if (args[0] === "serve" && args[1] === "--help") {
  process.stdout.write([
    "DESCRIPTION", "  Start the v2 API and web server", "", "USAGE", "  opencode serve [flags]", "",
    "FLAGS", "  --hostname string", "  --port integer",
    "  --cors string        Additional allowed CORS origin (repeat for multiple origins)",
    "  --service", "  --stdio", "",
  ].join("\\n"));
} else {
  process.stderr.write("unexpected OpenCode invocation\\n");
  process.exit(2);
}
`);
    const isolationProbe = vi.fn(async () => ({ cleanupConfirmed: true, outcome: "verified" as const }));
    const detection = await detectProvider("opencode", { command: executable, timeoutMs: 10_000 }, {
      executableCandidates: async () => [executable],
      probeOpenCodePureIsolation: isolationProbe,
    });
    expect(detection).toMatchObject({
      executable,
      version: "2.5.1",
      available: true,
      installState: "installed",
      authState: "unknown",
      canRun: true,
      cleanupConfirmed: true,
      statusMessage: "Installed; OpenCode verifies authentication when a request starts",
    });
    expect(isolationProbe).toHaveBeenCalledWith(executable, "2.5.1", expect.anything(), expect.anything());
    // The v2 path never runs the 1.x `auth list` probe.
    expect(readFileSync(join(root, "argv.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[]))
      .toEqual([["--version"], ["serve", "--help"]]);
  });

  it("falls back to OpenCode 1.x when the OpenCode 2 serve flags are unverified", async () => {
    const root = temporaryRoot();
    const legacy = join(root, "legacy", "opencode");
    const next = join(root, "next", "opencode");
    await expect(detectProvider("opencode", { command: "opencode" }, {
      executableCandidates: async () => [next, legacy],
      probeOpenCodePureIsolation: async () => ({
        cleanupConfirmed: true,
        outcome: "verified",
      }),
      probeProcess: async (candidate, args) => ({
        exitCode: 0,
        output: args[0] === "--version"
          ? candidate === next ? "2.0.22" : "1.18.34"
          : args[0] === "serve"
            ? "--pure run without external plugins"
            : "Credentials\n0 credentials\nEnvironment\n1 environment variable",
        started: true,
        timedOut: false,
        cleanupConfirmed: true,
      }),
    })).resolves.toMatchObject({
      executable: legacy,
      version: "1.18.34",
      canRun: true,
    });
  });

  it.each([
    {
      outcome: "incompatible",
      cleanupConfirmed: true,
      installState: "installed",
      statusMessage: "OpenCode failed secure plugin-free runtime verification; update the selected CLI",
    },
    {
      outcome: "operational-error",
      cleanupConfirmed: true,
      installState: "error",
      statusMessage: "OpenCode could not complete secure plugin-free runtime verification; refresh to try again",
    },
    {
      outcome: "cancelled",
      cleanupConfirmed: true,
      installState: "error",
      statusMessage: "OpenCode could not complete secure plugin-free runtime verification; refresh to try again",
    },
    {
      outcome: "timed-out",
      cleanupConfirmed: true,
      installState: "unresponsive",
      probeTimedOut: true,
      statusMessage: "OpenCode did not respond in time; refresh to try again",
    },
    ...(["incompatible", "operational-error", "timed-out"] as const).map((outcome) => ({
      outcome,
      cleanupConfirmed: false,
      installState: "installed",
      statusMessage: "OpenCode discovery or plugin-free verification cleanup could not be confirmed stopped",
    })),
  ] as const)("fails closed when selected OpenCode semantic isolation is $outcome with cleanup $cleanupConfirmed", async ({
    outcome,
    cleanupConfirmed,
    installState,
    statusMessage,
    ...expected
  }) => {
    const executable = join(temporaryRoot(), "opencode");
    const isolationProbe = vi.fn(async () => ({
      cleanupConfirmed,
      outcome,
    }));
    const detected = await detectProvider("opencode", { command: executable }, {
      executableCandidates: async () => [executable],
      probeOpenCodePureIsolation: isolationProbe,
      probeProcess: async (_candidate, args) => ({
        exitCode: 0,
        output: args[0] === "--version"
          ? "opencode 1.18.26"
          : "serve --pure",
        started: true,
        timedOut: false,
        cleanupConfirmed: true,
      }),
    });
    expect(detected).toMatchObject({
      available: true,
      executable,
      installState,
      authState: "unknown",
      canRun: false,
      cleanupConfirmed,
      statusMessage,
    });
    expect(detected.probeTimedOut).toBe("probeTimedOut" in expected ? true : undefined);
    expect(isolationProbe).toHaveBeenCalledWith(
      executable,
      "1.18.26",
      expect.objectContaining({ env: expect.any(Object) }),
      expect.any(Function),
    );
  });

  it("admits an OAuth-only Kimi install for authoritative ACP authentication", async () => {
    const executable = join(temporaryRoot(), "kimi");
    const probes: string[][] = [];
    await expect(detectProvider("kimi", { command: executable }, {
      executableCandidates: async () => [executable],
      probeProcess: async (_candidate, args) => {
        probes.push([...args]);
        return {
          exitCode: 0,
          output: args[0] === "--version"
            ? "kimi 0.36.1"
            : args[0] === "acp"
              ? "Run Kimi Code as an Agent Client Protocol (ACP) server"
              : JSON.stringify({ providers: {} }),
          started: true,
          timedOut: false,
          cleanupConfirmed: true,
        };
      },
    })).resolves.toMatchObject({
      available: true,
      installState: "installed",
      authState: "unknown",
      canRun: true,
      statusMessage: "Installed; Kimi ACP will verify sign-in when a session starts",
    });
    expect(probes).toEqual([
      ["--version"],
      ["acp", "--help"],
      ["provider", "list", "--json"],
    ]);
  });

  it("blocks Kimi when its credential probe explicitly requires login", async () => {
    const executable = join(temporaryRoot(), "kimi");
    await expect(detectProvider("kimi", { command: executable }, {
      executableCandidates: async () => [executable],
      probeProcess: async (_candidate, args) => ({
        exitCode: args[0] === "provider" ? 1 : 0,
        output: args[0] === "--version"
          ? "kimi 0.36.1"
          : args[0] === "acp"
            ? "Run Kimi Code as an Agent Client Protocol (ACP) server"
            : "Authentication required; please log in.",
        started: true,
        timedOut: false,
        cleanupConfirmed: true,
      }),
    })).resolves.toMatchObject({
      available: true,
      installState: "installed",
      authState: "unauthenticated",
      canRun: false,
      statusMessage: "Sign in required",
    });
  });

  it("detects Antigravity from its version and ACP probe without probing sign-in", async () => {
    const executable = join(temporaryRoot(), "agy");
    const probes: string[][] = [];
    await expect(
      detectProvider(
        "antigravity",
        { command: executable },
        {
          executableCandidates: async () => [executable],
          probeProcess: async (_candidate, args) => {
            probes.push([...args]);
            return {
              exitCode: 0,
              output: args[0] === "--version"
                ? "1.5.28"
                : "Start an Agent Client Protocol (ACP) server",
              started: true,
              timedOut: false,
              cleanupConfirmed: true,
            };
          },
        },
      ),
    ).resolves.toMatchObject({
      available: true,
      executable,
      version: "1.5.28",
      installState: "installed",
      authState: "unknown",
      canRun: true,
      cleanupConfirmed: true,
      statusMessage: "Installed; Antigravity checks your sign-in when a turn starts",
    });
    expect(probes).toEqual([["--version"], ["acp", "--help"]]);
    expect(providerAuthStatusArgs("antigravity")).toBeNull();
    expect(providerAuthLoginArgs("antigravity")).toEqual(["acp", "--login"]);
    expect(providerAuthLaunchEnvironment("antigravity", { TERM: "xterm" }))
      .toEqual({ TERM: "xterm", AGY_CLI_DISABLE_AUTO_UPDATE: "true" });
  });

  it("asks for an Antigravity update below the required ACP release floor", async () => {
    const executable = join(temporaryRoot(), "agy");
    await expect(
      detectProvider(
        "antigravity",
        { command: executable },
        {
          executableCandidates: async () => [executable],
          probeProcess: async () => ({
            exitCode: 0,
            output: "1.1.0",
            started: true,
            timedOut: false,
            cleanupConfirmed: true,
          }),
        },
      ),
    ).resolves.toMatchObject({
      available: true,
      executable,
      version: "1.1.0",
      installState: "installed",
      canRun: false,
      statusMessage:
        "Antigravity 1.1.0 is installed, but Inertia needs 1.5.28 or newer. Update Antigravity from Settings → Agents, or run 'agy update', then refresh.",
    });
  });

  it("refuses an Antigravity command that is not the agy executable", async () => {
    const executable = join(temporaryRoot(), "antigravity-helper");
    await expect(
      detectProvider(
        "antigravity",
        { command: executable },
        {
          executableCandidates: async () => [executable],
          probeProcess: async () => ({
            exitCode: 0,
            output: "1.5.28",
            started: true,
            timedOut: false,
            cleanupConfirmed: true,
          }),
        },
      ),
    ).resolves.toMatchObject({ canRun: false });
  });

  it("accepts Cursor only after the executable advertises ACP", async () => {
    const readyRoot = temporaryRoot();
    const wrongRoot = temporaryRoot();
    const ready = portableNodeExecutable(readyRoot, "agent");
    const wrong = portableNodeExecutable(wrongRoot, "agent");
    writeNodeSubcommand(readyRoot, "acp", `console.log("Cursor Agent Client Protocol (ACP)");`);
    writeNodeSubcommand(readyRoot, "status", `console.log("Logged in");`);
    writeNodeSubcommand(wrongRoot, "acp", `console.error("unknown command"); process.exit(2);`);

    await expect(detectProvider("cursor", { command: ready, cwd: readyRoot })).resolves.toMatchObject({
      available: true,
      installState: "installed",
      authState: "authenticated",
      canRun: true,
    });
    const unidentified = await detectProvider("cursor", { command: wrong, cwd: wrongRoot });
    expect(unidentified).toMatchObject({
      available: true,
      installState: "installed",
      authState: "unknown",
      canRun: false,
      statusMessage: "Cursor CLI found, but ACP is unavailable",
    });
    expect(unidentified.executable).toBeUndefined();
  });

  // Excerpts of the real `grok --help` from Grok Build 1.0.110 and 2.0.15.
  const grokHelp = (commands: readonly string[]): string => [
    "Grok Build TUI",
    "",
    "Usage: grok [OPTIONS] [PROMPT]... [COMMAND]",
    "",
    "Options:",
    "      --agent <NAME>",
    "          Agent name or definition file path",
    "  -h, --help",
    "          Print help (see more with 'grok help')",
    "",
    "Commands:",
    ...commands,
    "",
  ].join("\n");
  // Excerpt of the real signed-out `grok agent --help` (exit 0) from both
  // versions; only a bare `grok agent` exits 1 with "Not signed in".
  const grokAgentHelp = [
    "Run Grok without the interactive UI",
    "",
    "Usage: grok agent [OPTIONS] [COMMAND]",
    "",
    "Commands:",
    "  stdio     Run the agent over stdio",
    "  headless  Run the agent headlessly over the Grok WebSocket relay",
    "  serve     Run the agent as a WebSocket server",
    "  leader    Run as the shared leader process for other clients",
    "  help      Print this message or the help of the given subcommand(s)",
    "",
  ].join("\n");
  const grokSignedOut = "Error: Not signed in. To authenticate without a browser, run:\n  grok login --device-code\n";

  it.each([
    ["1.0.110", "grok 1.0.110 (f243aa6ba900)", "  agent        Run Grok without the interactive UI"],
    ["2.0.15", "grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]", "  agent          Run Grok without the interactive UI"],
  ])("finds a signed-out Grok Build %s from its top-level help", async (version, versionOutput, agentCommand) => {
    const executable = join(temporaryRoot(), "grok");
    const probes: string[][] = [];
    const detection = await detectProvider("grok", { command: executable }, {
      executableCandidates: async () => [executable],
      probeProcess: async (_candidate, args) => {
        probes.push([...args]);
        const agentHelp = args[0] === "agent" && args[1] === "--help";
        const bareAgent = args[0] === "agent" && args.length === 1;
        return {
          exitCode: bareAgent ? 1 : 0,
          output: args[0] === "--version"
            ? `${versionOutput}\n`
            : agentHelp ? grokAgentHelp : bareAgent ? grokSignedOut : grokHelp([agentCommand, "  login        Sign in to Grok"]),
          started: true,
          timedOut: false,
          cleanupConfirmed: true,
        };
      },
    });
    expect(detection).toMatchObject({
      available: true,
      executable,
      version,
      installState: "installed",
      canRun: true,
      cleanupConfirmed: true,
    });
    expect(probes).toEqual([["--version"], ["--help"]]);
  });

  it("refuses a non-Grok executable named grok whose help merely mentions grok", async () => {
    const executable = join(temporaryRoot(), "grok");
    // An unrelated pattern tool that answers every invocation with its usage.
    // The old probe accepted any help that named "grok".
    await expect(detectProvider("grok", { command: executable }, {
      executableCandidates: async () => [executable],
      probeProcess: async (_candidate, args) => ({
        exitCode: 0,
        output: args[0] === "--version"
          ? "grok 0.4.2"
          : "grok 0.4.2 - search text with grok patterns\n\nusage: grok [-f FILE] PATTERN [PATH...]\n",
        started: true,
        timedOut: false,
        cleanupConfirmed: true,
      }),
    })).resolves.toMatchObject({
      installState: "installed",
      canRun: false,
      statusMessage: "Grok CLI found, but ACP is unavailable",
    });
  });

  it.each([
    ["cursor", "cursor-agent", "2026.10.01-e373342", "2026.10.01-e373342", "Cursor CLI found, but ACP is unavailable"],
    ["kimi", "kimi", "kimi 0.30.0", "0.30.0", "Kimi Code CLI found, but ACP is unavailable"],
  ] as const)("identifies an outdated %s CLI without ACP so it can be updated", async (providerId, name, versionOutput, version, statusMessage) => {
    const executable = join(temporaryRoot(), name);
    await expect(detectProvider(providerId, { command: executable }, {
      executableCandidates: async () => [executable],
      probeProcess: async (_candidate, args) => ({
        exitCode: args[0] === "--version" ? 0 : 2,
        output: args[0] === "--version" ? versionOutput : "unknown command",
        started: true,
        timedOut: false,
        cleanupConfirmed: true,
      }),
    })).resolves.toMatchObject({
      available: true,
      executable,
      version,
      installState: "installed",
      canRun: false,
      statusMessage,
    });
  });

  it("rejects the retired kimi-cli placeholder and points to Kimi Code", async () => {
    const executable = join(temporaryRoot(), "kimi");
    const retired = "kimi-cli is no longer maintained. Please use the new Kimi Code CLI.";
    await expect(detectProvider("kimi", { command: executable }, {
      executableCandidates: async () => [executable],
      probeProcess: async (_candidate, args) => ({
        exitCode: 0,
        output: args[0] === "--version" ? `kimi, version 1.52.0\n${retired}` : retired,
        started: true,
        timedOut: false,
        cleanupConfirmed: true,
      }),
    })).resolves.toMatchObject({
      installState: "installed",
      canRun: false,
      statusMessage: "The old kimi-cli is no longer maintained; install Kimi Code with 'npm install -g @moonshot-ai/kimi-code'",
    });
  });

  it("prefers the Cursor-specific executable and rejects an unrelated generic ACP agent", async () => {
    const root = temporaryRoot();
    const cursorAgent = join(root, "cursor-agent");
    const genericAgent = join(root, "agent");
    const candidates = new Map([
      ["cursor-agent", [cursorAgent]],
      ["agent", [genericAgent]],
    ]);
    const probeProcess = async (executable: string, args: readonly string[]) => ({
      started: true,
      timedOut: false,
      exitCode: 0,
      output: args[0] === "--version"
        ? executable === genericAgent ? "generic-agent 99.0.0" : "cursor-agent 1.0.0"
        : args[0] === "status"
          ? "Logged in"
          : executable === genericAgent ? "Agent Client Protocol (ACP)" : "Cursor Agent Client Protocol (ACP)",
      cleanupConfirmed: true,
    });

    await expect(detectProvider("cursor", { cwd: root }, {
      executableCandidates: async (command) => candidates.get(command) ?? [],
      probeProcess,
    })).resolves.toMatchObject({
      available: true,
      executable: cursorAgent,
      version: "1.0.0",
      canRun: true,
    });

    await expect(detectProvider("cursor", {
      command: genericAgent,
      cwd: root,
    }, {
      executableCandidates: async () => [genericAgent],
      probeProcess,
    })).resolves.toMatchObject({
      available: true,
      installState: "installed",
      canRun: false,
      statusMessage: "Cursor CLI found, but ACP is unavailable",
    });
  });

  it("refuses Grok Build's unified agent host behind cursor-agent and agent", async () => {
    const root = temporaryRoot();
    const cursorAgent = join(root, "cursor-agent");
    const genericAgent = join(root, "agent");
    const probes: string[][] = [];
    // `--version` from the real unified Grok Build 2.0.15 agent host. The ACP
    // help stands in for a signed-in host, which would otherwise pass as Cursor.
    const detection = await detectProvider("cursor", { cwd: root }, {
      executableCandidates: async (command) => command === "cursor-agent" ? [cursorAgent] : [genericAgent],
      probeProcess: async (_executable, args) => {
        probes.push([...args]);
        return {
          started: true,
          timedOut: false,
          exitCode: 0,
          output: args[0] === "--version"
            ? "grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]\n"
            : args[0] === "status"
              ? "Logged in"
              : "Start the Cursor Agent as an ACP (Agent Client Protocol) server",
          cleanupConfirmed: true,
        };
      },
    });
    expect(detection).toMatchObject({
      available: false,
      installState: "not-installed",
      canRun: false,
      cleanupConfirmed: true,
      statusMessage: expect.stringContaining("use the Grok provider"),
    });
    expect(detection.executable).toBeUndefined();
    expect(probes).toEqual([["--version"], ["--version"]]);
  });

  it("keeps a real Cursor CLI when Grok Build's agent host holds the other name", async () => {
    const root = temporaryRoot();
    const grokHost = join(root, "cursor-agent");
    const cursor = join(root, "agent");
    await expect(detectProvider("cursor", { cwd: root }, {
      executableCandidates: async (command) => command === "cursor-agent" ? [grokHost] : [cursor],
      probeProcess: async (executable, args) => ({
        started: true,
        timedOut: false,
        exitCode: 0,
        output: args[0] === "--version"
          ? executable === grokHost ? "grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]" : "2026.12.10-878bda3"
          : args[0] === "status"
            ? "Logged in"
            : "Start the Cursor Agent as an ACP (Agent Client Protocol) server",
        cleanupConfirmed: true,
      }),
    })).resolves.toMatchObject({
      executable: cursor,
      version: "2026.12.10-878bda3",
      canRun: true,
    });
  });

  it("probes a configured Cursor editor launcher through its agent subcommand", async () => {
    const root = temporaryRoot();
    const editor = join(root, "cursor");
    const probes: string[][] = [];

    await expect(detectProvider("cursor", {
      command: editor,
      cwd: root,
    }, {
      executableCandidates: async () => [editor],
      probeProcess: async (_executable, args) => {
        probes.push([...args]);
        return {
          started: true,
          timedOut: false,
          exitCode: 0,
          output: args[0] === "--version"
            ? "Cursor 2.0.0"
            : args.at(-1) === "status"
              ? "Logged in"
              : "Cursor Agent Client Protocol (ACP)",
          cleanupConfirmed: true,
        };
      },
    })).resolves.toMatchObject({
      available: true,
      executable: editor,
      canRun: true,
    });
    expect(probes).toEqual([
      ["--version"],
      ["agent", "acp", "--help"],
      ["agent", "status"],
    ]);
  });

  it("acknowledges provider start only after async backend resolution reaches the harness", async () => {
    const root = temporaryRoot();
    const { command, program } = nodeProgram(root, "acknowledged-codex-cli", `
console.log(JSON.stringify({ complete: true }));
setInterval(() => {}, 1000);
`);
    let releaseBackend!: (environment: NodeJS.ProcessEnv) => void;
    const backend = new Promise<NodeJS.ProcessEnv>((resolve) => {
      releaseBackend = resolve;
    });
    const manager = ProviderManager.createForTests(
      {
        commands: { codex: command },
        resolveBackendLaunchOptions: async (_input, environment) => ({
          environment: await backend.then(() => environment),
        }),
      },
      new AgentHarnessRegistry([
        createProcessLifecycleHarnessForTests("codex", { prefixArgs: [program] }),
      ]),
    );
    let acknowledgeStart!: () => void;
    const started = new Promise<void>((resolve) => {
      acknowledgeStart = resolve;
    });
    const onStarted = vi.fn(acknowledgeStart);
    try {
      const result = manager.run(nativeProviderRunInput({
        providerId: "codex",
        harnessId: "codex-cli",
        conversationId: "acknowledged-cli",
        cwd: root,
        prompt: "Respond",
        interactionMode: "build",
        access: "full",
      }), { onStarted });
      await Promise.resolve();
      expect(onStarted).not.toHaveBeenCalled();

      releaseBackend({});
      await started;
      expect(onStarted).toHaveBeenCalledTimes(1);
      await expect(result).resolves.toMatchObject({
        status: "completed",
        cleanupConfirmed: true,
      });
      expect(manager.isRunning("acknowledged-cli")).toBe(false);
    } finally {
      await manager.disposeAll();
    }
  });

  it("does not acknowledge an async backend rejection before harness start", async () => {
    const root = temporaryRoot();
    const onStarted = vi.fn();
    const manager = ProviderManager.createForTests(
      {
        commands: { codex: "codex" },
        resolveBackendLaunchOptions: async () => {
          await Promise.resolve();
          throw new Error("credential resolution rejected");
        },
      },
      new AgentHarnessRegistry([createProcessLifecycleHarnessForTests("codex")]),
    );

    await expect(manager.run(nativeProviderRunInput({
      providerId: "codex",
      harnessId: "codex-cli",
      conversationId: "rejected-before-start",
      cwd: root,
      prompt: "Respond",
      interactionMode: "build",
      access: "full",
    }), { onStarted })).rejects.toThrow(/credential resolution rejected/u);
    expect(onStarted).not.toHaveBeenCalled();
    expect(manager.isRunning("rejected-before-start")).toBe(false);
    await manager.disposeAll();
  });

  it("classifies authentication failures from provider stderr", async () => {
    const root = temporaryRoot();
    const { command, program } = nodeProgram(root, "failing-codex", `
process.stderr.write("Authentication required. Please log in.\\n");
process.exit(1);
`);
    const manager = ProviderManager.createForTests(
      { commands: { codex: command } },
      new AgentHarnessRegistry([createProcessLifecycleHarnessForTests("codex", { prefixArgs: [program] })]),
    );

    const result = await manager.run(nativeProviderRunInput({ providerId: "codex", harnessId: "codex-cli", conversationId: "failed-conversation", cwd: root, prompt: "Respond", interactionMode: "build", access: "full" }));

    expect(result).toMatchObject({ status: "failed", exitCode: 1, error: "Codex is not authenticated. Sign in with its CLI and try again." });
    expect(result.cleanupConfirmed).toBe(true);
    expect(manager.isRunning("failed-conversation")).toBe(false);
    await expect(manager.disposeAll()).resolves.toBeUndefined();
  });

  it("attributes custom backend failures without echoing raw provider diagnostics", () => {
    const error = providerFailureMessage(
      "codex",
      undefined,
      "HTTP 401 from https://gateway.example.test/v1 Authorization: Bearer raw-secret",
      "",
      {
        id: "custom:team-responses",
        displayName: "Team Responses\nGateway",
        authenticationMode: "bearer-token",
      },
    );

    expect(error).toBe(
      "Authentication failed for Team Responses Gateway. Check this model backend's credential and try again.",
    );
    expect(error).not.toMatch(/gateway\.example|authorization|raw-secret/iu);
  });

  it("cancels a running provider and settles its run exactly once", async () => {
    const root = temporaryRoot();
    const command = codexExecutable(root, "waiting-codex", { stayAlive: true });
    const manager = ProviderManager.createForTests({ commands: { codex: command }, cancelGraceMs: 100 });
    let markRunning!: () => void;
    const running = new Promise<void>((resolve) => { markRunning = resolve; });
    const statuses: string[] = [];
    const run = manager.run(
      nativeProviderRunInput({ providerId: "codex", conversationId: "cancel-conversation", cwd: root, prompt: "Wait", interactionMode: "build", access: "full" }),
      { onStatus: ({ status }) => { statuses.push(status); if (status === "running") markRunning(); } },
    );
    await running;

    expect(manager.cancel("cancel-conversation")).toBe(true);
    expect(manager.cancel("cancel-conversation")).toBe(false);
    await expect(run).resolves.toMatchObject({ status: "cancelled" });
    expect(statuses).toEqual(["starting", "running", "cancelling", "cancelled"]);
    expect(manager.activeConversationIds()).toEqual([]);
    await manager.disposeAll();
  });
});
