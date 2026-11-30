import { describe, expect, it } from "vitest";

import {
  compareDelegatedAgents,
  delegatedAgentElapsedMs,
  delegatedAgentGroups,
  delegatedAgentRow,
  delegatedAgentStatus,
  formatDelegatedAgentElapsed,
  hasDelegatedAgentLineage,
  nextDelegatedAgentsVisibleCount,
} from "../../src/renderer/src/components/orchestration/delegated-agents-model";
import { NOW, OTHER_PARENT, PARENT, agentId, agentShell, child, minutesAgo, parentShell, turn } from "./delegated-agents-fixtures";

describe("delegated agent status", () => {
  it("derives the row status from the latest turn and pending requests", () => {
    expect(delegatedAgentStatus({ latestTurn: null, pendingApproval: false, pendingInput: false })).toBe("idle");
    expect(delegatedAgentStatus({ latestTurn: null, pendingApproval: true, pendingInput: false })).toBe("waiting");
    for (const status of ["queued", "starting", "running"] as const) {
      expect(delegatedAgentStatus({ latestTurn: turn(status, minutesAgo(1)), pendingApproval: false, pendingInput: false })).toBe("running");
    }
    expect(delegatedAgentStatus({ latestTurn: turn("running", minutesAgo(1)), pendingApproval: false, pendingInput: true })).toBe("waiting");
    expect(delegatedAgentStatus({ latestTurn: turn("waiting-for-approval", minutesAgo(1)), pendingApproval: false, pendingInput: false })).toBe("waiting");
    expect(delegatedAgentStatus({ latestTurn: turn("waiting-for-input", minutesAgo(1)), pendingApproval: false, pendingInput: false })).toBe("waiting");
    expect(delegatedAgentStatus({ latestTurn: turn("completed", minutesAgo(5), minutesAgo(1)), pendingApproval: true, pendingInput: false })).toBe("completed");
    expect(delegatedAgentStatus({ latestTurn: turn("failed", minutesAgo(5), minutesAgo(1)), pendingApproval: false, pendingInput: false })).toBe("failed");
    expect(delegatedAgentStatus({ latestTurn: turn("cancelled", minutesAgo(5), minutesAgo(1)), pendingApproval: false, pendingInput: false })).toBe("stopped");
    expect(delegatedAgentStatus({ latestTurn: turn("interrupted", minutesAgo(5), minutesAgo(1)), pendingApproval: false, pendingInput: false })).toBe("stopped");
  });

  it("takes the provider and model from the latest turn and hides the provider default model", () => {
    const row = delegatedAgentRow(child(1, { latestTurn: turn("running", minutesAgo(3), null, "claude") }));
    expect(row).toMatchObject({ childConversationId: agentId(1), title: "Agent 1", providerId: "claude", modelLabel: "gpt-test", status: "running", completedAt: null });
    const idle = delegatedAgentRow(agentShell(agentId(2), "Idle", { model: "provider-default" }));
    expect(idle.modelLabel).toBeNull();
    expect(idle.startedAt).toBeNull();
  });
});

describe("delegated agent groups", () => {
  it("keeps only direct children, newest first with id tie-breaks, split into active and previous", () => {
    const sameTime = minutesAgo(10);
    const groups = delegatedAgentGroups([
      parentShell,
      child(1),
      child(3, { latestTurn: turn("running", minutesAgo(2)) }),
      child(2, { latestTurn: turn("failed", minutesAgo(9), minutesAgo(8)) }),
      child(5, { createdAt: sameTime }),
      child(4, { createdAt: sameTime }),
      child(6, {}, OTHER_PARENT),
      child(7, {}, agentId(1)),
      agentShell(agentId(8), "Listed chat"),
      child(9, { latestTurn: null, pendingInput: true }),
    ], PARENT);
    expect(groups.parent).toBeNull();
    expect(groups.active.map(({ title }) => title)).toEqual(["Agent 9", "Agent 3"]);
    expect(groups.previous.map(({ title }) => title)).toEqual(["Agent 4", "Agent 5", "Agent 2", "Agent 1"]);
    expect(hasDelegatedAgentLineage(groups)).toBe(true);
  });

  it("names the parent when the chat is itself a delegated child and falls back when the parent is not loaded", () => {
    const viewing = child(1);
    expect(delegatedAgentGroups([parentShell, viewing], agentId(1)).parent).toEqual({ conversationId: PARENT, title: "Release review" });
    expect(delegatedAgentGroups([viewing], agentId(1)).parent).toEqual({ conversationId: PARENT, title: "Parent chat" });
    const selfParented = agentShell(PARENT, "Loop", { delegatedFrom: { parentConversationId: PARENT } });
    expect(hasDelegatedAgentLineage(delegatedAgentGroups([selfParented], PARENT))).toBe(false);
    expect(hasDelegatedAgentLineage(delegatedAgentGroups([parentShell], PARENT))).toBe(false);
  });
});

describe("delegated agent elapsed time", () => {
  it("measures the run from start to completion, or to now while active", () => {
    expect(delegatedAgentElapsedMs({ status: "completed", startedAt: minutesAgo(30), completedAt: minutesAgo(17) }, NOW)).toBe(13 * 60_000);
    expect(delegatedAgentElapsedMs({ status: "running", startedAt: minutesAgo(25), completedAt: null }, NOW)).toBe(25 * 60_000);
    expect(delegatedAgentElapsedMs({ status: "waiting", startedAt: minutesAgo(2), completedAt: minutesAgo(1) }, NOW)).toBe(2 * 60_000);
    expect(delegatedAgentElapsedMs({ status: "completed", startedAt: minutesAgo(30), completedAt: null }, NOW)).toBeNull();
    expect(delegatedAgentElapsedMs({ status: "idle", startedAt: null, completedAt: null }, NOW)).toBeNull();
    expect(delegatedAgentElapsedMs({ status: "running", startedAt: "not a date", completedAt: null }, NOW)).toBeNull();
    expect(delegatedAgentElapsedMs({ status: "running", startedAt: minutesAgo(-1), completedAt: null }, NOW)).toBe(0);
  });

  it("formats compact durations the way the Previous agents list shows them", () => {
    expect(formatDelegatedAgentElapsed(0)).toBe("0s");
    expect(formatDelegatedAgentElapsed(45_999)).toBe("45s");
    expect(formatDelegatedAgentElapsed(60_000)).toBe("1m");
    expect(formatDelegatedAgentElapsed(13 * 60_000 + 59_000)).toBe("13m");
    expect(formatDelegatedAgentElapsed(60 * 60_000)).toBe("1h");
    expect(formatDelegatedAgentElapsed(90 * 60_000)).toBe("1.5h");
    expect(formatDelegatedAgentElapsed(599 * 60_000)).toBe("9.9h");
    expect(formatDelegatedAgentElapsed(600 * 60_000)).toBe("10h");
    expect(formatDelegatedAgentElapsed(12.7 * 3_600_000)).toBe("12h");
  });

  it("pages twelve more rows at a time without passing the total", () => {
    expect(nextDelegatedAgentsVisibleCount(6, 13)).toBe(13);
    expect(nextDelegatedAgentsVisibleCount(6, 30)).toBe(18);
    expect(nextDelegatedAgentsVisibleCount(18, 30)).toBe(30);
  });
});

describe("delegated agent review fixes", () => {
  it("orders valid dates newest first, then missing or invalid dates, with the id as the last tie-break, in every input order", () => {
    const rows = [
      { childConversationId: "b-missing", createdAt: "" },
      { childConversationId: "a-older", createdAt: "2026-11-29T09:00:00.000Z" },
      { childConversationId: "c-newer", createdAt: "2026-11-29T10:00:00.000Z" },
      { childConversationId: "a-invalid", createdAt: "not a date" },
      { childConversationId: "d-older", createdAt: "2026-11-29T09:00:00.000Z" },
    ];
    const expected = ["c-newer", "a-older", "d-older", "a-invalid", "b-missing"];
    const permutations = (items: typeof rows): (typeof rows)[] => items.length <= 1 ? [items]
      : items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
    for (const order of permutations(rows)) {
      expect([...order].sort(compareDelegatedAgents).map(({ childConversationId }) => childConversationId)).toEqual(expected);
    }
  });

  it("falls back to the chat status for a shell without a latest turn", () => {
    const base = { latestTurn: null, pendingApproval: false, pendingInput: false } as const;
    expect(delegatedAgentStatus({ ...base, status: "running" })).toBe("running");
    expect(delegatedAgentStatus({ ...base, status: "needs-input" })).toBe("waiting");
    expect(delegatedAgentStatus({ ...base, status: "completed" })).toBe("completed");
    expect(delegatedAgentStatus({ ...base, status: "failed" })).toBe("failed");
    expect(delegatedAgentStatus({ ...base, status: "idle" })).toBe("idle");
    expect(delegatedAgentStatus(base)).toBe("idle");
  });

  it("names a parent with a blank title as the parent chat", () => {
    const viewing = child(1);
    expect(delegatedAgentGroups([agentShell(PARENT, "   "), viewing], agentId(1)).parent).toEqual({ conversationId: PARENT, title: "Parent chat" });
  });
});
