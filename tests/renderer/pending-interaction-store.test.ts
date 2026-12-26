import { describe, expect, it, vi } from "vitest";

import type { AgentApprovalRequest, AgentInputRequest, ChatMessage, ServerEvent } from "../../src/shared/contracts";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";

const child = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const approval = { id: "approval-1", conversationId: child, runId: "run", turnId: "turn" } as AgentApprovalRequest;
const input = { id: "input-1", conversationId: child, runId: "run", turnId: "turn" } as AgentInputRequest;
const secret = (status: "pending" | "saved" | "declined", overrides: Partial<ChatMessage> = {}) => ({
  id: "message-secret", conversationId: child, turnId: "turn", role: "system", content: "Asked for a secret: Deploy token",
  secretRequest: { requestId: "secret-1", title: "Deploy token", status },
  ...overrides,
}) as ChatMessage;
const persisted = (message: ChatMessage) => ({ type: "conversation.message.persisted", message }) as ServerEvent;
const welcome = { type: "server.welcome" } as ServerEvent;
const synced = { type: "runtime.sync.completed" } as ServerEvent;

describe("pending interaction store", () => {
  it("tracks requests until they resolve", () => {
    const store = new PendingInteractionStore();
    store.apply({ type: "agent.approval.requested", request: approval } as ServerEvent);
    store.apply({ type: "agent.input.requested", request: input } as ServerEvent);
    expect(store.approvals()).toEqual([approval]);
    expect(store.inputs()).toEqual([input]);
    store.apply({ type: "agent.approval.resolved", conversationId: child, requestId: "approval-1" } as ServerEvent);
    store.apply({ type: "agent.input.resolved", conversationId: child, requestId: "input-1" } as ServerEvent);
    expect(store.approvals()).toEqual([]);
    expect(store.inputs()).toEqual([]);
  });

  it("tells subscribers when a request arrives, changes or resolves and stays quiet otherwise", () => {
    const store = new PendingInteractionStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.apply({ type: "agent.approval.requested", request: approval } as ServerEvent);
    expect(listener).toHaveBeenCalledTimes(1);
    store.apply({ type: "agent.approval.requested", request: { ...approval, title: "Run again" } } as ServerEvent);
    expect(listener).toHaveBeenCalledTimes(2);
    store.apply(welcome);
    store.apply({ type: "agent.input.resolved", conversationId: child, requestId: "missing" } as ServerEvent);
    expect(listener).toHaveBeenCalledTimes(2);
    store.apply(synced);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(store.approvals()).toEqual([]);
    unsubscribe();
    store.apply({ type: "agent.input.requested", request: input } as ServerEvent);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("holds a secret request from the message that asks for it until that message says it is answered", () => {
    const store = new PendingInteractionStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.apply(persisted({ id: "plain", conversationId: child, turnId: "turn", role: "system", content: "A notice" } as ChatMessage));
    store.apply(persisted(secret("saved")));
    expect(listener).not.toHaveBeenCalled();
    store.apply(persisted(secret("pending")));
    expect(store.secrets()).toEqual([secret("pending")]);
    store.apply(persisted(secret("declined")));
    expect(store.secrets()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("keeps a request in its place when it is sent again, so every reader names the same one first", () => {
    const store = new PendingInteractionStore();
    const second = { ...approval, id: "approval-2" };
    const again = { ...approval, title: "Run again" };
    for (const request of [approval, second, again]) store.apply({ type: "agent.approval.requested", request } as ServerEvent);
    expect(store.approvals()).toEqual([again, second]);
  });

  it("drops every request of a turn that ended and hands out the same list until something changes", () => {
    const store = new PendingInteractionStore();
    const next = { ...approval, id: "approval-next", turnId: "turn-next" };
    store.apply({ type: "agent.approval.requested", request: approval } as ServerEvent);
    store.apply({ type: "agent.approval.requested", request: next } as ServerEvent);
    store.apply({ type: "agent.input.requested", request: input } as ServerEvent);
    store.apply(persisted(secret("pending")));
    const before = store.approvals();
    store.apply({ type: "agent.completed", conversationId: "another-chat", runId: "run", turnId: "turn" } as ServerEvent);
    expect(store.approvals()).toBe(before);
    store.apply({ type: "agent.failed", conversationId: child, runId: "run", turnId: "turn" } as ServerEvent);
    expect(store.approvals()).toEqual([next]);
    expect(store.inputs()).toEqual([]);
    expect(store.secrets()).toEqual([]);
  });

  it("keeps what a reconnect hydrates again and drops what it does not", () => {
    const store = new PendingInteractionStore();
    const stale = { ...approval, id: "approval-stale" };
    store.apply({ type: "agent.approval.requested", request: approval } as ServerEvent);
    store.apply({ type: "agent.approval.requested", request: stale } as ServerEvent);
    store.apply({ type: "agent.input.requested", request: input } as ServerEvent);
    store.apply(persisted(secret("pending")));
    store.apply(welcome);
    store.apply({ type: "agent.approval.requested", request: approval } as ServerEvent);
    expect(store.approvals()).toHaveLength(2);
    store.apply(synced);
    expect(store.approvals()).toEqual([approval]);
    expect(store.inputs()).toEqual([]);
    expect(store.secrets()).toEqual([]);
  });
});
