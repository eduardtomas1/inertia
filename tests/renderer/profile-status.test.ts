import { describe, expect, it } from "vitest";

import {
  combineStatusRollups,
  profileSignal,
  profileStatusSummary,
  projectStatusRollups,
} from "../../src/renderer/src/utils/profileStatus";
import type { SidebarThreadStatus, SidebarThreadView } from "../../src/renderer/src/utils/sidebarModel";
import type { Conversation } from "../../src/shared/contracts";

const NOW = new Date(2026, 9, 12, 9).getTime();
const earlier = new Date(2026, 9, 2, 9).toISOString();
const tomorrow = new Date(2026, 9, 13, 9).toISOString();

function thread(
  id: string,
  projectId: string,
  status: SidebarThreadStatus,
  overrides: Partial<Omit<SidebarThreadView, "conversation">> & { snoozedUntil?: string } = {},
): SidebarThreadView {
  const { snoozedUntil = null, ...view } = overrides;
  return {
    conversation: { id, projectId, updatedAt: earlier, snoozedUntil } as Conversation,
    run: null,
    status,
    needsAttention: status === "approval" || status === "input" || status === "failed",
    unread: false,
    hidden: false,
    settled: false,
    ...view,
  };
}

describe("profile status roll-up", () => {
  const threads = [
    thread("a", "studio", "approval"),
    thread("b", "studio", "input"),
    thread("c", "studio", "working"),
    thread("d", "studio", "waiting"),
    thread("e", "site", "failed"),
    thread("f", "site", "limited", { needsAttention: true }),
    thread("g", "site", "completed", { unread: true }),
    thread("h", "docs", "idle"),
    thread("i", "docs", "failed", { needsAttention: false }),
  ];
  const rollups = projectStatusRollups(threads, NOW);

  it("counts each chat once per project by its most pressing state", () => {
    expect(rollups.get("studio")).toEqual({ approval: 1, input: 1, failed: 0, working: 2, unread: 0 });
    expect(rollups.get("site")).toEqual({ approval: 0, input: 0, failed: 2, working: 0, unread: 1 });
    expect(rollups.has("docs")).toBe(false);
  });

  it("leaves out settled, hidden and snoozed chats", () => {
    const quiet = projectStatusRollups([
      thread("a", "studio", "completed", { unread: true, settled: true }),
      thread("b", "studio", "completed", { unread: true, hidden: true }),
      thread("c", "studio", "completed", { unread: true, snoozedUntil: tomorrow }),
    ], NOW);
    expect(quiet.size).toBe(0);
  });

  it("brings a snoozed chat back when it needs the user", () => {
    const woken = projectStatusRollups([thread("a", "studio", "approval", { snoozedUntil: tomorrow })], NOW);
    expect(woken.get("studio")?.approval).toBe(1);
  });

  it("combines the projects of a profile, or every project for all projects", () => {
    expect(combineStatusRollups(rollups, ["studio", "docs", "unknown"]))
      .toEqual({ approval: 1, input: 1, failed: 0, working: 2, unread: 0 });
    expect(combineStatusRollups(rollups, null))
      .toEqual({ approval: 1, input: 1, failed: 2, working: 2, unread: 1 });
    expect(combineStatusRollups(rollups, [])).toEqual({ approval: 0, input: 0, failed: 0, working: 0, unread: 0 });
  });

  it("signals the most pressing state first", () => {
    expect(profileSignal({ approval: 1, input: 1, failed: 1, working: 1, unread: 1 })).toBe("approval");
    expect(profileSignal({ approval: 0, input: 2, failed: 1, working: 1, unread: 1 })).toBe("input");
    expect(profileSignal({ approval: 0, input: 0, failed: 1, working: 1, unread: 1 })).toBe("failed");
    expect(profileSignal({ approval: 0, input: 0, failed: 0, working: 3, unread: 1 })).toBe("working");
    expect(profileSignal({ approval: 0, input: 0, failed: 0, working: 0, unread: 1 })).toBe("unread");
    expect(profileSignal({ approval: 0, input: 0, failed: 0, working: 0, unread: 0 })).toBeNull();
  });

  it("summarises the counts in plain words", () => {
    expect(profileStatusSummary({ approval: 1, input: 1, failed: 1, working: 3, unread: 1 }))
      .toBe("4 need you · 3 working");
    expect(profileStatusSummary({ approval: 0, input: 0, failed: 0, working: 0, unread: 1 })).toBe("1 needs you");
    expect(profileStatusSummary({ approval: 0, input: 0, failed: 0, working: 2, unread: 0 })).toBe("2 working");
    expect(profileStatusSummary({ approval: 0, input: 0, failed: 0, working: 0, unread: 0 })).toBe("");
  });
});
