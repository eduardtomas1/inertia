import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentInputRequest,
  AgentTurnStatus,
  Conversation,
} from "../../../shared/contracts";
import type { RuntimeStore } from "../../database";
import type { ProviderEvent } from "../../provider/contracts";
import type { TurnStreamProjection } from "./turn-stream-projection";
import {
  deletePendingInteraction,
  pendingInteractionForOwner,
  registerPendingInteraction,
  type PendingInteractionOwner,
} from "../pending-interaction-registry";
import type {
  ActiveTurn,
  ReadOnlyWatcherViolationKind,
  TurnControllerHooks,
  TurnProviderRuntime,
  TurnTerminalCause,
} from "./turn-controller-types";
import { requestProviderCancellation } from "./turn-provider-cancellation";
import { matchErpBuildCommand } from "../../erp/erp-build-command-matcher";
import { erpBuildCommandRefusal } from "../../erp/erp-build-policy-service";
import { broadcastTurnSnapshot } from "./turn-controller-support";
import {
  READ_ONLY_WATCHER_MAX_DENIALS,
  READ_ONLY_WATCHER_STOP_MESSAGE,
  readOnlyApprovalViolationKind,
  readOnlyViolationDetail,
} from "./turn-read-only-watcher";

/** Declined ERP build commands listed individually per turn before one summary line. */
export const ERP_BUILD_DECLINE_ACTIVITY_LIMIT = 3;

function maxIsoTimestamp(values: readonly (string | null | undefined)[]): string | null {
  return values.reduce<string | null>((current, value) => {
    if (!value) return current;
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return current;
    return !current || parsed > Date.parse(current) ? value : current;
  }, null);
}

function interactionOwner(active: ActiveTurn): PendingInteractionOwner {
  return {
    providerId: active.turn.providerId,
    conversationId: active.conversation.id,
    runId: active.turn.runId,
    turnId: active.turn.id,
  };
}

interface TurnInteractionCoordinatorOptions {
  store: RuntimeStore;
  providers: TurnProviderRuntime;
  pendingApprovals: Map<string, AgentApprovalRequest>;
  pendingInputs: Map<string, AgentInputRequest>;
  hooks: TurnControllerHooks;
  streams: TurnStreamProjection;
  now(): string;
  transition(
    active: ActiveTurn,
    status: Exclude<AgentTurnStatus, "completed" | "failed" | "cancelled" | "interrupted">,
  ): boolean;
  settle(
    active: ActiveTurn,
    status: "failed" | "cancelled",
    cause: TurnTerminalCause,
    message: string,
  ): boolean;
}

/**
 * Owns provider approval/question projections while retaining the shared maps
 * used by snapshots and reconnect hydration.
 */
export class TurnInteractionCoordinator {
  private readonly acceptedResponses = new WeakMap<ActiveTurn, {
    approvals: Set<string>;
    inputs: Set<string>;
  }>();
  /** Approvals the runtime declined itself (read-only watchers, ERP build policy). */
  private readonly deniedReadOnlyApprovals = new WeakMap<ActiveTurn, Set<string>>();
  /** ERP build commands declined per turn, to bound the activity lines they add. */
  private readonly erpBuildDeclines = new WeakMap<ActiveTurn, number>();
  private readonly secretWaits = new WeakMap<ActiveTurn, Map<string, string>>();

  constructor(private readonly options: TurnInteractionCoordinatorOptions) {}

  private responses(active: ActiveTurn): {
    approvals: Set<string>;
    inputs: Set<string>;
  } {
    const current = this.acceptedResponses.get(active);
    if (current) return current;
    const created = { approvals: new Set<string>(), inputs: new Set<string>() };
    this.acceptedResponses.set(active, created);
    return created;
  }

  private broadcastConversationShell(active: ActiveTurn): void {
    if (this.options.hooks.broadcastConversationShell) {
      this.options.hooks.broadcastConversationShell(active.conversation.id);
      return;
    }
    broadcastTurnSnapshot(this.options.hooks);
  }

  respondToApproval(
    active: ActiveTurn | undefined,
    conversationId: string,
    requestId: string,
    decision: AgentApprovalDecision,
  ): boolean {
    const pending = active
      ? pendingInteractionForOwner(
          this.options.pendingApprovals,
          interactionOwner(active),
          requestId,
        )
      : undefined;
    if (
      !pending
      || !active
      || !active.runState.acceptsProviderEvents()
      || pending.conversationId !== conversationId
      || pending.runId !== active.turn.runId
      || pending.turnId !== active.turn.id
      || !pending.availableDecisions.includes(decision)
    ) return false;
    const accepted = this.responses(active).approvals;
    if (accepted.has(requestId)) return false;
    accepted.add(requestId);
    const responded = this.options.providers.respondToApproval(
      conversationId,
      requestId,
      decision,
      { runId: active.turn.runId, turnId: active.turn.id },
    );
    if (!responded) {
      accepted.delete(requestId);
      this.options.settle(
        active,
        "failed",
        "unsupported-interaction",
        "The selected provider cannot answer this approval request.",
      );
    } else if (decision === "cancel") {
      accepted.delete(requestId);
      requestProviderCancellation(this.options.providers, conversationId);
      this.options.settle(
        active,
        "cancelled",
        "approval-cancelled",
        "The approval was cancelled.",
      );
    }
    return responded;
  }

  respondToInput(
    active: ActiveTurn | undefined,
    conversationId: string,
    requestId: string,
    answers: Record<string, string[]>,
  ): boolean {
    const pending = active
      ? pendingInteractionForOwner(
          this.options.pendingInputs,
          interactionOwner(active),
          requestId,
        )
      : undefined;
    if (
      !pending
      || !active
      || !active.runState.acceptsProviderEvents()
      || pending.conversationId !== conversationId
      || pending.runId !== active.turn.runId
      || pending.turnId !== active.turn.id
    ) return false;
    const accepted = this.responses(active).inputs;
    if (accepted.has(requestId)) return false;
    accepted.add(requestId);
    const responded = this.options.providers.respondToInput(
      conversationId,
      requestId,
      answers,
      { runId: active.turn.runId, turnId: active.turn.id },
    );
    if (!responded) {
      accepted.delete(requestId);
      this.options.settle(
        active,
        "failed",
        "unsupported-interaction",
        "The selected provider cannot answer this input request.",
      );
    }
    return responded;
  }

  openApproval(
    active: ActiveTurn,
    request: Extract<ProviderEvent, { type: "approval" }>["request"],
  ): void {
    this.options.streams.closeAssistantSegment(active);
    this.options.streams.flush(active, "reasoning");
    const pending: AgentApprovalRequest = {
      id: request.requestId,
      ...(request.scope === "turn" ? { scope: request.scope } : {}),
      providerId: active.turn.providerId,
      conversationId: active.conversation.id,
      runId: active.turn.runId,
      turnId: active.turn.id,
      kind: request.kind,
      title: request.title,
      detail: request.detail ?? null,
      command: request.command ?? null,
      cwd: request.cwd ?? null,
      reason: request.reason ?? null,
      networkScope: request.networkScope ?? null,
      permissionRoots: request.permissionRoots,
      availableDecisions: request.availableDecisions,
    };
    if (!registerPendingInteraction(this.options.pendingApprovals, pending)) {
      throw new Error(
        "The provider reused an outstanding approval request identity.",
      );
    }
    active.approvalIds.add(pending.id);
    this.options.transition(active, "waiting-for-approval");
    this.projectWaiting(active, "approval", pending.title);
    this.options.hooks.broadcast({
      type: "agent.approval.requested",
      request: pending,
    });
    this.broadcastConversationShell(active);
  }

  /**
   * Declines a command approval the chat's Etendo/Openbravo build policy
   * leaves to the user, without asking. This path reads the policy when the
   * approval arrives, so a change applies to approvals the runtime mediates
   * in a running turn; harness gates (such as the Claude hook) use the policy
   * from the turn's start and follow a change from the next message. Every
   * matching command is declined, but only the first few per turn add an
   * activity line. Returns false (ask the user as usual) when the command may
   * run or the provider cannot take the decline.
   */
  declineErpBuildCommand(
    active: ActiveTurn,
    request: Extract<ProviderEvent, { type: "approval" }>["request"],
  ): boolean {
    if (request.kind !== "command" || !request.availableDecisions.includes("deny")) return false;
    const refusal = this.erpBuildCommandRefusal(active, request.command);
    if (refusal === null) return false;
    const denied = this.deniedReadOnlyApprovals.get(active) ?? new Set<string>();
    this.deniedReadOnlyApprovals.set(active, denied);
    if (denied.has(request.requestId)) {
      throw new Error("The provider reused an outstanding approval request identity.");
    }
    this.options.streams.closeAssistantSegment(active);
    this.options.streams.flush(active, "reasoning");
    denied.add(request.requestId);
    const responded = this.options.providers.respondToApproval(
      active.conversation.id,
      request.requestId,
      "deny",
      { runId: active.turn.runId, turnId: active.turn.id },
    );
    if (!responded) {
      denied.delete(request.requestId);
      return false;
    }
    const declines = (this.erpBuildDeclines.get(active) ?? 0) + 1;
    this.erpBuildDeclines.set(active, declines);
    if (declines > ERP_BUILD_DECLINE_ACTIVITY_LIMIT + 1) return true;
    const command = (request.command ?? "").replace(/\s+/gu, " ").trim();
    const shown = command.length > 160 ? `${command.slice(0, 157)}...` : command;
    const activity = this.options.store.addActivity({
      conversationId: active.conversation.id,
      runId: active.turn.runId,
      turnId: active.turn.id,
      kind: "status",
      title: declines > ERP_BUILD_DECLINE_ACTIVITY_LIMIT
        ? "Declined more ERP build commands: this chat is set to Tell me what to run. Further ones in this turn are declined without a note."
        : `Declined ${shown ? `\`${shown}\`` : "an ERP build command"}: this chat is set to Tell me what to run`,
      detail: null,
      status: "completed",
    });
    this.options.hooks.broadcast({ type: "agent.activity", activity });
    return true;
  }

  private erpBuildCommandRefusal(active: ActiveTurn, command: string | undefined): string | null {
    if (command === undefined) return null;
    const live = this.options.hooks.erpBuildCommandRefusal;
    if (live) {
      try {
        return live({ conversationId: active.conversation.id, command });
      } catch {
        // Fall back to the policy the turn started with.
      }
    }
    const match = active.providerInput.erpBuildGuard ? matchErpBuildCommand(command) : null;
    return match ? erpBuildCommandRefusal(match) : null;
  }

  denyForReadOnly(
    active: ActiveTurn,
    request: Extract<ProviderEvent, { type: "approval" }>["request"],
  ): void {
    const watcher = active.readOnlyWatcher;
    if (!watcher) throw new Error("Only watcher turns decline approvals automatically.");
    this.options.streams.closeAssistantSegment(active);
    this.options.streams.flush(active, "reasoning");
    const denied = this.deniedReadOnlyApprovals.get(active) ?? new Set<string>();
    this.deniedReadOnlyApprovals.set(active, denied);
    if (denied.has(request.requestId)) {
      throw new Error("The provider reused an outstanding approval request identity.");
    }
    denied.add(request.requestId);
    const detail = readOnlyViolationDetail(request.title);
    const kind = readOnlyApprovalViolationKind(request);
    const responded = request.availableDecisions.includes("deny")
      && this.options.providers.respondToApproval(
        active.conversation.id,
        request.requestId,
        "deny",
        { runId: active.turn.runId, turnId: active.turn.id },
      );
    watcher.deniedApprovals += 1;
    const activity = this.options.store.addActivity({
      conversationId: active.conversation.id,
      runId: active.turn.runId,
      turnId: active.turn.id,
      kind: "status",
      title: `Needed permission: ${detail} — declined (watchers are read-only)`,
      detail: null,
      status: "completed",
    });
    this.options.hooks.broadcast({ type: "agent.activity", activity });
    if (!responded || watcher.deniedApprovals >= READ_ONLY_WATCHER_MAX_DENIALS) {
      this.stopForReadOnly(active, responded && kind !== "write-attempt" ? "approval-limit" : kind, detail);
      return;
    }
    this.reportReadOnlyViolation(active, kind, detail, false);
  }

  stopForReadOnly(active: ActiveTurn, kind: ReadOnlyWatcherViolationKind, detail: string): void {
    if (!active.readOnlyWatcher || !active.runState.acceptsProviderEvents()) return;
    requestProviderCancellation(this.options.providers, active.conversation.id);
    this.reportReadOnlyViolation(active, kind, readOnlyViolationDetail(detail), true);
    this.options.settle(active, "failed", "unsupported-interaction", READ_ONLY_WATCHER_STOP_MESSAGE);
  }

  private reportReadOnlyViolation(
    active: ActiveTurn,
    kind: ReadOnlyWatcherViolationKind,
    detail: string,
    stopped: boolean,
  ): void {
    const watcher = active.readOnlyWatcher;
    if (!watcher) return;
    try {
      this.options.hooks.onReadOnlyViolation?.(active.turn, {
        linkId: watcher.linkId,
        wakeId: watcher.wakeId,
        kind,
        detail,
        stopped,
      });
    } catch {
    }
  }

  resolveApproval(
    active: ActiveTurn,
    requestId: string,
    decision: AgentApprovalDecision | "cancelled",
  ): void {
    if (this.deniedReadOnlyApprovals.get(active)?.delete(requestId)) return;
    this.responses(active).approvals.delete(requestId);
    const owner = interactionOwner(active);
    const pending = pendingInteractionForOwner(
      this.options.pendingApprovals,
      owner,
      requestId,
    );
    if (
      !pending
      || pending.turnId !== active.turn.id
      || pending.runId !== active.turn.runId
    ) return;
    deletePendingInteraction(this.options.pendingApprovals, owner, requestId);
    active.approvalIds.delete(requestId);
    this.options.hooks.broadcast({
      type: "agent.approval.resolved",
      conversationId: active.conversation.id,
      runId: active.turn.runId,
      turnId: active.turn.id,
      requestId,
      decision,
    });
    if (decision === "cancel" || decision === "cancelled") {
      requestProviderCancellation(this.options.providers, active.conversation.id);
      this.options.settle(
        active,
        "cancelled",
        "approval-cancelled",
        "The approval was cancelled.",
      );
      return;
    }
    this.refreshWaitingState(active);
  }

  openInput(
    active: ActiveTurn,
    request: Extract<ProviderEvent, { type: "input" }>["request"],
  ): void {
    this.options.streams.closeAssistantSegment(active);
    this.options.streams.flush(active, "reasoning");
    const pending: AgentInputRequest = {
      id: request.requestId,
      providerId: active.turn.providerId,
      conversationId: active.conversation.id,
      runId: active.turn.runId,
      turnId: active.turn.id,
      questions: request.questions,
      autoResolutionMs: request.autoResolutionMs,
      ...(request.grantsPermission === true ? { grantsPermission: true as const } : {}),
    };
    if (!registerPendingInteraction(this.options.pendingInputs, pending)) {
      throw new Error(
        "The provider reused an outstanding input request identity.",
      );
    }
    active.inputIds.add(pending.id);
    this.options.transition(active, "waiting-for-input");
    this.projectWaiting(
      active,
      "input",
      pending.questions[0]?.question ?? "Waiting for an answer",
    );
    this.options.hooks.broadcast({
      type: "agent.input.requested",
      request: pending,
    });
    this.broadcastConversationShell(active);
  }

  closeForSecretRequest(active: ActiveTurn): string | null {
    this.options.streams.closeAssistantSegment(active);
    this.options.streams.flush(active, "reasoning");
    let userCreatedAt: string | null = null;
    try {
      userCreatedAt = active.turn.userMessageId
        ? this.options.store.message(active.turn.userMessageId).createdAt
        : null;
    } catch {
      userCreatedAt = null;
    }
    const latestAssistantCreatedAt = active.latestAssistantMessageId
      ? this.options.store.message(active.latestAssistantMessageId).createdAt
      : null;
    return maxIsoTimestamp([
      userCreatedAt,
      active.followUpBoundary?.at,
      latestAssistantCreatedAt,
      active.latestSecretCardAt,
    ]);
  }

  secretWait(
    active: ActiveTurn | undefined,
    turnId: string,
    requestId: string,
    title: string | null,
    cardCreatedAt?: string,
  ): boolean {
    if (!active || active.turn.id !== turnId || !active.runState.acceptsProviderEvents()) return false;
    const waits = this.secretWaits.get(active) ?? new Map<string, string>();
    this.secretWaits.set(active, waits);
    if (title === null) {
      if (!waits.delete(requestId)) return false;
      active.inputIds.delete(requestId);
    } else {
      this.options.streams.closeAssistantSegment(active);
      this.options.streams.flush(active, "reasoning");
      active.latestSecretCardAt = maxIsoTimestamp([
        active.latestSecretCardAt,
        cardCreatedAt ?? this.options.now(),
      ]);
      waits.set(requestId, title);
      active.inputIds.add(requestId);
    }
    this.refreshWaitingState(active);
    return true;
  }

  clearSecretWaits(active: ActiveTurn): void {
    const waits = this.secretWaits.get(active);
    if (!waits) return;
    for (const requestId of waits.keys()) active.inputIds.delete(requestId);
    waits.clear();
    this.secretWaits.delete(active);
  }

  hasSecretWait(active: ActiveTurn | undefined): boolean {
    return Boolean(active && (this.secretWaits.get(active)?.size ?? 0) > 0);
  }

  resolveInput(active: ActiveTurn, requestId: string): void {
    this.responses(active).inputs.delete(requestId);
    const owner = interactionOwner(active);
    const pending = pendingInteractionForOwner(
      this.options.pendingInputs,
      owner,
      requestId,
    );
    if (
      !pending
      || pending.turnId !== active.turn.id
      || pending.runId !== active.turn.runId
    ) return;
    deletePendingInteraction(this.options.pendingInputs, owner, requestId);
    active.inputIds.delete(requestId);
    this.options.hooks.broadcast({
      type: "agent.input.resolved",
      conversationId: active.conversation.id,
      runId: active.turn.runId,
      turnId: active.turn.id,
      requestId,
    });
    this.refreshWaitingState(active);
  }

  projectConversation(
    active: ActiveTurn,
    status: Conversation["status"],
  ): void {
    this.options.store.updateConversation(active.conversation.id, {
      status,
      attentionKind: null,
    });
    if (
      active.workspaceRunCreated
      && (status === "running" || status === "idle")
    ) {
      this.options.store.updateWorkspaceRun(active.turn.runId, {
        status: status === "running" ? "running" : "cancelled",
        detail: active.conversation.title,
      });
    }
  }

  private refreshWaitingState(active: ActiveTurn): void {
    if (!active.runState.acceptsProviderEvents()) return;
    const owner = interactionOwner(active);
    const approval = [...active.approvalIds]
      .map((id) => pendingInteractionForOwner(
        this.options.pendingApprovals,
        owner,
        id,
      ))
      .find(Boolean);
    if (approval) {
      this.options.transition(active, "waiting-for-approval");
      this.projectWaiting(active, "approval", approval.title);
    } else {
      const input = [...active.inputIds]
        .map((id) => pendingInteractionForOwner(
          this.options.pendingInputs,
          owner,
          id,
        ))
        .find(Boolean);
      const secretTitle = this.secretWaits.get(active)?.values().next().value;
      if (input) {
        this.options.transition(active, "waiting-for-input");
        this.projectWaiting(
          active,
          "input",
          input.questions[0]?.question ?? "Waiting for an answer",
        );
      } else if (secretTitle !== undefined) {
        this.options.transition(active, "waiting-for-input");
        this.projectWaiting(active, "input", secretTitle);
      } else {
        this.options.transition(active, "running");
        this.projectConversation(active, "running");
      }
    }
    this.broadcastConversationShell(active);
  }

  private projectWaiting(
    active: ActiveTurn,
    attentionKind: "approval" | "input",
    detail: string,
  ): void {
    this.options.store.updateConversation(active.conversation.id, {
      status: "needs-input",
      attentionKind,
    });
    if (active.workspaceRunCreated) {
      this.options.store.updateWorkspaceRun(active.turn.runId, {
        status: "waiting",
        detail,
      });
    }
  }
}
