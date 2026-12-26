import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Conversation, WorkspaceRun } from "@shared/contracts";

import { useLoadedSurface } from "../../hooks/useLoadedSurface";
import type { FloatingMenuAnchor } from "../../hooks/useFloatingMenu";
import type { SidebarSelection } from "../../hooks/useSidebarSelection";
import type { SidebarThreadView } from "../../utils/sidebarModel";
import { failedFloatingMenu } from "../surfaceFailure";
import type { SidebarGroupActions } from "./SidebarGroupActions";
import { loadSelectionActions } from "./threadActionLoader";

export function useSidebarSelectionMenu({
  selection: { ids, carried },
  actions,
  conversationMenu,
  menuAnchor,
  conversations,
  threadViewsById,
  runs,
  now,
  watching,
  dismissMenu,
  setMenuPopover,
}: {
  selection: SidebarSelection;
  actions: SidebarGroupActions | null;
  conversationMenu: string | null;
  menuAnchor: FloatingMenuAnchor | undefined;
  conversations: readonly Conversation[];
  threadViewsById: ReadonlyMap<string, SidebarThreadView>;
  runs: readonly WorkspaceRun[];
  now: number;
  watching: (conversationId: string) => boolean;
  dismissMenu: (reason: "selection" | "context-change") => void;
  setMenuPopover: (menu: string, node: HTMLDivElement | null) => void;
}): { open: boolean; menu: () => ReactNode } {
  const open = conversationMenu !== null && ids.size > 1 && ids.has(conversationMenu);
  const SelectionMenu = useLoadedSurface(loadSelectionActions, open, failedFloatingMenu("The menu for the selected chats"));
  const openedFor = useRef<ReadonlySet<string> | null>(null);
  useLayoutEffect(() => {
    if (conversationMenu === null) openedFor.current = null;
    else if (openedFor.current && openedFor.current !== ids) dismissMenu("context-change");
    else if (open) openedFor.current = ids;
  }, [conversationMenu, dismissMenu, ids, open]);
  return {
    open,
    menu: () => {
      if (!open || !SelectionMenu || !actions) return null;
      const selected = carried(conversationMenu)
        .flatMap((id) => threadViewsById.get(id)?.conversation ?? []);
      return (
        <SelectionMenu
          anchor={menuAnchor}
          openedOn={conversationMenu}
          selected={selected}
          conversations={conversations}
          runs={runs}
          now={now}
          watching={selected.some(({ id }) => watching(id))}
          actions={actions}
          onDismiss={dismissMenu}
          onSetPopover={(node) => setMenuPopover(conversationMenu, node)}
        />
      );
    },
  };
}
