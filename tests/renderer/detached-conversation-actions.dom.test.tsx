import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ServerEvent } from "../../src/shared/contracts";
import { useConversationNavigation } from "../../src/renderer/src/hooks/useConversationNavigation";
import { useConversationPlacement } from "../../src/renderer/src/hooks/useConversationPlacement";
import type { DetachedChatWindowsController } from "../../src/renderer/src/hooks/useDetachedChatWindows";
import {
  markTerminalPanelMounted,
  terminalStorageKey,
} from "../../src/renderer/src/components/TerminalPanelSupport";
import { liveTerminalIdsForHandoff } from "../../src/renderer/src/components/terminalTabStorage";
import { PRIMARY_SPLIT_LAYOUT } from "../../src/renderer/src/utils/splitLayout";
import { conversation, deferred } from "./composer-fixtures";

type PlacementOptions = Parameters<typeof useConversationPlacement>[0];
type OpenAction = "openConversationInWindow" | "openConversationInSplit";

function placement(options: Pick<PlacementOptions, "detachedChats" | "selectConversation" | "setActionError">
  & Partial<PlacementOptions>) {
  return renderHook(() => useConversationPlacement({
    snapshot: null,
    conversation: primary,
    split: {
      layout: PRIMARY_SPLIT_LAYOUT, freeOwner: "secondary", ownerOf: () => null, commitLayout: vi.fn(),
      setPaneConversation: vi.fn(), updateSplitConversationId: vi.fn(), closePane: vi.fn(),
    },
    suppressed: { suppressedIds: new Set(), suppressInMain: vi.fn(), showInMain: vi.fn() },
    exitGlobalChat: vi.fn(),
    showWorkspace: vi.fn(),
    ...options,
  })).result.current;
}

const primary = conversation("primary");
const target = conversation("detached");
const newer = conversation("newer");
const ok: ServerEvent = { type: "request.ok", requestId: "selection" };

function fixture(action: OpenAction) {
  const focused = deferred<boolean>();
  const focus = vi.fn(() => focused.promise);
  const select = vi.fn(async () => ok);
  const error = vi.fn();
  const detachedChats: DetachedChatWindowsController = {
    ready: true, windows: [{ conversationId: target.id, alwaysOnTop: false }],
    conversationIds: new Set([target.id]), atLimit: false, focus, open: vi.fn(),
  };
  const generation = { current: 0 };
  const hook = renderHook(() => useConversationNavigation({
    snapshot: null, conversation: primary, splitConversation: null, detachedChats,
    exitGlobalChat: vi.fn(), conversationSelectionGenerationRef: generation,
    splitSelectionTransitionsRef: { current: 0 }, showInMain: vi.fn(),
    setSecondaryPaneFirst: vi.fn(), selectConversationCommand: select,
    updateSplitConversationId: vi.fn(), request: vi.fn(), setActionError: error,
  }));
  const invoke = placement({
    detachedChats, selectConversation: hook.result.current.selectConversation, setActionError: error,
  })[action];
  return { invoke, hook, focused, focus, select, error };
}

describe.each<OpenAction>(["openConversationInWindow", "openConversationInSplit"])("%s detached ownership", (action) => {
  it.each(["false", "rejected"])("falls back to main when native focus is %s", async (outcome) => {
    const f = fixture(action);
    act(() => f.invoke(target));
    expect(f.focus).toHaveBeenCalledExactlyOnceWith(target.id);
    expect(f.select).not.toHaveBeenCalled();
    await act(async () => {
      if (outcome === "false") f.focused.resolve(false);
      else f.focused.reject(new Error("Synthetic native focus failure"));
    });
    expect(f.select).toHaveBeenCalledExactlyOnceWith("conversation.select", target.id, undefined);
    expect(f.error.mock.calls.flat()).not.toContainEqual(expect.any(String));
  });

  it("retains a successfully focused detached owner", async () => {
    const f = fixture(action);
    act(() => f.invoke(target));
    await act(async () => f.focused.resolve(true));
    expect(f.focus).toHaveBeenCalledExactlyOnceWith(target.id);
    expect(f.select).not.toHaveBeenCalled();
  });

  it.each(["false", "rejected"])("does not override newer navigation after late %s focus", async (outcome) => {
    const f = fixture(action);
    act(() => f.invoke(target));
    await act(async () => f.hook.result.current.selectConversation(newer));
    await act(async () => {
      if (outcome === "false") f.focused.resolve(false);
      else f.focused.reject(new Error("Synthetic stale focus failure"));
    });
    expect(f.select).toHaveBeenCalledExactlyOnceWith("conversation.select", newer.id, undefined);
    expect(f.error.mock.calls.flat()).not.toContainEqual(expect.any(String));
  });
});

describe("openConversationInWindow terminal handoff", () => {
  it("captures the live terminal ids before suppression unmounts the panel", async () => {
    const storageKey = terminalStorageKey(target.projectId, target.id);
    const terminalIds = ["81818181-8181-4181-8181-818181818181"];
    window.sessionStorage.setItem(storageKey, JSON.stringify(terminalIds));
    const unmountPanel = markTerminalPanelMounted(storageKey);
    const open = vi.fn(async () => ({
      conversationId: target.id,
      alwaysOnTop: false,
      disposition: "opened" as const,
    }));
    const detachedChats: DetachedChatWindowsController = {
      ready: true, windows: [], conversationIds: new Set(), atLimit: false,
      focus: vi.fn(), open,
    };
    const { openConversationInWindow } = placement({
      detachedChats,
      selectConversation: vi.fn(),
      setActionError: vi.fn(),
      suppressed: { suppressedIds: new Set(), suppressInMain: vi.fn(() => unmountPanel()), showInMain: vi.fn() },
    });
    try {
      openConversationInWindow(target);
      expect(liveTerminalIdsForHandoff(target.projectId, target.id)).toEqual([]);
      await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith({
        conversationId: target.id,
        title: target.title,
        draft: "",
        terminalIds,
      }));
    } finally {
      unmountPanel();
      window.sessionStorage.clear();
    }
  });
});

describe("openConversationInWindow failure", () => {
  it.each([[false, 1], [true, 0]])("restores the pane, and the main view unless it was already hidden (%s)", async (hidden, shown) => {
    const showInMain = vi.fn();
    const setPaneConversation = vi.fn();
    const setActionError = vi.fn();
    const { openConversationInWindow } = placement({
      detachedChats: { conversationIds: new Set(), open: vi.fn(async () => { throw new Error("No window"); }) },
      selectConversation: vi.fn(),
      setActionError,
      split: {
        layout: PRIMARY_SPLIT_LAYOUT, freeOwner: "tertiary", ownerOf: () => "secondary", commitLayout: vi.fn(),
        setPaneConversation, updateSplitConversationId: vi.fn(), closePane: vi.fn(),
      },
      suppressed: { suppressedIds: new Set(hidden ? [target.id] : []), suppressInMain: vi.fn(), showInMain },
    });
    openConversationInWindow(target);
    await vi.waitFor(() => expect(setActionError).toHaveBeenLastCalledWith("No window"));
    expect(setPaneConversation.mock.calls).toEqual([["secondary", null], ["secondary", target.id]]);
    expect(showInMain).toHaveBeenCalledTimes(shown);
  });
});
