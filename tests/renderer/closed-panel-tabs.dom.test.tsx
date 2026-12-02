import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/lazySurfaceLoaders", () => ({
  prefetchWorkspaceTool: () => undefined,
}));

import type { AppSnapshot, ServerEvent } from "../../src/shared/contracts";
import { WorkspacePanel } from "../../src/renderer/src/components/WorkspacePanel";
import { useReopenClosedPanelTab } from "../../src/renderer/src/hooks/useReopenClosedPanelTab";
import { usePaneDelegatedAgents, type PaneDelegatedAgentsInput } from "../../src/renderer/src/hooks/usePaneDelegatedAgents";
import { usePrimaryWorkspaceScene } from "../../src/renderer/src/components/workspace-scene/usePrimaryWorkspaceScene";
import { useConversationNavigation } from "../../src/renderer/src/hooks/useConversationNavigation";
import { shell } from "./delegated-agent-pane-fixture";
import {
  readClosedPanelTabs,
  registerPanelTabHost,
  rememberClosedPanelTabs,
  reopenClosedPanelTab,
  openPanelTabSurface,
  PENDING_PANEL_OPEN_TTL_MS,
  takePendingReopen,
  type ConversationPresence,
  type ReopenContext,
} from "../../src/renderer/src/utils/closedPanelTabs";
import { delegatedAgentSurface } from "../../src/renderer/src/utils/delegatedAgentPanel";
import {
  activateRightPanelSurface,
  closeRightPanelSurface,
  EMPTY_RIGHT_PANEL_STATE,
  openRightPanelSurface,
  type RightPanelState,
} from "../../src/renderer/src/utils/rightPanelSurfaces";

const parent = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const child = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const gone = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function context(overrides: Partial<ReopenContext> = {}): ReopenContext {
  return {
    snapshotReady: true,
    known: (id) => id === parent || id === other || id === child ? "live" : null,
    read: vi.fn(async (): Promise<ConversationPresence> => "deleted"),
    navigate: vi.fn(() => true),
    ...overrides,
  };
}

beforeEach(() => {
  takePendingReopen(parent);
  takePendingReopen(other);
  window.localStorage.clear();
});

describe("closed panel tabs", () => {
  it("keeps the newest twenty closed tabs per chat, newest first, without the terminal or duplicates", () => {
    rememberClosedPanelTabs(parent, ["changes", "terminal"]);
    rememberClosedPanelTabs(parent, ["files", delegatedAgentSurface(child)]);
    rememberClosedPanelTabs(parent, ["changes"]);
    expect(readClosedPanelTabs()).toEqual([
      { conversationId: parent, surface: "changes" },
      { conversationId: parent, surface: delegatedAgentSurface(child) },
      { conversationId: parent, surface: "files" },
    ]);
    for (let index = 0; index < 25; index += 1) rememberClosedPanelTabs(`${index}`.padStart(8, "0") + "-0000-4000-8000-000000000000", ["usage"]);
    expect(readClosedPanelTabs()).toHaveLength(20);
  });

  it("reopens the newest tab in the pane showing its chat and drops tabs that are open or confirmed deleted", async () => {
    const open = vi.fn();
    const dispose = registerPanelTabHost(parent, { isOpen: (surface) => surface === "files", open });
    rememberClosedPanelTabs(parent, [delegatedAgentSurface(child), "usage"]);
    rememberClosedPanelTabs("99999999-9999-4999-8999-999999999999", ["plan"]);
    rememberClosedPanelTabs(parent, [delegatedAgentSurface(gone), "files"]);
    const ctx = context();
    expect(await reopenClosedPanelTab(ctx)).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith("usage");
    expect(readClosedPanelTabs()).toEqual([{ conversationId: parent, surface: delegatedAgentSurface(child) }]);
    expect(ctx.read).toHaveBeenCalledWith(gone);
    expect(ctx.read).toHaveBeenCalledWith("99999999-9999-4999-8999-999999999999");
    expect(await reopenClosedPanelTab(ctx)).toBe(true);
    expect(open).toHaveBeenLastCalledWith(delegatedAgentSurface(child));
    expect(await reopenClosedPanelTab(ctx)).toBe(false);
    expect(ctx.navigate).not.toHaveBeenCalled();
    dispose();
  });

  it("waits for the snapshot instead of dropping tabs", async () => {
    rememberClosedPanelTabs(parent, ["changes"]);
    expect(await reopenClosedPanelTab(context({ snapshotReady: false }))).toBe(false);
    expect(readClosedPanelTabs()).toHaveLength(1);
  });

  it("reopens an archived child missing from the bounded snapshot after reading it, and keeps tabs it cannot resolve", async () => {
    const open = vi.fn();
    const dispose = registerPanelTabHost(parent, { isOpen: () => false, open });
    rememberClosedPanelTabs(parent, [delegatedAgentSurface(gone)]);
    const read = vi.fn(async (): Promise<ConversationPresence> => "unknown");
    expect(await reopenClosedPanelTab(context({ read }))).toBe(false);
    expect(read).toHaveBeenCalledExactlyOnceWith(gone);
    expect(readClosedPanelTabs()).toEqual([{ conversationId: parent, surface: delegatedAgentSurface(gone) }]);
    read.mockResolvedValue("archived");
    expect(await reopenClosedPanelTab(context({ read }))).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith(delegatedAgentSurface(gone));
    expect(readClosedPanelTabs()).toEqual([]);
    dispose();
  });

  it("keeps a tab whose chat is archived and drops one whose chat is confirmed deleted", async () => {
    const archivedOwner = "33333333-3333-4333-8333-333333333333";
    rememberClosedPanelTabs(archivedOwner, ["files"]);
    rememberClosedPanelTabs(gone, ["changes"]);
    const read = vi.fn(async (id: string): Promise<ConversationPresence> => id === gone ? "deleted" : "archived");
    const navigate = vi.fn(() => true);
    expect(await reopenClosedPanelTab(context({ read, navigate }))).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(readClosedPanelTabs()).toEqual([{ conversationId: archivedOwner, surface: "files" }]);
  });

  it("navigates the main view to a chat that is not shown and opens the tab when its pane mounts", async () => {
    rememberClosedPanelTabs(other, ["changes"]);
    const navigate = vi.fn(() => true);
    expect(await reopenClosedPanelTab(context({ navigate }))).toBe(true);
    expect(navigate).toHaveBeenCalledExactlyOnceWith(other);
    let panel: RightPanelState = EMPTY_RIGHT_PANEL_STATE;
    const input = {
      paneOwner: "primary",
      parentConversationId: other,
      layout: {
        panel: EMPTY_RIGHT_PANEL_STATE, activateSurface: vi.fn(), closeSurface: vi.fn(),
        updatePanel: (update: (current: RightPanelState) => RightPanelState) => { panel = update(panel); },
      },
      conversations: [{ id: other, delegatedFrom: null }],
      delegation: null,
      panelAvailable: true,
      visible: true,
      shared: { connection: { status: "online", subscribe: () => () => undefined }, request: vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: "x" })) },
      hostTools: { openTurnDiff: vi.fn(), compareTurnArtifacts: vi.fn(), openTurnFile: vi.fn() },
      openInMainView: vi.fn(() => true),
    } as unknown as PaneDelegatedAgentsInput;
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    expect(panel.surfaces).toEqual(["changes"]);
    expect(panel.activeSurfaceId).toBe("changes");
    const tools = hook.result.current.decorateTools({ panel: { surfaces: [], activeSurface: null, visible: true } } as never)!;
    tools.panel.onSurfacesClosed?.(["files"]);
    expect(readClosedPanelTabs()).toEqual([{ conversationId: other, surface: "files" }]);
    hook.unmount();
  });

  it("reports the tabs the user closes, not the ones the panel drops", () => {
    const closed: string[][] = [];
    function Host(): React.JSX.Element {
      const [state, setState] = useState<RightPanelState>({ isOpen: true, surfaces: ["changes", "files", "usage"], activeSurfaceId: "changes" });
      return (
        <WorkspacePanel
          surfaces={state.surfaces}
          activeSurface={state.activeSurfaceId}
          visible={state.isOpen}
          onActivateSurface={(surface) => setState((current) => activateRightPanelSurface(current, surface))}
          onOpenSurface={(surface) => setState((current) => openRightPanelSurface(current, surface))}
          onCloseSurface={(surface) => setState((current) => closeRightPanelSurface(current, surface))}
          onSurfacesClosed={(surfaces) => closed.push([...surfaces])}
        >
          <span />
        </WorkspacePanel>
      );
    }
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "Close Files" }));
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Changes" }).closest(".panel-tab")!);
    fireEvent.click(screen.getByRole("menuitem", { name: "Close all" }));
    expect(closed).toEqual([["files"], ["changes", "usage"]]);
  });

  it("reopens with Ctrl+Shift+T, but not from a focused terminal or while a dialog is open", async () => {
    const open = vi.fn();
    const dispose = registerPanelTabHost(parent, { isOpen: () => false, open });
    const snapshot = { conversations: [{ id: parent }], archivedDelegatedChildren: [], archivedConversationRefs: [] } as unknown as AppSnapshot;
    renderHook(() => useReopenClosedPanelTab(snapshot, vi.fn(), () => true, true));
    const chord = (target: EventTarget) => {
      const event = new KeyboardEvent("keydown", { key: "T", code: "KeyT", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
      act(() => { target.dispatchEvent(event); });
      return event;
    };
    rememberClosedPanelTabs(parent, ["changes"]);
    const terminal = document.createElement("div");
    terminal.className = "xterm";
    terminal.innerHTML = "<textarea></textarea>";
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(terminal);
    expect(chord(terminal.querySelector("textarea")!).defaultPrevented).toBe(false);
    document.body.append(dialog);
    expect(chord(document.body).defaultPrevented).toBe(false);
    dialog.remove();
    expect(open).not.toHaveBeenCalled();
    expect(chord(document.body).defaultPrevented).toBe(true);
    await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith("changes"));
    terminal.remove();
    dispose();
  });

  it("navigates to a chat pinned in a hidden split instead of opening the tab where nobody sees it", async () => {
    let panel: RightPanelState = EMPTY_RIGHT_PANEL_STATE;
    const input = {
      paneOwner: "secondary",
      parentConversationId: other,
      layout: {
        panel: EMPTY_RIGHT_PANEL_STATE, activateSurface: vi.fn(), closeSurface: vi.fn(),
        updatePanel: (update: (current: RightPanelState) => RightPanelState) => { panel = update(panel); },
      },
      conversations: [{ id: other, delegatedFrom: null }],
      delegation: null,
      panelAvailable: true,
      visible: false,
      shared: { connection: { status: "online", subscribe: () => () => undefined }, request: vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: "x" })) },
      hostTools: { openTurnDiff: vi.fn(), compareTurnArtifacts: vi.fn(), openTurnFile: vi.fn() },
      openInMainView: vi.fn(() => true),
    } as unknown as PaneDelegatedAgentsInput;
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    rememberClosedPanelTabs(other, ["changes"]);
    const navigate = vi.fn(() => true);
    expect(await reopenClosedPanelTab(context({ navigate }))).toBe(true);
    expect(navigate).toHaveBeenCalledExactlyOnceWith(other);
    expect(panel.surfaces).toEqual([]);
    hook.unmount();
  });

  it("is installed by the primary workspace scene", async () => {
    const open = vi.fn();
    const dispose = registerPanelTabHost(parent, { isOpen: () => false, open });
    rememberClosedPanelTabs(parent, ["changes"]);
    const snapshot = { conversations: [{ id: parent, delegatedFrom: null }], archivedDelegatedChildren: [], archivedConversationRefs: [] } as unknown as AppSnapshot;
    const hook = renderHook(() => usePrimaryWorkspaceScene({
      scene: { chat: {}, tools: null } as never,
      snapshot,
      conversation: null,
      project: null,
      drafting: false,
      detached: false,
      detachedWindowOpen: false,
      delegation: null,
      sendingConversationIds: new Set(),
      splitScene: null,
      visible: true,
      layout: { panel: EMPTY_RIGHT_PANEL_STATE, activateSurface: vi.fn(), closeSurface: vi.fn(), updatePanel: vi.fn() } as never,
      shared: { connection: { status: "online", subscribe: () => () => undefined }, request: vi.fn() } as never,
      hostTools: { openTurnDiff: vi.fn(), compareTurnArtifacts: vi.fn(), openTurnFile: vi.fn() },
      openInMainView: vi.fn(() => true),
      openWorkspaceRunPreview: vi.fn(),
      selectConversation: vi.fn(),
    }));
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "T", code: "KeyT", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith("changes"));
    hook.unmount();
    dispose();
  });

  it("keeps the history of a chat open in a detached window and sets no pending reopen for it", async () => {
    const target = { ...shell(other, "Detached split"), archivedAt: null };
    const focus = vi.fn(async () => true);
    const select = vi.fn();
    const detachedIds = new Set([other]);
    const navigation = renderHook(() => useConversationNavigation({
      snapshot: null,
      conversation: null,
      splitConversation: target,
      detachedChats: { conversationIds: detachedIds, focus },
      exitGlobalChat: vi.fn(),
      conversationSelectionGenerationRef: { current: 0 },
      splitSelectionTransitionsRef: { current: 0 },
      setSuppressedMainConversationIds: vi.fn(),
      setSecondaryPaneFirst: vi.fn(),
      selectConversationCommand: select,
      updateSplitConversationId: vi.fn(),
      request: vi.fn(),
      setActionError: vi.fn(),
    } as unknown as Parameters<typeof useConversationNavigation>[0]));
    const navigate = (id: string): boolean => {
      if (id !== target.id) return false;
      navigation.result.current.selectConversation(target as never);
      return true;
    };
    rememberClosedPanelTabs(other, ["files"]);
    rememberClosedPanelTabs(other, ["changes"]);
    const snapshot = { conversations: [{ id: other, delegatedFrom: null }], archivedDelegatedChildren: [], archivedConversationRefs: [] } as unknown as AppSnapshot;
    renderHook(() => useReopenClosedPanelTab(snapshot, vi.fn(), navigate, true, detachedIds));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      act(() => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "T", code: "KeyT", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      });
      await act(async () => { await Promise.resolve(); });
    }
    expect(focus).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(readClosedPanelTabs()).toEqual([{ conversationId: other, surface: "changes" }, { conversationId: other, surface: "files" }]);
    expect(takePendingReopen(other)).toBeNull();
  });

  it("drops a lineage open whose panel host never registered once it expires", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      openPanelTabSurface(parent, delegatedAgentSurface(child));
      vi.setSystemTime(Date.now() + PENDING_PANEL_OPEN_TTL_MS - 1);
      expect(takePendingReopen(parent)).toBe(delegatedAgentSurface(child));
      openPanelTabSurface(parent, delegatedAgentSurface(child));
      vi.setSystemTime(Date.now() + PENDING_PANEL_OPEN_TTL_MS + 1);
      expect(takePendingReopen(parent)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a navigated entry until the destination pane consumes it", async () => {
    rememberClosedPanelTabs(other, ["changes"]);
    expect(await reopenClosedPanelTab(context({ navigate: vi.fn(() => true) }))).toBe(true);
    expect(readClosedPanelTabs()).toEqual([{ conversationId: other, surface: "changes" }]);
    expect(takePendingReopen(other)).toBe("changes");
    expect(readClosedPanelTabs()).toEqual([]);
  });
});
