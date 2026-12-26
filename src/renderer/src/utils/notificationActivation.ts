import type { Conversation } from "@shared/contracts";

export function activateNotificationConversation(
  conversation: Conversation,
  actions: {
    selectConversation: (conversation: Conversation) => void;
    showWorkspace: () => void;
    closeSidebar: () => void;
    closePalette: () => void;
    closeCommitDialog: () => void;
    closePullRequestDialog: () => void;
    closeProviderAuth: () => void;
  },
): void {
  actions.closeCommitDialog();
  actions.closePullRequestDialog();
  actions.closeProviderAuth();
  actions.closeSidebar();
  actions.closePalette();
  actions.selectConversation(conversation);
  actions.showWorkspace();
}
