import type { AgentTurn } from "../../../shared/contracts";
import { isAgentTurnTerminalStatus } from "../../../shared/turn-lifecycle";
import type { WatcherNoteAttribution } from "../../../shared/watcher";
import type { RuntimeStore } from "../../database";
import { releasesQueue } from "../../persistence/queued-message-repository";
import type { WatcherLinkRecord } from "../../persistence/watcher-link-repository";

export const WATCHER_NOTE_SUPERSEDED = "a newer note from this watcher replaced it";

export function watcherCanAutoDeliver(link: WatcherLinkRecord | null): link is WatcherLinkRecord {
  return link !== null && link.delivery !== "manual" && link.status !== "detached"
    && (link.status !== "paused" || link.pauseReason === "wake-budget");
}

export function watcherTargetStopped(store: RuntimeStore, turn: AgentTurn | null): boolean {
  if (!turn || isAgentTurnTerminalStatus(turn.status)) return !releasesQueue(turn);
  return turn.runState?.state === "cancelling" || store.orchestration.runControl.interruptRequested(turn.conversationId);
}

export function watcherNoteStaleReason(
  store: RuntimeStore,
  conversationId: string,
  attribution: WatcherNoteAttribution,
  requestedAt: string | null,
  unreadMessageId: string | null = null,
): string | null {
  const link = store.watcherLinks.get(attribution.linkId);
  if (!link || link.status === "detached" || link.watchedConversationId !== conversationId) {
    return "the watcher is no longer watching this chat";
  }
  if (attribution.automatic && !watcherCanAutoDeliver(link)) return "the watcher stopped automatic delivery";
  const wake = store.watcherLinks.getWake(attribution.wakeId);
  if (!wake || wake.linkId !== attribution.linkId) {
    return "the finding no longer exists";
  }
  if (wake.delivery?.state === "dismissed") {
    return "the finding was dismissed";
  }
  if (wake.delivery?.state === "sent" && (!unreadMessageId || wake.deliveredMessageId !== unreadMessageId)) {
    return "the finding was already sent";
  }
  if (attribution.automatic && wake.resolvedBySequence !== null) {
    return `the watcher resolved this finding in check ${wake.resolvedBySequence}`;
  }
  if (wake.watchedTurnId !== null && store.orchestration.history.rolledBack(wake.watchedTurnId)) {
    return "the reviewed turn was rolled back";
  }
  if (attribution.automatic && wake.watchedTurnId !== null) {
    const turn = store.watcherLinks.digest.turn(conversationId, wake.watchedTurnId);
    if (watcherTargetStopped(store, turn)) return "the reviewed turn stopped";
    if (!unreadMessageId && attribution.delivery === "steer" && turn?.status !== "running") return "the reviewed turn is no longer running";
  }
  if (requestedAt !== null && attribution.delivery === "queue" && store.watcherLinks.hasNewerDelivery(link.id, wake.sequence, requestedAt)) {
    return WATCHER_NOTE_SUPERSEDED;
  }
  return null;
}
