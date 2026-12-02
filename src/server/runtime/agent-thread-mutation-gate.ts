import { z } from "zod";

import type {
  AgentApprovalRequest,
  AgentInputRequest,
  Conversation,
} from "../../shared/contracts";
import {
  agentThreadClientRequestKey,
  type AgentThreadMutationTool,
  type AgentThreadOperation,
} from "../persistence/agent-thread-management-repository";
import type {
  ProviderHostToolCall,
  ProviderHostToolResult,
} from "../provider/contracts";
import { hostToolDigest as digest } from "./host-tool-digest";
import { archiveSchema, createSchema, inspectSchema, stopSchema } from "./agent-thread-tool-definitions";
import { ManagedMutationQueue } from "./managed-mutation-queue";
import type { DelegationTaskService } from "./delegation/task-service";
import {
  assertInteractionWithinParent,
  CANCEL_TASK_TOOL,
  DELEGATE_TASK_TOOL,
  delegateApprovalSuffix,
  delegatedTaskTitle,
  delegateTaskSchema,
  followUpApprovalSuffix,
  taskCancelSchema,
} from "./delegation/task-tools";
import { DelegatedWaitAbortedError, delegatedWaitTimeout } from "./delegation/task-wait";
import {
  assertManagedDispatchCeiling,
  managedSendApprovalDetail,
  narrowConversationByTurn,
  preflightManagedSend,
  sendSchema,
  type ManagedMessageQueue,
  type SendMode,
} from "./managed-send-modes";
import { shouldAutoApproveManagedMutation } from "./managed-queue-tools";
import { EXTENDED_FULL_ACCESS_AUTO_APPROVED_TOOLS } from "./managed-extended-tools";
import { SCHEDULED_TASK_FULL_ACCESS_AUTO_APPROVED_TOOLS } from "./scheduled-tasks/scheduled-task-host-tools";
import {
  ANSWER_QUESTION_TOOL_NAME,
  answerQuestionSchema,
  findPendingQuestion,
  type ManagedQuestionDependencies,
} from "./managed-child-questions";
import {
  agentThreadCaller,
  agentThreadFailure,
  agentThreadJson,
  assertAgentThreadSource,
  managedTarget,
  type AgentThreadSource,
  type ApprovalDetail,
} from "./agent-thread-reads";
import {
  assertAgentThreadRouteReady,
  createConversationApprovalDetail,
  createManagedConversation,
  delegateCreateInput,
  preflightCreateConversation,
  type AgentThreadCreateDependencies,
} from "./agent-thread-create";

const MAX_CANCELLED_DELEGATE_WAITS = 64;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
const clientRequestIdSchema = z.string().min(1).max(256)
  .refine((value) => !LONE_SURROGATE.test(value), "must be valid Unicode text");

function extractOptionalClientRequestId(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null || !("clientRequestId" in args)) return undefined;
  const raw = (args as { clientRequestId?: unknown }).clientRequestId;
  return raw === undefined ? undefined : clientRequestIdSchema.parse(raw);
}

export interface AgentThreadMutationGateDependencies extends AgentThreadCreateDependencies {
  pendingInputs?: ReadonlyMap<string, AgentInputRequest>;
  pendingApprovals?: ReadonlyMap<string, AgentApprovalRequest>;
  messageQueue?(): ManagedMessageQueue | undefined;
  isCompacting?(conversationId: string): boolean;
  runPreflightMutation?(
    source: AgentThreadSource,
    toolName: AgentThreadMutationTool,
    args: unknown,
  ): Promise<void>;
}

export interface AgentThreadMutateOptions {
  fingerprintToolName?: string;
  inputChars?: number;
  autoApproveToolName?: string;
  skipPreflight?: boolean;
}

export function replayOperation(
  operation: AgentThreadOperation,
  toolName: AgentThreadMutationTool,
  requestFingerprint: string,
): ProviderHostToolResult {
  if (operation.toolName !== toolName || operation.requestFingerprint !== requestFingerprint) {
    return agentThreadFailure("idempotency_conflict", "This provider tool-call identity was reused with different input.");
  }
  if (operation.status === "completed" && operation.resultJson) return { success: true, text: operation.resultJson };
  return agentThreadFailure("operation_not_replayable", `The original operation is ${operation.status}; Inertia will not repeat it.`);
}

export class AgentThreadMutationGate {
  private readonly mutations = new ManagedMutationQueue();
  private readonly cancelledDelegateWaits = new Map<string, { taskId: string; created: string }>();
  private readonly inFlightOperations = new Set<string>();

  constructor(private readonly dependencies: AgentThreadMutationGateDependencies) {}

  clearCancelledDelegateWaitsForTurn(turnId: string): void {
    for (const key of this.cancelledDelegateWaits.keys()) {
      if (key.startsWith(`${turnId}:`)) this.cancelledDelegateWaits.delete(key);
    }
  }

  forgetCancelledDelegateWait(taskId: string): void {
    for (const [key, entry] of this.cancelledDelegateWaits) {
      if (entry.taskId === taskId) this.cancelledDelegateWaits.delete(key);
    }
  }

  private tasks(): DelegationTaskService {
    if (!this.dependencies.delegation) throw new Error("Delegated tasks are unavailable in this runtime.");
    return this.dependencies.delegation;
  }

  private automaticWakes(): boolean {
    return this.dependencies.store.appSettings().delegationAutomaticWakes;
  }

  private questionDependencies(): ManagedQuestionDependencies {
    return this.dependencies;
  }

  private sendStartsFollowUp(source: Conversation, target: Conversation, mode: SendMode): boolean {
    if (this.dependencies.delegation === undefined || mode === "queue" || mode === "steer") return false;
    if (mode === "auto" && this.dependencies.turns.isActive(target.id)) return false;
    return this.dependencies.store.orchestration.delegation.followUpTarget(source.id, target.id)?.kind === "follow-up";
  }

  clientRequestKey(
    source: AgentThreadSource,
    toolName: AgentThreadMutationTool,
    args: unknown,
    effectiveToolName: string = toolName,
  ): string | undefined {
    const clientRequestId = effectiveToolName === DELEGATE_TASK_TOOL
      ? delegateTaskSchema.parse(args).clientRequestId
      : effectiveToolName === CANCEL_TASK_TOOL
        ? taskCancelSchema.parse(args).clientRequestId
        : effectiveToolName === "inertia_send_message"
          ? sendSchema.parse(args).clientRequestId
          : effectiveToolName === "inertia_create_conversation" || effectiveToolName === "inertia_stop_conversation"
            ? extractOptionalClientRequestId(args)
            : undefined;
    return clientRequestId === undefined ? undefined : agentThreadClientRequestKey({
      sourceConversationId: source.conversation.id, toolName, clientRequestId,
      providerBackingId: this.dependencies.store.agentThreadManagement.providerBackingNamespace(source.conversation.id, source.turn.runId),
    });
  }

  private replayCreateResult(operation: AgentThreadOperation): ProviderHostToolResult {
    if (!operation.resultJson) {
      return agentThreadFailure("operation_not_replayable", `The original operation is ${operation.status}; Inertia will not repeat it.`);
    }
    if (!operation.childConversationId) return { success: true, text: operation.resultJson };
    try {
      const parsed = JSON.parse(operation.resultJson) as Record<string, unknown>;
      const live = this.dependencies.store.conversation(operation.childConversationId);
      return agentThreadJson({
        ...parsed,
        conversationId: live.id,
        status: live.status,
        title: live.title,
        route: {
          providerId: live.providerId,
          harnessId: live.modelSelection.harnessId,
          backendProfileId: live.modelSelection.backendProfileId,
          modelId: live.modelSelection.modelId,
          reasoningEffort: live.modelSelection.reasoningEffort,
        },
        interactionMode: live.interactionMode,
        accessMode: live.accessMode,
        branch: live.branch,
        workspace: live.worktreePath ? "attached-worktree" : "project",
      });
    } catch {
      return { success: true, text: operation.resultJson };
    }
  }

  private resolveOperationReplay(
    operation: AgentThreadOperation,
    toolName: AgentThreadMutationTool,
    requestFingerprint: string,
    releaseKeyOnFailure: boolean,
  ): ProviderHostToolResult | null {
    if (operation.toolName !== toolName || operation.requestFingerprint !== requestFingerprint) {
      return agentThreadFailure("idempotency_conflict", "This provider tool-call identity was reused with different input.");
    }
    if (toolName === DELEGATE_TASK_TOOL) {
      const taskId = this.dependencies.store.orchestration.delegation.reads.taskIds("operation_id = ?", operation.id)[0] ?? null;
      if (taskId !== null) {
        return agentThreadJson(this.tasks().view(taskId));
      }
      if ((operation.status === "creating" || operation.status === "dispatching") && this.inFlightOperations.has(operation.id)) {
        return agentThreadFailure(
          "operation_in_progress",
          "The original operation is still in progress; retry shortly with the same clientRequestId.",
        );
      }
      if (releaseKeyOnFailure && (operation.status === "failed" || operation.status === "interrupted")) {
        this.dependencies.store.orchestration.effects.connection
          .prepare("UPDATE agent_thread_operations SET client_request_key = NULL WHERE id = ?")
          .run(operation.id);
        return null;
      }
    }
    if (toolName === "inertia_create_conversation" && operation.status === "completed") {
      return this.replayCreateResult(operation);
    }
    return replayOperation(operation, toolName, requestFingerprint);
  }

  keyedReplay(
    source: AgentThreadSource,
    call: ProviderHostToolCall,
    toolName: AgentThreadMutationTool,
    effectiveToolName: string = toolName,
  ): ProviderHostToolResult | null {
    const clientRequestKey = this.clientRequestKey(source, toolName, call.arguments, effectiveToolName);
    const keyed = clientRequestKey === undefined ? null
      : this.dependencies.store.agentThreadManagement.operationByClientRequestKey(source.conversation.id, clientRequestKey);
    return keyed ? this.resolveOperationReplay(keyed, toolName, digest({ toolName: effectiveToolName, arguments: call.arguments }), true) : null;
  }

  async preflightMutation(
    source: AgentThreadSource,
    toolName: AgentThreadMutationTool,
    args: unknown,
  ): Promise<void> {
    const current = assertAgentThreadSource(this.dependencies.store, source);
    if (toolName === DELEGATE_TASK_TOOL) {
      const input = delegateTaskSchema.parse(args);
      const created = delegateCreateInput(input, current);
      assertInteractionWithinParent(created.interactionMode, current.interactionMode);
      return await preflightCreateConversation(this.dependencies, current, created);
    }
    if (toolName === CANCEL_TASK_TOOL) {
      const target = this.tasks().prepareCancel(current.id, taskCancelSchema.parse(args).taskId, current);
      for (const childId of this.tasks().unresolvedDescendantChildIds(target.task)) {
        assertManagedDispatchCeiling(current, this.dependencies.store.conversation(childId));
      }
      return;
    }
    if (toolName === "inertia_create_conversation") {
      await preflightCreateConversation(this.dependencies, current, args);
      return;
    }
    if (toolName === ANSWER_QUESTION_TOOL_NAME) {
      const input = answerQuestionSchema.parse(args);
      findPendingQuestion(this.questionDependencies(), managedTarget(this.dependencies.store, current, input.conversationId), args);
      return;
    }
    if (toolName === "inertia_send_message") {
      const input = sendSchema.parse(args);
      const target = managedTarget(this.dependencies.store, current, input.conversationId);
      assertManagedDispatchCeiling(current, target);
      preflightManagedSend(this.dependencies, target, input.mode ?? "auto", input.content);
      await assertAgentThreadRouteReady(
        this.dependencies,
        this.dependencies.backendProfileController.validateSelection(target.modelSelection),
      );
      return;
    }
    const input = toolName === "inertia_archive_conversation"
      ? archiveSchema.parse(args)
      : toolName === "inertia_stop_conversation"
        ? stopSchema.parse(args)
        : inspectSchema.parse(args);
    const target = managedTarget(this.dependencies.store, current, input.conversationId);
    if (
      toolName === "inertia_stop_conversation"
      && !this.dependencies.turns.isActive(target.id)
    ) {
      throw new Error("The managed chat does not have an exact active turn to stop.");
    }
    if (
      toolName === "inertia_archive_conversation"
      && this.dependencies.turns.isActive(target.id)
    ) {
      throw new Error("Stop the chat with inertia_stop_conversation before archiving or unarchiving it.");
    }
  }

  approvalDetail(
    source: AgentThreadSource,
    toolName: AgentThreadMutationTool,
    args: unknown,
  ): ApprovalDetail {
    const current = narrowConversationByTurn(
      this.dependencies.store.conversation(source.conversation.id),
      this.dependencies.store.agentTurn(source.turn.id) ?? source.turn,
    );
    if (toolName === DELEGATE_TASK_TOOL) {
      const input = delegateTaskSchema.parse(args);
      const created = createConversationApprovalDetail(this.dependencies, current, delegateCreateInput(input, current));
      return { ...created, title: `Delegate “${delegatedTaskTitle(input)}”`, detail: `${created.detail}${delegateApprovalSuffix(input, this.automaticWakes(), source.turn.providerId)}` };
    }
    if (toolName === CANCEL_TASK_TOOL) {
      const input = taskCancelSchema.parse(args);
      const task = this.tasks().owned(current.id, input.taskId);
      return {
        title: `Cancel delegated task “${task.title}”`,
        detail: `Target ${task.childConversationId}${input.reason ? ` · ${input.reason.slice(0, 180)}` : ""}`,
        permissionRoots: [{ path: this.dependencies.store.conversationPath(task.childConversationId), access: "write" }],
      };
    }
    if (toolName === "inertia_create_conversation") {
      return createConversationApprovalDetail(this.dependencies, current, args);
    }
    if (toolName === "inertia_send_message") {
      const input = sendSchema.parse(args);
      const target = managedTarget(this.dependencies.store, current, input.conversationId);
      const suffix = this.sendStartsFollowUp(current, target, input.mode ?? "auto") ? followUpApprovalSuffix(this.automaticWakes()) : "";
      return managedSendApprovalDetail(this.dependencies.store, target, input, suffix);
    }
    const input = toolName === "inertia_archive_conversation"
      ? archiveSchema.parse(args)
      : toolName === "inertia_stop_conversation"
        ? stopSchema.parse(args)
        : inspectSchema.parse(args);
    return {
      title: toolName === "inertia_stop_conversation"
        ? "Stop a managed chat"
        : "archived" in input && input.archived
          ? "Archive a managed chat"
          : "Unarchive a managed chat",
      detail: `Target ${input.conversationId}`,
      permissionRoots: toolName === "inertia_stop_conversation"
        ? [{
            path: this.dependencies.store.conversationPath(input.conversationId),
            access: "write",
          }]
        : [],
    };
  }

  async mutate(
    source: AgentThreadSource,
    call: ProviderHostToolCall,
    toolName: AgentThreadMutationTool,
    execute: (
      operationId: string,
      signal: AbortSignal,
    ) => Promise<ProviderHostToolResult>,
    target?: { childConversationId: string; targetTurnId: string; targetRunId: string },
    approval?: ApprovalDetail,
    options?: AgentThreadMutateOptions,
  ): Promise<ProviderHostToolResult> {
    const effectiveToolName = options?.fingerprintToolName ?? toolName;
    const requestFingerprint = digest({ toolName: effectiveToolName, arguments: call.arguments });
    const clientRequestKey = this.clientRequestKey(source, toolName, call.arguments, effectiveToolName);
    const replay = this.keyedReplay(source, call, toolName, effectiveToolName);
    if (replay) return replay;
    if (!options?.skipPreflight) {
      await (this.dependencies.runPreflightMutation
        ? this.dependencies.runPreflightMutation(source, toolName, call.arguments)
        : this.preflightMutation(source, toolName, call.arguments));
    }
    if (call.signal.aborted) {
      return agentThreadFailure("call_cancelled", "The parent turn ended before approval.");
    }
    const inputChars = options?.inputChars ?? (toolName === "inertia_create_conversation"
      ? createSchema.parse(call.arguments).prompt.length
      : toolName === "inertia_send_message"
        ? sendSchema.parse(call.arguments).content.length
        : toolName === ANSWER_QUESTION_TOOL_NAME
          ? answerQuestionSchema.parse(call.arguments).answers.reduce((sum, answer) => sum + (answer.text?.length ?? 0), 0)
          : toolName === DELEGATE_TASK_TOOL ? delegateTaskSchema.parse(call.arguments).task.length : 0);
    const reserved = this.dependencies.store.agentThreadManagement.reserve({
      sourceConversationId: source.conversation.id,
      sourceTurnId: source.turn.id,
      sourceRunId: source.turn.runId,
      toolCallId: call.toolCallId,
      toolName,
      requestFingerprint,
      inputChars,
      now: this.dependencies.now(),
      ...(clientRequestKey === undefined ? {} : { clientRequestKey }),
    });
    if (reserved.kind === "limit") return agentThreadFailure("budget_exceeded", reserved.reason);
    if (reserved.kind !== "reserved") {
      return this.resolveOperationReplay(reserved.operation, toolName, requestFingerprint, false)
        ?? replayOperation(reserved.operation, toolName, requestFingerprint);
    }
    if (target) this.dependencies.store.agentThreadManagement.transition(
      reserved.operation.id, ["approval-pending"], "approval-pending", target, this.dependencies.now(),
    );
    const liveSource = narrowConversationByTurn(
      this.dependencies.store.conversation(source.conversation.id),
      this.dependencies.store.agentTurn(source.turn.id) ?? source.turn,
    );
    const autoApproveTool = options?.autoApproveToolName ?? toolName;
    if (!shouldAutoApproveManagedMutation(liveSource.accessMode, autoApproveTool)
      && !(liveSource.accessMode === "full" && (EXTENDED_FULL_ACCESS_AUTO_APPROVED_TOOLS.has(autoApproveTool) || SCHEDULED_TASK_FULL_ACCESS_AUTO_APPROVED_TOOLS.has(autoApproveTool)))) {
      const detail = approval ?? this.approvalDetail(source, toolName, call.arguments);
      const decision = await call.requestApproval({
        title: detail.title, detail: detail.detail,
        reason: "A model requested a top-level Inertia chat lifecycle action.",
        permissionRoots: detail.permissionRoots,
      });
      if (decision !== "approve") {
        this.dependencies.store.agentThreadManagement.transition(reserved.operation.id, ["approval-pending"], "denied", {
          failureMessage: decision === "cancel" ? "Cancelled by the user."
            : decision === "timeout" ? "The approval timed out." : "Denied by the user.",
        }, this.dependencies.now());
        return decision === "timeout"
          ? agentThreadFailure("approval_timed_out", `The user did not answer the approval in time. Ask the user to try again, then call ${toolName} again.`)
          : agentThreadFailure("user_denied", "The user did not approve this chat action.");
      }
    }
    this.dependencies.store.agentThreadManagement.transition(reserved.operation.id, ["approval-pending"], "approved", {}, this.dependencies.now());
    if (call.signal.aborted) {
      this.dependencies.store.agentThreadManagement.transition(
        reserved.operation.id,
        ["approved"],
        "interrupted",
        { failureMessage: "The parent turn ended after approval." },
        this.dependencies.now(),
      );
      return agentThreadFailure("call_cancelled", "The parent turn ended after approval.");
    }
    this.inFlightOperations.add(reserved.operation.id);
    try {
      const result = await this.mutations.run(
        source.conversation.id,
        async () => {
          if (call.signal.aborted) {
            throw new Error("The parent turn ended before the approved action began.");
          }
          return await execute(reserved.operation.id, call.signal);
        },
      );
      const terminal = this.dependencies.store.agentThreadManagement.operation(
        reserved.operation.id,
      );
      if (terminal && terminal.status !== "completed") {
        this.dependencies.store.agentThreadManagement.transition(
          reserved.operation.id,
          [terminal.status],
          result.success ? "completed" : "failed",
          {
            resultJson: result.text,
            failureMessage: result.success ? null : "The chat action failed.",
          },
          this.dependencies.now(),
        );
      }
      return result;
    } catch (error) {
      const operation = this.dependencies.store.agentThreadManagement.operation(
        reserved.operation.id,
      );
      if (operation && !["completed", "failed", "denied", "interrupted"].includes(operation.status)) {
        this.dependencies.store.agentThreadManagement.transition(
          operation.id,
          [operation.status],
          call.signal.aborted ? "interrupted" : "failed",
          { failureMessage: error instanceof Error ? error.message.slice(0, 1_000) : "The chat action failed." },
          this.dependencies.now(),
        );
        if (operation.toolName === DELEGATE_TASK_TOOL && operation.childConversationId) {
          this.dependencies.broadcastSnapshot();
        }
      }
      throw error;
    } finally {
      this.inFlightOperations.delete(reserved.operation.id);
    }
  }

  async delegate(source: AgentThreadSource, call: ProviderHostToolCall, startedAt: number):
    Promise<ProviderHostToolResult> {
    const input = delegateTaskSchema.parse(call.arguments);
    this.tasks();
    const retryKey = input.mode === "wait" && input.clientRequestId === undefined
      ? `${source.turn.id}:${digest({ toolName: DELEGATE_TASK_TOOL, arguments: call.arguments })}` : null;
    const reused = retryKey === null ? undefined : this.cancelledDelegateWaits.get(retryKey)?.created;
    const created = reused !== undefined ? { success: true, text: reused } : await this.mutate(source, call,
      DELEGATE_TASK_TOOL, (operationId, signal) =>
        createManagedConversation(
          this.dependencies,
          source,
          delegateCreateInput(input, assertAgentThreadSource(this.dependencies.store, source)),
          operationId,
          signal,
          input,
        ));
    if (!created.success) return created;
    const { taskId } = JSON.parse(created.text) as { taskId: string };
    if (input.mode !== "wait") return agentThreadJson(this.tasks().view(taskId));
    try {
      const view = await this.tasks().wait(agentThreadCaller(source), taskId,
        delegatedWaitTimeout(input.timeoutMs, source.turn.providerId, performance.now() - startedAt), call.signal);
      if (retryKey !== null) this.cancelledDelegateWaits.delete(retryKey);
      return agentThreadJson(view);
    } catch (error) {
      if (retryKey !== null && error instanceof DelegatedWaitAbortedError) {
        if (this.cancelledDelegateWaits.size >= MAX_CANCELLED_DELEGATE_WAITS) {
          this.cancelledDelegateWaits.delete(this.cancelledDelegateWaits.keys().next().value!);
        }
        this.cancelledDelegateWaits.set(retryKey, { taskId, created: created.text });
      }
      throw error;
    }
  }
}
