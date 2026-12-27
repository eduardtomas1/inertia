import type { AppSnapshot, Conversation } from "@shared/contracts";
import { detachedChatWindowTitle } from "@shared/desktop-window-title";

import { liveTerminalIdsForHandoff } from "../components/terminalTabStorage";
import { prepareComposerDetachment } from "../utils/composerOwnership";
import type { SplitDropZone } from "../utils/splitConversation";
import { applySplitDrop, planSplitDrop, type SplitDropPlan, type SplitPaneOwner } from "../utils/splitLayout";
import type { useConversationNavigation } from "./useConversationNavigation";
import type { DetachedChatWindowsController } from "./useDetachedChatWindows";
import type { SplitPanes } from "./useSplitPanes";
import { useStableActions } from "./useStableController";
import type { SuppressedConversations } from "./useSuppressedConversations";

export function useConversationPlacement({
  snapshot,
  conversation,
  detachedChats,
  split,
  suppressed,
  selectConversation,
  exitGlobalChat,
  showWorkspace,
  setActionError,
}: {
  snapshot: AppSnapshot | null;
  conversation: Conversation | null;
  detachedChats: Pick<DetachedChatWindowsController, "conversationIds" | "open">;
  split: Pick<SplitPanes, "layout" | "freeOwner" | "ownerOf" | "commitLayout" | "setPaneConversation" | "updateSplitConversationId" | "closePane">;
  suppressed: SuppressedConversations;
  selectConversation: ReturnType<typeof useConversationNavigation>["selectConversation"];
  exitGlobalChat: () => void;
  showWorkspace: () => void;
  setActionError: (message: string | null) => void;
}) {
  const isDetached = ({ id }: Conversation): boolean => detachedChats.conversationIds.has(id);
  return useStableActions({
    openConversationInWindow: (target: Conversation): void => {
      setActionError(null);
      if (isDetached(target)) {
        selectConversation(target);
        return;
      }
      const preparation = prepareComposerDetachment(target.id);
      if (preparation.status === "blocked") {
        setActionError(preparation.reason);
        return;
      }
      const wasSuppressed = suppressed.suppressedIds.has(target.id);
      const splitOwner = split.ownerOf(target.id);
      const pinnedOwner = splitOwner === "primary" ? null : splitOwner;
      const terminalIds = liveTerminalIdsForHandoff(target.projectId, target.id);
      suppressed.suppressInMain(target.id);
      if (pinnedOwner) split.setPaneConversation(pinnedOwner, null);

      // Let React unmount the current composer before the second renderer owns it.
      void new Promise<number>((resolve) => requestAnimationFrame(resolve)).then(() => detachedChats.open({
        conversationId: target.id,
        title: detachedChatWindowTitle(target.title),
        draft: preparation.draft,
        terminalIds,
      })).catch((error: unknown) => {
        if (!wasSuppressed) suppressed.showInMain(target.id);
        if (pinnedOwner) split.setPaneConversation(pinnedOwner, target.id);
        setActionError(error instanceof Error
          ? error.message
          : "The chat window could not be opened.");
      });
    },
    openConversationInSplit: (target: Conversation): void => {
      if (!conversation || target.id === conversation.id || target.archivedAt !== null) return;
      if (isDetached(target)) {
        selectConversation(target);
        return;
      }
      const owner = split.freeOwner;
      if (!owner || split.ownerOf(target.id)) return;
      exitGlobalChat();
      suppressed.showInMain(target.id);
      if (owner === "secondary") split.updateSplitConversationId(target.id);
      else split.setPaneConversation(owner, target.id);
      showWorkspace();
    },
    closeConversationSplit: (target: Conversation): void => {
      const owner = split.ownerOf(target.id);
      if (owner) split.closePane(owner);
    },
    planConversationDrop: (
      conversationId: string,
      target: SplitPaneOwner,
      zones: readonly SplitDropZone[],
    ): SplitDropPlan | null =>
      planSplitDrop(split.layout, split.ownerOf(conversationId), target, zones, split.freeOwner),
    dropConversationInSplit: (conversationId: string, plan: SplitDropPlan): void => {
      const dropped = snapshot?.conversations.find(({ id }) => id === conversationId);
      if (!conversation || !dropped) return;
      if (plan.kind === "move" || plan.kind === "swap") {
        split.commitLayout(applySplitDrop(split.layout, plan));
        return;
      }
      if (dropped.archivedAt !== null || isDetached(dropped) || split.ownerOf(dropped.id)) return;
      if (plan.kind === "replace" && plan.target === "primary") {
        selectConversation(dropped, { keepPaneOrder: true });
        return;
      }
      exitGlobalChat();
      suppressed.showInMain(dropped.id);
      const owner = plan.kind === "insert" ? plan.owner : plan.target;
      if (owner !== "primary") split.setPaneConversation(owner, dropped.id);
      if (plan.kind === "insert") split.commitLayout(applySplitDrop(split.layout, plan));
    },
  });
}
