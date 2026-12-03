import { describe, expect, it } from "vitest";

import { hostToolActivityTitle } from "../../src/shared/activity-display";
import { HOST_TOOL_LABEL_SPECS } from "../../src/shared/host-tool-labels";

describe("hostToolActivityTitle", () => {
  it("recognizes every provider prefix variant for Inertia host tools", () => {
    const opencode2Prefix = "inertia_0123456789abcdef0123456789abcdef_";
    const prefixes = [
      "",
      "Tool · ",
      "mcp__inertia-chat-manager__",
      "mcp_inertia-chat-manager_",
      "inertia-chat-manager_",
      "inertia-chat-manager.",
      "inertia-chat-manager/",
      "inertia-chat-manager: ",
      "inertia-chat-secrets:",
      "inertia-chat-secrets/",
      "inertia-chat-secrets.",
      "inertia-chat-waits:",
      "inertia-chat-waits/",
      "inertia-chat-waits.",
      opencode2Prefix,
      `Tool · ${opencode2Prefix}`,
      `mcp_${opencode2Prefix}`,
      "mcp__inertia__",
      "mcp_inertia_",
      "inertia__",
      "inertia:",
      "inertia/",
      "inertia.",
    ];

    for (const prefix of prefixes) {
      expect(hostToolActivityTitle({
        kind: "tool",
        title: `${prefix}inertia_delegate_task`,
        status: "running",
      }), prefix).toBe("Delegating a task");
      expect(hostToolActivityTitle({
        kind: "tool",
        title: `${prefix}inertia_delegate_task`,
        status: "completed",
      }), prefix).toBe("Delegated a task");
      expect(hostToolActivityTitle({
        kind: "tool",
        title: `${prefix}inertia_delegate_task`,
        status: "failed",
      }), prefix).toBe("Could not delegate a task");
    }
  });

  it("labels proxy search and proxy call tools", () => {
    expect(hostToolActivityTitle({
      kind: "tool",
      title: "mcp__inertia-chat-manager__inertia_tool_search",
      status: "running",
    })).toBe("Finding Inertia tools");
    expect(hostToolActivityTitle({
      kind: "tool",
      title: "inertia-chat-waits/inertia_tool_call",
      status: "running",
    })).toBe("Running an Inertia tool");
    expect(hostToolActivityTitle({
      kind: "tool",
      title: "mcp__inertia__inertia_tool_call",
      status: "completed",
    })).toBe("Ran an Inertia tool");
  });

  it("labels a proxied call by the tool it ran, with queue and schedule details, and falls back to the generic label", () => {
    const proxied = (status: "running" | "completed" | "failed", detail: string | null) => hostToolActivityTitle({
      kind: "tool", title: "mcp__inertia__inertia_tool_call", status, detail,
    });
    expect(proxied("running", JSON.stringify({ name: "inertia_create_conversation", arguments: { title: "Hi" } }))).toBe("Starting a chat");
    expect(proxied("completed", JSON.stringify({ name: "inertia_create_conversation", arguments: {} }))).toBe("Started a chat");
    expect(proxied("failed", JSON.stringify({ name: "inertia_list_conversations" }))).toBe("Could not list chats");
    expect(proxied("completed", JSON.stringify({ name: "inertia_queue", arguments: { action: "reorder" } }))).toBe("Reordered queued messages");
    expect(proxied("running", JSON.stringify({ name: "inertia_schedule_task", arguments: { scheduledTaskId: "task-1" } })))
      .toBe(hostToolActivityTitle({ kind: "tool", title: "inertia_schedule_task", status: "running", detail: JSON.stringify({ scheduledTaskId: "task-1" }) }));
    expect(proxied("running", JSON.stringify({ name: "inertia_schedule_task", arguments: { title: "Daily" } }))).toBe("Scheduling a task");
    expect(proxied("completed", JSON.stringify({ name: "inertia_not_a_tool" }))).toBe("Ran an Inertia tool");
    expect(proxied("completed", JSON.stringify({ name: "inertia_tool_call" }))).toBe("Ran an Inertia tool");
    expect(proxied("completed", null)).toBe("Ran an Inertia tool");
    expect(proxied("completed", JSON.stringify({ arguments: { name: "inertia_create_conversation" }, name: "inertia_list_conversations" })))
      .toBe("Listed chats");
    expect(proxied("completed", JSON.stringify({ arguments: { name: "inertia_create_conversation" } }))).toBe("Ran an Inertia tool");
  });

  it("labels a proxied call from a truncated detail by its top-level name only", () => {
    const proxied = (detail: string) => hostToolActivityTitle({
      kind: "tool", title: "mcp__inertia__inertia_tool_call", status: "completed", detail,
    });
    const long = "x".repeat(400);
    const truncate = (value: unknown) => JSON.stringify(value).slice(0, -20);
    expect(proxied(truncate({ name: "inertia_create_conversation", arguments: { title: long } }))).toBe("Started a chat");
    expect(proxied(truncate({ arguments: { name: "inertia_create_conversation", note: "{\"name\":\"inertia_queue\"" },
      name: "inertia_list_conversations", extra: long }))).toBe("Listed chats");
    expect(proxied(truncate({ arguments: { name: "inertia_create_conversation", title: long }, name: "inertia_list_conversations" })))
      .toBe("Ran an Inertia tool");
    expect(proxied(truncate({ arguments: { items: [{ name: "inertia_create_conversation" }], title: long } }))).toBe("Ran an Inertia tool");
    expect(proxied('{"name":"inertia_create_conv')).toBe("Ran an Inertia tool");
    expect(proxied('name: "inertia_create_conversation"')).toBe("Ran an Inertia tool");
    expect(proxied('  {"name": "inertia_list_conversations", "arguments": {"a": 1')).toBe("Listed chats");
  });

  it("supports per-action labels for inertia_queue and create vs update for inertia_schedule_task", () => {
    const cases = [
      ["list", "Listing queued messages", "Listed queued messages", "Could not list queued messages"],
      ["read", "Reading queued message", "Read queued message", "Could not read queued message"],
      ["edit", "Editing queued message", "Edited queued message", "Could not edit queued message"],
      ["cancel", "Cancelling queued message", "Cancelled queued message", "Could not cancel queued message"],
      ["reorder", "Reordering queued messages", "Reordered queued messages", "Could not reorder queued messages"],
      ["promote_to_steer", "Promoting queued message", "Promoted queued message", "Could not promote queued message"],
    ] as const;

    for (const [action, running, done, failed] of cases) {
      expect(hostToolActivityTitle({
        kind: "tool",
        title: "inertia_queue",
        status: "running",
        detail: JSON.stringify({ action }),
      })).toBe(running);
      expect(hostToolActivityTitle({
        kind: "tool",
        title: `inertia_queue: ${action}`,
        status: "completed",
      })).toBe(done);
      expect(hostToolActivityTitle({
        kind: "tool",
        title: "mcp__inertia-chat-manager__inertia_queue",
        status: "failed",
        detail: `action: ${action}`,
      })).toBe(failed);
    }

    expect(hostToolActivityTitle({
      kind: "tool",
      title: "inertia_schedule_task",
      status: "running",
      detail: JSON.stringify({ title: "Daily brief" }),
    })).toBe("Scheduling a task");
    expect(hostToolActivityTitle({
      kind: "tool",
      title: "inertia_schedule_task",
      status: "running",
      detail: JSON.stringify({ scheduledTaskId: "11111111-1111-4111-8111-111111111111", title: "Daily brief" }),
    })).toBe("Updating scheduled task");
    expect(hostToolActivityTitle({
      kind: "tool",
      title: "inertia_schedule_task: update",
      status: "completed",
    })).toBe("Updated scheduled task");
  });

  it("covers every registered label entry and rejects non-Inertia tool prefixes", () => {
    expect(Object.keys(HOST_TOOL_LABEL_SPECS).length).toBeGreaterThanOrEqual(60);
    expect(hostToolActivityTitle({ kind: "tool", title: "mcp__other__inertia_delegate_task", status: "running" })).toBeNull();
    expect(hostToolActivityTitle({ kind: "tool", title: "other_inertia_delegate_task", status: "running" })).toBeNull();
    expect(hostToolActivityTitle({ kind: "tool", title: "inertia_not_a_real_tool", status: "running" })).toBeNull();
    expect(hostToolActivityTitle({ kind: "command", title: "inertia_delegate_task", status: "running" })).toBeNull();
  });
});
