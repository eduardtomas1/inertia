import type { PosixCleanupFailureReason } from "../posix-cleanup-diagnostics";
import type { AgentApprovalDecision } from "./interactions";
import type { AgentHarnessRun, SubagentBackgroundResult, SubagentStopOutcome } from "./agent-harness";
import type { AgentHarnessRegistry } from "./agent-harness-registry";
import { PROVIDER_CAPABILITY_IDS, providerCapabilityManifest, type ProviderCapabilityId } from "./capability-manifest";
import { validateProviderRunInput } from "./adapters";
import { PROVIDER_INFO } from "./catalog";
import {
  hasConsistentProviderTerminalOutcome,
  hasExactProviderRunIdentity,
  isIsolatedProviderConversationId,
  ProviderRunRefusedError,
  ProviderRuntimeError,
  providerRunIdentity,
  providerRunTerminal,
  providerTerminalOutcome,
  type ProviderBackendLaunchOptions,
  type ProviderCompactionResult,
  type ProviderEvent,
  type ProviderGoalMutation,
  type ProviderGoalSnapshot,
  type ProviderId,
  type ProviderManagerOptions,
  type ProviderRunCallbacks,
  type ProviderRunIdentity,
  type ProviderRunInput,
  type ProviderRunResult,
  type ProviderRuntimeErrorCode,
  ProviderSteerDeliveryUnknownError,
  type ProviderSteerInput,
} from "./contracts";
import { createProviderEmitter, providerCallbacksFromHarness, type ProviderEmitter } from "./emitter";
import { routedFreshSessionFallback, startHarnessWithFreshSessionFallback } from "./fresh-session-fallback";
import { withRunImageCapability } from "./host-tool-exposure";
import type { ProviderMetadataCache } from "./metadata";
import { ProviderInstallationAdmissionError } from "./installation-lease";
import {
  PROVIDER_SHUTDOWN_RESERVE_MS,
  PROVIDER_SHUTDOWN_STOP_GRACE_MS,
  ProviderRunCleanupLedger,
  boundedCleanupConfirmation,
} from "./run-cleanup-settlement";
import {
  forceCancelHarness,
  isPreSpawnHarnessRefusal,
  providerAdmissionRefusal,
  runStopLadder,
  type OwnedProviderStopResult,
} from "./run-stop-ladder";
import { providerChildEnvironment } from "../environment";
import { providerNativeBackendProfile } from "../../shared/model-routing";
import { PROVIDER_MAINTENANCE_RECOVERY_MESSAGE } from "../../shared/provider-maintenance";
import { PROVIDER_COMPACTION_OPERATION_TIMEOUT_MS } from "../../shared/runtime-command-timeouts";

export type { OwnedProviderStopResult } from "./run-stop-ladder";

interface ProviderRunInstallationUse {
  release(): boolean;
  quarantine(reason: string): void;
  liftQuarantine?(): void;
}

interface ActiveRun {
  result: Promise<ProviderRunResult>;
  lifecycleSettlement: Promise<void>;
  resolveLifecycleSettlement: () => void;
  harnessRun: AgentHarnessRun | null;
  harnessStartInvoked: boolean;
  startFailed: boolean;
  launchAbort: AbortController;
  markPendingCancellation: () => void;
  runId: string;
  turnId: string;
  input: ProviderRunInput;
  negotiatedCapabilities: Set<ProviderCapabilityId>;
  capabilityAvailable(capabilityId: ProviderCapabilityId): boolean;
  installationUse: ProviderRunInstallationUse;
  installationQuarantined: boolean;
  processCleanupConfirmed: boolean;
  cancelRequested: boolean;
  settled: boolean;
  cleanupDetached: boolean;
  cleanupReason?: PosixCleanupFailureReason;
  detach: () => boolean;
  detachUnconfirmed: () => void;
  quarantine: (reason: string) => void;
  stopLadder: Promise<OwnedProviderStopResult> | null;
  escalateStop: (() => void) | null;
  hardKillTimer?: NodeJS.Timeout;
  shutdownTimers: NodeJS.Timeout[];
}

interface ProviderRunCoordinatorOptions {
  cursorSdk?: ProviderManagerOptions["cursorSdk"];
  cancelGraceMs: number;
  harnessRegistry: AgentHarnessRegistry;
  metadataCache: ProviderMetadataCache;
  resolveBackendLaunchOptions:
    | ProviderManagerOptions["resolveBackendLaunchOptions"];
  conversationProviderGate?: ProviderManagerOptions["conversationProviderGate"];
  commandFor(providerId: ProviderId): string;
  commandForRun?(input: ProviderRunInput): string;
  resolvedCommandFor(providerId: ProviderId): string | undefined;
  rememberResolvedCommand(providerId: ProviderId, executable: string): void;
  learnSessionCommands?(identity: import("./provider-command-catalog").ProviderCommandRunIdentity, commands: readonly import("../../shared/contracts").ProviderSlashCommand[]): void;
  processEnvironment(): NodeJS.ProcessEnv | undefined;
  /** True while this provider's capability evidence is untrusted (#336). */
  evidenceUncertain?(providerId: ProviderId): boolean;
  installationState?(providerId: ProviderId): "current" | "changed" | "unverified";
  recoveryPending?(providerId: ProviderId): boolean;
  capabilityAvailable(
    input: ProviderRunInput,
    capabilityId: ProviderCapabilityId,
    configured?: readonly ProviderCapabilityId[],
    negotiated?: readonly ProviderCapabilityId[],
  ): boolean;
  capabilityAdmissible(
    input: ProviderRunInput,
    capabilityId: ProviderCapabilityId,
    configured?: readonly ProviderCapabilityId[],
  ): boolean;
  acquireInstallationUse(
    input: ProviderRunInput,
    executable: string,
  ): ProviderRunInstallationUse;
  onCleanupUnconfirmed?(
    identity: ProviderRunIdentity,
    cleanupReason?: PosixCleanupFailureReason,
  ): void;
  onCleanupConfirmedLate?(identity: ProviderRunIdentity): void;
  onQuarantinedRunSettled?(providerId: ProviderId): void;
  forceStopBudgetMs?: number;
}

const MAX_REFUSED_OWNERS_PER_CONVERSATION = 64;
const MAX_REFUSED_OWNERS = 1_024;

function runOwnerKey(identity: { runId: string; turnId: string }): string {
  return JSON.stringify([identity.runId, identity.turnId]);
}

function capabilitiesForEvent(
  event: ProviderEvent,
): readonly ProviderCapabilityId[] {
  switch (event.type) {
    case "text":
    case "text-snapshot":
    case "text-boundary":
      return ["text-streaming"];
    case "activity":
      return event.kind === "tool" || event.kind === "command"
        ? ["tool-activity"]
        : event.kind === "reasoning"
          ? ["reasoning"]
          : [];
    case "approval":
    case "approval-resolved":
      return ["approvals"];
    case "input":
    case "input-resolved":
      return ["structured-input"];
    case "plan":
      return ["plans"];
    case "goal-updated":
    case "goal-cleared":
      return ["goals"];
    case "reasoning-summary":
      return ["reasoning"];
    case "usage":
      return ["usage-tokens"];
    case "subagent":
      return ["subagent-create"];
    case "session":
    case "native-boundary":
      return ["native-session-id"];
    case "metadata":
      return [
        ...(event.metadata.models ? ["model-discovery" as const] : []),
        ...(event.metadata.rateLimits ? ["rate-limits" as const] : []),
      ];
    default:
      return [];
  }
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof value === "object"
    && value !== null
    && "then" in value
    && typeof (value as { then?: unknown }).then === "function";
}

type RunIdentity = { runId: string; turnId: string };

/**
 * Owns the exact provider-run tuple from admission through terminal process
 * cleanup. ProviderManager retains discovery and installation policy while
 * this coordinator keeps all run-state transitions in one bounded component.
 */
export class ProviderRunCoordinator {
  private readonly activeRuns = new Map<string, ActiveRun>();
  /**
   * Bounded exact-owner receipts close the race where a provider result
   * confirms cleanup and removes its active entry immediately before the
   * lifecycle owner asks stopOwned() for the same barrier.
   */
  private readonly cleanupReceipts: ProviderRunCleanupLedger;
  private readonly refusalReceipts = new Map<string, Set<string>>();
  private refusalReceiptCount = 0;
  private shutdownDeadlineAt: number | null = null;

  constructor(private readonly options: ProviderRunCoordinatorOptions) {
    this.cleanupReceipts = new ProviderRunCleanupLedger(
      (identity, cleanupReason) => options.onCleanupUnconfirmed?.(identity, cleanupReason),
      (identity) => options.onCleanupConfirmedLate?.(identity),
    );
  }

  isRunning(conversationId: string): boolean {
    return this.activeRuns.has(conversationId);
  }

  ownsRun(
    conversationId: string,
    identity: { runId: string; turnId: string },
  ): boolean {
    const active = this.activeRuns.get(conversationId);
    return Boolean(
      active
      && !active.settled
      && active.runId === identity.runId
      && active.turnId === identity.turnId,
    );
  }

  activeConversationIds(): string[] {
    return [...this.activeRuns.keys()];
  }

  private requiredCapabilitiesFor(runInput: ProviderRunInput, hostTools: boolean): ProviderCapabilityId[] {
    return [
      ...(runInput.backendProfile.source === "custom" && runInput.harnessId === "codex-app-server"
        ? ["provider-native-tools" as const] : []),
      ...(providerCapabilityManifest(runInput.harnessId) ? ["text-streaming" as const] : []),
      ...(runInput.interactionMode === "plan" && runInput.readOnlyProfile !== "watcher" ? ["plans" as const] : []),
      ...(runInput.reasoningEffort || runInput.modelSelection.reasoningEffort ? ["reasoning" as const] : []),
      ...(runInput.sessionId ? ["session-resume" as const] : []),
      ...(runInput.imagePaths?.length ? ["images" as const] : []),
      ...(runInput.goalStart ? ["goals" as const] : []),
      ...(runInput.supportedFastMode !== undefined ? ["performance-modes" as const] : []),
      ...(runInput.operation?.kind === "compact" ? ["compaction" as const] : []),
      ...(runInput.skills?.length ? ["provider-native-tools" as const] : []),
      ...(hostTools ? ["host-tool-bridge" as const] : []),
    ];
  }

  admissionProblem(input: ProviderRunInput): string | null {
    try {
      const conversationId = validateProviderRunInput(input);
      if (this.activeRuns.has(conversationId)) return "This conversation already has an active provider run.";
    } catch (error) {
      if (error instanceof ProviderRuntimeError) return error.message;
      throw error;
    }
    if (this.options.recoveryPending?.(input.providerId)) return PROVIDER_MAINTENANCE_RECOVERY_MESSAGE;
    return this.capabilityProblem(input, this.requiredCapabilitiesFor(input, false));
  }

  private capabilityProblem(input: ProviderRunInput, requiredCapabilities: ProviderCapabilityId[]): string | null {
    const { providerId } = input;
    const unavailable = requiredCapabilities.find((capabilityId) =>
      !this.options.capabilityAdmissible(
        input,
        capabilityId,
        capabilityId === "host-tool-bridge" ? [capabilityId] : [],
      ));
    if (!unavailable) return null;
    return this.options.evidenceUncertain?.(providerId)
      ? `${PROVIDER_INFO[providerId].name} is paused because Inertia could not confirm that an earlier ${PROVIDER_INFO[providerId].name} process was cleaned up. Open Settings > Agents and choose Refresh all providers to recover.`
      : providerAdmissionRefusal(
        PROVIDER_INFO[providerId].name,
        this.options.installationState?.(providerId) ?? "current",
        unavailable,
      );
  }

  run(
    input: ProviderRunInput,
    callbacks: ProviderRunCallbacks = {},
  ): Promise<ProviderRunResult> {
    let conversationId: string;
    try {
      conversationId = validateProviderRunInput(input);
    } catch (error) {
      if (error instanceof ProviderRuntimeError) {
        this.refuse(providerRunIdentity(input), error.code, error.message);
      }
      throw error;
    }
    if (this.activeRuns.has(conversationId)) {
      this.refuse(
        providerRunIdentity(input),
        "already_running",
        "This conversation already has an active provider run.",
      );
    }
    const expectedIdentity = providerRunIdentity(input);
    if (input.toolPolicy === "none" && (callbacks.hostTools || callbacks.historyInjection || callbacks.freshSessionFallback)) {
      this.refuse(expectedIdentity, "invalid_input", "Isolated reviews cannot use host tools or session history.");
    }
    if (this.options.recoveryPending?.(input.providerId)) {
      this.refuse(
        expectedIdentity,
        "invalid_input",
        PROVIDER_MAINTENANCE_RECOVERY_MESSAGE,
      );
    }
    if (!isIsolatedProviderConversationId(conversationId)) {
      try {
        this.options.conversationProviderGate?.(conversationId, input.providerId);
      } catch (error) {
        this.refuse(
          expectedIdentity,
          "invalid_input",
          error instanceof Error ? error.message : "This chat cannot use this provider.",
        );
      }
    }
    if (
      input.backendProfile.source === "custom"
      && (
        input.modelSelection.modelId === "provider-default"
        || input.model !== input.modelSelection.modelId
      )
    ) {
      this.refuse(
        expectedIdentity,
        "invalid_input",
        "The custom backend run does not match the exact probed model identity.",
      );
    }
    const providerId = input.providerId;
    const runId = input.runId;
    const turnId = input.turnId;
    let requiredCapabilities = this.requiredCapabilitiesFor(input, Boolean(callbacks.hostTools));
    const problem = this.capabilityProblem(input, requiredCapabilities);
    if (problem) this.refuse(expectedIdentity, "invalid_input", problem);
    // Capability evidence is scoped to this exact run (#336). What was attested
    // when the run was admitted stays attested for its lifetime, so a later
    // cleanup doubt from another operation cannot turn this healthy run's
    // native events into protocol violations. Negotiated capabilities still
    // require this run's own negotiation.
    const admittedCapabilities = new Map<
      ProviderCapabilityId,
      "available" | "negotiable"
    >();
    for (const capabilityId of PROVIDER_CAPABILITY_IDS) {
      const configured = capabilityId === "host-tool-bridge"
        ? [capabilityId]
        : [];
      if (this.options.capabilityAvailable(input, capabilityId, configured, [])) {
        admittedCapabilities.set(capabilityId, "available");
      } else if (
        this.options.capabilityAdmissible(input, capabilityId, configured)
      ) {
        admittedCapabilities.set(capabilityId, "negotiable");
      }
    }
    const runCapabilityAvailable = (
      capabilityId: ProviderCapabilityId,
      negotiated: readonly ProviderCapabilityId[],
      configured: readonly ProviderCapabilityId[] = [],
    ): boolean => {
      const admitted = admittedCapabilities.get(capabilityId);
      return admitted === "available"
        || (admitted === "negotiable" && negotiated.includes(capabilityId))
        || this.options.capabilityAvailable(
          input,
          capabilityId,
          configured,
          negotiated,
        );
    };
    const executable = this.options.commandForRun?.(input) ?? this.options.commandFor(providerId);
    const nativeProfile = providerNativeBackendProfile(providerId);
    const ownsLegacyProviderMetadata = input.harnessId !== "cursor-sdk" && input.backendProfile.id === nativeProfile.id
      && input.backendProfile.configurationRevision === nativeProfile.configurationRevision;
    const runMetadataScope = this.options.metadataCache.scopeForSelection(
      input.modelSelection,
      input.backendProfile,
      executable,
    );
    const learnMetadataFromEvent = (event: ProviderEvent): void => {
      if (event.type !== "metadata") return;
      if (event.metadata.commands && !isIsolatedProviderConversationId(conversationId)) {
        this.options.learnSessionCommands?.({ conversationId, providerId, cwd: input.cwd }, event.metadata.commands);
      }
      if (event.metadata.models || event.metadata.rateLimits) {
        this.options.metadataCache.learnScoped(runMetadataScope, event.metadata, event.source, { merge: !event.complete });
        if (ownsLegacyProviderMetadata) {
          this.options.metadataCache.learn(
            event.providerId,
            this.options.resolvedCommandFor(event.providerId) ?? this.options.commandFor(event.providerId),
            event.metadata,
            event.source,
            { merge: !event.complete },
          );
        }
      }
    };
    const wrapOnEvent = (forward?: (event: ProviderEvent) => void) => (event: ProviderEvent): void => {
      learnMetadataFromEvent(event);
      forward?.(event);
    };
    const managerCallbacks: ProviderRunCallbacks = {
      ...callbacks,
      onEvent: wrapOnEvent(callbacks.onEvent),
    };
    let active!: ActiveRun;
    let protocolViolation: ProviderRuntimeError | null = null;
    const compatibilityEmitter = createProviderEmitter(
      providerId,
      conversationId,
      managerCallbacks,
      runId,
      turnId,
      {
        accept: (event) => {
          const negotiated = [...active.negotiatedCapabilities];
          return capabilitiesForEvent(event).every((capabilityId) =>
            runCapabilityAvailable(capabilityId, negotiated));
        },
        reject: (event) => {
          // Provider metadata (model lists, quota windows) is advisory. An
          // unattested field is dropped instead of failing a healthy turn.
          if (event.type === "metadata") return;
          const negotiated = [...active.negotiatedCapabilities];
          const capabilityId = capabilitiesForEvent(event).find((candidate) =>
            !runCapabilityAvailable(candidate, negotiated));
          if (!capabilityId) return;
          protocolViolation ??= new ProviderRuntimeError(
            "invalid_input",
            `Provider protocol violation: '${capabilityId}' is not attested for this installation.`,
          );
          if (active) {
            active.cancelRequested = true;
            compatibilityEmitter.close();
            this.cancelStartedHarness(active);
          }
        },
      },
    );
    let currentEmitter: ProviderEmitter = compatibilityEmitter;
    const harness = this.options.harnessRegistry.resolve(input);
    const baseEnvironment = providerChildEnvironment(
      providerId,
      this.options.processEnvironment() ?? process.env,
    );
    let launchOptions: ProviderBackendLaunchOptions = {
      environment: baseEnvironment,
    };
    let launchDisposed = false;
    let launchReleased = false;
    const releaseLaunch = (): void => {
      if (launchReleased) return;
      launchReleased = true;
      try {
        launchOptions.releaseAfterStart?.();
      } catch {
        // Clearing the resolver-owned copy is best effort and idempotent.
      }
    };
    const disposeLaunch = (): void => {
      if (launchDisposed) return;
      launchDisposed = true;
      try {
        launchOptions.dispose?.();
      } catch {
        // Cleanup is best effort and must never mask the provider result.
      }
    };
    let installationUse: ProviderRunInstallationUse;
    try {
      installationUse = this.options.acquireInstallationUse(input, executable);
    } catch (error) {
      // Maintenance can claim the installation after a turn was queued. Its
      // explicit refusal happens before launch preparation or harness.start(),
      // so this exact turn owns no provider process requiring cleanup. Keep
      // unexpected authority failures fail-closed as before.
      if (error instanceof ProviderInstallationAdmissionError) {
        this.refuse(expectedIdentity, "invalid_input", error.message);
      }
      throw error;
    }
    if (!this.options.resolvedCommandFor(providerId)) {
      this.options.rememberResolvedCommand(providerId, executable);
    }
    const releaseInstallation = (): boolean => {
      if (!active.installationQuarantined) return active.installationUse.release();
      active.installationUse.liftQuarantine?.();
      this.options.onQuarantinedRunSettled?.(providerId);
      return true;
    };
    const finishActive = (): void => {
      active.settled = true;
      active.launchAbort.abort();
      compatibilityEmitter.close();
      disposeLaunch();
      if (active.hardKillTimer) clearTimeout(active.hardKillTimer);
      for (const timer of active.shutdownTimers) clearTimeout(timer);
      if (this.activeRuns.get(conversationId) === active) {
        this.activeRuns.delete(conversationId);
      }
    };
    const settle = (): boolean => {
      if (active.settled) return true;
      if (
        !active.processCleanupConfirmed
        || !releaseInstallation()
      ) {
        active.cancelRequested = true;
        compatibilityEmitter.close();
        active.installationQuarantined = true;
        active.installationUse.quarantine(
          "provider-run-installation-release-mismatch",
        );
        return false;
      }
      finishActive();
      this.cleanupReceipts.confirmed(expectedIdentity);
      active.resolveLifecycleSettlement();
      return true;
    };
    const detachUnconfirmed = (): void => {
      if (active.settled) return;
      active.quarantine("provider-run-force-detached");
      finishActive();
      active.cleanupDetached = true;
      active.installationUse.liftQuarantine?.();
      this.cleanupReceipts.detached(expectedIdentity, active.cleanupReason);
      active.resolveLifecycleSettlement();
    };
    const settleLateCleanup = (
      confirmation: Promise<boolean> | undefined,
    ): void => {
      void boundedCleanupConfirmation(confirmation).then((confirmed) => {
        if (active.settled) {
          if (confirmed && active.cleanupDetached) {
            this.cleanupReceipts.lateConfirmed(expectedIdentity);
          }
          return;
        }
        if (confirmed) {
          active.processCleanupConfirmed = true;
          if (settle()) return;
        }
        detachUnconfirmed();
      });
    };
    const cancelledBeforeStart = (): ProviderRunResult => {
      compatibilityEmitter.status("cancelled");
      return {
        ...providerRunTerminal(input, "cancelled"),
        text: "",
        textTruncated: false,
        exitCode: null,
        signal: null,
        cleanupConfirmed: true,
      };
    };
    const startHarness = (
      resolvedLaunchOptions: ProviderBackendLaunchOptions,
    ): Promise<ProviderRunResult> => {
      launchOptions = resolvedLaunchOptions;
      if (active.cancelRequested || active.settled) {
        releaseLaunch();
        disposeLaunch();
        return Promise.resolve(cancelledBeforeStart());
      }
      const observeCapability: NonNullable<Parameters<typeof providerCallbacksFromHarness>[1]> = (observation) => {
        if (active.settled || active.cancelRequested) return;
        if (!observation.available) {
          active.negotiatedCapabilities.delete(observation.capabilityId);
          return;
        }
        const candidate = new Set(active.negotiatedCapabilities);
        candidate.add(observation.capabilityId);
        if (!runCapabilityAvailable(
          observation.capabilityId,
          [...candidate],
        )) {
          protocolViolation ??= new ProviderRuntimeError(
            "invalid_input",
            `Provider protocol violation: '${observation.capabilityId}' cannot be negotiated for this installation.`,
          );
          active.cancelRequested = true;
          compatibilityEmitter.close();
          this.cancelStartedHarness(active);
          return;
        }
        active.negotiatedCapabilities.add(observation.capabilityId);
      };
      let harnessRun: AgentHarnessRun;
      try {
        if (input.backendProfile.source === "custom") {
          const selectedModelId = input.modelSelection.modelId;
          const launchedModelId = launchOptions.modelArgument === undefined
            ? input.model
            : launchOptions.modelArgument ?? undefined;
          const launchIdentity = launchOptions.modelArgumentIdentity
            ?? launchedModelId;
          if (launchIdentity !== selectedModelId) {
            throw new ProviderRuntimeError(
              "invalid_input",
              "The custom backend run does not match the exact probed model identity.",
            );
          }
        }
        if (
          launchOptions.harnessConfiguration?.kind === "codex-responses"
          && harness.id !== "codex-app-server"
        ) {
          throw new ProviderRuntimeError(
            "invalid_input",
            "Codex backend configuration was supplied to a different harness.",
          );
        }
        if (
          launchOptions.harnessConfiguration?.kind === "claude-messages"
          && harness.id !== "claude-agent-sdk"
        ) {
          throw new ProviderRuntimeError(
            "invalid_input",
            "Claude backend configuration was supplied to a different harness.",
          );
        }
        const launchInput = launchOptions.modelArgument === undefined
          ? input
          : {
              ...input,
              model: launchOptions.modelArgument ?? undefined,
            };
        active.harnessStartInvoked = true;
        // Offered only where a successful negotiation would make `history-injection` available to this run.
        const historyInjectionAdmitted = () => runCapabilityAvailable("history-injection", ["history-injection"]);
        const tools = callbacks.hostTools;
        harnessRun = startHarnessWithFreshSessionFallback(harness, {
          input: launchInput,
          cursorSdk: this.options.cursorSdk,
          ...(input.nativeContinuation ? { nativeContinuation: input.nativeContinuation } : {}),
          executable,
          // The harness owns this copy for the lifetime of its child process.
          // The resolver-owned source is scrubbed immediately below.
          environment: { ...launchOptions.environment },
          installationVersion:
            this.options.metadataCache.nativeScope(providerId).version ?? null,
          providerNativeToolsAvailable: input.toolPolicy !== "none" && this.options.capabilityAvailable(
            input,
            "provider-native-tools",
          ),
          ...(launchOptions.harnessConfiguration
            ? { harnessConfiguration: launchOptions.harnessConfiguration }
            : {}),
          callbacks: providerCallbacksFromHarness(compatibilityEmitter, observeCapability),
          ...(callbacks.onSteerRead ? { onSteerRead: callbacks.onSteerRead } : {}),
          ...(tools ? { hostTools: withRunImageCapability(tools, () => active.capabilityAvailable("images")) } : {}),
          ...(callbacks.historyInjection && historyInjectionAdmitted() ? { historyInjection: callbacks.historyInjection } : {}),
        }, routedFreshSessionFallback(callbacks.freshSessionFallback, (onEvent) => {
          // Capability evidence belongs to one harness process; the replacement observes its own and,
          // opening a fresh session, owes no session-resume evidence.
          active.negotiatedCapabilities.clear();
          const { sessionId: _resumedSession, ...replacementInput } = input;
          requiredCapabilities = this.requiredCapabilitiesFor(replacementInput, Boolean(callbacks.hostTools));
          currentEmitter = compatibilityEmitter.rebind(wrapOnEvent(onEvent));
          return providerCallbacksFromHarness(currentEmitter, observeCapability);
        }, historyInjectionAdmitted));
      } finally {
        releaseLaunch();
      }
      active.harnessRun = harnessRun;
      if (harnessRun.harnessId !== harness.id || harnessRun.providerId !== providerId) {
        active.quarantine("provider-run-harness-owner-mismatch");
        this.cancelStartedHarness(active);
        disposeLaunch();
        settleLateCleanup(
          harnessRun.result.then(
            (value) =>
              value.cleanupConfirmed
              && hasExactProviderRunIdentity(value, input)
              && hasConsistentProviderTerminalOutcome(value),
            () => false,
          ),
        );
        throw new ProviderRuntimeError(
          "lifecycle_corruption",
          `Agent harness '${harness.id}' returned a mismatched run owner.`,
        );
      }
      if (protocolViolation) this.cancelStartedHarness(active);
      if (active.cancelRequested) {
        this.cancelStartedHarness(active);
      } else {
        try {
          callbacks.onStarted?.();
        } catch {
          // Start acknowledgement observers cannot invalidate an owned run.
        }
      }
      return harnessRun.result;
    };

    const launchAbort = new AbortController();
    let resolveLifecycleSettlement!: () => void;
    const lifecycleSettlement = new Promise<void>((resolve) => {
      resolveLifecycleSettlement = resolve;
    });
    active = {
      result: Promise.resolve(null as never),
      lifecycleSettlement,
      resolveLifecycleSettlement,
      harnessRun: null,
      harnessStartInvoked: false,
      startFailed: false,
      launchAbort,
      markPendingCancellation: () => currentEmitter.status("cancelling"),
      runId,
      turnId,
      input,
      negotiatedCapabilities: new Set(),
      capabilityAvailable: (capabilityId) => runCapabilityAvailable(
        capabilityId, [...active.negotiatedCapabilities],
      ),
      installationUse,
      installationQuarantined: false,
      processCleanupConfirmed: false,
      cancelRequested: false,
      settled: false,
      cleanupDetached: false,
      detach: settle,
      detachUnconfirmed,
      quarantine: (reason) => {
        if (active.settled) return;
        active.cancelRequested = true;
        compatibilityEmitter.close();
        active.installationQuarantined = true;
        active.installationUse.quarantine(reason);
      },
      stopLadder: null,
      escalateStop: null,
      shutdownTimers: [],
    };
    this.activeRuns.set(conversationId, active);
    this.cleanupReceipts.forget(conversationId);
    this.consumeRefusal(conversationId, active);

    let launched: Promise<ProviderRunResult>;
    try {
      const resolved = this.options.resolveBackendLaunchOptions?.(
        input,
        baseEnvironment,
        { signal: launchAbort.signal },
      ) ?? launchOptions;
      launched = isPromiseLike(resolved)
        ? Promise.resolve(resolved).then(
            startHarness,
            (error: unknown) => {
              if (active.cancelRequested) return cancelledBeforeStart();
              throw error;
            },
          )
        : startHarness(resolved);
    } catch (error) {
      if (
        !active.harnessStartInvoked
        || (!active.harnessRun && isPreSpawnHarnessRefusal(error))
      ) {
        active.processCleanupConfirmed = true;
        settle();
      } else if (!active.harnessRun) {
        active.startFailed = true;
        active.quarantine("provider-run-start-terminal-outcome-unavailable");
      } else if (!active.installationQuarantined) {
        active.quarantine("provider-run-start-terminal-outcome-unavailable");
      }
      throw error;
    }
    const result = launched.then(
      (value) => {
        if (active.cleanupDetached) {
          this.cleanupReceipts.observeLateCleanup(
            expectedIdentity,
            value.cleanupConfirmed
              && hasExactProviderRunIdentity(value, expectedIdentity)
              ? Promise.resolve(true)
              : value.cleanupConfirmation,
          );
          return value;
        }
        if (
          !hasExactProviderRunIdentity(value, expectedIdentity)
          || !hasConsistentProviderTerminalOutcome(value)
        ) {
          // A terminal promise with a different owner cannot prove anything
          // about this run. Keep the admission occupied, close callbacks, and
          // attempt bounded cleanup of the exact harness we actually started.
          active.quarantine("provider-run-terminal-owner-mismatch");
          this.cancelStartedHarness(active);
          throw new ProviderRuntimeError(
            "lifecycle_corruption",
            "The provider returned a terminal result for a different run owner.",
          );
        }
        if (value.status === "completed") {
          const negotiated = [...active.negotiatedCapabilities];
          const missingRequiredObservation = requiredCapabilities.find(
            (capabilityId) => !runCapabilityAvailable(
              capabilityId,
              negotiated,
              capabilityId === "host-tool-bridge" ? [capabilityId] : [],
            ),
          );
          if (missingRequiredObservation) {
            protocolViolation ??= new ProviderRuntimeError(
              "invalid_input",
              `Provider protocol violation: '${missingRequiredObservation}' completed without exact-run capability evidence.`,
            );
          }
        }
        if (!value.cleanupConfirmed) {
          active.cleanupReason = value.cleanupReason;
          active.quarantine("provider-run-cleanup-unconfirmed");
          if (active.hardKillTimer) clearTimeout(active.hardKillTimer);
          settleLateCleanup(value.cleanupConfirmation);
        } else {
          active.processCleanupConfirmed = true;
          if (!settle()) {
            throw new ProviderRuntimeError(
              "lifecycle_corruption",
              "The provider result could not release exact installation authority.",
            );
          }
        }
        if (protocolViolation) throw protocolViolation;
        return value;
      },
      (error: unknown) => {
        if (active.settled || active.cleanupDetached) throw error;
        if (
          !active.harnessStartInvoked
          || (!active.harnessRun && isPreSpawnHarnessRefusal(error))
        ) {
          active.processCleanupConfirmed = true;
          settle();
        } else if (!active.harnessRun) {
          active.startFailed = true;
          active.quarantine("provider-run-start-terminal-outcome-unavailable");
          if (active.stopLadder) active.detachUnconfirmed();
        } else if (!active.installationQuarantined) {
          active.quarantine("provider-run-terminal-outcome-unavailable");
          this.cancelStartedHarness(active);
        }
        throw error;
      },
    );
    active.result = result;
    return result;
  }

  compact(
    input: ProviderRunInput,
    instruction?: string,
    callbacks: ProviderRunCallbacks = {},
  ): Promise<ProviderCompactionResult> {
    const operationInput: ProviderRunInput = {
      ...input,
      prompt: "/compact",
      // Compaction is a non-durable control operation with an authoritative
      // caller-allocated correlation turn, never a user-tool execution turn.
      access: "supervised",
      operation: {
        kind: "compact",
        ...(instruction ? { instruction } : {}),
      },
    };
    const instructionForwarded = operationInput.providerId === "claude"
      && instruction !== undefined;
    let interactionError: string | undefined;
    const rejectInteractiveCompaction = (
      interaction: "approval" | "input",
    ): void => {
      if (interactionError) return;
      interactionError = `Provider compaction requested interactive ${interaction} that a non-durable control operation cannot answer.`;
      this.cancel(input.conversationId);
    };
    const providerResult = this.run(operationInput, {
      ...callbacks,
      onApproval: () => rejectInteractiveCompaction("approval"),
      onInput: () => rejectInteractiveCompaction("input"),
    });
    const timer = setTimeout(() => {
      this.cancel(input.conversationId);
    }, PROVIDER_COMPACTION_OPERATION_TIMEOUT_MS);
    timer.unref();
    return providerResult.then((result) => {
      const requestedSessionId = operationInput.sessionId!;
      const sessionError = result.sessionId === requestedSessionId
        ? undefined
        : "The provider did not confirm compaction of the exact selected session.";
      const operationError = interactionError ?? sessionError;
      const status = operationError ? "failed" as const : result.status;
      const error = operationError ?? result.error;
      const message = status !== "completed"
        ? error ?? "The provider could not compact this chat."
        : instruction && !instructionForwarded
          ? `${PROVIDER_INFO[result.providerId].name} compacted the context, but does not accept a focus instruction through this integration, so the instruction was not forwarded.`
          : instructionForwarded
            ? "Context compacted with the focus instruction."
            : "Context compacted.";
      return {
        providerId: result.providerId,
        conversationId: result.conversationId,
        runId: result.runId,
        turnId: result.turnId,
        status,
        terminalReason: status === result.status
          ? result.terminalReason
          : providerTerminalOutcome(status),
        instructionForwarded,
        message,
        ...(error ? { error } : {}),
        ...(result.sessionInstructionApplied === false ? { sessionInstructionApplied: false as const } : {}),
        cleanupConfirmed: result.cleanupConfirmed,
      };
    }).finally(() => clearTimeout(timer));
  }

  cancel(conversationId: string): boolean {
    const active = this.activeRuns.get(conversationId);
    if (!active || active.settled || active.cancelRequested) return false;
    active.cancelRequested = true;
    if (!active.harnessRun) {
      active.markPendingCancellation();
      active.launchAbort.abort();
      return true;
    }
    this.cancelStartedHarness(active);
    return true;
  }

  async steer(
    conversationId: string,
    input: ProviderSteerInput,
    identity: { runId: string; turnId: string },
  ): Promise<boolean> {
    const active = this.activeRuns.get(conversationId);
    if (
      !active
      || active.settled
      || active.cancelRequested
      || active.runId !== identity.runId
      || active.turnId !== identity.turnId
      || !active.capabilityAvailable("follow-up-steer")
    ) return false;
    const extension = active.harnessRun?.extension;
    const steer = extension && "steer" in extension
      ? extension.steer
      : undefined;
    if (!steer) return false;
    try {
      return await steer(input);
    } catch (error) {
      if (error instanceof ProviderSteerDeliveryUnknownError) throw error;
      return false;
    }
  }

  async setGoal(
    conversationId: string,
    input: ProviderGoalMutation,
    identity: { runId: string; turnId: string },
  ): Promise<ProviderGoalSnapshot | null> {
    const active = this.activeRuns.get(conversationId);
    if (
      !active
      || active.settled
      || active.cancelRequested
      || active.runId !== identity.runId
      || active.turnId !== identity.turnId
      || !active.capabilityAvailable("goals")
    ) return null;
    const extension = active.harnessRun?.extension;
    if (!extension || extension.kind !== "codex-app-server") return null;
    return await extension.setGoal(input);
  }

  async clearGoal(
    conversationId: string,
    identity: { runId: string; turnId: string },
  ): Promise<boolean | "superseded"> {
    const active = this.activeRuns.get(conversationId);
    if (
      !active
      || active.settled
      || active.cancelRequested
      || active.runId !== identity.runId
      || active.turnId !== identity.turnId
      || !active.capabilityAvailable("goals")
    ) return false;
    const extension = active.harnessRun?.extension;
    if (!extension || extension.kind !== "codex-app-server") return false;
    return await extension.clearGoal() ? true : "superseded";
  }

  async stopSubagent(conversationId: string, providerTaskId: string | null, identity: RunIdentity, providerToolUseId: string | null = null): Promise<SubagentStopOutcome> {
    const extension = this.subagentControlExtension(conversationId, identity);
    try {
      return extension && "stopSubagent" in extension && extension.stopSubagent
        ? await extension.stopSubagent(providerTaskId, providerToolUseId)
        : false;
    } catch {
      return false;
    }
  }

  async backgroundSubagent(conversationId: string, providerToolUseId: string, identity: RunIdentity): Promise<SubagentBackgroundResult> {
    const extension = this.subagentControlExtension(conversationId, identity);
    try {
      return extension && "backgroundSubagent" in extension && extension.backgroundSubagent
        ? await extension.backgroundSubagent(providerToolUseId)
        : { moved: false };
    } catch {
      return { moved: false };
    }
  }

  /** The live harness extension of exactly this run, while it accepts task controls. */
  private subagentControlExtension(conversationId: string, identity: RunIdentity) {
    const active = this.activeRuns.get(conversationId);
    return active && !active.settled && !active.cancelRequested
      && active.runId === identity.runId && active.turnId === identity.turnId
      && active.capabilityAvailable("subagent-stop")
      ? active.harnessRun?.extension
      : undefined;
  }

  /**
   * Stops one caller-owned provider run without allowing a malformed harness
   * result promise to wedge its owner forever.
   */
  async stopOwned(
    conversationId: string,
    identity: { runId: string; turnId: string },
    graceMs = this.options.cancelGraceMs,
    hooks?: { escalated?(): void },
  ): Promise<OwnedProviderStopResult> {
    const active = this.activeRuns.get(conversationId);
    if (!active || active.settled) {
      return this.cleanupReceipts.receipt(conversationId, identity)
        ?? (this.consumeRefusal(conversationId, identity) ? "settled" : "missing");
    }
    if (active.runId !== identity.runId || active.turnId !== identity.turnId) {
      if (this.consumeRefusal(conversationId, identity)) return "settled";
      active.quarantine("provider-run-stop-owner-mismatch");
      this.cancelStartedHarness(active);
      return "identity-mismatch";
    }
    if (active.processCleanupConfirmed) {
      if (!active.detach()) active.detachUnconfirmed();
      return this.settledStopResult(conversationId, active);
    }
    this.boundStopByShutdown(active);
    const stopGraceMs = this.shutdownDeadlineAt === null
      ? graceMs
      : Math.min(graceMs, PROVIDER_SHUTDOWN_STOP_GRACE_MS);
    if (stopGraceMs <= 0) active.escalateStop?.();
    active.stopLadder ??= runStopLadder({
      active,
      graceMs: stopGraceMs,
      forceStopBudgetMs: this.options.forceStopBudgetMs,
      cancel: () => { this.cancel(conversationId); },
      settledResult: () => this.settledStopResult(conversationId, active),
      hooks,
    });
    return await active.stopLadder;
  }

  private settledStopResult(
    conversationId: string,
    active: ActiveRun,
  ): OwnedProviderStopResult {
    return this.cleanupReceipts.receipt(conversationId, active)
      ?? (active.cleanupDetached ? "force-detached" : "settled");
  }

  private refuse(
    identity: ProviderRunIdentity,
    code: ProviderRuntimeErrorCode,
    message: string,
  ): never {
    const active = this.activeRuns.get(identity.conversationId);
    if (active?.runId === identity.runId && active.turnId === identity.turnId) {
      throw new ProviderRuntimeError(code, message);
    }
    throw new ProviderRunRefusedError(
      code,
      message,
      identity,
      this.rememberRefusal(identity),
    );
  }

  private rememberRefusal(identity: ProviderRunIdentity): boolean {
    const owners = this.refusalReceipts.get(identity.conversationId) ?? new Set<string>();
    const key = runOwnerKey(identity);
    if (owners.has(key)) return true;
    if (
      owners.size >= MAX_REFUSED_OWNERS_PER_CONVERSATION
      || this.refusalReceiptCount >= MAX_REFUSED_OWNERS
    ) return false;
    owners.add(key);
    this.refusalReceiptCount += 1;
    this.refusalReceipts.set(identity.conversationId, owners);
    return true;
  }

  private consumeRefusal(
    conversationId: string,
    identity: { runId: string; turnId: string },
  ): boolean {
    const owners = this.refusalReceipts.get(conversationId);
    if (!owners?.delete(runOwnerKey(identity))) return false;
    this.refusalReceiptCount -= 1;
    if (owners.size === 0) this.refusalReceipts.delete(conversationId);
    return true;
  }

  beginShutdown(deadlineAt: number): void {
    if (this.shutdownDeadlineAt !== null) return;
    this.shutdownDeadlineAt = deadlineAt;
    for (const active of this.activeRuns.values()) this.boundStopByShutdown(active);
  }

  private boundStopByShutdown(active: ActiveRun): void {
    if (this.shutdownDeadlineAt === null || active.shutdownTimers.length > 0) return;
    const detachInMs = Math.max(
      0,
      this.shutdownDeadlineAt - PROVIDER_SHUTDOWN_RESERVE_MS - Date.now(),
    );
    const escalate = setTimeout(
      () => active.escalateStop?.(),
      Math.min(PROVIDER_SHUTDOWN_STOP_GRACE_MS, detachInMs),
    );
    const detach = setTimeout(() => {
      if (active.settled) return;
      forceCancelHarness(active);
      active.detachUnconfirmed();
    }, detachInMs);
    escalate.unref();
    detach.unref();
    active.shutdownTimers = [escalate, detach];
  }

  async disposeAll(): Promise<boolean> {
    const active = [...this.activeRuns.entries()];
    const results = await Promise.allSettled(active.map(([conversationId, run]) =>
      this.stopOwned(
        conversationId,
        { runId: run.runId, turnId: run.turnId },
        undefined,
      )));
    return !results.some((result) => (
      result.status === "rejected"
      || result.value !== "settled"
    )) && this.activeRuns.size === 0 && this.cleanupReceipts.allConfirmed();
  }

  respondToApproval(
    conversationId: string,
    requestId: string,
    decision: AgentApprovalDecision,
    identity: { runId: string; turnId: string },
  ): boolean {
    const active = this.activeRuns.get(conversationId);
    if (!active || !active.harnessRun || active.settled || active.cancelRequested) return false;
    if (active.runId !== identity.runId || active.turnId !== identity.turnId) return false;
    if (!active.capabilityAvailable("approvals")) return false;
    const extension = active.harnessRun.extension;
    if (!("respondToApproval" in extension)) return false;
    return extension.respondToApproval(requestId, decision);
  }

  respondToInput(
    conversationId: string,
    requestId: string,
    answers: Record<string, string[]>,
    identity: { runId: string; turnId: string },
  ): boolean {
    const active = this.activeRuns.get(conversationId);
    if (!active || !active.harnessRun || active.settled || active.cancelRequested) return false;
    if (active.runId !== identity.runId || active.turnId !== identity.turnId) return false;
    if (!active.capabilityAvailable("structured-input")) return false;
    const extension = active.harnessRun.extension;
    if (!("respondToInput" in extension)) return false;
    return extension.respondToInput(requestId, answers);
  }

  private cancelStartedHarness(active: ActiveRun): void {
    const harnessRun = active.harnessRun;
    if (!harnessRun) return;
    try {
      harnessRun.cancel(false);
    } catch {
      // The provider may already have queued its terminal event.
    }
    active.hardKillTimer = setTimeout(() => {
      if (active.settled) return;
      try {
        harnessRun.cancel(true);
      } catch {
        // The process may have exited between the check and kill.
      }
    }, this.options.cancelGraceMs);
    active.hardKillTimer.unref();
  }
}
