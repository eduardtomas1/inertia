import type {
  AgentInputRequest,
  AgentTurn,
  Conversation,
} from "../../shared/contracts";
import type { RuntimeStore } from "../database";
import type { ProviderHostToolResult } from "../provider/contracts";
import { inspectSchema, listSchema, MAX_LATEST_RESULT_BYTES } from "./agent-thread-tool-definitions";
import type { TurnController } from "./turns/turn-controller";
import { managedConversationStatus } from "./agent-thread-wait";
import { delegationTaskServiceForStore, type DelegationTaskService } from "./delegation/task-service";
import { narrowConversationByTurn } from "./managed-send-modes";
import { boundedUntrustedAgentText, neutralizeUntrustedAgentText } from "./untrusted-agent-text";
import { listProjectConversations } from "./agent-thread-list";
import { agentVisibleConversationGroup } from "./conversation-group-tool";

export const TERMINAL_TURN_STATUSES = new Set(["completed", "failed", "cancelled", "interrupted"]);
const LATEST_RESULT_RUNNING_NEXT = "Still running; wait for it with inertia_wait_for_conversation, then call inertia_get_latest_result again.";

export interface AgentThreadSource {
  conversation: Conversation;
  turn: AgentTurn;
}

export interface ApprovalDetail {
  title: string;
  detail: string;
  permissionRoots: Array<{ path: string; access: "write" }>;
}

export interface AgentThreadReadDependencies {
  store: RuntimeStore;
  turns: TurnController;
  pendingInputs?: ReadonlyMap<string, AgentInputRequest>;
  delegation?: DelegationTaskService;
}

export function agentThreadJson(value: unknown): ProviderHostToolResult {
  return { success: true, text: JSON.stringify(value) };
}

export function agentThreadFailure(code: string, message: string): ProviderHostToolResult {
  return { success: false, text: JSON.stringify({ error: { code, message } }) };
}

export function agentThreadCaller(source: AgentThreadSource): { conversationId: string; turnId: string } {
  return { conversationId: source.conversation.id, turnId: source.turn.id };
}

export function safeConversation(conversation: Conversation, managed: boolean): Record<string, unknown> {
  return {
    conversationId: conversation.id,
    title: neutralizeUntrustedAgentText(conversation.title),
    providerId: conversation.providerId,
    route: {
      harnessId: conversation.modelSelection.harnessId,
      backendProfileId: conversation.modelSelection.backendProfileId,
      modelId: conversation.modelSelection.modelId,
      reasoningEffort: conversation.modelSelection.reasoningEffort,
    },
    interactionMode: conversation.interactionMode,
    accessMode: conversation.accessMode,
    workspace: conversation.worktreePath ? "attached-worktree" : "project",
    branch: conversation.branch === null
      ? null
      : neutralizeUntrustedAgentText(conversation.branch),
    status: conversation.status,
    archived: conversation.archivedAt !== null,
    ...agentVisibleConversationGroup(conversation),
    managedByCaller: managed,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  };
}

export function assertAgentThreadSource(store: RuntimeStore, source: AgentThreadSource): Conversation {
  const turn = store.assertAgentTurnIdentity(
    source.conversation.id,
    source.turn.runId,
    source.turn.id,
  );
  if (TERMINAL_TURN_STATUSES.has(turn.status)) {
    throw new Error("The originating Inertia turn is no longer active.");
  }
  const conversation = store.conversation(source.conversation.id);
  if (conversation.projectId !== source.conversation.projectId) {
    throw new Error("The originating project authority changed.");
  }
  return narrowConversationByTurn(conversation, turn);
}

export function sameProjectConversation(
  store: RuntimeStore,
  source: Conversation,
  conversationId: string,
): Conversation {
  const target = store.conversation(conversationId);
  if (target.projectId !== source.projectId) {
    throw new Error("That chat is outside this turn's current-project authority.");
  }
  return target;
}

export function managedTarget(
  store: RuntimeStore,
  source: Conversation,
  conversationId: string,
): Conversation {
  const target = sameProjectConversation(store, source, conversationId);
  if (!store.agentThreadManagement.managedBy(source.id, target.id)) {
    throw new Error("conversationId: not a chat this chat created; only chats this chat started, with inertia_delegate_task or inertia_create_conversation, can be managed here.");
  }
  return target;
}

export function listManagedConversations(
  store: RuntimeStore,
  source: Conversation,
  args: unknown,
): ProviderHostToolResult {
  return agentThreadJson(listProjectConversations(store, source, listSchema.parse(args ?? {}), safeConversation));
}

export function inspectManagedConversation(
  store: RuntimeStore,
  source: Conversation,
  args: unknown,
): ProviderHostToolResult {
  const input = inspectSchema.parse(args);
  const target = sameProjectConversation(store, source, input.conversationId);
  const managed = store.agentThreadManagement.managedBy(
    source.id,
    target.id,
  );
  return agentThreadJson({
    conversation: safeConversation(target, managed !== null),
    provenance: managed ? {
      sourceConversationId: managed.sourceConversationId,
      sourceTurnId: managed.sourceTurnId,
      sourceHarnessId: managed.sourceHarnessId,
      depth: managed.depth,
      createdAt: managed.createdAt,
    } : null,
  });
}

export function statusManagedConversation(
  dependencies: AgentThreadReadDependencies,
  source: Conversation,
  args: unknown,
): ProviderHostToolResult {
  const input = inspectSchema.parse(args);
  const target = managedTarget(dependencies.store, source, input.conversationId);
  const latest = dependencies.store.latestAgentTurnForConversation(target.id);
  const observed = dependencies.store.observedChildren;
  return agentThreadJson({
    ...managedConversationStatus(dependencies, target),
    task: dependencies.delegation?.latestTaskFor(source.id, target.id) ?? null,
    nativeChildren: latest ? { live: observed.liveNativeChildren(target.id, latest.id).count,
      total: observed.traces({ conversationId: target.id, turnId: latest.id }).traces.length } : { live: 0, total: 0 },
  });
}

export async function latestManagedConversationResult(
  dependencies: AgentThreadReadDependencies,
  source: Conversation,
  args: unknown,
): Promise<ProviderHostToolResult> {
  const input = inspectSchema.parse(args);
  const target = managedTarget(dependencies.store, source, input.conversationId);
  const latest = dependencies.store.latestAgentTurnForConversation(target.id);
  if (!latest?.terminalAssistantMessageId) {
    const running = dependencies.turns.isActive(target.id)
      || (latest !== null && !TERMINAL_TURN_STATUSES.has(latest.status));
    const delegationService = dependencies.delegation ?? delegationTaskServiceForStore(dependencies.store);
    const task = running ? delegationService?.latestTaskFor(source.id, target.id) ?? null : null;
    const next = running
      ? (task?.status === "running" ? task.next : undefined) ?? LATEST_RESULT_RUNNING_NEXT
      : latest
        ? `The latest turn ended (${latest.status}) without a reply; read inertia_get_conversation_status for its terminal reason.`
        : undefined;
    return agentThreadJson({
      conversationId: target.id,
      result: null,
      persisted: true,
      ...(next ? { next } : {}),
    });
  }
  const message = dependencies.store.message(
    latest.terminalAssistantMessageId,
  );
  if (message.role !== "assistant") {
    throw new Error("The persisted terminal result is not an assistant message.");
  }
  const content = boundedUntrustedAgentText(
    message.content,
    MAX_LATEST_RESULT_BYTES,
  );
  const delegationService = dependencies.delegation ?? delegationTaskServiceForStore(dependencies.store);
  const callerTurnId = dependencies.turns.activeIdentity(source.id)?.turnId
    ?? dependencies.store.orchestration?.delegation?.reads.activeTurnId(source.id)
    ?? null;
  if (!content.truncated && callerTurnId && delegationService) {
    const tasks = dependencies.store.orchestration.delegation.reads.tasks(
      "parent_conversation_id = ? AND child_conversation_id = ?",
      source.id,
      target.id,
    );
    for (const task of tasks) {
      const resultMessageId = task.result?.messageId
        ?? (task.status === "running" ? dependencies.store.orchestration.delegation.reads.outcome(task)?.messageId ?? null : null);
      if (resultMessageId === latest.terminalAssistantMessageId) {
        await delegationService.acknowledgeRead({ conversationId: source.id, turnId: callerTurnId }, task.taskId);
      }
    }
  }
  return agentThreadJson({
    conversationId: target.id,
    turnId: latest.id,
    status: latest.status,
    result: content.text,
    truncated: content.truncated,
    neutralized: content.neutralized,
    persisted: true,
    source: "visible-assistant-message",
  });
}
