import { createSurfaceLoader } from "../../utils/surfaceLoader";

export const loadThreadActions = createSurfaceLoader(async () => ({
  default: (await import("../ConversationActionsMenu")).ConversationActionsMenu,
}));

export const loadSelectionActions = createSurfaceLoader(async () => ({
  default: (await import("./SidebarSelectionMenu")).SidebarSelectionMenu,
}));

export const loadGroupActions = createSurfaceLoader(async () => ({
  default: (await import("./WorkGroupMenu")).WorkGroupMenu,
}));
