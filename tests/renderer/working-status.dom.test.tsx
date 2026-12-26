import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StatusItem } from "../../src/renderer/src/components/status-surface/StatusSurface";
import { PROVIDER_SILENCE_NOTICE_MS, WorkingStatus } from "../../src/renderer/src/components/status-surface/WorkingStatus";
import {
  isWorkingPhase,
  runStateExpectsProviderOutput,
  runStateIsLive,
  workingPhaseForRunState,
  workingStatusAnimated,
  workingStatusTitle,
} from "../../src/renderer/src/components/status-surface/workingPhase";
import { usePublishLiveAgentPhase } from "../../src/renderer/src/components/working-indicator/liveAgentPhases";
import type { ActiveAgentPhase } from "../../src/renderer/src/utils/response-timeline/active-state";
import { PROVIDER_ACTIVITY_PUBLISH_INTERVAL_MS, type AgentRunState } from "../../src/shared/run-state";
import { StatusHarness, queryStatusItem, statusAnnouncement, statusItem } from "./support/status-surface";

const NOW = Date.parse("2026-08-12T12:10:00.000Z");
const CONVERSATION = "conversation-working";
const TURN = "turn-working";

function Timeline({ phase }: { phase: ActiveAgentPhase | null }): null {
  usePublishLiveAgentPhase(phase ? { conversationId: CONVERSATION, turnId: TURN, phase } : null);
  return null;
}

function working({
  runState = "running",
  startedAt = new Date(NOW - 65_000).toISOString(),
  excludedMs = 0,
  providerActivityAt = null,
  phase = null,
  children,
}: {
  runState?: AgentRunState;
  startedAt?: string;
  excludedMs?: number;
  providerActivityAt?: string | null;
  phase?: ActiveAgentPhase | null;
  children?: React.ReactNode;
} = {}): React.JSX.Element {
  return (
    <StatusHarness>
      <Timeline phase={phase} />
      <WorkingStatus
        conversationId={CONVERSATION}
        turnId={TURN}
        runState={runState}
        startedAt={startedAt}
        excludedMs={excludedMs}
        providerActivityAt={providerActivityAt}
      />
      {children}
    </StatusHarness>
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("working phases", () => {
  it("treats every run state that still owes work as live and every settled one as over", () => {
    const live: AgentRunState[] = ["queued", "starting", "running", "delegated", "retrying", "waiting-for-approval", "waiting-for-input", "cancelling"];
    for (const state of live) expect(runStateIsLive(state), state).toBe(true);
    for (const state of ["completed", "failed", "cancelled", "interrupted"] as AgentRunState[]) {
      expect(runStateIsLive(state), state).toBe(false);
    }
  });

  it("names lifecycle states plainly and calls every kind of work Working", () => {
    expect(workingPhaseForRunState("running")).toBe("working");
    expect(workingPhaseForRunState("cancelling")).toBe("cancelling");
    expect(workingPhaseForRunState("completed")).toBe("working");
    const titles = (["thinking", "searching", "coding", "command", "tool", "responding", "working"] as ActiveAgentPhase[])
      .map(workingStatusTitle);
    expect(new Set(titles)).toEqual(new Set(["Working"]));
    expect((["compacting", "queued", "starting", "delegated", "retrying", "cancelling", "waiting-for-approval", "waiting-for-input"] as ActiveAgentPhase[])
      .map(workingStatusTitle)).toEqual([
      "Compacting context", "Queued", "Starting", "Delegating", "Retrying", "Stopping", "Waiting for approval", "Waiting for input",
    ]);
    expect(isWorkingPhase("command")).toBe(true);
    expect(isWorkingPhase("cancelling")).toBe(false);
  });

  it("stills the indicator while the agent waits on the person and expects output only while the provider runs", () => {
    expect(workingStatusAnimated("thinking")).toBe(true);
    expect(workingStatusAnimated("waiting-for-approval")).toBe(false);
    expect(workingStatusAnimated("waiting-for-input")).toBe(false);
    for (const state of ["starting", "running", "delegated", "retrying"] as AgentRunState[]) {
      expect(runStateExpectsProviderOutput(state), state).toBe(true);
    }
    for (const state of ["queued", "waiting-for-approval", "waiting-for-input", "cancelling", "completed"] as AgentRunState[]) {
      expect(runStateExpectsProviderOutput(state), state).toBe(false);
    }
  });
});

describe("working status", () => {
  it("shows a quiet pill with the indicator, Working and the elapsed time, and announces only the title", () => {
    render(working());
    const item = statusItem();
    expect(item).toHaveAttribute("data-status-kind", "working");
    expect(item).toHaveAttribute("data-status-form", "pill");
    expect(item).toHaveAttribute("data-working-phase", "working");
    expect(item).toHaveAccessibleName("Working");
    expect(item.querySelector(".status-title")).toHaveTextContent(/^Working$/u);
    expect(item.querySelector(".status-detail")).toHaveTextContent(/^1m 0?5s$/u);
    expect(item.querySelectorAll("button")).toHaveLength(0);
    const grid = item.querySelector(".status-icon .agent-pixel-loader");
    expect(item.querySelector(".status-icon")).toHaveAttribute("aria-hidden", "true");
    expect(grid).toHaveAttribute("data-animated", "true");
    expect(grid?.querySelectorAll(":scope > span")).toHaveLength(9);
    expect(statusAnnouncement()).toBe("Working");
    expect(statusAnnouncement("assertive")).toBe("");
  });

  it("ticks the timer every second without changing what the live region says", () => {
    render(working({ excludedMs: 5_000 }));
    const detail = statusItem().querySelector(".status-detail")!;
    expect(detail).toHaveTextContent(/^1m$/u);
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(detail).toHaveTextContent(/^1m 0?3s$/u);
    expect(statusAnnouncement()).toBe("Working");
  });

  it("takes the kind of work from the transcript for its indicator and keeps the title Working", () => {
    const view = render(working({ phase: "searching" }));
    expect(statusItem()).toHaveAttribute("data-working-phase", "searching");
    expect(statusItem().querySelector(".agent-pixel-loader")).toHaveAttribute("data-phase", "searching");
    expect(statusItem().querySelector(".status-title")).toHaveTextContent(/^Working$/u);

    view.rerender(working({ phase: "command" }));
    expect(statusItem()).toHaveAttribute("data-working-phase", "command");
    expect(statusAnnouncement()).toBe("Working");
  });

  it("names delegating, retrying, stopping and waiting from the run state", () => {
    const cases: Array<[AgentRunState, string, boolean]> = [
      ["queued", "Queued", true],
      ["starting", "Starting", true],
      ["delegated", "Delegating", true],
      ["retrying", "Retrying", true],
      ["cancelling", "Stopping", true],
      ["waiting-for-approval", "Waiting for approval", false],
      ["waiting-for-input", "Waiting for input", false],
    ];
    const view = render(working());
    for (const [runState, title, animated] of cases) {
      view.rerender(working({ runState }));
      expect(statusItem().querySelector(".status-title"), runState).toHaveTextContent(title);
      expect(statusItem(), runState).toHaveAttribute("data-working-phase", runState);
      expect(statusItem().querySelector(".agent-pixel-loader"), runState).toHaveAttribute("data-animated", String(animated));
      expect(statusAnnouncement(), runState).toBe(title);
    }
  });

  it("says how long the provider has been silent once it passes three minutes, and stops once output returns", () => {
    const quietSince = new Date(NOW - PROVIDER_SILENCE_NOTICE_MS - PROVIDER_ACTIVITY_PUBLISH_INTERVAL_MS).toISOString();
    const view = render(working({ providerActivityAt: quietSince }));
    const note = (): Element | null => statusItem().querySelector(".status-detail-note");
    expect(note()).toHaveTextContent("No output for 3 min");
    expect(statusAnnouncement()).toBe("Working. No recent output.");

    act(() => { vi.advanceTimersByTime(60_000); });
    expect(note()).toHaveTextContent("No output for 4 min");
    expect(statusAnnouncement()).toBe("Working. No recent output.");

    view.rerender(working({ providerActivityAt: new Date(Date.now()).toISOString() }));
    expect(note()).toBeNull();
    expect(statusAnnouncement()).toBe("Working");

    view.rerender(working({ providerActivityAt: null }));
    expect(note()).toBeNull();

    for (const runState of ["waiting-for-approval", "cancelling", "queued"] as AgentRunState[]) {
      view.rerender(working({ providerActivityAt: quietSince, runState }));
      expect(statusItem(), runState).not.toHaveTextContent("No output");
    }
  });

  it("steps aside for anything that needs the person and returns once it is resolved", () => {
    const attention = <StatusItem id="needs-you" kind="approval" tone="attention" icon={<i />} title="Approval needed" />;
    const view = render(working({ children: attention }));
    expect(statusItem()).toHaveAttribute("data-status-kind", "approval");
    expect(document.querySelectorAll("[data-status-surface] .status-item")).toHaveLength(1);
    expect(document.querySelector(".status-stepper")).toBeNull();

    view.rerender(working());
    expect(statusItem()).toHaveAttribute("data-status-kind", "working");

    view.rerender(<StatusHarness>{null}</StatusHarness>);
    expect(queryStatusItem()).toBeNull();
    expect(statusAnnouncement()).toBe("");
  });
});
