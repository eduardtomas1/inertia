import { useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { chatCount, selectionRange, type SelectionGesture } from "../utils/sidebarSelection";
import type { WorkIndexItem } from "./useSidebarWorkIndex";

const NONE: ReadonlySet<string> = new Set();
const THREAD_PREFIX = "thread:";

interface SelectionState {
  scope: string;
  ids: ReadonlySet<string>;
  kept: ReadonlySet<string>;
  anchor: string | null;
  used: boolean;
}

export interface SidebarSelection {
  ids: ReadonlySet<string>;
  announcement: string;
  carried: (conversationId: string) => readonly string[];
  select: (conversationId: string, gesture: SelectionGesture) => void;
  clear: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => boolean;
}

export function useSidebarSelection({ enabled, scope, items, openConversationId, focusIdentity }: {
  enabled: boolean;
  scope: string;
  items: readonly WorkIndexItem[];
  openConversationId: string | null;
  focusIdentity: (identity: string) => boolean;
}): SidebarSelection {
  const [stored, setStored] = useState<SelectionState>(
    () => ({ scope, ids: NONE, kept: NONE, anchor: null, used: false }),
  );
  const order = useMemo(
    () => items.flatMap((item) => (item.kind === "thread" ? [item.conversation.id] : [])),
    [items],
  );
  const state = useMemo<SelectionState>(() => {
    if (stored.ids.size === 0) return stored;
    if (stored.scope !== scope) return { ...stored, ids: NONE, kept: NONE, anchor: null };
    const listed = new Set(order);
    const ids = [...stored.ids].filter((id) => listed.has(id));
    const anchor = stored.anchor !== null && listed.has(stored.anchor) ? stored.anchor : ids.at(-1) ?? null;
    if (ids.length === stored.ids.size && anchor === stored.anchor) return stored;
    return {
      ...stored,
      ids: new Set(ids),
      kept: new Set([...stored.kept].filter((id) => listed.has(id))),
      anchor,
    };
  }, [order, scope, stored]);
  if (state !== stored) setStored(state);
  const { ids, kept, anchor } = state;

  const extend = (from: string | null, to: string): void => {
    const range = selectionRange(order, from, to);
    setStored({
      scope,
      ids: new Set([...kept].filter((id) => ids.has(id)).concat(range)),
      kept,
      anchor: range.includes(from ?? "") ? from : to,
      used: true,
    });
  };
  const toggle = (conversationId: string): void => {
    const next = new Set(ids);
    if (!next.delete(conversationId)) next.add(conversationId);
    setStored({ scope, ids: next, kept: next, anchor: conversationId, used: true });
  };
  const clear = (): void => {
    if (ids.size > 0) setStored({ ...state, ids: NONE, kept: NONE, anchor: null });
  };

  return {
    ids,
    announcement: ids.size > 1
      ? `${chatCount(ids.size)} selected. Shift+F10 opens actions for them.`
      : ids.size === 1 ? "1 chat selected" : state.used ? "Selection cleared" : "",
    carried: (conversationId) => (ids.size > 1 && ids.has(conversationId)
      ? order.filter((id) => ids.has(id))
      : [conversationId]),
    select: (conversationId, gesture) => {
      if (!enabled || !order.includes(conversationId)) return;
      if (gesture === "toggle") toggle(conversationId);
      else extend(ids.size > 0 ? anchor : openConversationId, conversationId);
    },
    clear,
    onKeyDown: (event) => {
      if (!enabled || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return false;
      if (event.key === "Escape" && !event.shiftKey && ids.size > 0) {
        if (!(event.target instanceof HTMLElement) || event.target.matches("input")) return false;
        event.preventDefault();
        event.stopPropagation();
        clear();
        return true;
      }
      if (!event.shiftKey) return false;
      const identity = event.target instanceof HTMLElement ? event.target.dataset.workFocusId : undefined;
      const focused = identity?.startsWith(THREAD_PREFIX) ? identity.slice(THREAD_PREFIX.length) : null;
      const index = focused === null ? -1 : order.indexOf(focused);
      if (focused === null || index < 0) return false;
      if (event.key === " ") {
        event.preventDefault();
        toggle(focused);
        return true;
      }
      const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      if (step === 0) return false;
      event.preventDefault();
      const target = order[index + step];
      if (target === undefined) return true;
      extend(ids.size > 0 ? anchor ?? focused : focused, target);
      focusIdentity(`${THREAD_PREFIX}${target}`);
      return true;
    },
  };
}
