import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/lazySurfaceLoaders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/renderer/src/components/lazySurfaceLoaders")>()),
  prefetchWorkspaceTool: () => undefined,
}));
vi.mock("../../src/renderer/src/components/ChatWorkspace", () => ({
  ChatWorkspace: () => <main className="chat-workspace"><textarea aria-label="Message" /></main>,
}));

import { WorkspacePanel } from "../../src/renderer/src/components/WorkspacePanel";
import { WorkspaceScene, type WorkspaceSceneProps, type WorkspaceToolScene } from "../../src/renderer/src/components/WorkspaceScene";
import { DEFAULT_APP_KEYBINDINGS } from "../../src/shared/keybindings";
import { installGlobalShortcuts } from "../../src/renderer/src/utils/globalShortcuts";
import { readSourceText } from "../helpers/source-text";
import { useWorkspaceLayout } from "../../src/renderer/src/hooks/useWorkspaceLayout";
import {
  closeOtherRightPanelSurfaces,
  closeRightPanelSurface,
  openRightPanelSurface,
  parseRightPanelState,
  restoreRightPanelSize,
  serializeRightPanelState,
  toggleRightPanelMaximized,
  type RightPanelState,
} from "../../src/renderer/src/utils/rightPanelSurfaces";

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} unobserve(): void {} });
});

const open: RightPanelState = { isOpen: true, surfaces: ["changes", "files"], activeSurfaceId: "changes" };

describe("maximized right panel state", () => {
  it("toggles, restores and keeps the flag while tabs open and close", () => {
    const maximized = toggleRightPanelMaximized(open);
    expect(maximized).toEqual({ ...open, maximized: true });
    expect(openRightPanelSurface(maximized, "plan").maximized).toBe(true);
    expect(closeRightPanelSurface(maximized, "changes").maximized).toBe(true);
    expect(closeOtherRightPanelSurfaces(maximized, "files").maximized).toBe(true);
    expect(toggleRightPanelMaximized(maximized)).toEqual(open);
    expect(restoreRightPanelSize(maximized)).toEqual(open);
    expect(restoreRightPanelSize(open)).toBe(open);
  });

  it("saves the flag with the panel layout and reads layouts saved without it", () => {
    expect(parseRightPanelState(serializeRightPanelState({ ...open, maximized: true }))).toEqual({ ...open, maximized: true });
    expect(serializeRightPanelState(open)).not.toContain("maximized");
    expect(parseRightPanelState(JSON.stringify({ ...open, maximized: "yes" }))).toEqual(open);
  });
});

function PanelHost({ initial = false, toggle = true }: { initial?: boolean; toggle?: boolean }): React.JSX.Element {
  const [maximized, setMaximized] = useState(initial);
  return (
    <WorkspacePanel
      surfaces={["changes"]}
      activeSurface="changes"
      maximized={maximized}
      {...(toggle ? { onToggleMaximize: () => setMaximized((current) => !current) } : {})}
      onActivateSurface={() => undefined}
      onOpenSurface={() => undefined}
      onCloseSurface={() => undefined}
    >
      <span>Changes content</span>
    </WorkspacePanel>
  );
}

describe("maximize control", () => {
  it("maximizes and restores the panel from its tab bar", () => {
    render(<PanelHost />);
    const panel = screen.getByRole("complementary", { name: "Workspace tools" });
    const maximize = screen.getByRole("button", { name: "Maximize panel" });
    expect(maximize).toHaveAttribute("aria-pressed", "false");
    expect(maximize).toHaveAttribute("aria-keyshortcuts", "Control+Alt+E");
    expect(panel).not.toHaveClass("is-maximized");
    fireEvent.click(maximize);
    const restore = screen.getByRole("button", { name: "Restore panel size" });
    expect(restore).toHaveAttribute("aria-pressed", "true");
    expect(panel).toHaveClass("is-maximized");
    fireEvent.click(restore);
    expect(panel).not.toHaveClass("is-maximized");
  });

  it("offers no control where the panel cannot maximize", () => {
    render(<PanelHost toggle={false} />);
    expect(screen.queryByRole("button", { name: "Maximize panel" })).toBeNull();
  });

  it("toggles with Ctrl+Alt+E, and not while a dialog is open", () => {
    render(<PanelHost />);
    const actions = { current: {
      keybindings: DEFAULT_APP_KEYBINDINGS, createConversation: vi.fn(), mobileNavigation: false, suspended: false,
      toggleTerminal: vi.fn(), openSurfaceChooser: vi.fn(), setPaletteOpen: vi.fn(), setSidebarCollapsed: vi.fn(),
      setSidebarOpen: vi.fn(), toggleSettings: vi.fn(), openTasks: vi.fn(),
    } };
    const dispose = installGlobalShortcuts(window, actions, "linux");
    try {
      const chord = new KeyboardEvent("keydown", { key: "e", code: "KeyE", ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
      act(() => { document.body.dispatchEvent(chord); });
      expect(chord.defaultPrevented).toBe(true);
      expect(screen.getByRole("button", { name: "Restore panel size" })).toBeInTheDocument();
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      document.body.append(dialog);
      const blocked = new KeyboardEvent("keydown", { key: "e", code: "KeyE", ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
      act(() => { document.body.dispatchEvent(blocked); });
      expect(screen.getByRole("button", { name: "Restore panel size" })).toBeInTheDocument();
      dialog.remove();
      expect(actions.current.toggleTerminal).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });
});

describe("maximized panel in the workspace", () => {
  it("keeps the flag per parent chat and restores it when a docked terminal opens", () => {
    const hook = renderHook(
      ({ workspaceId }: { workspaceId: string }) => useWorkspaceLayout("workspace", true, { startupReady: true, workspaceId }),
      { initialProps: { workspaceId: "project:parent-a" } },
    );
    act(() => hook.result.current.openSurface("changes"));
    act(() => hook.result.current.toggleMaximized());
    expect(hook.result.current.panel.maximized).toBe(true);
    hook.rerender({ workspaceId: "project:parent-b" });
    expect(hook.result.current.panel.maximized).toBeUndefined();
    hook.rerender({ workspaceId: "project:parent-a" });
    expect(hook.result.current.panel.maximized).toBe(true);
    act(() => hook.result.current.toggleTerminal());
    expect(hook.result.current.terminalOpen).toBe(true);
    expect(hook.result.current.panel.maximized).toBeUndefined();
  });

  it("stays maximized inline at widths that would otherwise show a sheet", () => {
    vi.stubGlobal("innerWidth", 700);
    const hook = renderHook(() => useWorkspaceLayout("workspace", true, { startupReady: true, workspaceId: "project:narrow" }));
    act(() => hook.result.current.openSurface("changes"));
    expect(hook.result.current.panelPresentation).toBe("sheet");
    act(() => hook.result.current.toggleMaximized());
    expect(hook.result.current.panelPresentation).toBe("inline");
    act(() => hook.result.current.toggleMaximized());
    expect(hook.result.current.panelPresentation).toBe("sheet");
  });

  it("leaves Ctrl+Alt+E to a focused terminal", () => {
    render(<PanelHost />);
    const actions = { current: {
      keybindings: DEFAULT_APP_KEYBINDINGS, createConversation: vi.fn(), mobileNavigation: false, suspended: false,
      toggleTerminal: vi.fn(), openSurfaceChooser: vi.fn(), setPaletteOpen: vi.fn(), setSidebarCollapsed: vi.fn(),
      setSidebarOpen: vi.fn(), toggleSettings: vi.fn(), openTasks: vi.fn(),
    } };
    const terminal = document.createElement("div");
    terminal.className = "xterm";
    terminal.innerHTML = '<textarea aria-label="Shell input"></textarea>';
    document.body.append(terminal);
    const dispose = installGlobalShortcuts(window, actions, "linux");
    try {
      const chord = new KeyboardEvent("keydown", { key: "e", code: "KeyE", ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
      act(() => { terminal.querySelector("textarea")!.dispatchEvent(chord); });
      expect(chord.defaultPrevented).toBe(false);
      expect(screen.getByRole("button", { name: "Maximize panel" })).toBeInTheDocument();
    } finally {
      dispose();
      terminal.remove();
    }
  });

  it("makes the parent transcript inert while the inline panel is maximized", () => {
    const noop = (): void => undefined;
    const scene = (maximized: boolean, presentation: "inline" | "sheet" = "inline"): React.JSX.Element => {
      const tools = {
        activeTool: "changes",
        panel: {
          surfaces: ["changes"], activeSurface: "changes", visible: true, presentation, maximized,
          onActivateSurface: noop, onOpenSurface: noop, onCloseSurface: noop, onToggleMaximize: noop,
        },
        terminal: { visible: false }, terminalKey: "key",
        changes: {}, historicalDiff: null,
      } as unknown as WorkspaceToolScene;
      return <WorkspaceScene view="workspace" settings={{} as WorkspaceSceneProps["settings"]}
        detailState={null} chat={{} as WorkspaceSceneProps["chat"]} resizeHandle={null} tools={tools} />;
    };
    const view = render(scene(false));
    const column = view.container.querySelector(".workspace-chat-column")!;
    expect(column).not.toHaveAttribute("inert");
    view.rerender(scene(true));
    expect(column).toHaveAttribute("inert");
    view.rerender(scene(true, "sheet"));
    expect(column).not.toHaveAttribute("inert");
  });
});

describe("maximized stacked panel in a split chat", () => {
  it("makes only the maximized split chat's transcript inert", async () => {
    const noop = (): void => undefined;
    const paneTools = (maximized: boolean) => ({
      activeTool: "changes",
      panel: {
        surfaces: ["changes"], activeSurface: "changes", visible: true, presentation: "stacked", maximized,
        onActivateSurface: noop, onOpenSurface: noop, onCloseSurface: noop, onToggleMaximize: noop,
      },
      terminal: { visible: false }, terminalKey: "key",
      changes: {}, historicalDiff: null,
    }) as unknown as WorkspaceToolScene;
    const pane = (owner: "primary" | "secondary", maximized: boolean) => ({
      owner, conversationId: owner, title: owner, projectName: "Project", project: null,
      toolsOpen: true, onToggleTools: noop, terminalOpen: false, onToggleTerminal: noop,
      scene: { detailState: null, chat: {} as WorkspaceSceneProps["chat"], resizeHandle: null, tools: paneTools(maximized) },
    });
    const scene = (maximized: boolean): React.JSX.Element => (
      <WorkspaceScene view="workspace" settings={{} as WorkspaceSceneProps["settings"]}
        detailState={null} chat={{} as WorkspaceSceneProps["chat"]} resizeHandle={null} tools={null}
        splitScene={{
          layout: { axis: "columns", ratio: 50, first: { owner: "primary" }, second: { owner: "secondary" } },
          panes: [pane("primary", false), pane("secondary", maximized)] as never,
          onLayoutChange: noop, onClosePane: noop,
        }} />
    );
    const view = render(scene(false));
    const chats = async () => {
      await screen.findAllByRole("main", { hidden: true });
      return {
        primary: view.container.querySelector('[data-pane-owner="primary"] > .conversation-pane-chat')!,
        secondary: view.container.querySelector('[data-pane-owner="secondary"] > .conversation-pane-chat')!,
      };
    };
    expect((await chats()).secondary).not.toHaveAttribute("inert");
    view.rerender(scene(true));
    const after = await chats();
    expect(after.secondary).toHaveAttribute("inert");
    expect(after.primary).not.toHaveAttribute("inert");
  });

  it("fills the pane with the panel and hides that pane's chat", async () => {
    const css = readSourceText("src/renderer/src/components/WorkspacePanelMaximize.css");
    expect(css).toMatch(/\.conversation-pane-workspace > \.workspace-panel\.is-maximized:not\(\[hidden\]\) \{\n  height: auto;\n  flex: 1 1 auto;\n(?:  \/\*[^*]*\*\/\n)?  grid-row: 1 \/ -1;\n  grid-column: 1 \/ -1;\n\}/u);
    // A docked watcher's frame and handle are the pane's own children, so they hide with the chat.
    expect(css).toContain(".conversation-pane-workspace:has(> .workspace-panel.is-maximized:not([hidden])) > :is(.conversation-pane-chat, .watcher-dock-frame, .watcher-dock-handle, .watcher-dock-scrim,");
    expect(css).toContain(".conversation-pane-workspace:has(> .workspace-panel.is-maximized:not([hidden])) > :is(.conversation-pane-chat,");
  });
});
