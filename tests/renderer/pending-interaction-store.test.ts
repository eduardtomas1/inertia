import { describe, expect, it } from "vitest";

import type { AgentApprovalRequest, AgentInputRequest, ServerEvent } from "../../src/shared/contracts";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";

const child = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const approval = { id: "approval-1", conversationId: child, runId: "run", turnId: "turn" } as AgentApprovalRequest;
const input = { id: "input-1", conversationId: child, runId: "run", turnId: "turn" } as AgentInputRequest;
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

  it("keeps what a reconnect hydrates again and drops what it does not", () => {
    const store = new PendingInteractionStore();
    const stale = { ...approval, id: "approval-stale" };
    store.apply({ type: "agent.approval.requested", request: approval } as ServerEvent);
    store.apply({ type: "agent.approval.requested", request: stale } as ServerEvent);
    store.apply({ type: "agent.input.requested", request: input } as ServerEvent);
    store.apply(welcome);
    store.apply({ type: "agent.approval.requested", request: approval } as ServerEvent);
    expect(store.approvals()).toHaveLength(2);
    store.apply(synced);
    expect(store.approvals()).toEqual([approval]);
    expect(store.inputs()).toEqual([]);
  });
});
