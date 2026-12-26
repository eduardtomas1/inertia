import { describe, expect, it } from "vitest";

import { toggledGroupKeys } from "../../src/renderer/src/components/sidebar/sidebarGroupToggles";
import { writeLanded } from "../../src/renderer/src/hooks/useSidebarGroupDrag";
import {
  autoscrollSpeed,
  groupDropAreas,
  groupDropPreview,
  planGroupDrop,
  sameGroupPreview,
  type GroupDropArea,
} from "../../src/renderer/src/utils/sidebarGroupDrop";
import {
  applyGroupPreview,
  groupBlockKey,
  groupExpanded,
  groupStartsCollapsed,
  listedGroups,
  lookalikeDifferences,
  type SidebarGroupBlock,
  type SidebarGroupPreview,
  type SidebarSectionEntry,
} from "../../src/renderer/src/utils/sidebarGroups";
import {
  mostUrgentSignal,
  sidebarThreadView,
  sortSidebarThreadViews,
  type SidebarThreadView,
  type SidebarWorkSectionId,
} from "../../src/renderer/src/utils/sidebarModel";
import {
  groupWorkThreads,
  listWork,
  seatWork,
  type SidebarWorkSection,
} from "../../src/renderer/src/utils/sidebarSections";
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

function entriesOf(sections: readonly SidebarWorkSection[], sectionId: SidebarWorkSectionId): SidebarSectionEntry[] {
  return sections.find(({ id }) => id === sectionId)!.entries;
}

function listed(threads: readonly SidebarThreadView[], sectionId: SidebarWorkSectionId = "idle"): SidebarSectionEntry[] {
  return entriesOf(groupWorkThreads(threads, NOW), sectionId);
}

function outlines(sections: readonly SidebarWorkSection[]): Record<string, string[]> {
  return Object.fromEntries(sections.filter(({ entries }) => entries.length > 0).map(({ id, entries }) => [id, outline(entries)]));
}

function previewed(threads: readonly SidebarThreadView[], preview: SidebarGroupPreview | null): SidebarWorkSection[] {
  return listWork(seatWork(threads, NOW), applyGroupPreview(threads, preview), NOW);
}

function sectionIds(sections: readonly SidebarWorkSection[]): Record<string, string[]> {
  return Object.fromEntries(sections.map(({ id, threads }) => [id, threads.map(({ conversation }) => conversation.id)]));
}

describe("sidebar group placement", () => {
  it("leaves a section without groups in its ordinary order", () => {
    const threads = views([chat("a"), chat("b", { updatedAt: YESTERDAY })]);
    expect(outline(listed(threads))).toEqual(["a", "b"]);
  });

  it("lists groups before ungrouped chats and orders members by their stored order", () => {
    const threads = views([
      chat("single-new", { updatedAt: new Date(2026, 6, 22, 11).toISOString() }),
      member("ios-b", IOS, 2, { updatedAt: new Date(2026, 6, 22, 10).toISOString() }),
      member("ios-a", IOS, 1, { updatedAt: new Date(2026, 6, 22, 8).toISOString() }),
      member("web-a", WEB, 1, { updatedAt: new Date(2026, 6, 22, 10, 30).toISOString() }),
      chat("single-old", { updatedAt: new Date(2026, 6, 22, 7).toISOString() }),
    ]);
    expect(outline(listed(threads))).toEqual([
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
    expect(outline(listed(threads))).toEqual(["iOS release[a,b,later]"]);
  });

  it("keeps pinned chats first, with groups first inside each tier", () => {
    const threads = views([
      chat("needs-approval", { status: "needs-input", attentionKind: "approval" }),
      chat("pinned-single", { pinnedAt: TODAY }),
      member("ios-a", IOS, 1),
      member("web-a", WEB, 1, { pinnedAt: TODAY, updatedAt: YESTERDAY }),
      member("web-b", WEB, 2),
      chat("ordinary"),
    ]);
    expect(outlines(groupWorkThreads(threads, NOW))).toEqual({
      "needs-you": ["needs-approval"],
      idle: ["Web[web-a,web-b]", "pinned-single", "iOS release[ios-a]", "ordinary"],
    });
  });

  it("lists a group whose member needs the user under Needs you with every member", () => {
    const threads = views([
      chat("pinned-single", { pinnedAt: TODAY }),
      member("ios-a", IOS, 1),
      member("ios-b", IOS, 2, { status: "failed" }),
    ]);
    expect(outlines(groupWorkThreads(threads, NOW))).toEqual({
      "needs-you": ["iOS release[ios-a,ios-b]"],
      idle: ["pinned-single"],
    });
  });

  it("keys a settled group apart from its open block and keeps every member", () => {
    const settled = views(["s1", "s2", "s3"].map((id, index) => member(id, IOS, index + 1, {
      settledAt: TODAY,
      updatedAt: new Date(2026, 6, 22, 11 - index).toISOString(),
    })));
    const [entry] = listed(settled, "done");
    expect(entry).toMatchObject({ kind: "group", block: { key: "done:ios" } });
    expect((entry as { block: SidebarGroupBlock }).block.members).toHaveLength(3);
  });

  it("reports only what differs between the listed members", () => {
    const block = (conversations: Conversation[]): SidebarGroupBlock["differs"] => (
      (listed(views(conversations))[0] as { block: SidebarGroupBlock }).block.differs
    );
    expect(block([member("a", IOS, 1), member("b", IOS, 2)])).toEqual({ branch: false, provider: false });
    expect(block([member("a", IOS, 1, { branch: "main" }), member("b", IOS, 2, { branch: "fix" })]))
      .toEqual({ branch: true, provider: false });
    expect(block([member("a", IOS, 1), member("b", IOS, 2, { worktreePath: "/tmp/w" })]))
      .toEqual({ branch: true, provider: false });
    expect(block([member("a", IOS, 1), member("b", IOS, 2, { projectId: "other", providerId: "claude" })]))
      .toEqual({ branch: false, provider: true });
    expect(block([member("solo", IOS, 1, { branch: "main" })])).toEqual({ branch: false, provider: false });
  });

  it("keys a heading by area so its collapse state survives a move between status sections", () => {
    expect(groupBlockKey("needs-you", "ios")).toBe("ios");
    expect(groupBlockKey("idle", "ios")).toBe("ios");
    expect(groupBlockKey("working", "ios")).toBe("ios");
    expect(groupBlockKey("done", "ios")).toBe("done:ios");
    expect(groupBlockKey("snoozed", "ios")).toBe("snoozed:ios");
    expect(groupStartsCollapsed("needs-you")).toBe(false);
    expect(groupStartsCollapsed("idle")).toBe(false);
    expect(groupStartsCollapsed("done")).toBe(true);
    expect(groupStartsCollapsed("snoozed")).toBe(true);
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

  it("lists a group's open members together under Idle whatever their age", () => {
    const sections = groupWorkThreads(views(conversations), NOW);
    expect(sectionIds(sections)).toEqual({
      "needs-you": [],
      idle: ["yesterday", "today", "old", "old-web", "plain-old"],
      working: [],
      snoozed: ["snoozed"],
      done: ["settled"],
    });
    expect(outline(entriesOf(sections, "idle"))).toEqual([
      "iOS release[yesterday,today,old]",
      "Web[old-web]",
      "plain-old",
    ]);
  });

  it("keeps a working member of a group in its group instead of the Working section", () => {
    const working = sidebarThreadView(member("busy", IOS, 1, { status: "running" }), null);
    const loose = sidebarThreadView(chat("loose", { status: "running" }), null);
    expect(sectionIds(groupWorkThreads([working, loose], NOW))).toMatchObject({ idle: ["busy"], working: ["loose"] });
  });

  it("names the most urgent state of a group's members", () => {
    const status = (conversations: Conversation[]) => mostUrgentSignal(views(conversations));
    expect(status([member("a", IOS, 1)])).toBeNull();
    expect(status([member("a", IOS, 1, { status: "running" }), member("b", IOS, 2, { status: "failed" })])).toBe("failed");
    expect(status([
      member("a", IOS, 1, { status: "failed" }),
      member("b", IOS, 2, { status: "needs-input", attentionKind: "approval" }),
    ])).toBe("approval");
    expect(status([
      member("a", IOS, 1, { status: "running" }),
      member("b", IOS, 2, { completedAt: TODAY, lastViewedAt: YESTERDAY }),
    ])).toBe("unread");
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

describe("lookalike chats", () => {
  it("names what tells apart loose chats that share a project and a title", () => {
    const differences = lookalikeDifferences(views([
      chat("codex", { title: "Fix login" }),
      chat("claude", { title: "Fix login", providerId: "claude" }),
      chat("main", { title: "Tidy docs", branch: "main" }),
      chat("fix", { title: "Tidy docs", branch: "fix" }),
      chat("same-a", { title: "Same" }),
      chat("same-b", { title: "Same" }),
      chat("elsewhere", { title: "Fix login", projectId: "other", providerId: "claude" }),
      member("grouped", IOS, 1, { title: "Fix login", providerId: "claude" }),
      chat("alone", { title: "Alone" }),
    ]));
    expect(Object.fromEntries(differences)).toEqual({
      codex: { branch: false, provider: true },
      claude: { branch: false, provider: true },
      main: { branch: true, provider: false },
      fix: { branch: true, provider: false },
    });
  });
});

describe("sidebar group preview", () => {
  const threads = views([member("a", IOS, 1), member("b", IOS, 2), member("c", IOS, 3), chat("loose")]);
  const order = (preview: SidebarGroupPreview) => outline(entriesOf(previewed(threads, preview), "idle"));

  it("places a joining chat before the named member or at the end", () => {
    expect(order({ conversationIds: ["loose"], group: IOS, beforeConversationId: "b" })).toEqual(["iOS release[a,loose,b,c]"]);
    expect(order({ conversationIds: ["loose"], group: IOS, beforeConversationId: null })).toEqual(["iOS release[a,b,c,loose]"]);
    expect(order({ conversationIds: ["loose", "c"], group: IOS, beforeConversationId: "b" })).toEqual(["iOS release[a,loose,c,b]"]);
    expect(order({ conversationIds: ["c", "loose", "a"], group: null, beforeConversationId: null })).toEqual(["iOS release[b]", "a", "c", "loose"]);
    expect(order({ conversationIds: ["loose"], group: IOS, beforeConversationId: "missing" })).toEqual(["iOS release[a,b,c,loose]"]);
  });

  it("moves a member inside its group", () => {
    expect(order({ conversationIds: ["c"], group: IOS, beforeConversationId: "a" })).toEqual(["iOS release[c,a,b]", "loose"]);
    expect(order({ conversationIds: ["a"], group: IOS, beforeConversationId: null })).toEqual(["iOS release[b,c,a]", "loose"]);
  });

  it("takes a member out to its own place among the loose chats", () => {
    expect(order({ conversationIds: ["b"], group: null, beforeConversationId: null })).toEqual(["iOS release[a,c]", "b", "loose"]);
  });

  it("keeps the heading of a group whose only member is dragged out, so the chat can go back in", () => {
    const solo = views([member("only", WEB, 1), chat("loose")]);
    expect(outline(entriesOf(previewed(solo, { conversationIds: ["only"], group: null, beforeConversationId: null }), "idle")))
      .toEqual(["Web[]", "loose", "only"]);
    expect(outline(entriesOf(previewed(solo, { conversationIds: ["only"], group: WEB, beforeConversationId: null }), "idle")))
      .toEqual(["Web[only]", "loose"]);
  });

  it("leaves a chat loose when the previewed group has no place in the list", () => {
    expect(order({ conversationIds: ["loose"], group: WEB, beforeConversationId: null })).toEqual(["iOS release[a,b,c]", "loose"]);
  });

  it("returns the same threads without a preview or for an unknown chat", () => {
    expect(applyGroupPreview(threads, null)).toBe(threads);
    expect(applyGroupPreview(threads, { conversationIds: ["missing"], group: IOS, beforeConversationId: null })).toBe(threads);
    expect(applyGroupPreview(threads, { conversationIds: ["loose"], group: null, beforeConversationId: null })).toBe(threads);
  });
});

describe("group placement during a drag", () => {
  const at = (hour: number, minute = 0): string => new Date(2026, 6, 22, hour, minute).toISOString();
  const headings = (sections: readonly SidebarWorkSection[]): string[] => sections.flatMap(({ id, entries }) => entries
    .filter((entry) => entry.kind === "group")
    .map((entry) => `${id}:${(entry as { block: SidebarGroupBlock }).block.group.name}`));
  const out = (conversationId: string): SidebarGroupPreview => ({ conversationIds: [conversationId], group: null, beforeConversationId: null });
  const into = (conversationId: string, group: { id: string; name: string }, beforeConversationId: string | null = null): SidebarGroupPreview => (
    { conversationIds: [conversationId], group, beforeConversationId }
  );

  it("keeps two groups in their resting order whichever group a chat is dragged over", () => {
    const threads = views([
      chat("newest", { updatedAt: at(11, 30) }),
      member("ios-new", IOS, 1, { updatedAt: at(11) }),
      member("ios-old", IOS, 2, { updatedAt: at(8) }),
      member("web-new", WEB, 1, { updatedAt: at(10) }),
      member("web-old", WEB, 2, { updatedAt: at(7) }),
    ]);
    const resting = headings(previewed(threads, null));
    expect(resting).toEqual(["idle:iOS release", "idle:Web"]);
    for (const preview of [
      into("newest", WEB),
      into("newest", WEB, "web-new"),
      into("newest", IOS, "ios-old"),
      into("web-new", IOS),
      into("ios-new", WEB, "web-old"),
      out("ios-new"),
      out("web-new"),
    ]) expect(headings(previewed(threads, preview))).toEqual(resting);
    expect(outlines(previewed(threads, into("newest", WEB, "web-old")))).toEqual({
      idle: ["iOS release[ios-new,ios-old]", "Web[web-new,newest,web-old]"],
    });
  });

  it("keeps a group in place when the member that ranks it is taken out", () => {
    const threads = views([
      member("ios-new", IOS, 1, { updatedAt: at(11) }),
      member("web", WEB, 1, { updatedAt: at(10) }),
      member("ios-old", IOS, 2, { updatedAt: at(7) }),
      chat("loose", { updatedAt: at(9) }),
    ]);
    expect(outlines(previewed(threads, out("ios-new")))).toEqual({
      idle: ["iOS release[ios-old]", "Web[web]", "ios-new", "loose"],
    });
    expect(outlines(previewed(threads, into("ios-new", WEB)))).toEqual({
      idle: ["iOS release[ios-old]", "Web[web,ios-new]", "loose"],
    });
  });

  it("keeps each group in its section while chats cross between sections", () => {
    const threads = views([
      member("ios-failed", IOS, 1, { status: "failed" }),
      member("ios-quiet", IOS, 2),
      member("web", WEB, 1),
      chat("failed", { status: "failed" }),
      chat("busy", { status: "running" }),
      chat("quiet"),
    ]);
    const resting = previewed(threads, null);
    expect(outlines(resting)).toEqual({
      "needs-you": ["iOS release[ios-failed,ios-quiet]", "failed"],
      idle: ["Web[web]", "quiet"],
      working: ["busy"],
    });
    expect(outlines(previewed(threads, into("quiet", IOS)))).toEqual({
      "needs-you": ["iOS release[ios-failed,ios-quiet,quiet]", "failed"],
      idle: ["Web[web]"],
      working: ["busy"],
    });
    expect(outlines(previewed(threads, into("failed", WEB, "web")))).toEqual({
      "needs-you": ["iOS release[ios-failed,ios-quiet]"],
      idle: ["Web[failed,web]", "quiet"],
      working: ["busy"],
    });
    expect(outlines(previewed(threads, into("busy", WEB)))).toEqual({
      "needs-you": ["iOS release[ios-failed,ios-quiet]", "failed"],
      idle: ["Web[web,busy]", "quiet"],
    });
    expect(outlines(previewed(threads, out("ios-failed")))).toEqual({
      "needs-you": ["iOS release[ios-quiet]", "failed", "ios-failed"],
      idle: ["Web[web]", "quiet"],
      working: ["busy"],
    });
    for (const preview of [into("quiet", IOS), into("failed", WEB), into("busy", WEB), out("ios-failed"), out("ios-quiet")]) {
      expect(headings(previewed(threads, preview))).toEqual(headings(resting));
    }
  });

  it("keeps pinned and unpinned tiers as they rest while a pinned chat moves", () => {
    const threads = views([
      chat("pinned", { pinnedAt: TODAY, updatedAt: at(8) }),
      member("web-pinned", WEB, 1, { pinnedAt: TODAY, updatedAt: at(7) }),
      member("web-plain", WEB, 2, { updatedAt: at(6) }),
      member("ios", IOS, 1, { updatedAt: at(11) }),
      chat("plain", { updatedAt: at(10) }),
    ]);
    expect(outlines(previewed(threads, null))).toEqual({
      idle: ["Web[web-pinned,web-plain]", "pinned", "iOS release[ios]", "plain"],
    });
    expect(outlines(previewed(threads, into("pinned", IOS)))).toEqual({
      idle: ["Web[web-pinned,web-plain]", "iOS release[ios,pinned]", "plain"],
    });
    expect(outlines(previewed(threads, out("web-pinned")))).toEqual({
      idle: ["Web[web-plain]", "pinned", "web-pinned", "iOS release[ios]", "plain"],
    });
    expect(outlines(previewed(threads, into("web-pinned", IOS, "ios")))).toEqual({
      idle: ["Web[web-plain]", "pinned", "iOS release[web-pinned,ios]", "plain"],
    });
  });

  it("lists one group once when its chats come from the chat folder and from projects", () => {
    const threads = views([
      member("scratch", IOS, 1, { projectId: "chat-folder" }),
      member("project", IOS, 2),
      chat("loose-scratch", { projectId: "chat-folder" }),
    ]);
    expect(outlines(previewed(threads, null))).toEqual({ idle: ["iOS release[scratch,project]", "loose-scratch"] });
    expect(outlines(previewed(threads, into("loose-scratch", IOS, "project")))).toEqual({
      idle: ["iOS release[scratch,loose-scratch,project]"],
    });
    expect(outlines(previewed(threads, out("scratch")))).toEqual({
      idle: ["iOS release[project]", "loose-scratch", "scratch"],
    });
  });

  it("re-ranks groups from the stored list once the write lands", () => {
    const before = views([
      member("ios", IOS, 1, { updatedAt: at(11) }),
      member("web", WEB, 1, { updatedAt: at(9) }),
      chat("failed", { status: "failed", updatedAt: at(8) }),
    ]);
    const preview = into("failed", WEB);
    expect(headings(previewed(before, preview))).toEqual(["idle:iOS release", "idle:Web"]);
    const after = views([
      member("ios", IOS, 1, { updatedAt: at(11) }),
      member("web", WEB, 1, { updatedAt: at(9) }),
      member("failed", WEB, 2, { status: "failed", updatedAt: at(8) }),
    ]);
    expect(headings(listWork(seatWork(before, NOW), applyGroupPreview(after, preview), NOW)))
      .toEqual(["idle:iOS release", "idle:Web"]);
    expect(headings(previewed(after, null))).toEqual(["needs-you:Web", "idle:iOS release"]);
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
  const area = (group: { id: string; name: string }, start: number, ids: string[], expanded = true): GroupDropArea => ({
    group,
    expanded,
    start,
    end: start + 32 + ids.length * 58,
    members: ids.map((conversationId, index) => ({
      conversationId,
      start: start + 32 + index * 58,
      end: start + 90 + index * 58,
    })),
  });
  const resting = [area(IOS, 0, ["a", "b", "c"]), area(WEB, 206, [], false)];
  const join = (group: { id: string; name: string }, beforeConversationId: string | null, folded = false) => ({
    kind: "join",
    group,
    beforeConversationId,
    folded,
  });

  it("joins at the slot the pointer is over", () => {
    const at = (y: number) => planGroupDrop(resting, resting, y, new Set(["x"]));
    expect(at(0)).toEqual(join(IOS, "a"));
    expect(at(40)).toEqual(join(IOS, "a"));
    expect(at(70)).toEqual(join(IOS, "b"));
    expect(at(130)).toEqual(join(IOS, "c"));
    expect(at(205)).toEqual(join(IOS, null));
  });

  it("holds the pointer in a group over the rows added to it", () => {
    const enlarged = [area(IOS, 0, ["a", "b", "c", "x", "y", "z"]), area(WEB, 380, [], false)];
    const dragged = new Set(["x", "y", "z"]);
    for (const y of [206, 237, 300, 379]) expect(planGroupDrop(enlarged, resting, y, dragged)).toEqual(join(IOS, null));
    expect(planGroupDrop(enlarged, resting, 380, dragged)).toEqual(join(WEB, null, true));
    expect(planGroupDrop(enlarged, resting, 412, dragged)).toEqual({ kind: "outside" });
    expect(planGroupDrop(resting, resting, 300, dragged)).toEqual({ kind: "outside" });
  });

  it("chooses the slot from the resting rows wherever the added rows are drawn", () => {
    const early = [area(IOS, 0, ["x", "y", "a", "b", "c"])];
    const late = [area(IOS, 0, ["a", "b", "c", "x", "y"])];
    const dragged = new Set(["x", "y"]);
    for (const y of [10, 70, 130, 200, 300]) {
      expect(planGroupDrop(early, resting, y, dragged)).toEqual(planGroupDrop(late, resting, y, dragged));
    }
  });

  it("follows a group that is drawn lower or shorter once its chats have left another place", () => {
    const left = [area(IOS, 0, ["a"]), area(WEB, 90, [], false)];
    const dragged = new Set(["b", "c"]);
    expect(planGroupDrop(left, resting, 89, dragged)).toEqual(join(IOS, null));
    expect(planGroupDrop(left, resting, 100, dragged)).toEqual(join(WEB, null, true));
    expect(planGroupDrop(left, resting, 150, dragged)).toEqual({ kind: "outside" });
  });

  it("appends to a collapsed group, also below the active chat it still lists", () => {
    const folded = [area(WEB, 0, ["active"], false)];
    for (const y of [10, 40, 89]) expect(planGroupDrop(folded, folded, y, new Set(["x"]))).toEqual(join(WEB, null, true));
  });

  it("reports the area outside every group", () => {
    for (const y of [-1, 238, 1_000]) expect(planGroupDrop(resting, resting, y, new Set(["x"]))).toEqual({ kind: "outside" });
    expect(planGroupDrop([], [], 10, new Set(["x"]))).toEqual({ kind: "outside" });
  });

  it("keeps the plan while the pointer rests on the dragged chat's own gap", () => {
    const at = (y: number, ...ids: string[]) => planGroupDrop(resting, resting, y, new Set(ids));
    for (const y of [91, 119, 147]) expect(at(y, "b")).toEqual(join(IOS, "c"));
    expect(at(60, "b")).toEqual(join(IOS, "a"));
    expect(at(62, "b")).toEqual(join(IOS, "c"));
    expect(at(91, "b", "c")).toEqual(join(IOS, null));
    expect(at(190, "b")).toEqual(join(IOS, null));
  });

  it("measures open groups only and counts a watcher with its member", () => {
    const block = (sectionId: SidebarGroupBlock["sectionId"], group: { id: string; name: string }): SidebarGroupBlock => ({
      key: groupBlockKey(sectionId, group.id),
      group,
      sectionId,
      members: [],
      differs: { branch: false, provider: false },
    });
    const open = block("idle", IOS);
    const folded = block("idle", WEB);
    const parked = block("done", WEB);
    const items = [
      { kind: "section" },
      { kind: "group", block: open, expanded: true },
      { kind: "thread", conversation: { id: "a" }, member: { block: open } },
      { kind: "watcher", conversation: { id: "a-watcher" }, member: { block: open } },
      { kind: "thread", conversation: { id: "b" }, member: { block: open } },
      { kind: "thread", conversation: { id: "loose" } },
      { kind: "group", block: folded, expanded: false },
      { kind: "section" },
      { kind: "group", block: parked, expanded: true },
      { kind: "thread", conversation: { id: "s" }, member: { block: parked } },
    ];
    const sizes = [34, 32, 58, 36, 58, 58, 32, 34, 32, 58];
    const offsets = sizes.map((_, index) => sizes.slice(0, index).reduce((total, size) => total + size, 0));
    expect(groupDropAreas(items, offsets, (index) => sizes[index]!)).toEqual([
      {
        group: IOS,
        expanded: true,
        start: 34,
        end: 218,
        members: [
          { conversationId: "a", start: 66, end: 160 },
          { conversationId: "b", start: 160, end: 218 },
        ],
      },
      { group: WEB, expanded: false, start: 276, end: 308, members: [] },
    ]);
  });

  it("turns a drop target into the change it would make", () => {
    expect(groupDropPreview({ kind: "join", group: IOS, beforeConversationId: "a", folded: false }, [{ id: "x" }]))
      .toEqual({ conversationIds: ["x"], group: IOS, beforeConversationId: "a" });
    expect(groupDropPreview({ kind: "outside" }, [{ id: "x", group: IOS }]))
      .toEqual({ conversationIds: ["x"], group: null, beforeConversationId: null });
    expect(groupDropPreview({ kind: "outside" }, [{ id: "x" }])).toBeNull();
    expect(groupDropPreview({ kind: "outside" }, [{ id: "x" }, { id: "y", group: IOS }]))
      .toEqual({ conversationIds: ["x", "y"], group: null, beforeConversationId: null });
    expect(groupDropPreview({ kind: "outside" }, [{ id: "x", group: null }])).toBeNull();
  });

  it("compares previews by chat, group and slot", () => {
    const preview = { conversationIds: ["x"], group: IOS, beforeConversationId: "a" };
    expect(sameGroupPreview(preview, { ...preview, group: { ...IOS } })).toBe(true);
    expect(sameGroupPreview(preview, { ...preview, beforeConversationId: null })).toBe(false);
    expect(sameGroupPreview(preview, { ...preview, group: null })).toBe(false);
    expect(sameGroupPreview(preview, { ...preview, conversationIds: ["x", "y"] })).toBe(false);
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
    const landed = (pending: Parameters<typeof writeLanded>[0], ...chats: Conversation[]) => (
      writeLanded(pending, (id) => chats.find((candidate) => candidate.id === id))
    );
    const pending = (group: typeof IOS | null, orders: [string, number | null][]) => ({
      preview: { conversationIds: orders.map(([id]) => id), group, beforeConversationId: null },
      ordersAtDrop: new Map(orders),
    });
    const joined = pending(IOS, [["x", null]]);
    expect(landed(joined, chat("x"))).toBe(false);
    expect(landed(joined, member("x", WEB, 1))).toBe(false);
    expect(landed(joined, member("x", IOS, 4))).toBe(true);
    expect(landed(joined)).toBe(true);
    const moved = pending(IOS, [["x", 2]]);
    expect(landed(moved, member("x", IOS, 2))).toBe(false);
    expect(landed(moved, member("x", IOS, 0.5))).toBe(true);
    const left = pending(null, [["x", null]]);
    expect(landed(left, member("x", IOS, 2))).toBe(false);
    expect(landed(left, chat("x"))).toBe(true);

    const several = pending(IOS, [["x", 2], ["y", null]]);
    expect(landed(several, member("x", IOS, 2), chat("y"))).toBe(false);
    expect(landed(several, member("x", IOS, 2), member("y", IOS, 3))).toBe(true);
    expect(landed(several, member("x", IOS, 5))).toBe(true);
  });
});
