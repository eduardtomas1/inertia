import { createHash } from "node:crypto";
import {
  mkdir,
  open,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";

import type {
  AgentTurn,
  TurnGitArtifact,
  TurnGitArtifactAbsenceReason,
  TurnGitArtifactFile,
  TurnGitDiffSnapshot,
} from "../shared/contracts";
import {
  MESSAGE_SEND_PREPARATION_TIMEOUT_MS,
  TURN_GIT_ARTIFACT_FINALIZATION_TIMEOUT_MS,
  TURN_GIT_ARTIFACT_PRE_CAPTURE_TIMEOUT_MS,
} from "../shared/runtime-command-timeouts";
import {
  RuntimeStore,
  type StoredTurnGitArtifact,
} from "./database";
import type { IncidentObservation } from "../node/application-incidents";
import {
  pruneCheckpointRefs,
  type CheckpointPruneFailure,
  type CheckpointRetentionPolicy,
  type PruneCheckpointRefsOptions,
} from "./checkpoint-retention";
import { CheckpointError, createCheckpoint, deleteCheckpoint, pruneOrphanedCheckpointRefs } from "./checkpoints";
import {
  captureGitArtifactState,
  compareGitSnapshots,
  GitError,
  repositoryChangeCounts,
} from "./git";
import { mayBeInsideGitRepository } from "./git/paths";
import { gitInspectionSettlementValues } from "./git/runner";
import { gitFailureMetadata } from "./git/failure-metadata";
import { isGitProcessTreeTerminationFailure } from "./git/types";
import {
  checkpointFailureReason,
  isExpectedCheckpointAbsence,
} from "./runtime/turns/turn-checkpoint-notice";
import type { TurnCheckpointCapture } from "./runtime/turns/turn-controller-types";
import { runDatabaseWrite, type DatabaseWriteRunner } from "./runtime/database-write-gate";

const MAX_PATCH_BYTES = 2 * 1024 * 1024;
const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024;
const MAX_RETAINED_PATCHES = 200;
const MAX_RETAINED_BYTES = 128 * 1024 * 1024;
const DIGEST = /^[0-9a-f]{64}$/u;

interface CaptureTurnGitArtifactInput {
  turn: AgentTurn;
  checkpointId: string | null;
  terminalAssistantMessageId?: string | null;
}


interface TurnGitArtifactManagerOptions {
  clockMs?: () => number;
  preCaptureTimeoutMs?: number;
  finalizationTimeoutMs?: number;
  retentionPolicy?: Partial<CheckpointRetentionPolicy>;
  isConversationProtected?: (conversationId: string) => boolean;
  reportIncident?: (observation: IncidentObservation) => unknown;
  onPruneFailure?: (failure: CheckpointPruneFailure) => void;
  deleteCheckpointRefs?: PruneCheckpointRefsOptions["deleteRefs"];
  databaseWrites?: DatabaseWriteRunner;
}

interface TurnGitArtifactOperationOptions {
  deadlineAt?: number;
  signal?: AbortSignal;
}

/**
 * Git work that answers an agent's host-tool call. OpenCode gives such a call
 * 30 seconds, so the Git work stops well before that.
 */
export const HOST_TOOL_GIT_READ_TIMEOUT_MS = 20_000;
/** A live turn diff is one such host-tool read. */
export const LIVE_TURN_DIFF_TIMEOUT_MS = HOST_TOOL_GIT_READ_TIMEOUT_MS;
/**
 * Live reads of one turn within this long of each other share one comparison,
 * so paging through a diff or asking again does not write a fresh snapshot of
 * the worktree each time.
 */
export const LIVE_TURN_DIFF_REUSE_MS = 5_000;

interface LiveTurnDiff {
  turnId: string;
  patch: string;
  truncated: boolean;
  patchTruncated: boolean;
  files: TurnGitArtifactFile[];
}

interface LiveComparison {
  beforeRef: string;
  controller: AbortController;
  promise: Promise<LiveTurnDiff>;
  /** Clock time the comparison finished; null while it runs. */
  finishedAt: number | null;
  waiters: number;
}

type BoundedWait<T> =
  | { state: "done"; value: T }
  | { state: "aborted" }
  | { state: "timed-out" };

/** Waits for `promise` until `signal` aborts or `timeoutMs` passes, whichever is first. */
function boundedWait<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  timeoutMs = Number.POSITIVE_INFINITY,
): Promise<BoundedWait<T>> {
  if (signal?.aborted) return Promise.resolve({ state: "aborted" });
  return new Promise<BoundedWait<T>>((resolveWait, rejectWait) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", aborted);
    };
    const aborted = (): void => {
      finish();
      resolveWait({ state: "aborted" });
    };
    signal?.addEventListener("abort", aborted, { once: true });
    if (Number.isFinite(timeoutMs)) {
      timer = setTimeout(() => {
        finish();
        resolveWait({ state: "timed-out" });
      }, Math.max(0, timeoutMs));
      timer.unref?.();
    }
    promise.then(
      (value) => {
        finish();
        resolveWait({ state: "done", value });
      },
      (error: unknown) => {
        finish();
        rejectWait(error);
      },
    );
  });
}

export class TurnGitArtifactError extends Error {
  constructor(message: string) {
    super(message.slice(0, 240));
    this.name = "TurnGitArtifactError";
  }
}

const compressPatch = promisify(gzip);
const decompressPatch = promisify(gunzip);

function safeFailure(error: unknown, phase: "pre-turn" | "post-turn"): string {
  const timeoutMessage = phase === "pre-turn"
    ? "Capturing the pre-turn repository state timed out."
    : "Capturing turn changes timed out.";
  if (error instanceof GitError) {
    return error.code === "timeout"
      ? timeoutMessage
      : error.message;
  }
  if (error instanceof CheckpointError) {
    if (error.message === "Checkpoint operation timed out.") {
      return timeoutMessage;
    }
    return error.message === "not-repository"
      ? "This workspace is not a Git repository."
      : "The repository snapshot could not be captured.";
  }
  return "The repository artifact could not be captured.";
}

function preCaptureAbsenceReason(
  error: unknown,
): TurnGitArtifactAbsenceReason | null {
  if (error instanceof GitError && error.code === "not-repository") {
    return "not-repository";
  }
  if (error instanceof CheckpointError && error.message === "not-repository") {
    return "not-repository";
  }
  return null;
}

function historicalTitle(artifact: TurnGitArtifact): string {
  const shortTurn = artifact.turnId.length > 12
    ? artifact.turnId.slice(0, 8)
    : artifact.turnId;
  return `Changed by turn ${shortTurn}`;
}

function truncatedCaptureReason(input: {
  summaryTruncated: boolean;
  patchTruncated: boolean;
}): string | null {
  if (input.summaryTruncated && input.patchTruncated) {
    return "This turn changed more than could be recorded, so the file list and diff are incomplete.";
  }
  if (input.summaryTruncated) {
    return "This turn changed more than could be recorded, so the file list may be incomplete.";
  }
  if (input.patchTruncated) {
    return "The diff for this turn was too large to keep in full. The file list is complete.";
  }
  return null;
}

export class TurnGitArtifactManager {
  readonly #patchDirectory: string;
  readonly #checkpointDirectory: string;
  readonly #clockMs: () => number;
  readonly #preCaptureTimeoutMs: number;
  readonly #finalizationTimeoutMs: number;
  readonly #retentionPolicy: Partial<CheckpointRetentionPolicy> | undefined;
  readonly #isConversationProtected: ((conversationId: string) => boolean) | undefined;
  readonly #reportIncident: ((observation: IncidentObservation) => unknown) | undefined;
  readonly #onPruneFailure: ((failure: CheckpointPruneFailure) => void) | undefined;
  readonly #deleteCheckpointRefs: PruneCheckpointRefsOptions["deleteRefs"];
  readonly #databaseWrites: DatabaseWriteRunner | undefined;
  readonly #finalizations = new Map<string, Promise<void>>();
  readonly #activeCaptureTurns = new Set<string>();
  readonly #liveComparisons = new Map<string, LiveComparison>();
  readonly #lifetime = new AbortController();
  #pruneInFlight: Promise<void> | null = null;
  #pruneQueued = false;
  #shutdownDeadlineAt: number | null = null;
  #cleanupFailure: GitError | null = null;

  constructor(
    private readonly store: RuntimeStore,
    dataDirectory: string,
    private readonly now: () => Date = () => new Date(),
    options: TurnGitArtifactManagerOptions = {},
  ) {
    this.#patchDirectory = resolve(dataDirectory, "turn-git-artifacts");
    this.#checkpointDirectory = resolve(dataDirectory, "checkpoint-indexes");
    this.#clockMs = options.clockMs ?? Date.now;
    this.#preCaptureTimeoutMs = Math.max(
      1,
      options.preCaptureTimeoutMs
        ?? TURN_GIT_ARTIFACT_PRE_CAPTURE_TIMEOUT_MS,
    );
    this.#finalizationTimeoutMs = Math.max(
      1,
      options.finalizationTimeoutMs
        ?? TURN_GIT_ARTIFACT_FINALIZATION_TIMEOUT_MS,
    );
    this.#retentionPolicy = options.retentionPolicy;
    this.#isConversationProtected = options.isConversationProtected;
    this.#reportIncident = options.reportIncident;
    this.#onPruneFailure = options.onPruneFailure;
    this.#deleteCheckpointRefs = options.deleteCheckpointRefs;
    this.#databaseWrites = options.databaseWrites;
  }

  beginShutdown(deadlineAt: number): void {
    this.#shutdownDeadlineAt = this.#shutdownDeadlineAt === null
      ? deadlineAt
      : Math.min(this.#shutdownDeadlineAt, deadlineAt);
    if (!this.#lifetime.signal.aborted) {
      this.#lifetime.abort(new TurnGitArtifactError(
        "Repository artifact capture stopped because the local runtime is shutting down.",
      ));
    }
  }

  #operationOptions(
    timeoutMs: number,
    overrides: TurnGitArtifactOperationOptions = {},
  ): {
    deadlineAt: number;
    signal: AbortSignal;
  } {
    return {
      deadlineAt: Math.min(
        this.#clockMs() + timeoutMs,
        this.#shutdownDeadlineAt ?? Number.POSITIVE_INFINITY,
        overrides.deadlineAt ?? Number.POSITIVE_INFINITY,
      ),
      signal: overrides.signal
        ? AbortSignal.any([this.#lifetime.signal, overrides.signal])
        : this.#lifetime.signal,
    };
  }

  async createTurnCheckpoint(
    turn: AgentTurn,
    signal?: AbortSignal,
  ): Promise<TurnCheckpointCapture> {
    try {
      const repositoryPath = this.store.conversationPath(turn.conversationId);
      if (!await mayBeInsideGitRepository(
        repositoryPath,
        this.#operationOptions(this.#preCaptureTimeoutMs, { signal }),
      )) return { checkpointId: null, failure: null };
      return {
        checkpointId: await this.#createTurnCheckpoint(turn, repositoryPath, signal),
        failure: null,
      };
    } catch (error) {
      if (isExpectedCheckpointAbsence(error)) return { checkpointId: null, failure: null };
      this.#recordCleanupFailure(error);
      return { checkpointId: null, failure: checkpointFailureReason(error) };
    }
  }

  async captureBefore(input: CaptureTurnGitArtifactInput): Promise<void> {
    if (this.store.turnGitArtifact(input.turn.id)) return;
    const operation = this.#operationOptions(this.#preCaptureTimeoutMs);
    const repositoryPath = this.store.conversationPath(input.turn.conversationId);
    let checkpointId = input.checkpointId;
    let beforeRef: string | null = null;
    try {
      if (!checkpointId && !await mayBeInsideGitRepository(repositoryPath, operation)) {
        throw new GitError("not-repository", "This workspace is not a Git repository.");
      }
      if (checkpointId) {
        const checkpoint = this.store.checkpoint(checkpointId);
        if (
          checkpoint.conversationId !== input.turn.conversationId
          || (checkpoint.turnId !== null && checkpoint.turnId !== input.turn.id)
        ) throw new TurnGitArtifactError("The pre-turn checkpoint identity does not match this turn.");
        beforeRef = checkpoint.ref;
      } else {
        const privateCheckpoint = await createCheckpoint(
          repositoryPath,
          this.#checkpointDirectory,
          input.turn.conversationId,
          { ...operation, phase: "pre-turn" },
        );
        beforeRef = privateCheckpoint.ref;
        checkpointId = null;
      }
      const state = await captureGitArtifactState(repositoryPath, beforeRef, {
        ...operation,
      });
      this.store.createTurnGitArtifact({
        turnId: input.turn.id,
        repositoryIdentity: state.repositoryIdentity,
        worktreeIdentity: state.worktreeIdentity,
        branch: state.branch,
        beforeCheckpointId: checkpointId,
        beforeRef,
        beforeFingerprint: state.fingerprint,
        status: "pending",
        completeness: "partial",
        createdAt: this.now().toISOString(),
      });
    } catch (error) {
      this.#recordCleanupFailure(error);
      if (!this.store.turnGitArtifact(input.turn.id)) {
        this.store.createTurnGitArtifact({
          turnId: input.turn.id,
          beforeCheckpointId: checkpointId,
          beforeRef,
          status: "unavailable",
          completeness: "unavailable",
          failureReason: safeFailure(error, "pre-turn"),
          absenceReason: preCaptureAbsenceReason(error),
          createdAt: this.now().toISOString(),
        });
      }
    }
  }

  async #createTurnCheckpoint(
    turn: AgentTurn,
    repositoryPath: string,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    const operation = this.#operationOptions(MESSAGE_SEND_PREPARATION_TIMEOUT_MS, { signal });
    const turnIndex = this.store.checkpointCount(turn.conversationId) + 1;
    const [counts, captured] = await Promise.allSettled([
      repositoryChangeCounts(repositoryPath, operation),
      createCheckpoint(
        repositoryPath,
        this.#checkpointDirectory,
        turn.conversationId,
        { ...operation, phase: "pre-turn" },
      ),
    ]);
    const stopped = operation.signal.aborted;
    if (captured.status === "fulfilled" && (counts.status === "rejected" || stopped)) {
      await deleteCheckpoint(repositoryPath, captured.value.ref, turn.conversationId)
        .catch(() => undefined);
    }
    const [changes, checkpoint] = gitInspectionSettlementValues([counts, captured]);
    if (stopped) throw new TurnGitArtifactError("The turn stopped before its checkpoint was saved.");
    try {
      return this.store.addCheckpoint({
        conversationId: turn.conversationId,
        turnId: turn.id,
        ref: checkpoint.ref,
        label: `Before turn ${turnIndex}`,
        turnIndex,
        ...changes,
      }).id;
    } catch (error) {
      await deleteCheckpoint(repositoryPath, checkpoint.ref, turn.conversationId)
        .catch(() => undefined);
      throw error;
    }
  }

  async captureAfter(
    input: CaptureTurnGitArtifactInput,
    options: TurnGitArtifactOperationOptions = {},
  ): Promise<void> {
    const operation = this.#operationOptions(
      this.#finalizationTimeoutMs,
      options,
    );
    let artifact = this.store.turnGitArtifact(input.turn.id);
    if (!artifact) {
      // A crash before the pre-capture hook cannot be reconstructed honestly.
      this.store.createTurnGitArtifact({
        turnId: input.turn.id,
        beforeCheckpointId: input.checkpointId,
        status: "unavailable",
        completeness: "unavailable",
        failureReason: "No Git snapshot was taken before this turn.",
        createdAt: this.now().toISOString(),
      });
      return;
    }
    if (artifact.status !== "pending") {
      if (
        artifact.capturedAt === null
        || artifact.terminalAssistantMessageId !== (input.terminalAssistantMessageId ?? null)
      ) {
        this.store.completeTurnGitArtifact(input.turn.id, {
          status: artifact.status,
          completeness: artifact.completeness,
          patchState: artifact.patchState,
          capturedAt: this.now().toISOString(),
          terminalAssistantMessageId: input.terminalAssistantMessageId ?? null,
          failureReason: artifact.failureReason,
          absenceReason: artifact.absenceReason ?? null,
        });
      }
      return;
    }
    const stored = this.store.turnGitArtifactStorage(input.turn.id);
    if (
      !stored.beforeRef
      || !stored.beforeFingerprint
      || !stored.repositoryIdentity
      || !stored.worktreeIdentity
    ) {
      this.#completeIfPending(input.turn.id, {
        status: "unavailable",
        completeness: "unavailable",
        patchState: "none",
        capturedAt: this.now().toISOString(),
        terminalAssistantMessageId: input.terminalAssistantMessageId ?? null,
        failureReason: stored.failureReason ?? "The pre-turn Git state was unavailable.",
      });
      return;
    }

    const repositoryPath = this.store.conversationPath(input.turn.conversationId);
    let afterRef: string | null = null;
    this.#activeCaptureTurns.add(input.turn.id);
    try {
      const postSnapshot = await createCheckpoint(
        repositoryPath,
        this.#checkpointDirectory,
        input.turn.conversationId,
        { ...operation, phase: "post-turn" },
      );
      afterRef = postSnapshot.ref;
      const after = await captureGitArtifactState(
        repositoryPath,
        afterRef,
        operation,
      );
      if (
        after.repositoryIdentity !== stored.repositoryIdentity
        || after.worktreeIdentity !== stored.worktreeIdentity
      ) {
        this.#completeIfPending(input.turn.id, {
          afterRef,
          afterFingerprint: after.fingerprint,
          status: "partial",
          completeness: "partial",
          patchState: "none",
          capturedAt: this.now().toISOString(),
          terminalAssistantMessageId: input.terminalAssistantMessageId ?? null,
          failureReason: "The repository or worktree was switched during this turn.",
        });
        return;
      }
      const comparison = await compareGitSnapshots(
        repositoryPath,
        stored.beforeRef,
        afterRef,
        { ...operation, maxBytes: MAX_PATCH_BYTES },
      );
      const digest = await this.#writePatch(comparison.patch);
      this.#completeIfPending(input.turn.id, {
        afterRef,
        afterFingerprint: after.fingerprint,
        files: comparison.files,
        insertions: comparison.insertions,
        deletions: comparison.deletions,
        status: comparison.truncated ? "partial" : "ready",
        completeness: comparison.truncated ? "truncated" : "complete",
        patchState: comparison.patchTruncated ? "truncated" : "available",
        patchDigest: digest,
        capturedAt: this.now().toISOString(),
        terminalAssistantMessageId: input.terminalAssistantMessageId ?? null,
        failureReason: truncatedCaptureReason(comparison),
      });
      this.#activeCaptureTurns.delete(input.turn.id);
      await this.prune();
    } catch (error) {
      this.#recordCleanupFailure(error);
      this.#completeIfPending(input.turn.id, {
        afterRef,
        status: stored.beforeRef ? "partial" : "failed",
        completeness: stored.beforeRef ? "partial" : "unavailable",
        patchState: "failed",
        capturedAt: this.now().toISOString(),
        terminalAssistantMessageId: input.terminalAssistantMessageId ?? null,
        failureReason: safeFailure(error, "post-turn"),
      });
    } finally {
      this.#activeCaptureTurns.delete(input.turn.id);
    }
  }

  /**
   * Completes a post-turn capture without allowing Git work to hold lifecycle
   * settlement indefinitely. Concurrent callers share one finalization and a
   * late capture cannot overwrite the bounded timeout state.
   */
  finalize(input: CaptureTurnGitArtifactInput): Promise<void> {
    const existing = this.#finalizations.get(input.turn.id);
    if (existing) return existing;
    const task = runDatabaseWrite(this.#databaseWrites, () => this.#finalizeBounded(input)).finally(() => {
      if (this.#finalizations.get(input.turn.id) === task) {
        this.#finalizations.delete(input.turn.id);
      }
    });
    this.#finalizations.set(input.turn.id, task);
    return task;
  }

  async reconcile(): Promise<boolean> {
    let existingConversationIds: ReadonlySet<string> = new Set();
    let projectPaths: string[] = [];
    const changed = await runDatabaseWrite(this.#databaseWrites, async () => {
      const result = await this.#reconcileArtifacts();
      if (!this.#lifetime.signal.aborted) {
        existingConversationIds = new Set(this.store.conversationIds());
        projectPaths = this.store.projects().map((project) => project.path).filter(Boolean);
      }
      return result;
    });
    if (!this.#lifetime.signal.aborted && projectPaths.length > 0) {
      await this.#pruneOrphanedCheckpointRefs(existingConversationIds, projectPaths);
    }
    return changed;
  }

  async #reconcileArtifacts(): Promise<boolean> {
    const beforeArtifacts = this.store.turnGitArtifactRevision();
    const beforeCheckpoints = this.store.checkpointExpirationRevision();
    for (const artifact of this.store.pendingTurnGitArtifacts()) {
      if (this.#lifetime.signal.aborted) break;
      const turn = this.store.agentTurn(artifact.turnId);
      if (
        turn.status !== "completed"
        && turn.status !== "failed"
        && turn.status !== "cancelled"
        && turn.status !== "interrupted"
      ) continue;
      await this.finalize({
        turn,
        checkpointId: turn.checkpointId,
        terminalAssistantMessageId: turn.terminalAssistantMessageId,
      });
    }

    if (!this.#lifetime.signal.aborted) {
      this.store.createMissingTurnGitArtifacts((turn) => ({
        turnId: turn.id,
        beforeCheckpointId: turn.checkpointId,
        status: "unavailable",
        completeness: "unavailable",
        failureReason: "No Git snapshot was taken before this turn.",
        createdAt: turn.completedAt ?? turn.updatedAt,
      }));
      await this.prune();
    }
    return this.store.turnGitArtifactRevision() !== beforeArtifacts
      || this.store.checkpointExpirationRevision() !== beforeCheckpoints;
  }

  async settleShutdown(): Promise<void> {
    while (this.#finalizations.size > 0 || this.#pruneInFlight !== null) {
      const pending: Promise<void>[] = [...this.#finalizations.values()];
      if (this.#pruneInFlight) pending.push(this.#pruneInFlight);
      await Promise.allSettled(pending);
    }
    if (this.#cleanupFailure) throw this.#cleanupFailure;
  }

  async #finalizeBounded(input: CaptureTurnGitArtifactInput): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const deadlineAt = Math.min(
      this.#clockMs() + this.#finalizationTimeoutMs,
      this.#shutdownDeadlineAt ?? Number.POSITIVE_INFINITY,
    );
    const work = Promise.resolve().then(() => this.captureAfter(input, {
      deadlineAt,
      signal: controller.signal,
    }));
    const outcome = await Promise.race([
      work.then(() => "captured" as const, () => "failed" as const),
      new Promise<"timed-out">((resolveTimeout) => {
        timeout = setTimeout(
          () => {
            controller.abort(new TurnGitArtifactError(
              "Capturing turn changes timed out.",
            ));
            resolveTimeout("timed-out");
          },
          Math.max(1, deadlineAt - this.#clockMs()),
        );
        timeout.unref?.();
      }),
    ]);
    if (timeout) clearTimeout(timeout);
    if (outcome === "captured") return;

    // Git owns exact process-tree termination when its aggregate deadline or
    // the runtime lifetime signal fires. Do not let a timed-out finalizer race
    // the SQLite close that follows runtime artifact settlement.
    await work.catch(() => undefined);

    // The underlying Git commands have their own process timeouts. This state
    // transition bounds renderer/restart reconciliation and prevents any late
    // command result from replacing the authoritative timeout.
    this.#completeIfPending(input.turn.id, {
      status: "failed",
      completeness: "partial",
      patchState: "failed",
      capturedAt: this.now().toISOString(),
      terminalAssistantMessageId: input.terminalAssistantMessageId ?? null,
      failureReason: outcome === "timed-out"
        ? "Capturing turn changes timed out."
        : "The repository artifact could not be finalized.",
    });
  }

  #completeIfPending(
    turnId: string,
    input: Parameters<RuntimeStore["completeTurnGitArtifact"]>[1],
  ): StoredTurnGitArtifact | null {
    const current = this.store.turnGitArtifact(turnId);
    if (!current || current.status !== "pending") return null;
    return this.store.completeTurnGitArtifact(turnId, input);
  }

  async turnDiff(turnId: string, path?: string): Promise<TurnGitDiffSnapshot> {
    const artifact = this.store.turnGitArtifactStorage(turnId);
    if (path && !artifact.files.some((file) => file.path === path || file.previousPath === path)) {
      throw new TurnGitArtifactError("That file does not belong to this turn artifact.");
    }
    const patch = await this.#readPatch(artifact);
    return {
      artifactId: artifact.id,
      turnId: artifact.turnId,
      title: historicalTitle(artifact),
      completeness: artifact.completeness,
      patchState: artifact.patchState,
      patch,
      truncated: artifact.completeness !== "complete",
      files: artifact.files,
    };
  }

  async settledTurnDiff(turnId: string): Promise<TurnGitDiffSnapshot> {
    await this.#finalizations.get(turnId)?.catch(() => undefined);
    return this.turnDiff(turnId);
  }

  /**
   * `settledTurnDiff` for a caller that cannot wait out the whole
   * finalization: waits at most `timeoutMs` for the turn's capture to finish,
   * and returns null when it is still running, `signal` aborts, or the turn's
   * artifact is still pending with no finalization under way.
   */
  async settledTurnDiffWithin(
    turnId: string,
    options: { signal?: AbortSignal; timeoutMs: number },
  ): Promise<TurnGitDiffSnapshot | null> {
    const finalization = this.#finalizations.get(turnId);
    if (finalization) {
      const waited = await boundedWait(
        finalization.catch(() => undefined),
        options.signal,
        options.timeoutMs,
      );
      if (waited.state !== "done") return null;
    }
    if (options.signal?.aborted) return null;
    const artifact = this.store.turnGitArtifact(turnId);
    if (!artifact || artifact.status === "pending") return null;
    return this.turnDiff(turnId);
  }

  /**
   * The changes an unfinished turn has made so far: its pre-turn snapshot
   * against a short-lived snapshot of the current worktree. The temporary
   * checkpoint uses a private index and Inertia's own ref namespace, and its
   * ref is removed before this returns; the user's index and files are never
   * written.
   *
   * Callers within `LIVE_TURN_DIFF_REUSE_MS` share one comparison. Each
   * caller's signal ends only its own wait; the shared Git work stops when
   * every caller has gone, or after `LIVE_TURN_DIFF_TIMEOUT_MS`.
   */
  async liveTurnDiff(
    turnId: string,
    options: TurnGitArtifactOperationOptions = {},
  ): Promise<LiveTurnDiff> {
    const artifact = this.store.turnGitArtifact(turnId)
      ? this.store.turnGitArtifactStorage(turnId)
      : null;
    if (!artifact) {
      throw new TurnGitArtifactError("This turn's starting repository snapshot has not been captured yet.");
    }
    if (artifact.status !== "pending" || !artifact.beforeRef) {
      this.#liveComparisons.delete(turnId);
      throw new TurnGitArtifactError(
        artifact.failureReason ?? "This turn has no starting repository snapshot to compare against.",
      );
    }
    const beforeRef = artifact.beforeRef;
    let comparison = this.#liveComparisons.get(turnId);
    if (
      comparison
      && (comparison.beforeRef !== beforeRef
        || (comparison.finishedAt !== null
          && this.#clockMs() - comparison.finishedAt >= LIVE_TURN_DIFF_REUSE_MS))
    ) {
      this.#liveComparisons.delete(turnId);
      comparison = undefined;
    }
    if (!comparison) {
      const controller = new AbortController();
      const operation = this.#operationOptions(LIVE_TURN_DIFF_TIMEOUT_MS, {
        deadlineAt: options.deadlineAt,
        signal: controller.signal,
      });
      const created: LiveComparison = {
        beforeRef,
        controller,
        promise: this.#compareLive(artifact.conversationId, artifact.turnId, beforeRef, operation),
        finishedAt: null,
        waiters: 0,
      };
      created.promise.then(
        () => {
          created.finishedAt = this.#clockMs();
          const expiry = setTimeout(() => {
            if (this.#liveComparisons.get(turnId) === created) this.#liveComparisons.delete(turnId);
          }, LIVE_TURN_DIFF_REUSE_MS);
          expiry.unref?.();
        },
        () => {
          if (this.#liveComparisons.get(turnId) === created) this.#liveComparisons.delete(turnId);
        },
      );
      this.#liveComparisons.set(turnId, created);
      comparison = created;
    }
    const shared = comparison;
    shared.waiters += 1;
    let waited: BoundedWait<LiveTurnDiff>;
    try {
      waited = await boundedWait(shared.promise, options.signal);
    } finally {
      shared.waiters -= 1;
    }
    if (waited.state !== "done") {
      if (shared.waiters === 0 && shared.finishedAt === null) {
        shared.controller.abort(new TurnGitArtifactError("The live diff was cancelled."));
        if (this.#liveComparisons.get(turnId) === shared) this.#liveComparisons.delete(turnId);
      }
      throw new TurnGitArtifactError("The live diff was cancelled.");
    }
    return { ...waited.value, files: [...waited.value.files] };
  }

  async #compareLive(
    conversationId: string,
    turnId: string,
    beforeRef: string,
    operation: { deadlineAt: number; signal: AbortSignal },
  ): Promise<LiveTurnDiff> {
    const repositoryPath = this.store.conversationPath(conversationId);
    let afterRef: string | null = null;
    try {
      afterRef = (await createCheckpoint(
        repositoryPath,
        this.#checkpointDirectory,
        conversationId,
        { ...operation, phase: "other" },
      )).ref;
      const comparison = await compareGitSnapshots(
        repositoryPath,
        beforeRef,
        afterRef,
        { ...operation, maxBytes: MAX_PATCH_BYTES },
      );
      return {
        turnId,
        patch: comparison.patch,
        truncated: comparison.truncated,
        patchTruncated: comparison.patchTruncated,
        files: comparison.files,
      };
    } catch (error) {
      this.#recordCleanupFailure(error);
      throw error;
    } finally {
      if (afterRef) {
        await deleteCheckpoint(repositoryPath, afterRef, conversationId)
          .catch(() => undefined);
      }
    }
  }

  async compare(
    earlierTurnId: string,
    laterTurnId: string,
    path?: string,
    deadlineAt?: number,
    signal?: AbortSignal,
  ): Promise<TurnGitDiffSnapshot> {
    if (earlierTurnId === laterTurnId) {
      throw new TurnGitArtifactError("Choose two different turns to compare.");
    }
    const earlier = this.store.turnGitArtifactStorage(earlierTurnId);
    const later = this.store.turnGitArtifactStorage(laterTurnId);
    if (
      !earlier.afterRef
      || !later.afterRef
      || earlier.repositoryIdentity === null
      || earlier.repositoryIdentity !== later.repositoryIdentity
      || earlier.worktreeIdentity === null
      || earlier.worktreeIdentity !== later.worktreeIdentity
    ) {
      throw new TurnGitArtifactError("These turns do not have comparable repository snapshots.");
    }
    const operation = this.#operationOptions(this.#finalizationTimeoutMs, {
      deadlineAt,
      signal,
    });
    let comparison: Awaited<ReturnType<typeof compareGitSnapshots>>;
    try {
      comparison = await compareGitSnapshots(
        this.store.conversationPath(later.conversationId),
        earlier.afterRef,
        later.afterRef,
        {
          ...operation,
          maxBytes: MAX_PATCH_BYTES,
          ...(path ? { paths: [path] } : {}),
        },
      );
    } catch (error) {
      this.#recordCleanupFailure(error);
      throw error;
    }
    return {
      artifactId: `${earlier.id}:${later.id}`,
      turnId: later.turnId,
      title: `Compare ${historicalTitle(earlier).replace("Changed by ", "")} → ${historicalTitle(later).replace("Changed by ", "")}`,
      completeness: comparison.truncated ? "truncated" : "complete",
      patchState: comparison.patchTruncated ? "truncated" : "available",
      patch: comparison.patch,
      truncated: comparison.truncated,
      files: comparison.files,
    };
  }

  async prune(): Promise<void> {
    if (this.#pruneInFlight) {
      this.#pruneQueued = true;
      await this.#pruneInFlight;
      return;
    }
    const task = runDatabaseWrite(this.#databaseWrites, () => this.#runPruneLoop()).finally(() => {
      if (this.#pruneInFlight === task) this.#pruneInFlight = null;
    });
    this.#pruneInFlight = task;
    await task;
  }

  async #runPruneLoop(): Promise<void> {
    do {
      this.#pruneQueued = false;
      if (this.#lifetime.signal.aborted) return;
      await this.#prunePatches();
      if (this.#lifetime.signal.aborted) return;
      await this.#pruneCheckpointRefs();
    } while (this.#pruneQueued && !this.#lifetime.signal.aborted);
  }

  async #prunePatches(): Promise<void> {
    try {
      await mkdir(this.#patchDirectory, { recursive: true, mode: 0o700 });
      const entries = await readdir(this.#patchDirectory, { withFileTypes: true });
      const candidates = (await Promise.all(entries.flatMap((entry) => {
        const match = /^([0-9a-f]{64})\.gz$/u.exec(entry.name);
        if (!entry.isFile() || !match) return [];
        const path = join(this.#patchDirectory, entry.name);
        return [stat(path).then((info) => ({
          digest: match[1]!,
          path,
          size: info.size,
          modifiedAt: info.mtimeMs,
        })).catch(() => null)];
      }))).filter((entry): entry is NonNullable<typeof entry> => entry !== null)
        .sort((left, right) => right.modifiedAt - left.modifiedAt || left.digest.localeCompare(right.digest, "en"));
      let retainedBytes = 0;
      let retainedCount = 0;
      for (const entry of candidates) {
        retainedBytes += entry.size;
        retainedCount += 1;
        if (retainedCount <= MAX_RETAINED_PATCHES && retainedBytes <= MAX_RETAINED_BYTES) continue;
        await rm(entry.path, { force: true });
        this.store.expireTurnGitPatch(entry.digest);
      }
    } catch (error) {
      console.warn("Turn Git patch pruning failed; will retry at next prune.", {
        reason: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240),
      });
      this.#reportIncident?.({
        code: "git.command-failed",
        outcome: "failed",
        context: { commandType: "checkpoint.prune" },
        metadata: gitFailureMetadata(error),
      });
    }
  }

  async #pruneCheckpointRefs(): Promise<void> {
    const operation = this.#operationOptions(this.#finalizationTimeoutMs);
    try {
      await pruneCheckpointRefs(this.store, {
        policy: this.#retentionPolicy,
        now: this.now,
        deadlineAt: operation.deadlineAt,
        signal: operation.signal,
        isConversationProtected: this.#isConversationProtected,
        isTurnProtected: (turnId) => this.#activeCaptureTurns.has(turnId) || this.#liveComparisons.has(turnId),
        reportIncident: this.#reportIncident,
        onFailure: this.#onPruneFailure,
        deleteRefs: this.#deleteCheckpointRefs,
      });
    } catch (error) {
      this.#recordCleanupFailure(error);
      if (!isGitProcessTreeTerminationFailure(error)) {
        console.warn("Checkpoint ref pruning failed; will retry at next prune.", {
          reason: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240),
        });
        this.#reportIncident?.({
          code: "git.command-failed",
          outcome: "failed",
          context: { commandType: "checkpoint.prune" },
          metadata: gitFailureMetadata(error),
        });
      }
    }
  }

  async #pruneOrphanedCheckpointRefs(
    existingConversationIds: ReadonlySet<string>,
    projectPaths: readonly string[],
  ): Promise<void> {
    if (this.#lifetime.signal.aborted) return;
    const operation = this.#operationOptions(this.#finalizationTimeoutMs);
    const visited = new Set<string>();
    for (const projectPath of projectPaths) {
      if (this.#lifetime.signal.aborted || operation.signal.aborted) break;
      if (!projectPath || visited.has(projectPath) || !(await mayBeInsideGitRepository(projectPath))) continue;
      visited.add(projectPath);
      try {
        await pruneOrphanedCheckpointRefs(projectPath, existingConversationIds, {
          deadlineAt: operation.deadlineAt,
          signal: operation.signal,
        });
      } catch (error) {
        this.#recordCleanupFailure(error);
      }
    }
  }

  async #writePatch(patch: string): Promise<string> {
    const content = Buffer.from(patch, "utf8");
    if (content.length > MAX_PATCH_BYTES) {
      throw new TurnGitArtifactError("The historical patch exceeded its storage limit.");
    }
    const digest = createHash("sha256").update(content).digest("hex");
    const compressed = await compressPatch(content, { level: 9 });
    if (compressed.length > MAX_COMPRESSED_BYTES) {
      throw new TurnGitArtifactError("The compressed historical patch exceeded its storage limit.");
    }
    await mkdir(this.#patchDirectory, { recursive: true, mode: 0o700 });
    const target = this.#patchPath(digest);
    try {
      const handle = await open(target, "wx", 0o600);
      try {
        await handle.writeFile(compressed);
      } finally {
        await handle.close();
      }
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      if (code !== "EEXIST") throw error;
      const reusedAt = new Date();
      await utimes(target, reusedAt, reusedAt);
    }
    return digest;
  }

  async #readPatch(artifact: StoredTurnGitArtifact): Promise<string> {
    if (
      !artifact.patchDigest
      || (artifact.patchState !== "available" && artifact.patchState !== "truncated")
    ) {
      throw new TurnGitArtifactError(
        artifact.patchState === "expired"
          ? "This historical patch has expired; its file summary remains available."
          : artifact.failureReason ?? "This historical patch is unavailable.",
      );
    }
    const compressed = await readFile(this.#patchPath(artifact.patchDigest)).catch(() => null);
    if (!compressed || compressed.length > MAX_COMPRESSED_BYTES) {
      this.store.expireTurnGitPatch(artifact.patchDigest);
      throw new TurnGitArtifactError("This historical patch is no longer available.");
    }
    let content: Buffer;
    try {
      content = await decompressPatch(compressed, { maxOutputLength: MAX_PATCH_BYTES + 1 });
    } catch {
      throw new TurnGitArtifactError("This historical patch could not be read safely.");
    }
    if (
      content.length > MAX_PATCH_BYTES
      || createHash("sha256").update(content).digest("hex") !== artifact.patchDigest
    ) {
      throw new TurnGitArtifactError("This historical patch failed integrity validation.");
    }
    return content.toString("utf8");
  }

  #patchPath(digest: string): string {
    if (!DIGEST.test(digest)) throw new TurnGitArtifactError("The artifact digest is invalid.");
    return join(this.#patchDirectory, `${digest}.gz`);
  }

  #recordCleanupFailure(error: unknown): void {
    if (isGitProcessTreeTerminationFailure(error)) {
      this.#cleanupFailure ??= error;
    }
  }
}
