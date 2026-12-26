import { describe, expect, it } from "vitest";

import {
  orderStatusEntries,
  resolveStatusSurface,
  STATUS_KIND_PRIORITY,
  statusAnnouncementPoliteness,
  statusKindIsAmbient,
  stepStatusSurface,
  type StatusEntry,
  type StatusKind,
} from "../../src/renderer/src/components/status-surface/statusSurfaceModel";

function entry(id: string, kind: StatusKind, sequence: number): StatusEntry {
  return { id, kind, sequence, announcement: id };
}

describe("status surface model", () => {
  it("ranks the kinds from connection problems down to plain working", () => {
    expect(STATUS_KIND_PRIORITY).toEqual([
      "connection",
      "error",
      "approval",
      "secret",
      "question",
      "limit",
      "route",
      "notice",
      "activity",
      "working",
    ]);
  });

  it("orders by kind first, then by arrival, then by id", () => {
    const ordered = orderStatusEntries([
      entry("limit", "limit", 1),
      entry("question", "question", 2),
      entry("approval-late", "approval", 9),
      entry("approval-early", "approval", 3),
      entry("b", "notice", 4),
      entry("a", "notice", 4),
      entry("connection", "connection", 10),
    ]);
    expect(ordered.map(({ id }) => id)).toEqual([
      "connection",
      "approval-early",
      "approval-late",
      "question",
      "limit",
      "a",
      "b",
    ]);
  });

  it("hides ambient states while anything needs the user and never counts them", () => {
    const state = resolveStatusSurface({
      entries: [entry("working", "working", 1), entry("uploading", "activity", 2), entry("question", "question", 3)],
      previousActiveId: "working",
      pinnedId: null,
      locked: false,
    });
    expect(state.activeId).toBe("question");
    expect(state.total).toBe(1);
    expect(state.ordered.map(({ id }) => id)).toEqual(["question"]);
    expect(statusKindIsAmbient("working")).toBe(true);
    expect(statusKindIsAmbient("activity")).toBe(true);
    expect(statusKindIsAmbient("question")).toBe(false);
  });

  it("shows one ambient state, preferring activity over working, when nothing is pending", () => {
    const state = resolveStatusSurface({
      entries: [entry("working", "working", 1), entry("uploading", "activity", 2)],
      previousActiveId: null,
      pinnedId: null,
      locked: false,
    });
    expect(state.activeId).toBe("uploading");
    expect(state.total).toBe(1);
  });

  it("is empty when nothing is registered", () => {
    expect(resolveStatusSurface({ entries: [], previousActiveId: "gone", pinnedId: "gone", locked: true })).toEqual({
      ordered: [],
      activeId: null,
      position: 0,
      total: 0,
    });
  });

  it("lets a more urgent arrival take over only while focus is outside the surface", () => {
    const entries = [entry("question", "question", 1), entry("approval", "approval", 2)];
    expect(resolveStatusSurface({ entries, previousActiveId: "question", pinnedId: null, locked: false }).activeId)
      .toBe("approval");
    const locked = resolveStatusSurface({ entries, previousActiveId: "question", pinnedId: null, locked: true });
    expect(locked.activeId).toBe("question");
    expect(locked.position).toBe(2);
    expect(locked.total).toBe(2);
  });

  it("moves on when the locked or pinned item is resolved", () => {
    const entries = [entry("limit", "limit", 1)];
    expect(resolveStatusSurface({ entries, previousActiveId: "question", pinnedId: null, locked: true }).activeId)
      .toBe("limit");
    expect(resolveStatusSurface({ entries, previousActiveId: "limit", pinnedId: "question", locked: false }).activeId)
      .toBe("limit");
  });

  it("keeps a pinned item in front of more urgent ones", () => {
    const state = resolveStatusSurface({
      entries: [entry("approval", "approval", 1), entry("limit", "limit", 2)],
      previousActiveId: "approval",
      pinnedId: "limit",
      locked: false,
    });
    expect(state.activeId).toBe("limit");
    expect(state.position).toBe(2);
  });

  it("steps through pending items in both directions and wraps", () => {
    const ordered = [entry("a", "approval", 1), entry("b", "question", 2), entry("c", "limit", 3)];
    expect(stepStatusSurface({ ordered, activeId: "a" }, 1)).toBe("b");
    expect(stepStatusSurface({ ordered, activeId: "c" }, 1)).toBe("a");
    expect(stepStatusSurface({ ordered, activeId: "a" }, -1)).toBe("c");
    expect(stepStatusSurface({ ordered, activeId: "missing" }, 1)).toBe("a");
    expect(stepStatusSurface({ ordered: [], activeId: null }, 1)).toBeNull();
  });

  it("interrupts a screen reader only for errors", () => {
    expect(STATUS_KIND_PRIORITY.filter((kind) => statusAnnouncementPoliteness(kind) === "assertive")).toEqual(["error"]);
  });
});
