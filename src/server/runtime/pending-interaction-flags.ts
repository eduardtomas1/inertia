import type { AgentApprovalRequest, AgentInputRequest, ConversationShell } from "../../shared/contracts";
import { MAX_LISTED_ANCESTOR_HOPS } from "../../shared/conversation-ancestry";
import { agentAnswerable, pendingQuestionStatus } from "./managed-child-questions";

type PendingInteractionFlags = Pick<ConversationShell, "pendingApproval" | "pendingInput" | "pendingUserInput">;

export function pendingInteractionFlags(
  approvals: Iterable<AgentApprovalRequest>,
  inputs: ReadonlyMap<string, AgentInputRequest>,
  secretConversationIds: Iterable<string>,
  automaticWakes: boolean,
): (conversationId: string) => PendingInteractionFlags {
  const approval = new Set<string>();
  const input = new Set<string>();
  const userInput = new Set(secretConversationIds);
  for (const { conversationId } of approvals) approval.add(conversationId);
  for (const request of inputs.values()) {
    input.add(request.conversationId);
    if (!automaticWakes || !agentAnswerable(request)) userInput.add(request.conversationId);
  }
  for (const conversationId of input) {
    if (!userInput.has(conversationId) && pendingQuestionStatus(inputs, conversationId, true).omittedQuestions !== undefined) {
      userInput.add(conversationId);
    }
  }
  for (const conversationId of userInput) input.add(conversationId);
  return (conversationId) => ({
    pendingApproval: approval.has(conversationId),
    pendingInput: input.has(conversationId),
    ...(userInput.has(conversationId) ? { pendingUserInput: true } : {}),
  });
}

export function subagentParentId(
  conversation: Pick<ConversationShell, "delegatedFrom" | "relationshipToParent" | "parentConversationId"> | null | undefined,
): string | null {
  if (!conversation) return null;
  return conversation.delegatedFrom?.parentConversationId
    ?? (conversation.relationshipToParent === "subagent" ? conversation.parentConversationId ?? null : null);
}

export function withSubagentRollUp(
  flags: (conversationId: string) => PendingInteractionFlags,
  pendingConversationIds: Iterable<string>,
  parentOf: (conversationId: string) => string | null,
): (conversationId: string) => PendingInteractionFlags {
  const approval = new Set<string>();
  const userInput = new Set<string>();
  const climb = (start: string, into: Set<string>): void => {
    const seen = new Set([start]);
    let current = parentOf(start);
    for (let hops = 0; current !== null && !seen.has(current) && hops < MAX_LISTED_ANCESTOR_HOPS; hops += 1) {
      into.add(current);
      seen.add(current);
      current = parentOf(current);
    }
  };
  for (const conversationId of new Set(pendingConversationIds)) {
    const own = flags(conversationId);
    if (own.pendingApproval) climb(conversationId, approval);
    if (own.pendingUserInput) climb(conversationId, userInput);
  }
  if (approval.size === 0 && userInput.size === 0) return flags;
  return (conversationId) => {
    const own = flags(conversationId);
    const rolledInput = userInput.has(conversationId);
    return {
      pendingApproval: own.pendingApproval || approval.has(conversationId),
      pendingInput: own.pendingInput || rolledInput,
      ...(own.pendingUserInput || rolledInput ? { pendingUserInput: true } : {}),
    };
  };
}

export function pendingInteractionConversationIds(
  approvals: Iterable<AgentApprovalRequest>,
  inputs: ReadonlyMap<string, AgentInputRequest>,
  secretConversationIds: Iterable<string>,
): string[] {
  const ids = new Set(secretConversationIds);
  for (const { conversationId } of approvals) ids.add(conversationId);
  for (const { conversationId } of inputs.values()) ids.add(conversationId);
  return [...ids];
}

export function rolledUpPendingFlags(
  approvals: Iterable<AgentApprovalRequest>,
  inputs: ReadonlyMap<string, AgentInputRequest>,
  secretConversationIds: Iterable<string>,
  automaticWakes: boolean,
  parentOf: (conversationId: string) => string | null,
): (conversationId: string) => PendingInteractionFlags {
  const approvalList = [...approvals];
  const secrets = [...secretConversationIds];
  return withSubagentRollUp(
    pendingInteractionFlags(approvalList, inputs, secrets, automaticWakes),
    pendingInteractionConversationIds(approvalList, inputs, secrets),
    parentOf,
  );
}

export function shellRollUpTargets<T extends Pick<ConversationShell, "id" | "delegatedFrom" | "relationshipToParent" | "parentConversationId">>(
  conversation: T,
  flags: (conversationId: string) => PendingInteractionFlags,
  awaitingUser: Set<string>,
  lookup: (conversationId: string) => T | null,
): T[] {
  const own = flags(conversation.id);
  const parentId = subagentParentId(conversation);
  const awaiting = own.pendingApproval || own.pendingUserInput === true;
  const hadAwaited = awaitingUser.has(conversation.id);
  if (awaiting && parentId !== null) awaitingUser.add(conversation.id);
  else awaitingUser.delete(conversation.id);
  const targets = [conversation];
  if (parentId === null || (!awaiting && !hadAwaited)) return targets;
  const seen = new Set([conversation.id]);
  let ancestorId: string | null = parentId;
  for (let hops = 0; ancestorId !== null && !seen.has(ancestorId) && hops < MAX_LISTED_ANCESTOR_HOPS; hops += 1) {
    seen.add(ancestorId);
    const ancestor = lookup(ancestorId);
    if (!ancestor) break;
    targets.push(ancestor);
    ancestorId = subagentParentId(ancestor);
  }
  return targets;
}
