import type { AppSnapshot, Conversation } from "@shared/contracts";

import { forgetCalledAgent } from "../components/composer/calledAgentStorage";
import type { CommandRunner, CommandWithoutId } from "../lib/runtimeCommands";
import { conversationDeletionPrompt } from "../utils/conversationDeletionPrompt";
import { settledRestoreCommand } from "../utils/settledRestore";
import { useStableActions } from "./useStableController";

type ConversationUpdate = Omit<
  Extract<CommandWithoutId, { type: "conversation.update" }>["payload"],
  "conversationId"
>;

export function useConversationCommands({ run, snapshot, confirmDestructiveActions }: {
  run: CommandRunner;
  snapshot: AppSnapshot | null;
  confirmDestructiveActions: boolean;
}) {
  const send = (command: CommandWithoutId): void => {
    void run(command.type, command).catch(() => undefined);
  };
  const update = (conversation: Conversation, change: ConversationUpdate): void => send({
    type: "conversation.update",
    payload: { conversationId: conversation.id, ...change },
  });
  const menu = useStableActions({
    onPinConversation: (conversation: Conversation, pinned: boolean) => update(conversation, { pinned }),
    onSnoozeConversation: (conversation: Conversation, snoozedUntil: string | null) =>
      update(conversation, { snoozedUntil }),
    onArchiveConversation: ({ id }: Conversation) =>
      send({ type: "conversation.archive", payload: { conversationId: id } }),
    onSettleConversation: ({ id }: Conversation) =>
      send({ type: "conversation.settle", payload: { conversationId: id } }),
    onDismissPullRequestAlert: ({ id, projectId, pullRequestFollow }: Conversation) => {
      if (!pullRequestFollow?.alertId) return;
      send({
        type: "git.pr.follow",
        payload: { action: "acknowledge", projectId, conversationId: id, linkId: pullRequestFollow.linkId, alertId: pullRequestFollow.alertId },
      });
    },
    onRestoreConversation: ({ id }: Conversation) =>
      send({ type: "conversation.unsettle", payload: { conversationId: id } }),
    onDeleteConversation: (conversation: Conversation) => {
      const confirmed = !confirmDestructiveActions
        || window.confirm(conversationDeletionPrompt(conversation, snapshot));
      if (confirmed) {
        void run("conversation.delete", {
          type: "conversation.delete",
          payload: { conversationId: conversation.id },
        }).then(async () => {
          forgetCalledAgent(conversation.id);
          const { releaseDeletedComposerQueue } = await import(
            "../components/composer/ComposerQueuedActions"
          );
          await releaseDeletedComposerQueue(
            conversation.id,
            (attachmentId) => window.inertia.releaseAttachment(attachmentId),
          );
        }).catch(() => undefined);
      }
    },
  });
  const row = useStableActions({
    onRenameConversation: (conversation: Conversation, title: string) => update(conversation, { title }),
    onMarkConversationUnread: ({ id }: Conversation) =>
      send({ type: "conversation.mark-unread", payload: { conversationId: id } }),
    onRegenerateConversationTitle: ({ id }: Conversation) =>
      send({ type: "conversation.regenerate-title", payload: { conversationId: id } }),
    onRestoreSettledState: (conversation: Conversation) => send(settledRestoreCommand([conversation])),
    onUnarchiveConversation: ({ id }: Conversation) =>
      send({ type: "conversation.unarchive", payload: { conversationId: id } }),
  });
  return { menu, row };
}

export type ConversationCommands = ReturnType<typeof useConversationCommands>;
