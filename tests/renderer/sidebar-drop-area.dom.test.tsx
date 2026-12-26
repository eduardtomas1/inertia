import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { toggleSidebarGroup } from "../../src/renderer/src/components/sidebar/sidebarGroupToggles";
import {
  WORK_GROUP_HEIGHT,
  WORK_ROW_COMPACT_HEIGHT,
  WORK_ROW_HEIGHT,
  WORK_SECTION_HEIGHT,
} from "../../src/renderer/src/hooks/useSidebarWorkIndex";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import type { ConversationShell } from "../../src/shared/contracts";
import type { WatcherLinkView } from "../../src/shared/watcher";
import { conversation, project, renderSidebar, snapshot } from "./sidebar-work-fixtures";
import { link } from "./watcher-fixtures";

const LAUNCH = { id: "launch", name: "Launch" };
const AUTH = { id: "auth", name: "Auth" };
const NOW = Date.now();
const UNREAD = { markedUnreadAt: new Date(NOW).toISOString() };
const WATCHER_HEIGHT = 30;
const SHOW_MORE_HEIGHT = 30;
const STEP = 7;

type Group = typeof LAUNCH;

function chat(id: string, minutesAgo: number, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return conversation(id, `Chat ${id}`, new Date(NOW - minutesAgo * 60_000), overrides);
}

function members(group: Group, minutesAgo: number, ...ids: string[]): ConversationShell[] {
  return ids.map((id, index) => chat(id, minutesAgo, { group: { ...group, order: index + 1 } }));
}

function loose(minutesAgo: number, ...ids: string[]): ConversationShell[] {
  return ids.map((id, index) => chat(id, minutesAgo + index));
}

interface Options {
  compact?: boolean;
  folded?: readonly Group[];
  watchers?: WatcherLinkView[];
}

const foldedGroups: Group[] = [];

function renderDropList(conversations: ConversationShell[], { compact = false, folded = [], watchers }: Options = {}) {
  const sent: CommandWithoutId[] = [];
  const base = snapshot(conversations);
  const view = renderSidebar(conversations, undefined, [], {
    platform: "linux",
    groupRun: (_key, command) => {
      sent.push(command);
      return new Promise(() => undefined);
    },
  });
  view.rerenderSnapshot({
    ...base,
    settings: { ...base.settings, compactSidebar: compact },
    ...(watchers ? { watchers } : {}),
  });
  act(() => {
    for (const group of folded) {
      toggleSidebarGroup(group.id);
      foldedGroups.push(group);
    }
  });
  const list = document.querySelector<HTMLElement>(".project-list")!;
  vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 276, 4_000));
  return { sent, list, rowHeight: compact ? WORK_ROW_COMPACT_HEIGHT : WORK_ROW_HEIGHT };
}

interface DrawnRow {
  id: string;
  start: number;
  end: number;
  group: { id: string; expanded: boolean } | null;
}

function drawnRows(rowHeight: number): DrawnRow[] {
  let top = 0;
  let group: DrawnRow["group"] = null;
  return [...document.querySelectorAll<HTMLElement>(".work-index-static-item, .work-index-virtual-item")].map((node) => {
    const focus = node.querySelector<HTMLElement>("[data-work-focus-id]");
    const id = node.querySelector("[data-work-drag-gap]") ? "gap" : focus?.dataset.workFocusId ?? "section";
    const heading = node.querySelector(".work-group-heading [aria-expanded]");
    if (heading) group = { id: id.replace("group:", ""), expanded: heading.getAttribute("aria-expanded") === "true" };
    else if (!node.querySelector(".work-group-member")) group = null;
    const height = heading
      ? WORK_GROUP_HEIGHT
      : node.querySelector("[data-work-section-heading]")
        ? WORK_SECTION_HEIGHT
        : id.startsWith("show-more:")
          ? SHOW_MORE_HEIGHT
          : id.startsWith("watcher:") ? WATCHER_HEIGHT : rowHeight;
    const placed = /translateY\((\d+)px\)/u.exec(node.style.transform);
    const start = placed ? Number(placed[1]) : top;
    top = start + height;
    return { id, start, end: top, group };
  });
}

function planned(rowHeight: number): { target: string; rows: DrawnRow[] } {
  const rows = drawnRows(rowHeight);
  const folded = document.querySelector<HTMLElement>(".work-group-heading.is-drop-target [data-work-focus-id]");
  if (folded) return { target: folded.dataset.workFocusId!.replace("group:", ""), rows };
  return { target: rows.find(({ id }) => id === "gap")?.group?.id ?? "outside", rows };
}

function pointed(rows: readonly DrawnRow[], y: number): string {
  return rows.find(({ start, end }) => y >= start && y < end)?.group?.id ?? "outside";
}

function row(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`.project-list [data-work-focus-id="thread:${id}"]`)!;
}

function move(y: number): void {
  fireEvent.pointerMove(document, { pointerId: 1, buttons: 1, clientX: 60, clientY: y });
}

function pickUp(ids: readonly string[], y: number): void {
  if (ids.length > 1) for (const id of ids) fireEvent.click(row(id), { ctrlKey: true });
  fireEvent.pointerDown(row(ids[0]!), { button: 0, buttons: 1, pointerId: 1, clientX: 60, clientY: y });
  move(y + 10);
}

async function release(y: number): Promise<void> {
  fireEvent.pointerUp(document, { pointerId: 1, buttons: 0, clientX: 60, clientY: y });
  await waitFor(() => expect(document.querySelector(".work-drag-lift")).toBeNull());
}

function groupArea(rows: readonly DrawnRow[], group: Group): { start: number; end: number } {
  const area = rows.filter((item) => item.group?.id === group.id);
  return { start: area[0]!.start, end: area.at(-1)!.end };
}

function hold(y: number, rowHeight: number): string {
  const before = planned(rowHeight);
  const under = before.rows.find(({ start, end }) => y >= start && y < end)?.group;
  move(y);
  const first = planned(rowHeight);
  if (under?.expanded || before.target === "outside") expect([y, first.target]).toEqual([y, under?.id ?? "outside"]);
  expect([y, first.target]).toEqual([y, pointed(first.rows, y)]);
  move(y);
  move(y);
  expect(planned(rowHeight)).toEqual(first);
  return first.target;
}

function visits(targets: readonly string[]): string[] {
  return targets.filter((target, index) => target !== targets[index - 1]);
}

afterEach(async () => {
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.pointerUp(document, { pointerId: 1, buttons: 0, clientX: 60, clientY: 0 });
  await waitFor(() => expect(document.querySelector(".work-drag-lift")).toBeNull());
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  cleanup();
  vi.restoreAllMocks();
  for (const group of foldedGroups.splice(0)) toggleSidebarGroup(group.id);
  window.localStorage.clear();
});

const launch = members(LAUNCH, 1, "l1", "l2", "l3");
const auth = members(AUTH, 5, "a1", "a2");
const others = loose(10, "x1", "x2", "x3", "x4", "x5");
const above = ["u1", "u2", "u3"].map((id, index) => chat(id, index, UNREAD));

const ARRANGEMENTS: readonly { name: string; chats: ConversationShell[]; drag: string[]; options?: Options }[] = [
  { name: "one chat from below", chats: [...launch, ...others], drag: ["x2"] },
  { name: "three chats from below", chats: [...launch, ...others], drag: ["x2", "x3", "x5"] },
  { name: "one chat from above", chats: [...above, ...launch, ...others], drag: ["u2"] },
  { name: "three chats from above", chats: [...above, ...launch, ...others], drag: ["u1", "u2", "u3"] },
  { name: "chats from above and below", chats: [...above, ...launch, ...others], drag: ["x1", "u2", "x4"] },
  { name: "one chat out of its own group", chats: [...launch, ...others], drag: ["l2"] },
  { name: "chats out of their own group", chats: [...launch, ...others], drag: ["l1", "l3"] },
  { name: "a member together with chats around it", chats: [...above, ...launch, ...others], drag: ["l2", "u1", "x1"] },
  { name: "three chats into a group at the end of the list", chats: [...above, ...launch], drag: ["u1", "u2", "u3"] },
  { name: "one chat into a group at the end of the list", chats: [...above, ...launch], drag: ["u3"] },
  { name: "chats over two groups that touch", chats: [...launch, ...auth, ...others], drag: ["x1", "x2", "x3"] },
  { name: "one chat over two groups that touch", chats: [...launch, ...auth, ...others], drag: ["x4"] },
  { name: "members of one group over the group that touches it", chats: [...launch, ...auth, ...others], drag: ["l1", "l2", "l3"] },
  { name: "chats over a group above a folded one", chats: [...launch, ...auth, ...others], drag: ["x1", "x2", "x3"], options: { folded: [AUTH] } },
  { name: "members over a folded group below theirs", chats: [...launch, ...auth, ...others], drag: ["l1", "l2"], options: { folded: [AUTH] } },
  { name: "chats over a group below a folded one", chats: [...above, ...launch, ...auth, ...others], drag: ["u1", "u2"], options: { folded: [LAUNCH] } },
  { name: "compact rows", chats: [...above, ...launch, ...auth, ...others], drag: ["u1", "x2", "x3"], options: { compact: true } },
  {
    name: "chats and members with watchers",
    chats: [...launch, chat("w1", 1), ...others, chat("w2", 1)],
    drag: ["x2", "x4"],
    options: {
      watchers: [
        link({ id: "link-1", projectId: project.id, watchedConversationId: "l3", watcherConversationId: "w1" }),
        link({ id: "link-2", projectId: project.id, watchedConversationId: "x2", watcherConversationId: "w2" }),
      ],
    },
  },
  { name: "chats out of a list that shows more", chats: [...loose(0, ...Array.from({ length: 9 }, (_, index) => `n${index}`)), ...launch, ...others], drag: ["n1", "n4", "n7"] },
];

describe("the drop area of a chat group", () => {
  it.each(ARRANGEMENTS)("matches the list as drawn, holds still and is left once: $name", ({ chats, drag, options }) => {
    const { rowHeight } = renderDropList(chats, options);
    const resting = drawnRows(rowHeight);
    const total = resting.at(-1)!.end;
    const lifted = resting.find(({ id }) => id === `thread:${drag[0]}`)!;
    pickUp(drag, lifted.start + 8);

    const positions = Array.from({ length: Math.ceil((total + 60) / STEP) }, (_, index) => index * STEP + 1);
    for (const path of [positions, positions.toReversed()]) {
      const passed = visits(path.map((y) => hold(y, rowHeight))).filter((target) => target !== "outside");
      expect(passed.length).toBeGreaterThan(0);
      expect(passed).toEqual([...new Set(passed)]);
    }
    for (let index = 0; index < positions.length; index += 1) hold(positions[(index * 17) % positions.length]!, rowHeight);
  });

  it("keeps several chats in over every row of the enlarged group, and lets go one pixel past its last row", async () => {
    const { sent, rowHeight } = renderDropList([...launch, ...others]);
    const drag = ["x2", "x3", "x5"];
    const rest = groupArea(drawnRows(rowHeight), LAUNCH);
    pickUp(drag, rest.end + rowHeight + 8);
    expect(hold(rest.end - 1, rowHeight)).toBe(LAUNCH.id);

    const enlarged = groupArea(drawnRows(rowHeight), LAUNCH);
    expect(enlarged).toEqual({ start: rest.start, end: rest.end + 3 * rowHeight });
    expect(hold(enlarged.end - 1, rowHeight)).toBe(LAUNCH.id);
    expect(hold(enlarged.start, rowHeight)).toBe(LAUNCH.id);
    expect(drawnRows(rowHeight).findIndex(({ id }) => id === "gap")).toBe(2);
    expect(hold(enlarged.end - 1, rowHeight)).toBe(LAUNCH.id);
    expect(hold(enlarged.end, rowHeight)).toBe("outside");
    expect(groupArea(drawnRows(rowHeight), LAUNCH)).toEqual(rest);
    expect(hold(enlarged.end - 1, rowHeight)).toBe("outside");
    expect(hold(rest.end - 1, rowHeight)).toBe(LAUNCH.id);

    await release(rest.end - 1);
    expect(sent).toMatchObject([{ payload: { conversationIds: drag, change: { kind: "group", group: LAUNCH, beforeConversationId: null } } }]);
  });

  it("follows the same rule for one chat", async () => {
    const { sent, rowHeight } = renderDropList([...launch, ...others]);
    const rest = groupArea(drawnRows(rowHeight), LAUNCH);
    pickUp(["x2"], rest.end + rowHeight + 8);
    expect(hold(rest.start + 4, rowHeight)).toBe(LAUNCH.id);
    expect(hold(rest.end + rowHeight - 1, rowHeight)).toBe(LAUNCH.id);
    expect(hold(rest.end + rowHeight, rowHeight)).toBe("outside");
    await release(rest.end + rowHeight);
    expect(sent).toEqual([]);
  });

  it("passes from an enlarged group straight into the group under it", async () => {
    const { sent, rowHeight } = renderDropList([...launch, ...auth, ...others]);
    const rest = groupArea(drawnRows(rowHeight), LAUNCH);
    const drag = ["x1", "x2", "x3"];
    pickUp(drag, rest.end + WORK_GROUP_HEIGHT + 2 * rowHeight + 8);
    hold(rest.start + 4, rowHeight);
    const edge = groupArea(drawnRows(rowHeight), LAUNCH).end;
    expect(hold(edge - 1, rowHeight)).toBe(LAUNCH.id);
    expect(hold(edge, rowHeight)).toBe(AUTH.id);
    expect(hold(edge - 1, rowHeight)).toBe(AUTH.id);
    await release(edge - 1);
    expect(sent).toMatchObject([{ payload: { conversationIds: drag, change: { kind: "group", group: AUTH } } }]);
  });

  it("drops on a folded group where it is drawn once a member has left the group above it", async () => {
    const { sent, rowHeight } = renderDropList([...launch, ...auth, ...others], { folded: [AUTH] });
    const rest = groupArea(drawnRows(rowHeight), LAUNCH);
    pickUp(["l1", "l2"], rest.start + WORK_GROUP_HEIGHT + 8);
    expect(hold(rest.end + WORK_GROUP_HEIGHT + rowHeight, rowHeight)).toBe("outside");
    const folded = groupArea(drawnRows(rowHeight), AUTH);
    expect(folded.start).toBe(rest.end - 2 * rowHeight);
    expect(hold(folded.start + 6, rowHeight)).toBe(AUTH.id);
    await release(folded.start + 6);
    expect(sent).toMatchObject([{ payload: { conversationIds: ["l1", "l2"], change: { kind: "group", group: AUTH, beforeConversationId: null } } }]);
  });

  it("matches the drawn rows in a long, scrolled list", () => {
    const early = ["e1", "e2", "e3"].map((id) => chat(id, 0, UNREAD));
    const crowd = Array.from({ length: 70 }, (_, index) => chat(`n${index}`, 1 + index, UNREAD));
    const unreadLaunch = launch.map((item) => ({ ...item, ...UNREAD, updatedAt: new Date(NOW - 40 * 60_000).toISOString() }));
    const { list, rowHeight } = renderDropList([...early, ...crowd, ...unreadLaunch]);
    const stream = document.querySelector<HTMLElement>(".activity-thread-stream")!;
    expect(stream).toHaveAttribute("data-work-index-virtualized", "true");
    vi.mocked(list.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 276, 720));
    vi.spyOn(stream, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, -list.scrollTop, 276, 4_000));
    pickUp(["n0", "n1", "n2"], drawnRows(rowHeight).find(({ id }) => id === "thread:n0")!.start + 8);
    const scroll = (top: number): void => {
      list.scrollTop = top;
      fireEvent.scroll(list);
    };
    scroll(0);
    const at = (y: number): string => {
      move(y - list.scrollTop);
      const first = planned(rowHeight);
      expect(first.target).toBe(pointed(first.rows, y));
      move(y - list.scrollTop);
      expect(planned(rowHeight)).toEqual(first);
      return first.target;
    };
    let heading: DrawnRow | undefined;
    for (let top = 0; !heading && top < 4_000; top += 200) {
      scroll(top);
      heading = drawnRows(rowHeight).find(({ id }) => id === `group:${LAUNCH.id}`);
    }
    scroll(heading!.start - 260);
    expect(at(heading!.start + 10)).toBe(LAUNCH.id);
    const enlarged = groupArea(drawnRows(rowHeight), LAUNCH);
    expect(enlarged.end - enlarged.start).toBe(WORK_GROUP_HEIGHT + 6 * rowHeight);
    for (let y = enlarged.start; y < enlarged.end; y += STEP) expect(at(y)).toBe(LAUNCH.id);
    expect(at(enlarged.end - 1)).toBe(LAUNCH.id);
    expect(at(enlarged.end)).toBe("outside");
  });
});
