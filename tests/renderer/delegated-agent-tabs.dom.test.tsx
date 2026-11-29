import { act, fireEvent, render, screen } from "@testing-library/react";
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
  { id: childA, title: "Fix Private Connect pairing", status: "running", pendingApproval: false, pendingInput: false },
  { id: childB, title: "Review B", status: "needs-input", pendingApproval: true, pendingInput: false },
] as ConversationShell[];

const handle: { openChild: ((childId: string) => void) | null } = { openChild: null };

function Host({ initial, agentsEnabled = true }: { initial: RightPanelState; agentsEnabled?: boolean }): React.JSX.Element {
  const [state, setState] = useState(initial);
  useEffect(() => {
    handle.openChild = (childId) => setState((current) => openDelegatedAgentPanelSurface(current, childId));
  }, []);
  return (
    <WorkspacePanel
      surfaces={state.surfaces}
      activeSurface={state.activeSurfaceId}
      visible={state.isOpen}
      delegatedAgents={agentsEnabled ? {
        conversations,
        onActivate: (childId) => setState((current) => activateRightPanelSurface(current, delegatedAgentSurface(childId))),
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
    expect(running.querySelector("svg.lucide-bot")).not.toBeNull();
    expect(running.querySelector(".delegated-agent-tab-dot.is-running")).not.toBeNull();
    expect(screen.getByRole("tab", { name: "Review B, needs approval" }).querySelector(".delegated-agent-tab-dot.is-approval")).not.toBeNull();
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
    conversations.push({ id: waiting, title: "Ask the user", status: "needs-input", pendingApproval: false, pendingInput: true } as ConversationShell);
    render(<Host initial={panel(delegatedAgentSurface(waiting), delegatedAgentSurface(waiting), delegatedAgentSurface(unknown))} />);
    expect(screen.getByRole("tab", { name: "Ask the user, needs input" }).querySelector(".delegated-agent-tab-dot.is-input")).not.toBeNull();
    const pending = screen.getByRole("tab", { name: "Agent" });
    expect(pending.querySelector(".delegated-agent-tab-dot")).toBeNull();
    conversations.pop();
  });

  it("hides child tabs where the panel cannot host them", () => {
    render(<Host agentsEnabled={false} initial={panel("changes", "changes", delegatedAgentSurface(childA))} />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Changes"]);
  });
});
