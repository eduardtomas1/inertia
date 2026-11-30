import { AcpSecretRedactor } from "./acp-redaction";
import { acpStopReasonMessage } from "./acp-stop-reasons";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { Readable, Writable } from "node:stream";

import * as acp from "@agentclientprotocol/sdk/unstable";
import type {
  ContentBlock,
  InitializeResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionModeState,
  SessionNotification,
  ToolCallStatus,
  ToolKind,
  Usage,
} from "@agentclientprotocol/sdk/unstable";

import { INERTIA_VERSION } from "../../shared/version";
import { runtimeOwnedProcessInvocation, spawnRuntimeOwnedProcess } from "../../node/runtime-owned-processes";
import {
  createOwnedProcessTreeTermination,
  posixCleanupDiagnosticOf,
  type ProcessTreeTerminator,
} from "../process-lifecycle";
import { providerUnconfirmedCleanup } from "./provider-unconfirmed-cleanup";
import type { PosixCleanupDiagnostic } from "../posix-cleanup-diagnostics";
import {
  createAgentHarnessEmitter,
  type AgentHarness,
  type AgentHarnessRun,
  type AgentHarnessStartOptions,
  type CursorAcpHarnessCapabilities,
} from "./agent-harness";
import {
  providerRunTerminal,
  type ProviderRunFailure,
  type ProviderRunInput,
  type ProviderRunResult,
} from "./contracts";
import type {
  AgentApprovalDecision,
  AgentPlanStep,
} from "./interactions";
import { providerActivityDetailSections } from "./activity-detail";
import { CappedProviderBuffer, ProviderRunEventBudget } from "./io";
import { providerProcessInvocation } from "./process";
import { cursorAgentCommandArgs } from "./cursor-command";
import { ProviderHostToolRuntime } from "./host-tool-runtime";
import {
  createProviderHostToolMcpSession,
  type ProviderHostToolMcpConnection,
} from "./host-tool-mcp-http";
import {
  acpHostMcpServers,
  acpPromptForHostMcp,
  type HostMcpProxyRuntimeOptions,
} from "./host-tool-mcp-config";
import {
  cursorHostToolsCleanupResult,
  cursorProcessCleanupResult,
  cursorRuntimeFailure,
} from "./cursor-acp-failures";
import {
  BoundedJsonLineTransform,
  validateCursorVendorFrame,
} from "./cursor-acp-framing";
import { selectAcpAgentAuthMethod } from "./acp-auth";
import { AcpCompactionProjection, unconfirmedAcpCompactionFailure } from "./acp-compaction-projection";
import {
  AcpCommandAdvertisements,
  parseAcpSessionNotificationOrIgnoredCommands,
} from "./acp-command-advertisement";
import { AcpInboundUpdates, acpClosedCleanly } from "./acp-inbound-settle";
import { AcpPromptFrames } from "./acp-prompt-frames";
import {
  cursorQuestions,
  cursorTaskSubagentEvent,
  CursorTodoSessions,
  cursorTodoSteps,
  parseCursorGenerateImageNotification,
  parseCursorPlanRequest,
  parseCursorQuestionRequest,
  parseCursorTaskNotification,
  parseCursorTodosRequest,
} from "./cursor-acp-extensions";
import {
  askCursorPermission,
  cursorOneShotPermissionOption,
  cursorPermission,
  cursorPermissionDisplayIsSafe,
  isCursorFileMutationKind,
  MAX_PENDING_CURSOR_INTERACTIONS,
  type PendingCursorApproval,
} from "./cursor-acp-permissions";
import { emitCursorMetadata } from "./cursor-acp-metadata";
import { CursorInbandErrors } from "./cursor-acp-inband-errors";
import { imageMediaType, readBoundedProviderImage } from "./provider-image-read";
import { configureCursorSession } from "./cursor-acp-session";
import {
  endProviderInput,
  providerNaturalCloseFirst,
  waitForProviderNaturalClose,
} from "./provider-natural-close";
import { ACP_WATCHER_PLAN_DECLINED, ACP_WATCHER_QUESTION_DECLINED, acpFileMutation, acpReadOnlyWatcher } from "./acp-watcher";
import { clipCodeUnits } from "../../shared/code-units";
export { findCursorAdvertisedConfigValue } from "./cursor-acp-session";

export {
  cursorOneShotPermissionOption,
  cursorPermissionDisplayIsSafe,
  isCursorFileMutationKind,
  parseCursorGenerateImageNotification,
  parseCursorQuestionRequest,
  parseCursorTaskNotification,
};

const MAX_WIRE_LINE_BYTES = 1024 * 1024;
const MAX_EVENT_TEXT_CHARS = 1024 * 1024;
const MAX_RESULT_TEXT_CHARS = 4 * 1024 * 1024;
const MAX_STDERR_CHARS = 32 * 1024;
const MAX_TRACKED_TOOL_ACTIVITIES = 1_024;
const MAX_TOOL_ACTIVITY_ID_CHARS = 1_000;
const MAX_TOOL_STATE_TEXT_CHARS = 4_000;
const MAX_AVAILABLE_COMMANDS = 256;
const MAX_RUN_EVENTS = 8_192;
const MAX_RUN_EVENT_BYTES = 32 * 1024 * 1024;
const COMMAND_ADVERTISEMENT_TIMEOUT_MS = 2_000;
const CONTROL_RPC_TIMEOUT_MS = 30_000;

export function cursorAcpProcessInvocation(
  executable: string,
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
) {
  return providerProcessInvocation(
    executable,
    cursorAgentCommandArgs(executable, ["acp"]),
    environment,
    platform,
  );
}

export const CURSOR_ACP_CAPABILITIES = {
  lifecycle: { events: "push", terminalStatuses: ["completed", "failed", "cancelled"] },
  session: { resume: "native", identity: "session" },
  cancellation: { graceful: "protocol-interrupt", forceFallback: "process-tree-kill" },
  extension: {
    kind: "cursor-acp",
    protocol: "acp-v1-json-rpc",
    approvals: "native",
    questions: "cursor-extension",
    plans: "native",
    reasoning: "native",
    usage: "optional-acp-v1",
    images: "capability-negotiated",
    authentication: "cursor-cli",
    modelMetadata: "session-config-options",
  },
} as const satisfies CursorAcpHarnessCapabilities;

interface PendingInput { resolve: (answers: Record<string, string[]>) => void; settled: boolean }
interface CursorContextUsage { usedTokens: number | null; maxTokens: number | null }

export interface CursorAcpHarnessOptions {
  /** Test seam for the owned ACP process-tree lifecycle. */
  terminateProcessTree?: ProcessTreeTerminator;
  /** Test seam for the run-owned host-tool server lifecycle. */
  createHostMcpSession?: typeof createProviderHostToolMcpSession;
  /** Test seam for the bounded post-load command advertisement wait. */
  commandAdvertisementTimeoutMs?: number;
  /** Test seam for initialize, auth, session, and configuration RPC deadlines. */
  controlRpcTimeoutMs?: number;
  /** Test seam for locating the host MCP stdio proxy runtime. */
  hostMcpProxyRuntime?: HostMcpProxyRuntimeOptions;
}

export function createCursorAcpHarness(
  options: CursorAcpHarnessOptions = {},
): AgentHarness {
  const todoSessions = new CursorTodoSessions();
  return {
    id: "cursor-acp",
    providerId: "cursor",
    capabilities: CURSOR_ACP_CAPABILITIES,
    supports: (input) => input.providerId === "cursor",
    start: (startOptions) =>
      startCursorRun(
        startOptions,
        options.terminateProcessTree,
        options.commandAdvertisementTimeoutMs,
        options.controlRpcTimeoutMs,
        options.createHostMcpSession,
        todoSessions,
        options.hostMcpProxyRuntime,
      ),
  };
}

function startCursorRun(
  options: AgentHarnessStartOptions,
  terminateProcessTree?: ProcessTreeTerminator,
  commandAdvertisementTimeoutMs = COMMAND_ADVERTISEMENT_TIMEOUT_MS,
  controlRpcTimeoutMs = CONTROL_RPC_TIMEOUT_MS,
  createHostMcpSession: typeof createProviderHostToolMcpSession = createProviderHostToolMcpSession,
  todoSessions = new CursorTodoSessions(),
  hostMcpProxyRuntime: HostMcpProxyRuntimeOptions = {},
): AgentHarnessRun {
  const conversationId = options.input.conversationId;
  const emitter = createAgentHarnessEmitter(
    "cursor",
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
  const approvals = new Map<string, PendingCursorApproval>();
  const inputs = new Map<string, PendingInput>();
  let sessionId = options.input.sessionId;
  let cancelRequested = false;
  let sessionReady = false;
  let promptInFlight = false;
  let supportsImages = false;
  let availableCommandNames: Set<string> | null = null;
  let acceptsCommandAdvertisement = false;
  let resolveCommandAdvertisement!: () => void;
  const commandAdvertisement = new Promise<void>((resolve) => {
    resolveCommandAdvertisement = resolve;
  });
  const contextUsage: CursorContextUsage = { usedTokens: null, maxTokens: null };
  const compactions = new AcpCompactionProjection("Cursor", "cursor", emitter);
  const inboundUpdates = new AcpInboundUpdates();
  const commandAdvertisements = new AcpCommandAdvertisements("cursor", emitter, options.input.sessionId);
  const inbandErrors = new CursorInbandErrors();
  let subagentSequence = 0;
  const toolActivities = new Map<
    string,
    {
      kind: "command" | "tool";
      label: string;
      command?: string;
      status?: ToolCallStatus | null;
    }
  >();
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
  let activeContext: acp.ClientContext | undefined;
  let child: ChildProcessWithoutNullStreams;
  let activeFailurePhase = "initialize";
  let activeTerminalEvent = "initialize";
  let providerEventError: Error | undefined;
  let requestProcessTermination = (_force: boolean): void => undefined;
  let naturalCloseRequested = false;

  const handleCursorProviderEvent = <T>(
    action: () => T,
    fallback: string,
  ): T => {
    try {
      return action();
    } catch (error) {
      const detail = safeError(error, fallback);
      providerEventError = new Error(detail === fallback ? fallback : `${fallback} ${detail}`);
      requestProcessTermination(true);
      throw providerEventError;
    }
  };

  const ownsActivePrompt = (): boolean =>
    Boolean(sessionId) && sessionReady && promptInFlight && !cancelRequested;
  const promptFrames = new AcpPromptFrames();
  const ownsPromptFrame = (params: unknown): boolean =>
    Boolean(sessionId) && sessionReady && !cancelRequested && promptFrames.owns(params);

  const settleApproval = (requestId: string, decision: AgentApprovalDecision): boolean => {
    const pending = approvals.get(requestId);
    if (!pending || pending.settled) return false;
    pending.settled = true;
    approvals.delete(requestId);
    emitter.rich({ type: "approval-resolved", requestId, decision });
    pending.resolve(decision);
    return true;
  };
  const settleInput = (requestId: string, answers: Record<string, string[]>): boolean => {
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
    .onRequest(acp.methods.client.session.requestPermission, async ({ params, signal }) => {
      if (!ownsActivePrompt() || params.sessionId !== sessionId) {
        return { outcome: { outcome: "cancelled" } };
      }
      try {
        return await cursorPermission(
          params,
          redactHostMcpPayload(params),
          signal,
          options,
          emitter.rich,
          approvals,
          hostMcpToolNames,
        );
      } catch (error) {
        providerEventError ??= error instanceof Error ? error : new Error("Cursor ACP failed a permission request.");
        requestProcessTermination(true);
        throw providerEventError;
      }
    })
    .onNotification(acp.methods.client.session.update, (value) =>
      handleCursorProviderEvent(
        () => parseAcpSessionNotificationOrIgnoredCommands(value) as SessionNotification | null,
        "Cursor ACP sent an invalid session update.",
      ), ({ params }) => {
      inboundUpdates.note();
      if (params === null) return;
      const safeParams = secretRedactor.streamNotification(params);
      if (!cancelRequested && safeParams.update.sessionUpdate === "available_commands_update") {
        commandAdvertisements.observe(safeParams.sessionId, safeParams.update.availableCommands);
      }
      if (!sessionId || safeParams.sessionId !== sessionId || cancelRequested) return;
      if (
        acceptsCommandAdvertisement
        && safeParams.update.sessionUpdate === "available_commands_update"
      ) {
        availableCommandNames = new Set(
          safeParams.update.availableCommands.slice(0, MAX_AVAILABLE_COMMANDS).map(({ name }) =>
            name.replace(/^\//u, "").toLowerCase()),
        );
        resolveCommandAdvertisement();
      }
      if (
        !sessionReady
        && safeParams.update.sessionUpdate === "config_option_update"
      ) {
        emitCursorMetadata(
          safeParams.update.configOptions,
          supportsImages,
          emitter,
        );
        return;
      }
      if (!ownsActivePrompt()) return;
      const planUpdate = safeParams.update.sessionUpdate;
      if (sessionId && (planUpdate === "plan" || planUpdate === "plan_update" || planUpdate === "plan_removed")) {
        todoSessions.reset(sessionId);
      }
      handleCursorProviderEvent(() => {
        for (const update of inbandErrors.observe(safeParams)) {
          handleCursorUpdate(update, resultText, emitter, supportsImages, contextUsage, toolActivities, compactions, secretRedactor);
        }
      }, "Cursor ACP sent an invalid update.");
    })
    .onRequest("cursor/ask_question", (value) => value, async ({ params: rawParams, signal }) => {
      if (!ownsActivePrompt()) return { outcome: { outcome: "cancelled" } };
      if (acpReadOnlyWatcher(options.input)) {
        emitter.activity("system", "info", ACP_WATCHER_QUESTION_DECLINED);
        return { outcome: { outcome: "cancelled" } };
      }
      const providerParams = parseCursorQuestionRequest(rawParams);
      const params = parseCursorQuestionRequest(
        redactHostMcpPayload(rawParams),
      );
      const requestId = randomUUID();
      const request = cursorQuestions(requestId, params);
      if (signal.aborted) return { outcome: { outcome: "cancelled" } };
      let answers: Record<string, string[]>;
      try {
        answers = await new Promise<Record<string, string[]>>((resolve) => {
          if (inputs.size >= MAX_PENDING_CURSOR_INTERACTIONS) {
            throw new Error("Cursor exceeded the bounded question budget.");
          }
          inputs.set(requestId, { resolve, settled: false });
          signal.addEventListener("abort", () => settleInput(requestId, {}), { once: true });
          emitter.capability("structured-input", true);
          emitter.rich({ type: "input", request });
        });
      } catch (error) {
        providerEventError ??= error instanceof Error ? error : new Error("Cursor ACP failed a question request.");
        requestProcessTermination(true);
        throw providerEventError;
      }
      if (signal.aborted || !ownsActivePrompt()) return { outcome: { outcome: "cancelled" } };
      return {
        outcome: {
          outcome: "answered",
          answers: params.questions.map((question, questionIndex) => ({
            questionId: providerParams.questions[questionIndex]?.id
              ?? question.id,
            selectedOptionIds: (answers[question.id] ?? []).flatMap((answer) => {
              const optionIndex = question.options.findIndex((candidate) =>
                candidate.id === answer || candidate.label === answer);
              // Cursor's extension only names this field for option IDs. Current
              // agents also accept a raw value here for the native "Other"
              // answer; dropping it would falsely report that the user answered.
              return [providerParams.questions[questionIndex]?.options[optionIndex]
                ?.id ?? answer];
            }),
          })),
        },
      };
    })
    .onRequest("cursor/create_plan", (value) => value, async ({ params: rawParams, signal }) => {
      if (!ownsActivePrompt() || !sessionId) {
        return { outcome: { outcome: "cancelled" } };
      }
      const params = parseCursorPlanRequest(redactHostMcpPayload(rawParams));
      emitter.rich({ type: "plan", explanation: params.plan, steps: cursorTodoSteps(todoSessions.apply(sessionId, { merge: false, todos: params.todos }), params.plan), handoff: true });
      if (acpReadOnlyWatcher(options.input)) {
        emitter.activity("system", "info", ACP_WATCHER_PLAN_DECLINED);
        return { outcome: { outcome: "rejected" } };
      }
      // Acceptance lets Cursor persist a plan artifact. Reuse the same
      // one-shot file-change policy as native ACP edit permission requests;
      // displaying a plan does not itself grant supervised write authority.
      const permission: RequestPermissionRequest = {
        sessionId,
        toolCall: {
          toolCallId: params.toolCallId, title: "Create Cursor plan",
          kind: "edit", status: "pending", rawInput: { plan: params.plan },
        },
        options: [
          { optionId: "accept-plan", name: "Approve once", kind: "allow_once" },
          { optionId: "reject-plan", name: "Deny", kind: "reject_once" },
        ],
      };
      let decision: RequestPermissionResponse;
      try {
        decision = await (options.input.interactionMode === "plan" ? askCursorPermission : cursorPermission)(
          permission, permission, signal, options, emitter.rich, approvals,
        );
      } catch (error) {
        providerEventError ??= error instanceof Error ? error : new Error("Cursor ACP failed a plan request.");
        requestProcessTermination(true);
        throw providerEventError;
      }
      if (!ownsActivePrompt() || signal.aborted || decision.outcome.outcome !== "selected") {
        return { outcome: { outcome: "cancelled" } };
      }
      return { outcome: { outcome: decision.outcome.optionId === "accept-plan" ? "accepted" : "rejected" } };
    })
    .onNotification("cursor/update_todos", (value) => value, ({ params: rawParams }) => {
      if (!ownsPromptFrame(rawParams) || !sessionId) return;
      const todoSessionId = sessionId;
      handleCursorProviderEvent(() => {
        const params = parseCursorTodosRequest(redactHostMcpPayload(rawParams));
        emitter.rich({ type: "plan", explanation: null, steps: cursorTodoSteps(todoSessions.apply(todoSessionId, params)) });
      }, "Cursor ACP sent an invalid todo update.");
    })
    .onNotification("cursor/task", (value) => value, ({ params: rawParams }) => {
      if (!ownsPromptFrame(rawParams)) return;
      handleCursorProviderEvent(() => {
        const params = parseCursorTaskNotification(
          redactHostMcpPayload(rawParams),
        );
        subagentSequence += 1;
        emitter.capability("subagent-create", true);
        emitter.subagent(cursorTaskSubagentEvent(params, subagentSequence));
      }, "Cursor ACP sent an invalid task notification.");
    })
    .onNotification(
      "cursor/generate_image",
      (value) => value,
      ({ params: rawParams }) => {
        if (!ownsPromptFrame(rawParams)) return;
        handleCursorProviderEvent(() => {
          const params = parseCursorGenerateImageNotification(
            redactHostMcpPayload(rawParams),
          );
          const detail = [
            params.filePath ? `Output: ${params.filePath}` : null,
            params.referenceImagePaths.length > 0
              ? `References: ${params.referenceImagePaths.join(", ")}`
              : null,
          ].filter((value): value is string => value !== null).join("\n");
          emitter.activity(
            "tool",
            "completed",
            `Generated image: ${params.description}`,
            {
              activityId: params.toolCallId,
              ...(detail ? { detail } : {}),
            },
          );
        }, "Cursor ACP sent an invalid generated-image notification.");
      },
    );

  emitter.status("starting");
  try {
    const invocation = cursorAcpProcessInvocation(options.executable, options.environment);
    const ownedInvocation = runtimeOwnedProcessInvocation(invocation.command, invocation.args);
    child = spawnRuntimeOwnedProcess(() => spawn(
      ownedInvocation.command, ownedInvocation.args, {
        cwd: options.input.cwd,
        env: options.environment,
        detached: process.platform !== "win32",
        shell: false,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    ));
  } catch (error) {
    return failedCursorRun(options.input, safeError(error, "Cursor ACP could not be started."), emitter);
  }
  child.once("error", (error) => stderr.append(safeError(error, "Cursor ACP could not be started.")));
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => stderr.append(secretRedactor.stderrChunk(chunk)));
  child.stdin.on("error", () => { /* Connection failure is surfaced by the ACP SDK. */ });
  const wireGuard = new BoundedJsonLineTransform(
    MAX_WIRE_LINE_BYTES,
    new ProviderRunEventBudget(
      "Cursor ACP",
      MAX_WIRE_LINE_BYTES,
      MAX_RUN_EVENTS,
      MAX_RUN_EVENT_BYTES,
    ),
    (frame) => validateCursorVendorFrame(frame, ownsActivePrompt()),
  );
  child.stdout.pipe(wireGuard);
  const stream = promptFrames.wrap(acp.ndJsonStream(
    Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
    Readable.toWeb(wireGuard) as ReadableStream<Uint8Array>,
  ));
  const terminateOwnedProcessTree = createOwnedProcessTreeTermination(
    child,
    "Cursor ACP process tree",
    terminateProcessTree,
  );
  requestProcessTermination = (force: boolean): void => {
    // The public result below always awaits this same memoized promise.
    void terminateOwnedProcessTree(force).catch(() => undefined);
  };
  const requestControl = <T>(request: Promise<T>, method: string): Promise<T> =>
    withCursorRpcDeadline(request, controlRpcTimeoutMs, method, () => requestProcessTermination(true))
      .then(redactHostMcpPayload);

  let terminalResponse: acp.PromptResponse | undefined;
  const completeTurn = (response: acp.PromptResponse): ProviderRunResult => {
    if (providerEventError) throw providerEventError;
    if (response.usage) emitCursorPromptUsage(response.usage, contextUsage, emitter);
    const turnFailure = inbandErrors.failure(redactHostMcpPayload, options.input.cwd)
      ?? (options.input.operation?.kind === "compact"
        && compactions.completionEvidence() !== "completed"
        ? unconfirmedAcpCompactionFailure("Cursor")
        : undefined);
    if (!cancelRequested && response.stopReason === "end_turn" && !turnFailure) {
      finishOutputStreams();
    } else {
      secretRedactor.discardStreams();
    }
    const outcome = cancelRequested || response.stopReason === "cancelled"
      ? finish("cancelled")
      : response.stopReason !== "end_turn"
        ? (() => {
            const message = acpStopReasonMessage("Cursor", response.stopReason);
            return finish("failed", message, {
              reason: "provider-error",
              message,
              technicalDetail: `Stop reason: ${response.stopReason}`,
              phase: "turn",
              terminalEvent: `session/prompt:${response.stopReason}`,
            });
          })()
        : turnFailure
          ? finish("failed", turnFailure.message, turnFailure)
          : finish("completed");
    return outcome;
  };
  const providerResult = client.connectWith(stream, async (context): Promise<ProviderRunResult> => {
    activeContext = context;
    const initialized = await requestControl(context.request(acp.methods.agent.initialize, {
      protocolVersion: 1, clientCapabilities: { plan: {}, session: { compaction: {} } },
      clientInfo: { name: "Inertia", version: INERTIA_VERSION },
    }), "initialize");
    validateCursorInitialize(initialized);
    supportsImages = initialized.agentCapabilities?.promptCapabilities?.image === true;
    emitter.capability("images", supportsImages);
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
    const cursorLogin = selectAcpAgentAuthMethod("Cursor", initialized.authMethods, "cursor_login");
    if (cursorLogin) {
      activeFailurePhase = "auth"; activeTerminalEvent = "authenticate";
      await requestControl(
        context.request(acp.methods.agent.authenticate, { methodId: cursorLogin.id }), "authenticate",
      );
    }

    let modes: SessionModeState | null | undefined;
    let configOptions: SessionConfigOption[] | null | undefined;
    if (options.input.sessionId) {
      activeFailurePhase = "session"; activeTerminalEvent = "session/load";
      const supportsSessionResume = initialized.agentCapabilities?.loadSession === true;
      emitter.capability("session-resume", supportsSessionResume);
      if (!supportsSessionResume) throw new Error("This Cursor ACP server does not advertise session resume support.");
      const loadRequest = requestControl(context.request(acp.methods.agent.session.load, {
        sessionId: options.input.sessionId,
        cwd: options.input.cwd,
        mcpServers: hostMcpServers,
      }), "session/load");
      // The requested session ID is known before the connection starts, so a
      // same-session notification received before this request could be stale.
      // Only advertisements delivered after the resume request is on the wire
      // can prove the capabilities of the resumed session.
      acceptsCommandAdvertisement = true;
      const loaded = redactHostMcpPayload(await loadRequest);
      modes = loaded?.modes;
      configOptions = loaded?.configOptions;
    } else {
      activeFailurePhase = "session"; activeTerminalEvent = "session/new";
      const created = await requestControl(context.request(acp.methods.agent.session.new, {
        cwd: options.input.cwd,
        mcpServers: hostMcpServers,
      }), "session/new");
      sessionId = boundedSessionId(created.sessionId);
      todoSessions.reset(sessionId);
      emitter.session(sessionId);
      commandAdvertisements.establish(sessionId);
      modes = created.modes;
      configOptions = created.configOptions;
    }
    if (!sessionId) throw new Error("Cursor ACP did not return a session ID.");
    activeFailurePhase = "configuration"; activeTerminalEvent = "session/configuration";
    const configuredOptions = await configureCursorSession(
      context,
      sessionId,
      modes,
      configOptions ?? [],
      options.input.interactionMode,
      options.input.model,
      options.input.reasoningEffort,
      redactHostMcpPayload,
      requestControl,
    );
    emitCursorMetadata(configuredOptions, supportsImages, emitter);
    if (options.input.operation?.kind === "compact") {
      await waitForCursorCommandAdvertisement(
        commandAdvertisement,
        commandAdvertisementTimeoutMs,
      );
      if (availableCommandNames === null) {
        throw new Error(
          "This Cursor ACP session did not advertise its available commands.",
        );
      }
    }
    if (options.input.operation?.kind === "compact"
      && !availableCommandNames?.has("summarize")) {
      emitter.capability("compaction", false);
      throw new Error(
        "This Cursor ACP session does not advertise its summarize command.",
      );
    }
    if (options.input.operation?.kind === "compact") {
      emitter.capability("compaction", true);
    }
    const providerPrompt = options.input.operation?.kind === "compact"
      ? "/summarize"
      : turnPrompt;
    const prompt = await cursorPrompt(
      providerPrompt, options.input.imagePaths ?? [], initialized, promptPreparationAbort.signal,
    );
    if (cancelRequested) return finish("cancelled");
    sessionReady = true;
    emitter.status("running");
    // ACP 1.4 compaction evidence, not a bare `/summarize` end_turn, authorizes success.
    promptInFlight = true;
    activeFailurePhase = "turn"; activeTerminalEvent = "session/prompt";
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
    // Arm owned termination before returning control to connectWith, which may
    // close/reap the ACP transport before the public-result continuation runs.
    if (!naturalCloseRequested) requestProcessTermination(true);
    return outcome;
  }).catch((error: unknown) => {
    if (terminalResponse && !providerEventError && !cancelRequested && acpClosedCleanly(error)) {
      const outcome = completeTurn(terminalResponse);
      naturalCloseRequested = outcome.status !== "cancelled" && providerNaturalCloseFirst();
      if (!naturalCloseRequested) requestProcessTermination(true);
      return outcome;
    }
    secretRedactor.discardStreams();
    requestProcessTermination(true);
    if (cancelRequested) return finish("cancelled");
    const redactHostMcp = (value: string): string => redactHostMcpPayload(value);
    const diagnostic = secretRedactor.payload(redactHostMcp(
      (stderr.toString() + secretRedactor.finishStderr()).trim(),
    ));
    const message = secretRedactor.payload(redactHostMcp(safeError(
      providerEventError ?? error,
      diagnostic ? `Cursor ACP stopped: ${diagnostic}` : "Cursor ACP stopped unexpectedly.",
    )));
    const failure = cursorRuntimeFailure(
      message, child, activeFailurePhase, activeTerminalEvent, options.input.cwd, diagnostic,
    );
    return finish("failed", failure.message, failure);
  }).then((outcome) => ({
    ...outcome,
    ...providerRunTerminal(options.input, outcome.status, outcome.failure),
  }));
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
    let processCleanupDiagnostic: PosixCleanupDiagnostic | null = null;
    if (naturalCloseRequested) {
      endProviderInput(child);
      await waitForProviderNaturalClose(child);
    }
    try {
      // ACP has already produced its terminal response, so no graceful wait
      // window remains useful. Reuse any earlier cancellation request.
      await terminateOwnedProcessTree(true);
    } catch (error) {
      processCleanupConfirmed = false;
      processCleanupDiagnostic = posixCleanupDiagnosticOf(error);
    }
    if (hostToolsCleanupFailed) {
      const failed = cursorHostToolsCleanupResult(outcome, child, options.input.cwd);
      emitter.status("failed", failed.error);
      return failed;
    }
    if (!processCleanupConfirmed) {
      const unconfirmed = cursorProcessCleanupResult(
        outcome, child, options.input.cwd, processCleanupDiagnostic,
      );
      emitter.status(unconfirmed.status, unconfirmed.error);
      return {
        ...unconfirmed,
        ...providerUnconfirmedCleanup(child),
      };
    }
    emitter.status(outcome.status, outcome.error);
    return {
      ...outcome,
      exitCode: child.exitCode,
      signal: child.signalCode,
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
      void activeContext.notify(
        acp.methods.agent.session.cancel,
        { sessionId },
      ).catch(() => requestProcessTermination(true));
      return;
    }
    requestProcessTermination(force);
  };

  return {
    harnessId: "cursor-acp",
    providerId: "cursor",
    result,
    cancel,
    extension: {
      kind: "cursor-acp",
      respondToApproval: (requestId, decision) =>
        hostToolRuntime?.respondToApproval(requestId, decision)
        || settleApproval(requestId, decision),
      respondToInput: settleInput,
    },
  };
}

async function waitForCursorCommandAdvertisement(
  advertisement: Promise<void>,
  timeoutMs: number,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      advertisement,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, timeoutMs));
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function handleCursorUpdate(
  notification: SessionNotification,
  resultText: CappedProviderBuffer,
  emitter: ReturnType<typeof createAgentHarnessEmitter>,
  supportsImages: boolean,
  contextUsage: CursorContextUsage,
  toolActivities: Map<
    string,
    {
      kind: "command" | "tool";
      label: string;
      command?: string;
      status?: ToolCallStatus | null;
      toolKind?: ToolKind | null;
    }
  >,
  compactions: AcpCompactionProjection,
  secretRedactor: AcpSecretRedactor,
): void {
  const update = notification.update;
  switch (update.sessionUpdate) {
    case "user_message_chunk":
      // This is an echo of client-authored input, not assistant output.
      return;
    case "agent_message_chunk":
      if (update.content.type === "text") {
        const value = secretRedactor.assistantChunk(bounded(update.content.text));
        if (value) {
          resultText.append(value);
          emitter.text(value);
        }
      }
      return;
    case "agent_thought_chunk":
      if (update.content.type === "text") {
        const value = secretRedactor.reasoningChunk(bounded(update.content.text));
        if (value) emitter.rich({ type: "reasoning-summary", text: value });
      }
      return;
    case "tool_call": {
      const activityId = boundedToolActivityId(update.toolCallId);
      if (
        !toolActivities.has(activityId)
        && toolActivities.size >= MAX_TRACKED_TOOL_ACTIVITIES
      ) {
        throw new Error("Cursor exceeded the bounded tool activity budget.");
      }
      const kind = update.kind === "execute" ? "command" : "tool";
      const label = boundedToolStateText(update.title || "Cursor tool");
      const phase = cursorToolActivityPhase(update.status);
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
      const activityId = boundedToolActivityId(update.toolCallId);
      const existing = toolActivities.get(activityId);
      if (
        !existing
        && toolActivities.size >= MAX_TRACKED_TOOL_ACTIVITIES
      ) {
        throw new Error("Cursor exceeded the bounded tool activity budget.");
      }
      const kind = update.kind === "execute"
        ? "command"
        : existing?.kind ?? "tool";
      const label = boundedToolStateText(
        update.title ?? update.name ?? existing?.label ?? "Cursor tool",
      );
      const status = update.status ?? existing?.status;
      const toolKind = update.kind ?? existing?.toolKind;
      const phase = cursorToolActivityPhase(status);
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
      emitter.rich({
        type: "plan",
        explanation: null,
        steps: cursorPlanSteps(update.entries),
      });
      return;
    case "plan_update":
      if (update.plan.type === "items") {
        emitter.rich({
          type: "plan",
          explanation: null,
          steps: cursorPlanSteps(update.plan.entries),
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
      // The enclosing notification handler retains the bounded command set.
      return;
    case "current_mode_update":
      emitter.activity(
        "system",
        "info",
        `Cursor switched to ${bounded(update.currentModeId)} mode`,
      );
      return;
    case "config_option_update":
      emitCursorMetadata(update.configOptions, supportsImages, emitter);
      return;
    case "session_info_update":
      if (update.title) {
        emitter.activity(
          "system",
          "info",
          `Cursor session: ${bounded(update.title)}`,
        );
      }
      return;
    case "usage_update": {
      const usedTokens = tokenCount(update.used);
      const maxTokens = tokenCount(update.size);
      if (usedTokens === null || maxTokens === null) {
        throw new Error("Cursor ACP sent a malformed usage update.");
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
      // ACP defines this as retained context, not new assistant output. The
      // lifecycle update above is projected; replaying the summary here would
      // falsely append historical context to the current answer.
      compactions.observeSummaryChunk(update);
      return;
    case "prompt_suggestions_update":
    case "cursor_update":
      return;
    case "notice":
      throw new Error("Cursor ACP sent a notice without negotiated support.");
    case "subagent_update":
    case "session_message":
    case "session_message_chunk":
      throw new Error("Cursor ACP sent a subagent update without negotiated support.");
  }
}

function cursorToolActivityPhase(
  status: ToolCallStatus | null | undefined,
): "started" | "completed" | "failed" {
  if (status === "completed") return "completed";
  if (status === "failed") return "failed";
  return "started";
}

function cursorPlanSteps(
  entries: ReadonlyArray<{ content: string; status: string }>,
): AgentPlanStep[] {
  return entries.slice(0, 100).map((entry) => ({
    step: bounded(entry.content),
    status: entry.status === "in_progress"
      ? "inProgress"
      : entry.status === "completed" || entry.status === "cancelled"
        ? entry.status
        : "pending",
  }));
}

export async function withCursorRpcDeadline<T>(
  request: Promise<T>, timeoutMs: number, method: string, onTimeout: () => void,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          onTimeout();
          reject(new Error(`Cursor ACP ${method} RPC deadline exceeded after ${Math.max(0, timeoutMs)} ms.`));
        }, Math.max(0, timeoutMs));
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function cursorPrompt(
  prompt: string, paths: readonly string[], initialized: InitializeResponse, signal?: AbortSignal,
): Promise<ContentBlock[]> {
  if (paths.length > 0 && initialized.agentCapabilities?.promptCapabilities?.image !== true) {
    throw new Error("This Cursor ACP server did not advertise image prompt support.");
  }
  const blocks: ContentBlock[] = [];
  let total = 0;
  for (const path of paths) {
    const mimeType = imageMediaType(path);
    if (!mimeType) throw new Error(`Cursor does not support the attached image type: ${extname(path) || "unknown"}.`);
    const data = await readBoundedProviderImage("Cursor", path, total, signal);
    total += data.byteLength;
    blocks.push({ type: "image", mimeType, data: data.toString("base64") });
  }
  blocks.push({ type: "text", text: prompt });
  return blocks;
}

function validateCursorInitialize(initialized: InitializeResponse): void {
  if (initialized.protocolVersion !== 1) throw new Error(`Unsupported Cursor ACP protocol version: ${initialized.protocolVersion}.`);
  const name = initialized.agentInfo?.name?.toLowerCase() ?? "";
  if (name && !name.includes("cursor")) throw new Error(`The selected executable exposed ACP as '${initialized.agentInfo?.name}', not Cursor.`);
}

function emitCursorPromptUsage(
  usage: Usage,
  contextUsage: CursorContextUsage,
  emitter: ReturnType<typeof createAgentHarnessEmitter>,
): void {
  emitter.capability("usage-tokens", true);
  emitter.rich({
    type: "usage",
    usage: {
      usedTokens: contextUsage.usedTokens,
      totalProcessedTokens: tokenCount(usage.totalTokens),
      totalProcessedScope: "session",
      maxTokens: contextUsage.maxTokens,
      inputTokens: tokenCount(usage.inputTokens),
      cachedInputTokens: tokenCount(usage.cachedReadTokens),
      cacheWriteInputTokens: tokenCount(usage.cachedWriteTokens),
      outputTokens: tokenCount(usage.outputTokens),
      reasoningOutputTokens: tokenCount(usage.thoughtTokens),
      compactsAutomatically: null,
    },
  });
}

function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function failedCursorRun(
  input: ProviderRunInput,
  message: string,
  emitter: ReturnType<typeof createAgentHarnessEmitter>,
): AgentHarnessRun {
  emitter.status("failed", message);
  const failure = {
    reason: "provider-error" as const,
    message,
    phase: "startup",
    terminalEvent: "process/spawn",
  };
  return {
    harnessId: "cursor-acp",
    providerId: "cursor",
    result: Promise.resolve({
      ...providerRunTerminal(input, "failed", failure),
      text: "",
      textTruncated: false,
      exitCode: null,
      signal: null,
      error: message,
      failure,
      cleanupConfirmed: true,
    }),
    cancel: () => {},
    extension: { kind: "cursor-acp", respondToApproval: () => false, respondToInput: () => false },
  };
}

function bounded(value: string): string { return clipCodeUnits(value, MAX_EVENT_TEXT_CHARS); }
function boundedToolStateText(value: string): string { return clipCodeUnits(value, MAX_TOOL_STATE_TEXT_CHARS); }
function boundedSessionId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") || value.length > 1_000) {
    throw new Error("Cursor ACP sent an invalid session identity.");
  }
  return value;
}
function boundedToolActivityId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") || value.length > MAX_TOOL_ACTIVITY_ID_CHARS) {
    throw new Error("Cursor ACP sent an invalid tool call identity.");
  }
  return value;
}
function objectValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
function safeError(error: unknown, fallback: string): string { return error instanceof Error && error.message ? bounded(error.message) : fallback; }
