import { describe, expect, it } from "vitest";

import {
  mergeNativeAgentTraces,
  nativeAgentChildren,
  nativeAgentStatus,
} from "../../src/renderer/src/components/native-agents/nativeAgentsModel";
import {
  canStopNativeAgent,
  nativeAgentCompletedAt,
  nativeAgentRow,
  nativeAgentRows,
  nativeAgentTabView,
} from "../../src/renderer/src/components/native-agents/nativeAgentRows";
import {
  nativeAgentBarStatus,
  nativeAgentEffortLabel,
  nativeAgentModelLabel,
  nativeAgentParagraphs,
  nativeAgentUsageLabel,
} from "../../src/renderer/src/components/native-agents/nativeAgentPresentation";
import {
  isNativeAgentRef,
  nativeAgentRefFromTab,
  nativeAgentTabId,
} from "../../src/renderer/src/components/native-agents/native-agents-contract";
import { delegatedAgentGroups } from "../../src/renderer/src/components/orchestration/delegated-agents-model";
import {
  activeRightPanelNativeAgent,
  openNativeAgentPanelSurface,
} from "../../src/renderer/src/utils/nativeAgentPanel";
import {
  closeRightPanelSurface,
  EMPTY_RIGHT_PANEL_STATE,
  isWorkspacePanelSurface,
  parseRightPanelState,
  serializeRightPanelState,
} from "../../src/renderer/src/utils/rightPanelSurfaces";
import { taskTrace, taskTurn } from "./background-task-fixtures";
import { PARENT, child, parentShell } from "./delegated-agents-fixtures";

const OWNER = PARENT;
const TRACE_A = "50000000-0000-4000-8000-00000000000a";
const TRACE_B = "50000000-0000-4000-8000-00000000000b";

function trace(id: string, update: Parameters<typeof taskTrace>[0] = {}) {
  return taskTrace({ id, conversationId: OWNER, ...update });
}

describe("native agent status", () => {
  it("maps provider states onto the row states delegated agents use", () => {
    expect(nativeAgentStatus({ status: "queued", isLive: true })).toBe("running");
    expect(nativeAgentStatus({ status: "spawned", isLive: true })).toBe("running");
    expect(nativeAgentStatus({ status: "running", isLive: true })).toBe("running");
    expect(nativeAgentStatus({ status: "unknown", isLive: true })).toBe("running");
    expect(nativeAgentStatus({ status: "waiting", isLive: true })).toBe("waiting");
    expect(nativeAgentStatus({ status: "completed", isLive: false })).toBe("completed");
    expect(nativeAgentStatus({ status: "failed", isLive: false })).toBe("failed");
    expect(nativeAgentStatus({ status: "lost", isLive: false })).toBe("failed");
    expect(nativeAgentStatus({ status: "cancelled", isLive: false })).toBe("stopped");
    expect(nativeAgentStatus({ status: "interrupted", isLive: false })).toBe("stopped");
    expect(nativeAgentStatus({ status: "unknown", isLive: false })).toBe("idle");
    expect(nativeAgentStatus({ status: "running", isLive: false })).toBe("idle");
  });
});

describe("native agent traces", () => {
  it("lets the live trace win over the listed copy unless the listing is newer", () => {
    const listed = trace(TRACE_A, { sequence: 3, status: "completed", isLive: false, result: null, progress: null, durationMs: 9_000 });
    const full = trace(TRACE_A, { sequence: 2, status: "running", isLive: true, progress: "Reading", result: null });
    const merged = mergeNativeAgentTraces(OWNER, [listed], [full]);
    expect(merged.traces[0]).toMatchObject({ status: "completed", isLive: false, progress: "Reading", durationMs: 9_000, sequence: 3 });
    expect(merged.fullTraceIds.has(TRACE_A)).toBe(true);
    const fresh = mergeNativeAgentTraces(OWNER, [listed], [{ ...full, sequence: 4, status: "completed", isLive: false, result: "Done" }]);
    expect(fresh.traces[0]).toMatchObject({ result: "Done", sequence: 4 });
  });

  it("drops background commands and traces of other chats and orders by start", () => {
    const merged = mergeNativeAgentTraces(OWNER, [
      trace(TRACE_B, { createdAt: "2030-01-01T00:00:10.000Z" }),
      trace("other", { conversationId: "another" }),
    ], [
      trace(TRACE_A, { createdAt: "2030-01-01T00:00:01.000Z" }),
      trace("command", { taskKind: "shell", command: "npm test" }),
    ]);
    expect(merged.traces.map(({ id }) => id)).toEqual([TRACE_A, TRACE_B]);
    expect([...merged.fullTraceIds]).toEqual([TRACE_A]);
  });

  it("lists only direct children of the chat and keeps orphans of a missing parent", () => {
    const traces = [
      trace(TRACE_A),
      trace(TRACE_B, { parentTraceId: TRACE_A }),
      trace("orphan", { parentTraceId: "missing" }),
    ];
    expect(nativeAgentChildren(traces, null).map(({ id }) => id)).toEqual([TRACE_A, "orphan"]);
    expect(nativeAgentChildren(traces, TRACE_A).map(({ id }) => id)).toEqual([TRACE_B]);
  });
});

describe("native agent rows", () => {
  it("shapes a row like a delegated agent, with the native reference, stop and preview", () => {
    const live = trace(TRACE_A, { status: "running", isLive: true, providerName: "Parser scout", description: "Find the usage parsers.",
      activity: "Reading src/usage.ts", model: "claude-opus-5-5", effort: "low" });
    const row = nativeAgentRow(live, OWNER, [taskTurn({ status: "running", startedAt: "2030-01-01T00:00:00.000Z" })]);
    expect(row).toMatchObject({
      childConversationId: TRACE_A, title: "Find the usage parsers.", providerId: "claude", modelLabel: "claude-opus-5-5",
      reasoningEffort: "low", status: "running", startedAt: live.createdAt, completedAt: null, waitingFor: null,
      native: { ownerConversationId: OWNER, traceId: TRACE_A, canStop: true, preview: "Reading src/usage.ts" },
    });
    expect(canStopNativeAgent(live, [taskTurn({ status: "completed" })])).toBe(false);
  });

  it("ends a finished agent at its reported duration, else its last update", () => {
    expect(nativeAgentCompletedAt(trace(TRACE_A, { status: "completed", isLive: false, durationMs: 65_000 })))
      .toBe("2030-01-01T00:01:05.000Z");
    expect(nativeAgentCompletedAt(trace(TRACE_A, { status: "failed", isLive: false, durationMs: null })))
      .toBe("2030-01-01T00:00:30.000Z");
    expect(nativeAgentCompletedAt(trace(TRACE_A, { status: "running", isLive: true }))).toBeNull();
  });

  it("joins delegated rows newest first under the same active and previous groups", () => {
    const native = nativeAgentRows({
      ownerConversationId: OWNER,
      ...mergeNativeAgentTraces(OWNER, [], [
        trace(TRACE_A, { status: "completed", isLive: false, createdAt: "2026-11-29T09:59:00.000Z", description: "Native done" }),
        trace(TRACE_B, { status: "running", isLive: true, createdAt: "2026-11-29T09:58:00.000Z", description: "Native live" }),
      ]),
      turns: [],
    });
    const groups = delegatedAgentGroups([parentShell, child(1), child(2)], PARENT, [], native);
    expect(groups.active.map(({ title }) => title)).toEqual(["Native live"]);
    expect(groups.previous.map(({ title }) => title)).toEqual(["Native done", "Agent 2", "Agent 1"]);
  });

  it("names a tab after its task and marks it running only while it works", () => {
    expect(nativeAgentTabView(null)).toEqual({ title: "Subagent", providerId: null, status: "idle", waitingFor: null, state: null });
    expect(nativeAgentTabView(trace(TRACE_A, { description: "Map parsers", status: "running", isLive: true })))
      .toMatchObject({ title: "Map parsers", providerId: "claude", status: "running", state: "running" });
    expect(nativeAgentTabView(trace(TRACE_A, { description: "Map parsers", status: "completed", isLive: false })))
      .toMatchObject({ status: "completed", state: null });
  });
});

describe("native agent bar copy", () => {
  it("names the tokens and tool uses an agent reported, and nothing when it reported none", () => {
    expect(nativeAgentUsageLabel(null)).toBeNull();
    expect(nativeAgentUsageLabel(trace(TRACE_A, { usage: null, toolUseCount: null }))).toBeNull();
    expect(nativeAgentUsageLabel(trace(TRACE_A, { usage: null, toolUseCount: 1 }))).toBe("1 tool use");
    const reported = trace(TRACE_A, { toolUseCount: 14 });
    const withTokens = { ...reported, usage: { ...reported.usage, totalTokens: 12_800 } } as typeof reported;
    expect(nativeAgentUsageLabel(withTokens)).toMatch(/^\S+ tokens · 14 tool uses$/u);
  });

  it("says what the agent runs on and how long it has worked, like the provider subagent bar", () => {
    const now = Date.parse("2030-01-01T00:00:12.400Z");
    expect(nativeAgentBarStatus(null, now)).toBe("Starting");
    expect(nativeAgentBarStatus(trace(TRACE_A, { status: "running", isLive: true }), now)).toBe("Working 12s");
    expect(nativeAgentBarStatus(trace(TRACE_A, { status: "completed", isLive: false, durationMs: 63_000 }), now)).toBe("Completed in 1m 3s");
    expect(nativeAgentBarStatus(trace(TRACE_A, { status: "failed", isLive: false }), now)).toBe("Failed");
    expect(nativeAgentBarStatus(trace(TRACE_A, { status: "cancelled", isLive: false }), now)).toBe("Cancelled");
    expect(nativeAgentModelLabel(trace(TRACE_A, { model: null }))).toBe("Not reported");
    expect(nativeAgentEffortLabel(trace(TRACE_A, { effort: "xhigh" }))).toBe("Extra high");
    expect(nativeAgentEffortLabel(trace(TRACE_A, { effort: "low" }))).toBe("Low");
    expect(nativeAgentParagraphs("One\n\nTwo\n  \nThree")).toEqual(["One", "Two", "Three"]);
  });
});

describe("native agent panel surfaces", () => {
  const ref = { ownerConversationId: OWNER, traceId: TRACE_A };

  it("round-trips a tab id and rejects ids that are not two UUIDs", () => {
    expect(nativeAgentTabId(ref)).toBe(`subagent:${OWNER}:${TRACE_A}`);
    expect(nativeAgentRefFromTab(nativeAgentTabId(ref))).toEqual(ref);
    expect(nativeAgentRefFromTab(`subagent:${OWNER}`)).toBeNull();
    expect(nativeAgentRefFromTab(`agent:${TRACE_A}`)).toBeNull();
    expect(isNativeAgentRef({ ownerConversationId: "x", traceId: TRACE_A })).toBe(false);
    expect(isWorkspacePanelSurface(nativeAgentTabId(ref))).toBe(true);
  });

  it("opens once, activates, survives persistence and closes back to its neighbour", () => {
    const opened = openNativeAgentPanelSurface(openNativeAgentPanelSurface(EMPTY_RIGHT_PANEL_STATE, ref), ref);
    expect(opened.surfaces).toEqual([nativeAgentTabId(ref)]);
    expect(activeRightPanelNativeAgent(opened)).toEqual(ref);
    expect(activeRightPanelNativeAgent({ ...opened, isOpen: false })).toBeNull();
    const restored = parseRightPanelState(serializeRightPanelState({ ...opened, surfaces: ["files", ...opened.surfaces] }));
    expect(restored?.surfaces).toEqual(["files", nativeAgentTabId(ref)]);
    expect(restored?.activeSurfaceId).toBe(nativeAgentTabId(ref));
    expect(closeRightPanelSurface(restored!, nativeAgentTabId(ref)).activeSurfaceId).toBe("files");
    expect(openNativeAgentPanelSurface(EMPTY_RIGHT_PANEL_STATE, { ownerConversationId: "bad", traceId: TRACE_A }))
      .toBe(EMPTY_RIGHT_PANEL_STATE);
  });
});
