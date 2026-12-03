import { readFileSync } from "node:fs";
import { join } from "node:path";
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
import { childId, finished, parentDelegation, summary, taskId } from "./delegation-fixtures";
import { serverReply } from "./delegation-responses";
import { placeDelegatedAgentHoverCard } from "../../src/renderer/src/components/orchestration/DelegatedAgentHoverCard";
import { DelegatedCompletionCard, clearDelegatedCompletionCardState } from "../../src/renderer/src/components/orchestration/delegated-completion-card";
import { DelegatedAgentOpenerProvider } from "../../src/renderer/src/components/orchestration/delegated-agent-opener";
import { DelegationSurfaceProvider } from "../../src/renderer/src/components/orchestration/delegation-surface";
import type { ChatMessage } from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

const REASON = "Open this chat in the main window to open its agents in the side panel.";

function render_(overrides: Partial<DelegatedAgentsLineageProps> = {}) {
  const openAgent = vi.fn<OpenDelegatedAgent>();
  const run = vi.fn<DelegationCommandRunner>(async (_key, command) => serverReply(command));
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
    expect(card.querySelector(".delegated-agent-hover-meta")).toHaveTextContent(/^gpt-test$/u);
    const status = card.querySelector(".delegated-agent-hover-status")!;
    expect(status).toHaveTextContent(/^Running$/u);
    expect(status).toHaveAttribute("data-agent-status", "running");
    expect(card.querySelector(".delegated-agent-hover-elapsed")).toHaveTextContent("4m 00s");
    expect(agentRow("Agent 1")).toHaveAttribute("aria-describedby", card.id);
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(card.querySelector(".delegated-agent-hover-elapsed")).toHaveTextContent("4m 05s");
    fireEvent.pointerLeave(agentRow("Agent 1"));
    fireEvent.pointerEnter(agentRow("Agent 2"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Agent 2");
    expect(screen.getByRole("tooltip").querySelector(".delegated-agent-hover-status")).toHaveTextContent(/^Completed$/u);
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
    await vi.waitFor(() => expect(stop).not.toHaveAttribute("aria-busy"));
    expect(screen.queryByRole("alert")).toBeNull();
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
    expect(entry.querySelector(".delegated-agents-group-count")).toHaveTextContent("1 to send");
    expect(entry).toHaveAccessibleDescription("1 task working · 1 result ready to send");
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
    expect(screen.getByRole("button", { name: "Stop Agent 1" })).toBeInTheDocument();
    expect(menuItems("Agent 1")).toEqual(["Open in side panel", "Open in main view", "Stop agent", "Cancel task…", "Continue this chat when it finishes"]);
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

describe("command responses", () => {
  it("accepts each command's real server reply and refuses a mismatched one", async () => {
    const ready = finished(2, { childConversationId: child(2).id });
    const { run } = render_({ delegation: parentDelegation([summary(1, { childConversationId: child(1).id }), ready]) });
    const pick = async (title: string, item: RegExp) => {
      fireEvent.contextMenu(agentRow(title));
      await user().click(within(screen.getByRole("menu")).getByRole(item.source.startsWith("Continue this") ? "menuitemcheckbox" : "menuitem", { name: item }));
      await vi.waitFor(() => expect(run.mock.results.at(-1)?.type).toBe("return"));
      await act(async () => { await run.mock.results.at(-1)?.value; });
    };
    await pick("Agent 1", /Stop agent/u);
    await pick("Agent 1", /Continue this chat/u);
    fireEvent.contextMenu(agentRow("Agent 1"));
    await user().click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Cancel task/u }));
    await user().click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /^Cancel task$/u }));
    await act(async () => { await run.mock.results.at(-1)?.value; });
    await user().click(screen.getByRole("button", { name: /Previous agents/u }));
    await pick("Agent 2", /Dismiss result/u);
    await pick("Agent 2", /Continue with results/u);
    expect(run.mock.calls.map(([, command]) => command.type)).toEqual([
      "delegation.task.cancel", "delegation.wake.set", "delegation.task.cancel", "delegation.delivery.dismiss", "delegation.delivery.send",
    ]);
    expect(screen.queryByRole("alert")).toBeNull();

    run.mockImplementationOnce(async () => ({ type: "request.ok", requestId: "request" }));
    await pick("Agent 2", /Dismiss result/u);
    expect(await screen.findByRole("alert")).toHaveTextContent("The result could not be dismissed.");
    await user().click(screen.getByRole("button", { name: "Dismiss" }));
    run.mockImplementationOnce(async (_key, command) => serverReply({ ...command, type: "delegation.task.read", payload: { taskId: taskId(1) } }));
    await pick("Agent 1", /Stop agent/u);
    expect(await screen.findByRole("alert")).toHaveTextContent("The agent could not be stopped.");
  });
});

describe("milestone 2 review and parity fixes", () => {
  it("shows T3's hover content: branch or folder, and the result preview for finished agents", () => {
    fakeHoverTimers();
    const longResult = `Fixed the pairing flow.\n\n${"All tests pass. ".repeat(30)}`;
    render_({
      conversations: [parentShell,
        child(1, { latestTurn: turn("running", minutesAgo(4)), branch: "feat/pairing" }),
        child(2, { worktreePath: "/home/me/.inertia/worktrees/fix-pairing" }),
        child(3, { providerId: "custom-acp" as never, latestTurn: turn("completed", minutesAgo(9), minutesAgo(8), "custom-acp") })],
      delegation: parentDelegation([finished(2, { childConversationId: child(2).id, resultPreview: longResult })]),
    });
    fireEvent.click(screen.getByRole("button", { name: /Previous agents/u }));
    fireEvent.pointerEnter(agentRow("Agent 1"));
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Branchfeat/pairing");
    expect(screen.getByRole("tooltip").querySelector(".lucide-terminal")).toBeNull();
    fireEvent.pointerLeave(agentRow("Agent 1"));
    fireEvent.pointerEnter(agentRow("Agent 2"));
    const card = screen.getByRole("tooltip");
    expect(card).toHaveTextContent("Folderfix-pairing");
    const preview = card.querySelector(".lucide-terminal")!.nextElementSibling!.textContent!;
    expect(preview.startsWith("Fixed the pairing flow. All tests pass.")).toBe(true);
    expect(preview).toHaveLength(280);
    expect(preview.endsWith("…")).toBe(true);
    expect(agentRow("Agent 3").querySelector('[data-provider-icon-fallback="agent"]')).not.toBeNull();
    expect(agentRow("Agent 1").querySelector(".provider-brand-icon")).not.toBeNull();
  });

  it("keeps the hover card inside a narrow viewport", () => {
    expect(placeDelegatedAgentHoverCard({ rowTop: 100, rowHeight: 32, surfaceLeft: 600, width: 300, height: 80, viewportWidth: 900, viewportHeight: 700 }))
      .toEqual({ top: 76, left: 292 });
    expect(placeDelegatedAgentHoverCard({ rowTop: 100, rowHeight: 32, surfaceLeft: 200, width: 300, height: 80, viewportWidth: 500, viewportHeight: 700 }))
      .toEqual({ top: 76, left: 8 });
    expect(placeDelegatedAgentHoverCard({ rowTop: 680, rowHeight: 32, surfaceLeft: 600, width: 300, height: 80, viewportWidth: 900, viewportHeight: 700 }))
      .toEqual({ top: 612, left: 292 });
  });

  it("clears a hover card whose row unmounts, so the next hover waits again", () => {
    fakeHoverTimers();
    render_();
    fireEvent.click(screen.getByRole("button", { name: /Previous agents/u }));
    fireEvent.pointerEnter(agentRow("Agent 2"));
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Agent 2");
    fireEvent.click(screen.getByRole("button", { name: /Previous agents/u }));
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerEnter(agentRow("Agent 1"));
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Agent 1");
  });

  it("dismisses only the hover card on Escape and opens it after keyboard focus", () => {
    fakeHoverTimers();
    const outer = vi.fn();
    render(<div onKeyDown={outer}><DelegatedAgentsLineage conversationId={PARENT} openAgent={vi.fn()}
      conversations={[parentShell, child(1, { latestTurn: turn("running", minutesAgo(4)) })]} /></div>);
    const row = agentRow("Agent 1");
    vi.spyOn(row, "matches").mockImplementation((selector: string) => selector === ":focus-visible");
    act(() => { row.focus(); });
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.keyDown(row, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(row, { key: "Escape" });
    expect(outer).toHaveBeenCalledOnce();
    fireEvent.keyDown(row, { key: "ContextMenu" });
    expect(screen.getByRole("menu", { name: "Actions for Agent 1" })).toBeInTheDocument();
    expect(row).toHaveAttribute("aria-haspopup", "menu");
  });

  it("never drops an open when the side panel is unavailable", async () => {
    const { openAgent } = render_({ panelUnavailableReason: REASON, delegation: parentDelegation([summary(1, {
      childConversationId: child(1).id, needsAction: { kind: "question", turnId: "60606060-6060-4060-8060-606060606060" } })]) });
    fireEvent.contextMenu(agentRow("Agent 1"));
    await user().click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Answer the question/u }));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(child(1).id, "main");
  });

  it("omits the trailing separator for a delivered agent and offers resending a dismissed result", async () => {
    render_({ delegation: parentDelegation([
      finished(1, { childConversationId: child(1).id, delivery: { state: "delivered", generation: 1 } }),
      finished(2, { childConversationId: child(2).id, delivery: { state: "disposed", generation: 1 } }),
    ]), conversations: [parentShell, child(1), child(2)] });
    await user().click(screen.getByRole("button", { name: /Previous agents/u }));
    fireEvent.contextMenu(agentRow("Agent 1"));
    expect(screen.getByRole("menu").lastElementChild).toHaveAttribute("role", "menuitem");
    expect(screen.getByRole("menu").querySelector('[role="separator"]')).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.contextMenu(agentRow("Agent 2"));
    expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Continue with results/u })).toBeInTheDocument();
  });

  it("keeps the Previous agents page when the group collapses and reopens", async () => {
    render_({ conversations: [parentShell, ...Array.from({ length: 13 }, (_, index) => child(index + 1))] });
    await user().click(screen.getByRole("button", { name: /Previous agents/u }));
    await user().click(screen.getByRole("button", { name: "Show 7 more" }));
    await user().click(screen.getByRole("button", { name: /Previous agents/u }));
    await user().click(screen.getByRole("button", { name: /Previous agents/u }));
    expect(within(screen.getByRole("list", { name: "Previous agents" })).getAllByRole("button")).toHaveLength(13);
  });

  it("shows a spinner while a stop is pending and reveals Stop on touch pointers", async () => {
    let resolve: (value: ReturnType<typeof serverReply>) => void = () => undefined;
    const { run } = render_();
    run.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const stop = screen.getByRole("button", { name: "Stop Agent 1" });
    await user().click(stop);
    expect(stop).toHaveAttribute("data-stopping", "true");
    expect(stop.querySelector(".loading-mark")).not.toBeNull();
    await act(async () => { resolve({ type: "request.ok", requestId: "request" }); });
    expect(stop.querySelector(".loading-mark")).toBeNull();
    const css = readFileSync(join(process.cwd(), "src/renderer/src/components/orchestration/delegated-agents.css"), "utf8");
    expect(css).toMatch(/@media \(hover: none\), \(pointer: coarse\) \{\s*\.delegated-agent-item > \.delegated-agent-stop \{\s*opacity: 1;/u);
    expect(css).toMatch(/\.delegated-agent-stop \{[^}]*right: 4px;[^}]*width: 24px;\s*height: 24px;/u);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.delegated-agent-row:hover:not\(\[aria-disabled="true"\]\),[^{]*\{\s*background: var\(--fill-strong\);/u);
  });

  it("opens a completion card's agent in the other place on Mod-click and middle click", () => {
    clearDelegatedCompletionCardState();
    const openAgent = vi.fn();
    const message = { id: "50505050-5050-4050-8050-505050505050", conversationId: PARENT, role: "user", content: `Delegated task "Task 1" finished`,
      createdAt: "2026-10-31T10:10:00.000Z", delegatedCompletion: { parentConversationId: PARENT, taskIds: [taskId(1)], generation: 1 } } as ChatMessage;
    render(<DelegationSurfaceProvider conversationId={PARENT} delegation={parentDelegation([finished(1)])} conversations={undefined} run={undefined} openConversation={undefined}>
      <DelegatedAgentOpenerProvider value={openAgent}><DelegatedCompletionCard message={message} /></DelegatedAgentOpenerProvider>
    </DelegationSurfaceProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Show results/u }));
    const link = screen.getByRole("button", { name: "Open agent for Task 1" });
    fireEvent.click(link, { ctrlKey: true });
    expect(openAgent).toHaveBeenLastCalledWith(childId(1), "main");
    fireEvent(link, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(openAgent).toHaveBeenLastCalledWith(childId(1), "main");
    fireEvent.click(link);
    expect(openAgent).toHaveBeenLastCalledWith(childId(1), "panel");
  });
});

describe("re-check fixes for the lineage", () => {
  it("does not let a pending hover outlive its row", () => {
    fakeHoverTimers();
    render_();
    fireEvent.click(screen.getByRole("button", { name: /Previous agents/u }));
    fireEvent.pointerEnter(agentRow("Agent 2"));
    act(() => { vi.advanceTimersByTime(100); });
    fireEvent.click(screen.getByRole("button", { name: /Previous agents/u }));
    act(() => { vi.advanceTimersByTime(100); });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerEnter(agentRow("Agent 1"));
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Agent 1");
  });

  it("reports a refused task Open in the task manager", async () => {
    const openAgent = vi.fn<OpenDelegatedAgent>(() => false as never);
    render_({ openAgent, delegation: parentDelegation([finished(2, { childConversationId: childId(9) })]) });
    await user().click(screen.getByRole("button", { name: /Delegated tasks/u }));
    await user().click(await screen.findByRole("button", { name: "Open chat for Task 2" }));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(childId(9), "panel");
    expect(screen.getByRole("alert")).toHaveTextContent("That chat is not available. It may be archived or deleted.");
  });

  it("shows the model alias, reasoning effort, fast mode and the task's progress like T3", () => {
    fakeHoverTimers();
    const fastTurn = { ...turn("running", minutesAgo(4)), reasoningEffort: "high",
      modelSelection: { ...providerNativeModelSelection({ providerId: "codex" }), modelId: "gpt-5.5", alias: "GPT-5.5", providerOptions: { fastMode: "fast" } } };
    render_({
      conversations: [parentShell, child(1, { latestTurn: fastTurn })],
      delegation: parentDelegation([summary(1, { childConversationId: child(1).id, workState: "waiting_for_children" })]),
    });
    fireEvent.pointerEnter(agentRow("Agent 1"));
    act(() => { vi.advanceTimersByTime(200); });
    const card = screen.getByRole("tooltip");
    expect(card.querySelector(".delegated-agent-hover-meta")).toHaveTextContent(/^GPT-5\.5 · high · Fast$/u);
    expect(card).toHaveTextContent("Waiting for its own agents");
  });
});

describe("CI screenshot fixes", () => {
  it("marks agents waiting on the user with the sidebar's approval and input cues", () => {
    fakeHoverTimers();
    render_({ conversations: [parentShell,
      child(1, { latestTurn: turn("running", minutesAgo(4)), pendingApproval: true }),
      child(2, { latestTurn: turn("running", minutesAgo(3)), pendingInput: true, pendingUserInput: true }),
      child(3, { latestTurn: turn("running", minutesAgo(2)), pendingInput: true }),
      child(4, { latestTurn: turn("waiting-for-approval", minutesAgo(1)) }),
    ] });
    const approval = agentRow("Agent 1");
    expect(approval).toHaveAttribute("data-waiting-for", "approval");
    expect(approval.querySelector(".delegated-agent-trailing")).toHaveTextContent(/^Approval$/u);
    expect(approval.querySelector(".delegated-agent-trailing .lucide-shield-alert")).not.toBeNull();
    expect(approval).toHaveAccessibleName("Agent 1 Approval");
    const input = agentRow("Agent 2");
    expect(input).toHaveAttribute("data-waiting-for", "input");
    expect(input.querySelector(".delegated-agent-trailing")).toHaveTextContent(/^Input$/u);
    expect(input.querySelector(".lucide-message-circle-question")).not.toBeNull();
    const agentAnswerable = agentRow("Agent 3");
    expect(agentAnswerable).not.toHaveAttribute("data-waiting-for");
    expect(agentAnswerable.querySelector(".delegated-agent-trailing")).toHaveTextContent("2m");
    expect(agentRow("Agent 4")).toHaveAttribute("data-waiting-for", "approval");
    fireEvent.pointerEnter(approval);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole("tooltip").querySelector(".delegated-agent-hover-status")).toHaveTextContent("Waiting for your approval");
    const css = readFileSync(join(process.cwd(), "src/renderer/src/components/orchestration/delegated-agents.css"), "utf8");
    expect(css).toMatch(/\[data-waiting-for="approval"\] \.delegated-agent-dot \{\s*background: var\(--status-approval\);/u);
    expect(css).toMatch(/\[data-waiting-for="input"\] \.delegated-agent-dot \{\s*background: var\(--status-input\);/u);
  });

  it("shows the result preview as plain text without markdown", () => {
    fakeHoverTimers();
    render_({
      conversations: [parentShell, child(2)],
      delegation: parentDelegation([finished(2, { childConversationId: child(2).id,
        resultPreview: "**Keep mine** and _Use server_ ship.\n\n- See `docs/sync.md` and [the spec](https://example.com/spec)." })]),
    });
    fireEvent.click(screen.getByRole("button", { name: /Previous agents/u }));
    fireEvent.pointerEnter(agentRow("Agent 2"));
    act(() => { vi.advanceTimersByTime(200); });
    const preview = screen.getByRole("tooltip").querySelector(".lucide-terminal")!.nextElementSibling!;
    expect(preview).toHaveTextContent(/^Keep mine and Use server ship\. See docs\/sync\.md and the spec\.$/u);
  });

  it("offers delivery actions only for a settled agent with a deliverable result", async () => {
    render_({
      conversations: [parentShell,
        child(1, { latestTurn: turn("running", minutesAgo(1)) }),
        child(2),
        child(3)],
      delegation: parentDelegation([
        finished(1, { childConversationId: child(1).id }),
        finished(2, { childConversationId: child(2).id }),
        finished(3, { childConversationId: child(3).id, resultTurnId: null }),
      ]),
    });
    const items = (title: string): string[] => {
      fireEvent.contextMenu(agentRow(title));
      const names = [...screen.getByRole("menu").querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')].map((item) => item.textContent ?? "");
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      return names;
    };
    expect(items("Agent 1")).not.toEqual(expect.arrayContaining(["Continue with results"]));
    expect(items("Agent 1")).not.toContain("Dismiss result");
    await user().click(screen.getByRole("button", { name: /Previous agents/u }));
    expect(items("Agent 2")).toEqual(expect.arrayContaining(["Continue with results", "Dismiss result"]));
    expect(items("Agent 3")).not.toContain("Dismiss result");
    expect(items("Agent 3")).not.toContain("Continue with results");
    const entry = screen.getByRole("button", { name: /Delegated tasks/u });
    expect(entry.querySelector(".delegated-agents-group-count")).toHaveTextContent("2 to send");
    expect(entry).toHaveAccessibleDescription("2 results ready to send");
  });
});
