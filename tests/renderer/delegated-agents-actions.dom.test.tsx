import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DelegatedAgentsLineage, type DelegatedAgentsLineageProps } from "../../src/renderer/src/components/orchestration/DelegatedAgentsLineage";
import {
  DELEGATED_AGENT_OPEN_TARGET_KEY,
  resolveDelegatedAgentOpenTarget,
  setDelegatedAgentOpenTarget,
} from "../../src/renderer/src/components/orchestration/delegated-agent-open-target";
import type { OpenDelegatedAgent } from "../../src/renderer/src/components/orchestration/delegated-agents-contract";
import type { DelegationCommandRunner } from "../../src/renderer/src/components/orchestration/delegation-model";
import { RuntimeCommandError } from "../../src/renderer/src/utils/connectionMessages";
import { NOW, PARENT, child, minutesAgo, parentShell, turn } from "./delegated-agents-fixtures";
import { childId, finished, parentDelegation, resultEvent, summary, taskId } from "./delegation-fixtures";

const REASON = "Open this chat in the main window to open its agents in the side panel.";

function render_(overrides: Partial<DelegatedAgentsLineageProps> = {}) {
  const openAgent = vi.fn<OpenDelegatedAgent>();
  const run = vi.fn<DelegationCommandRunner>(async (_key, command) => resultEvent({ kind: command.type.startsWith("delegation.") ? command.type : "agent.stop" }));
  const props: DelegatedAgentsLineageProps = {
    conversationId: PARENT,
    conversations: [parentShell, child(1, { latestTurn: turn("running", minutesAgo(4)) }), child(2)],
    openAgent,
    run,
    ...overrides,
  };
  const view = render(<><button type="button">Outside</button><DelegatedAgentsLineage {...props} /></>);
  return { openAgent, run, view, props };
}

function agentRow(title: string): HTMLButtonElement {
  return screen.getByText(title, { selector: ".delegated-agent-title" }).closest("button")!;
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
});

function fakeHoverTimers(): void {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const user = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });

describe("open target", () => {
  it("resolves primary and alternate against the Open agents in preference", () => {
    expect(resolveDelegatedAgentOpenTarget("primary", "panel")).toBe("panel");
    expect(resolveDelegatedAgentOpenTarget("alternate", "panel")).toBe("main");
    expect(resolveDelegatedAgentOpenTarget("primary", "main")).toBe("main");
    expect(resolveDelegatedAgentOpenTarget("alternate", "main")).toBe("panel");
    expect(resolveDelegatedAgentOpenTarget("panel", "main")).toBe("panel");
    expect(resolveDelegatedAgentOpenTarget("main", "panel")).toBe("main");
  });

  it("swaps click and Mod-click when agents open in the main view", async () => {
    const { openAgent } = render_();
    act(() => setDelegatedAgentOpenTarget("main"));
    expect(window.localStorage.getItem(DELEGATED_AGENT_OPEN_TARGET_KEY)).toBe("main");
    await user().click(agentRow("Agent 1"));
    expect(openAgent).toHaveBeenLastCalledWith(child(1).id, "main");
    fireEvent.click(agentRow("Agent 1"), { ctrlKey: true });
    expect(openAgent).toHaveBeenLastCalledWith(child(1).id, "panel");
    act(() => setDelegatedAgentOpenTarget("panel"));
    expect(window.localStorage.getItem(DELEGATED_AGENT_OPEN_TARGET_KEY)).toBeNull();
  });

  it("disables side-panel opening with the given reason and keeps the main view", async () => {
    const { openAgent } = render_({ panelUnavailableReason: REASON });
    const row = agentRow("Agent 1");
    expect(row).toHaveAttribute("aria-disabled", "true");
    expect(row).toHaveAccessibleDescription(REASON);
    await user().click(row);
    expect(openAgent).not.toHaveBeenCalled();
    fireEvent.click(row, { ctrlKey: true });
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(child(1).id, "main");
    fireEvent.contextMenu(row, { clientX: 40, clientY: 50 });
    const menu = screen.getByRole("menu", { name: "Actions for Agent 1" });
    const panel = within(menu).getByRole("menuitem", { name: /Open in side panel/u });
    expect(panel).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(panel);
    expect(openAgent).toHaveBeenCalledOnce();
    act(() => setDelegatedAgentOpenTarget("main"));
    expect(agentRow("Agent 1")).not.toHaveAttribute("aria-disabled");
  });
});

describe("hover card", () => {
  it("opens after 200 ms with the full title, provider, model and live status, and hands off to the next row at once", () => {
    fakeHoverTimers();
    render_();
    fireEvent.click(screen.getByRole("button", { name: /Previous agents/u }));
    fireEvent.pointerEnter(agentRow("Agent 1"));
    act(() => { vi.advanceTimersByTime(199); });
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    const card = screen.getByRole("tooltip");
    expect(card).toHaveTextContent("Agent 1");
    expect(card).toHaveTextContent("Codex · gpt-test");
    expect(card).toHaveTextContent("running");
    expect(card.querySelector(".delegated-agent-hover-elapsed")).toHaveTextContent("4m 00s");
    expect(agentRow("Agent 1")).toHaveAttribute("aria-describedby", card.id);
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(card.querySelector(".delegated-agent-hover-elapsed")).toHaveTextContent("4m 05s");
    fireEvent.pointerLeave(agentRow("Agent 1"));
    fireEvent.pointerEnter(agentRow("Agent 2"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Agent 2");
    expect(screen.getByRole("tooltip")).toHaveTextContent("completed");
    expect(screen.getByRole("tooltip").querySelector(".delegated-agent-hover-elapsed")).toHaveTextContent("13m 00s");
    fireEvent.pointerLeave(agentRow("Agent 2"));
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("names a pending request and the disabled side panel", () => {
    fakeHoverTimers();
    render_({ panelUnavailableReason: REASON, delegation: parentDelegation([summary(1, { childConversationId: child(1).id,
      needsAction: { kind: "approval", turnId: "60606060-6060-4060-8060-606060606060" } })]) });
    fireEvent.pointerEnter(agentRow("Agent 1"));
    act(() => { vi.advanceTimersByTime(200); });
    const card = screen.getByRole("tooltip");
    expect(card).toHaveTextContent("Needs your approval");
    expect(card).toHaveTextContent(REASON);
  });
});

describe("row context menu", () => {
  it("opens both places from the pointer or Shift+F10 and returns focus on Escape", async () => {
    const { openAgent } = render_();
    fireEvent.contextMenu(agentRow("Agent 1"), { clientX: 40, clientY: 50 });
    const menu = screen.getByRole("menu", { name: "Actions for Agent 1" });
    expect(within(menu).getAllByRole("menuitem")[0]).toHaveFocus();
    await user().click(within(menu).getByRole("menuitem", { name: /Open in side panel/u }));
    expect(openAgent).toHaveBeenLastCalledWith(child(1).id, "panel");
    expect(screen.queryByRole("menu")).toBeNull();
    agentRow("Agent 1").focus();
    fireEvent.keyDown(agentRow("Agent 1"), { key: "F10", shiftKey: true });
    const keyboardMenu = screen.getByRole("menu", { name: "Actions for Agent 1" });
    fireEvent.keyDown(keyboardMenu, { key: "ArrowDown" });
    expect(within(keyboardMenu).getByRole("menuitem", { name: /Open in main view/u })).toHaveFocus();
    fireEvent.keyDown(keyboardMenu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(agentRow("Agent 1")).toHaveFocus();
    fireEvent.contextMenu(agentRow("Agent 1"));
    await user().click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Open in main view/u }));
    expect(openAgent).toHaveBeenLastCalledWith(child(1).id, "main");
    fireEvent.contextMenu(agentRow("Agent 1"));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("offers task controls for the child's task and sends each command", async () => {
    const running = summary(1, { childConversationId: child(1).id, needsAction: { kind: "question", turnId: "60606060-6060-4060-8060-606060606060" } });
    const ready = finished(2, { childConversationId: child(2).id, completionWake: "settled_only", wakeArmed: false });
    const { run, openAgent } = render_({ delegation: parentDelegation([running, ready]) });
    const menuFor = (title: string) => {
      fireEvent.contextMenu(agentRow(title));
      return screen.getByRole("menu", { name: `Actions for ${title}` });
    };
    let menu = menuFor("Agent 1");
    expect(within(menu).queryByRole("menuitem", { name: /Dismiss result/u })).toBeNull();
    await user().click(within(menu).getByRole("menuitem", { name: /Answer the question/u }));
    expect(openAgent).toHaveBeenLastCalledWith(child(1).id, "panel");
    menu = menuFor("Agent 1");
    const wake = within(menu).getByRole("menuitemcheckbox", { name: /Continue this chat when it finishes/u });
    expect(wake).toHaveAttribute("aria-checked", "true");
    await user().click(within(menu).getByRole("menuitem", { name: /Cancel task/u }));
    expect(screen.getByRole("menu")).toHaveTextContent("The child chat's active turn stops.");
    await user().click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Keep running" }));
    expect(run).not.toHaveBeenCalled();
    menu = menuFor("Agent 1");
    await user().click(within(menu).getByRole("menuitem", { name: /Cancel task/u }));
    await user().click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /^Cancel task$/u }));
    expect(run).toHaveBeenLastCalledWith(`delegation.task.cancel:${taskId(1)}`,
      { type: "delegation.task.cancel", payload: { taskId: taskId(1) } }, { reportError: false });
    menu = menuFor("Agent 1");
    await user().click(within(menu).getByRole("menuitemcheckbox", { name: /Continue this chat/u }));
    expect(run).toHaveBeenLastCalledWith(`delegation.wake.set:${taskId(1)}`,
      { type: "delegation.wake.set", payload: { taskId: taskId(1), armed: false } }, { reportError: false });

    await user().click(screen.getByRole("button", { name: /Previous agents/u }));
    menu = menuFor("Agent 2");
    expect(within(menu).queryByRole("menuitem", { name: /Stop agent/u })).toBeNull();
    expect(within(menu).getByRole("menuitemcheckbox", { name: /Continue this chat/u })).toHaveAttribute("aria-checked", "false");
    await user().click(within(menu).getByRole("menuitem", { name: /Dismiss result/u }));
    expect(run).toHaveBeenLastCalledWith(`delegation.delivery.dismiss:${taskId(2)}`,
      { type: "delegation.delivery.dismiss", payload: { parentConversationId: PARENT, taskIds: [taskId(2)] } }, { reportError: false });
    menu = menuFor("Agent 2");
    await user().click(within(menu).getByRole("menuitem", { name: /Continue with results/u }));
    expect(run).toHaveBeenLastCalledWith(`delegation.delivery.send:${PARENT}`,
      { type: "delegation.delivery.send", payload: { parentConversationId: PARENT } }, { reportError: false });
  });

  it("hides commands without a runner", () => {
    render_({ run: undefined, delegation: parentDelegation([summary(1, { childConversationId: child(1).id })]) });
    fireEvent.contextMenu(agentRow("Agent 1"));
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Open in side panel", "Open in main view"]);
    expect(screen.queryByRole("button", { name: /^Stop /u })).toBeNull();
  });
});

describe("stop", () => {
  it("stops a running child with its current turn and reports a refusal", async () => {
    const { run } = render_();
    const stop = screen.getByRole("button", { name: "Stop Agent 1" });
    expect(stop.closest("li")).toHaveAttribute("data-stoppable", "true");
    await user().click(stop);
    expect(run).toHaveBeenCalledExactlyOnceWith(`agent.stop:${child(1).id}`,
      { type: "agent.stop", payload: { conversationId: child(1).id, expectedTurnId: turn("running", minutesAgo(4)).id } }, { reportError: false });
    run.mockRejectedValueOnce(new RuntimeCommandError("This agent already finished.", "rejected"));
    fireEvent.contextMenu(agentRow("Agent 1"));
    await user().click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Stop agent/u }));
    expect(screen.getByRole("alert")).toHaveTextContent("This agent already finished.");
    await user().click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await user().click(screen.getByRole("button", { name: /Previous agents/u }));
    expect(screen.queryByRole("button", { name: "Stop Agent 2" })).toBeNull();
  });
});

describe("Delegated tasks entry", () => {
  it("summarises the tasks, expands to manage them and opens a task's chat through the resolved target", async () => {
    const { run, openAgent } = render_({ delegation: parentDelegation([summary(1, { childConversationId: child(1).id }), finished(2, { childConversationId: childId(9) })]) });
    const entry = screen.getByRole("button", { name: /Delegated tasks/u });
    expect(entry.querySelector(".delegated-agents-group-count")).toHaveTextContent("1 ready");
    expect(entry).toHaveAccessibleDescription("1 working · 1 ready");
    expect(entry).toHaveAttribute("aria-expanded", "false");
    await user().click(entry);
    const manager = await screen.findByRole("region", { name: "Delegated tasks" });
    await user().click(within(manager).getByRole("button", { name: "Continue with results" }));
    expect(run).toHaveBeenLastCalledWith(`delegation.delivery.send:${PARENT}`,
      { type: "delegation.delivery.send", payload: { parentConversationId: PARENT } }, { reportError: false });
    await user().click(within(manager).getByRole("button", { name: "Open chat for Task 2" }));
    expect(openAgent).toHaveBeenLastCalledWith(childId(9), "panel");
    expect(within(manager).getByRole("button", { name: /Cancel task: Task 1/u })).toBeInTheDocument();
  });

  it("opens task chats in the main view when the side panel is unavailable, and shows the lineage for tasks alone", async () => {
    const { openAgent } = render_({ conversations: [parentShell], panelUnavailableReason: REASON, delegation: parentDelegation([finished(2)]) });
    const section = screen.getByRole("region", { name: "Lineage" });
    await user().click(within(section).getByRole("button", { name: /Delegated tasks/u }));
    await user().click(await screen.findByRole("button", { name: "Open chat for Task 2" }));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(childId(2), "main");
  });
});

describe("allowed delegation commands", () => {
  const DETACHED = ["delegation.task.read", "delegation.task.cancel", "delegation.delivery.send", "delegation.delivery.dismiss", "delegation.wake.set"] as const;
  const delegation = () => parentDelegation([
    summary(1, { childConversationId: child(1).id, needsAction: { kind: "approval", turnId: "60606060-6060-4060-8060-606060606060" } }),
    finished(2, { childConversationId: child(2).id }),
  ]);
  const menuItems = (title: string): string[] => {
    fireEvent.contextMenu(agentRow(title));
    const items = [...screen.getByRole("menu").querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')].map((item) => item.textContent ?? "");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    return items;
  };
  const managerControls = async (): Promise<string[]> => {
    await user().click(screen.getByRole("button", { name: /Delegated tasks/u }));
    const manager = await screen.findByRole("region", { name: "Delegated tasks" });
    return [
      ...within(manager).queryAllByRole("button").map((button) => button.textContent ?? ""),
      ...within(manager).queryAllByRole("checkbox").map(() => "wake"),
    ];
  };

  it("offers every control when the list is omitted", async () => {
    render_({ delegation: delegation() });
    expect(screen.getByRole("button", { name: "Stop Agent 1" })).toBeInTheDocument();
    expect(menuItems("Agent 1")).toEqual(["Open in side panel", "Open in main view", "Review the approval", "Stop agent", "Cancel task…",
      "Continue this chat when it finishes"]);
    const controls = await managerControls();
    expect(controls).toEqual(expect.arrayContaining(["Continue with results", "Cancel task", "Full result", "Dismiss result", "wake"]));
  });

  it("hides the child commands a detached window cannot send and keeps the parent task commands", async () => {
    render_({ delegation: delegation(), allowedCommands: DETACHED });
    expect(screen.queryByRole("button", { name: "Stop Agent 1" })).toBeNull();
    expect(menuItems("Agent 1")).toEqual(["Open in side panel", "Open in main view", "Cancel task…", "Continue this chat when it finishes"]);
    await user().click(screen.getByRole("button", { name: /Previous agents/u }));
    expect(menuItems("Agent 2")).toEqual(["Open in side panel", "Open in main view", "Continue with results", "Dismiss result",
      "Continue this chat when it finishes"]);
    const controls = await managerControls();
    expect(controls).toEqual(expect.arrayContaining(["Continue with results", "Cancel task", "Full result", "Dismiss result", "wake"]));
  });

  it("keeps only Full result when only task reads are allowed", async () => {
    const { run } = render_({ delegation: delegation(), allowedCommands: ["delegation.task.read"] });
    expect(screen.queryByRole("button", { name: "Stop Agent 1" })).toBeNull();
    expect(menuItems("Agent 1")).toEqual(["Open in side panel", "Open in main view"]);
    const controls = await managerControls();
    expect(controls).toContain("Full result");
    expect(controls).not.toEqual(expect.arrayContaining(["Continue with results"]));
    for (const hidden of ["Cancel task", "Dismiss result", "wake", "Continue with results"]) expect(controls).not.toContain(hidden);
    expect(run).not.toHaveBeenCalled();
  });
});
