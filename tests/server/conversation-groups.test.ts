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
  ConversationGroupRefusal,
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

function idle(database: Database.Database): void {
  database.prepare("UPDATE conversations SET status = 'idle', archived_at = NULL, settled_at = NULL, snoozed_until = NULL").run();
}

function linkWatcher(database: Database.Database, watchedId: string, watcherId: string): void {
  const at = "2026-12-20T10:00:00.000Z";
  database.pragma("foreign_keys = OFF");
  database.prepare(`
    INSERT INTO watcher_links (
      id, watcher_conversation_id, watched_conversation_id, project_id, preset, sharing_json, budgets_json,
      status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'reviewer', '{}', '{}', 'watching', ?, ?)
  `).run(randomUUID(), watcherId, watchedId, randomUUID(), at, at);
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
      .toThrow(ConversationGroupRefusal);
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

  it("moves a group whose other chats are archived, and takes the archived ones along without snoozing them", async () => {
    const { database, groups, ids: [archived, listed, member] } = await groupsFixture(3);
    idle(database);
    groups.set({ conversationId: archived!, group: SERVER });
    groups.set({ conversationId: listed!, group: SERVER });
    groups.set({ conversationId: member!, group: IOS });
    database.prepare("UPDATE conversations SET archived_at = ? WHERE id = ?").run("2026-12-20T10:00:00.000Z", archived);
    database.prepare("UPDATE conversations SET snoozed_until = ? WHERE id = ?").run("2026-12-30T09:00:00.000Z", member);

    const renamed = groups.rename(SERVER.id, IOS.name, "2026-12-26T09:00:00.000Z");

    expect(renamed).toEqual({
      changed: [listed, archived],
      snoozed: { conversationId: listed, groupId: IOS.id, until: "2026-12-30T09:00:00.000Z" },
      previous: {
        group: SERVER,
        members: [{ conversationId: archived, order: 1 }, { conversationId: listed, order: 2 }],
      },
      current: IOS,
    });
    expect(memberIds(database, IOS.id)).toEqual([member, listed, archived]);
    expect(row(database, archived!)).toMatchObject({ group_name: IOS.name, snoozed_until: null });
    expect(groups.find(SERVER.id)).toBeNull();

    groups.restore(renamed.previous!, IOS.id);

    expect(memberIds(database, SERVER.id)).toEqual([archived, listed]);
    expect(memberIds(database, IOS.id)).toEqual([member]);
  });

  it("renames instead of moving while the group has another chat that is not archived", async () => {
    const { database, groups, ids: [listed, settled, other] } = await groupsFixture(3);
    idle(database);
    groups.set({ conversationId: listed!, group: SERVER });
    groups.set({ conversationId: settled!, group: SERVER });
    groups.set({ conversationId: other!, group: IOS });
    database.prepare("UPDATE conversations SET settled_at = ? WHERE id = ?").run("2026-12-20T10:00:00.000Z", settled);

    expect(groups.rename(SERVER.id, IOS.name).changed.toSorted()).toEqual([listed, settled].toSorted());

    expect(memberIds(database, SERVER.id)).toEqual([listed, settled]);
    expect(memberIds(database, IOS.id)).toEqual([other]);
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

    expect(groups.dissolve(IOS.id).changed).toEqual([first, second]);

    expect(memberIds(database, IOS.id)).toEqual([]);
    expect(memberIds(database, SERVER.id)).toEqual([third]);
  });

  it("puts an ungrouped group back with its order and archived chats, without snoozing anything", async () => {
    const { database, groups, ids: [first, archived, last] } = await groupsFixture(3);
    idle(database);
    for (const id of [first!, archived!, last!]) groups.set({ conversationId: id, group: IOS });
    groups.set({ conversationId: last!, group: IOS, beforeConversationId: archived! });
    database.prepare("UPDATE conversations SET archived_at = ? WHERE id = ?").run("2026-12-20T10:00:00.000Z", archived);
    database.prepare("UPDATE conversations SET snoozed_until = ? WHERE id = ?").run("2999-01-01T09:00:00.000Z", first);
    const before = [first!, last!, archived!].map((id) => row(database, id));

    const { previous } = groups.dissolve(IOS.id);
    expect(groups.restore(previous!, null)).toEqual({ changed: [first, last, archived], snoozed: null, previous: null, current: IOS });

    expect([first!, last!, archived!].map((id) => row(database, id))).toEqual(before);
  });

  it("restores only the chats that are still where the undone change left them", async () => {
    const { database, groups, ids: [kept, moved, deleted] } = await groupsFixture(3);
    for (const id of [kept!, moved!, deleted!]) groups.set({ conversationId: id, group: IOS });
    const { previous } = groups.dissolve(IOS.id);
    groups.set({ conversationId: moved!, group: SERVER });
    database.prepare("DELETE FROM conversations WHERE id = ?").run(deleted);

    expect(groups.restore(previous!, null).changed).toEqual([kept]);

    expect(memberIds(database, IOS.id)).toEqual([kept]);
    expect(memberIds(database, SERVER.id)).toEqual([moved]);
  });

  it("restores under the name the group has now when it exists again", async () => {
    const { database, groups, ids: [first, second] } = await groupsFixture(2);
    for (const id of [first!, second!]) groups.set({ conversationId: id, group: IOS });
    const { previous } = groups.dissolve(IOS.id);
    groups.set({ conversationId: second!, group: { id: IOS.id, name: "Phone checks" } });

    expect(groups.restore(previous!, null).changed).toEqual([first]);

    expect(database.prepare("SELECT DISTINCT group_name FROM conversations WHERE group_id = ?").pluck().all(IOS.id))
      .toEqual(["Phone checks"]);
  });

  it("brings a group back with its name and order when the departure of its last chat is undone", async () => {
    const { database, groups, ids: [first, last] } = await groupsFixture(2);
    for (const id of [first!, last!]) groups.set({ conversationId: id, group: IOS });
    groups.set({ conversationId: first!, group: null });
    const place = row(database, last!);

    const left = groups.set({ conversationId: last!, group: null, expectedGroupId: IOS.id });
    expect(left).toEqual({
      changed: [last],
      snoozed: null,
      previous: { group: IOS, members: [{ conversationId: last, order: 2 }] },
      current: null,
    });
    expect(groups.find(IOS.id)).toBeNull();

    expect(groups.restore(left.previous!, null).changed).toEqual([last]);
    expect(row(database, last!)).toEqual(place);
  });

  it("puts a chat back in its place in the group it was moved from", async () => {
    const { database, groups, ids: [first, moved, last, elsewhere] } = await groupsFixture(4);
    idle(database);
    for (const id of [first!, moved!, last!]) groups.set({ conversationId: id, group: IOS });
    groups.set({ conversationId: elsewhere!, group: SERVER });

    const { previous, current } = groups.set({ conversationId: moved!, group: SERVER });
    expect(current).toEqual(SERVER);
    groups.restore(previous!, current!.id);

    expect(memberIds(database, IOS.id)).toEqual([first, moved, last]);
    expect(memberIds(database, SERVER.id)).toEqual([elsewhere]);
  });

  it("gives a renamed group its old name back, also when another open group has that name", async () => {
    const { database, groups, ids: [alone, namesake, joined] } = await groupsFixture(3);
    idle(database);
    groups.set({ conversationId: alone!, group: SERVER });
    groups.set({ conversationId: namesake!, group: { id: "namesake", name: SERVER.name } });

    const { previous, current } = groups.rename(SERVER.id, "Phone checks");
    expect(current).toEqual({ id: SERVER.id, name: "Phone checks" });
    groups.set({ conversationId: joined!, group: SERVER });
    groups.restore(previous!, SERVER.id);

    expect(memberIds(database, SERVER.id)).toEqual([alone, joined]);
    expect(groups.find(SERVER.id)).toEqual(SERVER);
    expect(row(database, joined!).group_name).toBe(SERVER.name);
    expect(memberIds(database, "namesake")).toEqual([namesake]);
  });

  it("reports nothing to restore when an unknown group is dissolved", async () => {
    const { groups } = await groupsFixture(1);

    expect(groups.dissolve("gone")).toEqual({ changed: [], snoozed: null, previous: null, current: null });
  });

  it("moves a chat one listed place at a time from where it is now", async () => {
    const { database, groups, ids } = await groupsFixture(4);
    for (const id of ids) groups.set({ conversationId: id, group: IOS });
    const [first, second, third, fourth] = ids as [string, string, string, string];

    expect(groups.step(fourth, -1, ids).changed).toEqual([fourth]);
    expect(groups.step(fourth, -1, ids).changed).toEqual([fourth]);
    expect(memberIds(database, IOS.id)).toEqual([first, fourth, second, third]);

    groups.step(fourth, 1, ids);
    expect(memberIds(database, IOS.id)).toEqual([first, second, fourth, third]);
  });

  it("steps over chats that are not listed", async () => {
    const { database, groups, ids } = await groupsFixture(5);
    for (const id of ids) groups.set({ conversationId: id, group: IOS });
    const [first, hidden, third, alsoHidden, fifth] = ids as [string, string, string, string, string];
    const listed = [first, third, fifth];

    groups.step(fifth, -1, listed);
    expect(memberIds(database, IOS.id)).toEqual([first, hidden, fifth, third, alsoHidden]);
    groups.step(fifth, -1, listed);
    expect(memberIds(database, IOS.id)).toEqual([fifth, first, hidden, third, alsoHidden]);

    groups.step(fifth, 1, listed);
    groups.step(fifth, 1, listed);
    expect(memberIds(database, IOS.id)).toEqual([first, hidden, third, fifth, alsoHidden]);
  });

  it("changes nothing past the ends, without a group, or when no other listed chat is in the group any more", async () => {
    const { database, groups, ids: [first, second, loose] } = await groupsFixture(3);
    for (const id of [first!, second!]) groups.set({ conversationId: id, group: IOS });

    expect(groups.step(first!, -1, [first!, second!]).changed).toEqual([]);
    expect(groups.step(second!, 1, [first!, second!]).changed).toEqual([]);
    expect(groups.step(loose!, 1, [first!, second!]).changed).toEqual([]);
    expect(groups.step(first!, 1, [loose!]).changed).toEqual([]);
    expect(memberIds(database, IOS.id)).toEqual([first, second]);
  });

  it("keeps a watcher out of groups until it stops watching", async () => {
    const { database, groups, ids: [watched, watcher] } = await groupsFixture(2);
    groups.set({ conversationId: watched!, group: IOS });
    linkWatcher(database, watched!, watcher!);

    expect(() => groups.set({ conversationId: watcher!, group: IOS })).toThrow(ConversationGroupRefusal);
    expect(() => groups.attachCreated(watcher!, IOS)).toThrow("A watcher stays with the chat it watches.");
    expect(groups.set({ conversationId: watcher!, group: null }).changed).toEqual([]);

    database.prepare("UPDATE watcher_links SET status = 'detached', detached_reason = 'user'").run();
    groups.set({ conversationId: watcher!, group: IOS });
    expect(memberIds(database, IOS.id)).toEqual([watched, watcher]);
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
      previous: { group: SERVER, members: [{ conversationId: alone, order: 1 }] },
      current: IOS,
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

  it("leaves a joining chat awake while a snoozed member needs attention", async () => {
    const { database, groups, ids: [snoozed, joining] } = await groupsFixture(2);
    idle(database);
    groups.set({ conversationId: snoozed!, group: IOS });
    database.prepare("UPDATE conversations SET snoozed_until = ?, status = 'needs-input' WHERE id = ?")
      .run("2026-12-30T09:00:00.000Z", snoozed);

    expect(groups.set({ conversationId: joining!, group: IOS, now: "2026-12-26T09:00:00.000Z" }).snoozed).toBeNull();
    expect(row(database, joining!).snoozed_until).toBeNull();
  });
});

describe("conversation group commands", () => {
  const conversationId = "11111111-1111-4111-8111-111111111111";
  const unchanged = { changed: [], snoozed: null, previous: null, current: null };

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
    const previous = { group: SERVER, members: [{ conversationId, order: 2 }] };
    const set = vi.fn(() => ({ changed: [conversationId], snoozed: null, previous, current: IOS }));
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
      result: { kind: "conversation.group.changed", snoozed: null, previous, current: IOS },
    });
  });

  it("tells the client when the chat was snoozed with the group it joined", async () => {
    const snoozed = { conversationId, groupId: IOS.id, until: "2026-12-30T09:00:00.000Z" };
    const set = vi.fn(() => ({ changed: [conversationId], snoozed, previous: null, current: IOS }));
    const rename = vi.fn(() => ({ changed: [conversationId], snoozed, previous: null, current: IOS }));
    const { handler, send } = handlerFor({ set, rename });

    await handler({} as never, command("conversation.group.set", { conversationId, group: IOS }));
    await handler({} as never, command("conversation.group.rename", { groupId: SERVER.id, name: IOS.name }));

    expect(send.mock.calls.map(([, event]) => event.result)).toEqual([
      { kind: "conversation.group.changed", snoozed, previous: null, current: IOS },
      { kind: "conversation.group.changed", snoozed, previous: null, current: IOS },
    ]);
  });

  it("reports an expected-group conflict as a correctable request error", async () => {
    const set = vi.fn((): never => { throw new ConversationGroupRefusal("That chat is in a different group now."); });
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
    const dissolve = vi.fn(() => unchanged);
    const { handler, broadcastSnapshot } = handlerFor({ rename, dissolve });

    await expect(handler({} as never, command("conversation.group.rename", { groupId: IOS.id, name: "  Phone checks " })))
      .resolves.toBe("handled");
    await expect(handler({} as never, command("conversation.group.dissolve", { groupId: IOS.id })))
      .resolves.toBe("handled");

    expect(broadcastSnapshot).not.toHaveBeenCalled();
    expect(rename).toHaveBeenCalledWith(IOS.id, "Phone checks");
    expect(dissolve).toHaveBeenCalledWith(IOS.id);
  });

  it("routes undo and one-place moves", async () => {
    const restore = vi.fn(() => unchanged);
    const step = vi.fn(() => unchanged);
    const { handler } = handlerFor({ restore, step });
    const previous = { group: IOS, members: [{ conversationId, order: -1.5 }] };

    await handler({} as never, command("conversation.group.restore", { previous, leavingGroupId: null }));
    await handler({} as never, command("conversation.group.move", {
      conversationId, offset: -1, amongConversationIds: [conversationId],
    }));

    expect(restore).toHaveBeenCalledWith(previous, null);
    expect(step).toHaveBeenCalledWith(conversationId, -1, [conversationId]);
  });

  it("rejects malformed group ids, names and unknown fields at the boundary", () => {
    const parse = (type: string, payload: unknown) => clientCommandSchema.safeParse({ type, requestId: randomUUID(), payload }).success;

    expect(parse("conversation.group.set", { conversationId, group: { id: "bad id", name: "x" } })).toBe(false);
    expect(parse("conversation.group.set", { conversationId, group: { id: "ok", name: "x".repeat(81) } })).toBe(false);
    expect(parse("conversation.group.set", { conversationId, group: { id: "ok", name: "two\nlines" } })).toBe(false);
    expect(parse("conversation.group.set", { conversationId, group: IOS, order: 3 })).toBe(false);
    expect(parse("conversation.group.set", { conversationId })).toBe(false);
    expect(parse("conversation.group.dissolve", { groupId: "" })).toBe(false);
    expect(parse("conversation.group.restore", { previous: { group: IOS, members: [] }, leavingGroupId: null })).toBe(false);
    expect(parse("conversation.group.move", { conversationId, offset: 2, amongConversationIds: [] })).toBe(false);
    expect(parse("conversation.group.set", { conversationId, group: null })).toBe(true);
  });
});
