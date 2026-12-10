import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { basename } from "node:path";
import {
  awaitRuntimeOwnedProcessStopped,
  runtimeOwnedProcessInvocation,
  spawnRuntimeOwnedProcess,
} from "../../node/runtime-owned-processes";

import {
  credentialFreeProviderEnvironment,
  environmentValue,
  executableCandidates,
  providerChildEnvironment,
  providerEnvironment,
  testProviderBinDirectory,
  type ProviderEnvironment,
} from "../environment";
import {
  isProcessTreeTerminationUnconfirmed,
  ProcessTreeTerminationError,
  recordingProcessTreeTermination,
  requireProcessTreeTermination,
  terminateProcessTreeAndWait,
  type ProcessTreeTerminator,
} from "../process-lifecycle";
import type { PosixCleanupDiagnostic } from "../posix-cleanup-diagnostics";
import type { ProviderAccountKind } from "../../shared/provider";
import { providerAuthStatusArgs } from "./auth";
import { probePiProtocol, type PiProtocolProbe } from "./pi-discovery";
import { resolveManagedAntigravityExecutable } from "./antigravity-managed-install";
import { grokCredentialPresence } from "./grok-acp-auth";
import { PROVIDER_INFO } from "./catalog";
import {
  type ProviderAuthState,
  type ProviderDetection,
  type ProviderDetectionOptions,
  type ProviderId,
  type ProviderInstallState,
} from "./contracts";
import { CappedProviderBuffer } from "./io";
import { providerProcessInvocation } from "./process";
import {
  resolveClaudeLaunchTarget,
  type ClaudeLaunchTargetOptions,
} from "./claude-launch-target";
import { windowsCodexExecutableCandidates } from "./windows-codex";
import { MAX_PROBE_DEADLINE_MS, slowMachineProbeDeadline } from "./probe-deadline";
import {
  CURSOR_GROK_AGENT_HOST_MESSAGE,
  cursorAgentCommandArgs,
  cursorVersionIsGrokAgentHost,
} from "./cursor-command";
import {
  probeOpenCodePureIsolation,
  type OpenCodePureIsolationProbe,
} from "./opencode-pure-isolation";
import {
  OPENCODE_VERSION_CEILING,
  PROVIDER_VERSION_FLOORS,
  providerVersionBelowFloor,
  providerVersionFloorMessage,
  type ProviderVersionFloor,
} from "./provider-version-floors";

const DEFAULT_DETECTION_TIMEOUT_MS = 2_500;
const CANCELLED_PROBE_COMPLETION_DRAIN_MS = 250;
const CODEX_PATH_RESOLUTION_ENVIRONMENT_KEYS = new Set([
  "CODEX_HOME",
  "CODEX_INSTALL_DIR",
]);

function cursorExecutablePreference(executable: string): number {
  const name = basename(executable).toLowerCase().replace(/\.(?:bat|cmd|exe)$/u, "");
  return name === "cursor-agent" ? 1 : 0;
}

function cursorCandidateIsIdentified(
  executable: string,
  versionOutput: string,
  acpOutput: string,
): boolean {
  return cursorExecutablePreference(executable) > 0
    || /\bcursor(?:[ -]agent)?\b/iu.test(`${versionOutput}\n${acpOutput}`);
}

const KIMI_LEGACY_CLI = /kimi-cli is no longer maintained/iu;
const KIMI_CODE_INSTALL_COMMAND = "npm install -g @moonshot-ai/kimi-code";

function kimiCandidateIsIdentified(
  executable: string,
  versionOutput: string,
  acpOutput: string,
): boolean {
  const name = basename(executable).toLowerCase().replace(/\.(?:bat|cmd|exe)$/u, "");
  return name === "kimi" || /\bkimi(?:[ -]code)?\b/iu.test(`${versionOutput}\n${acpOutput}`);
}

function grokCandidateIsIdentified(
  executable: string,
  versionOutput: string,
  acpOutput: string,
): boolean {
  const name = basename(executable).toLowerCase().replace(/\.(?:bat|cmd|exe)$/u, "");
  return name === "grok" || /\bgrok\b/iu.test(`${versionOutput}\n${acpOutput}`);
}

/**
 * Grok's own help lists the `agent` command that serves ACP (`agent stdio`).
 * Requiring Grok's usage line and that command line is stricter than the
 * earlier check, which accepted any help that merely mentioned "grok". Both
 * `grok --help` and `grok agent --help` work signed out (exit 0); only a bare
 * `grok agent` exits 1 with "Not signed in".
 */
function grokAgentModeReady(output: string): boolean {
  return /^Usage:\s+grok\b/imu.test(output) && /^[ \t]+agent[ \t]{2,}\S/mu.test(output);
}

function providerShortName(name: string): string {
  return name.replace(/ CLI$/u, "");
}

function antigravityCandidateIsIdentified(executable: string): boolean {
  const name = basename(executable).toLowerCase().replace(/\.(?:bat|cmd|exe)$/u, "");
  return name === "agy" || name === "antigravity";
}

const ANCHORED_VERSION_LINES: Partial<Record<ProviderId, RegExp>> = {
  claude: /^(v?\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?) \(Claude Code\)$/mu,
  // OpenCode 2.x prints `opencode v2.5.1`; every 1.x/2.x branch compares the
  // bare version, and the OpenCode 2 server reports `/api/info` without a v.
  opencode: /^(?:opencode\s+)?v?(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)(?:\s.*)?$/mu,
  antigravity: /^(?:(?:agy|antigravity)\s+)?(v?\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)(?:\s.*)?$/mu,
};

function versionFromOutput(providerId: ProviderId, probe: Pick<ProbeResult, "output" | "stdout">): string | undefined {
  const anchored = ANCHORED_VERSION_LINES[providerId]?.exec((probe.stdout ?? probe.output).replace(/\r/gu, ""))?.[1];
  return anchored ?? probe.output.match(/\bv?\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?\b/u)?.[0];
}

interface ProbeResult {
  exitCode: number | null;
  output: string;
  stdout?: string;
  started: boolean;
  timedOut: boolean;
  cleanupConfirmed?: boolean;
  aborted?: boolean;
}

type ProviderProbeProcess = (
  executable: string,
  args: readonly string[],
  environment: ProviderEnvironment,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<ProbeResult>;

interface ProviderProbeDeadline {
  cancel(): void;
}

type ProviderProbeDeadlineScheduler = (
  onDeadline: () => void,
  timeoutMs: number,
) => ProviderProbeDeadline;

function scheduleProviderProbeDeadline(
  onDeadline: () => void,
  timeoutMs: number,
): ProviderProbeDeadline {
  const timer = setTimeout(onDeadline, timeoutMs);
  timer.unref();
  return { cancel: () => clearTimeout(timer) };
}

interface ProviderDiscoveryDependencies {
  probePiProtocol?: PiProtocolProbe;
  executableCandidates?: typeof executableCandidates;
  probeOpenCodePureIsolation?: OpenCodePureIsolationProbe;
  probeProcess?: ProviderProbeProcess;
  terminateProcessTree?: ProcessTreeTerminator;
  scheduleProbeDeadline?: ProviderProbeDeadlineScheduler;
  claudeLaunchTarget?: ClaudeLaunchTargetOptions;
  now?: () => number;
}

async function probeProcess(
  executable: string,
  args: readonly string[],
  environment: ProviderEnvironment,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
  terminateProcessTree: ProcessTreeTerminator = terminateProcessTreeAndWait,
  scheduleDeadline: ProviderProbeDeadlineScheduler = scheduleProviderProbeDeadline,
): Promise<ProbeResult> {
  if (signal?.aborted) {
    return {
      exitCode: null,
      output: "",
      stdout: "",
      started: false,
      timedOut: false,
      cleanupConfirmed: true,
      aborted: true,
    };
  }
  return await new Promise<ProbeResult>((resolveProbe) => {
    const output = new CappedProviderBuffer(16 * 1024);
    const stdout = new CappedProviderBuffer(16 * 1024);
    let settled = false;
    let started = false;
    let timedOut = false;
    let deadline: ProviderProbeDeadline | undefined;
    let cancellation: { aborted: boolean } | undefined;
    let completionDrainTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (
      exitCode: number | null,
      cleanupConfirmed = true,
    ): void => {
      if (settled) return;
      settled = true;
      deadline?.cancel();
      if (completionDrainTimer) clearTimeout(completionDrainTimer);
      signal?.removeEventListener("abort", abortProbe);
      resolveProbe({
        exitCode: cancellation ? null : exitCode,
        output: output.toString(),
        stdout: stdout.toString(),
        started,
        timedOut,
        cleanupConfirmed,
        ...(cancellation ? { aborted: cancellation.aborted } : {}),
      });
    };
    const drainBeforeTermination = (aborted: boolean): void => {
      if (settled || cancellation) return;
      cancellation = { aborted };
      deadline?.cancel();
      signal?.removeEventListener("abort", abortProbe);
      // Cancellation stays final. A completed payload may still be draining
      // inside its guardian; let that close prove cleanup before signalling
      // and revoking its normal-completion authority. A nonclosing process
      // still receives the existing exact tree termination and proof checks.
      completionDrainTimer = setTimeout(
        () => terminateAndFinish(aborted), CANCELLED_PROBE_COMPLETION_DRAIN_MS,
      );
      completionDrainTimer.unref();
    };
    const abortProbe = (): void => drainBeforeTermination(true);

    let child: ChildProcessWithoutNullStreams;
    try {
      const invocation = providerProcessInvocation(executable, args, environment.env);
      const ownedInvocation = runtimeOwnedProcessInvocation(
        invocation.command,
        invocation.args,
      );
      child = spawnRuntimeOwnedProcess(() => spawn(ownedInvocation.command, ownedInvocation.args, {
        cwd,
        env: environment.env,
        detached: process.platform !== "win32",
        shell: false,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      }), args[0] === "--version" ? "provider-version"
        : args.includes("--help") ? "provider-capability" : "provider-auth");
    } catch {
      finish(null);
      return;
    }

    child.once("spawn", () => { started = true; });
    child.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      output.append(text);
      stdout.append(text);
    });
    child.stderr.on("data", (chunk: Buffer) => output.append(chunk.toString("utf8")));
    const terminateAndFinish = (aborted = false): void => {
      if (settled) return;
      settled = true;
      deadline?.cancel();
      if (completionDrainTimer) clearTimeout(completionDrainTimer);
      signal?.removeEventListener("abort", abortProbe);
      void requireProcessTreeTermination(
        terminateProcessTree,
        child,
        true,
        "Provider discovery process tree",
      ).then(
        () => resolveProbe({
          exitCode: null,
          output: output.toString(),
          stdout: stdout.toString(),
          started,
          timedOut,
          cleanupConfirmed: true,
          aborted,
        }),
        () => resolveProbe({
          exitCode: null,
          output: output.toString(),
          stdout: stdout.toString(),
          started,
          timedOut,
          cleanupConfirmed: false,
          aborted,
        }),
      );
    };
    child.once("error", () => {
      if (started) terminateAndFinish(cancellation?.aborted ?? false);
      else finish(null);
    });
    child.once("close", (code) => {
      // Execution has completed; join the claim's bounded retirement without
      // timing out or signalling the closed child. Discovery checks caller
      // cancellation again before accepting the confirmed result.
      deadline?.cancel();
      signal?.removeEventListener("abort", abortProbe);
      if (completionDrainTimer) clearTimeout(completionDrainTimer);
      void awaitRuntimeOwnedProcessStopped(child).then(
        (confirmed) => finish(code, confirmed),
        () => finish(code, false),
      );
    });
    child.stdin.end();

    signal?.addEventListener("abort", abortProbe, { once: true });
    if (signal?.aborted) {
      abortProbe();
      return;
    }

    deadline = scheduleDeadline(() => {
      if (settled) return;
      timedOut = true;
      drainBeforeTermination(false);
    }, timeoutMs);
  });
}

function versionParts(version: string | undefined): number[] {
  return (version?.match(/\d+(?:\.\d+){1,2}/u)?.[0] ?? "0.0.0").split(".").map((part) => Number(part));
}

function compareVersions(left: string | undefined, right: string | undefined): number {
  const leftParts = versionParts(left);
  const rightParts = versionParts(right);
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function antigravityVersionSupported(version: string | undefined): boolean {
  return Boolean(version)
    && !/^v?0\.0\.0(?:[-+].*)?$/u.test(version!.trim())
    && !providerVersionBelowFloor(version, PROVIDER_VERSION_FLOORS.antigravity.minimumVersion);
}

function openCodeVersionIsSupported(version: string | undefined): boolean {
  return versionParts(version)[0]! < OPENCODE_VERSION_CEILING.firstUnsupportedMajor;
}

function securityVersionFloor(providerId: ProviderId): ProviderVersionFloor | null {
  return providerId === "claude" || providerId === "opencode"
    ? PROVIDER_VERSION_FLOORS[providerId]
    : null;
}

function nativeExecutablePreference(executable: string): number {
  return /\.exe$/iu.test(executable) ? 1 : 0;
}

async function settleAllOrThrow<T>(operations: readonly Promise<T>[]): Promise<T[]> {
  const settled = await Promise.allSettled(operations);
  const cleanupFailure = settled.find(
    (result): result is PromiseRejectedResult =>
      result.status === "rejected"
      && isProcessTreeTerminationUnconfirmed(result.reason),
  );
  if (cleanupFailure) throw cleanupFailure.reason;
  const failed = settled.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failed) throw failed.reason;
  return settled.map((result) => (result as PromiseFulfilledResult<T>).value);
}

function authStateFromProbe(providerId: ProviderId, probe: ProbeResult): ProviderAuthState {
  if (!probe.started || probe.timedOut) return "unknown";
  const normalized = probe.output.replace(/\u001b\[[0-9;]*m/gu, "").trim();
  const lower = normalized.toLowerCase();

  if (providerId === "claude") {
    try {
      const status = JSON.parse(normalized) as { loggedIn?: unknown };
      if (status.loggedIn === true) return probe.exitCode === 0 ? "authenticated" : "unknown";
      if (status.loggedIn === false) return "unauthenticated";
    } catch { /* Older Claude releases may return text. */ }
  }

  if (providerId === "kimi") {
    if (/not (?:logged|signed) in|authentication required|please (?:log|sign) in/iu.test(lower)) {
      return "unauthenticated";
    }
    try {
      const status = JSON.parse(normalized) as { providers?: unknown };
      if (
        status.providers
        && typeof status.providers === "object"
        && !Array.isArray(status.providers)
        && Object.keys(status.providers).length > 0
      ) return "configured";
    } catch { /* Older Kimi Code releases may return a text table. */ }
    if (probe.exitCode === 0 && /\b(?:kimi|anthropic|openai)\b/iu.test(lower)) {
      return "configured";
    }
    return "unknown";
  }

  if (providerId === "opencode") {
    if (probe.exitCode !== 0) return "unknown";
    const configurationCounts = [...lower.matchAll(/\b(\d+)\s+(?:credentials?|environment variables?)\b/gu)]
      .map((match) => Number(match[1]));
    if (configurationCounts.some((count) => count > 0)) return "configured";
    // Current OpenCode exits successfully even when `auth list` reports zero
    // usable credentials. Unknown output must not be promoted to runnable.
    return "unknown";
  }

  if (/not (?:logged|signed) in|not authenticated|\bunauthenticated\b|(?:logged|signed) out|loggedin["']?\s*:\s*false|authentication required|no credentials|please (?:log|sign) in/iu.test(lower)) {
    return "unauthenticated";
  }
  // Error output can mention a prior authenticated state. Only a completed,
  // successful status probe can establish positive authentication evidence.
  if (probe.exitCode && probe.exitCode !== 0) return "unauthenticated";
  if (probe.exitCode === 0 && /logged in|signed in|\bauthenticated\b|loggedin["']?\s*:\s*true/iu.test(lower)) return "authenticated";
  return "unknown";
}

function accountKindFromProbe(
  providerId: ProviderId,
  probe: ProbeResult,
  authState: ProviderAuthState,
): ProviderAccountKind | null {
  if (authState !== "authenticated") return null;
  const normalized = probe.output.replace(/\u001b\[[0-9;]*m/gu, "").trim();
  if (providerId === "claude") {
    try {
      const status = JSON.parse(normalized) as { authMethod?: unknown };
      if (status.authMethod === "claude.ai") return "Claude account";
      if (status.authMethod === "console" || status.authMethod === "api_key") return "Console API key";
    } catch {
      return null;
    }
    return null;
  }
  if (providerId === "codex") {
    if (/\blogged in using chatgpt\b/iu.test(normalized)) return "ChatGPT account";
    if (/\blogged in using an api key\b/iu.test(normalized)) return "OpenAI API key";
  }
  return null;
}

function statusMessage(installState: ProviderInstallState, authState: ProviderAuthState): string {
  if (installState === "not-installed") return "CLI not found";
  if (installState === "error") return "CLI did not respond";
  if (authState === "authenticated") return "Connected";
  if (authState === "configured") return "Configured";
  if (authState === "unauthenticated") return "Sign in required";
  if (authState === "error") return "Connection check failed";
  return "Installed; connection not confirmed";
}

export async function detectProvider(
  providerId: ProviderId,
  options: ProviderDetectionOptions = {},
  dependencies: ProviderDiscoveryDependencies = {},
): Promise<ProviderDetection> {
  const cleanupDiagnostics: PosixCleanupDiagnostic[] = [];
  const detection = await detectProviderRecordingCleanup(providerId, options, {
    ...dependencies,
    terminateProcessTree: recordingProcessTreeTermination(
      dependencies.terminateProcessTree ?? terminateProcessTreeAndWait,
      cleanupDiagnostics,
    ),
  }, cleanupDiagnostics);
  const cleanupDiagnostic = cleanupDiagnostics[0];
  return detection.cleanupConfirmed || !cleanupDiagnostic
    ? detection
    : { ...detection, cleanupDiagnostic };
}

async function detectProviderRecordingCleanup(
  providerId: ProviderId,
  options: ProviderDetectionOptions,
  dependencies: ProviderDiscoveryDependencies,
  cleanupDiagnostics: readonly PosixCleanupDiagnostic[],
): Promise<ProviderDetection> {
  const cleanupUnconfirmed = (subject: string): ProcessTreeTerminationError =>
    new ProcessTreeTerminationError(subject, {
      posixCleanupDiagnostic: cleanupDiagnostics[0] ?? null,
    });
  const requireActive = (cleanupConfirmed = true): void => {
    if (options.signal?.aborted) {
      if (!cleanupConfirmed) {
        throw cleanupUnconfirmed("Provider discovery process tree");
      }
      throw new Error("Provider discovery was cancelled.");
    }
  };
  requireActive();
  const resolveCandidates = dependencies.executableCandidates ?? executableCandidates;
  const now = dependencies.now ?? (() => performance.now());
  const terminateProcessTree = dependencies.terminateProcessTree
    ?? terminateProcessTreeAndWait;
  const scheduleProbeDeadline = dependencies.scheduleProbeDeadline
    ?? scheduleProviderProbeDeadline;
  const processProbe = dependencies.probeProcess
    ?? (async (
      executable: string,
      args: readonly string[],
      environment: ProviderEnvironment,
      cwd: string,
      probeTimeoutMs: number,
      signal?: AbortSignal,
    ) => await probeProcess(
      executable,
      args,
      environment,
      cwd,
      probeTimeoutMs,
      signal,
      terminateProcessTree,
      scheduleProbeDeadline,
    ));
  const runProbe = async (
    executable: string,
    args: readonly string[],
    environment: ProviderEnvironment,
    cwd: string,
    probeTimeoutMs: number,
  ): Promise<ProbeResult> => {
    const result = await processProbe(
      executable,
      args,
      environment,
      cwd,
      probeTimeoutMs,
      options.signal,
    );
    if (!result.aborted) return result;
    if (result.cleanupConfirmed !== true) {
      throw cleanupUnconfirmed("Provider discovery process tree");
    }
    throw new Error("Provider discovery was cancelled.");
  };
  const runOpenCodeIsolationProbe = dependencies.probeOpenCodePureIsolation
    ?? probeOpenCodePureIsolation;
  const provider = PROVIDER_INFO[providerId];
  const versionFloor = securityVersionFloor(providerId);
  const command = options.command?.trim() || provider.command;
  const timeoutMs = Math.max(250, Math.min(options.timeoutMs ?? DEFAULT_DETECTION_TIMEOUT_MS, MAX_PROBE_DEADLINE_MS));
  const cwd = options.cwd ?? process.cwd();
  const discoveredEnvironment = await providerEnvironment(
    options.refreshEnvironment === true,
  );
  const selectedCommand = providerId === "pi" && !options.command?.trim()
    ? environmentValue(discoveredEnvironment.env, "INERTIA_PI_EXECUTABLE", process.platform)?.trim() || command
    : command;
  requireActive();
  const probeAuthentication = options.probeAuthentication !== false;
  const probeEnvironment: ProviderEnvironment = {
    env: {
      ...credentialFreeProviderEnvironment(discoveredEnvironment.env),
      ...(providerId === "grok" ? { GROK_DISABLE_AUTOUPDATER: "1" } : {}),
      ...(providerId === "antigravity" ? { AGY_CLI_DISABLE_AUTO_UPDATE: "true" } : {}),
    },
    pathEntries: discoveredEnvironment.pathEntries,
  };
  const candidateEnvironment: ProviderEnvironment = providerId === "codex"
    ? {
        env: {
          ...probeEnvironment.env,
          ...Object.fromEntries(
            [...CODEX_PATH_RESOLUTION_ENVIRONMENT_KEYS].flatMap((name) => {
              const value = environmentValue(
                discoveredEnvironment.env,
                name,
                process.platform,
              );
              return value ? [[name, value]] : [];
            }),
          ),
        },
        pathEntries: probeEnvironment.pathEntries,
      }
    : probeEnvironment;
  const managedAntigravity = providerId === "antigravity"
    && options.dataDirectory
    && command === PROVIDER_INFO.antigravity.command
    && dependencies.executableCandidates === undefined
    && testProviderBinDirectory() === null
    ? await resolveManagedAntigravityExecutable(options.dataDirectory)
    : null;
  const candidateCommands = providerId === "cursor" && command === PROVIDER_INFO.cursor.command
    ? [command, "agent"]
    : [selectedCommand];
  const candidates = providerId === "codex"
    && process.platform === "win32"
    && command.toLocaleLowerCase("en-US") === PROVIDER_INFO.codex.command
    && dependencies.executableCandidates === undefined
    && testProviderBinDirectory() === null
    ? await windowsCodexExecutableCandidates(candidateEnvironment, cwd)
    : [...new Set([
        ...(await Promise.all(candidateCommands.map(
          async (candidate) => await resolveCandidates(
            candidate,
            candidateEnvironment,
            cwd,
          ),
        ))).flat(),
        ...(managedAntigravity ? [managedAntigravity.executablePath] : []),
      ])];
  requireActive();
  if (candidates.length === 0) {
    return {
      provider,
      available: false,
      installState: "not-installed",
      authState: "unknown",
      canRun: false,
      cleanupConfirmed: true,
      statusMessage: providerId === "codex" ? "Codex CLI not found" : statusMessage("not-installed", "unknown"),
    };
  }

  const versionProbes = await settleAllOrThrow(candidates.map(async (executable) => {
    const versionStartedAt = now();
    const probe = await runProbe(executable, ["--version"], probeEnvironment, cwd, timeoutMs);
    const latencyMs = Math.round(now() - versionStartedAt);
    const followUpTimeoutMs = slowMachineProbeDeadline(timeoutMs, latencyMs);
    const version = versionFromOutput(providerId, probe);
    const versionResponded = probe.started && !probe.timedOut && probe.exitCode === 0;
    const grokAgentHost = providerId === "cursor"
      && versionResponded
      && cursorVersionIsGrokAgentHost(probe.output);
    const belowFloor = versionFloor !== null
      && providerVersionBelowFloor(version, versionFloor.minimumVersion);
    const antigravityVersionReady = providerId !== "antigravity"
      || (antigravityCandidateIsIdentified(executable) && antigravityVersionSupported(version));
    const acpProbe = !grokAgentHost && (
      providerId === "cursor"
      || providerId === "kimi"
      || providerId === "grok"
      || (providerId === "antigravity" && antigravityVersionReady)
    )
      && probe.started && !probe.timedOut && probe.exitCode === 0
      ? await runProbe(
          executable,
          providerId === "cursor"
            ? cursorAgentCommandArgs(executable, ["acp", "--help"])
            : providerId === "grok"
              ? ["--help"]
              : ["acp", "--help"],
          probeEnvironment,
          cwd,
          followUpTimeoutMs,
        )
      : undefined;
    const acpReady = !grokAgentHost && (!acpProbe || (
      acpProbe.started
      && !acpProbe.timedOut
      && acpProbe.exitCode === 0
      && (providerId === "grok"
        ? grokAgentModeReady(acpProbe.output)
          && grokCandidateIsIdentified(executable, probe.output, acpProbe.output)
        : providerId === "antigravity"
          ? /(?:agent client protocol|\bacp\b)/iu.test(acpProbe.output)
            && antigravityCandidateIsIdentified(executable)
          : /(?:agent client protocol|\bacp\b|cursor|kimi)/iu.test(acpProbe.output)
            && (providerId === "cursor"
              ? cursorCandidateIsIdentified(executable, probe.output, acpProbe.output)
              : kimiCandidateIsIdentified(executable, probe.output, acpProbe.output)
                && !KIMI_LEGACY_CLI.test(`${probe.output}\n${acpProbe.output}`)))
    ));
    const appServerProbe = providerId === "codex" && probe.started && !probe.timedOut && probe.exitCode === 0
      ? await runProbe(executable, ["app-server", "--help"], probeEnvironment, cwd, followUpTimeoutMs)
      : undefined;
    const appServerReady = !appServerProbe || (
      appServerProbe.started
      && !appServerProbe.timedOut
      && appServerProbe.exitCode === 0
      && /(?:codex\s+app-server|run the app server|\bapp-server\b)/iu.test(appServerProbe.output)
    );
    const serveProbe = providerId === "opencode" && !belowFloor && probe.started && !probe.timedOut && probe.exitCode === 0
      ? await runProbe(executable, ["serve", "--help"], probeEnvironment, cwd, followUpTimeoutMs)
      : undefined;
    const serveReady = !serveProbe || (
      serveProbe.started
      && !serveProbe.timedOut
      && serveProbe.exitCode === 0
      && ((version ?? "").startsWith("2.")
        ? /--hostname\b/u.test(serveProbe.output) && /--port\b/u.test(serveProbe.output)
        : /(?:^|\s)--pure(?:\s|,|$)/mu.test(serveProbe.output))
    );
    return {
      executable,
      probe,
      version,
      latencyMs,
      grokAgentHost,
      identified: versionResponded && Boolean(version) && !grokAgentHost && (
        providerId === "cursor"
          ? cursorCandidateIsIdentified(executable, probe.output, acpProbe?.output ?? "")
          : providerId === "kimi"
            ? kimiCandidateIsIdentified(executable, probe.output, acpProbe?.output ?? "")
            : providerId === "grok"
              ? grokCandidateIsIdentified(executable, probe.output, acpProbe?.output ?? "")
            : providerId === "antigravity"
              ? antigravityCandidateIsIdentified(executable)
              : providerId === "opencode"
                ? openCodeVersionIsSupported(version)
                : true
      ),
      versionReady: !grokAgentHost && (providerId === "antigravity"
        ? antigravityVersionReady
        : providerId === "pi"
          ? (version ?? "").startsWith("1.")
        : providerId === "opencode"
          ? openCodeVersionIsSupported(version)
          : true)
        && !belowFloor,
      acpReady,
      appServerReady,
      serveReady,
      timedOut: probe.timedOut
        || acpProbe?.timedOut === true
        || serveProbe?.timedOut === true,
      appServerTimedOut: appServerProbe?.timedOut === true,
      cleanupConfirmed: probe.cleanupConfirmed === true
        && (acpProbe === undefined || acpProbe.cleanupConfirmed === true)
        && (appServerProbe === undefined || appServerProbe.cleanupConfirmed === true)
        && (serveProbe === undefined || serveProbe.cleanupConfirmed === true),
    };
  }));
  requireActive(versionProbes.every(({ cleanupConfirmed }) => cleanupConfirmed));
  const working = versionProbes
    .filter(({ probe, acpReady, serveReady, versionReady }) => (
      probe.started
      && !probe.timedOut
      && probe.exitCode === 0
      && acpReady
      && serveReady
      && versionReady
    ))
    .sort((left, right) =>
      (providerId === "cursor"
        ? cursorExecutablePreference(right.executable)
          - cursorExecutablePreference(left.executable)
        : 0)
      || compareVersions(right.version, left.version)
      || nativeExecutablePreference(right.executable) - nativeExecutablePreference(left.executable));
  const selected = providerId === "codex"
    ? working.find(({ appServerReady }) => appServerReady) ?? working[0]
    : working[0];
  const unresponsive = (
    responded?: { executable: string; version?: string | undefined },
  ): ProviderDetection => ({
    provider,
    available: responded !== undefined,
    ...(responded ? { executable: responded.executable } : {}),
    ...(responded?.version ? { version: responded.version } : {}),
    installState: "unresponsive",
    authState: "unknown",
    canRun: false,
    cleanupConfirmed: true,
    probeTimedOut: true,
    statusMessage: `${provider.name} did not respond in time; refresh to try again`,
  });
  if (!selected) {
    const cleanupUnconfirmed = versionProbes.some(
      ({ cleanupConfirmed }) => !cleanupConfirmed,
    );
    if (!cleanupUnconfirmed && versionProbes.some(({ timedOut }) => timedOut)) {
      return unresponsive();
    }
    const providerWithoutAcp =
      (providerId === "cursor" || providerId === "kimi" || providerId === "grok" || providerId === "antigravity") &&
      versionProbes.some(
        ({ probe, versionReady }) => probe.started && !probe.timedOut && probe.exitCode === 0 && versionReady,
      );
    const openCodeInstalls = providerId === "opencode"
      ? versionProbes.filter(
          ({ probe }) => probe.started && !probe.timedOut && probe.exitCode === 0,
        )
      : [];
    const providerWithoutPureServe = openCodeInstalls.length > 0;
    const kimiLegacyCli = providerId === "kimi"
      && versionProbes.some(({ probe }) => KIMI_LEGACY_CLI.test(probe.output));
    const identifiedInstall = cleanupUnconfirmed
      ? undefined
      : versionProbes
        .filter(({ identified }) => identified)
        .sort((left, right) =>
          (providerId === "cursor"
            ? cursorExecutablePreference(right.executable)
              - cursorExecutablePreference(left.executable)
            : 0)
          || compareVersions(right.version, left.version))[0];
    // Only Grok Build's agent host answered to Cursor's names: no Cursor CLI
    // is installed, and the user most likely wants the Grok provider.
    if (
      providerId === "cursor"
      && !cleanupUnconfirmed
      && !identifiedInstall
      && versionProbes.some(({ grokAgentHost }) => grokAgentHost)
    ) {
      return {
        provider,
        available: false,
        installState: "not-installed",
        authState: "unknown",
        canRun: false,
        cleanupConfirmed: true,
        statusMessage: CURSOR_GROK_AGENT_HOST_MESSAGE,
      };
    }
    const antigravityInstall = providerId === "antigravity"
      ? identifiedInstall ?? versionProbes.find(({ executable, probe }) =>
          antigravityCandidateIsIdentified(executable)
          && probe.started && !probe.timedOut && probe.exitCode === 0)
      : undefined;
    const antigravityBelowFloor = antigravityInstall && !antigravityInstall.versionReady
      ? antigravityInstall
      : undefined;
    const openCodeTwoOnly = providerWithoutPureServe
      && openCodeInstalls.every(({ version }) => !openCodeVersionIsSupported(version));
    const belowFloorVersion = versionFloor
      && identifiedInstall?.version
      && providerVersionBelowFloor(identifiedInstall.version, versionFloor.minimumVersion)
      ? identifiedInstall.version
      : undefined;
    const updateRequired = antigravityBelowFloor?.version
      ? {
          installedVersion: antigravityBelowFloor.version,
          minimumVersion: PROVIDER_VERSION_FLOORS.antigravity.minimumVersion,
        }
      : versionFloor && belowFloorVersion
        ? { installedVersion: belowFloorVersion, minimumVersion: versionFloor.minimumVersion }
        : undefined;
    return {
      provider,
      available: providerWithoutAcp
        || providerWithoutPureServe
        || Boolean(antigravityBelowFloor)
        || Boolean(belowFloorVersion),
      ...(identifiedInstall?.version
        ? { executable: identifiedInstall.executable, version: identifiedInstall.version }
        : {}),
      installState:
        providerWithoutAcp || providerWithoutPureServe || antigravityBelowFloor || belowFloorVersion
          ? "installed"
          : "error",
      authState: "unknown",
      canRun: false,
      ...(updateRequired ? { updateRequired } : {}),
      cleanupConfirmed: !cleanupUnconfirmed,
      statusMessage: cleanupUnconfirmed
        ? `${provider.name} probe timed out, and its process tree could not be confirmed stopped`
        : antigravityBelowFloor
          ? `Antigravity ${antigravityBelowFloor.version ?? "with an unknown version"} is installed, but Inertia needs ${PROVIDER_VERSION_FLOORS.antigravity.minimumVersion} or newer. ${PROVIDER_VERSION_FLOORS.antigravity.remedy}`
        : versionFloor && belowFloorVersion
          ? providerVersionFloorMessage(versionFloor, belowFloorVersion)
        : kimiLegacyCli
          ? `The old kimi-cli is no longer maintained; install Kimi Code with '${KIMI_CODE_INSTALL_COMMAND}'`
        : providerWithoutAcp
          ? `${providerShortName(provider.name)} CLI found, but ACP is unavailable`
          : openCodeTwoOnly
            ? OPENCODE_VERSION_CEILING.message
          : providerWithoutPureServe
            ? "OpenCode CLI found, but secure plugin-free serve mode is unavailable; update the selected CLI"
            : providerId === "codex"
              ? "Codex CLI was found but failed to start"
              : statusMessage("error", "unknown"),
    };
  }

  const versionProbeCleanupConfirmed = versionProbes.every(
    (probe) => probe.cleanupConfirmed,
  );
  if (
    providerId === "codex"
    && versionProbeCleanupConfirmed
    && !selected.appServerReady
    && selected.appServerTimedOut
  ) {
    return unresponsive(selected);
  }
  const openCodeIsolation = providerId === "opencode"
    ? options.signal
      ? await runOpenCodeIsolationProbe(
          selected.executable,
          selected.version,
          probeEnvironment,
          terminateProcessTree,
          { signal: options.signal },
        )
      : await runOpenCodeIsolationProbe(
          selected.executable,
          selected.version,
          probeEnvironment,
          terminateProcessTree,
        )
    : { cleanupConfirmed: true, outcome: "verified" };
  if (options.signal?.aborted) {
    if (!openCodeIsolation.cleanupConfirmed) {
      throw cleanupUnconfirmed("OpenCode isolation-proof server process tree");
    }
    throw new Error("Provider discovery was cancelled.");
  }
  if (openCodeIsolation.outcome !== "verified") {
    const cleanupConfirmed = openCodeIsolation.cleanupConfirmed
      && versionProbeCleanupConfirmed;
    if (cleanupConfirmed && openCodeIsolation.outcome === "timed-out") {
      return unresponsive(selected);
    }
    const operationalFailure = cleanupConfirmed
      && openCodeIsolation.outcome !== "incompatible";
    return {
      provider,
      available: true,
      executable: selected.executable,
      ...(selected.version ? { version: selected.version } : {}),
      installState: operationalFailure ? "error" : "installed",
      authState: "unknown",
      canRun: false,
      cleanupConfirmed,
      statusMessage: !cleanupConfirmed
        ? "OpenCode discovery or plugin-free verification cleanup could not be confirmed stopped"
        : operationalFailure
          ? "OpenCode could not complete secure plugin-free runtime verification; refresh to try again"
          : "OpenCode failed secure plugin-free runtime verification; update the selected CLI",
    };
  }

  if (providerId === "pi") {
    const protocol = versionProbeCleanupConfirmed && (selected.version ?? "").startsWith("1.")
      ? await (dependencies.probePiProtocol ?? probePiProtocol)({ executable: selected.executable,
          environment: probeEnvironment.env, cwd, signal: options.signal, timeoutMs, terminateProcessTree: dependencies.terminateProcessTree })
      : { ready: false, cleanupConfirmed: versionProbeCleanupConfirmed };
    requireActive(protocol.cleanupConfirmed);
    return { provider, available: true, executable: selected.executable, ...(selected.version ? { version: selected.version } : {}),
      installState: "installed", authState: "unknown", canRun: probeAuthentication && protocol.ready && protocol.cleanupConfirmed,
      protocolVerified: protocol.ready && protocol.cleanupConfirmed, cleanupConfirmed: protocol.cleanupConfirmed,
      statusMessage: !protocol.cleanupConfirmed ? "Pi discovery process cleanup could not be confirmed"
        : !protocol.ready ? "Pi 1.x RPC is required; update the selected executable"
        : "Installed; Pi verifies native authentication when a request starts" };
  }

  if (!probeAuthentication) {
    const cleanupConfirmed = openCodeIsolation.cleanupConfirmed
      && versionProbeCleanupConfirmed;
    return {
      provider,
      available: true,
      executable: selected.executable,
      ...(selected.version ? { version: selected.version } : {}),
      installState: "installed",
      authState: "unknown",
      canRun: false,
      protocolVerified: cleanupConfirmed
        && (providerId !== "codex" || selected.appServerReady),
      cleanupConfirmed,
      statusMessage: providerId === "codex" && !selected.appServerReady
        ? "Codex App Server is unsupported; update the selected CLI"
        : `${provider.name} is installed; authentication was not checked`,
    };
  }

  const versionCleanupConfirmed = openCodeIsolation.cleanupConfirmed
    && versionProbeCleanupConfirmed;
  if (!versionCleanupConfirmed || (providerId === "codex" && !selected.appServerReady)) {
    return {
      provider,
      available: true,
      executable: selected.executable,
      ...(selected.version ? { version: selected.version } : {}),
      installState: "installed",
      authState: "unknown",
      canRun: false,
      cleanupConfirmed: versionCleanupConfirmed,
      statusMessage: !versionCleanupConfirmed
        ? `${provider.name} probe cleanup could not be confirmed stopped`
        : "Codex App Server is unsupported; update the selected CLI",
    };
  }

  // V2 auth list can launch the shared background service. The owned run's
  // model catalog is the authentication authority instead of a passive probe.
  const providerAuthArgs = providerId === "opencode" && (selected.version ?? "").startsWith("2.") ? null : providerAuthStatusArgs(providerId);
  if (providerAuthArgs === null) {
    const grokSignedIn = providerId === "grok"
      && grokCredentialPresence(providerChildEnvironment(providerId, discoveredEnvironment.env)) === "present";
    return {
      provider,
      available: true,
      executable: selected.executable,
      ...(selected.version ? { version: selected.version } : {}),
      installState: "installed",
      authState: grokSignedIn ? "authenticated" : "unknown",
      canRun: true,
      cleanupConfirmed: true,
      statusMessage: providerId === "grok"
        ? grokSignedIn
          ? "Installed. Chats use the saved Grok account."
          : "Installed. Sign in with grok login before the first chat."
        : providerId === "antigravity"
          ? "Installed; Antigravity checks your sign-in when a turn starts"
          : providerId === "opencode" ? "Installed; OpenCode verifies authentication when a request starts"
          : `Installed; ${providerShortName(provider.name)} ACP will verify authentication when a session starts`,
    };
  }
  const authArgs =
    providerId === "cursor"
      ? cursorAgentCommandArgs(selected.executable, providerAuthArgs)
      : providerAuthArgs;
  const authProbe = await runProbe(
    selected.executable,
    authArgs,
    {
      env: providerChildEnvironment(providerId, discoveredEnvironment.env),
      pathEntries: discoveredEnvironment.pathEntries,
    },
    cwd,
    slowMachineProbeDeadline(timeoutMs, selected.latencyMs),
  );
  requireActive(
    authProbe.cleanupConfirmed === true
      && versionCleanupConfirmed,
  );
  const authTimedOut = authProbe.timedOut
    && authProbe.cleanupConfirmed === true
    && providerId !== "kimi";
  const authState = authTimedOut
    ? "error"
    : authStateFromProbe(providerId, authProbe);
  const authenticated = authState === "authenticated" || authState === "configured";
  // `kimi provider list --json` enumerates configured API providers, but a
  // valid managed OAuth login need not appear there. Kimi ACP owns the
  // authoritative `authenticate` exchange at session startup, so an otherwise
  // healthy ACP install with unknown static auth remains admissible. A known
  // unauthenticated result is still blocked, and AUTH_REQUIRED is translated
  // into an actionable runtime error by the native harness.
  const runtimeNegotiatesAuthentication = providerId === "kimi"
    && authState === "unknown";
  const appServerReady = selected.appServerReady;
  const cleanupConfirmed = authProbe.cleanupConfirmed === true
    && versionCleanupConfirmed;
  const admissible = (authenticated || runtimeNegotiatesAuthentication)
    && appServerReady
    && cleanupConfirmed;
  const claudeLaunch = admissible && providerId === "claude"
    ? resolveClaudeLaunchTarget(
        selected.executable,
        providerChildEnvironment(providerId, discoveredEnvironment.env),
        dependencies.claudeLaunchTarget,
      )
    : null;
  const canRun = admissible && claudeLaunch?.ok !== false;
  const accountKind = accountKindFromProbe(providerId, authProbe, authState);
  return {
    provider,
    available: true,
    executable: selected.executable,
    ...(selected.version ? { version: selected.version } : {}),
    installState: "installed",
    authState,
    ...(accountKind ? { accountKind } : {}),
    canRun,
    protocolVerified: cleanupConfirmed,
    cleanupConfirmed,
    probeLatencyMs: selected.latencyMs,
    ...(authTimedOut ? { probeTimedOut: true } : {}),
    statusMessage: claudeLaunch && !claudeLaunch.ok
      ? claudeLaunch.reason
      : !versionCleanupConfirmed
      ? `${provider.name} probe cleanup could not be confirmed stopped`
      : authProbe.cleanupConfirmed !== true
      ? `${provider.name} connection probe timed out, and its process tree could not be confirmed stopped`
      : providerId === "codex" && !appServerReady
      ? "Codex App Server is unsupported; update the selected CLI"
      : authTimedOut
      ? `${provider.name} did not answer the sign-in check in time; refresh to try again`
      : runtimeNegotiatesAuthentication
      ? "Installed; Kimi ACP will verify sign-in when a session starts"
      : statusMessage("installed", authState),
  };
}
