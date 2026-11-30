import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/lazySurfaceLoaders", () => ({
  prefetchWorkspaceTool: () => undefined,
}));

import { WorkspacePanel } from "../../src/renderer/src/components/WorkspacePanel";
import type { NativeAgentRef } from "../../src/renderer/src/components/native-agents/native-agents-contract";
import { nativeAgentTabView } from "../../src/renderer/src/components/native-agents/nativeAgentsModel";
import { nativeAgentSurface } from "../../src/renderer/src/utils/nativeAgentPanel";
import { delegatedAgentSurface } from "../../src/renderer/src/utils/delegatedAgentPanel";
import {
  activateRightPanelSurface,
  closeRightPanelSurface,
  openRightPanelSurface,
  type RightPanelState,
} from "../../src/renderer/src/utils/rightPanelSurfaces";
import { taskTrace } from "./background-task-fixtures";

const OWNER = "10000000-0000-4000-8000-000000000000";
const LIVE: NativeAgentRef = { ownerConversationId: OWNER, traceId: "50000000-0000-4000-8000-000000000001" };
const DONE: NativeAgentRef = { ownerConversationId: OWNER, traceId: "50000000-0000-4000-8000-000000000002" };
const CHILD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const traces = new Map([
  [LIVE.traceId, taskTrace({ id: LIVE.traceId, conversationId: OWNER, providerId: "claude", description: "Say hi from Opus", status: "running", isLive: true })],
  [DONE.traceId, taskTrace({ id: DONE.traceId, conversationId: OWNER, providerId: "codex", description: "Survey the parsers", status: "failed", isLive: false })],
]);

function Host({ initial, native = true, onActivate = vi.fn() }: {
  initial: RightPanelState;
  native?: boolean;
  onActivate?: (ref: NativeAgentRef) => void;
}): React.JSX.Element {
  const [state, setState] = useState(initial);
  return (
    <WorkspacePanel
      surfaces={state.surfaces}
      activeSurface={state.activeSurfaceId}
      visible={state.isOpen}
      delegatedAgents={{ resolve: () => null, onActivate: vi.fn(), onOpenInMainView: vi.fn() }}
      nativeAgents={native ? {
        resolve: (ref) => nativeAgentTabView(traces.get(ref.traceId) ?? null),
        onActivate: (ref) => {
          onActivate(ref);
          setState((current) => activateRightPanelSurface(current, nativeAgentSurface(ref)));
        },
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

describe("provider-native agent tabs", () => {
  it("names the tab after the task with the provider icon and a status dot, next to tool and delegated tabs", () => {
    render(<Host initial={panel(nativeAgentSurface(LIVE), "changes", nativeAgentSurface(LIVE), nativeAgentSurface(DONE), delegatedAgentSurface(CHILD))} />);
    const live = screen.getByRole("tab", { name: "Say hi from Opus, running" });
    expect(live).toHaveAttribute("aria-selected", "true");
    expect(live).toHaveAttribute("title", "Say hi from Opus");
    expect(live.closest(".panel-tab")).toHaveClass("is-delegated-agent");
    expect(live.querySelector('.delegated-agent-tab-icon .provider-brand-icon[data-provider-id="claude"]')).not.toBeNull();
    expect(live.querySelector(".delegated-agent-tab-dot")).toHaveAttribute("data-agent-status", "running");
    expect(screen.getByRole("tab", { name: "Survey the parsers" }).querySelector(".delegated-agent-tab-dot"))
      .toHaveAttribute("data-agent-status", "failed");
    expect(screen.getByRole("tab", { name: "Agent" })).toBeInTheDocument();
    expect(screen.getByRole("tabpanel", { name: "Say hi from Opus, running" })).toBeVisible();
  });

  it("names an agent whose trace has not loaded yet a subagent", () => {
    const unknown = { ownerConversationId: OWNER, traceId: "50000000-0000-4000-8000-000000000009" };
    render(<Host initial={panel(nativeAgentSurface(unknown), nativeAgentSurface(unknown))} />);
    const tab = screen.getByRole("tab", { name: "Subagent" });
    expect(tab.querySelector(".delegated-agent-tab-dot")).toHaveAttribute("data-agent-status", "idle");
  });

  it("activates through the native handler and closes onto the neighbour, then hides the panel", () => {
    const onActivate = vi.fn();
    render(<Host initial={panel("changes", "changes", nativeAgentSurface(LIVE), nativeAgentSurface(DONE))} onActivate={onActivate} />);
    fireEvent.click(screen.getByRole("tab", { name: "Say hi from Opus, running" }));
    expect(onActivate).toHaveBeenCalledWith(LIVE);
    expect(screen.getByTestId("content")).toHaveTextContent(`true:${nativeAgentSurface(LIVE)}`);
    fireEvent.click(screen.getByRole("button", { name: "Close Say hi from Opus" }));
    expect(screen.getByTestId("content")).toHaveTextContent(`true:${nativeAgentSurface(DONE)}`);
    const done = screen.getByRole("tab", { name: "Survey the parsers" }).closest<HTMLElement>(".panel-tab")!;
    fireEvent(done, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(screen.getByTestId("content")).toHaveTextContent("true:changes");
    fireEvent.click(screen.getByRole("button", { name: "Close Changes" }));
    expect(screen.getByTestId("content")).toHaveTextContent("false:");
  });

  it("offers close actions but no main-view move in the tab menu", () => {
    render(<Host initial={panel(nativeAgentSurface(LIVE), "changes", nativeAgentSurface(LIVE))} />);
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Say hi from Opus, running" }).closest(".panel-tab")!, { clientX: 40, clientY: 10 });
    const menu = screen.getByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "Open in main view" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Close" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Close others" })).toBeInTheDocument();
  });

  it("hides native tabs from a panel that cannot show them", () => {
    render(<Host native={false} initial={panel("changes", "changes", nativeAgentSurface(LIVE))} />);
    expect(screen.queryByRole("tab", { name: /Say hi/u })).toBeNull();
    expect(screen.getByRole("tab", { name: "Changes" })).toBeInTheDocument();
  });
});
