import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  isAgentTurnTerminalStatus,
  type AgentTurn,
  ClientCommand,
  DuoLaunchStatus,
  ModelSelection,
  ProviderInfo,
} from "../../../shared/contracts";
import {
  providerIdForHarness,
  providerNativeModelSelection,
} from "../../../shared/model-routing";
import type { RuntimeStore } from "../../database";
import {
  getRepositoryStatus,
  GitError,
} from "../../git";
import type { CreatedDuoConversations } from "../../persistence/duo-conversation-creation";
import type { NewConversationOptions } from "../../persistence/types";
import type { ProviderManager } from "../../providers";
import { normalizeIdentityPath } from "../../project-identity";
import { RuntimeRequestError } from "../../runtime-errors";
import type { BackendProfileController } from "../backends/backend-profile-controller";
import type { TurnController } from "../turns/turn-controller";
import type { WorkspaceRunController } from "../workspace-run-controller";
import { hostToolDigest } from "../host-tool-digest";
import type { WorktreeSetupService } from "../worktree-setup-service";
import {
  type PinnedWorktreeSourceIdentity,
  pinWorktreeSourceIdentity,
  verifyWorktreeSourceIdentity,
  withWorktreeSourceReservations,
} from "../worktree-source-identity";
import { buildDuoComparisonInput } from "./duo-comparison-brief";
import {
  DuoSetupMismatchError, duoSetupState, duoTeamDigest, preparedDuoLaunch, resumeDuoSetup,
  verifyDuoAdmission, verifyDuoSelection,
  type DuoSetupReceipt, type PreparedDuoLaunch,
} from "./duo-setup-recovery";
import { canReconcileDuoConversationDeletion } from "./duo-deletion-preflight";
import {
  JUDGE_CHECKOUT_BUSY_NOTICE,
  JudgeRetrySchedule,
  reserveJudgeCheckout,
} from "./duo-comparison-admission";
import {
  comparisonReleasableOnDeletion,
  reconcileDuoDeletionLaunches,
  reconcileInactiveDuoLaunchTurns,
} from "./duo-inactive-recovery";
import {
  causeSentence,
  judgeTurnFailureCause,
  publicDuoLaunchStatus as publicStatus,
} from "./duo-launch-status";
import {
  cleanupFailureMessage,
  cleanupUnadoptedOwnedWorktree,
  defaultDuoWorktreeOperations,
  duoLaunchErrorMessage as errorMessage,
  type DuoWorktreeOperations,
} from "./duo-worktree-recovery";
import { runDatabaseWrite, type DatabaseWriteRunner } from "../database-write-gate";

export { reconcileInterruptedDuoLaunches } from "./duo-worktree-recovery";

type DuoPrepareCommand = Extract<ClientCommand, { type: "duo.prepare" }>;
type DuoPreparePayload = DuoPrepareCommand["payload"];
type DuoSidePayload = DuoPreparePayload["sides"][number];
type DuoComparisonPayload = NonNullable<DuoPreparePayload["comparison"]>;
const MAX_PENDING_DUO_LAUNCHES = 16;
const MAX_DUO_DELETION_RECOVERIES = 16;
// Terminal projections can trigger a bounded native-workflow refresh for a
// source conversation before the locked judge claims that same checkout.
// A native-goal read is bounded at six seconds and its owned process cleanup
// at two more. Leave scheduling headroom so this local handoff can drain
// without retrying a provider or leaving the comparison waiting forever.
const DEFAULT_COMPARISON_CHECKOUT_ACQUIRE_TIMEOUT_MS = 10_000;
const DEFAULT_JUDGE_RETRY_INITIAL_DELAY_MS = 2_000;
const JUDGE_RETRY_MAXIMUM_DELAY_MS = 30_000;

interface PreflightSide {
  setupDigest?: string;
  ordinal: 0 | 1;
  payload: DuoSidePayload;
  conversationId: string;
  repositoryPath: string;
  selection: ModelSelection;
  startPoint: string | null;
  branch: string | null;
  worktreePath: string | null;
  ownsWorktree: boolean;
  worktreeSource: PinnedWorktreeSourceIdentity | null;
}

interface PreflightComparison {
  payload: DuoComparisonPayload;
  conversationId: string;
  selection: ModelSelection;
}

type DuoSourceControlOperations = Pick<
  WorkspaceRunController<unknown>,
  "trackSourceControl"
>;

class DuoLaunchCancelledError extends Error {
  constructor() {
    super("The Duo launch was cancelled before provider dispatch.");
    this.name = "DuoLaunchCancelledError";
  }
}

export class DuoLaunchCoordinator {
  private readonly setup: WorktreeSetupService | undefined;
  private readonly databaseWrites: DatabaseWriteRunner | undefined;
  private readonly prepareTasks = new Map<string, { request: string; task: Promise<PreparedDuoLaunch> }>();
  private readonly pausedSetups = new Map<string, DuoSetupReceipt>();
  private readonly recoveryCleanupTasks = new Map<
    string,
    Promise<DuoLaunchStatus>
  >();
  private readonly cancellationRequests = new Set<string>();
  private readonly comparisonTasks = new Map<
    string,
    Promise<DuoLaunchStatus>
  >();
  /** Launch ids needing another comparison pass, and whether it is an explicit retry. */
  private readonly comparisonRechecks = new Map<string, boolean>();
  private readonly releasingComparisons = new Set<string>();
  private readonly worktrees: DuoWorktreeOperations;
  private readonly workspaceRuns: DuoSourceControlOperations | null;
  private readonly comparisonCheckoutAcquireTimeoutMs: number;
  private readonly judgeRetries: JudgeRetrySchedule;
  private readonly runtimeClosed: () => boolean;

  constructor(
    private readonly store: RuntimeStore,
    private readonly providers: Pick<ProviderManager, "resolveModelRoute">,
    private readonly backendProfiles: BackendProfileController,
    private readonly turns: TurnController,
    private readonly dataDirectory: string,
    private readonly providerInfo: () => readonly ProviderInfo[],
    options: {
      worktrees?: DuoWorktreeOperations;
      workspaceRuns?: DuoSourceControlOperations;
      setup?: WorktreeSetupService;
      comparisonCheckoutAcquireTimeoutMs?: number;
      judgeRetryInitialDelayMs?: number;
      runtimeClosed?: () => boolean;
      databaseWrites?: DatabaseWriteRunner;
    } = {},
  ) {
    this.databaseWrites = options.databaseWrites;
    this.setup = options.setup;
    this.worktrees = options.worktrees ?? defaultDuoWorktreeOperations();
    this.workspaceRuns = options.workspaceRuns ?? null;
    this.runtimeClosed = options.runtimeClosed ?? (() => false);
    this.comparisonCheckoutAcquireTimeoutMs = Math.max(
      0,
      Math.min(
        options.comparisonCheckoutAcquireTimeoutMs
          ?? DEFAULT_COMPARISON_CHECKOUT_ACQUIRE_TIMEOUT_MS,
        DEFAULT_COMPARISON_CHECKOUT_ACQUIRE_TIMEOUT_MS,
      ),
    );
    this.judgeRetries = new JudgeRetrySchedule(
      options.judgeRetryInitialDelayMs ?? DEFAULT_JUDGE_RETRY_INITIAL_DELAY_MS,
      JUDGE_RETRY_MAXIMUM_DELAY_MS,
    );
  }

  prepare(payload: DuoPreparePayload): Promise<PreparedDuoLaunch> {
    const { launchId } = payload;
    const request = hostToolDigest(payload);
    const current = this.prepareTasks.get(launchId);
    if (current) return current.request === request ? current.task
      : Promise.reject(new RuntimeRequestError("The Duo launch already has a different request."));
    const durable = this.store.findPairedLaunch(launchId);
    const paused = this.pausedSetups.get(launchId);
    if (durable && !paused) return preparedDuoLaunch(durable);
    if (this.runtimeClosed() || this.prepareTasks.size >= MAX_PENDING_DUO_LAUNCHES) {
      return Promise.reject(new RuntimeRequestError("Duo cannot start more launches right now. Try again later."));
    }
    const operation = paused ? this.resumeSetup(payload, paused) : this.prepareFresh(payload);
    const task = operation.finally(() => {
      this.prepareTasks.delete(launchId);
      this.cancellationRequests.delete(launchId);
    });
    this.prepareTasks.set(launchId, { request, task });
    return task;
  }

  async dispatch(launchId: string): Promise<DuoLaunchStatus> {
    let launch = this.store.pairedLaunch(launchId);
    if (launch.state !== "prepared") return publicStatus(this.store, launch);
    if (launch.cancelRequested || this.cancellationRequests.has(launchId)) {
      return this.cancel(launchId);
    }
    if (!this.store.claimPairedLaunchDispatch(launchId)) {
      return publicStatus(this.store, this.store.pairedLaunch(launchId));
    }
    launch = this.store.pairedLaunch(launchId);
    const turnIds = launch.sides.map(({ turnId }) => turnId);
    if (!turnIds[0] || !turnIds[1]) {
      this.cancelComparisonTurn(launch);
      return publicStatus(this.store, this.store.failPairedLaunch(
        launchId,
        "interrupted",
        "The durable Duo dispatch claim is missing a turn identity. It was not retried.",
      ));
    }
    let started: [boolean, boolean];
    try {
      started = await this.turns.startPair([turnIds[0], turnIds[1]]);
    } catch (error) {
      for (const { conversationId } of launch.sides) {
        if (conversationId) this.turns.cancel(conversationId);
      }
      this.cancelComparisonProviderTurn(this.store.pairedLaunch(launchId));
      await this.waitForLaunchProviderCleanup(launch);
      this.cancelComparisonTurn(this.store.pairedLaunch(launchId));
      return publicStatus(this.store, this.store.failPairedLaunch(
        launchId,
        "interrupted",
        `Provider dispatch returned an ambiguous result and was not retried: ${errorMessage(error)}`,
      ));
    }
    const afterStart = this.store.pairedLaunch(launchId);
    if (afterStart.state !== "dispatching") {
      return publicStatus(this.store, afterStart);
    }
    const failure = started.every(Boolean)
      ? null
      : "Only part of the provider dispatch was accepted. Cancellation was requested for any started sibling, but provider-side effects are not atomic and must be inspected. Dispatch was not retried.";
    if (failure) await this.waitForLaunchProviderCleanup(launch);
    const finished = this.store.finishPairedLaunchDispatch(
      launchId,
      started,
      failure,
    );
    if (finished.state === "running" && finished.cancelRequested) {
      for (const { conversationId } of finished.sides) {
        if (conversationId) this.turns.cancel(conversationId);
      }
      return this.cancel(launchId);
    }
    if (finished.state === "running") {
      // Synchronous settlements may have observed the pre-finish state.
      return this.startComparison(launchId, false);
    }
    return publicStatus(this.store, finished);
  }

  async cancel(launchId: string): Promise<DuoLaunchStatus> {
    // Only preparation can need an in-memory marker before its durable launch
    // exists. Its finally block owns removal; all other states persist below.
    const preparing = this.prepareTasks.get(launchId)?.task;
    if (preparing) this.cancellationRequests.add(launchId);
    const paused = this.pausedSetups.delete(launchId);
    this.setup?.cancelDuo(launchId);
    let launch = this.store.findPairedLaunch(launchId);
    if (!launch) {
      if (preparing) {
        await preparing.catch(() => undefined);
        launch = this.store.findPairedLaunch(launchId);
      }
      if (!launch) {
        return publicStatus(this.store, this.store.pairedLaunch(launchId));
      }
    }
    this.store.requestPairedLaunchCancellation(launchId);
    if (paused || (preparing && launch.state === "preparing" && launch.sides.every((side) => side.conversationId))) {
      await preparing?.catch(() => undefined);
      return this.status(launchId);
    }
    const latest = this.store.pairedLaunch(launchId);
    if (
      latest.state === "cancelled"
      || latest.state === "failed"
      || latest.state === "interrupted"
    ) {
      await this.waitForLaunchProviderCleanup(latest);
      if (!await this.reconcileInactiveLaunchTurns(
        latest,
        false,
      )) {
        return publicStatus(this.store, this.store.pairedLaunch(launchId));
      }
      this.store.cancelPairedLaunchComparison(launchId);
      return publicStatus(this.store, this.store.pairedLaunch(launchId));
    }
    if (!await this.reconcileInactiveLaunchTurns(
      latest,
      false,
    )) {
      return publicStatus(this.store, this.store.pairedLaunch(launchId));
    }
    if (latest.state === "recovery-required") {
      const current = this.recoveryCleanupTasks.get(launchId);
      if (current) return current;
      const cleanup = this.retryRecoveryCleanup(latest).finally(() => {
        this.recoveryCleanupTasks.delete(launchId);
      });
      this.recoveryCleanupTasks.set(launchId, cleanup);
      return cleanup;
    }
    if (latest.state === "preparing" && this.prepareTasks.has(launchId)) {
      return publicStatus(this.store, latest);
    }
    return publicStatus(
      this.store,
      this.store.finishPairedLaunchCancellation(launchId),
    );
  }

  status(launchId: string): DuoLaunchStatus {
    const launch = this.store.pairedLaunch(launchId);
    const receipt = this.pausedSetups.get(launchId);
    const setupRecovery = receipt && duoSetupState(this.store, launch, receipt);
    return { ...publicStatus(this.store, launch), ...(setupRecovery ? { setupRecovery } : {}) };
  }

  async acknowledgeInterrupted(launchId: string): Promise<DuoLaunchStatus> {
    const current = this.store.pairedLaunch(launchId);
    if (current.state === "interrupted") {
      if (!await this.reconcileInactiveLaunchTurns(
        current,
        false,
      )) {
        return publicStatus(this.store, this.store.pairedLaunch(launchId));
      }
      this.cancelComparisonTurn(current);
    }
    return publicStatus(
      this.store,
      this.store.acknowledgeInterruptedPairedLaunch(launchId),
    );
  }

  pending(projectIds: readonly string[], page = 0): {
    launchIds: string[];
    hasMore: boolean;
  } {
    return this.store.pendingPairedLaunchIds(
      projectIds,
      MAX_PENDING_DUO_LAUNCHES,
      page,
    );
  }

  async reconcileConversationDeletion(
    conversationId: string,
    authorizedCheckoutReservationId: string,
  ): Promise<boolean> {
    const related = this.store.pairedLaunchIdsForDeletionRecovery(
      { conversationId },
      MAX_DUO_DELETION_RECOVERIES,
    );
    await this.releaseSettledComparisons(
      related.launchIds,
      [authorizedCheckoutReservationId],
    );
    return reconcileDuoDeletionLaunches(
      this.store,
      this.turns,
      related,
      [authorizedCheckoutReservationId],
    );
  }

  canReconcileConversationDeletion(conversationId: string): boolean {
    return canReconcileDuoConversationDeletion(this.store, this.turns, conversationId, MAX_DUO_DELETION_RECOVERIES);
  }

  async reconcileProjectDeletion(
    projectId: string,
    authorizedCheckoutReservationIds: readonly string[] = [],
  ): Promise<boolean> {
    const related = this.store.pairedLaunchIdsForDeletionRecovery(
      { projectId },
      MAX_DUO_DELETION_RECOVERIES,
    );
    await this.releaseSettledComparisons(
      related.launchIds,
      authorizedCheckoutReservationIds,
    );
    return reconcileDuoDeletionLaunches(
      this.store,
      this.turns,
      related,
      authorizedCheckoutReservationIds,
    );
  }

  private async releaseSettledComparisons(
    launchIds: readonly string[],
    authorizedCheckoutReservationIds: readonly string[],
  ): Promise<void> {
    for (const launchId of launchIds) {
      this.releasingComparisons.add(launchId);
      try {
        this.judgeRetries.clear(launchId);
        await this.comparisonTasks.get(launchId)?.catch(() => undefined);
        if (comparisonReleasableOnDeletion(this.store, launchId)) {
          await this.cancelComparison(
            launchId,
            authorizedCheckoutReservationIds,
          );
        }
      } finally {
        this.releasingComparisons.delete(launchId);
      }
    }
  }

  async onTurnSettled(turn: AgentTurn): Promise<void> {
    if (!isAgentTurnTerminalStatus(turn.status)) return;
    const owner = this.store.pairedLaunchForTurn(turn.id);
    if (!owner) return;
    if (owner.role === "comparison") {
      await this.turns.waitForProviderCleanup([turn.conversationId]);
      this.store.settlePairedLaunchComparisonTurn(
        owner.launchId,
        turn.id,
        turn.status,
        judgeTurnFailureCause(this.store, turn),
      );
      return;
    }
    const launch = this.store.pairedLaunch(owner.launchId);
    if (launch.cancelRequested && launch.state === "running") {
      await this.cancel(owner.launchId);
      return;
    }
    await this.startComparison(owner.launchId, false);
  }

  async resumeComparisons(): Promise<void> {
    for (const launchId of this.store.pairedLaunchComparisonIds()) {
      if (this.runtimeClosed()) return;
      const launch = this.store.pairedLaunch(launchId);
      const comparison = launch.comparison;
      if (!comparison) continue;
      if (launch.cancelRequested || launch.state === "cancelled") {
        this.cancelComparisonTurn(launch);
        continue;
      }
      if (
        comparison.state === "dispatching"
        || comparison.state === "running"
      ) {
        if (!comparison.turnId) {
          this.store.failPairedLaunchComparison(
            launchId,
            "interrupted",
            "The judge dispatch was interrupted before its durable turn identity was recorded.",
          );
          continue;
        }
        try {
          const turn = this.store.agentTurn(comparison.turnId);
          if (isAgentTurnTerminalStatus(turn.status)) {
            this.store.settlePairedLaunchComparisonTurn(
              launchId,
              turn.id,
              turn.status,
              judgeTurnFailureCause(this.store, turn),
            );
          } else {
            this.store.failPairedLaunchComparison(
              launchId,
              "interrupted",
              "The judge dispatch remained nonterminal after runtime recovery.",
            );
          }
        } catch {
          this.store.failPairedLaunchComparison(
            launchId,
            "interrupted",
            "The judge dispatch could not be reconciled.",
          );
        }
        continue;
      }
      if (comparison.state === "waiting") {
        await this.startComparison(launchId, false);
      }
    }
  }

  retryComparison(launchId: string): Promise<DuoLaunchStatus> {
    return this.startComparison(launchId, true);
  }

  async cancelComparison(
    launchId: string,
    authorizedCheckoutReservationIds: readonly string[] = [],
  ): Promise<DuoLaunchStatus> {
    const launch = this.store.pairedLaunch(launchId);
    if (!await reconcileInactiveDuoLaunchTurns(this.store, this.turns, launch, {
      comparisonOnly: true,
      authorizedCheckoutReservationIds,
    })) {
      return publicStatus(this.store, this.store.pairedLaunch(launchId));
    }
    this.cancelComparisonTurn(this.store.pairedLaunch(launchId));
    return publicStatus(this.store, this.store.pairedLaunch(launchId));
  }

  private cancelComparisonProviderTurn(
    launch: ReturnType<RuntimeStore["pairedLaunch"]>,
  ): boolean {
    const comparison = launch.comparison;
    if (
      comparison?.conversationId
      && (comparison.state === "dispatching" || comparison.state === "running")
    ) return this.turns.cancel(comparison.conversationId);
    return false;
  }

  private waitForLaunchProviderCleanup(
    launch: ReturnType<RuntimeStore["pairedLaunch"]>,
    comparisonOnly = false,
  ): Promise<void> {
    const conversationIds = [
      ...(comparisonOnly ? [] : launch.sides.map(({ conversationId }) => conversationId)),
      launch.comparison?.conversationId ?? null,
    ].filter((id): id is string => id !== null);
    if (conversationIds.length === 0) return Promise.resolve();
    return this.turns.waitForProviderCleanup(conversationIds);
  }

  private async reconcileInactiveLaunchTurns(
    launch: ReturnType<RuntimeStore["pairedLaunch"]>,
    comparisonOnly = false,
    providerRunOwnershipConfirmedTurnIds: ReadonlySet<string> = new Set(),
    allowProviderStop = true,
  ): Promise<boolean> {
    return reconcileInactiveDuoLaunchTurns(
      this.store,
      this.turns,
      launch,
      {
        comparisonOnly,
        providerRunOwnershipConfirmedTurnIds,
        allowProviderStop,
      },
    );
  }

  private cancelComparisonTurn(
    launch: ReturnType<RuntimeStore["pairedLaunch"]>,
  ): void {
    const comparison = launch.comparison;
    if (!comparison) return;
    this.judgeRetries.clear(launch.launchId);
    this.store.cancelPairedLaunchComparison(launch.launchId);
    this.cancelComparisonProviderTurn(launch);
  }

  private startComparison(
    launchId: string,
    retry: boolean,
  ): Promise<DuoLaunchStatus> {
    const current = this.comparisonTasks.get(launchId);
    if (current) {
      // The current pass may have read state before this settlement landed.
      this.comparisonRechecks.set(
        launchId,
        (this.comparisonRechecks.get(launchId) ?? false) || retry,
      );
      return current;
    }
    const task = (async () => {
      try {
        let status = await this.startComparisonFresh(launchId, retry);
        // The durable claim makes every pass idempotent.
        while (this.comparisonRechecks.has(launchId)) {
          const recheckRetry = this.comparisonRechecks.get(launchId) ?? false;
          this.comparisonRechecks.delete(launchId);
          status = await this.startComparisonFresh(launchId, recheckRetry);
        }
        return status;
      } finally {
        // Avoid the extra cleanup microtask introduced by a chained finally.
        this.comparisonTasks.delete(launchId);
        this.comparisonRechecks.delete(launchId);
      }
    })();
    this.comparisonTasks.set(launchId, task);
    return task;
  }

  private async startComparisonFresh(
    launchId: string,
    retry: boolean,
  ): Promise<DuoLaunchStatus> {
    let launch = this.store.pairedLaunch(launchId);
    const comparison = launch.comparison;
    if (!comparison?.conversationId) return publicStatus(this.store, launch);
    if (this.runtimeClosed() || this.turns.isClosing()) {
      return publicStatus(this.store, launch);
    }
    if (
      comparison.state !== "waiting"
      && !(retry && (comparison.state === "failed" || comparison.state === "interrupted"))
    ) {
      this.judgeRetries.clear(launchId);
      return publicStatus(this.store, launch);
    }
    if (
      launch.state !== "running"
      || launch.sides.some(({ dispatchState }) => dispatchState !== "started")
    ) {
      return publicStatus(this.store, launch);
    }
    const sourceTurnIds = launch.sides.map(({ turnId }) => turnId);
    if (!sourceTurnIds[0] || !sourceTurnIds[1]) {
      return publicStatus(this.store, launch);
    }
    const sourceTurns = [
      this.store.agentTurn(sourceTurnIds[0]),
      this.store.agentTurn(sourceTurnIds[1]),
    ];
    if (sourceTurns.some((turn) => !isAgentTurnTerminalStatus(turn.status))) {
      return publicStatus(this.store, launch);
    }

    const sourceConversationIds = launch.sides
      .map(({ conversationId }) => conversationId)
      .filter((id): id is string => id !== null);
    await this.turns.waitForProviderCleanup(sourceConversationIds);
    await this.turns.waitForGitArtifacts(sourceConversationIds);
    // Shutdown settlements stay waiting so startup can recover them.
    if (this.runtimeClosed() || this.turns.isClosing())
      return publicStatus(this.store, this.store.pairedLaunch(launchId));

    let input: ReturnType<typeof buildDuoComparisonInput>;
    try {
      input = buildDuoComparisonInput(this.store, this.store.pairedLaunch(launchId));
    } catch (error) {
      return publicStatus(this.store, this.store.failPairedLaunchComparison(
        launchId,
        "failed",
        `The judge input could not be assembled: ${causeSentence(error)}`,
      ));
    }

    let turnId: string | null = null;
    let startAccepted = false;
    let transitionReserved = false;
    const reservation = await reserveJudgeCheckout(
      this.store,
      comparison.conversationId,
      this.comparisonCheckoutAcquireTimeoutMs,
      () => this.runtimeClosed()
        || this.turns.isClosing()
        || this.releasingComparisons.has(launchId),
    );
    if (reservation.kind === "closing") {
      return publicStatus(this.store, this.store.pairedLaunch(launchId));
    }
    if (reservation.kind === "busy") {
      this.judgeRetries.schedule(launchId, () => {
        void runDatabaseWrite(this.databaseWrites, () => this.startComparison(launchId, false)).catch(() => undefined);
      });
      return publicStatus(this.store, this.store.notePairedLaunchComparisonWaiting(
        launchId,
        JUDGE_CHECKOUT_BUSY_NOTICE,
        retry,
      ));
    }
    transitionReserved = reservation.kind === "reserved";
    const claimState = this.store.pairedLaunch(launchId).comparison?.state;
    const claimRetry = retry
      && (claimState === "failed" || claimState === "interrupted");
    let comparisonClaimed = false;
    try {
      if (!this.store.claimPairedLaunchComparison(launchId, claimRetry)) {
        return publicStatus(this.store, this.store.pairedLaunch(launchId));
      }
      comparisonClaimed = true;
      this.judgeRetries.clear(launchId);
      if (reservation.kind === "unavailable") throw reservation.error;
      const queued = this.turns.queue({
        conversationId: comparison.conversationId,
        authorizedDuoComparisonLaunchId: launchId,
        ...(input.brief ? { duoComparison: input.brief } : {}),
        content: input.prompt,
        attachments: [],
        activateConversation: false,
        skills: [],
      });
      turnId = queued.turn.id;
      this.store.attachPairedLaunchComparisonTurn(launchId, turnId);
      startAccepted = this.turns.start(turnId);
      if (!startAccepted) {
        this.turns.failBeforeStart(
          comparison.conversationId,
          "The locked Duo judge turn could not start.",
        );
        return publicStatus(this.store, this.store.failPairedLaunchComparison(
          launchId,
          "failed",
          "The judge turn could not start.",
        ));
      }
      launch = this.store.markPairedLaunchComparisonRunning(
        launchId,
        turnId,
      );
      return publicStatus(this.store, launch);
    } catch (error) {
      if (!comparisonClaimed) throw error;
      this.turns.cancel(comparison.conversationId);
      return publicStatus(this.store, this.store.failPairedLaunchComparison(
        launchId,
        startAccepted ? "interrupted" : "failed",
        startAccepted
          ? `The judge started, but its outcome became uncertain: ${causeSentence(error)}`
          : `The judge could not start: ${causeSentence(error)}`,
      ));
    } finally {
      if (transitionReserved) {
        this.store.conversationWork.release(comparison.conversationId);
      }
    }
  }

  private async prepareFresh(
    payload: DuoPreparePayload,
  ): Promise<PreparedDuoLaunch> {
    const participants = [...payload.sides, ...(payload.comparison ? [payload.comparison] : [])];
    if (participants.some(({ projectId }) => this.store.project(projectId).workspaceKind === "scratch")) {
      throw new RuntimeRequestError("Choose a project for each Duo chat and comparison.");
    }
    // Preflights can own Git or provider resources, so a sibling failure must
    // not return to callers until every concurrent preflight has settled.
    let firstFailure: PromiseRejectedResult | null = null;
    const observeFailure = async <T>(preflight: Promise<T>): Promise<T> => {
      try {
        return await preflight;
      } catch (reason) {
        firstFailure ??= { status: "rejected", reason };
        throw reason;
      }
    };
    const [firstSide, secondSide, comparisonResult] = await Promise.allSettled([
      observeFailure(this.preflightSide(payload.sides[0], 0)),
      observeFailure(this.preflightSide(payload.sides[1], 1)),
      observeFailure(payload.comparison
        ? this.preflightComparison(payload.comparison)
        : Promise.resolve(null)),
    ] as const);
    const rejected = [firstSide, secondSide, comparisonResult].find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (rejected) throw (firstFailure ?? rejected).reason;
    if (
      firstSide.status !== "fulfilled"
      || secondSide.status !== "fulfilled"
      || comparisonResult.status !== "fulfilled"
    ) {
      throw new Error("Duo preflight settlement was incomplete.");
    }
    const sides: [PreflightSide, PreflightSide] = [
      firstSide.value,
      secondSide.value,
    ];
    const comparison = comparisonResult.value;
    const adopt = async (): Promise<CreatedDuoConversations> => {
      this.assertNotCancelled(payload.launchId);
      for (const side of sides) {
        if (!side.ownsWorktree || !side.worktreePath || !side.branch) continue;
        if (!side.worktreeSource) {
          throw new Error(
            "The Duo source repository identity is unavailable.",
          );
        }
        mkdirSync(resolve(side.worktreePath, ".."), {
          recursive: true,
          mode: 0o700,
        });
        const plannedWorktreePath = side.worktreePath;
        const plannedBranch = side.branch;
        const verifiedRoot = await verifyWorktreeSourceIdentity(
          side.repositoryPath,
          side.worktreeSource,
        );
        this.assertNotCancelled(payload.launchId);
        const status = await this.worktrees.create(
          verifiedRoot,
          side.worktreePath,
          {
            branch: side.branch,
            createBranch: true,
            startPoint: side.startPoint!,
          },
          {
            beforeAdd: (ownershipToken) => {
              this.store.beginPairedLaunchWorktreeCreation(
                payload.launchId,
                side.ordinal,
                plannedWorktreePath,
                plannedBranch,
                ownershipToken,
              );
            },
            notAdded: () => {
              this.store.rejectPairedLaunchWorktreeCreation(
                payload.launchId,
                side.ordinal,
              );
            },
            added: (ownership) => {
              this.store.recordPairedLaunchWorktreeCleanupOwnership(
                payload.launchId,
                side.ordinal,
                plannedWorktreePath,
                ownership.path,
                ownership.branch,
                ownership.head,
                ownership.worktreeId,
                ownership.repositoryIdentity,
                ownership.ownershipToken,
                ownership.filesystemReceipt,
              );
              side.worktreePath = ownership.path;
              side.branch = ownership.branch;
            },
          },
        );
        await verifyWorktreeSourceIdentity(
          side.repositoryPath,
          side.worktreeSource,
        );
        if (
          resolve(status.root) !== resolve(side.worktreePath)
          || status.branch !== side.branch
        ) {
          throw new Error(
            "The created Duo worktree status did not match its durable ownership receipt.",
          );
        }
        this.assertNotCancelled(payload.launchId);
      }

      return this.store.createDuoConversations(
        payload.launchId,
        [
          this.conversationPlan(sides[0]),
          this.conversationPlan(sides[1]),
        ],
        comparison
          ? this.comparisonConversationPlan(comparison)
          : null,
      );
    };
    const prepareReserved = async (): Promise<CreatedDuoConversations> => {
      this.store.createPairedLaunch(payload.launchId, [
        this.sidePlan(sides[0]),
        this.sidePlan(sides[1]),
      ], new Date().toISOString(), comparison
        ? { plannedConversationId: comparison.conversationId }
        : null);
      try {
        return await adopt();
      } catch (error) {
        const compensation = await Promise.allSettled(
          [...this.store.pairedLaunch(payload.launchId).plans].reverse().map((plan) =>
            cleanupUnadoptedOwnedWorktree(this.store, payload.launchId, plan.ordinal, this.worktrees)),
        );
        this.failPreparation(payload, error, cleanupFailureMessage(compensation, "Owned worktree cleanup needs attention"));
        throw error;
      }
    };
    const conversations = await withWorktreeSourceReservations(
      this.workspaceRuns,
      payload.launchId,
      sides.flatMap((side) => side.ownsWorktree && side.worktreeSource
        ? [{
            identity: side.worktreeSource,
            ordinal: side.ordinal,
            projectId: side.payload.projectId,
            workspacePath: side.repositoryPath,
          }]
        : []),
      prepareReserved,
    );
    const { launchId } = payload;
    try {
      if (sides.some(({ setupDigest }) => setupDigest)) {
        const launch = this.store.pairedLaunch(launchId);
        if (this.runtimeClosed()) throw new RuntimeRequestError("Inertia closed during setup.");
        if (sides.some((side) => (side.setupDigest ?? null) !== launch.plans[side.ordinal].setupDigest)) {
          throw new RuntimeRequestError("The Duo worktree setup changed. Review the saved chats.");
        }
        const receipt = { request: hostToolDigest(payload), team: duoTeamDigest(this.store, launch, conversations) };
        try {
          await this.setup!.prepareDuo(launchId, sides, launch.cancelRequested || this.cancellationRequests.has(launchId));
        } catch (error) {
          const current = this.store.pairedLaunch(launchId);
          if (!this.runtimeClosed() && !this.cancellationRequests.has(launchId) && duoSetupState(this.store, current, receipt, true)) {
            if (this.pausedSetups.size >= MAX_PENDING_DUO_LAUNCHES) {
              this.pausedSetups.delete(this.pausedSetups.keys().next().value!);
            }
            this.pausedSetups.set(launchId, receipt);
          }
          throw error;
        }
        this.assertNotCancelled(launchId);
        if (duoSetupState(this.store, this.store.pairedLaunch(launchId), receipt, true) !== "ready") {
          throw new RuntimeRequestError("The Duo chats changed during setup. Review them before starting again.");
        }
      }
      return this.queuePrepared(payload, conversations);
    } catch (error) {
      for (const side of sides) {
        if (side.setupDigest) this.setup!.interruptPending(side.payload.projectId, side.conversationId, side.setupDigest);
      }
      this.failPreparation(payload, error);
      throw error;
    }
  }

  private failPreparation(payload: DuoPreparePayload, error: unknown, cleanup: string | null = null): void {
    const { launchId } = payload;
    if (error instanceof DuoLaunchCancelledError && !cleanup) {
      this.store.finishPairedLaunchCancellation(launchId);
      return;
    }
    const recovery = this.pausedSetups.has(launchId) ? "No agents started. Review setup in the saved chats." : null;
    this.store.failPairedLaunch(launchId, cleanup ? "recovery-required" : "failed",
      [errorMessage(error), cleanup, recovery].filter(Boolean).join(" "));
    if (payload.comparison) this.store.cancelPairedLaunchComparison(launchId);
  }

  private async resumeSetup(payload: DuoPreparePayload, receipt: DuoSetupReceipt): Promise<PreparedDuoLaunch> {
    const { launchId } = payload;
    let conversations: CreatedDuoConversations;
    try {
      conversations = await resumeDuoSetup(this.store, this.worktrees, payload, receipt,
        (side, expected) => this.readySelection(side, {
          backend: "The selected model backend is unavailable.",
          route: "The Duo model is not ready. Open Settings to finish setup.",
        }, expected));
      if (this.pausedSetups.get(launchId) !== receipt) throw new DuoLaunchCancelledError();
      verifyDuoAdmission(this.store, payload, receipt, conversations);
    } catch (error) {
      if (error instanceof DuoSetupMismatchError && this.pausedSetups.delete(launchId)) this.failPreparation(payload, error);
      throw error;
    }
    this.pausedSetups.delete(launchId);
    try {
      return this.queuePrepared(payload, conversations);
    } catch (error) {
      this.failPreparation(payload, error);
      throw error;
    }
  }

  private queuePrepared(payload: DuoPreparePayload, conversations: CreatedDuoConversations): PreparedDuoLaunch {
    const { launchId, prompt: content } = payload;
    this.assertNotCancelled(launchId);
    const [left, right] = conversations.sides;
    const request = (conversationId: string) => ({
      conversationId, content, attachments: [], activateConversation: false, skills: [],
    });
    const queued = this.turns.queuePair(launchId, [request(left.id), request(right.id)]);
    return {
      launchId, state: "prepared",
      sides: [
        { ordinal: 0, conversationId: left.id, turnId: queued[0].turn.id },
        { ordinal: 1, conversationId: right.id, turnId: queued[1].turn.id },
      ],
      ...(conversations.comparison ? { comparison: { conversationId: conversations.comparison.id } } : {}),
    };
  }

  private async retryRecoveryCleanup(
    launch: ReturnType<RuntimeStore["pairedLaunch"]>,
  ): Promise<DuoLaunchStatus> {
    const cleanup = await Promise.allSettled(launch.plans.map((plan) =>
      cleanupUnadoptedOwnedWorktree(
        this.store,
        launch.launchId,
        plan.ordinal,
        this.worktrees,
      )));
    const failure = cleanupFailureMessage(
      cleanup,
      "Owned worktree cleanup still needs attention",
    );
    if (failure) {
      return publicStatus(this.store, this.store.failPairedLaunch(
        launch.launchId,
        "recovery-required",
        failure,
      ));
    }
    return publicStatus(
      this.store,
      this.store.finishPairedLaunchCancellation(launch.launchId),
    );
  }

  private async readySelection(
    payload: DuoSidePayload | DuoComparisonPayload,
    unavailable: { backend: string; route: string },
    expected?: ModelSelection,
  ): Promise<ModelSelection> {
    const settings = this.store.settings();
    const select = () => {
      const validated = this.backendProfiles.validateSelection(
        payload.modelSelection ?? providerNativeModelSelection({
          providerId: payload.providerId ?? settings.defaultProvider,
          modelId: payload.model || settings.defaultModel || "provider-default",
          alias: payload.model || settings.defaultModel || null,
          reasoningEffort: payload.reasoningEffort ?? settings.defaultReasoningEffort ?? null,
        }),
      );
      this.providers.resolveModelRoute(validated);
      return validated;
    };
    const selection = expected ? verifyDuoSelection(expected, select) : select();
    const providerId = providerIdForHarness(selection.harnessId);
    const provider = this.providerInfo().find(({ id }) => id === providerId);
    const readiness = await this.backendProfiles.readiness(selection, provider);
    if (readiness && !readiness.ready) {
      throw new Error(readiness.message ?? unavailable.backend);
    }
    if (!readiness && !provider?.canRun) {
      throw new Error(provider?.statusMessage ?? unavailable.route);
    }
    return selection;
  }

  private async preflightComparison(
    payload: DuoComparisonPayload,
  ): Promise<PreflightComparison> {
    const selection = await this.readySelection(payload, {
      backend: "The selected judge backend is unavailable.",
      route: "The judge's model is not ready. Open Settings to finish setup.",
    });
    this.store.projectPath(payload.projectId);
    return {
      payload,
      conversationId: randomUUID(),
      selection,
    };
  }

  private async preflightSide(
    payload: DuoSidePayload,
    ordinal: 0 | 1,
  ): Promise<PreflightSide> {
    const setupDigest = payload.useWorktree ? this.store.project(payload.projectId).worktreeSetup?.digest : null;
    if (setupDigest && !this.setup) throw new RuntimeRequestError("Worktree setup is unavailable.");
    const selection = await this.readySelection(payload, {
      backend: "The selected model backend is unavailable.",
      route: "This chat's model is not ready. Open Settings to finish setup.",
    });

    const repositoryPath = this.store.projectPath(payload.projectId);
    if (payload.useWorktree && payload.worktreePath) {
      throw new Error(
        "Choose either an existing worktree or a new isolated worktree.",
      );
    }
    const conversationId = randomUUID();
    if (payload.worktreePath) {
      const requestedPath = resolve(payload.worktreePath);
      const reusable = this.store.projectConversations(payload.projectId).find(
        (conversation) => conversation.worktreePath !== null
          && normalizeIdentityPath(resolve(conversation.worktreePath))
            === normalizeIdentityPath(requestedPath),
      );
      const reusablePath = reusable
        ? this.store.conversationPath(reusable.id)
        : null;
      if (
        reusablePath === null
        || normalizeIdentityPath(reusablePath)
          !== normalizeIdentityPath(requestedPath)
        || normalizeIdentityPath(requestedPath)
          === normalizeIdentityPath(resolve(repositoryPath))
      ) {
        throw new Error(
          "That worktree is not attached to a chat in this project.",
        );
      }
      const status = await getRepositoryStatus(reusablePath);
      if (payload.branch && payload.branch !== status.branch) {
        throw new Error(
          `That worktree is currently on ${status.branch ?? "a detached checkout"}, not ${payload.branch}.`,
        );
      }
      return {
        ordinal,
        payload,
        conversationId,
        repositoryPath,
        selection,
        startPoint: null,
        branch: status.branch,
        worktreePath: status.root,
        ownsWorktree: false,
        worktreeSource: null,
      };
    }

    const worktreeSource = payload.useWorktree
      ? await pinWorktreeSourceIdentity(repositoryPath)
      : null;
    let status: Awaited<ReturnType<typeof getRepositoryStatus>> | null = null;
    try {
      status = await getRepositoryStatus(
        worktreeSource?.root ?? repositoryPath,
      );
    } catch (error) {
      if (!(error instanceof GitError && error.code === "not-repository")) {
        throw error;
      }
    }
    if (payload.branch && payload.branch !== status?.branch) {
      throw new Error(
        `The project checkout is currently on ${status?.branch ?? "a detached checkout"}, not ${payload.branch}.`,
      );
    }
    if (payload.useWorktree && !status?.branch) {
      throw new Error("Check out a branch before creating an isolated worktree.");
    }
    if (payload.useWorktree) {
      await this.worktrees.preflightFilesystem(worktreeSource!.root);
    }
    return {
      ordinal,
      payload,
      conversationId,
      repositoryPath,
      selection,
      startPoint: payload.useWorktree ? status!.branch : null,
      branch: payload.useWorktree
        ? `inertia/${conversationId.slice(0, 8)}`
        : status?.branch ?? null,
      worktreePath: payload.useWorktree
        ? join(this.dataDirectory, "worktrees", conversationId)
        : null,
      ownsWorktree: payload.useWorktree === true,
      ...(setupDigest ? { setupDigest } : {}),
      worktreeSource,
    };
  }

  private conversationOptions(side: PreflightSide): NewConversationOptions {
    const providerId = providerIdForHarness(side.selection.harnessId);
    if (!providerId) {
      throw new Error("That agent harness is unavailable in this build.");
    }
    return {
      id: side.conversationId,
      providerId,
      modelSelection: side.selection,
      interactionMode: side.payload.interactionMode,
      accessMode: side.payload.accessMode,
      branch: side.branch,
      worktreePath: side.worktreePath,
      activate: false,
    };
  }

  private comparisonConversationPlan(
    comparison: PreflightComparison,
  ): Parameters<RuntimeStore["createDuoConversations"]>[2] {
    const providerId = providerIdForHarness(
      comparison.selection.harnessId,
    );
    if (!providerId) {
      throw new Error("That judge harness is unavailable in this build.");
    }
    return {
      projectId: comparison.payload.projectId,
      title: comparison.payload.title,
      options: {
        id: comparison.conversationId,
        providerId,
        modelSelection: comparison.selection,
        interactionMode: comparison.payload.interactionMode,
        accessMode: comparison.payload.accessMode,
        branch: null,
        worktreePath: null,
        activate: false,
      },
    };
  }

  private sidePlan(
    side: PreflightSide,
  ): Parameters<RuntimeStore["createPairedLaunch"]>[1][number] {
    return {
      ordinal: side.ordinal,
      projectId: side.payload.projectId,
      plannedConversationId: side.conversationId,
      plannedWorktreePath: side.worktreePath,
      plannedBranch: side.branch,
      ownsWorktree: side.ownsWorktree,
    };
  }

  private conversationPlan(
    side: PreflightSide,
  ): Parameters<RuntimeStore["createDuoConversations"]>[1][number] {
    return {
      projectId: side.payload.projectId,
      title: side.payload.title,
      options: this.conversationOptions(side),
      ...(side.setupDigest ? { setupDigest: side.setupDigest } : {}),
    };
  }

  private assertNotCancelled(launchId: string): void {
    if (this.runtimeClosed()) throw new RuntimeRequestError("Inertia is closing.");
    if (
      this.cancellationRequests.has(launchId)
      || this.store.pairedLaunch(launchId).cancelRequested
    ) {
      throw new DuoLaunchCancelledError();
    }
  }

}
