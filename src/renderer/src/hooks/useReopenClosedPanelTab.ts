import { useEffect, useRef } from "react";
import type { AppSnapshot } from "@shared/contracts";

import { isReopenClosedTabChord, reopenClosedPanelTab } from "../utils/closedPanelTabs";

const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"]';

export function useReopenClosedPanelTab(
  snapshot: AppSnapshot | null,
  navigate: (conversationId: string) => boolean,
  enabled: boolean,
): void {
  const latest = useRef({ snapshot, navigate, enabled });
  latest.current = { snapshot, navigate, enabled };
  useEffect(() => {
    const platform = window.inertia?.getPlatform() ?? "unknown";
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !isReopenClosedTabChord(event, platform)) return;
      if (event.ctrlKey && event.target instanceof Element && event.target.closest(".xterm")) return;
      const { snapshot: current, navigate: go, enabled: active } = latest.current;
      if (!active || document.querySelector(MODAL_SELECTOR)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const live = new Set(current?.conversations.map(({ id }) => id) ?? []);
      const archived = new Set([
        ...(current?.archivedDelegatedChildren ?? []).map(({ id }) => id),
        ...(current?.archivedConversationRefs ?? []).map(({ id }) => id),
      ]);
      reopenClosedPanelTab({
        conversationExists: (id) => current ? live.has(id) : null,
        childExists: (id) => live.has(id) || archived.has(id),
        navigate: go,
      });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
