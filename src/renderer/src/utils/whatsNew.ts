import { createDialogSwitch } from "./dialogSwitch";

const whatsNew = createDialogSwitch();

export const subscribeWhatsNew = whatsNew.subscribe;
export const whatsNewIsOpen = whatsNew.isOpen;
export const openWhatsNew = whatsNew.open;
export const closeWhatsNew = whatsNew.close;

export function whatsNewShouldOpen(conditions: {
  pendingVersion: string | null;
  workspaceReady: boolean;
  updateInProgress: boolean;
  overlayOpen: boolean;
  windowVisible: boolean;
  deferred: boolean;
}): boolean {
  return conditions.pendingVersion !== null
    && conditions.workspaceReady
    && conditions.windowVisible
    && !conditions.updateInProgress
    && !conditions.overlayOpen
    && !conditions.deferred;
}
