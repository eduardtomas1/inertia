import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerEvent, SubagentTrace } from "../../src/shared/contracts";

import { NativeAgentPane } from "../../src/renderer/src/components/native-agents/NativeAgentPane";
import {
  createNativeAgentHostStore,
  type NativeAgentHost,
} from "../../src/renderer/src/components/native-agents/nativeAgentHost";
import { mergeNativeAgentTraces } from "../../src/renderer/src/components/native-agents/nativeAgentsModel";
import type { NativeAgentRef } from "../../src/renderer/src/components/native-agents/native-agents-contract";
import { taskTrace } from "./background-task-fixtures";

const OWNER = "10000000-0000-4000-8000-000000000000";
const TRACE = "50000000-0000-4000-8000-000000000001";
const NESTED = "50000000-0000-4000-8000-000000000002";
const NOW = Date.parse("2030-01-01T00:02:00.000Z");
const agent: NativeAgentRef = { ownerConversationId: OWNER, traceId: TRACE };

function liveTrace(update: Partial<SubagentTrace> = {}): SubagentTrace {
  return taskTrace({
    id: TRACE, conversationId: OWNER, providerId: "claude", status: "running", isLive: true,
    description: "Say hi from Opus.\n\nKeep it short.", model: "claude-opus-5-5", effort: "low",
    activity: "Writing the greeting", progress: "Drafting a hello",
    steps: [{ label: "Read README.md", status: "completed" }, { label: "Write hello.txt", status: "running" }],
    createdAt: "2030-01-01T00:00:00.000Z", updatedAt: "2030-01-01T00:01:00.000Z",
    ...update,
  });
}

function host(overrides: Partial<NativeAgentHost> = {}, listed: readonly SubagentTrace[] = [], full: readonly SubagentTrace[] = [liveTrace()]) {
  const value: NativeAgentHost = {
    hostConversationId: OWNER,
    source: { ownerConversationId: OWNER, ...mergeNativeAgentTraces(OWNER, listed, full), turns: [] },
    loaded: true,
    visible: true,
    request: vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: "r" })),
    openNativeAgent: vi.fn(() => true),
    openConversation: vi.fn(() => true),
    describe: vi.fn(),
    foreign: null,
    ...overrides,
  };
  return { value, store: createNativeAgentHostStore(value) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("provider-native agent pane", () => {
  it("shows the task, steps, activity and progress with a read-only bar instead of a composer", () => {
    const { store, value } = host();
    render(<NativeAgentPane agent={agent} host={store} />);
    const pane = document.querySelector(`[data-native-agent-pane="${TRACE}"]`)!;
    expect(pane).toHaveAttribute("data-native-agent-owner", OWNER);
    const transcript = screen.getByRole("list", { name: "Say hi from Opus. transcript" });
    expect(within(transcript).getByRole("listitem", { name: "Task" })).toHaveTextContent("Say hi from Opus.Keep it short.");
    const steps = within(transcript).getByRole("list", { name: "Steps" });
    expect(within(steps).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Read README.mdDone", "Write hello.txtRunning"]);
    expect(transcript).toHaveTextContent("Writing the greeting");
    expect(transcript).toHaveTextContent("Drafting a hello");
    expect(screen.queryByRole("textbox")).toBeNull();
    const bar = document.querySelector("[data-native-agent-bar]")!;
    expect(bar).toHaveTextContent("claude-opus-5-5");
    expect(bar).toHaveTextContent("Low");
    expect(bar).toHaveTextContent("Runs on its own");
    expect(bar.querySelector(".native-agent-bar-status")).toHaveTextContent("Working 2m");
    expect(within(bar as HTMLElement).getByRole("status")).toHaveTextContent("claude-opus-5-5, Low subagent: Working");
    expect(within(bar as HTMLElement).queryByRole("button", { name: /Open parent/u })).toBeNull();
    expect(value.describe).toHaveBeenCalledWith(agent, expect.objectContaining({ title: "Say hi from Opus.", status: "running", state: "running" }));
  });

  it("ticks the working time every second while the agent runs", () => {
    const { store } = host();
    render(<NativeAgentPane agent={agent} host={store} />);
    const status = document.querySelector(".native-agent-bar-status")!;
    expect(status).toHaveTextContent("Working 2m");
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(status).toHaveTextContent("Working 2m 5s");
  });

  it("shows the result and how long the agent took once it completes", () => {
    const { store } = host({}, [], [liveTrace({ status: "completed", isLive: false, durationMs: 65_000,
      result: "Hi from Opus!\n\nAll done.", activity: null })]);
    render(<NativeAgentPane agent={agent} host={store} />);
    const answer = document.querySelector(".native-agent-answer")!;
    expect(answer.querySelectorAll("p")).toHaveLength(2);
    expect(answer).toHaveTextContent("Hi from Opus!All done.");
    expect(screen.queryByText("Writing the greeting")).toBeNull();
    expect(document.querySelector(".native-agent-bar-status")).toHaveTextContent("Completed in 1m 5s");
  });

  it("marks a failed agent and says when it left no report", () => {
    const { store } = host({}, [], [liveTrace({ status: "failed", isLive: false, result: null, progress: null })]);
    render(<NativeAgentPane agent={agent} host={store} />);
    const answer = document.querySelector(".native-agent-answer")!;
    expect(answer).toHaveAttribute("data-failed");
    expect(answer).toHaveTextContent("The agent failed without a report.");
    expect(document.querySelector(".native-agent-bar-status")).toHaveTextContent(/^Failed$/u);
  });

  it("lists the agents it started and opens one in the same panel", () => {
    const nested = liveTrace({ id: NESTED, parentTraceId: TRACE, description: "Check the spelling", status: "completed", isLive: false,
      durationMs: 9_000 });
    const { store, value } = host({}, [], [liveTrace(), nested]);
    render(<NativeAgentPane agent={agent} host={store} />);
    const children = screen.getByRole("list", { name: "Subagents" });
    const row = within(children).getByRole("button", { name: /Check the spelling/u });
    expect(row).toHaveAttribute("data-agent-status", "completed");
    expect(row).toHaveTextContent("9s");
    fireEvent.click(row);
    expect(value.openNativeAgent).toHaveBeenCalledWith({ ownerConversationId: OWNER, traceId: NESTED });
  });

  it("waits for the chat to load, then says when the agent is gone", () => {
    const loading = host({ loaded: false }, [], []);
    const view = render(<NativeAgentPane agent={agent} host={loading.store} />);
    expect(document.querySelector('[aria-busy="true"]')).toContainElement(screen.getByRole("status", { name: "Loading agent" }));
    view.unmount();
    const gone = host({}, [], []);
    render(<NativeAgentPane agent={agent} host={gone.store} />);
    expect(screen.getByRole("status")).toHaveTextContent("This agent is no longer available.");
  });

  it("reads the full text of an older agent the latest page only lists", async () => {
    const listed = liveTrace({ status: "completed", isLive: false, description: "Say hi from Opus.", progress: null, result: null, steps: null,
      activity: null, durationMs: 4_000 });
    const request = vi.fn(async (): Promise<ServerEvent> => ({
      type: "request.result",
      requestId: "r",
      result: {
        kind: "observed-child.read", conversationId: OWNER, turnId: listed.turnId, controls: {}, omitted: 0, truncated: false,
        children: [{ id: TRACE, description: "Say hi from Opus. Then wave.", progress: null, result: "Hello and a wave.",
          toolUseCount: 2, durationMs: 4_000 }],
      },
    }) as unknown as ServerEvent);
    const { store } = host({ request }, [listed], []);
    render(<NativeAgentPane agent={agent} host={store} />);
    await waitFor(() => expect(document.querySelector(".native-agent-answer")).toHaveTextContent("Hello and a wave."));
    expect(request).toHaveBeenCalledWith({ type: "observed-child.read", payload: { conversationId: OWNER, turnId: listed.turnId } });
    expect(screen.getByRole("listitem", { name: "Task" })).toHaveTextContent("Say hi from Opus. Then wave.");
  });

  it("does not read text the live trace already carries", () => {
    const { store, value } = host();
    render(<NativeAgentPane agent={agent} host={store} />);
    expect(value.request).not.toHaveBeenCalled();
  });

  it("says an agent of another chat is unavailable when the pane cannot load that chat", () => {
    const { store } = host();
    render(<NativeAgentPane agent={{ ownerConversationId: "20000000-0000-4000-8000-000000000000", traceId: TRACE }} host={store} />);
    expect(screen.getByRole("status")).toHaveTextContent("This agent is no longer available.");
  });
});
