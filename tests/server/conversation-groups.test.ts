import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ClientCommand } from "../../src/shared/contracts";
import { clientCommandSchema } from "../../src/shared/contracts";
import { conversationFromRow } from "../../src/server/persistence/codecs";
import {
  ConversationGroupConflictError,
  ConversationGroupRepository,
  conversationGroupOrderAt,
} from "../../src/server/persistence/conversation-group-repository";
import { CURRENT_DATABASE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/catalog";
import { CONVERSATION_GROUPS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/conversation-groups";
import { migrateRuntimeDatabase } from "../../src/server/persistence/migrations/runtime-catalog";
import type { ConversationRow } from "../../src/server/persistence/rows";
import { createConversationGroupCommandHandler } from "../../src/server/runtime/commands/conversation-group-commands";
import { RuntimeRequestError } from "../../src/server/runtime-errors";
import { compareConversationGroupNames, sameConversationGroupName } from "../../src/shared/conversation-groups";

const directories: string[] = [];
const databases: Database.Database[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) database.close();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function columns(database: Database.Database, table: string): string[] {
  return (database.pragma(`table_info("${table}")`) as { name: string }[]).map(({ name }) => name);
}

async function fixtureAt(version: number): Promise<{ database: Database.Database; template: string }> {
  const directory = await mkdtemp(join(tmpdir(), "inertia-groups-"));
  directories.push(directory);
  const path = join(directory, "runtime.sqlite");
  await copyFile(resolve("tests/fixtures/database/v0.0.6.sqlite"), path);
  const database = new Database(path);
  databases.push(database);
  database.pragma("foreign_keys = ON");
  migrateRuntimeDatabase(database, version);
  const template = (database.prepare("SELECT id FROM conversations ORDER BY rowid LIMIT 1").get() as { id: string }).id;
  return { database, template };
}

function clone(database: Database.Database, templateId: string, overrides: Record<string, string | null> = {}): string {
  const id = randomUUID();
  const names = columns(database, "conversations").filter((name) => name !== "id").map((name) => `"${name}"`).join(", ");
  database.prepare(`INSERT INTO conversations (id, ${names}) SELECT ?, ${names} FROM conversations WHERE id = ?`)
    .run(id, templateId);
  for (const [column, value] of Object.entries(overrides)) {
    database.prepare(`UPDATE conversations SET "${column}" = ? WHERE id = ?`).run(value, id);
  }
  return id;
}

function row(database: Database.Database, id: string): ConversationRow {
  return database.prepare("SELECT * FROM conversations WHERE id = ?").get(id) as ConversationRow;
}

function memberIds(database: Database.Database, groupId: string): string[] {
  return database.prepare(
    "SELECT id FROM conversations WHERE group_id = ? ORDER BY group_order, created_at, id",
  ).pluck().all(groupId) as string[];
}

async function groupsFixture(count: number): Promise<{
  database: Database.Database;
  groups: ConversationGroupRepository;
  ids: string[];
  template: string;
}> {
  const { database, template } = await fixtureAt(CURRENT_DATABASE_SCHEMA_VERSION);
  const ids = Array.from({ length: count }, () => clone(database, template));
  return { database, groups: new ConversationGroupRepository(database), ids, template };
}

const IOS = { id: "ios-checks", name: "iOS checks" };
const SERVER = { id: "server-work", name: "Server work" };

describe("PersistConversationGroups migration (138)", () => {
  it("upgrades a database from version 137 and keeps existing chats ungrouped", async () => {
    const { database, template } = await fixtureAt(CONVERSATION_GROUPS_SCHEMA_VERSION - 1);
    expect(columns(database, "conversations")).not.toContain("group_id");
    const existing = clone(database, template);

    migrateRuntimeDatabase(database, CONVERSATION_GROUPS_SCHEMA_VERSION);

    expect(CONVERSATION_GROUPS_SCHEMA_VERSION).toBe(138);
    expect(CURRENT_DATABASE_SCHEMA_VERSION).toBeGreaterThanOrEqual(138);
    expect(database.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 138 });
    expect(columns(database, "conversations")).toEqual(
      expect.arrayContaining(["group_id", "group_name", "group_order"]),
    );
    expect(database.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'conversations_group_idx'").get())
      .toEqual({ name: "conversations_group_idx" });
    expect(database.prepare("SELECT group_id, group_name, group_order FROM conversations WHERE id = ?").get(existing))
      .toEqual({ group_id: null, group_name: null, group_order: null });
    expect(conversationFromRow(row(database, existing))).not.toHaveProperty("group");
  });

  it("rejects labels that are incomplete, too long, or outside the id alphabet", async () => {
    const { database, template } = await fixtureAt(CONVERSATION_GROUPS_SCHEMA_VERSION);
    const id = clone(database, template);
    const write = database.prepare("UPDATE conversations SET group_id = ?, group_name = ?, group_order = ? WHERE id = ?");

    expect(() => write.run("ios", null, 1, id)).toThrow(/CHECK/u);
    expect(() => write.run(null, "iOS", null, id)).toThrow(/CHECK/u);
    expect(() => write.run("ios", "iOS", null, id)).toThrow(/CHECK/u);
    expect(() => write.run("ios checks", "iOS", 1, id)).toThrow(/CHECK/u);
    expect(() => write.run("i".repeat(65), "iOS", 1, id)).toThrow(/CHECK/u);
    expect(() => write.run("ios", "n".repeat(81), 1, id)).toThrow(/CHECK/u);
    expect(() => write.run("ios_checks-2", "iOS", 1, id)).not.toThrow();
    expect(conversationFromRow(row(database, id)).group).toEqual({ id: "ios_checks-2", name: "iOS", order: 1 });
  });
});

describe("group names", () => {
  it("treats names as the same across letter case, composed forms and character width only", () => {
    expect(sameConversationGroupName("iOS checks", "IOS CHECKS")).toBe(true);
    expect(sameConversationGroupName("Caf\u00e9", "CAFE\u0301")).toBe(true);
    expect(sameConversationGroupName("\uff32\uff45\uff4c\uff45\uff41\uff53\uff45", "release")).toBe(true);
    expect(sameConversationGroupName("Stra\u00dfe", "STRASSE")).toBe(true);
    expect(sameConversationGroupName("\u039f\u0394\u039f\u03a3", "\u03bf\u03b4\u03bf\u03c2")).toBe(true);
    expect(sameConversationGroupName("Cafe", "Caf\u00e9")).toBe(false);
    expect(sameConversationGroupName("\u30ab\u30e1\u30e9", "\u304b\u3081\u3089")).toBe(false);
    expect(sameConversationGroupName("Sprint 1", "Sprint 01")).toBe(false);
  });

  it("orders names without regard to case and by the value of their numbers", () => {
    expect(["sprint 10", "Sprint 2", "alpha", "Beta"].toSorted(compareConversationGroupNames))
      .toEqual(["alpha", "Beta", "Sprint 2", "sprint 10"]);
  });
});

describe("conversationGroupOrderAt", () => {
  it("places a first member, an appended member, a prepended member and a member between two others", () => {
    expect(conversationGroupOrderAt([], 0)).toBe(1);
    expect(conversationGroupOrderAt([1, 2], 2)).toBe(3);
    expect(conversationGroupOrderAt([1, 2], 0)).toBe(0);
    expect(conversationGroupOrderAt([1, 2], 1)).toBe(1.5);
  });

  it("reports when two neighbours leave no room between them", () => {
    expect(conversationGroupOrderAt([1, 1 + Number.EPSILON], 1)).toBeNull();
    expect(conversationGroupOrderAt([2, 2], 1)).toBeNull();
  });
});

describe("ConversationGroupRepository", () => {
  it("appends members in the order they join and stores the label on each chat", async () => {
    const { database, groups, ids: [first, second, third] } = await groupsFixture(3);

    expect(groups.set({ conversationId: first!, group: IOS }).changed).toEqual([first]);
    groups.set({ conversationId: second!, group: IOS });
    groups.set({ conversationId: third!, group: IOS });

    expect(memberIds(database, IOS.id)).toEqual([first, second, third]);
    expect(conversationFromRow(row(database, second!)).group).toEqual({ ...IOS, order: 2 });
  });

  it("does not change a chat's update time when it joins or leaves", async () => {
    const { database, groups, ids: [first] } = await groupsFixture(1);
    const before = row(database, first!).updated_at;

    groups.set({ conversationId: first!, group: IOS });
    groups.set({ conversationId: first!, group: null });

    expect(row(database, first!).updated_at).toBe(before);
  });

  it("inserts a chat before a named member and moves a member inside its group", async () => {
    const { database, groups, ids: [first, second, third, fourth] } = await groupsFixture(4);
    for (const id of [first!, second!, third!]) groups.set({ conversationId: id, group: IOS });

    groups.set({ conversationId: fourth!, group: IOS, beforeConversationId: second! });
    expect(memberIds(database, IOS.id)).toEqual([first, fourth, second, third]);

    expect(groups.set({ conversationId: third!, group: IOS, beforeConversationId: first! }).changed).toEqual([third]);
    expect(memberIds(database, IOS.id)).toEqual([third, first, fourth, second]);

    groups.set({ conversationId: third!, group: IOS, beforeConversationId: null });
    expect(memberIds(database, IOS.id)).toEqual([first, fourth, second, third]);
  });

  it("appends when the member to insert before has left the group", async () => {
    const { database, groups, ids: [first, second, third] } = await groupsFixture(3);
    groups.set({ conversationId: first!, group: IOS });
    groups.set({ conversationId: second!, group: SERVER });

    groups.set({ conversationId: third!, group: IOS, beforeConversationId: second! });

    expect(memberIds(database, IOS.id)).toEqual([first, third]);
  });

  it("renumbers the group when two neighbours leave no room for a drop", async () => {
    const { database, groups, ids: [first, second, third] } = await groupsFixture(3);
    groups.set({ conversationId: first!, group: IOS });
    groups.set({ conversationId: second!, group: IOS });
    database.prepare("UPDATE conversations SET group_order = 1 WHERE group_id = ?").run(IOS.id);
    const ordered = memberIds(database, IOS.id);

    const changed = groups.set({ conversationId: third!, group: IOS, beforeConversationId: ordered[1]! });

    expect(memberIds(database, IOS.id)).toEqual([ordered[0], third, ordered[1]]);
    expect(changed.changed.toSorted()).toEqual([first, second, third].toSorted());
    expect(database.prepare("SELECT group_order FROM conversations WHERE group_id = ? ORDER BY group_order").pluck().all(IOS.id))
      .toEqual([1, 2, 3]);
  });

  it("writes nothing when a chat is set to the group it already has", async () => {
    const { groups, ids: [first] } = await groupsFixture(1);
    groups.set({ conversationId: first!, group: IOS });

    expect(groups.set({ conversationId: first!, group: IOS }).changed).toEqual([]);
    expect(groups.set({ conversationId: first!, group: IOS, expectedGroupId: IOS.id }).changed).toEqual([]);
  });

  it("refuses a change when the chat is not in the expected group", async () => {
    const { database, groups, ids: [first] } = await groupsFixture(1);

    expect(() => groups.set({ conversationId: first!, group: null, expectedGroupId: IOS.id }))
      .toThrow(ConversationGroupConflictError);
    groups.set({ conversationId: first!, group: IOS, expectedGroupId: null });
    expect(() => groups.set({ conversationId: first!, group: SERVER, expectedGroupId: null }))
      .toThrow("That chat is in a different group now.");
    expect(memberIds(database, IOS.id)).toEqual([first]);
    expect(memberIds(database, SERVER.id)).toEqual([]);
  });

  it("moves a chat straight from one group to another when no expectation is given", async () => {
    const { database, groups, ids: [first, second] } = await groupsFixture(2);
    groups.set({ conversationId: first!, group: IOS });
    groups.set({ conversationId: second!, group: IOS });

    groups.set({ conversationId: first!, group: SERVER });

    expect(memberIds(database, IOS.id)).toEqual([second]);
    expect(memberIds(database, SERVER.id)).toEqual([first]);
  });

  it("lets the group cease to exist when its last member leaves", async () => {
    const { database, groups, ids: [first, second] } = await groupsFixture(2);
    groups.set({ conversationId: first!, group: IOS });
    groups.set({ conversationId: second!, group: IOS });

    expect(groups.set({ conversationId: first!, group: null }).changed).toEqual([first]);
    groups.set({ conversationId: second!, group: null });

    expect(database.prepare("SELECT COUNT(*) FROM conversations WHERE group_id IS NOT NULL").pluck().get()).toBe(0);
    expect(groups.set({ conversationId: second!, group: null }).changed).toEqual([]);
  });

  it("keeps the group's stored name when a chat joins under a stale one", async () => {
    const { database, groups, ids: [first, second, third] } = await groupsFixture(3);
    groups.set({ conversationId: first!, group: IOS });
    groups.set({ conversationId: second!, group: IOS });

    expect(groups.set({ conversationId: third!, group: { id: IOS.id, name: "An older name" } }).changed).toEqual([third]);

    expect(database.prepare("SELECT DISTINCT group_name FROM conversations WHERE group_id = ?").pluck().all(IOS.id))
      .toEqual([IOS.name]);
    expect(groups.stored({ id: IOS.id, name: "An older name" })).toEqual(IOS);
    expect(groups.stored(SERVER)).toEqual(SERVER);
  });

  it("renames every member, archived ones included", async () => {
    const { database, groups, ids: [first, second, third] } = await groupsFixture(3);
    for (const id of [first!, second!, third!]) groups.set({ conversationId: id, group: IOS });
    database.prepare("UPDATE conversations SET archived_at = ? WHERE id = ?").run("2026-12-20T10:00:00.000Z", second);

    expect(groups.rename(IOS.id, "Phone checks").changed.toSorted()).toEqual([first, second, third].toSorted());

    expect(database.prepare("SELECT DISTINCT group_name FROM conversations WHERE group_id = ?").pluck().all(IOS.id))
      .toEqual(["Phone checks"]);
    expect(groups.rename(IOS.id, "Phone checks").changed).toEqual([]);
  });

  it("moves a group's only chat into an open group when it is renamed to that group's name", async () => {
    const { database, groups, ids: [alone, first, second] } = await groupsFixture(3);
    database.prepare("UPDATE conversations SET status = 'idle', archived_at = NULL, settled_at = NULL, snoozed_until = NULL").run();
    groups.set({ conversationId: alone!, group: { id: "new-group", name: "Untitled" } });
    groups.set({ conversationId: first!, group: IOS });
    groups.set({ conversationId: second!, group: IOS });

    expect(groups.rename("new-group", "IOS CHECKS").changed).toEqual([alone]);

    expect(memberIds(database, IOS.id)).toEqual([first, second, alone]);
    expect(row(database, alone!).group_name).toBe(IOS.name);
    expect(groups.find("new-group")).toBeNull();
  });

  it("renames instead of moving when the group has members the sidebar may not be listing", async () => {
    const { database, groups, ids: [listed, archived, other] } = await groupsFixture(3);
    database.prepare("UPDATE conversations SET status = 'idle', archived_at = NULL, settled_at = NULL, snoozed_until = NULL").run();
    groups.set({ conversationId: listed!, group: SERVER });
    groups.set({ conversationId: archived!, group: SERVER });
    groups.set({ conversationId: other!, group: IOS });
    database.prepare("UPDATE conversations SET archived_at = ? WHERE id = ?").run("2026-12-20T10:00:00.000Z", archived);

    expect(groups.rename(SERVER.id, IOS.name).changed.toSorted()).toEqual([listed, archived].toSorted());

    expect(memberIds(database, SERVER.id)).toEqual([listed, archived]);
    expect(memberIds(database, IOS.id)).toEqual([other]);
    expect(row(database, archived!).group_name).toBe(IOS.name);
  });

  it("renames instead of moving when the only group of that name is settled or archived", async () => {
    const { database, groups, ids: [alone, settled] } = await groupsFixture(2);
    database.prepare("UPDATE conversations SET status = 'idle', archived_at = NULL, settled_at = NULL, snoozed_until = NULL").run();
    groups.set({ conversationId: alone!, group: SERVER });
    groups.set({ conversationId: settled!, group: IOS });
    database.prepare("UPDATE conversations SET settled_at = ? WHERE id = ?").run("2026-12-20T10:00:00.000Z", settled);

    expect(groups.rename(SERVER.id, IOS.name).changed).toEqual([alone]);

    expect(row(database, alone!)).toMatchObject({ group_id: SERVER.id, group_name: IOS.name });
  });

  it("adds a created chat under the group's stored name and never snoozes it", async () => {
    const { database, groups, ids: [member, created] } = await groupsFixture(2);
    database.prepare("UPDATE conversations SET status = 'idle', archived_at = NULL, settled_at = NULL, snoozed_until = NULL").run();
    groups.set({ conversationId: member!, group: IOS });
    database.prepare("UPDATE conversations SET snoozed_until = ? WHERE id = ?").run("2999-01-01T09:00:00.000Z", member);

    expect(groups.attachCreated(created!, { id: IOS.id, name: "An older name" })).toEqual([created]);

    expect(row(database, created!)).toMatchObject({ group_id: IOS.id, group_name: IOS.name, snoozed_until: null });
    expect(row(database, member!).group_name).toBe(IOS.name);
    expect(memberIds(database, IOS.id)).toEqual([member, created]);
  });

  it("starts the group when a chat is created in one that has since ended", async () => {
    const { database, groups, ids: [created] } = await groupsFixture(1);

    groups.attachCreated(created!, SERVER);

    expect(row(database, created!)).toMatchObject({ group_id: SERVER.id, group_name: SERVER.name, group_order: 1 });
    expect(() => groups.attachCreated(created!, { id: "bad id", name: "x" })).toThrow();
  });

  it("ungroups every member at once", async () => {
    const { database, groups, ids: [first, second, third] } = await groupsFixture(3);
    groups.set({ conversationId: first!, group: IOS });
    groups.set({ conversationId: second!, group: IOS });
    groups.set({ conversationId: third!, group: SERVER });

    expect(groups.dissolve(IOS.id)).toEqual([first, second]);

    expect(memberIds(database, IOS.id)).toEqual([]);
    expect(memberIds(database, SERVER.id)).toEqual([third]);
  });

  it("validates the label before writing", async () => {
    const { groups, ids: [first] } = await groupsFixture(1);

    expect(() => groups.set({ conversationId: first!, group: { id: "bad id", name: "x" } })).toThrow();
    expect(() => groups.set({ conversationId: first!, group: { id: "ok", name: "  " } })).toThrow();
    expect(() => groups.set({ conversationId: randomUUID(), group: IOS })).toThrow("Conversation not found.");
  });

  it("keeps sub-agent chats out of groups", async () => {
    const { database, groups, ids: [parent], template } = await groupsFixture(1);
    database.exec("DROP TRIGGER conversations_lineage_immutable");
    const child = clone(database, template);
    database.prepare("UPDATE conversations SET parent_conversation_id = ?, relationship_to_parent = 'subagent' WHERE id = ?")
      .run(parent, child);

    expect(() => groups.set({ conversationId: child, group: IOS }))
      .toThrow("Sub-agent chats stay under their parent chat and cannot join a group.");
    groups.set({ conversationId: parent!, group: IOS });
    expect(groups.joinSourceGroup(parent!, child)).toEqual([]);
    expect(row(database, child).group_id).toBeNull();
  });

  it("puts a started chat or a fork into its source's group, after the other members", async () => {
    const { database, groups, ids: [source, sibling, started, fork] } = await groupsFixture(4);
    groups.set({ conversationId: source!, group: IOS });
    groups.set({ conversationId: sibling!, group: IOS });

    expect(groups.joinSourceGroup(source!, started!)).toEqual([started]);
    expect(groups.joinSourceGroup(started!, fork!)).toEqual([fork]);

    expect(memberIds(database, IOS.id)).toEqual([source, sibling, started, fork]);
  });

  it("forms no group when the source has none", async () => {
    const { database, groups, ids: [source, started] } = await groupsFixture(2);

    expect(groups.joinSourceGroup(source!, started!)).toEqual([]);

    expect(database.prepare("SELECT COUNT(*) FROM conversations WHERE group_id IS NOT NULL").pluck().get()).toBe(0);
  });

  it("leaves a chat out after it was taken out of its group: the chats it starts later stay ungrouped", async () => {
    const { database, groups, ids: [source, first, second] } = await groupsFixture(3);
    groups.set({ conversationId: source!, group: IOS });
    groups.joinSourceGroup(source!, first!);
    groups.set({ conversationId: source!, group: null });

    expect(groups.joinSourceGroup(source!, second!)).toEqual([]);

    expect(memberIds(database, IOS.id)).toEqual([first]);
    expect(row(database, source!).group_id).toBeNull();
    expect(row(database, second!).group_id).toBeNull();
  });

  it("does not move a started chat that already has a group", async () => {
    const { database, groups, ids: [source, started] } = await groupsFixture(2);
    groups.set({ conversationId: source!, group: IOS });
    groups.set({ conversationId: started!, group: SERVER });

    expect(groups.joinSourceGroup(source!, started!)).toEqual([]);
    expect(row(database, started!).group_id).toBe(SERVER.id);
  });

  it("snoozes a chat that joins a group whose open members are all snoozed, until the latest wake time", async () => {
    const { database, groups, ids: [early, late, settled, joining] } = await groupsFixture(4);
    database.prepare("UPDATE conversations SET status = 'idle', archived_at = NULL, settled_at = NULL, snoozed_until = NULL").run();
    for (const id of [early!, late!, settled!]) groups.set({ conversationId: id, group: IOS });
    database.prepare("UPDATE conversations SET snoozed_until = ? WHERE id = ?").run("2026-12-28T09:00:00.000Z", early);
    database.prepare("UPDATE conversations SET snoozed_until = ? WHERE id = ?").run("2026-12-30T09:00:00.000Z", late);
    database.prepare("UPDATE conversations SET settled_at = ? WHERE id = ?").run("2026-12-20T09:00:00.000Z", settled);

    expect(groups.set({ conversationId: joining!, group: IOS, now: "2026-12-26T09:00:00.000Z" }).snoozed)
      .toEqual({ conversationId: joining, groupId: IOS.id, until: "2026-12-30T09:00:00.000Z" });

    expect(row(database, joining!).snoozed_until).toBe("2026-12-30T09:00:00.000Z");
  });

  it("reports the snooze when a rename moves a group's only chat into a snoozed group", async () => {
    const { database, groups, ids: [alone, member] } = await groupsFixture(2);
    database.prepare("UPDATE conversations SET status = 'idle', archived_at = NULL, settled_at = NULL, snoozed_until = NULL").run();
    groups.set({ conversationId: alone!, group: SERVER });
    groups.set({ conversationId: member!, group: IOS });
    database.prepare("UPDATE conversations SET snoozed_until = ? WHERE id = ?").run("2026-12-30T09:00:00.000Z", member);

    expect(groups.rename(SERVER.id, IOS.name, "2026-12-26T09:00:00.000Z")).toEqual({
      changed: [alone],
      snoozed: { conversationId: alone, groupId: IOS.id, until: "2026-12-30T09:00:00.000Z" },
    });
  });

  it("leaves a joining chat awake when a member is awake, or when the chat itself waits on the user", async () => {
    const { database, groups, ids: [snoozed, awake, joining, waiting] } = await groupsFixture(4);
    database.prepare("UPDATE conversations SET status = 'idle', archived_at = NULL, settled_at = NULL, snoozed_until = NULL").run();
    groups.set({ conversationId: snoozed!, group: IOS });
    database.prepare("UPDATE conversations SET snoozed_until = ? WHERE id = ?").run("2026-12-30T09:00:00.000Z", snoozed);
    database.prepare("UPDATE conversations SET status = 'needs-input' WHERE id = ?").run(waiting);

    expect(groups.set({ conversationId: waiting!, group: IOS, now: "2026-12-26T09:00:00.000Z" }).snoozed).toBeNull();
    expect(row(database, waiting!).snoozed_until).toBeNull();

    groups.set({ conversationId: awake!, group: SERVER });
    groups.set({ conversationId: snoozed!, group: SERVER });
    groups.set({ conversationId: joining!, group: SERVER, now: "2026-12-26T09:00:00.000Z" });
    expect(row(database, joining!).snoozed_until).toBeNull();
  });
});

describe("conversation group commands", () => {
  const conversationId = "11111111-1111-4111-8111-111111111111";
  const unchanged = { changed: [], snoozed: null };

  function handlerFor(conversationGroups: Partial<ConversationGroupRepository>) {
    const send = vi.fn();
    const broadcastSnapshot = vi.fn();
    const handler = createConversationGroupCommandHandler({
      store: { conversationGroups: conversationGroups as ConversationGroupRepository },
      send,
      broadcastSnapshot,
    });
    return { handler, send, broadcastSnapshot };
  }

  function command(type: string, payload: unknown): ClientCommand {
    return clientCommandSchema.parse({ type, requestId: randomUUID(), payload });
  }

  it("accepts a set command with an expected group and an insertion point", async () => {
    const set = vi.fn(() => ({ changed: [conversationId], snoozed: null }));
    const payload = {
      conversationId,
      group: IOS,
      expectedGroupId: null,
      beforeConversationId: "22222222-2222-4222-8222-222222222222",
    };
    const { handler, send, broadcastSnapshot } = handlerFor({ set });
    const request = command("conversation.group.set", payload);

    await expect(handler({} as never, request)).resolves.toBe("handled");

    expect(set).toHaveBeenCalledWith(payload);
    expect(broadcastSnapshot).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({}, {
      type: "request.result",
      requestId: request.requestId,
      result: { kind: "conversation.group.changed", snoozed: null },
    });
  });

  it("tells the client when the chat was snoozed with the group it joined", async () => {
    const snoozed = { conversationId, groupId: IOS.id, until: "2026-12-30T09:00:00.000Z" };
    const set = vi.fn(() => ({ changed: [conversationId], snoozed }));
    const rename = vi.fn(() => ({ changed: [conversationId], snoozed }));
    const { handler, send } = handlerFor({ set, rename });

    await handler({} as never, command("conversation.group.set", { conversationId, group: IOS }));
    await handler({} as never, command("conversation.group.rename", { groupId: SERVER.id, name: IOS.name }));

    expect(send.mock.calls.map(([, event]) => event.result)).toEqual([
      { kind: "conversation.group.changed", snoozed },
      { kind: "conversation.group.changed", snoozed },
    ]);
  });

  it("reports an expected-group conflict as a correctable request error", async () => {
    const set = vi.fn((): never => { throw new ConversationGroupConflictError("That chat is in a different group now."); });
    const { handler, send, broadcastSnapshot } = handlerFor({ set });

    await expect(handler(
      {} as never,
      command("conversation.group.set", { conversationId, group: null, expectedGroupId: IOS.id }),
    )).rejects.toBeInstanceOf(RuntimeRequestError);
    expect(send).not.toHaveBeenCalled();
    expect(broadcastSnapshot).not.toHaveBeenCalled();
  });

  it("routes rename and ungroup to every member of the group", async () => {
    const rename = vi.fn(() => unchanged);
    const dissolve = vi.fn(() => []);
    const { handler } = handlerFor({ rename, dissolve });

    await expect(handler({} as never, command("conversation.group.rename", { groupId: IOS.id, name: "  Phone checks " })))
      .resolves.toBe("handled");
    await expect(handler({} as never, command("conversation.group.dissolve", { groupId: IOS.id })))
      .resolves.toBe("mutation");

    expect(rename).toHaveBeenCalledWith(IOS.id, "Phone checks");
    expect(dissolve).toHaveBeenCalledWith(IOS.id);
  });

  it("rejects malformed group ids, names and unknown fields at the boundary", () => {
    const parse = (type: string, payload: unknown) => clientCommandSchema.safeParse({ type, requestId: randomUUID(), payload }).success;

    expect(parse("conversation.group.set", { conversationId, group: { id: "bad id", name: "x" } })).toBe(false);
    expect(parse("conversation.group.set", { conversationId, group: { id: "ok", name: "x".repeat(81) } })).toBe(false);
    expect(parse("conversation.group.set", { conversationId, group: { id: "ok", name: "two\nlines" } })).toBe(false);
    expect(parse("conversation.group.set", { conversationId, group: IOS, order: 3 })).toBe(false);
    expect(parse("conversation.group.set", { conversationId })).toBe(false);
    expect(parse("conversation.group.dissolve", { groupId: "" })).toBe(false);
    expect(parse("conversation.group.set", { conversationId, group: null })).toBe(true);
  });
});
