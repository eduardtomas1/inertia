import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

import type { ClientCommand, Conversation, ServerEvent } from "../../src/shared/contracts";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { groupContextIdentity } from "../../src/shared/conversation-group-context";
import { connectRuntime } from "../support/runtime-event-queue";
import { SecureFileTestBroker } from "../support/secure-file-test-broker";
import { startTestRuntime } from "../support/test-runtime";

type CommandWithoutId = ClientCommand extends infer Command
  ? Command extends ClientCommand ? Omit<Command, "requestId"> : never : never;
type Snapshot = Extract<ServerEvent, { type: "snapshot.updated" }>;
type Welcome = Extract<ServerEvent, { type: "server.welcome" }>;

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function start() {
  const root = mkdtempSync(join(tmpdir(), "inertia-group-runtime-"));
  mkdirSync(join(root, "workspace"));
  const runtime = await startTestRuntime({
    dataDirectory: join(root, "data"),
    defaultWorkspacePath: join(root, "workspace"),
    enableProviders: false,
    runtimeGenerationId: "00000000-0000-4000-8000-000000000001:1",
    systemBootId: "test:00000000-0000-4000-8000-000000000001",
    secureFiles: new SecureFileTestBroker(),
  });
  const client = await connectRuntime(runtime.websocketUrl);
  closers.push(async () => {
    client.socket.close();
    await runtime.close();
    rmSync(root, { recursive: true, force: true });
  });
  const request = async (command: CommandWithoutId) => {
    const requestId = randomUUID();
    client.socket.send(JSON.stringify({ ...command, requestId }));
    return client.events.nextForRequest(
      requestId,
      (event): event is Extract<ServerEvent, { type: "request.result" | "request.ok" }> => (
        event.type === "request.result" || event.type === "request.ok"
      ),
      Date.now() + 10_000,
    );
  };
  const listed = async (matches: (conversations: readonly Conversation[]) => boolean): Promise<readonly Conversation[]> => (
    await client.events.next((event): event is Snapshot => (
      event.type === "snapshot.updated" && matches(event.snapshot.conversations)
    ))
  ).snapshot.conversations;
  const project = await request({ type: "project.create", payload: { name: "Groups", path: join(root, "workspace") } });
  if (project.type !== "request.result" || project.result.kind !== "project.created") throw new Error("Missing project");
  const projectId = project.result.projectId;
  const create = async (title: string, group?: { id: string; name: string }): Promise<string> => {
    const created = await request({
      type: "conversation.create",
      payload: { projectId, title, activate: false, ...(group ? { group } : {}) },
    });
    if (created.type !== "request.result" || created.result.kind !== "conversation.created") throw new Error("Missing chat");
    return created.result.conversationId;
  };
  const current = async (): Promise<readonly Conversation[]> => {
    const reader = await connectRuntime(runtime.websocketUrl);
    const { snapshot } = await reader.events.next((event): event is Welcome => event.type === "server.welcome");
    reader.socket.close();
    return snapshot.conversations;
  };
  return { request, listed, create, current };
}

it("returns a scoped brief and a selected draft over the socket without putting notes in snapshots", async () => {
  const { request, create, current } = await start();
  const group = { id: "spring", name: "Spring" };
  const conversationId = await create("Private source title", group);
  const destination = await create("Private destination title", group);
  const chats = await current();
  const target = groupContextIdentity(chats.find((chat) => chat.id === destination)!);
  const anchor = { conversationId, projectId: target.projectId, groupId: group.id };
  const loaded = await request({ type: "conversation.group.context.get", payload: anchor });
  if (loaded.type !== "request.result" || loaded.result.kind !== "conversation.group.context") throw new Error("Missing brief");
  const saved = await request({ type: "conversation.group.context.save", payload: {
    ...anchor, brief: "Local brief", decisions: "Keep it local", changes: [], expectedRevision: loaded.result.revision,
  } });
  if (saved.type !== "request.result" || saved.result.kind !== "conversation.group.context") throw new Error("Missing save");
  expect(parseServerEvent(saved)).toEqual(saved);
  const inserted = await request({ type: "conversation.group.context.draft", payload: {
    ...anchor, expectedRevision: saved.result.revision, target, confirmedDestination: true,
    selection: { brief: false, decisions: true, members: [] },
  } });
  expect(parseServerEvent(inserted)).toMatchObject({ result: {
    kind: "conversation.group.context.draft", target, text: "Group notes (for reference)\n\nDecisions\nKeep it local",
  } });
  expect(await current()).toEqual(chats);
});

it("creates a chat in a group under the group's stored name and leaves it awake beside snoozed members", async () => {
  const { request, listed, create } = await start();
  const member = await create("Member");
  await request({
    type: "conversation.group.set",
    payload: { conversationId: member, group: { id: "release", name: "Release" }, expectedGroupId: null },
  });
  await request({ type: "conversation.group.rename", payload: { groupId: "release", name: "Ship v1" } });
  await request({
    type: "conversation.update",
    payload: { conversationId: member, snoozedUntil: "2999-01-01T09:00:00.000Z" },
  });

  const created = await create("Started from the group menu", { id: "release", name: "Release" });

  const conversations = await listed((all) => all.some(({ id, group }) => id === created && group !== undefined));
  const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]));
  expect(byId.get(created)?.group).toEqual({ id: "release", name: "Ship v1", order: 2 });
  expect(byId.get(created)?.snoozedUntil ?? null).toBeNull();
  expect(byId.get(member)).toMatchObject({
    group: { id: "release", name: "Ship v1", order: 1 },
    snoozedUntil: "2999-01-01T09:00:00.000Z",
  });
});

it("undoes ungrouping and settling a whole group exactly, unread mark and archived chat included", async () => {
  const { request, create, current } = await start();
  const group = { id: "release", name: "Release" };
  const unread = await create("Unread", group);
  const archived = await create("Archived", group);
  const last = await create("Last", group);
  await request({ type: "conversation.archive", payload: { conversationId: archived } });
  for (const conversationId of [unread, last]) {
    await request({ type: "conversation.update", payload: { conversationId, snoozedUntil: "2999-01-01T09:00:00.000Z" } });
  }
  await request({ type: "conversation.update", payload: { conversationId: last, snoozedUntil: null } });
  await request({ type: "conversation.mark-unread", payload: { conversationId: unread } });
  const before = await current();
  expect(before.find(({ id }) => id === unread)?.markedUnreadAt).toEqual(expect.any(String));

  const dissolved = await request({ type: "conversation.group.dissolve", payload: { groupId: group.id } });
  if (dissolved.type !== "request.result" || dissolved.result.kind !== "conversation.group.changed") throw new Error("Missing result");
  expect(dissolved.result.previous).toEqual({
    group,
    members: [
      { conversationId: unread, order: 1 },
      { conversationId: archived, order: 2 },
      { conversationId: last, order: 3 },
    ],
  });
  expect((await current()).filter((conversation) => conversation.group)).toEqual([]);
  const restored = await request({
    type: "conversation.group.restore",
    payload: { previous: dissolved.result.previous!, leavingGroupId: null },
  });
  expect(restored).toMatchObject({ result: { snoozed: null } });
  expect(await current()).toEqual(before);

  for (const conversationId of [unread, last]) {
    await request({ type: "conversation.settle", payload: { conversationId } });
  }
  expect((await current()).every(({ settledAt, snoozedUntil }) => settledAt !== null && !snoozedUntil)).toBe(true);
  await request({
    type: "conversation.settled.restore",
    payload: {
      conversations: before
        .filter(({ group: member }) => member?.id === group.id)
        .map(({ id, settledAt, markedUnreadAt, lastViewedAt, snoozedUntil }) => ({
          conversationId: id,
          settledAt,
          markedUnreadAt: markedUnreadAt ?? null,
          lastViewedAt,
          snoozedUntil: snoozedUntil ?? null,
        })),
    },
  });
  const state = (conversations: readonly Conversation[]) => Object.fromEntries(
    conversations.map(({ id, settledAt, markedUnreadAt, lastViewedAt, snoozedUntil }) => [
      id,
      { settledAt, markedUnreadAt, lastViewedAt, snoozedUntil },
    ]),
  );
  expect(state(await current())).toEqual(state(before));
});

it("changes several chats in one request, refuses the whole request, and puts them all back", async () => {
  const { request, create, current } = await start();
  const group = { id: "release", name: "Release" };
  const grouped = await create("Grouped", group);
  const loose = await create("Loose");
  const archived = await create("Archived");
  await request({ type: "conversation.mark-unread", payload: { conversationId: loose } });
  await request({ type: "conversation.archive", payload: { conversationId: archived } });
  const before = await current();
  const places = (conversations: readonly Conversation[]) => Object.fromEntries(
    conversations.map(({ updatedAt: _updatedAt, ...conversation }) => [conversation.id, conversation]),
  );

  for (const change of [
    { kind: "settle", settled: true },
    { kind: "group", group, anchor: null },
  ] as const) {
    const changed = await request({ type: "conversation.selection.change", payload: { conversationIds: [loose, grouped], change } });
    if (changed.type !== "request.result" || changed.result.kind !== "conversation.selection.changed") throw new Error("Missing result");
    expect(changed.result.previous.map(({ conversationId }) => conversationId)).toEqual([loose, grouped]);
    expect(parseServerEvent(changed)).toEqual(changed);
    const { kind: _kind, ...restore } = changed.result;
    await request({ type: "conversation.selection.restore", payload: restore });
    expect(places(await current())).toEqual(places(before));
  }

  await expect(request({
    type: "conversation.selection.change",
    payload: { conversationIds: [loose, archived], change: { kind: "settle", settled: true } },
  })).rejects.toThrow();
  expect(places(await current())).toEqual(places(before));
});
