import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DelegatedAgentsLineage } from "../../src/renderer/src/components/orchestration/DelegatedAgentsLineage";
import type { OpenDelegatedAgent } from "../../src/renderer/src/components/orchestration/delegated-agents-contract";
import type { DelegatedAgentShell } from "../../src/renderer/src/components/orchestration/delegated-agents-model";
import { NOW, OTHER_PARENT, PARENT, agentId, child, minutesAgo, parentShell, turn } from "./delegated-agents-fixtures";

function lineage(conversations: readonly DelegatedAgentShell[], conversationId = PARENT) {
  const openAgent = vi.fn<OpenDelegatedAgent>();
  const view = render(<DelegatedAgentsLineage conversationId={conversationId} conversations={conversations} openAgent={openAgent} />);
  return { openAgent, view };
}

function previous(count: number): DelegatedAgentShell[] {
  return Array.from({ length: count }, (_, index) => child(index + 1));
}

function rowTitles(list: HTMLElement): string[] {
  return within(list).getAllByRole("button").map((button) => button.querySelector(".delegated-agent-title")!.textContent!);
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Previous agents", () => {
  it("starts collapsed with the full count, then shows six newest rows and the next page", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    lineage([parentShell, ...previous(13)]);
    const section = screen.getByRole("region", { name: "Lineage" });
    expect(within(section).queryByRole("heading")).toBeNull();
    const toggle = within(section).getByRole("button", { name: /Previous agents/u });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle.querySelector(".delegated-agents-group-count")).toHaveTextContent("13");
    expect(toggle.closest("[data-expanded]")).toHaveAttribute("data-expanded", "false");
    expect(within(section).queryByRole("list")).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle.querySelector(".delegated-agents-group-count")).toBeNull();
    const list = within(section).getByRole("list", { name: "Previous agents" });
    expect(rowTitles(list)).toEqual(["Agent 13", "Agent 12", "Agent 11", "Agent 10", "Agent 9", "Agent 8"]);
    const more = within(section).getByRole("button", { name: "Show 7 more" });
    await user.click(more);
    expect(rowTitles(list)).toHaveLength(13);
    expect(within(section).queryByRole("button", { name: /Show \d+ more/u })).toBeNull();
    expect(list).toHaveFocus();
  });

  it("pages twelve rows per click and only moves focus once the last rows are revealed", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    lineage([parentShell, ...previous(20)]);
    await user.click(screen.getByRole("button", { name: /Previous agents/u }));
    const more = screen.getByRole("button", { name: "Show 12 more" });
    await user.click(more);
    const list = screen.getByRole("list", { name: "Previous agents" });
    expect(rowTitles(list)).toHaveLength(18);
    expect(list).not.toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(rowTitles(list)).toHaveLength(20);
    expect(list).toHaveFocus();
  });

  it("collapses again when remounted and reports failed agents beside the count", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const conversations = [parentShell, ...previous(3), child(4, { latestTurn: turn("failed", minutesAgo(9), minutesAgo(8)) })];
    const { view } = lineage(conversations);
    const toggle = screen.getByRole("button", { name: /Previous agents/u });
    expect(toggle).toHaveTextContent("1 failed");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    view.unmount();
    lineage(conversations);
    expect(screen.getByRole("button", { name: /Previous agents/u })).toHaveAttribute("aria-expanded", "false");
  });

  it("renders nothing when the chat has no delegated agents or parent", () => {
    const { view } = lineage([parentShell, child(1, {}, agentId(99))]);
    expect(view.container).toBeEmptyDOMElement();
  });
});

describe("delegated agent rows", () => {
  it("shows status dots, compact elapsed times and labels instead of times", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    lineage([
      parentShell,
      child(1, { latestTurn: turn("completed", minutesAgo(30), minutesAgo(17)) }),
      child(2, { latestTurn: turn("completed", minutesAgo(120), minutesAgo(30)) }),
      child(3, { latestTurn: turn("failed", minutesAgo(9), minutesAgo(8)) }),
      child(4, { latestTurn: turn("cancelled", minutesAgo(9), minutesAgo(8)) }),
      child(5, { latestTurn: null }),
      child(6, { latestTurn: turn("completed", null, minutesAgo(8)) }),
    ]);
    await user.click(screen.getByRole("button", { name: /Previous agents/u }));
    const row = (title: string) => screen.getByText(title).closest("button")!;
    expect(row("Agent 1")).toHaveAttribute("data-agent-status", "completed");
    expect(row("Agent 1").querySelector(".delegated-agent-trailing")).toHaveTextContent("13m");
    expect(row("Agent 1").querySelector(".delegated-agent-dot")).toHaveAttribute("aria-hidden", "true");
    expect(row("Agent 1")).toHaveAccessibleName("Agent 1 Done 13m");
    expect(row("Agent 2").querySelector(".delegated-agent-trailing")).toHaveTextContent("1.5h");
    expect(row("Agent 3")).toHaveAttribute("data-agent-status", "failed");
    expect(row("Agent 3").querySelector(".delegated-agent-trailing")).toHaveTextContent("Failed");
    expect(row("Agent 3").querySelector(".delegated-agent-trailing")).toHaveClass("is-failed");
    expect(row("Agent 4")).toHaveAttribute("data-agent-status", "stopped");
    expect(row("Agent 4").querySelector(".delegated-agent-trailing")).toHaveTextContent("1m");
    expect(row("Agent 5")).toHaveAttribute("data-agent-status", "idle");
    expect(row("Agent 5").querySelector(".delegated-agent-trailing")).toHaveTextContent("Idle");
    expect(row("Agent 6").querySelector(".delegated-agent-trailing")).toHaveTextContent("Done");
    expect(row("Agent 1").querySelector(".provider-brand-icon")).toHaveAttribute("data-provider-id", "codex");
  });

  it("keeps finished rows frozen while active rows tick, and moves a re-run child between the groups", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const conversations = [parentShell, child(1), child(2, { latestTurn: turn("running", minutesAgo(13)) })];
    const { view, openAgent } = lineage(conversations);
    await user.click(screen.getByRole("button", { name: /Previous agents/u }));
    const finished = () => screen.getByText("Agent 1").closest("button")!.querySelector(".delegated-agent-trailing")!;
    const running = () => screen.getByText("Agent 2").closest("button")!.querySelector(".delegated-agent-trailing")!;
    expect(finished()).toHaveTextContent("13m");
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(finished()).toHaveTextContent("13m");
    expect(running()).toHaveTextContent("15m");
    view.rerender(<DelegatedAgentsLineage conversationId={PARENT} openAgent={openAgent} conversations={[
      parentShell, child(1, { latestTurn: turn("running", minutesAgo(1)) }), child(2, { latestTurn: turn("completed", minutesAgo(15), minutesAgo(1)) }),
    ]} />);
    expect(within(screen.getByRole("list", { name: "Active agents" })).getByText("Agent 1")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Previous agents" })).getByText("Agent 2")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(running()).toHaveTextContent("14m");
    expect(finished()).toHaveTextContent("4m");
  });

  it("names each row once with its status", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    lineage([parentShell, child(1), child(3, { latestTurn: turn("failed", minutesAgo(9), minutesAgo(8)) }), child(5, { latestTurn: null }),
      child(6, { latestTurn: turn("completed", null, minutesAgo(8)) })]);
    await user.click(screen.getByRole("button", { name: /Previous agents/u }));
    const row = (title: string) => screen.getByText(title).closest("button")!;
    expect(row("Agent 1")).toHaveAccessibleName("Agent 1 Done 13m");
    expect(row("Agent 3")).toHaveAccessibleName("Agent 3 Failed");
    expect(row("Agent 5")).toHaveAccessibleName("Agent 5 Idle");
    expect(row("Agent 6")).toHaveAccessibleName("Agent 6 Done");
  });

  it("resets the collapse and paging state when the chat changes", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const { view, openAgent } = lineage([parentShell, ...previous(13), ...Array.from({ length: 13 }, (_, index) => child(index + 20, {}, OTHER_PARENT))]);
    await user.click(screen.getByRole("button", { name: /Previous agents/u }));
    await user.click(screen.getByRole("button", { name: "Show 7 more" }));
    view.rerender(<DelegatedAgentsLineage conversationId={OTHER_PARENT} openAgent={openAgent}
      conversations={[parentShell, ...previous(13), ...Array.from({ length: 13 }, (_, index) => child(index + 20, {}, OTHER_PARENT))]} />);
    const toggle = screen.getByRole("button", { name: /Previous agents/u });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(screen.getByRole("button", { name: "Show 7 more" })).toBeInTheDocument();
  });

  it("keeps waiting agents listed under a plain Lineage heading when none is running", () => {
    lineage([
      parentShell,
      child(3, { latestTurn: turn("running", minutesAgo(1)), pendingInput: true }),
    ]);
    const section = screen.getByRole("region", { name: "Lineage" });
    expect(rowTitles(within(section).getByRole("list", { name: "Active agents" }))).toEqual(["Agent 3"]);
  });

  it("puts running and waiting agents in an expanded group, counts only the running ones in the heading and ticks them", () => {
    lineage([
      parentShell,
      child(1),
      child(2, { latestTurn: turn("running", minutesAgo(13)) }),
      child(3, { latestTurn: turn("running", minutesAgo(1)), pendingInput: true }),
      child(4, { latestTurn: turn("running", minutesAgo(1)), pendingApproval: true }),
    ]);
    const section = screen.getByRole("region", { name: "Lineage · 1 running" });
    const active = within(section).getByRole("list", { name: "Active agents" });
    expect(rowTitles(active)).toEqual(["Agent 4", "Agent 3", "Agent 2"]);
    const approval = within(active).getByText("Agent 4").closest("button")!;
    const running = within(active).getByText("Agent 2").closest("button")!;
    const waiting = within(active).getByText("Agent 3").closest("button")!;
    expect(waiting).toHaveAttribute("data-agent-status", "waiting");
    expect(running.querySelector(".delegated-agent-trailing")).toHaveTextContent("13m");
    expect(within(section).getByRole("button", { name: /Previous agents/u })).toHaveTextContent("1");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(running.querySelector(".delegated-agent-trailing")).toHaveTextContent("14m");
    expect(waiting.querySelector(".delegated-agent-trailing")).toHaveTextContent("2m");
    expect(approval.querySelector(".delegated-agent-trailing")).toHaveTextContent(/^Approval$/u);
  });

  it("opens with the primary intent and the alternate intent on Mod-click, Mod-Enter and middle click", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const { openAgent } = lineage([parentShell, child(1, { latestTurn: turn("running", minutesAgo(2)) })]);
    const row = screen.getByText("Agent 1").closest("button")!;
    await user.click(row);
    expect(openAgent).toHaveBeenLastCalledWith(agentId(1), "panel");
    await user.keyboard("{Control>}");
    await user.click(row);
    await user.keyboard("{/Control}");
    expect(openAgent).toHaveBeenLastCalledWith(agentId(1), "main");
    fireEvent.mouseDown(row, { button: 1 });
    fireEvent(row, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(openAgent).toHaveBeenLastCalledWith(agentId(1), "main");
    row.focus();
    await user.keyboard("{Enter}");
    expect(openAgent).toHaveBeenLastCalledWith(agentId(1), "panel");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(openAgent).toHaveBeenLastCalledWith(agentId(1), "main");
    expect(openAgent).toHaveBeenCalledTimes(5);
  });

  it("uses Command instead of Control as the modifier on macOS", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const { openAgent } = lineage([parentShell, child(1, { latestTurn: turn("running", minutesAgo(2)) })]);
    const row = screen.getByText("Agent 1").closest("button")!;
    await user.keyboard("{Control>}");
    await user.click(row);
    await user.keyboard("{/Control}");
    expect(openAgent).toHaveBeenLastCalledWith(agentId(1), "panel");
    await user.keyboard("{Meta>}");
    await user.click(row);
    await user.keyboard("{/Meta}");
    expect(openAgent).toHaveBeenLastCalledWith(agentId(1), "main");
  });

  it("shows the delegating parent first when a delegated child is viewed and opens it in the main view", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const { openAgent } = lineage([parentShell, child(1), child(2, {}, agentId(1))], agentId(1));
    const section = screen.getByRole("region", { name: "Lineage" });
    const related = within(section).getByRole("list", { name: "Related chats" });
    await user.click(within(related).getByRole("button", { name: "Delegated by Release review" }));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(PARENT, "main");
    expect(within(section).getByRole("button", { name: /Previous agents/u })).toHaveTextContent("1");
  });
});
