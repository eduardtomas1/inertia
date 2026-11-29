import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/lazySurfaceLoaders", () => ({
  prefetchWorkspaceTool: () => undefined,
}));

import { WorkspacePanel } from "../../src/renderer/src/components/WorkspacePanel";
import type { ConversationShell } from "../../src/shared/contracts";
import {
  activateRightPanelSurface,
  closeRightPanelSurface,
  openRightPanelSurface,
  type RightPanelState,
} from "../../src/renderer/src/utils/rightPanelSurfaces";
import { delegatedAgentSurface, openDelegatedAgentPanelSurface } from "../../src/renderer/src/utils/delegatedAgentPanel";

const childA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const childB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const conversations = [
  { id: childA, title: "Fix Private Connect pairing", providerId: "codex", latestTurn: { status: "running" }, pendingApproval: false, pendingInput: false },
  { id: childB, title: "Review B", latestTurn: { status: "running" }, pendingApproval: true, pendingInput: false },
] as unknown as ConversationShell[];

const focusRequests: [string, boolean][] = [];
const mainViewRequests: string[] = [];

const handle: { openChild: ((childId: string) => void) | null } = { openChild: null };
const counts = { renders: 0, resolves: 0 };

function Host({ initial, agentsEnabled = true }: { initial: RightPanelState; agentsEnabled?: boolean }): React.JSX.Element {
  const [state, setState] = useState(initial);
  counts.renders += 1;
  useEffect(() => {
    handle.openChild = (childId) => setState((current) => openDelegatedAgentPanelSurface(current, childId));
  }, []);
  return (
    <WorkspacePanel
      surfaces={state.surfaces}
      activeSurface={state.activeSurfaceId}
      visible={state.isOpen}
      delegatedAgents={agentsEnabled ? {
        resolve: (childId) => {
          counts.resolves += 1;
          return conversations.find(({ id }) => id === childId) ?? null;
        },
        onActivate: (childId, focusComposer) => {
          focusRequests.push([childId, focusComposer]);
          setState((current) => activateRightPanelSurface(current, delegatedAgentSurface(childId)));
        },
        onOpenInMainView: (childId) => {
          mainViewRequests.push(childId);
          setState((current) => closeRightPanelSurface(current, delegatedAgentSurface(childId)));
        },
        canOpenInMainView: (childId) => childId !== childB,
      } : null}
      onActivateSurface={(surface) => setState((current) => activateRightPanelSurface(current, surface))}
      onOpenSurface={(surface) => setState((current) => openRightPanelSurface(current, surface))}
      onCloseSurface={(surface) => setState((current) => closeRightPanelSurface(current, surface))}
    >
      <span data-testid="content">{String(state.isOpen)}:{state.activeSurfaceId}</span>
    </WorkspacePanel>
  );
}

const panel = (active: RightPanelState["activeSurfaceId"], ...surfaces: RightPanelState["surfaces"]): RightPanelState => ({
  isOpen: true,
  surfaces,
  activeSurfaceId: active,
});

describe("delegated agent tabs", () => {
  it("shows the live child title, its state and a bot icon beside the tool tabs", () => {
    render(<Host initial={panel(delegatedAgentSurface(childA), "changes", delegatedAgentSurface(childA), delegatedAgentSurface(childB))} />);
    const running = screen.getByRole("tab", { name: "Fix Private Connect pairing, running" });
    expect(running).toHaveAttribute("aria-selected", "true");
    expect(running).toHaveAttribute("title", "Fix Private Connect pairing");
    expect(running.closest(".panel-tab")).toHaveClass("is-delegated-agent");
    expect(running.querySelector('.delegated-agent-tab-icon .provider-brand-icon[data-provider-id="codex"]')).not.toBeNull();
    expect(running.querySelector("svg.lucide-bot")).toBeNull();
    expect(running.querySelector(".delegated-agent-tab-dot")).toHaveAttribute("data-agent-status", "running");
    expect(screen.getByRole("tab", { name: "Review B, needs approval" }).querySelector(".delegated-agent-tab-dot"))
      .toHaveAttribute("data-agent-status", "waiting");
    expect(screen.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel", { name: "Fix Private Connect pairing, running" })).toBeVisible();
  });

  it("activates an already open child instead of adding a second tab", () => {
    render(<Host initial={panel("changes", "changes", delegatedAgentSurface(childA))} />);
    fireEvent.click(screen.getByRole("tab", { name: "Fix Private Connect pairing, running" }));
    expect(screen.getByTestId("content")).toHaveTextContent(`true:agent:${childA}`);
    fireEvent.click(screen.getByRole("tab", { name: "Changes" }));
    act(() => handle.openChild?.(childA));
    expect(screen.getAllByRole("tab", { name: /Fix Private Connect/ })).toHaveLength(1);
    expect(screen.getByTestId("content")).toHaveTextContent(`true:agent:${childA}`);
  });

  it("closes a child onto its neighbour and hides the panel after the last tab", () => {
    render(<Host initial={panel(delegatedAgentSurface(childA), delegatedAgentSurface(childA), delegatedAgentSurface(childB))} />);
    fireEvent.click(screen.getByRole("button", { name: "Close Fix Private Connect pairing" }));
    expect(screen.getByTestId("content")).toHaveTextContent(`true:agent:${childB}`);
    expect(screen.queryByRole("tab", { name: /Fix Private Connect/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close Review B" }));
    expect(screen.getByTestId("content")).toHaveTextContent("false:");
    expect(screen.getByRole("complementary", { hidden: true })).not.toBeVisible();
  });

  it("closes a child tab on middle click", () => {
    render(<Host initial={panel("changes", "changes", delegatedAgentSurface(childA))} />);
    const tab = screen.getByRole("tab", { name: "Fix Private Connect pairing, running" }).closest<HTMLElement>(".panel-tab")!;
    fireEvent(tab, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(screen.queryByRole("tab", { name: /Fix Private Connect/ })).toBeNull();
    expect(screen.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
  });

  it("closes the focused child tab from the keyboard", () => {
    render(<Host initial={panel(delegatedAgentSurface(childA), "changes", delegatedAgentSurface(childA))} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Fix Private Connect pairing, running" }), { key: "Delete" });
    expect(screen.getByTestId("content")).toHaveTextContent("true:changes");
  });

  it("marks a child waiting for input and names a child whose chat is not loaded yet", () => {
    const waiting = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const unknown = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    conversations.push({
      id: waiting, title: "Ask the user", latestTurn: { status: "running" }, pendingApproval: false, pendingInput: true, pendingUserInput: true,
    } as unknown as ConversationShell);
    render(<Host initial={panel(delegatedAgentSurface(waiting), delegatedAgentSurface(waiting), delegatedAgentSurface(unknown))} />);
    const dot = screen.getByRole("tab", { name: "Ask the user, needs input" }).querySelector(".delegated-agent-tab-dot");
    expect(dot).toHaveAttribute("data-agent-status", "waiting");
    expect(dot).toHaveAttribute("data-waiting-for", "input");
    const pending = screen.getByRole("tab", { name: "Agent" });
    expect(pending.querySelector(".delegated-agent-tab-dot")).toHaveAttribute("data-agent-status", "idle");
    expect(pending.querySelector(".delegated-agent-tab-icon [data-provider-icon-fallback]")).not.toBeNull();
    conversations.pop();
  });

  it("shows finished and failed children with the same status dots as the details card", () => {
    const done = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const failed = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    conversations.push(
      { id: done, title: "Done", latestTurn: { status: "completed" }, pendingApproval: false, pendingInput: false } as unknown as ConversationShell,
      { id: failed, title: "Broken", latestTurn: { status: "failed" }, pendingApproval: false, pendingInput: false } as unknown as ConversationShell,
    );
    render(<Host initial={panel(delegatedAgentSurface(done), delegatedAgentSurface(done), delegatedAgentSurface(failed))} />);
    expect(screen.getByRole("tab", { name: "Done" }).querySelector(".delegated-agent-tab-dot")).toHaveAttribute("data-agent-status", "completed");
    expect(screen.getByRole("tab", { name: "Broken" }).querySelector(".delegated-agent-tab-dot")).toHaveAttribute("data-agent-status", "failed");
    conversations.splice(-2);
  });

  it("asks for the child's composer when a tab is clicked, but not while arrowing through tabs", () => {
    focusRequests.length = 0;
    render(<Host initial={panel("changes", "changes", delegatedAgentSurface(childA), delegatedAgentSurface(childB))} />);
    fireEvent.click(screen.getByRole("tab", { name: "Fix Private Connect pairing, running" }));
    fireEvent.keyDown(screen.getByRole("tab", { name: "Fix Private Connect pairing, running" }), { key: "ArrowRight" });
    expect(focusRequests).toEqual([[childA, true], [childB, false]]);
  });

  it("offers T3's tab menu on right click and closes the tab before opening the child in the main view", () => {
    mainViewRequests.length = 0;
    render(<Host initial={panel(delegatedAgentSurface(childA), "changes", delegatedAgentSurface(childA), delegatedAgentSurface(childB))} />);
    const tab = screen.getByRole("tab", { name: "Fix Private Connect pairing, running" });
    fireEvent.contextMenu(tab.closest(".panel-tab")!, { clientX: 40, clientY: 30 });
    const menu = screen.getByRole("menu", { name: "Fix Private Connect pairing tab" });
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual([
      "Open in main view", "Close", "Close others", "Close to the right", "Close all",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in main view" }));
    expect(mainViewRequests).toEqual([childA]);
    expect(screen.queryByRole("tab", { name: /Fix Private Connect/ })).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes other tabs, tabs to the right, or every tab from the tab menu", () => {
    const view = render(<Host initial={panel("changes", "changes", delegatedAgentSurface(childA), delegatedAgentSurface(childB))} />);
    const openMenu = (name: string | RegExp) => {
      fireEvent.contextMenu(screen.getByRole("tab", { name }).closest(".panel-tab")!);
    };
    openMenu("Changes");
    expect(screen.queryByRole("menuitem", { name: "Open in main view" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Close to the right" }));
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Changes"]);
    view.unmount();
    render(<Host initial={panel("changes", "changes", delegatedAgentSurface(childA), delegatedAgentSurface(childB))} />);
    openMenu(/^Fix Private Connect/);
    fireEvent.click(screen.getByRole("menuitem", { name: "Close others" }));
    expect(screen.getAllByRole("tab").map((tab) => tab.getAttribute("data-workspace-tab"))).toEqual([delegatedAgentSurface(childA)]);
    openMenu(/^Fix Private Connect/);
    expect(screen.getByRole("menuitem", { name: "Close others" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Close all" }));
    expect(screen.getByTestId("content")).toHaveTextContent("false:");
  });

  it("moves keyboard focus into the tab menu and through it like a menu, returning to the tab on Escape", async () => {
    render(<Host initial={panel(delegatedAgentSurface(childA), delegatedAgentSurface(childA))} />);
    const tab = screen.getByRole("tab", { name: "Fix Private Connect pairing, running" });
    tab.focus();
    fireEvent.keyDown(tab, { key: "F10", shiftKey: true });
    const menu = screen.getByRole("menu", { name: "Fix Private Connect pairing tab" });
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Open in main view" })).toHaveFocus());
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Close" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "End" });
    expect(screen.getByRole("menuitem", { name: "Close all" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Home" });
    expect(screen.getByRole("menuitem", { name: "Open in main view" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(tab).toHaveFocus());
  });

  it("returns focus to the panel toggle after Close all from the keyboard", async () => {
    const toggle = document.createElement("div");
    toggle.dataset.panelLayoutControls = "";
    toggle.innerHTML = '<button type="button" data-right-panel-toggle="">Toggle panel</button>';
    document.body.append(toggle);
    try {
      render(<Host initial={panel(delegatedAgentSurface(childA), delegatedAgentSurface(childA), delegatedAgentSurface(childB))} />);
      const tab = screen.getByRole("tab", { name: "Fix Private Connect pairing, running" });
      tab.focus();
      fireEvent.keyDown(tab, { key: "F10", shiftKey: true });
      await waitFor(() => expect(screen.getByRole("menuitem", { name: "Open in main view" })).toHaveFocus());
      fireEvent.click(screen.getByRole("menuitem", { name: "Close all" }));
      expect(screen.getByTestId("content")).toHaveTextContent("false:");
      await waitFor(() => expect(toggle.querySelector("button")).toHaveFocus());
    } finally {
      toggle.remove();
    }
  });

  it("returns focus to its own split pane's tools toggle after Close all, not the main window's", async () => {
    const mainControls = document.createElement("div");
    mainControls.dataset.panelLayoutControls = "";
    mainControls.innerHTML = '<button type="button" data-right-panel-toggle="">Toggle panel</button>';
    const pane = document.createElement("section");
    pane.dataset.splitPaneOwner = "secondary";
    pane.innerHTML = '<header><button type="button" data-split-tools-toggle="">Close tools for Review</button></header>';
    document.body.append(mainControls, pane);
    try {
      render(<Host initial={panel(delegatedAgentSurface(childA), delegatedAgentSurface(childA))} />, { container: pane.appendChild(document.createElement("div")) });
      const tab = screen.getByRole("tab", { name: "Fix Private Connect pairing, running" });
      tab.focus();
      fireEvent.keyDown(tab, { key: "F10", shiftKey: true });
      await waitFor(() => expect(screen.getByRole("menuitem", { name: "Open in main view" })).toHaveFocus());
      fireEvent.click(screen.getByRole("menuitem", { name: "Close all" }));
      await waitFor(() => expect(pane.querySelector("[data-split-tools-toggle]")).toHaveFocus());
      expect(mainControls.querySelector("button")).not.toHaveFocus();
    } finally {
      mainControls.remove();
      pane.remove();
    }
  });

  it("resolves each agent tab once per render", () => {
    counts.renders = 0;
    counts.resolves = 0;
    render(<Host initial={panel(delegatedAgentSurface(childA), "changes", delegatedAgentSurface(childA), delegatedAgentSurface(childB))} />);
    expect(counts.renders).toBeGreaterThan(0);
    expect(counts.resolves).toBe(2 * counts.renders);
  });

  it("colours a tab waiting on the user's approval like the card row", () => {
    render(<Host initial={panel(delegatedAgentSurface(childB), delegatedAgentSurface(childB))} />);
    const dot = screen.getByRole("tab", { name: "Review B, needs approval" }).querySelector(".delegated-agent-tab-dot");
    expect(dot).toHaveAttribute("data-agent-status", "waiting");
    expect(dot).toHaveAttribute("data-waiting-for", "approval");
  });

  it("offers no main-view handoff for a child that cannot open there", () => {
    mainViewRequests.length = 0;
    render(<Host initial={panel(delegatedAgentSurface(childB), delegatedAgentSurface(childB))} />);
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Review B, needs approval" }).closest(".panel-tab")!);
    const item = screen.getByRole("menuitem", { name: "Open in main view" });
    expect(item).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(item);
    expect(mainViewRequests).toEqual([]);
    expect(screen.getByRole("tab", { name: "Review B, needs approval" })).toBeInTheDocument();
  });

  it("cancels the middle-click paste on Linux and keeps the click from reaching outer handlers", () => {
    const outer = vi.fn();
    render(<div onAuxClick={outer}><Host initial={panel("changes", "changes", delegatedAgentSurface(childA))} /></div>);
    const tab = screen.getByRole("tab", { name: "Fix Private Connect pairing, running" }).closest(".panel-tab")!;
    const mouseUp = new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 1 });
    tab.dispatchEvent(mouseUp);
    expect(mouseUp.defaultPrevented).toBe(true);
    fireEvent(tab, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(outer).not.toHaveBeenCalled();
    expect(screen.queryByRole("tab", { name: /Fix Private Connect/ })).toBeNull();
  });

  it("returns keyboard focus to the panel toggle after closing the last tab", async () => {
    const toggle = document.createElement("div");
    toggle.dataset.panelLayoutControls = "";
    toggle.innerHTML = '<button type="button" data-right-panel-toggle="">Toggle panel</button>';
    document.body.append(toggle);
    render(<Host initial={panel(delegatedAgentSurface(childA), delegatedAgentSurface(childA))} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Fix Private Connect pairing, running" }), { key: "Delete" });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(toggle.querySelector("button"));
    toggle.remove();
  });

  it("hides child tabs where the panel cannot host them", () => {
    render(<Host agentsEnabled={false} initial={panel("changes", "changes", delegatedAgentSurface(childA))} />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Changes"]);
  });
});
