import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/lazySurfaceLoaders", () => ({
  prefetchWorkspaceTool: () => undefined,
}));

import type { AppSnapshot, ServerEvent } from "../../src/shared/contracts";
import { WorkspacePanel } from "../../src/renderer/src/components/WorkspacePanel";
import { useReopenClosedPanelTab } from "../../src/renderer/src/hooks/useReopenClosedPanelTab";
import { usePaneDelegatedAgents, type PaneDelegatedAgentsInput } from "../../src/renderer/src/hooks/usePaneDelegatedAgents";
import {
  readClosedPanelTabs,
  registerPanelTabHost,
  rememberClosedPanelTabs,
  reopenClosedPanelTab,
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
    conversationExists: (id) => id === parent || id === other,
    childExists: (id) => id === child,
    navigate: vi.fn(() => true),
    ...overrides,
  };
}

beforeEach(() => {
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

  it("reopens the newest tab in the pane showing its chat and skips tabs that are open, gone or whose chat is gone", () => {
    const open = vi.fn();
    const dispose = registerPanelTabHost(parent, { isOpen: (surface) => surface === "files", open });
    rememberClosedPanelTabs(parent, [delegatedAgentSurface(child), "usage"]);
    rememberClosedPanelTabs("99999999-9999-4999-8999-999999999999", ["plan"]);
    rememberClosedPanelTabs(parent, [delegatedAgentSurface(gone), "files"]);
    const ctx = context();
    expect(reopenClosedPanelTab(ctx)).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith("usage");
    expect(readClosedPanelTabs()).toEqual([{ conversationId: parent, surface: delegatedAgentSurface(child) }]);
    expect(reopenClosedPanelTab(ctx)).toBe(true);
    expect(open).toHaveBeenLastCalledWith(delegatedAgentSurface(child));
    expect(reopenClosedPanelTab(ctx)).toBe(false);
    expect(ctx.navigate).not.toHaveBeenCalled();
    dispose();
  });

  it("waits for the snapshot instead of dropping tabs", () => {
    rememberClosedPanelTabs(parent, ["changes"]);
    expect(reopenClosedPanelTab(context({ conversationExists: () => null }))).toBe(false);
    expect(readClosedPanelTabs()).toHaveLength(1);
  });

  it("navigates the main view to a chat that is not shown and opens the tab when its pane mounts", () => {
    rememberClosedPanelTabs(other, ["changes"]);
    const navigate = vi.fn(() => true);
    expect(reopenClosedPanelTab(context({ navigate }))).toBe(true);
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

  it("reopens with Ctrl+Shift+T, but not from a focused terminal or while a dialog is open", () => {
    const open = vi.fn();
    const dispose = registerPanelTabHost(parent, { isOpen: () => false, open });
    const snapshot = { conversations: [{ id: parent }], archivedDelegatedChildren: [], archivedConversationRefs: [] } as unknown as AppSnapshot;
    renderHook(() => useReopenClosedPanelTab(snapshot, () => true, true));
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
    expect(open).toHaveBeenCalledExactlyOnceWith("changes");
    terminal.remove();
    dispose();
  });
});
