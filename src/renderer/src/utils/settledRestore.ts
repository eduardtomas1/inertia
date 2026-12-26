import type { Conversation } from "@shared/contracts";

import type { CommandWithoutId } from "../lib/runtimeCommands";

export function settledRestoreCommand(conversations: readonly Conversation[]): CommandWithoutId {
  return {
    type: "conversation.settled.restore",
    payload: {
      conversations: conversations.map(({ id, settledAt, markedUnreadAt, lastViewedAt, snoozedUntil }) => ({
        conversationId: id,
        settledAt,
        markedUnreadAt: markedUnreadAt ?? null,
        lastViewedAt,
        snoozedUntil: snoozedUntil ?? null,
      })),
    },
  };
}
