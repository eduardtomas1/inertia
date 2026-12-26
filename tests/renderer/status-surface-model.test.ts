import { describe, expect, it } from "vitest";

import {
  orderStatusEntries,
  resolveStatusSurface,
  STATUS_KIND_PRIORITY,
  statusAnnouncementPoliteness,
  statusAnnouncements,
  statusKindIsAmbient,
  statusPinHolds,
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

  it("orders by kind first, then by arrival", () => {
    const ordered = orderStatusEntries([
      entry("limit", "limit", 1),
      entry("question", "question", 2),
      entry("approval-late", "approval", 9),
      entry("approval-early", "approval", 3),
      entry("b", "notice", 5),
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
      pin: null,
      focused: false,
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
      pin: null,
      focused: false,
    });
    expect(state.activeId).toBe("uploading");
    expect(state.total).toBe(1);
  });

  it("is empty when nothing is registered", () => {
    expect(resolveStatusSurface({ entries: [], previousActiveId: "gone", pin: { id: "gone", after: 4 }, focused: true })).toEqual({
      ordered: [],
      activeId: null,
      position: 0,
      total: 0,
    });
  });

  it("lets a more urgent arrival take over only while focus is outside the surface", () => {
    const entries = [entry("question", "question", 1), entry("approval", "approval", 2)];
    expect(resolveStatusSurface({ entries, previousActiveId: "question", pin: null, focused: false }).activeId)
      .toBe("approval");
    const focused = resolveStatusSurface({ entries, previousActiveId: "question", pin: null, focused: true });
    expect(focused.activeId).toBe("question");
    expect(focused.position).toBe(2);
    expect(focused.total).toBe(2);
  });

  it("moves on when the focused or chosen item is resolved", () => {
    const entries = [entry("limit", "limit", 1)];
    expect(resolveStatusSurface({ entries, previousActiveId: "question", pin: null, focused: true }).activeId)
      .toBe("limit");
    expect(resolveStatusSurface({ entries, previousActiveId: "limit", pin: { id: "question", after: 1 }, focused: false }).activeId)
      .toBe("limit");
  });

  it("keeps the item the person chose in front of more urgent ones that were already there", () => {
    const state = resolveStatusSurface({
      entries: [entry("approval", "approval", 1), entry("limit", "limit", 2)],
      previousActiveId: "approval",
      pin: { id: "limit", after: 2 },
      focused: false,
    });
    expect(state.activeId).toBe("limit");
    expect(state.position).toBe(2);
  });

  it("ends the person's choice when something more urgent arrives after it", () => {
    const pin = { id: "limit", after: 2 };
    const waiting = [entry("approval", "approval", 1), entry("limit", "limit", 2)];
    expect(statusPinHolds(waiting, pin)).toBe(true);

    const lessUrgent = [...waiting, entry("notice", "notice", 3)];
    expect(statusPinHolds(lessUrgent, pin)).toBe(true);
    const sameRank = [...waiting, entry("limit-two", "limit", 3)];
    expect(statusPinHolds(sameRank, pin)).toBe(true);

    const moreUrgent = [...waiting, entry("error", "error", 3)];
    expect(statusPinHolds(moreUrgent, pin)).toBe(false);
    expect(resolveStatusSurface({ entries: moreUrgent, previousActiveId: "limit", pin, focused: false }).activeId).toBe("error");
    expect(resolveStatusSurface({ entries: moreUrgent, previousActiveId: "limit", pin, focused: true }).activeId).toBe("limit");
    expect(statusPinHolds(waiting, null)).toBe(false);
    expect(statusPinHolds(waiting, { id: "gone", after: 9 })).toBe(false);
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

  it("announces everything that needs the person, shown or not, in the order it arrived", () => {
    const entries = [
      entry("approval", "approval", 3),
      entry("question", "question", 1),
      entry("error", "error", 4),
      entry("working", "working", 2),
    ];
    const state = resolveStatusSurface({ entries, previousActiveId: "question", pin: null, focused: true });
    expect(state.activeId).toBe("question");
    expect(statusAnnouncements({ entries, state, steppedId: null })).toEqual({
      polite: [{ key: "question:1", text: "question" }, { key: "approval:3", text: "approval" }],
      assertive: [{ key: "error:4", text: "error" }],
    });
  });

  it("announces an ambient state only while it is the one shown", () => {
    const entries = [entry("working", "working", 1), entry("uploading", "activity", 2)];
    const state = resolveStatusSurface({ entries, previousActiveId: null, pin: null, focused: false });
    expect(statusAnnouncements({ entries, state, steppedId: null })).toEqual({
      polite: [{ key: "uploading:2", text: "uploading" }],
      assertive: [],
    });
  });

  it("says which item is shown, and where it is in the list, after the person steps to it", () => {
    const entries = [entry("approval", "approval", 1), entry("error", "error", 2)];
    const state = resolveStatusSurface({ entries, previousActiveId: "error", pin: { id: "approval", after: 2 }, focused: false });
    const spoken = statusAnnouncements({ entries, state, steppedId: "approval" });
    expect(spoken.polite).toEqual([
      { key: "approval:1", text: "approval" },
      { key: "shown:approval", text: "Item 2 of 2. approval" },
    ]);
    expect(spoken.assertive).toEqual([{ key: "error:2", text: "error" }]);
    expect(statusAnnouncements({ entries, state, steppedId: "error" }).polite).toEqual([{ key: "approval:1", text: "approval" }]);
  });
});
