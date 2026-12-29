import { setTimeout as delay } from "node:timers/promises";

import { startCodexAppServerRun } from "../codex-app-server";
import {
  CODEX_REASONING_SUMMARIES,
  type CodexReasoningSummary,
} from "../codex/app-server-run";
import { withCodexControlClient } from "../codex/control-client";
import {
  codexModelProviderLaunchArguments,
  codexModelProviderThreadConfig,
} from "../codex/model-provider-config";
import {
  codexSessionDeveloperInstructions,
  configuredDeveloperInstructions,
  readConfiguredDeveloperInstructions,
} from "../codex/developer-instructions";
import { createCodexPromptCacheClock } from "../codex/usage";
import {
  CODEX_THREAD_IN_USE_MESSAGE,
  codexAccessPolicy,
  codexServiceTierMatches,
  validateCodexModelProvider,
} from "../codex/app-server-config";
import {
  boundedText,
  type JsonObject,
} from "../codex/protocol";
import { isProcessTreeTerminationUnconfirmed } from "../process-lifecycle";
import { staleProviderSessionDecision } from "../../shared/continuation-policy";
import { PROVIDER_COMPACTION_OPERATION_TIMEOUT_MS } from "../../shared/runtime-command-timeouts";
import {
  createAgentHarnessEmitter,
  type AgentHarness,
  type AgentHarnessRun,
  type AgentHarnessStartOptions,
  type CodexAppServerHarnessCapabilities,
} from "./agent-harness";
import { providerFailureMessage } from "./adapters";
import {
  providerRunTerminal,
  type ProviderHistoryInjection,
  type ProviderRunInput,
  type ProviderRunResult,
} from "./contracts";
import { markdownPlanSteps } from "./markdown-plan-steps";
import { createCodexNativeConversationOperations } from "./codex-native-conversation";
import { trackNativeConversationRun } from "./native-conversation-run-tracking";
import { plainObjectOrNull } from "../../shared/plain-object";

export const CODEX_APP_SERVER_HARNESS_CAPABILITIES = {
  lifecycle: {
    events: "push",
    terminalStatuses: ["completed", "failed", "cancelled"],
  },
  session: {
    resume: "native",
    identity: "thread",
  },
  cancellation: {
    graceful: "protocol-interrupt",
    forceFallback: "process-tree-kill",
  },
  extension: {
    kind: "codex-app-server",
    protocol: "json-rpc-jsonl",
    schema: "version-specific",
    approvals: "native",
    questions: "native",
    plans: "native",
    reasoning: "summary",
    usage: "token-usage",
    images: "local-image-input",
    authentication: "codex-cli",
    modelMetadata: "app-server",
  },
} as const satisfies CodexAppServerHarnessCapabilities;

const MAX_CODEX_COMPACTION_CANDIDATES = 32;
const MAX_CODEX_PLAN_STEP_CHARS = 1_000;
const CODEX_COMPACTION_PERSISTENCE_RETRY_MS = 250;
const CODEX_COMPACTION_TURN_SUFFIX_LIMIT =
  MAX_CODEX_COMPACTION_CANDIDATES + 1;

interface CodexCompactionCandidate {
  successful: boolean;
  turnId: string;
}

interface CodexCompactionTurnState {
  itemCompleted: boolean;
  itemId: string | null;
  startedAtMs: number | null;
}

/**
 * The run's injection authority, reporting the negotiation outcome: an App
 * Server that accepted `thread/inject_items` supports it; one that does not
 * know the method does not, for this run only (as T3, nothing is cached).
 */
function codexHistoryInjection(
  authority: ProviderHistoryInjection,
  emitter: ReturnType<typeof createAgentHarnessEmitter>,
): ProviderHistoryInjection {
  return {
    items: authority.items,
    prompt: authority.prompt,
    begin: () => authority.begin(),
    delivered: () => {
      const recorded = authority.delivered();
      if (recorded) emitter.capability("history-injection", true);
      return recorded;
    },
    unsupported: () => {
      emitter.capability("history-injection", false);
      return authority.unsupported();
    },
  };
}

function codexServiceTier(
  input: AgentHarnessStartOptions["input"],
): "priority" | null | undefined {
  const fastMode = input.modelSelection.providerOptions.fastMode;
  if (fastMode !== undefined && fastMode !== "priority") {
    throw new Error("Codex received an invalid Fast mode service tier.");
  }
  return input.supportedFastMode === "priority"
    ? fastMode === "priority" ? fastMode : null
    : undefined;
}

function codexReasoningSummary(
  input: AgentHarnessStartOptions["input"],
): CodexReasoningSummary | undefined {
  const reasoningSummary = input.modelSelection.providerOptions.reasoningSummary;
  if (reasoningSummary === undefined) return undefined;
  if (
    typeof reasoningSummary !== "string"
    || !(CODEX_REASONING_SUMMARIES as readonly string[]).includes(reasoningSummary)
  ) {
    throw new Error("Codex received an invalid reasoning summary option.");
  }
  return reasoningSummary as CodexReasoningSummary;
}

export interface CodexAppServerHarnessDependencies {
  compactionTimeoutMs?: number;
  withControlClient?: typeof withCodexControlClient;
}

export function createCodexAppServerHarness(
  dependencies: CodexAppServerHarnessDependencies = {},
): AgentHarness {
  const activeNativeConversations = new Set<string>();
  return {
    id: "codex-app-server",
    providerId: "codex",
    capabilities: CODEX_APP_SERVER_HARNESS_CAPABILITIES,
    nativeConversation: createCodexNativeConversationOperations(activeNativeConversations, dependencies.withControlClient),
    supports: (input) => input.providerId === "codex",
    start: (options) => trackNativeConversationRun(activeNativeConversations, options, (tracked) => startCodexRun(tracked, dependencies)),
  };
}

function startCodexRun(
  options: AgentHarnessStartOptions,
  dependencies: CodexAppServerHarnessDependencies,
): AgentHarnessRun {
  if (options.input.operation?.kind === "compact") {
    return startCodexCompaction(options, dependencies);
  }
  const providerId = "codex" as const;
  const conversationId = options.input.conversationId;
  const emitter = createAgentHarnessEmitter(
    providerId,
    conversationId,
    options.callbacks,
    options.input.runId,
    options.input.turnId,
    options.input.cwd,
  );
  emitter.status("starting");
  let runningEmitted = false;
  let runningTransitionRequired = false;
  let planStepsReported = false;
  let executedModel: string | undefined;
  const emitRunning = (): void => {
    if (runningEmitted && !runningTransitionRequired) return;
    runningEmitted = true;
    runningTransitionRequired = false;
    emitter.status("running");
  };

  let codexRun: ReturnType<typeof startCodexAppServerRun>;
  const promptCacheClock = createCodexPromptCacheClock();
  try {
    const serviceTier = codexServiceTier(options.input);
    const reasoningSummary = codexReasoningSummary(options.input);
    if (
      options.harnessConfiguration
      && options.harnessConfiguration.kind !== "codex-responses"
    ) {
      throw new Error("Codex received an incompatible harness configuration.");
    }
    codexRun = startCodexAppServerRun({
      executable: options.executable,
      environment: options.environment,
      cwd: options.input.cwd,
      prompt: options.input.prompt,
      ...(options.input.model ? { model: options.input.model } : {}),
      ...(serviceTier !== undefined ? { serviceTier } : {}),
      ...(reasoningSummary !== undefined ? { reasoningSummary } : {}),
      ...(options.harnessConfiguration
        ? { modelProvider: options.harnessConfiguration }
        : {}),
      ...(options.input.autoCompactTokenLimit ? { autoCompactTokenLimit: options.input.autoCompactTokenLimit } : {}),
      ...(options.input.reasoningEffort ? { reasoningEffort: options.input.reasoningEffort } : {}),
      ...(options.input.sessionId ? { sessionId: options.input.sessionId } : {}),
      ...(options.input.imagePaths ? { imagePaths: options.input.imagePaths } : {}),
      ...(options.input.skills
        ? {
            skills: options.input.skills.filter(
              (skill) => skill.source === "codex-native",
            ),
          }
        : {}),
      ...(options.input.goalStart
        ? { goalStart: options.input.goalStart }
        : {}),
      goalContinuationExpected:
        options.input.goalContinuationExpected === true,
      ...(options.hostTools ? { hostTools: options.hostTools } : {}),
      ...(options.historyInjection ? { historyInjection: codexHistoryInjection(options.historyInjection, emitter) } : {}),
      planMode: options.input.interactionMode === "plan" && options.input.readOnlyProfile !== "watcher",
      access: options.input.access,
      ...(options.input.readOnlyProfile ? { readOnlyProfile: options.input.readOnlyProfile } : {}),
      ...(options.input.toolPolicy ? { toolPolicy: options.input.toolPolicy } : {}),
      ...(options.input.systemInstruction ? { developerInstructions: options.input.systemInstruction } : {}),
      ...(options.input.sessionInstruction ? { sessionDeveloperInstructions: options.input.sessionInstruction } : {}),
      onText: emitter.text,
      onTextBoundary: emitter.textBoundary,
      onNativeBoundary: (threadId, turnId, phase) => emitter.nativeBoundary({ nativeConversationId: threadId,
        nativeSessionId: null, nativeTurnId: turnId, persistedHeadId: phase === "settled" ? turnId : null, phase }),
      onActivity: emitter.activity,
      onSession: (sessionId) => {
        // The App Server has returned the exact opened/resumed thread and has
        // already echoed the requested tier at this point. Only then can this
        // run attest the negotiated response-speed capability.
        if (serviceTier !== undefined) {
          emitter.capability("performance-modes", true);
        }
        emitter.session(sessionId);
      },
      onStatus: (status, providerState) => {
        if (status === "running") emitRunning();
        else {
          runningTransitionRequired = true;
          emitter.status(status, undefined, providerState);
        }
      },
      onApproval: (request) => emitter.codex({ type: "approval", request }),
      onApprovalResolved: (requestId, decision) => emitter.codex({ type: "approval-resolved", requestId, decision }),
      onInputRequest: (request) => emitter.codex({ type: "input", request }),
      onInputResolved: (requestId) => emitter.codex({ type: "input-resolved", requestId }),
      onPlan: (explanation, steps) => {
        if (steps.length > 0) planStepsReported = true;
        emitter.codex({ type: "plan", explanation, steps });
      },
      onPlanItem: (text) => emitter.codex({
        type: "plan",
        explanation: text,
        steps: planStepsReported ? [] : markdownPlanSteps(text, MAX_CODEX_PLAN_STEP_CHARS),
        handoff: true,
      }),
      onGoalUpdated: emitter.goalUpdated,
      onGoalCleared: emitter.goalCleared,
      onReasoning: (text) => emitter.codex({ type: "reasoning-summary", text }),
      onUsage: (usage) => emitter.codex({ type: "usage", usage: promptCacheClock.attach(usage) }),
      onRateLimits: (rateLimits, complete) => {
        if (options.input.backendProfile.source === "custom") return;
        emitter.capability("rate-limits", true);
        emitter.codex({ type: "metadata", metadata: { rateLimits }, source: "provider", complete });
      },
      onExecutedModel: (model) => {
        const trimmed = model.trim();
        if (!trimmed || trimmed.length > 256) return;
        executedModel = trimmed;
        emitter.codex({ type: "metadata", metadata: { executedModel }, source: "provider", complete: false });
      },
      onSubagent: emitter.subagent,
    });
  } catch (error) {
    const spawnError = error instanceof Error ? error as NodeJS.ErrnoException : undefined;
    const message = providerFailureMessage(
      providerId,
      spawnError,
      "",
      "",
      options.input.backendProfile,
    );
    emitter.status("failed", message);
    return failedCodexRun(options.input, message);
  }

  let settled = false;
  let cancelRequested = false;
  const result = codexRun.result.then((runtimeResult): ProviderRunResult => {
    settled = true;
    const {
      diagnostic: runtimeDiagnostic,
      failure: runtimeFailure,
      compatibilityError,
      continuationError,
      ...publicRuntimeResult
    } = runtimeResult;
    const resolvedExecutedModel = executedModel ?? runtimeResult.executedModel;
    const executedModelField = resolvedExecutedModel ? { executedModel: resolvedExecutedModel } : {};
    if (runtimeResult.status === "cancelled") {
      emitter.status("cancelled");
      return {
        ...publicRuntimeResult,
        ...executedModelField,
        ...providerRunTerminal(options.input, "cancelled"),
      };
    }
    if (runtimeResult.status === "failed") {
      const providerMessage = providerFailureMessage(
        providerId,
        undefined,
        runtimeDiagnostic ?? "",
        "",
        options.input.backendProfile,
      );
      const genericProviderMessage = providerFailureMessage(
        providerId,
        undefined,
        "",
        "",
        options.input.backendProfile,
      );
      const message = continuationError === "stale-provider-session"
        ? staleProviderSessionDecision().reason
        : continuationError === "thread-in-use"
          // Not a rejected or missing session: the turn is refused and the
          // saved session stays, so no fresh session splits the conversation.
          ? CODEX_THREAD_IN_USE_MESSAGE
        : compatibilityError === "full-access-unsupported"
          ? "This Codex App Server version does not support Full Access. Update Codex CLI and try again."
          : compatibilityError === "fast-mode-unsupported"
            ? "This Codex App Server version or selected model did not apply the requested response speed. Choose Standard, refresh models, or update Codex CLI."
          : runtimeFailure?.reason === "codex-error"
            // A managed code's summary replaces Codex's raw error. Otherwise a turn error carrying
            // auth, quota or model guidance is more useful than the fixed "could not complete the turn" sentence.
            ? (runtimeFailure.code === undefined && providerMessage !== genericProviderMessage
              ? providerMessage : runtimeFailure.message)
            : runtimeFailure?.reason === "protocol-overflow"
              ? runtimeFailure.message
              : runtimeFailure?.reason === "malformed-protocol"
                ? "Codex returned a malformed App Server message."
                : runtimeFailure?.reason === "goal-continuation-timeout"
                  ? "Codex kept the goal active but did not start another turn. Resume the goal to continue."
                  : runtimeFailure?.reason === "rpc-timeout"
                    ? "Codex App Server stopped responding."
                    : runtimeFailure?.reason === "transport-closed"
                      ? "The Codex App Server connection closed before the turn completed."
                      : providerMessage;
      const failure = {
        ...(runtimeFailure
          ? { ...runtimeFailure, message }
          : { reason: "codex-error" as const, message }),
        ...(continuationError === "stale-provider-session"
          ? { sessionUnavailable: true as const }
          : {}),
        ...(continuationError === "resume-rejected" && !compatibilityError
          ? { resumeRejected: true as const }
          : {}),
        // Refused at thread/resume: turn/start, which carries the prompt and
        // any handoff, was never sent.
        ...(continuationError === "thread-in-use" ? { notDelivered: true as const } : {}),
      };
      emitter.status("failed", message);
      return {
        ...publicRuntimeResult,
        ...executedModelField,
        ...providerRunTerminal(options.input, "failed", failure),
        error: message,
        failure,
      };
    }
    emitter.status("completed");
    return {
      ...publicRuntimeResult,
      ...executedModelField,
      ...providerRunTerminal(options.input, "completed"),
    };
  });

  const cancel = (force: boolean): void => {
    if (settled) return;
    if (!cancelRequested) {
      cancelRequested = true;
      emitter.status("cancelling");
    }
    codexRun.cancel(force);
  };

  return {
    harnessId: "codex-app-server",
    providerId,
    result,
    cancel,
    extension: {
      kind: "codex-app-server",
      respondToApproval: (requestId, decision) => !settled && !cancelRequested && codexRun.respondToApproval(requestId, decision),
      respondToInput: (requestId, answers) => !settled && !cancelRequested && codexRun.respondToInput(requestId, answers),
      steer: async (input) =>
        !settled
        && !cancelRequested
        && Boolean(await codexRun.steer?.(input)),
      setGoal: async (input) => {
        if (settled || cancelRequested) {
          throw new Error("The Codex goal connection is not active.");
        }
        return await codexRun.setGoal(input);
      },
      clearGoal: async () => {
        if (settled || cancelRequested) {
          throw new Error("The Codex goal connection is not active.");
        }
        return await codexRun.clearGoal();
      },
    },
  };
}

function startCodexCompaction(
  options: AgentHarnessStartOptions,
  dependencies: CodexAppServerHarnessDependencies,
): AgentHarnessRun {
  const conversationId = options.input.conversationId;
  const sessionId = options.input.sessionId!;
  const emitter = createAgentHarnessEmitter(
    "codex",
    conversationId,
    options.callbacks,
    options.input.runId,
    options.input.turnId,
    options.input.cwd,
  );
  const abortController = new AbortController();
  let settled = false;
  let cancelRequested = false;
  emitter.status("starting");

  const result = (async (): Promise<ProviderRunResult> => {
    let completionTimer: NodeJS.Timeout | undefined;
    let candidateFailure: Error | undefined;
    let sessionInstructionApplied = true;
    const failureAbort = new AbortController();
    const persistenceSignal = AbortSignal.any([abortController.signal, failureAbort.signal]);
    try {
      if (
        options.harnessConfiguration
        && options.harnessConfiguration.kind !== "codex-responses"
      ) {
        throw new Error("Codex received an incompatible harness configuration.");
      }
      const modelProvider = validateCodexModelProvider({
        environment: options.environment,
        modelProvider: options.harnessConfiguration,
      });
      const serviceTier = codexServiceTier(options.input);
      let compactionRequested = false;
      const compactionTurns = new Map<string, CodexCompactionTurnState>();
      const observedCompactionTurnIds = new Set<string>();
      const candidates: CodexCompactionCandidate[] = [];
      let observedCandidateCount = 0;
      let candidateWaiter: {
        reject: (error: Error) => void;
        resolve: (candidate: CodexCompactionCandidate) => void;
      } | undefined;
      const failCandidates = (error: Error): void => {
        if (candidateFailure || abortController.signal.aborted) return;
        candidateFailure = error;
        failureAbort.abort();
        candidateWaiter?.reject(error);
        candidateWaiter = undefined;
      };
      const enqueueCandidate = (
        candidate: CodexCompactionCandidate,
      ): void => {
        if (candidateFailure) return;
        if (observedCandidateCount >= MAX_CODEX_COMPACTION_CANDIDATES) {
          failCandidates(new Error(
            "Codex context compaction returned too many lifecycle candidates.",
          ));
          return;
        }
        observedCandidateCount += 1;
        if (candidateWaiter) {
          const waiter = candidateWaiter;
          candidateWaiter = undefined;
          waiter.resolve(candidate);
          return;
        }
        candidates.push(candidate);
      };
      const nextCandidate = (): Promise<CodexCompactionCandidate> => {
        if (candidateFailure) return Promise.reject(candidateFailure);
        const candidate = candidates.shift();
        if (candidate) return Promise.resolve(candidate);
        return new Promise((resolve, reject) => {
          candidateWaiter = { reject, resolve };
        });
      };
      completionTimer = setTimeout(
        () => failCandidates(new Error("Codex context compaction timed out.")),
        dependencies.compactionTimeoutMs
          ?? PROVIDER_COMPACTION_OPERATION_TIMEOUT_MS,
      );
      completionTimer.unref();
      await (dependencies.withControlClient ?? withCodexControlClient)({
        executable: options.executable,
        environment: options.environment,
        cwd: options.input.cwd,
        ...(modelProvider
          ? { launchArguments: codexModelProviderLaunchArguments(modelProvider) }
          : {}),
        timeoutMs: 30_000,
        processLabel: "Codex compaction process tree",
        signal: abortController.signal,
        onNotification: (method, params) => {
          // Codex may publish the compact turn lifecycle on either side of the
          // empty thread/compact/start response. Collect bounded candidates
          // once the request is about to be written; only a successful matching
          // turn completion plus the durable suffix check below can authorize
          // one as newly materialized.
          if (!compactionRequested) return;
          if (method === "turn/started") {
            if (params.threadId !== sessionId) return;
            const turnId = exactCodexLifecycleId(plainObjectOrNull(params.turn)?.id);
            if (!turnId || observedCompactionTurnIds.has(turnId)) return;
            if (
              observedCompactionTurnIds.size
              >= MAX_CODEX_COMPACTION_CANDIDATES
            ) {
              failCandidates(new Error(
                "Codex context compaction returned too many lifecycle turns.",
              ));
              return;
            }
            observedCompactionTurnIds.add(turnId);
            compactionTurns.set(turnId, {
              itemCompleted: false,
              itemId: null,
              startedAtMs: null,
            });
            return;
          }
          if (method === "turn/completed") {
            if (params.threadId !== sessionId) return;
            const turn = plainObjectOrNull(params.turn);
            const turnId = exactCodexLifecycleId(turn?.id);
            const status = turn?.status;
            if (!turnId) return;
            const turnState = compactionTurns.get(turnId);
            if (!turnState) return;
            compactionTurns.delete(turnId);
            if (
              !turnState.itemCompleted
              || (
                status !== "completed"
                && status !== "failed"
                && status !== "interrupted"
              )
            ) return;
            enqueueCandidate({
              successful: status === "completed",
              turnId,
            });
            return;
          }
          if (method !== "item/started" && method !== "item/completed") return;
          if (params.threadId !== sessionId) return;
          const item = plainObjectOrNull(params.item);
          if (item?.type !== "contextCompaction") return;
          const itemId = exactCodexLifecycleId(item.id);
          const turnId = exactCodexLifecycleId(params.turnId);
          if (!itemId || !turnId) return;
          const turnState = compactionTurns.get(turnId);
          if (!turnState) return;
          if (method === "item/started") {
            const startedAtMs = params.startedAtMs;
            if (
              typeof startedAtMs !== "number"
              || !Number.isSafeInteger(startedAtMs)
            ) return;
            turnState.itemId ??= itemId;
            turnState.startedAtMs ??= startedAtMs;
            return;
          }
          const completedAtMs = params.completedAtMs;
          if (
            itemId === turnState.itemId
            && turnState.startedAtMs !== null
            && typeof completedAtMs === "number"
            && Number.isSafeInteger(completedAtMs)
            && completedAtMs >= turnState.startedAtMs
          ) {
            turnState.itemCompleted = true;
          }
        },
      }, async (client) => {
        const accessPolicy = codexAccessPolicy({
          access: options.input.access,
          planMode: options.input.interactionMode === "plan",
          ...(options.input.readOnlyProfile ? { readOnlyProfile: options.input.readOnlyProfile } : {}),
        });
        const readConfig = () => client.request("config/read", { includeLayers: false, cwd: options.input.cwd });
        const effectiveConfig = modelProvider?.credentialEnvironmentKey ? await readConfig() : null;
        const instructions = codexSessionDeveloperInstructions(
          options.input.sessionInstruction === undefined
            ? undefined
            : effectiveConfig
              ? configuredDeveloperInstructions(effectiveConfig)
              : await readConfiguredDeveloperInstructions(readConfig),
          options.input.sessionInstruction,
        );
        const developerInstructions = instructions.developerInstructions;
        sessionInstructionApplied = instructions.sessionInstructionApplied;
        const threadConfig: JsonObject = {
          cwd: options.input.cwd,
          approvalPolicy: accessPolicy.approvalPolicy,
          approvalsReviewer: "user",
          sandbox: accessPolicy.threadSandbox,
          ...(options.input.model ? { model: options.input.model } : {}),
          ...(serviceTier !== undefined ? { serviceTier } : {}),
          ...(modelProvider ? {
            modelProvider: modelProvider.providerId,
            config: codexModelProviderThreadConfig(modelProvider, effectiveConfig),
          } : {}),
          ...(developerInstructions ? { developerInstructions } : {}),
        };
        const resumed = await client.request("thread/resume", {
          threadId: sessionId,
          excludeTurns: true,
          initialTurnsPage: {
            limit: 1,
            sortDirection: "desc",
            itemsView: "summary",
          },
          ...threadConfig,
        });
        const resumedThreadId = boundedText(
          plainObjectOrNull(resumed.thread)?.id,
          512,
        );
        if (resumedThreadId !== sessionId) {
          throw new Error(
            "Codex did not resume the exact thread selected for compaction.",
          );
        }
        if (
          serviceTier !== undefined
          && !codexServiceTierMatches(serviceTier, resumed.serviceTier)
        ) {
          throw new Error(
            "Codex did not confirm the requested response service tier for compaction.",
          );
        }
        if (serviceTier !== undefined) {
          emitter.capability("performance-modes", true);
        }
        const priorLatestTurnId = codexTurnIds(
          resumed.initialTurnsPage,
          "initial",
          1,
        )[0] ?? null;
        emitter.status("running");
        compactionRequested = true;
        await client.request("thread/compact/start", { threadId: sessionId });
        for (;;) {
          const candidate = await nextCandidate();
          const latestTurns = await client.request("thread/turns/list", {
            threadId: sessionId,
            limit: CODEX_COMPACTION_TURN_SUFFIX_LIMIT,
            sortDirection: "desc",
            itemsView: "summary",
          });
          if (candidateFailure) throw candidateFailure;
          const latestTurnIds = codexTurnIds(
            latestTurns,
            "latest",
            CODEX_COMPACTION_TURN_SUFFIX_LIMIT,
          );
          if (!codexCandidateAppearsBeforeBaseline(
            candidate.turnId,
            priorLatestTurnId,
            latestTurnIds,
          )) {
            if (!latestTurnIds.includes(candidate.turnId)) {
              // A completion notification can precede visibility in the
              // durable turn page. Retain it without requiring a second event.
              // Requeue behind newly received candidates so stale notifications
              // cannot starve the real completion; the existing deadline,
              // candidate cap, and exact baseline check still apply.
              await delay(CODEX_COMPACTION_PERSISTENCE_RETRY_MS, undefined, {
                signal: persistenceSignal,
              });
              if (candidateFailure) throw candidateFailure;
              candidates.push(candidate);
            }
            continue;
          }
          if (!candidate.successful) {
            throw new Error(
              "Codex context compaction turn did not complete successfully.",
            );
          }
          break;
        }
      });
      emitter.status("completed");
      return {
        ...providerRunTerminal(options.input, "completed"),
        sessionId,
        text: "",
        textTruncated: false,
        exitCode: null,
        signal: null,
        ...(sessionInstructionApplied ? {} : { sessionInstructionApplied: false as const }),
        cleanupConfirmed: true,
      };
    } catch (error) {
      const cleanupConfirmed = !isProcessTreeTerminationUnconfirmed(error);
      // The coordinator may cancel while owned cleanup is still draining. It
      // must not replace a failure already observed by this operation.
      const status = !candidateFailure && (cancelRequested || abortController.signal.aborted)
        ? "cancelled" as const
        : "failed" as const;
      const failure = cleanupConfirmed ? candidateFailure ?? error : error;
      const message = failure instanceof Error
        ? failure.message
        : "Codex could not compact the context.";
      emitter.status(status, status === "failed" ? message : undefined);
      return {
        ...providerRunTerminal(options.input, status),
        sessionId,
        text: "",
        textTruncated: false,
        exitCode: null,
        signal: null,
        ...(status === "failed" ? { error: message } : {}),
        ...(sessionInstructionApplied ? {} : { sessionInstructionApplied: false as const }),
        cleanupConfirmed,
      };
    } finally {
      settled = true;
      if (completionTimer) clearTimeout(completionTimer);
    }
  })();

  return {
    harnessId: "codex-app-server",
    providerId: "codex",
    result,
    cancel: () => {
      if (settled || cancelRequested) return;
      cancelRequested = true;
      emitter.status("cancelling");
      abortController.abort();
    },
    extension: inactiveCodexExtension(),
  };
}

function exactCodexLifecycleId(value: unknown): string | null {
  if (
    typeof value !== "string"
    || !value.trim()
    || value.length > 512
    || value.includes("\0")
  ) return null;
  return value;
}

function codexTurnIds(
  value: unknown,
  source: string,
  limit: number,
): string[] {
  const data = plainObjectOrNull(value)?.data;
  if (!Array.isArray(data) || data.length > limit) {
    throw new Error(`Codex returned an invalid ${source} turn page.`);
  }
  const turnIds = data.map((turn) =>
    exactCodexLifecycleId(plainObjectOrNull(turn)?.id)
  );
  if (
    turnIds.some((turnId) => !turnId)
    || new Set(turnIds).size !== turnIds.length
  ) {
    throw new Error(`Codex returned invalid ${source} turn identities.`);
  }
  return turnIds as string[];
}

function codexCandidateAppearsBeforeBaseline(
  candidateTurnId: string,
  priorLatestTurnId: string | null,
  latestTurnIds: string[],
): boolean {
  const candidateIndex = latestTurnIds.indexOf(candidateTurnId);
  if (priorLatestTurnId === null) return candidateIndex >= 0;
  const baselineIndex = latestTurnIds.indexOf(priorLatestTurnId);
  if (baselineIndex < 0) {
    throw new Error(
      "Codex did not return the captured compaction turn baseline within its bounded latest-turn page.",
    );
  }
  return candidateIndex >= 0 && candidateIndex < baselineIndex;
}

function inactiveCodexExtension(): AgentHarnessRun["extension"] {
  return {
    kind: "codex-app-server",
    respondToApproval: () => false,
    respondToInput: () => false,
    steer: async () => false,
    setGoal: async () => {
      throw new Error("The Codex goal connection is not active.");
    },
    clearGoal: async () => {
      throw new Error("The Codex goal connection is not active.");
    },
  };
}

function failedCodexRun(
  input: ProviderRunInput,
  error: string,
): AgentHarnessRun {
  const failure = {
    reason: "codex-error" as const,
    message: error,
  };
  return {
    harnessId: "codex-app-server",
    providerId: "codex",
    result: Promise.resolve({
      ...providerRunTerminal(input, "failed", failure),
      sessionId: input.sessionId,
      text: "",
      textTruncated: false,
      exitCode: null,
      signal: null,
      error,
      failure,
      cleanupConfirmed: true,
    }),
    cancel: () => undefined,
    extension: inactiveCodexExtension(),
  };
}
