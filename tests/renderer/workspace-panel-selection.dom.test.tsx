import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/lazySurfaceLoaders", () => ({
  prefetchWorkspaceTool: () => undefined,
}));

import { WorkspacePanel } from "../../src/renderer/src/components/WorkspacePanel";
import { groupMoveOrder } from "../../src/renderer/src/hooks/usePanelTabSelection";
import {
  activateRightPanelSurface,
  CLOSE_ACTIVE_PANEL_SURFACE_EVENT,
  closeRightPanelSurface,
  moveRightPanelSurface,
  openRightPanelSurface,
  type RightPanelState,
} from "../../src/renderer/src/utils/rightPanelSurfaces";

const initial: RightPanelState = {
  isOpen: true,
  surfaces: ["changes", "files", "usage", "plan", "goal"],
  activeSurfaceId: "files",
};

function Host({ panelHost }: { panelHost?: string } = {}): React.JSX.Element {
  const [state, setState] = useState(initial);
  return (
    <>
    <button type="button" onClick={() => setState((current) => ({ ...current, isOpen: !current.isOpen }))}>Toggle tools</button>
    <WorkspacePanel
      surfaces={state.surfaces}
      activeSurface={state.activeSurfaceId}
      visible={state.isOpen}
      {...(panelHost === undefined ? {} : { panelHost })}
      onActivateSurface={(surface) => setState((current) => activateRightPanelSurface(current, surface))}
      onOpenSurface={(surface) => setState((current) => openRightPanelSurface(current, surface))}
      onCloseSurface={(surface) => setState((current) => closeRightPanelSurface(current, surface))}
      onMoveSurface={(surface, toIndex) => setState((current) => moveRightPanelSurface(current, surface, toIndex))}
    >
      <span data-testid="state">{state.surfaces.join(",")}|{state.activeSurfaceId}</span>
    </WorkspacePanel>
    </>
  );
}

const tab = (name: string): HTMLElement => screen.getByRole("tab", { name });
const rangeSelected = (): string[] => Array.from(document.querySelectorAll<HTMLElement>("[data-range-selected]"))
  .map((element) => element.dataset.tabKey ?? "");

describe("panel tab range selection", () => {
  it("orders a moved group as one block and keeps tabs the panel hides in place", () => {
    const all = ["a", "hidden", "b", "c", "d", "e"];
    const shown = ["a", "b", "c", "d", "e"];
    expect(groupMoveOrder(all, shown, "b", 4, ["b", "c"])).toEqual(["a", "hidden", "d", "e", "b", "c"]);
    expect(groupMoveOrder(all, shown, "d", 0, ["c", "d"])).toEqual(["c", "hidden", "d", "a", "b", "e"]);
    expect(groupMoveOrder(all, shown, "e", 1, ["b"])).toEqual(["a", "hidden", "e", "b", "c", "d"]);
  });

  it("selects a range from the active tab with Shift-click without activating it, and clears it on Escape or a plain click", () => {
    render(<Host />);
    fireEvent.click(tab("Plan"), { shiftKey: true });
    expect(rangeSelected()).toEqual(["files", "usage", "plan"]);
    expect(screen.getByTestId("state")).toHaveTextContent("|files");
    expect(tab("Usage")).toHaveAccessibleDescription("Selected");
    fireEvent.keyDown(tab("Files"), { key: "Escape" });
    expect(rangeSelected()).toEqual([]);
    fireEvent.click(tab("Changes"), { shiftKey: true });
    expect(rangeSelected()).toEqual(["changes", "files"]);
    fireEvent.click(tab("Goal"));
    expect(rangeSelected()).toEqual([]);
    expect(screen.getByTestId("state")).toHaveTextContent("|goal");
  });

  it("closes the selected tabs from the tab menu", () => {
    render(<Host />);
    fireEvent.click(tab("Plan"), { shiftKey: true });
    fireEvent.contextMenu(tab("Usage").closest(".panel-tab")!);
    const menu = screen.getByRole("menu", { name: "Usage tab" });
    expect(within(menu).queryByRole("menuitem", { name: "Close" })).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Close selected tabs" }));
    expect(screen.getByTestId("state")).toHaveTextContent(/^changes,goal\|/u);
    fireEvent.contextMenu(tab("Goal").closest(".panel-tab")!);
    expect(within(screen.getByRole("menu", { name: "Goal tab" })).getByRole("menuitem", { name: "Close" })).toBeInTheDocument();
  });

  it("closes the selected tabs with the close-tab chord", () => {
    render(<Host />);
    fireEvent.click(tab("Usage"), { shiftKey: true });
    const panel = screen.getByRole("complementary", { name: "Workspace tools" });
    let handled = false;
    act(() => { handled = !panel.dispatchEvent(new Event(CLOSE_ACTIVE_PANEL_SURFACE_EVENT, { cancelable: true })); });
    expect(handled).toBe(true);
    expect(screen.getByTestId("state")).toHaveTextContent(/^changes,plan,goal\|/u);
    expect(rangeSelected()).toEqual([]);
  });

  it("moves the selected tabs together", async () => {
    render(<Host />);
    fireEvent.click(tab("Usage"), { shiftKey: true });
    fireEvent.keyDown(tab("Usage"), { key: "ArrowRight", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent(/^changes,plan,files,usage,goal\|files$/u));
    expect(rangeSelected()).toEqual(["files", "usage"]);
  });

  it("forgets the selection when the panel is hidden and shown again, or starts showing another chat", () => {
    const view = render(<Host panelHost="primary:a" />);
    expect(screen.getByRole("complementary", { name: "Workspace tools", hidden: true })).toHaveAttribute("data-panel-host", "primary:a");
    fireEvent.click(tab("Plan"), { shiftKey: true });
    expect(rangeSelected()).toEqual(["files", "usage", "plan"]);
    fireEvent.click(screen.getByRole("button", { name: "Toggle tools" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle tools" }));
    expect(rangeSelected()).toEqual([]);
    const panel = screen.getByRole("complementary", { name: "Workspace tools" });
    let handled = false;
    act(() => { handled = !panel.dispatchEvent(new Event(CLOSE_ACTIVE_PANEL_SURFACE_EVENT, { cancelable: true })); });
    expect(handled).toBe(true);
    expect(screen.getByTestId("state")).toHaveTextContent(/^changes,usage,plan,goal\|/u);
    expect(screen.getByTestId("state")).toHaveTextContent(/\|usage$/u);
    fireEvent.click(tab("Plan"), { shiftKey: true });
    expect(rangeSelected()).toEqual(["usage", "plan"]);
    view.rerender(<Host panelHost="primary:b" />);
    expect(rangeSelected()).toEqual([]);
    view.rerender(<Host panelHost="primary:a" />);
    expect(rangeSelected()).toEqual([]);
  });
});
