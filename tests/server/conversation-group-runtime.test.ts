import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

import type { ClientCommand, Conversation, ServerEvent } from "../../src/shared/contracts";
import { connectRuntime } from "../support/runtime-event-queue";
import { SecureFileTestBroker } from "../support/secure-file-test-broker";
import { startTestRuntime } from "../support/test-runtime";

type CommandWithoutId = ClientCommand extends infer Command
  ? Command extends ClientCommand ? Omit<Command, "requestId"> : never : never;
type Snapshot = Extract<ServerEvent, { type: "snapshot.updated" }>;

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
  return { request, listed, create };
}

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
