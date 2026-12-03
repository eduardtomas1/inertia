import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerEvent } from "../../src/shared/contracts";

import { DelegatedAgentsLineage, NATIVE_AGENT_MAIN_VIEW_REASON, NATIVE_AGENT_PANEL_UNAVAILABLE_REASON } from "../../src/renderer/src/components/orchestration/DelegatedAgentsLineage";
import type { OpenDelegatedAgent } from "../../src/renderer/src/components/orchestration/delegated-agents-contract";
import type { OpenNativeAgent } from "../../src/renderer/src/components/native-agents/native-agents-contract";
import type { DelegationCommandRunner } from "../../src/renderer/src/components/orchestration/delegation-model";
import { mergeNativeAgentTraces, type NativeAgentSource } from "../../src/renderer/src/components/native-agents/nativeAgentsModel";
import { taskTrace, taskTurn } from "./background-task-fixtures";
import { NOW, PARENT, child, minutesAgo, parentShell } from "./delegated-agents-fixtures";

const TRACE_LIVE = "50000000-0000-4000-8000-000000000001";
const TRACE_DONE = "50000000-0000-4000-8000-000000000002";

function nativeSource(stoppable = true): NativeAgentSource {
  return {
    ownerConversationId: PARENT,
    ...mergeNativeAgentTraces(PARENT, [], [
      taskTrace({ id: TRACE_LIVE, conversationId: PARENT, providerId: "claude", description: "Say hi from Opus", status: "running",
        isLive: true, model: "claude-opus-5-5", effort: "low", activity: "Writing the greeting", createdAt: minutesAgo(2), updatedAt: minutesAgo(1) }),
      taskTrace({ id: TRACE_DONE, conversationId: PARENT, providerId: "codex", description: "Survey the parsers", status: "completed",
        isLive: false, result: "Found three parsers.", durationMs: 95_000, createdAt: minutesAgo(30), updatedAt: minutesAgo(28) }),
    ]),
    turns: stoppable ? [taskTurn({ status: "running", startedAt: minutesAgo(3) })] : [],
  };
}

function lineage({ openNativeAgent = vi.fn<OpenNativeAgent>(() => true), noPanel = false, run, stoppable = true }: {
  openNativeAgent?: OpenNativeAgent;
  noPanel?: boolean;
  run?: DelegationCommandRunner;
  stoppable?: boolean;
} = {}) {
  const openAgent = vi.fn<OpenDelegatedAgent>();
  render(
    <DelegatedAgentsLineage
      conversationId={PARENT}
      conversations={[parentShell, child(1)]}
      openAgent={openAgent}
      nativeAgents={nativeSource(stoppable)}
      openNativeAgent={noPanel ? undefined : openNativeAgent}
      run={run}
    />,
  );
  return { openAgent, openNativeAgent };
}

function agentRow(title: string): HTMLButtonElement {
  return screen.getByText(title, { selector: ".delegated-agent-title" }).closest("button")!;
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

describe("provider-native agents in the lineage", () => {
  it("counts a working native agent as running and lists a finished one under Previous agents beside delegated agents", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    lineage();
    const section = screen.getByRole("region", { name: "Lineage · 1 running" });
    const active = within(section).getByRole("list", { name: "Active agents" });
    const live = agentRow("Say hi from Opus");
    expect(active).toContainElement(live);
    expect(live).toHaveAttribute("data-agent-status", "running");
    expect(live).toHaveAttribute("data-native-agent-id", TRACE_LIVE);
    expect(live).not.toHaveAttribute("data-child-conversation-id");
    expect(live.querySelector(".delegated-agent-trailing")).toHaveTextContent("2m");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(live.querySelector(".delegated-agent-trailing")).toHaveTextContent("3m");

    await user.click(within(section).getByRole("button", { name: /Previous agents/u }));
    const previous = within(section).getByRole("list", { name: "Previous agents" });
    const titles = within(previous).getAllByRole("button").map((button) => button.querySelector(".delegated-agent-title")!.textContent);
    expect(titles).toEqual(["Survey the parsers", "Agent 1"]);
    const done = within(previous).getByRole("button", { name: /Survey the parsers/u });
    expect(done).toHaveAttribute("data-agent-status", "completed");
    expect(done.querySelector(".delegated-agent-trailing")).toHaveTextContent("1m");
  });

  it("opens a native agent in the side panel on click, Enter and the modifier alike", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const { openNativeAgent, openAgent } = lineage();
    const live = agentRow("Say hi from Opus");
    await user.click(live);
    fireEvent.click(live, { ctrlKey: true, metaKey: true });
    live.focus();
    fireEvent.keyDown(live, { key: "Enter", ctrlKey: true, metaKey: true });
    expect(openNativeAgent).toHaveBeenCalledTimes(3);
    expect(openNativeAgent).toHaveBeenCalledWith({ ownerConversationId: PARENT, traceId: TRACE_LIVE });
    expect(openAgent).not.toHaveBeenCalled();
  });

  it("explains a native agent that cannot open because the chat has no side panel", () => {
    const { openAgent } = lineage({ noPanel: true });
    const live = agentRow("Say hi from Opus");
    expect(live).toHaveAttribute("aria-disabled", "true");
    expect(live).toHaveAccessibleDescription(expect.stringContaining(NATIVE_AGENT_PANEL_UNAVAILABLE_REASON));
    fireEvent.click(live);
    expect(openAgent).not.toHaveBeenCalled();
  });

  it("reports a native agent that could not be opened", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    lineage({ openNativeAgent: () => false });
    await user.click(agentRow("Say hi from Opus"));
    expect(screen.getByRole("alert")).toHaveTextContent("That agent could not be opened. It may no longer be available.");
  });

  it("offers the side panel, explains why main view is unavailable, and stops a live Claude subagent", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const run = vi.fn<DelegationCommandRunner>(async () => ({ type: "request.ok", requestId: "r" }) as ServerEvent);
    const { openNativeAgent } = lineage({ run });
    const live = agentRow("Say hi from Opus");
    fireEvent.contextMenu(live, { clientX: 20, clientY: 20 });
    const menu = screen.getByRole("menu", { name: "Actions for Say hi from Opus" });
    const main = within(menu).getByRole("menuitem", { name: /Open in main view/u });
    expect(main).toHaveAttribute("aria-disabled", "true");
    expect(main).toHaveAccessibleDescription(NATIVE_AGENT_MAIN_VIEW_REASON);
    expect(within(menu).queryByRole("menuitem", { name: /Cancel task/u })).toBeNull();
    await user.click(within(menu).getByRole("menuitem", { name: /Open in side panel/u }));
    expect(openNativeAgent).toHaveBeenCalledWith({ ownerConversationId: PARENT, traceId: TRACE_LIVE });

    fireEvent.contextMenu(live, { clientX: 20, clientY: 20 });
    await user.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Stop subagent/u }));
    expect(run).toHaveBeenCalledWith(`agent.subagent.stop:${TRACE_LIVE}`, {
      type: "agent.subagent.stop",
      payload: { conversationId: PARENT, traceId: TRACE_LIVE },
    }, { reportError: false });

    await user.click(screen.getByRole("button", { name: "Stop subagent Say hi from Opus" }));
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("offers no stop for a native agent its provider cannot stop on its own", () => {
    const run = vi.fn<DelegationCommandRunner>();
    lineage({ run, stoppable: false });
    expect(screen.queryByRole("button", { name: "Stop subagent Say hi from Opus" })).toBeNull();
    fireEvent.contextMenu(agentRow("Say hi from Opus"), { clientX: 20, clientY: 20 });
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: /Stop/u })).toBeNull();
  });

  it("shows the model and the latest activity in the hover card", () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(NOW);
    lineage();
    const live = agentRow("Say hi from Opus");
    fireEvent.pointerEnter(live);
    act(() => { vi.advanceTimersByTime(200); });
    const card = screen.getByRole("tooltip");
    expect(card).toHaveTextContent("Say hi from Opus");
    expect(card).toHaveTextContent("claude-opus-5-5 · low");
    expect(card).toHaveTextContent("Running");
    expect(card).toHaveTextContent("Writing the greeting");
  });
});
