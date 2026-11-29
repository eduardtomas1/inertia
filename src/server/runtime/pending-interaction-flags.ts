import type { AgentApprovalRequest, AgentInputRequest, ConversationShell } from "../../shared/contracts";
import { agentAnswerable, pendingQuestionStatus } from "./managed-child-questions";

export type PendingInteractionFlags = Pick<ConversationShell, "pendingApproval" | "pendingInput" | "pendingUserInput">;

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
