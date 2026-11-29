import type {
  Conversation,
  ConversationDetail,
  ConversationDetailResult,
  ConversationDetailViewState,
  ConversationShell,
} from "@shared/contracts";
import { isAgentTurnTerminalStatus } from "@shared/turn-lifecycle";
import { mergeConversationHistory } from "./conversationHistory";

export function mergeConversationShell(
  detail: ConversationDetail,
  shell: ConversationShell,
): ConversationDetail {
  const { latestTurn, pendingApproval, pendingInput, ...conversation } = shell;
  void pendingApproval;
  void pendingInput;
  if (!latestTurn) return { ...detail, conversation };
  const turnIndex = detail.agentTurns.findIndex(
    ({ id }) => id === latestTurn.id,
  );
  if (turnIndex < 0) return { ...detail, conversation };
  const turn = detail.agentTurns[turnIndex]!;
  if (
    (isAgentTurnTerminalStatus(turn.status) && !isAgentTurnTerminalStatus(latestTurn.status))
    || turn.status === latestTurn.status
    && turn.runState === latestTurn.runState
    && turn.startedAt === latestTurn.startedAt
    && turn.completedAt === latestTurn.completedAt
    && turn.terminalReason === latestTurn.terminalReason
    && turn.updatedAt === latestTurn.updatedAt
  ) {
    return { ...detail, conversation };
  }
  const agentTurns = [...detail.agentTurns];
  agentTurns[turnIndex] = {
    ...turn,
    status: latestTurn.status,
    runState: latestTurn.runState,
    startedAt: latestTurn.startedAt,
    completedAt: latestTurn.completedAt,
    terminalReason: latestTurn.terminalReason,
    updatedAt: latestTurn.updatedAt,
  };
  return { ...detail, conversation, agentTurns };
}

/**
 * Resolve an authoritative detail response without allowing a stale request
 * or a temporarily shell-only conversation to flash as missing.
 */
export function resolveConversationDetail(
  current: ConversationDetailViewState | null,
  expectedConversationId: string,
  result: ConversationDetailResult,
  shell: ConversationShell | null,
): ConversationDetailViewState | null {
  if (
    result.conversationId !== expectedConversationId
    || (current && current.conversationId !== expectedConversationId)
  ) {
    return current;
  }
  if (result.state === "missing" && shell?.id === expectedConversationId) {
    return current?.state === "ready"
      ? current
      : { conversationId: expectedConversationId, state: "loading" };
  }
  if (result.state === "ready" && shell?.id === expectedConversationId) {
    const detail = current?.state === "ready" && current.detail.history && result.detail.history
      ? mergeConversationHistory(current.detail, result.detail, "refresh") : result.detail;
    return { ...result, detail: mergeConversationShell(detail, shell) };
  }
  return result;
}

export function archivedConversationShell(conversation: Conversation, archivedAt: string | null = null): ConversationShell {
  return {
    ...conversation,
    archivedAt: conversation.archivedAt ?? archivedAt,
    latestTurn: null,
    pendingApproval: false,
    pendingInput: false,
  };
}
