import { AcpSecretRedactor } from "./acp-redaction";
import { acpPermissionDetail } from "./acp-permission-detail";
import { acpAttachmentReadAllowed } from "./attachment-read-grant";
import { acpHostMcpAllowOption, isInertiaHostMcpPermissionRequest } from "./acp-host-tool-permission";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";

import * as acp from "@agentclientprotocol/sdk/unstable";
import type {
  PermissionOption,
  RequestPermissionRequest,
  RequestPermissionResponse,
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
import { INERTIA_VERSION } from "../../shared/version";
import {
  createOwnedProcessTreeTermination,
  type ProcessTreeTerminator,
} from "../process-lifecycle";
import { providerUnconfirmedCleanup } from "./provider-unconfirmed-cleanup";
import { providerActivityDetailSections } from "./activity-detail";
import {
  createAgentHarnessEmitter,
  type AgentHarness,
  type AgentHarnessRun,
  type AgentHarnessStartOptions,
  type KimiAcpHarnessCapabilities,
} from "./agent-harness";
import { isSafeApprovalDisplayText } from "./approval-display";
import {
  providerRunTerminal,
  type ProviderRunFailure,
  type ProviderRunInput,
  type ProviderRunResult,
} from "./contracts";
import type {
  AgentApprovalDecision,
} from "./interactions";
import { CappedProviderBuffer, ProviderRunEventBudget } from "./io";
import { ProviderHostToolRuntime } from "./host-tool-runtime";
import {
  createProviderHostToolMcpSession,
  type ProviderHostToolMcpConnection,
  type ProviderHostToolMcpSession,
} from "./host-tool-mcp-http";
import {
  acpHostMcpServers,
  acpPromptForHostMcp,
  type HostMcpProxyRuntimeOptions,
} from "./host-tool-mcp-config";
import {
  BoundedKimiJsonLineTransform,
  kimiErrorDetail,
  kimiRuntimeFailure,
  kimiSpawnFailure,
  kimiStopFailure,
  observeKimiProcessExit,
} from "./kimi-acp-support";
import {
  configureKimiSession,
  kimiPrompt,
  withKimiRpcDeadline,
} from "./kimi-acp-session";
import { providerProcessInvocation } from "./process";
import {
  emitKimiMetadata,
  emitKimiPromptUsage,
  type KimiContextUsage,
  planSteps,
  tokenCount,
  toolActivityPhase,
  validateKimiInitialize,
} from "./kimi-acp-projection";
import { selectKimiAcpAuthMethod } from "./acp-terminal-auth";
import { AcpCompactionProjection } from "./acp-compaction-projection";
import {
  AcpCommandAdvertisements,
  parseAcpSessionNotificationOrIgnoredCommands,
} from "./acp-command-advertisement";
import { AcpInboundUpdates, acpClosedCleanly } from "./acp-inbound-settle";
import {
  endProviderInput,
  providerNaturalCloseFirst,
  waitForProviderNaturalClose,
} from "./provider-natural-close";
import { ACP_WATCHER_PLAN_DECLINED, ACP_WATCHER_QUESTION_DECLINED, acpFileMutation, acpReadOnlyWatcher } from "./acp-watcher";
import { KIMI_EXPLICIT_COMPACTION_UNAVAILABLE_REASON } from "../../shared/provider";
import {
  KIMI_INPUT_QUESTION_ID,
  kimiInputOptions,
  kimiInputRequest,
  kimiPermissionContentText,
  kimiPlanReviseOptionId,
  type KimiInputOptions,
} from "./kimi-input-options";
import { clipCodeUnits } from "../../shared/code-units";

export { kimiInputOptions, kimiInputRequest };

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

export const KIMI_ACP_CAPABILITIES = {
  lifecycle: { events: "push", terminalStatuses: ["completed", "failed", "cancelled"] },
  session: { resume: "native", identity: "session" },
  cancellation: { graceful: "protocol-interrupt", forceFallback: "process-tree-kill" },
  extension: {
    kind: "kimi-acp",
    protocol: "acp-v1-json-rpc",
    approvals: "native",
    questions: "native-over-permission",
    plans: "native",
    reasoning: "native",
    usage: "optional-acp-v1",
    images: "capability-negotiated",
    authentication: "kimi-cli",
    modelMetadata: "session-config-options",
  },
} as const satisfies KimiAcpHarnessCapabilities;

export interface KimiAcpHarnessOptions {
  /** Test seam for the owned ACP process-tree lifecycle. */
  terminateProcessTree?: ProcessTreeTerminator;
  /** Test seam for bounded initialize/auth/session/configuration RPCs. */
  controlRpcTimeoutMs?: number;
  /** Test seam for proving host-tool cleanup authority. */
  createHostMcpSession?(
    runtime: ProviderHostToolRuntime,
  ): ProviderHostToolMcpSession;
  /** Test seam for locating the host MCP stdio proxy runtime. */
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

interface ToolActivity {
  kind: "command" | "tool";
  label: string;
  command?: string;
  status?: ToolCallStatus | null;
  toolKind?: ToolKind | null;
}

export function kimiAcpProcessInvocation(
  executable: string,
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  extraArgs: readonly string[] = [],
) {
  return providerProcessInvocation(executable, ["acp", ...extraArgs], environment, platform);
}

export function createKimiAcpHarness(
  options: KimiAcpHarnessOptions = {},
): AgentHarness {
  return {
    id: "kimi-acp",
    providerId: "kimi",
    capabilities: KIMI_ACP_CAPABILITIES,
    supports: (input) => input.providerId === "kimi",
    start: (startOptions) => startKimiRun(
      startOptions,
      options.terminateProcessTree,
      options.controlRpcTimeoutMs,
      options.createHostMcpSession,
      options.hostMcpProxyRuntime,
    ),
  };
}

function startKimiRun(
  options: AgentHarnessStartOptions,
  terminateProcessTree?: ProcessTreeTerminator,
  controlRpcTimeoutMs = CONTROL_RPC_TIMEOUT_MS,
  createHostMcpSession = createProviderHostToolMcpSession,
  hostMcpProxyRuntime: HostMcpProxyRuntimeOptions = {},
): AgentHarnessRun {
  const conversationId = options.input.conversationId;
  const emitter = createAgentHarnessEmitter(
    "kimi",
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
  const approvals = new Map<string, PendingApproval>();
  const inputs = new Map<string, PendingInput>();
  const toolActivities = new Map<string, ToolActivity>();
  const contextUsage: KimiContextUsage = {
    usedTokens: null,
    maxTokens: null,
  };
  const turnEvidence: TurnEvidence = { seen: false };
  const compactions = new AcpCompactionProjection(
    "Kimi Code",
    "kimi",
    emitter,
  );
  const inboundUpdates = new AcpInboundUpdates();
  const commandAdvertisements = new AcpCommandAdvertisements("kimi", emitter, options.input.sessionId);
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
  let hostMcpToolNames: ReadonlySet<string> = new Set();
  const redactHostMcpPayload = <T>(value: T): T => secretRedactor.payload(value);
  let sessionId = options.input.sessionId;
  let cancelRequested = false;
  let sessionReady = false;
  let promptInFlight = false;
  let supportsImages = false;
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

  const client = acp.client({ name: "Inertia" })
    .onRequest(
      acp.methods.client.session.requestPermission,
      async ({ params, signal }) => {
        if (
          cancelRequested
          || !sessionId
          || !sessionReady
          || !promptInFlight
          || params.sessionId !== sessionId
        ) return { outcome: { outcome: "cancelled" } };
        try {
          return await kimiPermission(
            params,
            redactHostMcpPayload(params),
            signal,
            options,
            emitter.rich,
            approvals,
            inputs,
            emitter.activity,
            hostMcpToolNames,
          );
        } catch (error) {
          wireError ??= error instanceof Error ? error : new Error("Kimi ACP failed a permission request.");
          requestProcessTermination(true);
          throw wireError;
        }
      },
    )
    .onNotification(acp.methods.client.session.update, (value) => {
      try {
        return parseAcpSessionNotificationOrIgnoredCommands(value) as SessionNotification | null;
      } catch (error) {
        wireError = error instanceof Error
          ? error
          : new Error("Kimi ACP sent an invalid session update.");
        requestProcessTermination(true);
        throw wireError;
      }
    }, ({ params: rawParams }) => {
      inboundUpdates.note();
      try {
        if (rawParams === null) return;
        const params = secretRedactor.streamNotification(rawParams);
        if (!cancelRequested && params.update.sessionUpdate === "available_commands_update") {
          commandAdvertisements.observe(params.sessionId, params.update.availableCommands);
        }
        if (
          cancelRequested
          || !sessionId
          || params.sessionId !== sessionId
        ) return;
        if (
          !sessionReady
          || !promptInFlight
        ) return;
        handleKimiUpdate(
          params,
          resultText,
          emitter,
          supportsImages,
          contextUsage,
          toolActivities,
          turnEvidence,
          compactions,
          secretRedactor,
        );
      } catch (error) {
        wireError = error instanceof Error
          ? error
          : new Error("Kimi ACP sent an invalid session update.");
        requestProcessTermination(true);
      }
    });

  emitter.status("starting");
  if (options.input.operation?.kind === "compact") {
    return failedKimiRun(options.input, {
      reason: "provider-error",
      message: KIMI_EXPLICIT_COMPACTION_UNAVAILABLE_REASON,
      phase: "operation",
      terminalEvent: "operation/compact-unsupported",
    }, emitter);
  }
  try {
    const invocation = kimiAcpProcessInvocation(
      options.executable,
      options.environment,
    );
    const ownedInvocation = runtimeOwnedProcessInvocation(
      invocation.command,
      invocation.args,
    );
    child = spawnRuntimeOwnedProcess(() => spawn(ownedInvocation.command, ownedInvocation.args, {
      cwd: options.input.cwd,
      env: options.environment,
      detached: process.platform !== "win32",
      shell: false,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    }));
  } catch (error) {
    const failure = kimiSpawnFailure(error, options.input.cwd);
    return failedKimiRun(
      options.input,
      failure,
      emitter,
    );
  }
  child.once("error", (error) => {
    processError = error;
    stderr.append(kimiErrorDetail(error, "Kimi ACP process error."));
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => stderr.append(secretRedactor.stderrChunk(chunk)));
  child.stdin.on("error", () => { /* The ACP SDK surfaces connection failures. */ });

  const wireGuard = new BoundedKimiJsonLineTransform(
    MAX_WIRE_LINE_BYTES,
    new ProviderRunEventBudget(
      "Kimi ACP",
      MAX_WIRE_LINE_BYTES,
      MAX_RUN_EVENTS,
      MAX_RUN_EVENT_BYTES,
    ),
  );
  wireGuard.once("error", (error: Error) => {
    wireError ??= error;
  });
  child.stdout.pipe(wireGuard);
  const stream = acp.ndJsonStream(
    Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
    Readable.toWeb(wireGuard) as ReadableStream<Uint8Array>,
  );
  const terminateOwnedProcessTree = createOwnedProcessTreeTermination(
    child,
    "Kimi ACP process tree",
    terminateProcessTree,
  );
  requestProcessTermination = (force: boolean): void => {
    void terminateOwnedProcessTree(force).catch(() => undefined);
  };
  const requestControl = <T>(request: Promise<T>, method: string): Promise<T> =>
    withKimiRpcDeadline(
      request,
      controlRpcTimeoutMs,
      method,
      () => requestProcessTermination(true),
    ).then(redactHostMcpPayload);

  let terminalResponse: acp.PromptResponse | undefined;
  const completeTurn = (response: acp.PromptResponse): ProviderRunResult => {
    if (wireError) throw wireError;
    if (response.usage) {
      emitKimiPromptUsage(response.usage, contextUsage, emitter);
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
        // Current Kimi ACP collapses most internal failed turns into
        // end_turn. Empty turns can fail closed; partial-output failures are
        // wire-indistinguishable until the upstream adapter exposes them.
        ? turnEvidence.seen
          ? finish("completed")
          : (() => {
              const failure: ProviderRunFailure = {
                reason: "provider-error",
                message:
                  "Kimi ACP ended without returning any turn output; the underlying Kimi turn may have failed.",
                phase: "turn",
                terminalEvent: "session/prompt:empty-end-turn",
              };
              return finish("failed", failure.message, failure);
            })()
        : (() => {
            const failure = kimiStopFailure(response.stopReason);
            return finish("failed", failure.message, failure);
          })();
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
          clientCapabilities: { auth: { terminal: true }, plan: {}, session: { compaction: {} } },
          clientInfo: { name: "Inertia", version: INERTIA_VERSION },
        }),
        "initialize",
      );
      validateKimiInitialize(initialized);
      supportsImages = initialized.agentCapabilities?.promptCapabilities?.image === true;
      emitter.capability("images", supportsImages);
      const login = selectKimiAcpAuthMethod(
        initialized.authMethods,
        options.environment,
      );
      // Terminal login belongs to the explicit Connect action, never to a turn.
      // Already-signed-in installations proceed to the session auth gate; a
      // terminal method ID must not be sent to ACP authenticate.
      if (login && !("type" in login)) {
        activeFailurePhase = "auth";
        activeTerminalEvent = "authenticate";
        await requestControl(
          context.request(acp.methods.agent.authenticate, { methodId: login.id }),
          "authenticate",
        );
      }
      hostMcpConnection = await hostMcpSession?.start();
      if (hostMcpConnection) {
        secretRedactor.addSecrets([hostMcpConnection.bearerToken, hostMcpConnection.url]);
      }
      const hostMcpServers = hostMcpConnection
        ? acpHostMcpServers(
            hostMcpConnection,
            initialized.agentCapabilities?.mcpCapabilities?.http === true,
            options.environment,
            hostMcpProxyRuntime,
          )
        : [];
      if (hostMcpServers.length > 0 && hostToolRuntime) {
        hostMcpToolNames = new Set(hostToolRuntime.definitions().map(({ name }) => name));
      }
      const turnPrompt = acpPromptForHostMcp(
        options.input.prompt,
        options.hostTools,
        hostMcpServers,
        options.input.conversationId,
      );

      let modes: SessionModeState | null | undefined;
      let configOptions: SessionConfigOption[] | null | undefined;
      if (options.input.sessionId) {
        const supportsSessionResume = Boolean(
          initialized.agentCapabilities?.sessionCapabilities?.resume
          || initialized.agentCapabilities?.loadSession === true,
        );
        emitter.capability("session-resume", supportsSessionResume);
        if (initialized.agentCapabilities?.sessionCapabilities?.resume) {
          activeFailurePhase = "session";
          activeTerminalEvent = "session/resume";
          const resumed = await requestControl(
            context.request(acp.methods.agent.session.resume, {
              sessionId: options.input.sessionId,
              cwd: options.input.cwd,
              mcpServers: hostMcpServers,
            }),
            "session/resume",
          );
          modes = resumed.modes;
          configOptions = resumed.configOptions;
        } else if (initialized.agentCapabilities?.loadSession === true) {
          activeFailurePhase = "session";
          activeTerminalEvent = "session/load";
          const loaded = await requestControl(
            context.request(acp.methods.agent.session.load, {
              sessionId: options.input.sessionId,
              cwd: options.input.cwd,
              mcpServers: hostMcpServers,
            }),
            "session/load",
          );
          modes = loaded.modes;
          configOptions = loaded.configOptions;
        } else {
          activeFailurePhase = "session";
          activeTerminalEvent = "session/load";
          throw new Error(
            "This Kimi ACP server does not advertise session resume support.",
          );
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
      if (!sessionId) throw new Error("Kimi ACP did not return a session ID.");

      activeFailurePhase = "configuration";
      activeTerminalEvent = "session/configuration";
      const configuredOptions = await configureKimiSession(
        context,
        sessionId,
        modes,
        configOptions ?? [],
        options.input.interactionMode,
        options.input.model,
        options.input.reasoningEffort,
        requestControl,
        Boolean(options.input.sessionId),
      );
      emitKimiMetadata(configuredOptions, supportsImages, emitter);

      const prompt = await kimiPrompt(
        turnPrompt,
        options.input.imagePaths ?? [],
        initialized,
        promptPreparationAbort.signal,
      );
      if (cancelRequested) {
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
      terminalResponse = response;
      if (!cancelRequested) await inboundUpdates.settle();
      const outcome = completeTurn(response);
      naturalCloseRequested = outcome.status !== "cancelled" && providerNaturalCloseFirst();
      if (!naturalCloseRequested) requestProcessTermination(true);
      return outcome;
    },
  ).catch(async (error: unknown) => {
    if (terminalResponse && !wireError && !processError && !cancelRequested && acpClosedCleanly(error)) {
      const outcome = completeTurn(terminalResponse);
      naturalCloseRequested = outcome.status !== "cancelled" && providerNaturalCloseFirst();
      if (!naturalCloseRequested) requestProcessTermination(true);
      return outcome;
    }
    secretRedactor.discardStreams();
    if (cancelRequested) {
      requestProcessTermination(true);
      return finish("cancelled");
    }
    await observeKimiProcessExit(child);
    const diagnostic = secretRedactor.payload(redactHostMcpPayload(
      (stderr.toString() + secretRedactor.finishStderr()).trim(),
    ));
    const safeError = redactHostMcpPayload(kimiErrorDetail(
      error,
      "Kimi ACP stopped unexpectedly.",
    ));
    const safeWireError = wireError
      ? new Error(redactHostMcpPayload(kimiErrorDetail(
          wireError,
          "Kimi ACP wire error.",
        )))
      : undefined;
    const safeProcessError = processError
      ? new Error(redactHostMcpPayload(kimiErrorDetail(
          processError,
          "Kimi ACP process error.",
        )))
      : undefined;
    const failure = kimiRuntimeFailure(safeError, {
      child,
      processError: safeProcessError,
      wireError: safeWireError,
      diagnostic,
      phase: activeFailurePhase,
      terminalEvent: activeTerminalEvent,
      workspaceRoot: options.input.cwd,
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
      const error = "Kimi Inertia chat tools could not be cleaned up.";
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
    harnessId: "kimi-acp",
    providerId: "kimi",
    result,
    cancel,
    extension: {
      kind: "kimi-acp",
      respondToApproval: (requestId, decision) =>
        hostToolRuntime?.respondToApproval(requestId, decision)
        || settleApproval(requestId, decision),
      respondToInput: settleInput,
    },
  };
}

async function kimiPermission(
  params: RequestPermissionRequest,
  displayParams: RequestPermissionRequest,
  signal: AbortSignal,
  options: AgentHarnessStartOptions,
  emit: ReturnType<typeof createAgentHarnessEmitter>["rich"],
  approvals: Map<string, PendingApproval>,
  inputs: Map<string, PendingInput>,
  emitActivity: ReturnType<typeof createAgentHarnessEmitter>["activity"],
  hostMcpToolNames: ReadonlySet<string>,
): Promise<RequestPermissionResponse> {
  if (isInertiaHostMcpPermissionRequest(params, hostMcpToolNames)) {
    const hostAllow = acpHostMcpAllowOption(params.options);
    if (hostAllow) return { outcome: { outcome: "selected", optionId: hostAllow.optionId } };
  }
  const inputOptions = kimiInputOptions(displayParams);
  if (inputOptions && acpReadOnlyWatcher(options.input)) {
    const plan = inputOptions.kind === "plan" ? kimiPermissionContentText(displayParams)?.trim() : undefined;
    if (plan) emit({ type: "plan", explanation: plan, steps: [], handoff: true });
    emitActivity("system", "info", inputOptions.kind === "plan" ? ACP_WATCHER_PLAN_DECLINED : ACP_WATCHER_QUESTION_DECLINED);
    const revise = inputOptions.kind === "plan" ? kimiPlanReviseOptionId(params) : undefined;
    return revise ? { outcome: { outcome: "selected", optionId: revise } } : { outcome: { outcome: "cancelled" } };
  }
  if (inputOptions) {
    return kimiInputPermission(
      params,
      inputOptions,
      signal,
      emit,
      inputs,
    );
  }

  const allow = oneShotPermissionOption(params.options, true);
  if (allow && acpAttachmentReadAllowed(params, options.input.attachmentReadRoots)) {
    return { outcome: { outcome: "selected", optionId: allow.optionId } };
  }
  if (options.input.interactionMode === "plan" && !acpReadOnlyWatcher(options.input)) {
    return { outcome: { outcome: "cancelled" } };
  }
  const fileMutation = isFileMutationKind(params.toolCall.kind);
  if (
    options.input.access === "full"
    || (options.input.access === "auto-edit" && fileMutation)
  ) {
    return allow
      ? { outcome: { outcome: "selected", optionId: allow.optionId } }
      : { outcome: { outcome: "cancelled" } };
  }
  if (!permissionDisplayIsSafe(displayParams) || signal.aborted) {
    return { outcome: { outcome: "cancelled" } };
  }
  const requestId = randomUUID();
  const decision = await new Promise<AgentApprovalDecision>((resolve) => {
    if (approvals.size >= MAX_PENDING_INTERACTIONS) {
      throw new Error("Kimi Code exceeded the bounded approval budget.");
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
          displayParams.toolCall.title || "Kimi Code requested permission",
        ),
        detail: bounded(acpPermissionDetail(displayParams, "Kimi Code requested permission.")),
        cwd: options.input.cwd,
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

async function kimiInputPermission(
  params: RequestPermissionRequest,
  input: KimiInputOptions,
  signal: AbortSignal,
  emit: ReturnType<typeof createAgentHarnessEmitter>["rich"],
  inputs: Map<string, PendingInput>,
): Promise<RequestPermissionResponse> {
  if (signal.aborted) return { outcome: { outcome: "cancelled" } };
  const requestId = randomUUID();
  const request = kimiInputRequest(requestId, input);
  const answers = await new Promise<Record<string, string[]>>((resolve) => {
    if (inputs.size >= MAX_PENDING_INTERACTIONS) {
      throw new Error("Kimi Code exceeded the bounded input budget.");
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
  const answer = answers[KIMI_INPUT_QUESTION_ID]?.[0];
  const selected = input.options.find((option) =>
    option.id === answer || option.label === answer,
  );
  const sourceInput = kimiInputOptions(params);
  const sourceOption = sourceInput?.kind === input.kind && selected
    ? sourceInput.options.find(({ id }) => id === selected.id)
    : undefined;
  return sourceOption
    ? { outcome: { outcome: "selected", optionId: sourceOption.id } }
    : { outcome: { outcome: "cancelled" } };
}

export function permissionDisplayIsSafe(
  params: Pick<RequestPermissionRequest, "toolCall">,
): boolean {
  return isSafeApprovalDisplayText(
    params.toolCall.title || "Kimi Code requested permission",
  ) && isSafeApprovalDisplayText(acpPermissionDetail(params, "Kimi Code requested permission."), true);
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

function handleKimiUpdate(
  notification: SessionNotification,
  resultText: CappedProviderBuffer,
  emitter: ReturnType<typeof createAgentHarnessEmitter>,
  supportsImages: boolean,
  contextUsage: KimiContextUsage,
  toolActivities: Map<string, ToolActivity>,
  turnEvidence: TurnEvidence,
  compactions: AcpCompactionProjection,
  secretRedactor: AcpSecretRedactor,
): void {
  const update = notification.update;
  switch (update.sessionUpdate) {
    case "user_message_chunk":
      return;
    case "agent_message_chunk":
      if (update.content.type === "text") {
        const text = bounded(update.content.text);
        if (text.trim()) turnEvidence.seen = true;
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
      const activityId = boundedId(update.toolCallId, "tool call");
      if (
        !toolActivities.has(activityId)
        && toolActivities.size >= MAX_TRACKED_TOOL_ACTIVITIES
      ) throw new Error("Kimi Code exceeded the bounded tool activity budget.");
      const kind = update.kind === "execute" ? "command" : "tool";
      const label = boundedToolStateText(update.title || "Kimi Code tool");
      const phase = toolActivityPhase(update.status);
      const rawInput = objectValue(update.rawInput);
      const command = typeof rawInput?.command === "string"
        ? boundedToolStateText(rawInput.command)
        : undefined;
      const detail = providerActivityDetailSections({
        command,
        [phase === "failed" ? "error" : "output"]:
          update.rawOutput ?? update.content,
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
      const activityId = boundedId(update.toolCallId, "tool call");
      const existing = toolActivities.get(activityId);
      if (
        !existing
        && toolActivities.size >= MAX_TRACKED_TOOL_ACTIVITIES
      ) throw new Error("Kimi Code exceeded the bounded tool activity budget.");
      const kind = update.kind === "execute"
        ? "command"
        : existing?.kind ?? "tool";
      const label = boundedToolStateText(
        update.title ?? update.name ?? existing?.label ?? "Kimi Code tool",
      );
      const status = update.status ?? existing?.status;
      const toolKind = update.kind ?? existing?.toolKind;
      const phase = toolActivityPhase(status);
      const rawInput = objectValue(update.rawInput);
      const command = typeof rawInput?.command === "string"
        ? boundedToolStateText(rawInput.command)
        : existing?.command;
      const detail = providerActivityDetailSections({
        command,
        [phase === "failed" ? "error" : "output"]:
          update.rawOutput ?? update.content,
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
        `Kimi Code switched to ${bounded(update.currentModeId)} mode`,
      );
      return;
    case "config_option_update":
      emitKimiMetadata(update.configOptions, supportsImages, emitter);
      return;
    case "session_info_update":
      if (update.title) {
        emitter.activity(
          "system",
          "info",
          `Kimi Code session: ${bounded(update.title)}`,
        );
      }
      return;
    case "usage_update": {
      const usedTokens = tokenCount(update.used);
      const maxTokens = tokenCount(update.size);
      if (usedTokens === null || maxTokens === null) {
        throw new Error("Kimi Code ACP sent a malformed usage update.");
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
      compactions.observeUpdate(update);
      return;
    case "compaction_summary_chunk":
      // ACP compaction summaries replace retained context. They prove that the
      // provider handled this turn, but are not assistant response text or
      // ordinary-turn evidence.
      compactions.observeSummaryChunk(update);
      return;
    case "prompt_suggestions_update":
    case "cursor_update":
      return;
    case "notice":
      throw new Error("Kimi ACP sent a notice without negotiated support.");
    case "subagent_update":
    case "session_message":
    case "session_message_chunk":
      throw new Error("Kimi ACP sent a subagent update without negotiated support.");
  }
}

function failedKimiRun(
  input: ProviderRunInput,
  failure: ProviderRunFailure,
  emitter: ReturnType<typeof createAgentHarnessEmitter>,
): AgentHarnessRun {
  emitter.status("failed", failure.message);
  return {
    harnessId: "kimi-acp",
    providerId: "kimi",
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
      kind: "kimi-acp",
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
  if (!value || value.length > 1_000 || value.includes("\0")) {
    throw new Error(`Kimi ACP sent an invalid ${label} identity.`);
  }
  return value;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
