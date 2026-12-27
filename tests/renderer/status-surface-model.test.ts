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
      "approval",
      "secret",
      "question",
      "error",
      "limit",
      "silent",
      "route",
      "notice",
      "activity",
      "working",
      "routine",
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

  it.each(["approval", "secret", "question"] as const)("puts an %s in front of an error, whichever came first", (kind) => {
    for (const sequence of [1, 3]) {
      const entries = [entry("error", "error", 2), entry("request", kind, sequence)];
      const state = resolveStatusSurface({ entries, previousActiveId: "error", pin: null, focused: false });
      expect(state.activeId).toBe("request");
      expect(state.ordered.map(({ id }) => id)).toEqual(["request", "error"]);
    }
  });

  it("lets a new request take over from an error the person focused or stepped to", () => {
    const entries = [entry("approval-one", "approval", 1), entry("error", "error", 2), entry("approval-two", "approval", 3)];
    expect(resolveStatusSurface({ entries, previousActiveId: "error", pin: { id: "error", after: 2 }, focused: true }).activeId)
      .toBe("approval-one");
    expect(resolveStatusSurface({ entries, previousActiveId: "error", pin: { id: "error", after: 3 }, focused: true }).activeId)
      .toBe("error");
    expect(resolveStatusSurface({ entries: [entry("error", "error", 2)], previousActiveId: "approval-two", pin: null, focused: false }).activeId)
      .toBe("error");
  });

  it("keeps working in front of routine news and behind whatever needs the person", () => {
    const working = entry("working", "working", 1);
    const order = (...entries: StatusEntry[]): string[] => orderStatusEntries(entries).map(({ id }) => id);
    expect(order(entry("update", "routine", 2), working)).toEqual(["working", "update"]);
    for (const kind of ["connection", "error", "limit", "route", "notice"] as const) {
      expect(order(working, entry("other", kind, 2)), kind).toEqual(["other", "working"]);
    }
  });

  it("shows a silent turn unless a request, an error or a limit is waiting, even with focus on something less urgent", () => {
    const silent = entry("working", "silent", 5);
    for (const kind of ["route", "notice", "activity", "routine"] as const) {
      const entries = [entry("other", kind, 1), silent];
      expect(resolveStatusSurface({ entries, previousActiveId: "other", pin: null, focused: true }).activeId, kind).toBe("working");
      expect(resolveStatusSurface({ entries, previousActiveId: "other", pin: { id: "other", after: 4 }, focused: false }).activeId, kind).toBe("working");
    }
    for (const kind of ["approval", "secret", "question", "error", "limit"] as const) {
      expect(resolveStatusSurface({ entries: [silent, entry("other", kind, 6)], previousActiveId: "working", pin: null, focused: false }).activeId, kind)
        .toBe("other");
    }
  });

  it("hides ambient states behind a request and never counts them there", () => {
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
    expect(statusKindIsAmbient("silent")).toBe(true);
    expect(statusKindIsAmbient("activity")).toBe(true);
    expect(statusKindIsAmbient("question")).toBe(false);
  });

  it("shows activity before plain working and keeps both within reach", () => {
    const state = resolveStatusSurface({
      entries: [entry("working", "working", 1), entry("uploading", "activity", 2)],
      previousActiveId: null,
      pin: null,
      focused: false,
    });
    expect(state.activeId).toBe("uploading");
    expect(state.total).toBe(2);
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

    const moreUrgent = [entry("limit", "limit", 2), entry("error", "error", 3)];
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

  it("announces an ambient state the person steps to once, with its place in the list", () => {
    const entries = [entry("error", "error", 1), entry("working", "working", 2)];
    const state = resolveStatusSurface({ entries, previousActiveId: "error", pin: { id: "working", after: 2 }, focused: false });
    expect(statusAnnouncements({ entries, state, steppedId: "working" }).polite)
      .toEqual([{ key: "shown:working", text: "Item 2 of 2. working" }]);
  });

  it("says which item is shown, and where it is in the list, after the person steps to it", () => {
    const entries = [entry("approval", "approval", 1), entry("error", "error", 2)];
    const state = resolveStatusSurface({ entries, previousActiveId: "approval", pin: { id: "error", after: 2 }, focused: false });
    const spoken = statusAnnouncements({ entries, state, steppedId: "error" });
    expect(spoken.polite).toEqual([
      { key: "approval:1", text: "approval" },
      { key: "shown:error", text: "Item 2 of 2. error" },
    ]);
    expect(spoken.assertive).toEqual([{ key: "error:2", text: "error" }]);
    expect(statusAnnouncements({ entries, state, steppedId: "approval" }).polite).toEqual([{ key: "approval:1", text: "approval" }]);
  });
});
