import { isAgentTurnTerminalStatus } from "../../../shared/contracts";
import type { RuntimeStore } from "../../database";
import type { TurnController } from "../turns/turn-controller";
import { comparisonReleasableOnDeletion } from "./duo-inactive-recovery";

type DeletionTurns = Pick<TurnController, "isActive" | "activeIdentity">;

export function canReconcileDuoConversationDeletion(
  store: RuntimeStore,
  turns: DeletionTurns,
  conversationId: string,
  maxRecoveries: number,
): boolean {
  const related = store.pairedLaunchIdsForDeletionRecovery({ conversationId }, maxRecoveries);
  if (related.hasMore) return false;
  return related.launchIds.every((launchId) => launchReconcilableOnDeletion(store, turns, launchId));
}

function launchReconcilableOnDeletion(store: RuntimeStore, turns: DeletionTurns, launchId: string): boolean {
  try {
    const launch = store.pairedLaunch(launchId);
    const comparison = launch.comparison;
    const comparisonSettled = !comparison
      || comparison.state === "cancelled"
      || comparison.state === "completed"
      || comparisonReleasableOnDeletion(store, launchId);
    const settledIntent = comparisonSettled && (
      launch.state === "cancelled"
      || launch.state === "failed"
      || launch.state === "running"
    );
    if (!settledIntent) return true;
    for (const side of launch.sides) {
      if (side.conversationId && side.turnId) {
        if (!inactiveTurnReconcilable(store, turns, launchId, side.conversationId, side.turnId)) return false;
        continue;
      }
      if (launch.state === "running") return false;
    }
    if (comparison?.conversationId && comparison.turnId) {
      return inactiveTurnReconcilable(store, turns, launchId, comparison.conversationId, comparison.turnId);
    }
    return comparison?.state !== "dispatching" && comparison?.state !== "running";
  } catch {
    return false;
  }
}

function inactiveTurnReconcilable(
  store: RuntimeStore,
  turns: DeletionTurns,
  launchId: string,
  conversationId: string,
  turnId: string,
): boolean {
  const turn = store.agentTurn(turnId);
  const activeRuns = store.workspaceRunsForConversation(conversationId)
    .filter(({ status }) => status === "running" || status === "waiting");
  const exactRunActive = activeRuns.some(({ id }) => id === turn.runId);
  if (
    isAgentTurnTerminalStatus(turn.status)
    && !exactRunActive
    && !turns.isActive(conversationId)
  ) return true;
  if (
    store.pairedLaunchForTurn(turnId)?.launchId !== launchId
    || turn.conversationId !== conversationId
  ) return false;
  const request = store.message(turn.userMessageId);
  if (request.turnId !== turnId || request.attachments.length > 0) return false;
  const active = turns.activeIdentity(conversationId);
  if (active && (active.turnId !== turnId || active.runId !== turn.runId)) return false;
  if (store.conversationWork.hasConversation(conversationId)) return false;
  if (store.agentTurnsForConversation(conversationId).some((candidate) =>
    candidate.id !== turnId && !isAgentTurnTerminalStatus(candidate.status))) return false;
  return activeRuns.every(({ id }) => id === turn.runId);
}
