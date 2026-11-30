import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ArchivedDelegatedChild } from "../../src/shared/contracts";
import { DelegatedLineageSlot } from "../../src/renderer/src/components/delegated-agents/DelegatedLineageSlot";
import { DelegatedAgentsLineage } from "../../src/renderer/src/components/orchestration/DelegatedAgentsLineage";
import { setDelegatedAgentOpenTarget } from "../../src/renderer/src/components/orchestration/delegated-agent-open-target";
import type { OpenDelegatedAgent } from "../../src/renderer/src/components/orchestration/delegated-agents-contract";
import { NOW, PARENT, agentId, child, minutesAgo, parentShell, turn } from "./delegated-agents-fixtures";
import { parentDelegation, summary } from "./delegation-fixtures";

const REASON = "Open this chat in the main window to open its agents in the side panel.";

function archivedChild(index: number, overrides: Partial<ArchivedDelegatedChild> = {}): ArchivedDelegatedChild {
  return {
    id: agentId(index),
    projectId: "project",
    title: `Archived ${index}`,
    providerId: "claude",
    modelLabel: "opus",
    createdAt: minutesAgo(60 - index),
    archivedAt: minutesAgo(1),
    delegatedFrom: { parentConversationId: PARENT },
    latestTurn: { status: "completed", startedAt: minutesAgo(40), completedAt: minutesAgo(30) },
    ...overrides,
  };
}

function row(title: string): HTMLButtonElement {
  return screen.getByText(title, { selector: ".delegated-agent-title" }).closest("button")!;
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  setDelegatedAgentOpenTarget("panel");
  vi.useRealTimers();
});

describe("archived delegated children in a pane's lineage", () => {
  it("shows an archived child under Previous agents, opens it in the side panel and offers no main view", async () => {
    setDelegatedAgentOpenTarget("main");
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const openAgent = vi.fn<OpenDelegatedAgent>();
    render(<DelegatedAgentsLineage conversationId={PARENT} conversations={[parentShell]} archivedChildren={[archivedChild(7)]} openAgent={openAgent} />);
    await user.click(screen.getByRole("button", { name: /Previous agents/u }));
    const archived = row("Archived 7");
    await user.click(archived);
    expect(openAgent).toHaveBeenLastCalledWith(agentId(7), "panel");
    fireEvent.contextMenu(archived);
    const menu = screen.getByRole("menu", { name: "Actions for Archived 7" });
    const main = within(menu).getByRole("menuitem", { name: /Open in main view/u });
    expect(main).toHaveAttribute("aria-disabled", "true");
    expect(main).toHaveAccessibleDescription("Archived chats open read-only in the side panel.");
    fireEvent.click(main);
    expect(openAgent).toHaveBeenCalledTimes(1);
  });

  it("blocks an archived row where the side panel is unavailable while live rows still open in the main window", async () => {
    setDelegatedAgentOpenTarget("main");
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const openAgent = vi.fn<OpenDelegatedAgent>();
    render(
      <DelegatedAgentsLineage
        conversationId={PARENT}
        conversations={[parentShell, child(1)]}
        archivedChildren={[archivedChild(7)]}
        openAgent={openAgent}
        panelUnavailableReason={REASON}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Previous agents/u }));
    expect(row("Archived 7")).toHaveAttribute("aria-disabled", "true");
    expect(row("Agent 1")).not.toHaveAttribute("aria-disabled");
    fireEvent.click(row("Archived 7"));
    expect(openAgent).not.toHaveBeenCalled();
    await user.click(row("Agent 1"));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(agentId(1), "main");
  });

});

describe("inline lineage for panes without the details card", () => {
  it("shows a pane's agents and its Delegated tasks entry, without repeating the delegating parent", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const openAgent = vi.fn<OpenDelegatedAgent>();
    const host = agentId(1);
    const grandchild = child(2, { latestTurn: turn("running", minutesAgo(2)) }, host);
    render(
      <DelegatedLineageSlot
        conversationId={host}
        source={{
          conversations: [parentShell, child(1), grandchild],
          openAgent,
          delegation: parentDelegation([summary(1, { childConversationId: grandchild.id })]),
          archivedChildren: [archivedChild(3, { delegatedFrom: { parentConversationId: host } })],
        }}
      />,
    );
    const section = await screen.findByRole("region", { name: "Lineage · 1 running" });
    expect(section.closest("[data-delegated-lineage]")).toHaveAttribute("data-delegated-lineage", host);
    expect(within(section).queryByRole("list", { name: "Related chats" })).toBeNull();
    expect(within(section).getByRole("button", { name: /Delegated tasks/u })).toBeInTheDocument();
    await user.click(row("Agent 2"));
    expect(openAgent).toHaveBeenLastCalledWith(grandchild.id, "panel");
    await user.click(within(section).getByRole("button", { name: /Previous agents/u }));
    expect(row("Archived 3")).toBeInTheDocument();
  });

  it("renders nothing for a chat with no children, no tasks and only a delegating parent", () => {
    const { container } = render(
      <DelegatedLineageSlot conversationId={agentId(1)} source={{ conversations: [parentShell, child(1)], openAgent: vi.fn() }} />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(render(<DelegatedLineageSlot conversationId={PARENT} source={null} />).container).toBeEmptyDOMElement();
  });
});
