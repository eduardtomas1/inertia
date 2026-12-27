import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentApprovalDecision } from "../../src/server/provider/interactions";
import { AGENT_THREAD_TOOL_DEFINITIONS } from "../../src/server/runtime/agent-thread-tool-definitions";
import {
  GROUP_CONVERSATION_TOOL_DEFINITION,
  GROUP_CONVERSATION_TOOL_NAME,
} from "../../src/server/runtime/conversation-group-tool";
import { SUBAGENT_WITHHELD_TOOLS } from "../../src/server/provider/host-tool-exposure";
import {
  createDelegationManagerFixture,
  errorCode,
  parsed,
  type DelegationManagerFixture,
} from "../support/delegation-manager-fixture";

const GROUP = { id: "release-notes", name: "Release notes" };

let fixture: DelegationManagerFixture | null = null;

async function open(): Promise<DelegationManagerFixture> {
  fixture = await createDelegationManagerFixture();
  return fixture;
}

afterEach(async () => {
  await fixture?.close();
  fixture = null;
});

function sibling(f: DelegationManagerFixture, title: string) {
  return f.store.createConversation(f.source.projectId, title);
}

interface ListedChat {
  conversationId: string;
  group?: { id: string; name: string };
}

describe("inertia_group_conversation", () => {
  it("is a deferred orchestration tool that delegated agents are not offered", () => {
    expect(AGENT_THREAD_TOOL_DEFINITIONS).toContain(GROUP_CONVERSATION_TOOL_DEFINITION);
    expect(GROUP_CONVERSATION_TOOL_DEFINITION.readOnly).toBe(false);
    expect(GROUP_CONVERSATION_TOOL_DEFINITION.alwaysLoad).toBeUndefined();
    expect(SUBAGENT_WITHHELD_TOOLS.has(GROUP_CONVERSATION_TOOL_NAME)).toBe(true);
  });

  it("groups the calling chat by default, without asking for approval", async () => {
    const f = await open();
    const approval = vi.fn(async (): Promise<AgentApprovalDecision> => "approve");
    const updatedAt = f.store.conversation(f.source.id).updatedAt;
    const result = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: GROUP }, { approval });
    expect(parsed(result)).toEqual({ conversationId: f.source.id, group: GROUP, changed: true });
    expect(approval).not.toHaveBeenCalled();
    expect(f.store.conversation(f.source.id).group).toEqual({ ...GROUP, order: 1 });
    expect(f.store.conversation(f.source.id).updatedAt).toBe(updatedAt);
  });

  it("joins a listed group under its current name and reports the group in list, inspect and read", async () => {
    const f = await open();
    const other = sibling(f, "Draft the notes");
    await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: GROUP });
    const joined = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, {
      conversationId: other.id,
      group: { id: GROUP.id, name: "Something else" },
    });
    expect(parsed(joined)).toEqual({ conversationId: other.id, group: GROUP, changed: true });
    expect(f.store.conversation(f.source.id).group?.name).toBe(GROUP.name);
    expect(f.store.conversation(other.id).group).toEqual({ ...GROUP, order: 2 });

    const listed = parsed<{ conversations: ListedChat[] }>(await f.invoke("inertia_list_conversations", {}));
    expect(listed.conversations.map(({ conversationId, group }) => [conversationId, group]).sort()).toEqual(
      [[f.source.id, GROUP], [other.id, GROUP]].sort(),
    );
    const inspected = parsed<{ conversation: ListedChat }>(
      await f.invoke("inertia_inspect_conversation", { conversationId: other.id }),
    );
    expect(inspected.conversation.group).toEqual(GROUP);
    const read = parsed<ListedChat>(await f.invoke("inertia_read_conversation", { conversationId: other.id }));
    expect(read.group).toEqual(GROUP);
  });

  it("leaves an ungrouped chat's results without a group field", async () => {
    const f = await open();
    const listed = parsed<{ conversations: ListedChat[] }>(await f.invoke("inertia_list_conversations", {}));
    expect(listed.conversations).toHaveLength(1);
    expect(listed.conversations[0]).not.toHaveProperty("group");
  });

  it("accepts the group as a JSON string", async () => {
    const f = await open();
    const result = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: JSON.stringify(GROUP) });
    expect(parsed(result)).toMatchObject({ group: GROUP, changed: true });
  });

  it("reports no change when the chat is already in that group", async () => {
    const f = await open();
    await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: GROUP });
    const again = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: GROUP });
    expect(parsed(again)).toEqual({ conversationId: f.source.id, group: GROUP, changed: false });
  });

  it("refuses a chat that is in another group until it has been taken out", async () => {
    const f = await open();
    await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: GROUP });
    const refused = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: { id: "billing", name: "Billing" } });
    expect(errorCode(refused)).toBe("host_tool_failed");
    expect(refused.text).toContain("already in another group");
    expect(f.store.conversation(f.source.id).group?.id).toBe(GROUP.id);

    const removed = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: null });
    expect(parsed(removed)).toEqual({ conversationId: f.source.id, group: null, changed: true });
    expect(f.store.conversation(f.source.id).group).toBeUndefined();
    const moved = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: { id: "billing", name: "Billing" } });
    expect(parsed(moved)).toMatchObject({ group: { id: "billing", name: "Billing" }, changed: true });
  });

  it("reports no change when taking out a chat that has no group", async () => {
    const f = await open();
    const result = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: null });
    expect(parsed(result)).toEqual({ conversationId: f.source.id, group: null, changed: false });
  });

  it("refuses chats outside the project, sub-agent chats, watchers and delegated callers", async () => {
    const f = await open();
    const elsewhere = f.store.createProject("Other project", f.store.project(f.source.projectId).path);
    const foreign = f.store.createConversation(elsewhere.id, "Foreign chat");
    const outside = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { conversationId: foreign.id, group: GROUP });
    expect(errorCode(outside)).toBe("host_tool_failed");
    expect(outside.text).toContain("current-project authority");
    expect(f.store.conversation(foreign.id).group).toBeUndefined();

    const child = sibling(f, "Sub-agent");
    f.database.exec("DROP TRIGGER conversations_lineage_immutable");
    f.database.prepare("UPDATE conversations SET parent_conversation_id = ?, relationship_to_parent = 'subagent' WHERE id = ?")
      .run(f.source.id, child.id);
    const nested = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { conversationId: child.id, group: GROUP });
    expect(errorCode(nested)).toBe("host_tool_failed");
    expect(nested.text).toContain("only top-level chats");

    const watcher = sibling(f, "Watcher");
    f.database.prepare(`
      INSERT INTO watcher_links (
        id, watcher_conversation_id, watched_conversation_id, project_id, preset, sharing_json, budgets_json,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'reviewer', '{}', '{}', 'watching', ?, ?)
    `).run(randomUUID(), watcher.id, f.source.id, watcher.projectId, watcher.createdAt, watcher.createdAt);
    const watching = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { conversationId: watcher.id, group: GROUP });
    expect(errorCode(watching)).toBe("host_tool_failed");
    expect(watching.text).toContain("A watcher stays with the chat it watches");
    expect(f.store.conversation(watcher.id).group).toBeUndefined();

    const childTurn = f.beginTurn(child.id);
    const asChild = await f.invokeAs(
      { conversation: f.store.conversation(child.id), turn: childTurn },
      GROUP_CONVERSATION_TOOL_NAME,
      { conversationId: f.source.id, group: GROUP },
    );
    expect(errorCode(asChild)).toBe("subagent_scope");
    expect(f.store.conversation(f.source.id).group).toBeUndefined();
  });

  it("refuses an archived chat", async () => {
    const f = await open();
    const archived = sibling(f, "Archived");
    f.database.prepare("UPDATE conversations SET archived_at = ? WHERE id = ?").run(archived.createdAt, archived.id);
    const refused = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { conversationId: archived.id, group: GROUP });
    expect(errorCode(refused)).toBe("host_tool_failed");
    expect(f.store.conversation(archived.id).group).toBeUndefined();
  });

  it("does not join or reveal a group that only another project uses", async () => {
    const f = await open();
    const elsewhere = f.store.createProject("Other project", f.store.project(f.source.projectId).path);
    const foreign = f.store.createConversation(elsewhere.id, "Foreign chat");
    f.store.conversationGroups.set({ conversationId: foreign.id, group: { id: GROUP.id, name: "Private plans" } });
    const refused = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: GROUP });
    expect(errorCode(refused)).toBe("host_tool_failed");
    expect(refused.text).toContain("already used outside this project");
    expect(refused.text).not.toContain("Private plans");
    expect(f.store.conversation(f.source.id).group).toBeUndefined();
  });

  it("rejects malformed arguments in the shared field form", async () => {
    const f = await open();
    for (const args of [
      {},
      { group: { id: "has space", name: "Name" } },
      { group: { id: "ok", name: "  " } },
      { group: { id: "ok", name: "x".repeat(81) } },
      { group: { id: "ok" } },
      { group: GROUP, conversationId: "not-a-uuid" },
      { group: GROUP, extra: true },
    ]) {
      const result = await f.invoke(GROUP_CONVERSATION_TOOL_NAME, args);
      expect(errorCode(result)).toBe("invalid_arguments");
    }
    expect(f.store.conversation(f.source.id).group).toBeUndefined();
  });

  it("leaves a chat the agent starts ungrouped while the starting chat has no group", async () => {
    const f = await open();

    const started = parsed<{ conversationId: string }>(
      await f.invoke("inertia_create_conversation", { title: "First child", prompt: "Work" }),
    );

    expect(f.store.conversation(f.source.id).group).toBeUndefined();
    expect(f.store.conversation(started.conversationId).group).toBeUndefined();
  });

  it("puts a chat the agent starts into the starting chat's group, and stops once the starting chat is taken out", async () => {
    const f = await open();
    await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: GROUP });
    const first = parsed<{ conversationId: string }>(
      await f.invoke("inertia_create_conversation", { title: "First child", prompt: "Work" }),
    );
    expect(f.store.conversation(first.conversationId).group).toEqual({ ...GROUP, order: 2 });

    await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: null });
    const second = parsed<{ conversationId: string }>(
      await f.invoke("inertia_create_conversation", { title: "Second child", prompt: "Work" }),
    );

    expect(f.store.conversation(f.source.id).group).toBeUndefined();
    expect(f.store.conversation(second.conversationId).group).toBeUndefined();
    expect(f.store.conversation(first.conversationId).group).toEqual({ ...GROUP, order: 2 });
  });

  it("keeps delegated children out of the parent's group", async () => {
    const f = await open();
    await f.invoke(GROUP_CONVERSATION_TOOL_NAME, { group: GROUP });
    const task = parsed<{ conversationId: string }>(
      await f.invoke("inertia_delegate_task", { title: "Check the build", task: "Run the build and report." }),
    );
    expect(f.store.conversation(task.conversationId).group).toBeUndefined();
    expect(f.store.conversation(f.source.id).group).toEqual({ ...GROUP, order: 1 });
  });
});
