import { describe, expect, it } from "vitest";

import {
  groupExpanded,
  toggledGroupKeys,
} from "../../src/renderer/src/components/sidebar/sidebarGroupToggles";
import { writeLanded } from "../../src/renderer/src/hooks/useSidebarGroupDrag";
import {
  autoscrollSpeed,
  groupDropPreview,
  groupDropRows,
  planGroupDrop,
  sameGroupPreview,
  type GroupDropRow,
} from "../../src/renderer/src/utils/sidebarGroupDrop";
import {
  applyGroupPreview,
  gatherGroupedThreads,
  groupBlockKey,
  groupStartsCollapsed,
  groupUrgentStatus,
  listedGroups,
  sectionEntries,
  type SidebarGroupBlock,
  type SidebarSectionEntry,
} from "../../src/renderer/src/utils/sidebarGroups";
import {
  belongsInWorkingShelf,
  groupWorkThreads,
  sidebarThreadView,
  sortSidebarThreadViews,
  type SidebarThreadView,
  type SidebarWorkSection,
} from "../../src/renderer/src/utils/sidebarModel";
import type { Conversation } from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

const NOW = new Date(2026, 6, 22, 12).getTime();
const TODAY = new Date(2026, 6, 22, 9).toISOString();
const YESTERDAY = new Date(2026, 6, 21, 9).toISOString();
const LAST_WEEK = new Date(2026, 6, 14, 9).toISOString();
const IOS = { id: "ios", name: "iOS release" };
const WEB = { id: "web", name: "Web" };

function chat(id: string, overrides: Partial<Conversation> = {}): Conversation {
  const providerId = overrides.providerId ?? "codex";
  return {
    id,
    projectId: "project",
    title: id,
    providerId,
    model: "",
    reasoningEffort: "",
    interactionMode: "build",
    accessMode: "supervised",
    status: "idle",
    attentionKind: null,
    branch: null,
    worktreePath: null,
    providerSessionId: null,
    archivedAt: null,
    settledAt: null,
    completedAt: null,
    lastViewedAt: TODAY,
    createdAt: TODAY,
    updatedAt: TODAY,
    ...overrides,
    modelSelection: providerNativeModelSelection({ providerId }),
    continuationIdentity: null,
  };
}

function member(id: string, group: { id: string; name: string }, order: number, overrides: Partial<Conversation> = {}): Conversation {
  return chat(id, { ...overrides, group: { ...group, order } });
}

function views(conversations: readonly Conversation[]): SidebarThreadView[] {
  return sortSidebarThreadViews(conversations.map((conversation) => sidebarThreadView(conversation, null)));
}

function outline(entries: readonly SidebarSectionEntry[]): string[] {
  return entries.map((entry) => (
    entry.kind === "thread"
      ? entry.thread.conversation.id
      : `${entry.block.group.name}[${entry.block.members.map(({ conversation }) => conversation.id).join(",")}]`
  ));
}

function sectionIds(sections: readonly SidebarWorkSection[]): Record<string, string[]> {
  return Object.fromEntries(sections.map(({ id, threads }) => [id, threads.map(({ conversation }) => conversation.id)]));
}

describe("sidebar group placement", () => {
  it("leaves a section without groups in its ordinary order", () => {
    const threads = views([chat("a"), chat("b", { updatedAt: YESTERDAY })]);
    expect(outline(sectionEntries("recent", threads))).toEqual(["a", "b"]);
  });

  it("lists groups before ungrouped chats and orders members by their stored order", () => {
    const threads = views([
      chat("single-new", { updatedAt: new Date(2026, 6, 22, 11).toISOString() }),
      member("ios-b", IOS, 2, { updatedAt: new Date(2026, 6, 22, 10).toISOString() }),
      member("ios-a", IOS, 1, { updatedAt: new Date(2026, 6, 22, 8).toISOString() }),
      member("web-a", WEB, 1, { updatedAt: new Date(2026, 6, 22, 10, 30).toISOString() }),
      chat("single-old", { updatedAt: new Date(2026, 6, 22, 7).toISOString() }),
    ]);
    expect(outline(sectionEntries("recent", threads))).toEqual([
      "Web[web-a]",
      "iOS release[ios-a,ios-b]",
      "single-new",
      "single-old",
    ]);
  });

  it("breaks equal order keys by creation time and then id", () => {
    const threads = views([
      member("later", IOS, 1, { createdAt: new Date(2026, 6, 22, 10).toISOString() }),
      member("b", IOS, 1),
      member("a", IOS, 1),
    ]);
    expect(outline(sectionEntries("recent", threads))).toEqual(["iOS release[a,b,later]"]);
  });

  it("keeps Inertia's needs-you and pinned tiers, with groups first inside each tier", () => {
    const threads = views([
      chat("needs-approval", { status: "needs-input", attentionKind: "approval" }),
      chat("pinned-single", { pinnedAt: TODAY }),
      member("ios-a", IOS, 1),
      member("web-a", WEB, 1, { pinnedAt: TODAY, updatedAt: YESTERDAY }),
      member("web-b", WEB, 2),
      chat("ordinary"),
    ]);
    expect(outline(sectionEntries("recent", threads))).toEqual([
      "needs-approval",
      "Web[web-a,web-b]",
      "pinned-single",
      "iOS release[ios-a]",
      "ordinary",
    ]);
  });

  it("raises a group whose member needs the user above pinned chats", () => {
    const threads = views([
      chat("pinned-single", { pinnedAt: TODAY }),
      member("ios-a", IOS, 1),
      member("ios-b", IOS, 2, { status: "failed" }),
    ]);
    expect(outline(sectionEntries("recent", threads))).toEqual(["iOS release[ios-a,ios-b]", "pinned-single"]);
  });

  it("counts only listed members and marks a group whose members continue past the page", () => {
    const settled = views(["s1", "s2", "s3"].map((id, index) => member(id, IOS, index + 1, {
      settledAt: TODAY,
      updatedAt: new Date(2026, 6, 22, 11 - index).toISOString(),
    })));
    const [entry] = sectionEntries("done", settled.slice(0, 2), settled);
    expect(entry).toMatchObject({ kind: "group", block: { key: "done:ios", more: true } });
    expect((entry as { block: SidebarGroupBlock }).block.members).toHaveLength(2);
    const [whole] = sectionEntries("done", settled, settled);
    expect(whole).toMatchObject({ block: { more: false } });
  });

  it("reports only what differs between the listed members", () => {
    const block = (conversations: Conversation[]): SidebarGroupBlock["differs"] => (
      (sectionEntries("recent", views(conversations))[0] as { block: SidebarGroupBlock }).block.differs
    );
    expect(block([member("a", IOS, 1), member("b", IOS, 2)])).toEqual({ project: false, branch: false, provider: false });
    expect(block([member("a", IOS, 1, { branch: "main" }), member("b", IOS, 2, { branch: "fix" })]))
      .toEqual({ project: false, branch: true, provider: false });
    expect(block([member("a", IOS, 1), member("b", IOS, 2, { worktreePath: "/tmp/w" })]))
      .toEqual({ project: false, branch: true, provider: false });
    expect(block([member("a", IOS, 1), member("b", IOS, 2, { projectId: "other", providerId: "claude" })]))
      .toEqual({ project: true, branch: false, provider: true });
    expect(block([member("solo", IOS, 1, { branch: "main" })])).toEqual({ project: false, branch: false, provider: false });
  });

  it("keys a heading by area so its collapse state survives a move between time sections", () => {
    expect(groupBlockKey("recent", "ios")).toBe("ios");
    expect(groupBlockKey("earlier", "ios")).toBe("ios");
    expect(groupBlockKey("no-project", "ios")).toBe("no-project:ios");
    expect(groupBlockKey("done", "ios")).toBe("done:ios");
    expect(groupBlockKey("snoozed", "ios")).toBe("snoozed:ios");
    expect(groupStartsCollapsed("recent")).toBe(false);
    expect(groupStartsCollapsed("no-project")).toBe(false);
    expect(groupStartsCollapsed("done")).toBe(true);
    expect(groupStartsCollapsed("no-project-snoozed")).toBe(true);
  });
});

describe("sidebar group sections", () => {
  const conversations = [
    member("today", IOS, 2),
    member("yesterday", IOS, 1, { updatedAt: YESTERDAY }),
    member("old", IOS, 3, { updatedAt: LAST_WEEK }),
    member("old-web", WEB, 1, { updatedAt: LAST_WEEK }),
    member("settled", IOS, 4, { settledAt: TODAY }),
    member("snoozed", IOS, 5, { snoozedUntil: new Date(NOW + 3_600_000).toISOString() }),
    chat("plain-old", { updatedAt: LAST_WEEK }),
  ];

  it("gathers a group's open members in the section of its highest member", () => {
    const sections = gatherGroupedThreads(groupWorkThreads(views(conversations), NOW));
    expect(sectionIds(sections)).toEqual({
      recent: ["today", "yesterday", "old"],
      yesterday: [],
      earlier: ["old-web", "plain-old"],
      done: ["settled"],
      snoozed: ["snoozed"],
    });
    const recent = sections.find(({ id }) => id === "recent")!;
    expect(outline(sectionEntries("recent", recent.threads))).toEqual(["iOS release[yesterday,today,old]"]);
  });

  it("returns the same sections when no member has to move", () => {
    const sections = groupWorkThreads(views([member("a", IOS, 1), member("b", IOS, 2), chat("c", { updatedAt: LAST_WEEK })]), NOW);
    expect(gatherGroupedThreads(sections)).toBe(sections);
  });

  it("keeps chats without a project in their own area", () => {
    const sections = gatherGroupedThreads(groupWorkThreads(
      views([member("in-project", IOS, 1, { updatedAt: LAST_WEEK }), member("scratch", IOS, 2, { projectId: "scratch" })]),
      NOW,
      new Set(["scratch"]),
    ));
    expect(sectionIds(sections)).toMatchObject({ earlier: ["in-project"], "no-project": ["scratch"] });
  });

  it("keeps a working member of a group in the list instead of the Working shelf", () => {
    const working = sidebarThreadView(member("busy", IOS, 1, { status: "running" }), null);
    const loose = sidebarThreadView(chat("loose", { status: "running" }), null);
    expect(belongsInWorkingShelf(working)).toBe(false);
    expect(belongsInWorkingShelf(loose)).toBe(true);
    const sections = groupWorkThreads([working, loose], NOW, new Set(), { workingShelf: true });
    expect(sectionIds(sections)).toMatchObject({ recent: ["busy"], working: ["loose"] });
  });

  it("names the most urgent state of a group's members", () => {
    const status = (conversations: Conversation[]) => groupUrgentStatus(views(conversations));
    expect(status([member("a", IOS, 1)])).toBeNull();
    expect(status([member("a", IOS, 1, { status: "running" }), member("b", IOS, 2, { status: "failed" })])).toBe("failed");
    expect(status([
      member("a", IOS, 1, { status: "failed" }),
      member("b", IOS, 2, { status: "needs-input", attentionKind: "approval" }),
    ])).toBe("approval");
    expect(status([member("a", IOS, 1, { completedAt: TODAY, lastViewedAt: YESTERDAY })])).toBe("completed");
  });

  it("lists each group once with its member count and whether any member is open", () => {
    expect(listedGroups([
      member("a", WEB, 1),
      member("b", IOS, 1, { settledAt: TODAY }),
      member("c", IOS, 2, { settledAt: TODAY }),
      member("d", { id: "gone", name: "Archived" }, 1, { archivedAt: TODAY }),
      chat("plain"),
    ])).toEqual([
      { id: "ios", name: "iOS release", memberCount: 2, open: false },
      { id: "web", name: "Web", memberCount: 1, open: true },
    ]);
  });
});

describe("sidebar group preview", () => {
  const threads = views([member("a", IOS, 1), member("b", IOS, 2), member("c", IOS, 3), chat("loose")]);
  const order = (preview: Parameters<typeof applyGroupPreview>[1]) => outline(sectionEntries("recent", applyGroupPreview(threads, preview)));

  it("places a joining chat before the named member or at the end", () => {
    expect(order({ conversationId: "loose", group: IOS, beforeConversationId: "b" })).toEqual(["iOS release[a,loose,b,c]"]);
    expect(order({ conversationId: "loose", group: IOS, beforeConversationId: null })).toEqual(["iOS release[a,b,c,loose]"]);
    expect(order({ conversationId: "loose", group: IOS, beforeConversationId: "missing" })).toEqual(["iOS release[a,b,c,loose]"]);
  });

  it("moves a member inside its group", () => {
    expect(order({ conversationId: "c", group: IOS, beforeConversationId: "a" })).toEqual(["iOS release[c,a,b]", "loose"]);
    expect(order({ conversationId: "a", group: IOS, beforeConversationId: null })).toEqual(["iOS release[b,c,a]", "loose"]);
  });

  it("takes a member out, and ends the group when its last member leaves", () => {
    expect(order({ conversationId: "b", group: null, beforeConversationId: null })).toEqual(["iOS release[a,c]", "b", "loose"]);
    const solo = views([member("only", WEB, 1), chat("loose")]);
    expect(outline(sectionEntries("recent", applyGroupPreview(solo, { conversationId: "only", group: null, beforeConversationId: null }))))
      .toEqual(["loose", "only"]);
  });

  it("starts a group for a chat that joins an id no chat carries yet", () => {
    expect(order({ conversationId: "loose", group: WEB, beforeConversationId: null })).toEqual(["iOS release[a,b,c]", "Web[loose]"]);
  });

  it("returns the same threads without a preview or for an unknown chat", () => {
    expect(applyGroupPreview(threads, null)).toBe(threads);
    expect(applyGroupPreview(threads, { conversationId: "missing", group: IOS, beforeConversationId: null })).toBe(threads);
    expect(applyGroupPreview(threads, { conversationId: "loose", group: null, beforeConversationId: null })).toBe(threads);
  });
});

describe("sidebar group collapse state", () => {
  it("stores only headings that differ from their starting state", () => {
    expect(toggledGroupKeys([], "ios")).toEqual(["ios"]);
    expect(toggledGroupKeys(["ios", "web"], "ios")).toEqual(["web"]);
    expect(groupExpanded(new Set(), "ios", false)).toBe(true);
    expect(groupExpanded(new Set(["ios"]), "ios", false)).toBe(false);
    expect(groupExpanded(new Set(), "done:ios", true)).toBe(false);
    expect(groupExpanded(new Set(["done:ios"]), "done:ios", true)).toBe(true);
  });

  it("keeps the 200 most recent headings", () => {
    const keys = Array.from({ length: 200 }, (_, index) => `g${index}`);
    const next = toggledGroupKeys(keys, "new");
    expect(next).toHaveLength(200);
    expect(next[0]).toBe("g1");
    expect(next.at(-1)).toBe("new");
  });
});

describe("sidebar group drop planning", () => {
  const rows: GroupDropRow[] = [
    { kind: "heading", start: 0, size: 32, group: IOS, expanded: true },
    { kind: "member", start: 32, size: 58, group: IOS, conversationId: "a" },
    { kind: "member", start: 90, size: 58, group: IOS, conversationId: "b" },
    { kind: "member", start: 148, size: 58, group: IOS, conversationId: "c" },
    { kind: "heading", start: 206, size: 32, group: WEB, expanded: false },
    { kind: "other", start: 238, size: 58 },
    { kind: "other", start: 296, size: 58 },
  ];
  const join = (group: { id: string; name: string }, beforeConversationId: string | null) => ({ kind: "join", group, beforeConversationId });

  it("joins at the slot the pointer is over", () => {
    expect(planGroupDrop(rows, 10, "x")).toEqual(join(IOS, "a"));
    expect(planGroupDrop(rows, 40, "x")).toEqual(join(IOS, "a"));
    expect(planGroupDrop(rows, 70, "x")).toEqual(join(IOS, "b"));
    expect(planGroupDrop(rows, 130, "x")).toEqual(join(IOS, "c"));
    expect(planGroupDrop(rows, 200, "x")).toEqual(join(IOS, null));
  });

  it("appends to a collapsed group from its heading", () => {
    expect(planGroupDrop(rows, 220, "x")).toEqual(join(WEB, null));
  });

  it("reports the area outside every group", () => {
    expect(planGroupDrop(rows, 250, "x")).toEqual({ kind: "outside" });
    expect(planGroupDrop(rows, 1_000, "x")).toEqual({ kind: "outside" });
    expect(planGroupDrop([], 10, "x")).toEqual({ kind: "outside" });
  });

  it("keeps the plan while the pointer rests on the dragged chat's own gap", () => {
    for (const y of [91, 119, 147]) expect(planGroupDrop(rows, y, "b")).toEqual(join(IOS, "c"));
    expect(planGroupDrop(rows, 60, "b")).toEqual(join(IOS, "a"));
    expect(planGroupDrop(rows, 62, "b")).toEqual(join(IOS, "c"));
    expect(planGroupDrop(rows, 190, "b")).toEqual(join(IOS, null));
  });

  it("builds drop rows from open groups only and folds a watcher into its member", () => {
    const block = (sectionId: SidebarGroupBlock["sectionId"], group: { id: string; name: string }): SidebarGroupBlock => ({
      key: groupBlockKey(sectionId, group.id),
      group,
      sectionId,
      members: [],
      more: false,
      differs: { project: false, branch: false, provider: false },
    });
    const open = block("recent", IOS);
    const parked = block("done", WEB);
    const items = [
      { kind: "group", block: open, expanded: true },
      { kind: "thread", conversation: { id: "a" }, member: { block: open } },
      { kind: "watcher", conversation: { id: "a-watcher" }, member: { block: open } },
      { kind: "thread", conversation: { id: "loose" } },
      { kind: "section" },
      { kind: "group", block: parked, expanded: true },
      { kind: "thread", conversation: { id: "s" }, member: { block: parked } },
    ];
    const sizes = [32, 58, 36, 58, 36, 32, 58];
    const offsets = sizes.map((_, index) => sizes.slice(0, index).reduce((total, size) => total + size, 0));
    expect(groupDropRows(items, offsets, (index) => sizes[index]!)).toEqual([
      { kind: "heading", start: 0, size: 32, group: IOS, expanded: true },
      { kind: "member", start: 32, size: 94, group: IOS, conversationId: "a" },
      { kind: "other", start: 126, size: 58 },
      { kind: "other", start: 184, size: 36 },
      { kind: "other", start: 220, size: 32 },
      { kind: "other", start: 252, size: 58 },
    ]);
  });

  it("turns a drop target into the change it would make", () => {
    expect(groupDropPreview({ kind: "join", group: IOS, beforeConversationId: "a" }, { id: "x" }))
      .toEqual({ conversationId: "x", group: IOS, beforeConversationId: "a" });
    expect(groupDropPreview({ kind: "outside" }, { id: "x", group: IOS }))
      .toEqual({ conversationId: "x", group: null, beforeConversationId: null });
    expect(groupDropPreview({ kind: "outside" }, { id: "x" })).toBeNull();
    expect(groupDropPreview({ kind: "outside" }, { id: "x", group: null })).toBeNull();
  });

  it("compares previews by chat, group and slot", () => {
    const preview = { conversationId: "x", group: IOS, beforeConversationId: "a" };
    expect(sameGroupPreview(preview, { ...preview, group: { ...IOS } })).toBe(true);
    expect(sameGroupPreview(preview, { ...preview, beforeConversationId: null })).toBe(false);
    expect(sameGroupPreview(preview, { ...preview, group: null })).toBe(false);
    expect(sameGroupPreview(preview, null)).toBe(false);
    expect(sameGroupPreview(null, null)).toBe(true);
  });

  it("scrolls faster the closer the pointer is to an edge, and never in a short list", () => {
    expect(autoscrollSpeed(300, 100, 700)).toBe(0);
    expect(autoscrollSpeed(139, 100, 700)).toBe(-1);
    expect(autoscrollSpeed(100, 100, 700)).toBe(-14);
    expect(autoscrollSpeed(60, 100, 700)).toBe(-14);
    expect(autoscrollSpeed(680, 100, 700)).toBe(7);
    expect(autoscrollSpeed(700, 100, 700)).toBe(14);
    expect(autoscrollSpeed(105, 100, 170)).toBe(0);
  });

  it("holds the dropped position until the stored group shows the change", () => {
    const joined = { conversationId: "x", preview: { conversationId: "x", group: IOS, beforeConversationId: null }, orderAtDrop: null };
    expect(writeLanded(joined, chat("x"))).toBe(false);
    expect(writeLanded(joined, member("x", WEB, 1))).toBe(false);
    expect(writeLanded(joined, member("x", IOS, 4))).toBe(true);
    expect(writeLanded(joined, undefined)).toBe(true);
    const moved = { ...joined, orderAtDrop: 2 };
    expect(writeLanded(moved, member("x", IOS, 2))).toBe(false);
    expect(writeLanded(moved, member("x", IOS, 0.5))).toBe(true);
    const left = { conversationId: "x", preview: { conversationId: "x", group: null, beforeConversationId: null }, orderAtDrop: null };
    expect(writeLanded(left, member("x", IOS, 2))).toBe(false);
    expect(writeLanded(left, chat("x"))).toBe(true);
  });
});
