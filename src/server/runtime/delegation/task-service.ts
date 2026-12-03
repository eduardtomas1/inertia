import type { AgentTurn } from "../../../shared/contracts";
import {
  isTerminalDelegatedDeliveryState,
  MAX_DELEGATED_TASK_TITLE_CHARS,
  type ConversationDelegation,
  type DelegatedTask,
  type DelegatedTaskView,
} from "../../../shared/orchestration-delegation";
import type { RunInterruptCause } from "../../../shared/orchestration-run-control";
import { createHash, randomUUID } from "node:crypto";

import type { RuntimeStore } from "../../database";
import {
  DelegationError,
  type CreateDelegatedTaskInput,
  type DelegationRepository,
} from "../../orchestration-v2/delegation-repository";
import {
  delegationRecoveryParents,
  finalizeRecoveredTasks,
  MAX_DELEGATION_FINALIZE_PASSES,
  settleRecoveredDelivery,
  upgradeInterruptedWaits,
} from "../../orchestration-v2/delegation-recovery";
import type { StoredLimitResetPlan } from "../../persistence/limit-reset-repository";
import type { RestartContinuationPlan } from "../../persistence/restart-continuation-repository";
import { RuntimeRequestError } from "../../runtime-errors";
import { registerDelegationSubtreeCancel, requestAgentStop, SUPERSEDED_STOP_CODE } from "../commands/agent-stop-command";
import {
  limitResetCancel,
  onScheduledPlanSettled,
  scheduledPlanSettled,
  type ScheduledPlanSettlement,
} from "../scheduled-plan-settlements";
import { liveProviderRunOwnership } from "../turns/turn-checkout-activity";
import type { TurnController } from "../turns/turn-controller";
import { sameTurnOwner, type TurnOwnerIdentity } from "../turns/turn-ownership";
import { beginDelegatedWait, childQuestionWakeCoordinatorForStore } from "./child-question-wake";
import { activeTaskTurn, decorateDelegationNeedsAction, delegatedTaskView, type DelegationInteractions } from "./task-view";
import {
  clampDelegatedWaitTimeout,
  DelegatedTaskSignals,
  DelegatedWaitAbortedError,
  waitForDelegatedTask,
  type DelegatedWaitOutcome,
} from "./task-wait";

export type DelegationTaskErrorCode =
  | "task_not_cancellable"
  | "nothing_to_send";

export class DelegationTaskError extends Error {
  constructor(readonly code: DelegationTaskErrorCode, message: string) {
    super(message);
    this.name = "DelegationTaskError";
  }
}

export interface DelegationQueue {
  offerDelegated(conversationId: string): Promise<void>;
  sendDelegated(conversationId: string): Promise<void>;
  schedule?(conversationId: string): Promise<void>;
}

export interface DelegationTaskServiceDependencies {
  store: RuntimeStore;
  turns: TurnController;
  interactions: DelegationInteractions;
  queue(): DelegationQueue | undefined;
  changed?(conversationIds: readonly string[]): void;
  lineageChanged?(childConversationId: string): void;
  automaticWakes?(): boolean;
  onParentTurnSettled?(parentConversationId: string): void | Promise<unknown>;
  pollMs?: number;
  offerRetryDelayMs?(attempt: number): number;
  steerCoalescing?: DelegatedSteerCoalescing;
}

export interface DelegatedSteerCoalescing {
  quietMs: number;
  maxMs: number;
}

export const DEFAULT_DELEGATED_STEER_COALESCING: DelegatedSteerCoalescing = { quietMs: 2_500, maxMs: 10_000 };

export interface DelegationCaller {
  conversationId: string;
  turnId: string;
}

export interface DelegationCancelTarget {
  task: DelegatedTask;
  identity: { turnId: string; runId: string } | null;
}

export interface DelegationFollowUpInput {
  parentConversationId: string;
  childConversationId: string;
  operationId: string;
  sourceTurnId: string;
  sourceRunId: string;
  childTurn: { id: string; runId: string };
  via: "send" | "steer";
}

const MAX_PROPAGATION_DEPTH = 4;
const MAX_OFFER_RETRIES = 3;
const DEFAULT_OFFER_RETRY_DELAY_MS = (attempt: number): number => 250 * 2 ** (attempt - 1);
const CONTINUATION_DISMISSED = "The delegated task was cancelled.";

const servicesByStore = new WeakMap<object, DelegationTaskService>();

export function delegationTaskServiceForStore(store: object): DelegationTaskService | undefined {
  return servicesByStore.get(store);
}

function followUpTitle(title: string): string {
  return Array.from(`Follow-up: ${title}`).slice(0, MAX_DELEGATED_TASK_TITLE_CHARS).join("").trim();
}

export class DelegationTaskService {
  readonly signals = new DelegatedTaskSignals();
  readonly #offerRetries = new Map<string, { attempt: number; timer: ReturnType<typeof setTimeout> }>();
  readonly #steerHolds = new Map<string, { since: number; timer: ReturnType<typeof setTimeout> }>();
  readonly #unregisterSubtreeCancel: () => void;
  #disposed = false;

  dispose(): void {
    this.#disposed = true;
    this.#unregisterSubtreeCancel();
    if (servicesByStore.get(this.dependencies.store) === this) {
      servicesByStore.delete(this.dependencies.store);
    }
    for (const pending of this.#offerRetries.values()) clearTimeout(pending.timer);
    this.#offerRetries.clear();
    for (const hold of this.#steerHolds.values()) clearTimeout(hold.timer);
    this.#steerHolds.clear();
  }

  constructor(private readonly dependencies: DelegationTaskServiceDependencies) {
    servicesByStore.set(dependencies.store, this);
    this.#unregisterSubtreeCancel = registerDelegationSubtreeCancel(
      dependencies.store,
      (parentConversationId, actor) => this.cancelSubtree(parentConversationId, actor),
    );
    onScheduledPlanSettled(dependencies.store, (settlement) => {
      void this.onPlanSettled(settlement).catch(() => undefined);
    });
  }

  automaticWakes(): boolean {
    return this.dependencies.automaticWakes?.() ?? true;
  }

  private get delegation(): DelegationRepository {
    return this.dependencies.store.orchestration.delegation;
  }

  private lane<T>(parentConversationId: string, command: () => T): Promise<T> {
    return this.dependencies.store.orchestration.lanes.run(parentConversationId, command);
  }

  private changed(conversationIds: readonly string[]): void {
    this.dependencies.changed?.([...new Set(conversationIds)]);
  }

  view(taskId: string, extra: { waitTimedOut?: boolean } = {}): DelegatedTaskView {
    return delegatedTaskView(this.delegation, this.dependencies.interactions, taskId, extra);
  }

  decorateDetail(detail: ConversationDelegation | undefined): ConversationDelegation | undefined {
    return decorateDelegationNeedsAction(this.delegation, this.dependencies.interactions, detail);
  }

  owned(callerConversationId: string, taskId: string): DelegatedTask {
    return this.delegation.ownedTask(callerConversationId, taskId);
  }

  latestTaskFor(parentConversationId: string, childConversationId: string): DelegatedTaskView | null {
    const task = this.delegation.reads.tasks("parent_conversation_id = ? AND child_conversation_id = ?",
      parentConversationId, childConversationId).at(-1);
    return task ? this.view(task.taskId) : null;
  }

  async create(input: CreateDelegatedTaskInput): Promise<DelegatedTask> {
    const task = await this.lane(input.parentConversationId, () => {
      const created = this.delegation.create(input);
      this.holdWakesWhileOff(created.parentConversationId, created.taskId);
      return created;
    });
    this.dependencies.lineageChanged?.(task.childConversationId);
    this.changed([task.parentConversationId, task.childConversationId]);
    return task;
  }

  async followUp(input: DelegationFollowUpInput): Promise<string | null> {
    const taskId = await this.lane(input.parentConversationId, () => {
      const target = this.delegation.followUpTarget(input.parentConversationId, input.childConversationId);
      if (!target) return null;
      if (target.kind === "attach") {
        this.delegation.attach(target.taskId, input.childTurn.id, input.via);
        return target.taskId;
      }
      const original = this.delegation.get(target.taskId);
      if (input.via === "steer" || !original) return null;
      const created = this.delegation.create({
        operationId: input.operationId, kind: "follow-up", originalTaskId: original.taskId,
        parentConversationId: input.parentConversationId, sourceTurnId: input.sourceTurnId, sourceRunId: input.sourceRunId,
        childConversationId: input.childConversationId, firstChildTurnId: input.childTurn.id, firstChildRunId: input.childTurn.runId,
        title: followUpTitle(original.title), role: original.role, route: original.route, accessMode: original.accessMode,
        interactionMode: original.interactionMode, workspace: original.workspace, completionWake: "always",
      });
      this.holdWakesWhileOff(created.parentConversationId, created.taskId);
      return created.taskId;
    });
    if (taskId) this.changed([input.parentConversationId, input.childConversationId]);
    return taskId;
  }

  async status(caller: DelegationCaller, taskId: string): Promise<DelegatedTaskView> {
    const task = this.owned(caller.conversationId, taskId);
    return await this.lane(task.parentConversationId, () => {
      this.acknowledgeIfTerminal(taskId, caller.turnId);
      return this.view(taskId);
    });
  }

  async acknowledgeRead(caller: DelegationCaller, taskId: string): Promise<boolean> {
    const task = this.delegation.get(taskId);
    if (!task || task.parentConversationId !== caller.conversationId) return false;
    const acknowledged = await this.lane(task.parentConversationId, () => {
      const before = this.delegation.get(taskId)?.delivery.state ?? null;
      this.acknowledgeIfTerminal(taskId, caller.turnId);
      const after = this.delegation.get(taskId)?.delivery.state ?? null;
      return after === "acknowledged" && before !== "acknowledged";
    });
    if (acknowledged) {
      await this.offer([task.parentConversationId]);
      this.changed([task.parentConversationId]);
      this.signals.notify();
    }
    return acknowledged;
  }

  async wait(caller: DelegationCaller, taskId: string, timeoutMs: number | undefined, signal: AbortSignal):
    Promise<DelegatedTaskView> {
    const task = this.owned(caller.conversationId, taskId);
    let outcome: DelegatedWaitOutcome;
    const releaseWait = beginDelegatedWait(this.dependencies.store, taskId);
    try {
      ({ outcome } = await waitForDelegatedTask({
        read: () => this.view(taskId),
        subscribe: (listener) => this.signals.subscribe(listener),
        timeoutMs: clampDelegatedWaitTimeout(timeoutMs),
        signal,
        ...(this.dependencies.pollMs === undefined ? {} : { pollMs: this.dependencies.pollMs }),
      }));
    } catch (error) {
      if (error instanceof DelegatedWaitAbortedError) {
        await this.lane(task.parentConversationId, () => {
          const current = this.delegation.get(taskId);
          if (current?.completionWake === "settled_only" && current.wakeArmed) {
            this.delegation.setWakePolicy(taskId, "always", "wait-aborted", caller.turnId);
          }
        });
        await this.offer([task.parentConversationId]);
        this.changed([task.parentConversationId]);
      }
      throw error;
    } finally {
      releaseWait();
    }
    const view = await this.lane(task.parentConversationId, () => {
      if (outcome === "terminal") {
        this.acknowledgeIfTerminal(taskId, caller.turnId);
      } else {
        const current = this.delegation.get(taskId);
        if (current?.completionWake === "settled_only" && current.wakeArmed) {
          this.delegation.setWakePolicy(taskId, "always", outcome === "timeout" ? "wait-timeout" : "wait-needs-action",
            caller.turnId);
        }
      }
      return this.view(taskId, { waitTimedOut: outcome === "timeout" });
    });
    await this.offer([task.parentConversationId]);
    this.changed([task.parentConversationId]);
    return view;
  }

  prepareCancel(
    callerConversationId: string | null,
    taskId: string,
  ): DelegationCancelTarget {
    const task = callerConversationId === null ? this.requireTask(taskId) : this.owned(callerConversationId, taskId);
    const target = this.cancelTarget(task);
    const evaluation = this.delegation.reads.evaluate(task);
    const isOrphan = !evaluation.hasPendingChildTurns && !evaluation.resultTurn;
    if (task.status === "running" && !isOrphan && !target.identity && !this.nestedUnresolved(task).length
      && !this.armedLimitPlan(task) && !this.pendingContinuation(task) && !this.hasActiveChildQueue(task)
      && evaluation.workState !== "waiting_for_children") {
      throw new DelegationTaskError("task_not_cancellable",
        "The delegated task has no running turn, agents of its own or armed resume to cancel.");
    }
    return target;
  }

  async cancel(
    target: DelegationCancelTarget,
    actor: string,
    visited: Set<string> = new Set(),
  ): Promise<{ taskId: string; status: "cancel_requested" | Exclude<DelegatedTask["status"], "running"> }> {
    const { task } = target;
    if (visited.has(task.taskId)) {
      return { taskId: task.taskId, status: task.status === "running" ? "cancel_requested" : task.status };
    }
    visited.add(task.taskId);
    const child = task.childConversationId;
    const cancelRecorded = await this.lane(task.parentConversationId, () =>
      this.delegation.requestCancel(task.taskId, target.identity?.runId ?? null, actor));
    if (target.identity && sameTurnOwner(this.dependencies.turns.activeIdentity(child), target.identity)) {
      await this.stopChildTurn(child, target.identity, actor);
    }
    this.withdrawAgentChildQueueItems(child);
    const plan = this.armedLimitPlan(task);
    if (plan) this.cancelLimitPlan(plan);
    const continuation = this.pendingContinuation(task);
    if (continuation) this.dependencies.store.restartContinuations.cancel(continuation, CONTINUATION_DISMISSED);
    for (const nested of this.nestedUnresolved(task)) {
      await this.cancel(this.cancelTarget(nested), actor, visited);
    }
    await this.lane(task.parentConversationId, () => {
      if (actor === "user-stop") this.delegation.finalizeIfReady(task.taskId);
      const result = this.delegation.get(task.taskId)?.result ?? null;
      if (actor === "user-stop" && result !== null && (!cancelRecorded || result.status !== "cancelled")) {
        this.delegation.setWakeArmed(task.taskId, false, actor);
        return;
      }
      this.delegation.dispose(task.taskId, "cancelled", actor);
      this.delegation.finalizeIfReady(task.taskId);
    });
    const affected = await this.propagate(child);
    await this.offer(affected);
    this.changed([task.parentConversationId, child, ...affected]);
    this.signals.notify();
    return { taskId: task.taskId, status: task.status === "running" ? "cancel_requested" : task.status };
  }

  async cancelSubtree(
    parentConversationId: string,
    actor: string,
    visited: Set<string> = new Set(),
  ): Promise<string[]> {
    const deleting = actor === "user-delete";
    const cancelled: string[] = [];
    for (const snapshot of this.delegation.tasksForParent(parentConversationId)) {
      if (visited.has(snapshot.taskId)) continue;
      const task = this.delegation.get(snapshot.taskId);
      if (!task) continue;
      const undelivered = task.result !== null && !isTerminalDelegatedDeliveryState(task.delivery.state);
      if (task.status !== "running" && !(deleting && undelivered)) continue;
      if (!deleting && task.result !== null) continue;
      await this.cancel(this.cancelTarget(task), actor, visited);
      cancelled.push(task.taskId);
    }
    if (!deleting) {
      const finished = this.delegation.tasksForParent(parentConversationId).filter((task) => task.status !== "running"
        && task.wakeArmed && !isTerminalDelegatedDeliveryState(task.delivery.state));
      if (finished.length) {
        await this.lane(parentConversationId, () => {
          for (const task of finished) this.delegation.setWakeArmed(task.taskId, false, actor);
        });
        this.changed([parentConversationId]);
        this.signals.notify();
      }
    }
    return cancelled;
  }

  async dismiss(parentConversationId: string, taskIds: readonly string[] | undefined, actor: string): Promise<string[]> {
    const disposed = await this.lane(parentConversationId, () => {
      const tasks = taskIds === undefined
        ? this.delegation.tasksForParent(parentConversationId).filter(({ result }) => result !== null)
        : taskIds.map((taskId) => {
          const task = this.delegation.get(taskId);
          if (!task || task.parentConversationId !== parentConversationId) {
            throw new DelegationError("not-owned", "That delegated task does not belong to this chat.");
          }
          return task;
        });
      return tasks.filter(({ taskId }) => this.delegation.dispose(taskId, "user-dismiss", actor)).map(({ taskId }) => taskId);
    });
    this.changed([parentConversationId]);
    this.signals.notify();
    return disposed;
  }

  async send(parentConversationId: string): Promise<{ taskIds: string[]; generation: number }> {
    const parent = this.dependencies.store.conversation(parentConversationId);
    if (parent.archivedAt !== null) throw new DelegationError("invalid-request", "Unarchive this chat before sending results.");
    await this.lane(parentConversationId, () => this.delegation.planDelivery(parentConversationId, "user"));
    const entry = this.dependencies.store.queuedMessages.activeDelegatedDelivery(parentConversationId);
    const attribution = entry?.delegatedCompletion;
    if (!attribution) throw new DelegationTaskError("nothing_to_send", "No delegated results are waiting to be sent.");
    this.changed([parentConversationId]);
    await this.dependencies.queue()?.sendDelegated(parentConversationId);
    return { taskIds: [...attribution.taskIds], generation: attribution.generation };
  }

  async setWake(taskId: string, armed: boolean, actor: string): Promise<DelegatedTaskView> {
    const task = this.requireTask(taskId);
    if (armed && task.completionWake === "never") {
      throw new DelegationError("invalid-request", "This task was delegated without an automatic continue.");
    }
    await this.lane(task.parentConversationId, () => this.delegation.setWakeArmed(taskId, armed, actor));
    await this.offer([task.parentConversationId]);
    this.changed([task.parentConversationId]);
    return this.view(taskId);
  }

  async onTurnSettled(turn: AgentTurn): Promise<void> {
    const conversationId = turn.conversationId;
    const affected = new Set<string>();
    if (this.isParent(conversationId)) {
      await this.lane(conversationId, () => {
        if (turn.status === "cancelled") {
          this.delegation.disarm({ parentConversationId: conversationId, scope: "conversation", sourceTurnId: null,
            reason: "stop", trigger: turn.id });
        } else if (turn.status === "failed" && !this.limitHeld(turn)) {
          this.delegation.disarm({ parentConversationId: conversationId, scope: "source-turn", sourceTurnId: turn.id,
            reason: "source-failed", trigger: turn.id });
        }
        this.delegation.settleDelivery(conversationId, turn.id);
        this.delegation.planDelivery(conversationId);
      });
      if (turn.status !== "cancelled") {
        const catchUp = this.dependencies.onParentTurnSettled
          ?? ((parentId: string) => childQuestionWakeCoordinatorForStore(this.dependencies.store)?.onParentTurnSettled(parentId));
        await Promise.resolve(catchUp(conversationId)).catch(() => undefined);
      }
      affected.add(conversationId);
    }
    for (const parent of await this.propagate(conversationId)) affected.add(parent);
    await this.offer([...affected]);
    this.changed([...affected, conversationId]);
    this.signals.notify();
  }

  async onPlanSettled(settlement: ScheduledPlanSettlement): Promise<void> {
    const { conversationId } = settlement;
    const affected = new Set<string>();
    if (settlement.kind === "limit-reset" && this.isParent(conversationId)) {
      const released = await this.lane(conversationId, () => {
        const latest = this.delegation.reads.latestTurn(conversationId);
        if (latest?.id !== settlement.turnId || latest.status !== "failed") return false;
        this.delegation.disarm({ parentConversationId: conversationId, scope: "source-turn", sourceTurnId: settlement.turnId,
          reason: "source-failed", trigger: `limit-reset:${settlement.planId}:${settlement.state}` });
        this.delegation.planDelivery(conversationId);
        return true;
      });
      if (released) affected.add(conversationId);
    }
    for (const parent of await this.propagate(conversationId)) affected.add(parent);
    await this.offer([...affected]);
    this.changed([...affected, conversationId]);
    this.signals.notify();
  }

  async automaticWakesTurnedOff(trigger: string): Promise<void> {
    if (this.automaticWakes()) return;
    const parents = [...new Set(this.delegation.reads.tasks(`wake_armed = 1
      AND (delivery_state IS NULL OR delivery_state IN ('pending','claimed'))`).map(({ parentConversationId }) => parentConversationId))];
    for (const parent of parents) {
      await this.lane(parent, () => this.delegation.disarm({ parentConversationId: parent, scope: "conversation",
        sourceTurnId: null, reason: "setting-off", trigger })).catch(() => undefined);
    }
    this.changed(parents);
    this.signals.notify();
  }

  async recover(): Promise<void> {
    const parents = delegationRecoveryParents(this.delegation.reads);
    const step = async (parent: string, command: () => void): Promise<void> => {
      await this.lane(parent, command).catch((error: unknown) => {
        console.warn("Delegated task recovery did not finish for a chat.", error instanceof Error ? error.message : "unknown error");
      });
    };
    const automatic = this.automaticWakes();
    const trigger = `recovery:${randomUUID()}`;
    for (const parent of parents) {
      await step(parent, () => {
        if (!automatic) {
          this.delegation.disarm({ parentConversationId: parent, scope: "conversation", sourceTurnId: null,
            reason: "setting-off", trigger });
        }
        upgradeInterruptedWaits(this.delegation, parent);
      });
    }
    for (let pass = 0; pass < MAX_DELEGATION_FINALIZE_PASSES; pass += 1) {
      let finalized = 0;
      for (const parent of parents) {
        await step(parent, () => { finalized += finalizeRecoveredTasks(this.delegation, parent).length; });
      }
      if (!finalized) break;
    }
    for (const parent of parents) {
      await step(parent, () => {
        settleRecoveredDelivery(this.delegation, parent);
        this.delegation.planDelivery(parent);
      });
    }
    this.changed(parents);
    this.signals.notify();
  }

  async onChildEvidence(childConversationId: string): Promise<void> {
    const affected = await this.propagate(childConversationId);
    await this.offer(affected);
    this.changed(affected);
    this.signals.notify();
  }

  async onArchived(conversationId: string): Promise<void> {
    if (!this.isParent(conversationId)) return;
    await this.lane(conversationId, () => this.delegation.disarm({ parentConversationId: conversationId,
      scope: "conversation", sourceTurnId: null, reason: "archive", trigger: `archive:${Date.now()}` }));
    this.changed([conversationId]);
  }

  isParent(conversationId: string): boolean {
    return this.delegation.reads.taskIds("parent_conversation_id = ?", conversationId).length > 0
      || this.delegation.mailbox(conversationId) !== null;
  }

  isDelegatedChild(conversationId: string): boolean {
    return this.delegation.upstreamParents(conversationId).length > 0;
  }

  private async propagate(childConversationId: string, depth = 0): Promise<string[]> {
    const affected: string[] = [];
    for (const parent of this.delegation.upstreamParents(childConversationId)) {
      const change = await this.lane(parent, () => this.delegation.onChildChanged(childConversationId));
      for (const upstream of change.upstream) {
        affected.push(upstream);
        if (depth < MAX_PROPAGATION_DEPTH) affected.push(...await this.propagate(upstream, depth + 1));
      }
    }
    return affected;
  }

  private async offer(conversationIds: readonly string[], held = false): Promise<void> {
    if (this.#disposed) return;
    const queue = this.dependencies.queue();
    if (!queue) return;
    for (const conversationId of new Set(conversationIds)) {
      if (this.#disposed) return;
      if (!this.hasActiveDelegatedDelivery(conversationId)) {
        this.clearOfferRetry(conversationId);
        this.clearSteerHold(conversationId);
        continue;
      }
      if (!held && this.holdSteer(conversationId)) continue;
      this.clearSteerHold(conversationId);
      try {
        await queue.offerDelegated(conversationId);
        this.clearOfferRetry(conversationId);
      } catch (error) {
        this.scheduleOfferRetry(conversationId, error);
      }
    }
  }

  private holdSteer(conversationId: string): boolean {
    const { quietMs, maxMs } = this.dependencies.steerCoalescing ?? DEFAULT_DELEGATED_STEER_COALESCING;
    if (quietMs <= 0 || !this.dependencies.turns.isActive(conversationId)) return false;
    const now = Date.now();
    const previous = this.#steerHolds.get(conversationId);
    const since = previous?.since ?? now;
    const delayMs = Math.min(quietMs, since + maxMs - now);
    if (previous) clearTimeout(previous.timer);
    if (delayMs <= 0) {
      this.#steerHolds.delete(conversationId);
      return false;
    }
    const timer = setTimeout(() => {
      if (this.#disposed || this.#steerHolds.get(conversationId)?.timer !== timer) return;
      this.#steerHolds.delete(conversationId);
      void this.offer([conversationId], true).catch((error: unknown) => {
        console.warn("Delegated delivery offer did not finish.", error instanceof Error ? error.message : "unknown error");
      });
    }, delayMs);
    timer.unref?.();
    this.#steerHolds.set(conversationId, { since, timer });
    return true;
  }

  private clearSteerHold(conversationId: string): void {
    const hold = this.#steerHolds.get(conversationId);
    if (!hold) return;
    clearTimeout(hold.timer);
    this.#steerHolds.delete(conversationId);
  }

  private hasActiveDelegatedDelivery(conversationId: string): boolean {
    return this.dependencies.store.queuedMessages.activeDelegatedDelivery(conversationId) !== null
      || this.dependencies.store.orchestration.queue.listActive(conversationId)
        .some((item) => item.kind === "delegated-results");
  }

  private clearOfferRetry(conversationId: string): void {
    const pending = this.#offerRetries.get(conversationId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.#offerRetries.delete(conversationId);
  }

  private scheduleOfferRetry(conversationId: string, error: unknown): void {
    if (this.#disposed) return;
    const previous = this.#offerRetries.get(conversationId);
    const attempt = (previous?.attempt ?? 0) + 1;
    if (previous) clearTimeout(previous.timer);
    const detail = error instanceof Error ? error.message : "unknown error";
    if (attempt > MAX_OFFER_RETRIES) {
      this.#offerRetries.delete(conversationId);
      console.warn("Delegated delivery offer retries exhausted.", detail);
      return;
    }
    console.warn(`Delegated delivery offer failed (attempt ${attempt}/${MAX_OFFER_RETRIES}); scheduling retry.`, detail);
    const delayMs = Math.max(0, (this.dependencies.offerRetryDelayMs ?? DEFAULT_OFFER_RETRY_DELAY_MS)(attempt));
    const timer = setTimeout(() => {
      if (this.#disposed || this.#offerRetries.get(conversationId)?.timer !== timer) return;
      void this.offer([conversationId], true).catch((error: unknown) => {
        console.warn("Delegated delivery offer retry did not finish.", error instanceof Error ? error.message : "unknown error");
      });
    }, delayMs);
    timer.unref?.();
    this.#offerRetries.set(conversationId, { attempt, timer });
  }

  private async stopChildTurn(conversationId: string, owner: TurnOwnerIdentity, actor: string): Promise<void> {
    const cause: RunInterruptCause = actor.startsWith("user-") ? "user" : "agent";
    const actorId = actor.startsWith("user-") ? "human" : "agent";
    const rawCommandId = `delegation-cancel:${actor}:${owner.turnId}`;
    const commandId = rawCommandId.length <= 240
      ? rawCommandId
      : `delegation-cancel:${createHash("sha256").update(rawCommandId).digest("hex")}`;
    const command = {
      type: "agent.stop",
      requestId: commandId,
      payload: { conversationId, expectedTurnId: owner.turnId, expectedRunId: owner.runId },
    };
    try {
      await requestAgentStop(
        { store: this.dependencies.store, turns: this.dependencies.turns },
        {
          conversationId,
          expectedTurnId: owner.turnId,
          expectedRunId: owner.runId,
          cause,
          rejection: null,
          source: { actorId, commandId, command },
        },
      );
    } catch (error) {
      if (error instanceof RuntimeRequestError && error.code === SUPERSEDED_STOP_CODE) return;
      throw error;
    }
    await this.dependencies.turns.waitForProviderCleanup([conversationId]);
    const ownsProvider = liveProviderRunOwnership(
      this.dependencies.store,
      this.dependencies.store.providerRunOwnership.forConversation(conversationId),
    ).some((run) => sameTurnOwner(run, owner));
    if (ownsProvider || sameTurnOwner(this.dependencies.turns.activeIdentity(conversationId), owner)) {
      throw new Error("Stop was requested, but exact provider cleanup was not confirmed.");
    }
  }

  private hasActiveChildQueue(task: DelegatedTask): boolean {
    return this.dependencies.store.orchestration.queue.listActive(task.childConversationId).length > 0
      || this.dependencies.store.queuedMessages.list(task.childConversationId).length > 0;
  }

  private withdrawAgentChildQueueItems(childConversationId: string): void {
    const active = this.dependencies.store.orchestration.queue.listActive(childConversationId);
    for (const item of active) {
      if (item.createdBy !== "agent" || (item.state !== "waiting" && item.state !== "blocked")) continue;
      try {
        this.dependencies.store.orchestration.queue.cancel({
          conversationId: childConversationId,
          itemId: item.id,
          reason: "withdrawn",
          detail: CONTINUATION_DISMISSED,
        });
      } catch {
        // Ignore race if the item already transitioned before cancellation.
      }
    }
  }

  private acknowledgeIfTerminal(taskId: string, observerTurnId: string): void {
    if (this.delegation.get(taskId)?.status === "running") this.delegation.finalizeIfReady(taskId);
    const task = this.delegation.get(taskId);
    if (task?.result && !isTerminalDelegatedDeliveryState(task.delivery.state)) this.delegation.acknowledge(taskId, observerTurnId);
  }

  private requireTask(taskId: string): DelegatedTask {
    const task = this.delegation.get(taskId);
    if (!task) throw new DelegationError("not-found", "That delegated task does not exist.");
    return task;
  }

  private cancelTarget(task: DelegatedTask): DelegationCancelTarget {
    const turn = activeTaskTurn(this.delegation, task);
    const active = this.dependencies.turns.activeIdentity(task.childConversationId);
    return { task, identity: turn && active?.turnId === turn.id && active.runId === turn.runId
      ? { turnId: active.turnId, runId: active.runId } : null };
  }

  /** Unresolved tasks the task's own turns started; a follow-up's cancel leaves tasks the user started alone. */
  private nestedUnresolved(task: DelegatedTask): DelegatedTask[] {
    return this.delegation.tasksForParent(task.childConversationId).filter((nested) => (nested.status === "running"
      || (nested.result !== null && !isTerminalDelegatedDeliveryState(nested.delivery.state)))
      && this.delegation.reads.ownsTurn(task, nested.sourceTurnId));
  }

  private holdWakesWhileOff(parentConversationId: string, taskId: string): void {
    if (this.automaticWakes()) return;
    this.delegation.disarm({ parentConversationId, scope: "conversation", sourceTurnId: null, reason: "setting-off",
      trigger: `task:${taskId}` });
  }

  private limitHeld(turn: AgentTurn): boolean {
    if (!this.dependencies.store.limitResets.usageLimited(turn.id)) return false;
    const plan = this.dependencies.store.limitResets.get(turn.conversationId);
    return plan?.failedTurnId !== turn.id || !["cancelled", "blocked", "missed"].includes(plan.state);
  }

  private cancelLimitPlan(plan: StoredLimitResetPlan): void {
    const cancel = limitResetCancel(this.dependencies.store);
    if (cancel) {
      cancel(plan.conversationId, plan.id);
      return;
    }
    this.dependencies.store.limitResets.settle(plan, "cancelled", null);
    scheduledPlanSettled(this.dependencies.store, { kind: "limit-reset", conversationId: plan.conversationId, planId: plan.id,
      turnId: plan.failedTurnId, state: "cancelled" });
  }

  private pendingContinuation(task: DelegatedTask): RestartContinuationPlan | null {
    const plan = this.dependencies.store.restartContinuations.forConversation(task.childConversationId);
    if (!plan || (plan.state !== "waiting" && plan.state !== "dispatching")) return null;
    return this.ownsChildTurn(task, plan.interruptedTurnId) ? plan : null;
  }

  private ownsChildTurn(task: DelegatedTask, childTurnId: string): boolean {
    return this.delegation.reads.ownsTurn(task, childTurnId);
  }

  private armedLimitPlan(task: DelegatedTask): StoredLimitResetPlan | null {
    const plan = this.dependencies.store.limitResets.get(task.childConversationId);
    if (!plan || (plan.state !== "waiting" && plan.state !== "dispatching") || plan.turnId !== null) return null;
    return this.ownsChildTurn(task, plan.failedTurnId) ? plan : null;
  }
}
