import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

import {
  createOwnedProcessTreeTermination,
  type ProcessTreeTerminator,
} from "../../../src/server/process-lifecycle";
import { providerFailureMessage } from "../../../src/server/provider/adapters";
import {
  createAgentHarnessEmitter,
  type AgentHarness,
  type AgentHarnessCapabilities,
  type AgentHarnessId,
  type AgentHarnessRun,
  type AgentHarnessStartOptions,
} from "../../../src/server/provider/agent-harness";
import {
  providerRunTerminal,
  type ProviderId,
  type ProviderRunInput,
  type ProviderRunResult,
} from "../../../src/server/provider/contracts";
import { CappedProviderBuffer } from "../../../src/server/provider/io";
import { providerProcessInvocation } from "../../../src/server/provider/process";
import {
  runtimeOwnedProcessInvocation,
  spawnRuntimeOwnedProcess,
} from "../../../src/node/runtime-owned-processes";

const MAX_NDJSON_LINE_BYTES = 1024 * 1024;
const MAX_STDERR_CHARS = 32 * 1024;
const MAX_RESULT_TEXT_CHARS = 4 * 1024 * 1024;

const CORE_CAPABILITIES = {
  lifecycle: {
    events: "push",
    terminalStatuses: ["completed", "failed", "cancelled"],
  },
  session: {
    resume: "native",
    identity: "session",
  },
  cancellation: {
    graceful: "process-tree-signal",
    forceFallback: "process-tree-kill",
  },
} as const;

export const PROCESS_LIFECYCLE_CAPABILITIES_FOR_TESTS = {
  codex: {
    ...CORE_CAPABILITIES,
    session: { resume: "native", identity: "thread" },
    extension: {
      kind: "codex-cli",
      protocol: "exec-jsonl",
      routing: "full-access-compatibility",
      approvals: "unavailable",
      questions: "unavailable",
      plans: "unavailable",
      reasoning: "unavailable",
      usage: "unavailable",
      images: "native-cli-path",
      authentication: "codex-cli",
      modelMetadata: "unavailable",
    },
  },
  claude: {
    ...CORE_CAPABILITIES,
    extension: {
      kind: "claude-cli",
      protocol: "stream-json",
      partialMessages: "enabled",
      permissionModes: "native-cli",
      planMode: "native-cli",
      approvals: "unavailable-in-current-harness",
      questions: "unavailable-in-current-harness",
      reasoning: "unavailable-in-current-harness",
      usage: "unavailable-in-current-harness",
      images: "prompt-path-reference",
      authentication: "claude-cli",
      modelMetadata: "unavailable-in-current-harness",
    },
  },
  cursor: {
    ...CORE_CAPABILITIES,
    extension: {
      kind: "cursor-cli",
      protocol: "stream-json",
      approvals: "unavailable-in-current-harness",
      questions: "unavailable-in-current-harness",
      plans: "prompt-emulated",
      reasoning: "suppressed-by-print-mode",
      usage: "unavailable-in-current-harness",
      images: "prompt-path-reference",
      authentication: "cursor-cli",
      modelMetadata: "unavailable-in-current-harness",
    },
  },
  opencode: {
    ...CORE_CAPABILITIES,
    extension: {
      kind: "opencode-cli",
      protocol: "json-events",
      planMode: "native-agent-selection",
      approvals: "unavailable-in-current-harness",
      questions: "unavailable-in-current-harness",
      reasoning: "unavailable-in-current-harness",
      usage: "unavailable-in-current-harness",
      images: "native-cli-file",
      authentication: "opencode-cli",
      modelMetadata: "unavailable-in-current-harness",
    },
  },
} as const satisfies Readonly<Record<Exclude<ProviderId, "kimi" | "antigravity" | "grok" | "pi">, AgentHarnessCapabilities>>;

const HARNESS_IDS: Readonly<Record<Exclude<ProviderId, "kimi" | "antigravity" | "grok" | "pi">, AgentHarnessId>> = {
  codex: "codex-cli",
  claude: "claude-cli",
  cursor: "cursor-cli",
  opencode: "opencode-cli",
};

export interface ProcessLifecycleHarnessForTestsOptions {
  supports?: (input: AgentHarnessStartOptions["input"]) => boolean;
  prefixArgs?: readonly string[];
  terminateProcessTree?: ProcessTreeTerminator;
}

/**
 */
export function createProcessLifecycleHarnessForTests(
  providerId: ProviderId,
  options: ProcessLifecycleHarnessForTestsOptions = {},
): AgentHarness {
  if (providerId === "pi") throw new Error("Pi requires its native RPC harness.");
  if (providerId === "antigravity") {
    throw new Error("Antigravity is available only through its native headless harness.");
  }
  if (providerId === "kimi") {
    throw new Error("Kimi Code is available only through its native ACP harness.");
  }
  if (providerId === "grok") {
    throw new Error("Grok is available only through its native ACP harness.");
  }
  const harnessId = HARNESS_IDS[providerId];
  return {
    id: harnessId,
    providerId,
    capabilities: PROCESS_LIFECYCLE_CAPABILITIES_FOR_TESTS[providerId],
    supports: options.supports ?? ((input) => input.providerId === providerId),
    start: (startOptions) => startCliRun(
      harnessId,
      providerId,
      startOptions,
      options.prefixArgs ?? [],
      options.terminateProcessTree,
    ),
  };
}

function startCliRun(
  harnessId: AgentHarnessId,
  providerId: ProviderId,
  options: AgentHarnessStartOptions,
  prefixArgs: readonly string[],
  terminateProcessTree?: ProcessTreeTerminator,
): AgentHarnessRun {
  const conversationId = options.input.conversationId;
  const emitter = createAgentHarnessEmitter(
    providerId,
    conversationId,
    options.callbacks,
    options.input.runId,
    options.input.turnId,
    options.input.cwd,
  );
  const parserState = {
    sessionId: options.input.sessionId,
    sawTerminalEvent: false,
    hadErrorEvent: false,
    failureText: undefined as string | undefined,
  };
  const stderr = new CappedProviderBuffer(MAX_STDERR_CHARS);
  const resultText = new CappedProviderBuffer(MAX_RESULT_TEXT_CHARS);
  let overflowReported = false;
  let spawnError: NodeJS.ErrnoException | undefined;
  let terminationRequested = false;
  let requestProcessTermination!: (force: boolean) => void;

  const emitText = (text: string): void => {
    resultText.append(text);
    emitter.text(text);
  };
  const createTestNdjsonDecoder = (
    maxLineBytes: number,
    onLine: (line: string) => void,
    onOverflow: () => void,
  ) => {
    const utf8 = new StringDecoder("utf8");
    let buffer = "";
    let bufferBytes = 0;
    let discarding = false;
    const consume = (text: string): void => {
      let offset = 0;
      while (offset < text.length) {
        const newline = text.indexOf("\n", offset);
        if (newline === -1) {
          const remainder = text.slice(offset);
          if (discarding) return;
          const bytes = Buffer.byteLength(remainder, "utf8");
          if (bufferBytes + bytes > maxLineBytes) {
            buffer = "";
            bufferBytes = 0;
            discarding = true;
            onOverflow();
          } else {
            buffer += remainder;
            bufferBytes += bytes;
          }
          return;
        }
        const segment = text.slice(offset, newline);
        offset = newline + 1;
        if (discarding) {
          discarding = false;
          bufferBytes = 0;
          continue;
        }
        const bytes = Buffer.byteLength(segment, "utf8");
        if (bufferBytes + bytes > maxLineBytes) {
          buffer = "";
          bufferBytes = 0;
          onOverflow();
          continue;
        }
        const line = `${buffer}${segment}`.trimEnd();
        buffer = "";
        bufferBytes = 0;
        if (line) onLine(line);
      }
    };
    return {
      push: (chunk: Buffer) => consume(utf8.write(chunk)),
      end: () => {
        consume(utf8.end());
        if (!discarding && buffer.trim()) onLine(buffer.trimEnd());
        buffer = "";
        bufferBytes = 0;
      },
    };
  };
  const decoder = createTestNdjsonDecoder(
    MAX_NDJSON_LINE_BYTES,
    (line) => {
      const event: unknown = JSON.parse(line);
      if (!event || typeof event !== "object") throw new Error("Invalid lifecycle fixture event.");
      if ("session" in event && typeof event.session === "string") {
        parserState.sessionId = event.session;
        emitter.session(event.session);
      } else if ("text" in event && typeof event.text === "string") {
        emitText(event.text);
      } else if ("complete" in event && event.complete === true) {
        parserState.sawTerminalEvent = true;
      } else if ("error" in event && typeof event.error === "string") {
        parserState.sawTerminalEvent = true;
        parserState.hadErrorEvent = true;
        parserState.failureText = event.error;
      } else {
        throw new Error("Unknown lifecycle fixture event.");
      }
      if (parserState.sawTerminalEvent && !terminationRequested) {
        requestProcessTermination(true);
      }
    },
    () => {
      if (overflowReported) return;
      overflowReported = true;
      emitter.activity("system", "info", "Some oversized provider output was skipped");
    },
  );

  const invocation = {
    command: options.executable,
    args: [...prefixArgs],
    stdin: options.input.prompt,
  };

  emitter.status("starting");
  let child: ChildProcessWithoutNullStreams;
  try {
    const processInvocation = providerProcessInvocation(invocation.command, invocation.args, options.environment);
    const ownedInvocation = runtimeOwnedProcessInvocation(
      processInvocation.command,
      processInvocation.args,
    );
    child = spawnRuntimeOwnedProcess(() => spawn(ownedInvocation.command, ownedInvocation.args, {
      cwd: options.input.cwd,
      env: options.environment,
      detached: process.platform !== "win32",
      shell: false,
      windowsVerbatimArguments: processInvocation.windowsVerbatimArguments,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    }));
  } catch (error) {
    spawnError = error instanceof Error ? (error as NodeJS.ErrnoException) : undefined;
    const message = providerFailureMessage(
      providerId,
      spawnError,
      "",
      "",
      options.input.backendProfile,
    );
    emitter.status("failed", message);
    return settledCliRun(harnessId, providerId, options.input, message);
  }

  let cancelRequested = false;
  let settled = false;
  let finalizing = false;
  let resolveResult!: (result: ProviderRunResult) => void;
  const result = new Promise<ProviderRunResult>((resolve) => {
    resolveResult = resolve;
  });
  const providerLabel = `${providerId.slice(0, 1).toUpperCase()}${providerId.slice(1)}`;
  const terminateOwnedProcessTree = createOwnedProcessTreeTermination(
    child,
    `${providerLabel} CLI process tree`,
    terminateProcessTree,
  );

  const finish = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
    if (settled || finalizing) return;
    finalizing = true;
    void (async () => {
      if (terminationRequested) {
        try {
          await terminateOwnedProcessTree(false);
        } catch {
          const message =
            `${providerLabel} CLI process tree could not be confirmed stopped.`;
          settled = true;
          emitter.status("failed", message);
          resolveResult({
            ...providerRunTerminal(options.input, "failed"),
            sessionId: parserState.sessionId,
            text: resultText.toString(),
            textTruncated: resultText.truncated,
            exitCode: child.exitCode ?? exitCode,
            signal: child.signalCode ?? signal,
            error: message,
            cleanupConfirmed: false,
          });
          return;
        }
      } else {
        const message = providerFailureMessage(
          providerId,
          spawnError,
          stderr.toString(),
          parserState.failureText,
          options.input.backendProfile,
        );
        settled = true;
        emitter.status("failed", message);
        resolveResult({
          ...providerRunTerminal(options.input, "failed"),
          sessionId: parserState.sessionId,
          text: resultText.toString(),
          textTruncated: resultText.truncated,
          exitCode,
          signal,
          error: message,
          cleanupConfirmed: false,
        });
        return;
      }
      settled = true;

      if (cancelRequested) {
        emitter.status("cancelled");
        resolveResult({
          ...providerRunTerminal(options.input, "cancelled"),
          sessionId: parserState.sessionId,
          text: resultText.toString(),
          textTruncated: resultText.truncated,
          exitCode: child.exitCode ?? exitCode,
          signal: child.signalCode ?? signal,
          cleanupConfirmed: true,
        });
        return;
      }

      if (
        spawnError
        || !parserState.sawTerminalEvent
        || parserState.hadErrorEvent
      ) {
        const message = providerFailureMessage(
          providerId,
          spawnError,
          stderr.toString(),
          parserState.failureText,
          options.input.backendProfile,
        );
        emitter.status("failed", message);
        resolveResult({
          ...providerRunTerminal(options.input, "failed"),
          sessionId: parserState.sessionId,
          text: resultText.toString(),
          textTruncated: resultText.truncated,
          exitCode,
          signal,
          error: message,
          cleanupConfirmed: true,
        });
        return;
      }

      emitter.status("completed");
      resolveResult({
        ...providerRunTerminal(options.input, "completed"),
        sessionId: parserState.sessionId,
        text: resultText.toString(),
        textTruncated: resultText.truncated,
        exitCode,
        signal,
        cleanupConfirmed: true,
      });
    })();
  };
  requestProcessTermination = (force: boolean): void => {
    terminationRequested = true;
    void terminateOwnedProcessTree(force).then(
      () => finish(child.exitCode, child.signalCode),
      () => finish(child.exitCode, child.signalCode),
    );
  };

  child.once("spawn", () => emitter.status("running"));
  child.stdout.on("data", (chunk: Buffer) => decoder.push(chunk));
  child.stdout.once("end", () => decoder.end());
  child.stdout.on("error", (error: NodeJS.ErrnoException) => {
    spawnError ??= error;
  });
  child.stderr.on("data", (chunk: Buffer) => stderr.append(chunk.toString("utf8")));
  child.stderr.on("error", () => {
    // Stderr is diagnostic-only and is never exposed directly.
  });
  child.stdin.on("error", (error: NodeJS.ErrnoException) => {
    if (invocation.stdin !== undefined) spawnError ??= error;
  });
  child.once("error", (error: NodeJS.ErrnoException) => {
    spawnError = error;
    requestProcessTermination(true);
    finish(null, null);
  });
  // Arm cleanup while the process identity is still owned. A spontaneous CLI
  // exit may leave descendants in its detached process group; waiting until
  // `close` would lose the safe opportunity to terminate that tree.
  child.once("exit", () => requestProcessTermination(true));
  child.once("close", finish);

  try {
    child.stdin.end(invocation.stdin);
  } catch (error) {
    spawnError = error instanceof Error ? (error as NodeJS.ErrnoException) : undefined;
    requestProcessTermination(true);
  }

  const cancel = (force: boolean): void => {
    if (settled) return;
    if (!cancelRequested) {
      cancelRequested = true;
      emitter.status("cancelling");
    }
    requestProcessTermination(force);
  };

  return {
    harnessId,
    providerId,
    result,
    cancel,
    extension: { kind: "cli", providerId },
  };
}

function settledCliRun(
  harnessId: AgentHarnessId,
  providerId: ProviderId,
  input: ProviderRunInput,
  error: string,
): AgentHarnessRun {
  return {
    harnessId,
    providerId,
    result: Promise.resolve({
      ...providerRunTerminal(input, "failed"),
      sessionId: input.sessionId,
      text: "",
      textTruncated: false,
      exitCode: null,
      signal: null,
      error,
      cleanupConfirmed: true,
    }),
    cancel: () => undefined,
    extension: { kind: "cli", providerId },
  };
}
