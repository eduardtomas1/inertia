import { useEffect, useRef } from "react";
import type { AppSnapshot, ServerEvent } from "@shared/contracts";

import type { CommandWithoutId } from "../lib/runtimeCommands";
import { isReopenClosedTabChord, reopenClosedPanelTab, type ConversationPresence } from "../utils/closedPanelTabs";

const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"]';
const NO_DETACHED_CHATS: ReadonlySet<string> = new Set();

export async function readConversationPresence(
  request: (command: CommandWithoutId) => Promise<ServerEvent>,
  conversationId: string,
): Promise<ConversationPresence> {
  const event = await request({ type: "conversation.detail.load", payload: { conversationId, subscribe: false } });
  if (event.type !== "request.result" || event.result.kind !== "conversation.detail") return "unknown";
  const { result } = event;
  if (result.state === "deleted" || result.state === "missing") return "deleted";
  if (result.state !== "ready") return "unknown";
  return result.detail.conversation.archivedAt ? "archived" : "live";
}

export function useReopenClosedPanelTab(
  snapshot: AppSnapshot | null,
  request: (command: CommandWithoutId) => Promise<ServerEvent>,
  navigate: (conversationId: string) => boolean,
  enabled: boolean,
  detachedConversationIds: ReadonlySet<string> = NO_DETACHED_CHATS,
): void {
  const latest = useRef({ snapshot, request, navigate, enabled, detachedConversationIds });
  latest.current = { snapshot, request, navigate, enabled, detachedConversationIds };
  useEffect(() => {
    const platform = window.inertia?.getPlatform() ?? "unknown";
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !isReopenClosedTabChord(event, platform)) return;
      if (event.ctrlKey && event.target instanceof Element && event.target.closest(".xterm")) return;
      const { snapshot: current, request: send, navigate: go, enabled: active, detachedConversationIds: detached } = latest.current;
      if (!active || document.querySelector(MODAL_SELECTOR)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const live = new Set(current?.conversations.map(({ id }) => id) ?? []);
      const archived = new Set([
        ...(current?.archivedDelegatedChildren ?? []).map(({ id }) => id),
        ...(current?.archivedConversationRefs ?? []).map(({ id }) => id),
      ]);
      void reopenClosedPanelTab({
        snapshotReady: current !== null,
        known: (id) => live.has(id) ? "live" : archived.has(id) ? "archived" : null,
        read: (id) => readConversationPresence(send, id),
        navigate: go,
        unreachable: (id) => detached.has(id),
      });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
