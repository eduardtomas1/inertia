import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";

import * as acp from "@agentclientprotocol/sdk/unstable";
import type {
  LoadSessionResponse,
  PermissionOption,
  RequestPermissionRequest,
  RequestPermissionResponse,
  ResumeSessionResponse,
  SessionConfigOption,
  SessionModeState,
  SessionNotification,
  ToolCallStatus,
  ToolKind,
} from "@agentclientprotocol/sdk/unstable";

import {
  runtimeOwnedProcessInvocation,
  spawnRuntimeOwnedProcess,
} from "../../node/runtime-owned-processes";
import { clipCodeUnits } from "../../shared/code-units";
import { INERTIA_VERSION } from "../../shared/version";
import {
  createOwnedProcessTreeTermination,
  type ProcessTreeTerminator,
} from "../process-lifecycle";
import {
  AcpCommandAdvertisements,
  parseAcpSessionNotificationOrIgnoredCommands,
} from "./acp-command-advertisement";
import { AcpInboundUpdates } from "./acp-inbound-settle";
import { acpPermissionDetail } from "./acp-permission-detail";
import { AcpPromptFrames } from "./acp-prompt-frames";
import { AcpSecretRedactor } from "./acp-redaction";
import {
  ACP_WATCHER_QUESTION_DECLINED,
  acpFileMutation,
  acpReadOnlyWatcher,
} from "./acp-watcher";
import { providerActivityDetailSections } from "./activity-detail";
import {
  createAgentHarnessEmitter,
  type AgentHarness,
  type AgentHarnessRun,
  type AgentHarnessStartOptions,
  type AntigravityAcpHarnessCapabilities,
} from "./agent-harness";
import { selectAntigravityTurnAuthMethod } from "./antigravity-acp-auth";
import {
  antigravityApprovalBody,
  antigravityInputOptions,
  antigravityInputRequest,
  antigravityRawCommand,
  antigravityToolDetailPayload,
  emitAntigravityMetadata,
  emitAntigravityPromptUsage,
  isAntigravityInertiaMcpRequest,
  isAntigravityUserInputRequest,
  planSteps,
  resolveAntigravityInputOptionId,
  sanitizeAntigravitySessionTitle,
  tokenCount,
  toolActivityPhase,
  validateAntigravityInitialize,
  type AntigravityContextUsage,
  type AntigravityInputQuestionData,
} from "./antigravity-acp-projection";
import {
  antigravityPrompt,
  configureAntigravitySession,
  withAntigravityRpcDeadline,
} from "./antigravity-acp-session";
import {
  antigravityErrorCode,
  antigravityErrorDetail,
  antigravityRuntimeFailure,
  antigravitySpawnFailure,
  antigravityStopFailure,
  BoundedAntigravityJsonLineTransform,
  observeAntigravityProcessExit,
} from "./antigravity-acp-support";
import { isSafeApprovalDisplayText } from "./approval-display";
import { acpAttachmentReadAllowed } from "./attachment-read-grant";
import {
  providerRunTerminal,
  type ProviderRunFailure,
  type ProviderRunInput,
  type ProviderRunResult,
} from "./contracts";
import {
  acpHostMcpServers,
  acpPromptForHostMcp,
  type HostMcpProxyRuntimeOptions,
} from "./host-tool-mcp-config";
import {
  createProviderHostToolMcpSession,
  type ProviderHostToolMcpConnection,
  type ProviderHostToolMcpSession,
} from "./host-tool-mcp-http";
import { ProviderHostToolRuntime } from "./host-tool-runtime";
import type { AgentApprovalDecision } from "./interactions";
import { CappedProviderBuffer, ProviderRunEventBudget } from "./io";
import { providerProcessInvocation } from "./process";
import {
  endProviderInput,
  providerNaturalCloseFirst,
  waitForProviderNaturalClose,
} from "./provider-natural-close";
import { providerUnconfirmedCleanup } from "./provider-unconfirmed-cleanup";
import { acpErpBuildPermissionRefusal } from "./acp-erp-build-permission";

const MAX_WIRE_LINE_BYTES = 1024 * 1024;
const MAX_EVENT_TEXT_CHARS = 1024 * 1024;
const MAX_RESULT_TEXT_CHARS = 4 * 1024 * 1024;
const MAX_STDERR_CHARS = 32 * 1024;
const MAX_PENDING_INTERACTIONS = 64;
const MAX_TRACKED_TOOL_ACTIVITIES = 1_024;
const MAX_TOOL_STATE_TEXT_CHARS = 4 * 1024;
const MAX_RUN_EVENTS = 8_192;
const MAX_RUN_EVENT_BYTES = 32 * 1024 * 1024;
const CONTROL_RPC_TIMEOUT_MS = 30_000;
const SESSION_CLOSE_TIMEOUT_MS = 5_000;
const ANTIGRAVITY_COMPACTION_UNAVAILABLE_MESSAGE =
  "Antigravity ACP does not advertise explicit session compaction.";

export const ANTIGRAVITY_ACP_CAPABILITIES = {
  lifecycle: { events: "push", terminalStatuses: ["completed", "failed", "cancelled"] },
  session: { resume: "native", identity: "session" },
  cancellation: { graceful: "protocol-interrupt", forceFallback: "process-tree-kill" },
  extension: {
    kind: "antigravity-acp",
    protocol: "acp-v1-json-rpc",
    approvals: "native",
    questions: "permission-multiplexed",
    plans: "native",
    reasoning: "native",
    usage: "optional-acp-v1",
    images: "capability-negotiated",
    authentication: "antigravity-cli",
    modelMetadata: "session-config-options",
  },
} as const satisfies AntigravityAcpHarnessCapabilities;

export interface AntigravityAcpHarnessOptions {
  terminateProcessTree?: ProcessTreeTerminator;
  controlRpcTimeoutMs?: number;
  createHostMcpSession?(
    runtime: ProviderHostToolRuntime,
  ): ProviderHostToolMcpSession;
  hostMcpProxyRuntime?: HostMcpProxyRuntimeOptions;
}

interface PendingApproval {
  resolve: (decision: AgentApprovalDecision) => void;
  settled: boolean;
}

interface PendingInput {
  resolve: (answers: Record<string, string[]>) => void;
  settled: boolean;
}

interface TurnEvidence {
  seen: boolean;
}

interface AssistantSegment {
  open: boolean;
  afterTool: boolean;
}

interface ToolActivity {
  kind: "command" | "tool";
  label: string;
  command?: string;
  status?: ToolCallStatus | null;
  toolKind?: ToolKind | null;
}

interface ParsedSessionUpdateFrame {
  notification: SessionNotification;
  inPrompt: boolean;
}

export function antigravityAcpLaunchArguments(
  input: Pick<ProviderRunInput, "interactionMode" | "access" | "readOnlyProfile">,
): string[] {
  const args = ["--stdio", "--process-per-session"];
  if (
    input.access === "full"
    && input.interactionMode !== "plan"
    && !acpReadOnlyWatcher(input)
  ) {
    args.push("--dangerously-skip-permissions");
  }
  return args;
}

export function antigravityAcpProcessInvocation(
  executable: string,
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  extraArgs?: readonly string[],
): ReturnType<typeof providerProcessInvocation> {
  return providerProcessInvocation(
    executable,
    ["acp", ...(extraArgs ?? [])],
    environment,
    platform,
  );
}

export function createAntigravityAcpHarness(
  options: AntigravityAcpHarnessOptions = {},
): AgentHarness {
  return {
    id: "antigravity-acp",
    providerId: "antigravity",
    capabilities: ANTIGRAVITY_ACP_CAPABILITIES,
    supports: (input) => input.providerId === "antigravity",
    start: (startOptions) => startAntigravityRun(
      startOptions,
      options.terminateProcessTree,
      options.controlRpcTimeoutMs,
      options.createHostMcpSession,
      options.hostMcpProxyRuntime,
    ),
  };
}

function startAntigravityRun(
  options: AgentHarnessStartOptions,
  terminateProcessTree?: ProcessTreeTerminator,
  controlRpcTimeoutMs = CONTROL_RPC_TIMEOUT_MS,
  createHostMcpSession = createProviderHostToolMcpSession,
  hostMcpProxyRuntime: HostMcpProxyRuntimeOptions = {},
): AgentHarnessRun {
  const conversationId = options.input.conversationId;
  const emitter = createAgentHarnessEmitter(
    "antigravity",
    conversationId,
    options.callbacks,
    options.input.runId,
    options.input.turnId,
    options.input.cwd,
  );
  const resultText = new CappedProviderBuffer(MAX_RESULT_TEXT_CHARS);
  const promptPreparationAbort = new AbortController();
  const stderr = new CappedProviderBuffer(MAX_STDERR_CHARS);
  const secretRedactor = new AcpSecretRedactor(options.environment);
  const promptFrames = new AcpPromptFrames();
  const approvals = new Map<string, PendingApproval>();
  const inputs = new Map<string, PendingInput>();
  const toolActivities = new Map<string, ToolActivity>();
  const contextUsage: AntigravityContextUsage = {
    usedTokens: null,
    maxTokens: null,
  };
  const turnEvidence: TurnEvidence = { seen: false };
  const assistantSegment: AssistantSegment = { open: false, afterTool: false };
  const inboundUpdates = new AcpInboundUpdates<acp.PromptResponse>();
  const commandAdvertisements = new AcpCommandAdvertisements(
    "antigravity",
    emitter,
    options.input.sessionId,
  );
  const hostToolRuntime = options.hostTools && options.input.turnId
    ? new ProviderHostToolRuntime({
        bridge: options.hostTools,
        conversationId,
        turnId: options.input.turnId,
        cwd: options.input.cwd,
        onApproval: (request) => emitter.rich({ type: "approval", request }),
        onApprovalResolved: (requestId, decision) => {
          emitter.rich({ type: "approval-resolved", requestId, decision });
        },
      })
    : undefined;
  const hostMcpSession = hostToolRuntime
    ? createHostMcpSession(hostToolRuntime)
    : undefined;
  let hostMcpConnection: ProviderHostToolMcpConnection | undefined;
  const redactHostMcpPayload = <T>(value: T): T => secretRedactor.payload(value);
  let sessionId = options.input.sessionId;
  let cancelRequested = false;
  let sessionReady = false;
  let promptInFlight = false;
  let supportsImages = false;
  let supportsCloseSession = false;
  let activeContext: acp.ClientContext | undefined;
  let activeFailurePhase = "initialize";
  let activeTerminalEvent = "initialize";
  let processError: Error | undefined;
  let wireError: Error | undefined;
  let child: ChildProcessWithoutNullStreams;
  let requestProcessTermination = (_force: boolean): void => {};
  let naturalCloseRequested = false;

  const settleApproval = (
    requestId: string,
    decision: AgentApprovalDecision,
  ): boolean => {
    const pending = approvals.get(requestId);
    if (!pending || pending.settled) return false;
    pending.settled = true;
    approvals.delete(requestId);
    emitter.rich({ type: "approval-resolved", requestId, decision });
    pending.resolve(decision);
    return true;
  };
  const settleInput = (
    requestId: string,
    answers: Record<string, string[]>,
  ): boolean => {
    const pending = inputs.get(requestId);
    if (!pending || pending.settled) return false;
    pending.settled = true;
    inputs.delete(requestId);
    emitter.rich({ type: "input-resolved", requestId });
    pending.resolve(answers);
    return true;
  };
  const cancelPending = (): void => {
    for (const requestId of approvals.keys()) settleApproval(requestId, "cancel");
    for (const [requestId, pending] of inputs) {
      pending.settled = true;
      inputs.delete(requestId);
      emitter.rich({ type: "input-resolved", requestId });
      pending.resolve({});
    }
  };

  const ownsActivePrompt = (requestSessionId: string): boolean =>
    !cancelRequested
    && Boolean(sessionId)
    && sessionReady
    && promptInFlight
    && requestSessionId === sessionId;

  const client = acp.client({ name: "inertia" })
    .onRequest(
      acp.methods.client.session.requestPermission,
      async ({ params, signal }) => {
        if (!ownsActivePrompt(params.sessionId)) return { outcome: { outcome: "cancelled" } };
        try {
          return await antigravityPermission(
            params, redactHostMcpPayload(params), signal, options, emitter.rich, approvals, inputs, emitter.activity,
          );
        } catch (error) {
          wireError ??= error instanceof Error ? error : new Error("Antigravity ACP failed a permission request.");
          requestProcessTermination(true);
          throw wireError;
        }
      },
    )
    .onNotification(acp.methods.client.session.update, (value): ParsedSessionUpdateFrame | null => {
      try {
        const parsed = parseAcpSessionNotificationOrIgnoredCommands(value) as SessionNotification | null;
        if (parsed === null) return null;
        return {
          notification: parsed,
          inPrompt: promptFrames.owns(value),
        };
      } catch (error) {
        wireError = error instanceof Error
          ? error
          : new Error("Antigravity ACP sent an invalid session update.");
        requestProcessTermination(true);
        throw wireError;
      }
    }, ({ params: frame }) => {
      inboundUpdates.note();
      try {
        if (frame === null) return;
        const params = secretRedactor.streamNotification(frame.notification);
        if (!cancelRequested && params.update.sessionUpdate === "available_commands_update") {
          commandAdvertisements.observe(params.sessionId, params.update.availableCommands);
        }
        if (cancelRequested || !sessionId || params.sessionId !== sessionId) return;
        if (!sessionReady || !promptInFlight || !frame.inPrompt) return;
        handleAntigravityUpdate(
          params,
          sessionId,
          resultText,
          emitter,
          supportsImages,
          contextUsage,
          toolActivities,
          turnEvidence,
          assistantSegment,
          secretRedactor,
        );
      } catch (error) {
        wireError = error instanceof Error
          ? error
          : new Error("Antigravity ACP sent an invalid session update.");
        requestProcessTermination(true);
      }
    });

  emitter.status("starting");
  if (options.input.operation?.kind === "compact") {
    return failedAntigravityRun(options.input, {
      reason: "provider-error",
      message: ANTIGRAVITY_COMPACTION_UNAVAILABLE_MESSAGE,
      phase: "operation",
      terminalEvent: "operation/compact-unsupported",
    }, emitter);
  }

  try {
    const childEnvironment: NodeJS.ProcessEnv = {
      ...options.environment,
      AGY_CLI_DISABLE_AUTO_UPDATE: "true",
    };
    const invocation = antigravityAcpProcessInvocation(
      options.executable,
      childEnvironment,
      process.platform,
      antigravityAcpLaunchArguments(options.input),
    );
    const ownedInvocation = runtimeOwnedProcessInvocation(
      invocation.command,
      invocation.args,
    );
    child = spawnRuntimeOwnedProcess(() => spawn(ownedInvocation.command, ownedInvocation.args, {
      cwd: options.input.cwd,
      env: childEnvironment,
      detached: process.platform !== "win32",
      shell: false,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    }));
  } catch (error) {
    return failedAntigravityRun(
      options.input,
      antigravitySpawnFailure(error, options.input.cwd),
      emitter,
    );
  }

  child.once("error", (error) => {
    processError = error;
    stderr.append(antigravityErrorDetail(error, "Antigravity ACP process error."));
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => stderr.append(secretRedactor.stderrChunk(chunk)));
  child.stdin.on("error", () => undefined);

  const wireGuard = new BoundedAntigravityJsonLineTransform(
    MAX_WIRE_LINE_BYTES,
    new ProviderRunEventBudget(
      "Antigravity ACP",
      MAX_WIRE_LINE_BYTES,
      MAX_RUN_EVENTS,
      MAX_RUN_EVENT_BYTES,
    ),
  );
  wireGuard.once("error", (error: Error) => {
    wireError ??= error;
  });
  child.stdout.pipe(wireGuard);
  const stream = promptFrames.wrap(acp.ndJsonStream(
    Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
    Readable.toWeb(wireGuard) as ReadableStream<Uint8Array>,
  ));
  const terminateOwnedProcessTree = createOwnedProcessTreeTermination(
    child,
    "Antigravity ACP process tree",
    terminateProcessTree,
  );
  requestProcessTermination = (force: boolean): void => {
    void terminateOwnedProcessTree(force).catch(() => undefined);
  };
  const requestControl = <T>(request: Promise<T>, method: string): Promise<T> =>
    withAntigravityRpcDeadline(
      request,
      controlRpcTimeoutMs,
      method,
      () => requestProcessTermination(true),
    ).then(redactHostMcpPayload);

  const completeTurn = (response: acp.PromptResponse): ProviderRunResult => {
    if (wireError) throw wireError;
    if (response.usage) {
      emitAntigravityPromptUsage(response.usage, contextUsage, emitter);
    }
    if (
      !cancelRequested
      && response.stopReason === "end_turn"
      && turnEvidence.seen
    ) {
      finishOutputStreams();
    } else {
      secretRedactor.discardStreams();
    }
    const outcome = cancelRequested || response.stopReason === "cancelled"
      ? finish("cancelled")
      : response.stopReason === "end_turn"
        ? turnEvidence.seen
          ? finish("completed")
          : (() => {
              const failure: ProviderRunFailure = {
                reason: "provider-error",
                message:
                  "Antigravity ACP ended without returning any turn output; the underlying Antigravity turn may have failed.",
                phase: "turn",
                terminalEvent: "session/prompt:empty-end-turn",
              };
              return finish("failed", failure.message, failure);
            })()
        : (() => {
            const failure = antigravityStopFailure(response.stopReason);
            return finish("failed", failure.message, failure);
          })();
    return outcome;
  };
  const armTermination = (outcome: ProviderRunResult): ProviderRunResult => {
    naturalCloseRequested = outcome.status !== "cancelled" && providerNaturalCloseFirst();
    if (!naturalCloseRequested) requestProcessTermination(true);
    return outcome;
  };
  const providerResult = client.connectWith(
    stream,
    async (context): Promise<ProviderRunResult> => {
      activeContext = context;
      activeFailurePhase = "initialize";
      activeTerminalEvent = "initialize";
      const initialized = await requestControl(
        context.request(acp.methods.agent.initialize, {
          protocolVersion: 1,
          clientCapabilities: { auth: { terminal: true }, plan: {} },
          clientInfo: { name: "inertia", version: INERTIA_VERSION },
        }),
        "initialize",
      );
      const capabilities = validateAntigravityInitialize(initialized);
      supportsImages = capabilities.supportsImages;
      supportsCloseSession = capabilities.supportsCloseSession;
      emitter.capability("images", supportsImages);

      const authMethodId = selectAntigravityTurnAuthMethod(
        capabilities.authMethods,
        options.environment,
      );
      if (authMethodId) {
        activeFailurePhase = "auth";
        activeTerminalEvent = "authenticate";
        await requestControl(
          context.request(acp.methods.agent.authenticate, { methodId: authMethodId }),
          "authenticate",
        );
      }

      activeFailurePhase = "session";
      activeTerminalEvent = "host-tools/start";
      hostMcpConnection = await hostMcpSession?.start();
      if (hostMcpConnection) {
        secretRedactor.addSecrets([hostMcpConnection.bearerToken, hostMcpConnection.url]);
      }
      const hostMcpServers = hostMcpConnection
        ? acpHostMcpServers(
            hostMcpConnection,
            capabilities.supportsHttpMcp,
            options.environment,
            hostMcpProxyRuntime,
          )
        : [];
      const turnPrompt = acpPromptForHostMcp(
        options.input.prompt,
        options.hostTools,
        hostMcpServers,
        options.input.conversationId,
      );

      let modes: SessionModeState | null | undefined;
      let configOptions: SessionConfigOption[] | null | undefined;
      if (options.input.sessionId) {
        const canResume = capabilities.supportsResumeSession;
        const canLoad = capabilities.supportsLoadSession;
        emitter.capability("session-resume", canResume || canLoad);
        activeFailurePhase = "session";
        activeTerminalEvent = canResume ? "session/resume" : "session/load";
        if (!canResume && !canLoad) {
          throw new Error(
            "This Antigravity ACP server does not advertise session resume support.",
          );
        }
        const restore = {
          sessionId: options.input.sessionId,
          cwd: options.input.cwd,
          mcpServers: hostMcpServers,
        };
        if (canResume) {
          const resumed: ResumeSessionResponse = await requestControl(
            context.request(acp.methods.agent.session.resume, restore),
            "session/resume",
          );
          modes = resumed.modes;
          configOptions = resumed.configOptions;
        } else {
          const loaded: LoadSessionResponse = await requestControl(
            context.request(acp.methods.agent.session.load, restore),
            "session/load",
          );
          modes = loaded.modes;
          configOptions = loaded.configOptions;
        }
      } else {
        activeFailurePhase = "session";
        activeTerminalEvent = "session/new";
        const created = await requestControl(
          context.request(acp.methods.agent.session.new, {
            cwd: options.input.cwd,
            mcpServers: hostMcpServers,
          }),
          "session/new",
        );
        sessionId = boundedId(created.sessionId, "session");
        emitter.session(sessionId);
        commandAdvertisements.establish(sessionId);
        modes = created.modes;
        configOptions = created.configOptions;
      }
      if (!sessionId) throw new Error("Antigravity ACP did not return a session ID.");

      activeFailurePhase = "configuration";
      activeTerminalEvent = "session/configuration";
      const configuredOptions = await configureAntigravitySession(
        context,
        sessionId,
        modes,
        configOptions ?? [],
        options.input,
        options.input.model,
        options.input.reasoningEffort,
        requestControl,
        Boolean(options.input.sessionId),
      );
      emitAntigravityMetadata(configuredOptions, supportsImages, emitter);

      const prompt = await antigravityPrompt(
        turnPrompt,
        options.input.imagePaths ?? [],
        supportsImages,
        promptPreparationAbort.signal,
      );
      if (cancelRequested) {
        await closeSessionIfAdvertised(context);
        requestProcessTermination(true);
        return finish("cancelled");
      }
      sessionReady = true;
      emitter.status("running");
      activeFailurePhase = "turn";
      activeTerminalEvent = "session/prompt";
      promptInFlight = true;
      const response = redactHostMcpPayload(await context.request(
        acp.methods.agent.session.prompt,
        { sessionId, prompt },
      ).finally(() => {
        promptInFlight = false;
      }));
      const outcome = await inboundUpdates.finish(response, !cancelRequested, completeTurn);
      await closeSessionIfAdvertised(context);
      return armTermination(outcome);
    },
  ).catch(async (error: unknown) => {
    const completed = inboundUpdates.afterCleanClose(error, !wireError && !processError && !cancelRequested, completeTurn);
    if (completed) return armTermination(completed);
    secretRedactor.discardStreams();
    if (cancelRequested) {
      requestProcessTermination(true);
      return finish("cancelled");
    }
    await observeAntigravityProcessExit(child);
    const diagnostic = secretRedactor.payload(redactHostMcpPayload(
      (stderr.toString() + secretRedactor.finishStderr()).trim(),
    ));
    const safeError = redactHostMcpPayload(antigravityErrorDetail(
      error,
      "Antigravity ACP stopped unexpectedly.",
    ));
    const safeWireError = wireError
      ? new Error(redactHostMcpPayload(antigravityErrorDetail(
          wireError,
          "Antigravity ACP wire error.",
        )))
      : undefined;
    const safeProcessError = processError
      ? new Error(redactHostMcpPayload(antigravityErrorDetail(
          processError,
          "Antigravity ACP process error.",
        )))
      : undefined;
    const failure = antigravityRuntimeFailure(safeError, {
      child,
      processError: safeProcessError,
      wireError: safeWireError,
      diagnostic,
      phase: activeFailurePhase,
      terminalEvent: activeTerminalEvent,
      workspaceRoot: options.input.cwd,
      errorCode: antigravityErrorCode(error),
    });
    requestProcessTermination(true);
    return finish("failed", failure.message, failure);
  });

  const result = providerResult.then(async (outcome): Promise<ProviderRunResult> => {
    cancelPending();
    hostToolRuntime?.settle();
    let hostToolsCleanupFailed = false;
    try {
      await hostMcpSession?.close();
    } catch {
      hostToolsCleanupFailed = true;
    }
    let processCleanupConfirmed = true;
    if (naturalCloseRequested) {
      endProviderInput(child);
      await waitForProviderNaturalClose(child);
    }
    try {
      await terminateOwnedProcessTree(true);
    } catch {
      processCleanupConfirmed = false;
    }
    if (hostToolsCleanupFailed) {
      const error = "Antigravity Inertia chat tools could not be cleaned up.";
      emitter.status("failed", error);
      return {
        ...outcome,
        status: "failed",
        exitCode: child.exitCode,
        signal: child.signalCode,
        error,
        failure: {
          reason: "provider-error",
          message: error,
          phase: "cleanup",
          terminalEvent: "host-tools/cleanup",
        },
        cleanupConfirmed: false,
      };
    }
    emitter.status(outcome.status, outcome.error);
    return {
      ...outcome,
      exitCode: child.exitCode,
      signal: child.signalCode,
      ...(processCleanupConfirmed ? {} : {
        cleanupConfirmed: false,
        ...providerUnconfirmedCleanup(child),
      }),
    };
  }).then((outcome) => ({
    ...outcome,
    ...providerRunTerminal(options.input, outcome.status, outcome.failure),
  }));

  async function closeSessionIfAdvertised(context: acp.ClientContext): Promise<void> {
    if (!supportsCloseSession || !sessionId || wireError) return;
    const timeoutMs = Math.min(controlRpcTimeoutMs, SESSION_CLOSE_TIMEOUT_MS);
    await withAntigravityRpcDeadline(
      context.request(acp.methods.agent.session.close, { sessionId }),
      timeoutMs,
      "session/close",
      () => requestProcessTermination(true),
    ).catch(() => undefined);
  }

  function finish(
    status: ProviderRunResult["status"],
    error?: string,
    failure?: ProviderRunFailure,
  ): ProviderRunResult {
    return {
      ...providerRunTerminal(options.input, status, failure),
      ...(sessionId ? { sessionId } : {}),
      text: resultText.toString(),
      textTruncated: resultText.truncated,
      exitCode: child.exitCode,
      signal: child.signalCode,
      cleanupConfirmed: true,
      ...(error ? { error } : {}),
      ...(failure ? { failure } : {}),
    };
  }

  function finishOutputStreams(): void {
    const assistant = secretRedactor.finishAssistant();
    if (assistant) {
      resultText.append(assistant);
      emitter.text(assistant);
    }
    const reasoning = secretRedactor.finishReasoning();
    if (reasoning) emitter.rich({ type: "reasoning-summary", text: reasoning });
  }

  const cancel = (force: boolean): void => {
    if (cancelRequested && !force) return;
    secretRedactor.discardStreams();
    cancelRequested = true;
    promptPreparationAbort.abort();
    hostToolRuntime?.settle();
    void hostMcpSession?.close().catch(() => requestProcessTermination(true));
    emitter.status("cancelling");
    cancelPending();
    if (!force && promptInFlight && sessionId && activeContext) {
      void activeContext.notify(acp.methods.agent.session.cancel, { sessionId })
        .catch(() => requestProcessTermination(true));
      return;
    }
    requestProcessTermination(force);
  };

  return {
    harnessId: "antigravity-acp",
    providerId: "antigravity",
    result,
    cancel,
    extension: {
      kind: "antigravity-acp",
      respondToApproval: (requestId, decision) =>
        hostToolRuntime?.respondToApproval(requestId, decision)
        || settleApproval(requestId, decision),
      respondToInput: settleInput,
    },
  };
}

async function antigravityPermission(
  params: RequestPermissionRequest,
  displayParams: RequestPermissionRequest,
  signal: AbortSignal,
  options: AgentHarnessStartOptions,
  emit: ReturnType<typeof createAgentHarnessEmitter>["rich"],
  approvals: Map<string, PendingApproval>,
  inputs: Map<string, PendingInput>,
  emitActivity: ReturnType<typeof createAgentHarnessEmitter>["activity"],
): Promise<RequestPermissionResponse> {
  if (isAntigravityUserInputRequest(params)) {
    const inputOptions = antigravityInputOptions(displayParams);
    if (!inputOptions) return { outcome: { outcome: "cancelled" } };
    if (acpReadOnlyWatcher(options.input)) {
      emitActivity("system", "info", ACP_WATCHER_QUESTION_DECLINED);
      return { outcome: { outcome: "cancelled" } };
    }
    return antigravityInputPermission(params, inputOptions, signal, emit, inputs);
  }
  const allow = oneShotPermissionOption(params.options, true);
  if (allow && acpAttachmentReadAllowed(params, options.input.attachmentReadRoots)) {
    return { outcome: { outcome: "selected", optionId: allow.optionId } };
  }
  const erpRefusal = acpErpBuildPermissionRefusal(params, options.input);
  if (erpRefusal) return erpRefusal;
  const readOnlyWatcher = acpReadOnlyWatcher(options.input);
  const fileMutation = isFileMutationKind(params.toolCall.kind);
  if (!readOnlyWatcher) {
    if (options.input.interactionMode === "plan") {
      const reject = oneShotPermissionOption(params.options, false);
      return reject
        ? { outcome: { outcome: "selected", optionId: reject.optionId } }
        : { outcome: { outcome: "cancelled" } };
    }
    if (
      options.input.access === "full"
      || (
        options.input.access === "auto-edit"
        && (fileMutation || isAntigravityInertiaMcpRequest(params))
      )
    ) {
      return allow
        ? { outcome: { outcome: "selected", optionId: allow.optionId } }
        : { outcome: { outcome: "cancelled" } };
    }
  }
  if (!permissionDisplayIsSafe(displayParams) || signal.aborted) {
    return { outcome: { outcome: "cancelled" } };
  }
  const requestId = randomUUID();
  const decision = await new Promise<AgentApprovalDecision>((resolve) => {
    if (approvals.size >= MAX_PENDING_INTERACTIONS) {
      throw new Error("Antigravity exceeded the bounded approval budget.");
    }
    approvals.set(requestId, { resolve, settled: false });
    signal.addEventListener("abort", () => {
      const pending = approvals.get(requestId);
      if (!pending || pending.settled) return;
      pending.settled = true;
      approvals.delete(requestId);
      emit({ type: "approval-resolved", requestId, decision: "cancel" });
      resolve("cancel");
    }, { once: true });
    emit({
      type: "approval",
      request: {
        requestId,
        kind: params.toolCall.kind === "execute"
          ? "command"
          : fileMutation
            ? "file-change"
            : "permissions",
        title: bounded(
          displayParams.toolCall.title || "Antigravity requested permission",
        ),
        ...antigravityApprovalBody(displayParams, options.input.cwd),
        permissionRoots: [],
        availableDecisions: ["approve", "deny", "cancel"],
      },
    });
  });
  if (decision === "cancel") return { outcome: { outcome: "cancelled" } };
  const selected = oneShotPermissionOption(
    params.options,
    decision === "approve",
  );
  return selected
    ? { outcome: { outcome: "selected", optionId: selected.optionId } }
    : { outcome: { outcome: "cancelled" } };
}

async function antigravityInputPermission(
  params: RequestPermissionRequest,
  input: AntigravityInputQuestionData,
  signal: AbortSignal,
  emit: ReturnType<typeof createAgentHarnessEmitter>["rich"],
  inputs: Map<string, PendingInput>,
): Promise<RequestPermissionResponse> {
  if (signal.aborted) return { outcome: { outcome: "cancelled" } };
  const requestId = randomUUID();
  const request = antigravityInputRequest(requestId, input);
  const answers = await new Promise<Record<string, string[]>>((resolve) => {
    if (inputs.size >= MAX_PENDING_INTERACTIONS) {
      throw new Error("Antigravity exceeded the bounded input budget.");
    }
    inputs.set(requestId, { resolve, settled: false });
    signal.addEventListener("abort", () => {
      const pending = inputs.get(requestId);
      if (!pending || pending.settled) return;
      pending.settled = true;
      inputs.delete(requestId);
      emit({ type: "input-resolved", requestId });
      resolve({});
    }, { once: true });
    emit({ type: "input", request });
  });
  if (signal.aborted) return { outcome: { outcome: "cancelled" } };
  const optionId = resolveAntigravityInputOptionId(params, input, answers);
  return optionId
    ? { outcome: { outcome: "selected", optionId } }
    : { outcome: { outcome: "cancelled" } };
}

export function permissionDisplayIsSafe(
  params: Pick<RequestPermissionRequest, "toolCall">,
): boolean {
  return isSafeApprovalDisplayText(
    params.toolCall.title || "Antigravity requested permission",
  ) && isSafeApprovalDisplayText(
    acpPermissionDetail(params, "Antigravity requested permission."),
    true,
  );
}

function isFileMutationKind(kind: ToolKind | null | undefined): boolean {
  return kind === "edit" || kind === "delete" || kind === "move";
}

function oneShotPermissionOption(
  options: PermissionOption[],
  allow: boolean,
): PermissionOption | undefined {
  return options.find(({ kind }) =>
    kind === (allow ? "allow_once" : "reject_once"),
  );
}

function handleAntigravityUpdate(
  notification: SessionNotification,
  sessionId: string,
  resultText: CappedProviderBuffer,
  emitter: ReturnType<typeof createAgentHarnessEmitter>,
  supportsImages: boolean,
  contextUsage: AntigravityContextUsage,
  toolActivities: Map<string, ToolActivity>,
  turnEvidence: TurnEvidence,
  assistantSegment: AssistantSegment,
  secretRedactor: AcpSecretRedactor,
): void {
  const update = notification.update;
  switch (update.sessionUpdate) {
    case "user_message_chunk":
      return;
    case "agent_message_chunk":
      if (update.content.type === "text") {
        const text = bounded(update.content.text);
        if (text.trim()) {
          turnEvidence.seen = true;
          if (assistantSegment.afterTool) {
            const tail = secretRedactor.flushAssistant();
            if (tail) {
              resultText.append(tail);
              emitter.text(tail);
            }
            emitter.textBoundary();
            resultText.append("\n\n");
            assistantSegment.afterTool = false;
          }
          assistantSegment.open = true;
        }
        const value = secretRedactor.assistantChunk(text);
        if (value) {
          resultText.append(value);
          emitter.text(value);
        }
      }
      return;
    case "agent_thought_chunk":
      if (update.content.type === "text") {
        if (update.content.text.trim()) turnEvidence.seen = true;
        const value = secretRedactor.reasoningChunk(bounded(update.content.text));
        if (value) emitter.rich({ type: "reasoning-summary", text: value });
      }
      return;
    case "tool_call": {
      turnEvidence.seen = true;
      if (assistantSegment.open) assistantSegment.afterTool = true;
      const activityId = boundedId(update.toolCallId, "tool call");
      if (
        !toolActivities.has(activityId)
        && toolActivities.size >= MAX_TRACKED_TOOL_ACTIVITIES
      ) throw new Error("Antigravity exceeded the bounded tool activity budget.");
      const kind = update.kind === "execute" ? "command" : "tool";
      const label = boundedToolStateText(update.title || "Antigravity tool");
      const phase = toolActivityPhase(update.status);
      const rawInput = objectValue(update.rawInput);
      const rawCommand = antigravityRawCommand(rawInput);
      const command = rawCommand ? boundedToolStateText(rawCommand) : undefined;
      const detail = providerActivityDetailSections({
        command,
        [phase === "failed" ? "error" : "output"]: antigravityToolDetailPayload(
          update.rawOutput,
          update.content,
          update.locations,
        ),
      });
      emitter.activity(kind, phase, label, {
        activityId,
        ...(detail ? { detail } : {}),
        ...acpFileMutation(update.kind, update.status),
      });
      if (phase === "completed" || phase === "failed") {
        toolActivities.delete(activityId);
      } else {
        toolActivities.set(activityId, {
          kind,
          label,
          ...(command ? { command } : {}),
          status: update.status,
          toolKind: update.kind,
        });
      }
      return;
    }
    case "tool_call_update": {
      turnEvidence.seen = true;
      if (assistantSegment.open) assistantSegment.afterTool = true;
      const activityId = boundedId(update.toolCallId, "tool call");
      const existing = toolActivities.get(activityId);
      if (
        !existing
        && toolActivities.size >= MAX_TRACKED_TOOL_ACTIVITIES
      ) throw new Error("Antigravity exceeded the bounded tool activity budget.");
      const kind = update.kind === "execute"
        ? "command"
        : existing?.kind ?? "tool";
      const label = boundedToolStateText(
        update.title ?? update.name ?? existing?.label ?? "Antigravity tool",
      );
      const status = update.status ?? existing?.status;
      const toolKind = update.kind ?? existing?.toolKind;
      const phase = toolActivityPhase(status);
      const rawInput = objectValue(update.rawInput);
      const rawCommand = antigravityRawCommand(rawInput);
      const command = rawCommand
        ? boundedToolStateText(rawCommand)
        : existing?.command;
      const detail = providerActivityDetailSections({
        command,
        [phase === "failed" ? "error" : "output"]: antigravityToolDetailPayload(
          update.rawOutput,
          update.content,
          update.locations,
        ),
      });
      emitter.activity(kind, phase, label, {
        activityId,
        ...(detail ? { detail } : {}),
        ...acpFileMutation(toolKind, status),
      });
      if (phase === "completed" || phase === "failed") {
        toolActivities.delete(activityId);
      } else {
        toolActivities.set(activityId, {
          kind,
          label,
          ...(command ? { command } : {}),
          status,
          toolKind,
        });
      }
      return;
    }
    case "plan":
      turnEvidence.seen = true;
      emitter.rich({
        type: "plan",
        explanation: null,
        steps: planSteps(update.entries),
      });
      return;
    case "plan_update":
      turnEvidence.seen = true;
      if (update.plan.type === "items") {
        emitter.rich({
          type: "plan",
          explanation: null,
          steps: planSteps(update.plan.entries),
        });
      } else {
        emitter.rich({
          type: "plan",
          explanation: bounded(update.plan.content),
          steps: [],
        });
      }
      return;
    case "plan_removed":
      emitter.rich({ type: "plan", explanation: "", steps: [] });
      return;
    case "available_commands_update":
      return;
    case "current_mode_update":
      emitter.activity(
        "system",
        "info",
        `Antigravity switched to ${bounded(update.currentModeId)} mode`,
      );
      return;
    case "config_option_update":
      emitAntigravityMetadata(update.configOptions, supportsImages, emitter);
      return;
    case "session_info_update": {
      const safeTitle = sanitizeAntigravitySessionTitle(update.title);
      if (safeTitle) emitter.sessionTitle(sessionId, safeTitle);
      return;
    }
    case "usage_update": {
      const usedTokens = tokenCount(update.used);
      const maxTokens = tokenCount(update.size);
      if (usedTokens === null || maxTokens === null) {
        throw new Error("Antigravity ACP sent a malformed usage update.");
      }
      if (usedTokens > maxTokens) return;
      contextUsage.usedTokens = usedTokens;
      contextUsage.maxTokens = maxTokens;
      emitter.capability("usage-tokens", true);
      emitter.rich({
        type: "usage",
        usage: {
          usedTokens: contextUsage.usedTokens,
          totalProcessedTokens: null,
          totalProcessedScope: "session",
          maxTokens: contextUsage.maxTokens,
          inputTokens: null,
          cachedInputTokens: null,
          cacheWriteInputTokens: null,
          outputTokens: null,
          reasoningOutputTokens: null,
          compactsAutomatically: null,
        },
      });
      return;
    }
    case "compaction_update":
    case "compaction_summary_chunk":
    case "prompt_suggestions_update":
    case "cursor_update":
      return;
    case "notice":
      throw new Error("Antigravity ACP sent a notice without negotiated support.");
    case "subagent_update":
    case "session_message":
    case "session_message_chunk":
      throw new Error("Antigravity ACP sent a subagent update without negotiated support.");
  }
}

function failedAntigravityRun(
  input: ProviderRunInput,
  failure: ProviderRunFailure,
  emitter: ReturnType<typeof createAgentHarnessEmitter>,
): AgentHarnessRun {
  emitter.status("failed", failure.message);
  return {
    harnessId: "antigravity-acp",
    providerId: "antigravity",
    result: Promise.resolve({
      ...providerRunTerminal(input, "failed", failure),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      text: "",
      textTruncated: false,
      exitCode: null,
      signal: null,
      error: failure.message,
      failure,
      cleanupConfirmed: true,
    }),
    cancel: () => {},
    extension: {
      kind: "antigravity-acp",
      respondToApproval: () => false,
      respondToInput: () => false,
    },
  };
}

function bounded(value: string): string {
  return clipCodeUnits(value, MAX_EVENT_TEXT_CHARS);
}

function boundedToolStateText(value: string): string {
  return clipCodeUnits(value, MAX_TOOL_STATE_TEXT_CHARS);
}

function boundedId(value: string, label: string): string {
  if (!value || value.length > 1_000 || /[\u0000-\u001F\u007F-\u009F]/u.test(value)) {
    throw new Error(`Antigravity ACP sent an invalid ${label} identity.`);
  }
  return value;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
