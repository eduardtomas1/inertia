import { useEffect, useSyncExternalStore } from "react";

import { createDialogSwitch } from "./dialogSwitch";

const whatsNew = createDialogSwitch();

export const subscribeWhatsNew = whatsNew.subscribe;
export const whatsNewIsOpen = whatsNew.isOpen;
export const openWhatsNew = whatsNew.open;
export const closeWhatsNew = whatsNew.close;

export const WHATS_NEW_ACTIONS = ["create-group", "new-profile", "open-settings"] as const;

export type WhatsNewActionId = (typeof WHATS_NEW_ACTIONS)[number];

const actionHandlers = new Map<WhatsNewActionId, () => void>();
const actionListeners = new Set<() => void>();
let actionRevision = 0;

function publishActions(): void {
  actionRevision += 1;
  for (const listener of actionListeners) listener();
}

export function provideWhatsNewAction(id: WhatsNewActionId, run: () => void): () => void {
  actionHandlers.set(id, run);
  publishActions();
  return () => {
    if (actionHandlers.get(id) !== run) return;
    actionHandlers.delete(id);
    publishActions();
  };
}

export function useWhatsNewAction(id: WhatsNewActionId, run: (() => void) | null | undefined): void {
  useEffect(() => (run ? provideWhatsNewAction(id, run) : undefined), [id, run]);
}

function subscribeWhatsNewActions(listener: () => void): () => void {
  actionListeners.add(listener);
  return () => {
    actionListeners.delete(listener);
  };
}

export function useWhatsNewActionHandler(id: WhatsNewActionId | undefined): (() => void) | undefined {
  useSyncExternalStore(subscribeWhatsNewActions, () => actionRevision);
  return id === undefined ? undefined : actionHandlers.get(id);
}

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
