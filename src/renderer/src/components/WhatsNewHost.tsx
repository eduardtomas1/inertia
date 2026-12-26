import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { AppSnapshot } from "@shared/contracts";
import type { AppUpdateStatus } from "@shared/desktop";
import type { ReleaseHighlightsStatus } from "@shared/release-highlights";

import { useDocumentVisibility } from "../hooks/useDocumentPresence";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import {
  nativePreviewSuspended,
  NATIVE_PREVIEW_SUSPENSION_CHANGED,
} from "../utils/nativePreviewOverlay";
import { subscribeWelcomeGuide, welcomeGuideIsOpen } from "../utils/welcomeGuide";
import {
  closeWhatsNew,
  openWhatsNew,
  subscribeWhatsNew,
  whatsNewIsOpen,
  whatsNewShouldOpen,
} from "../utils/whatsNew";
import { DialogPresence, useDialogPresence } from "./DialogPresence";
import { loadWhatsNew } from "./whatsNewLoader";

const QUIET_MS = 1_500;
const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], [role="alertdialog"], dialog[open]';
const NO_RELEASE_PAGES: ReleaseHighlightsStatus["releasePages"] = [];
const UPDATE_STATES_IN_PROGRESS: ReadonlySet<string> = new Set(["downloading", "downloaded", "installing"]);

function holdsDraft(element: Element | null): boolean {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return element.value !== "";
  return element instanceof HTMLElement && element.isContentEditable && element.textContent !== "";
}

function subscribeOverlays(onChange: () => void): () => void {
  window.addEventListener(NATIVE_PREVIEW_SUSPENSION_CHANGED, onChange);
  return () => window.removeEventListener(NATIVE_PREVIEW_SUSPENSION_CHANGED, onChange);
}

export function WhatsNewHost({
  workspaceReady,
  snapshot,
  appUpdateStatus,
  onOpenSettings,
  onLoadError,
}: {
  workspaceReady: boolean;
  snapshot: AppSnapshot | null;
  appUpdateStatus: AppUpdateStatus | null;
  onOpenSettings: () => void;
  onLoadError: (message: string) => void;
}): React.JSX.Element {
  const open = useSyncExternalStore(subscribeWhatsNew, whatsNewIsOpen);
  const overlayOpen = useSyncExternalStore(subscribeOverlays, nativePreviewSuspended);
  const welcomeOpen = useSyncExternalStore(subscribeWelcomeGuide, welcomeGuideIsOpen);
  const windowVisible = useDocumentVisibility();
  const [status, setStatus] = useState<ReleaseHighlightsStatus | null>(null);
  const [deferred, setDeferred] = useState(welcomeOpen);
  const [session, setSession] = useState({ open, id: 0, version: null as string | null });
  const [, setLoads] = useState(0);
  const WhatsNew = loadWhatsNew.peek()?.WhatsNew ?? null;
  const pendingVersion = status?.pendingVersion ?? null;

  if (welcomeOpen && !deferred) setDeferred(true);
  if (session.open !== open) {
    setSession({ open, id: open ? session.id + 1 : session.id, version: open ? pendingVersion : session.version });
  }

  useNativePreviewSuspension(useDialogPresence(open));

  useEffect(() => {
    const read = window.inertia?.getReleaseHighlights;
    if (typeof read !== "function") return;
    let current = true;
    void read().then((next) => {
      if (current) setStatus(next);
    }, () => undefined);
    return () => {
      current = false;
    };
  }, []);

  const shouldOpen = !open && whatsNewShouldOpen({
    pendingVersion,
    workspaceReady,
    updateInProgress: UPDATE_STATES_IN_PROGRESS.has(appUpdateStatus?.state ?? ""),
    overlayOpen,
    windowVisible,
    deferred,
  });
  useEffect(() => {
    if (!shouldOpen) return;
    void loadWhatsNew();
    let timer = 0;
    let pointerHeld = false;
    let dragging = false;
    const interrupts = (): boolean => pointerHeld
      || dragging
      || holdsDraft(document.activeElement)
      || document.querySelector(MODAL_SELECTOR) !== null;
    const wait = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (interrupts()) wait();
        else openWhatsNew();
      }, QUIET_MS);
    };
    const track = (type: string, update: () => void): (() => void) => {
      const listener = (): void => {
        update();
        wait();
      };
      window.addEventListener(type, listener, true);
      return () => window.removeEventListener(type, listener, true);
    };
    const untrack = [
      track("keydown", () => undefined),
      track("pointerdown", () => { pointerHeld = true; }),
      track("pointerup", () => { pointerHeld = false; }),
      track("pointercancel", () => { pointerHeld = false; }),
      track("dragstart", () => { dragging = true; }),
      track("dragend", () => { dragging = false; }),
      track("drop", () => { dragging = false; }),
    ];
    wait();
    return () => {
      window.clearTimeout(timer);
      for (const stop of untrack) stop();
    };
  }, [shouldOpen]);

  useEffect(() => {
    if (!open || WhatsNew) return;
    let current = true;
    void loadWhatsNew().then(
      () => {
        if (current) setLoads((loads) => loads + 1);
      },
      () => {
        if (!current) return;
        setDeferred(true);
        closeWhatsNew();
        onLoadError("What’s new could not be loaded. Try again.");
      },
    );
    return () => {
      current = false;
    };
  }, [WhatsNew, onLoadError, open]);

  const close = useCallback(() => {
    closeWhatsNew();
    if (pendingVersion === null) return;
    setStatus((current) => current && { ...current, pendingVersion: null });
    void window.inertia.acknowledgeReleaseHighlights().then(setStatus, () => undefined);
  }, [pendingVersion]);

  return (
    <DialogPresence open={open}>
      {WhatsNew && (
        <WhatsNew
          key={session.id}
          initialVersion={session.version}
          productName={(status ?? appUpdateStatus)?.channel === "canary" ? "Inertia Canary" : "Inertia"}
          releasePages={status?.releasePages ?? NO_RELEASE_PAGES}
          workspace={{ snapshot, online: workspaceReady, onOpenSettings }}
          onClose={close}
          onAction={(run) => {
            close();
            run();
          }}
          onOpenPage={(url) => {
            void window.inertia.openExternal(url).catch(() => {
              onLoadError("The release page could not be opened. Try again or check your default browser.");
            });
          }}
        />
      )}
    </DialogPresence>
  );
}
