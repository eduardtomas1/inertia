import { describe, expect, it, vi } from "vitest";

import { MAX_AGENT_PLAN_STEPS } from "../../src/shared/agent-plan";
import type { AgentPlan, SubagentTrace } from "../../src/shared/contracts";
import type { RuntimeStore } from "../../src/server/database";
import type {
  ProviderActivityEvent,
  ProviderSubagentEvent,
} from "../../src/server/provider/contracts";
import { defaultTurnScheduler } from "../../src/server/runtime/turns/turn-controller-support";
import {
  TurnProviderEventProjector,
} from "../../src/server/runtime/turns/turn-provider-event-projector";
import {
  linkedProviderActivity,
  linkProviderActivity,
  MAX_PROVIDER_ACTIVITY_LINKS,
  TurnActivityProjection,
} from "../../src/server/runtime/turns/turn-activity-projection";
import type {
  ActiveTurn,
  TurnControllerHooks,
} from "../../src/server/runtime/turns/turn-controller-types";

function event(
  sequence: number,
  providerStatus: string,
  status: ProviderSubagentEvent["status"],
  isLive: boolean,
): ProviderSubagentEvent {
  return {
    providerId: "codex",
    conversationId: "conversation-1",
    runId: "run-1",
    turnId: "turn-1",
    type: "subagent",
    sequence,
    providerTaskId: null,
    providerAgentId: "child-1",
    parentProviderAgentId: null,
    parentProviderToolUseId: null,
    providerToolUseId: "spawn-1",
    providerRole: "reviewer",
    providerName: "State reviewer",
    providerStatus,
    status,
    isLive,
    description: "Preserve exact state.",
    progress: null,
    result: status === "interrupted" ? "Provider interrupted the child." : null,
  };
}

describe("TurnProviderEventProjector delegated-agent state", () => {
  it("persists and broadcasts exact queued and interrupted provider states", () => {
    const upsertSubagentTrace = vi.fn((
      input: Parameters<RuntimeStore["upsertSubagentTrace"]>[0],
    ) => ({
      changed: true,
      trace: {
        ...input,
        id: "trace-1",
        parentTraceId: null,
        providerStatus: input.providerStatus ?? null,
        createdAt: "2030-01-01T00:00:00.000Z",
        updatedAt: "2030-01-01T00:00:01.000Z",
      } as SubagentTrace,
    }));
    const broadcast = vi.fn();
    const projector = new TurnProviderEventProjector({
      store: { orchestration: { acknowledge: vi.fn() }, upsertSubagentTrace } as unknown as RuntimeStore,
      hooks: {
        broadcast,
        broadcastSnapshot: vi.fn(),
      } as unknown as TurnControllerHooks,
      agentPlans: new Map(),
      streams: {} as never,
      activities: {} as never,
      interactions: {} as never,
      scheduler: defaultTurnScheduler(),
      now: () => "2030-01-01T00:00:01.000Z",
      transition: () => false,
      observeSubagent: () => false,
      failReusedSession: () => undefined,
    });
    const active = {
      conversation: { id: "conversation-1" },
      turn: {
        id: "turn-1",
        runId: "run-1",
        providerId: "codex",
      },
    } as ActiveTurn;

    projector.project(active, event(1, "pendingInit", "queued", true));
    projector.project(active, event(2, "interrupted", "interrupted", false));

    expect(upsertSubagentTrace).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        providerStatus: "pendingInit",
        status: "queued",
        isLive: true,
      }),
    );
    expect(upsertSubagentTrace).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        providerStatus: "interrupted",
        status: "interrupted",
        isLive: false,
      }),
    );
    expect(broadcast).toHaveBeenLastCalledWith({
      type: "agent.subagent.updated",
      trace: expect.objectContaining({
        providerStatus: "interrupted",
        status: "interrupted",
      }),
    });
  });

  it("records an executed model without changing the turn's run state", () => {
    const recordExecutedModel = vi.fn();
    const transition = vi.fn(() => true);
    const applyProviderMetadata = vi.fn();
    const projector = new TurnProviderEventProjector({
      store: { turnLedgerRepository: { recordExecutedModel } } as unknown as RuntimeStore,
      hooks: { broadcast: vi.fn(), broadcastSnapshot: vi.fn(), applyProviderMetadata } as unknown as TurnControllerHooks,
      agentPlans: new Map(),
      streams: {} as never,
      activities: {} as never,
      interactions: {} as never,
      scheduler: defaultTurnScheduler(),
      now: () => "2030-01-01T00:00:01.000Z",
      transition,
      observeSubagent: () => false,
      failReusedSession: () => undefined,
    });
    const active = {
      conversation: { id: "conversation-1" },
      turn: { id: "turn-1", runId: "run-1", providerId: "codex" },
    } as ActiveTurn;

    projector.project(active, {
      providerId: "codex",
      conversationId: "conversation-1",
      runId: "run-1",
      turnId: "turn-1",
      type: "metadata",
      metadata: { executedModel: "gpt-5-mini-rerouted" },
      source: "provider",
      complete: false,
    });

    expect(recordExecutedModel).toHaveBeenCalledWith("turn-1", "gpt-5-mini-rerouted");
    expect(transition).not.toHaveBeenCalled();
    expect(applyProviderMetadata).not.toHaveBeenCalled();
  });

  it("records nothing for a session reported by an attempt that is no longer current", () => {
    const stale = { reason: "attempt-superseded", runId: "run-1", observedAttemptId: "old", currentAttemptId: "new" };
    const observeSession = vi.fn((_turn: unknown, sessionId: string) => sessionId === "late-session" ? stale : null);
    const updateConversation = vi.fn();
    const projector = new TurnProviderEventProjector({
      store: { orchestration: { backings: { observeSession } }, updateConversation } as unknown as RuntimeStore,
      hooks: { broadcast: vi.fn(), broadcastSnapshot: vi.fn() } as unknown as TurnControllerHooks,
      agentPlans: new Map(), streams: {} as never, activities: {} as never, interactions: {} as never,
      scheduler: defaultTurnScheduler(), now: () => "2030-01-01T00:00:01.000Z",
      transition: () => false, observeSubagent: () => false, failReusedSession: () => undefined,
    });
    const active = { conversation: { id: "conversation-1" }, sessionAfter: null, lastUsage: null,
      turn: { id: "turn-1", runId: "run-1", providerId: "codex", continuationIdentity: {} } } as unknown as ActiveTurn;
    const identity = { providerId: "codex", conversationId: "conversation-1", runId: "run-1", turnId: "turn-1" } as const;
    projector.project(active, { ...identity, type: "session", sessionId: "late-session" }, { attemptId: "old" });
    expect(updateConversation).not.toHaveBeenCalled();
    expect(active.sessionAfter).toBeNull();
    projector.project(active, { ...identity, type: "session", sessionId: "current-session" }, { attemptId: "new" });
    expect(updateConversation).toHaveBeenCalledWith("conversation-1", expect.objectContaining({ providerSessionId: "current-session" }));
    expect(active.sessionAfter).toBe("current-session");
  });

  it("does not feed a rejected late descendant revival into run state", () => {
    const terminalTrace = {
      ...event(2, "interrupted", "interrupted", false),
      id: "trace-1",
      parentTraceId: null,
      providerStatus: "interrupted",
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:01.000Z",
    } as SubagentTrace;
    const observeSubagent = vi.fn();
    const broadcast = vi.fn();
    const projector = new TurnProviderEventProjector({
      store: { orchestration: { acknowledge: vi.fn() },
        upsertSubagentTrace: vi.fn(() => ({
          changed: false,
          trace: terminalTrace,
        })),
      } as unknown as RuntimeStore,
      hooks: {
        broadcast,
        broadcastSnapshot: vi.fn(),
      } as unknown as TurnControllerHooks,
      agentPlans: new Map(),
      streams: {} as never,
      activities: {} as never,
      interactions: {} as never,
      scheduler: defaultTurnScheduler(),
      now: () => "2030-01-01T00:00:02.000Z",
      transition: () => false,
      observeSubagent,
      failReusedSession: () => undefined,
    });
    const active = {
      conversation: { id: "conversation-1" },
      turn: {
        id: "turn-1",
        runId: "run-1",
        providerId: "codex",
      },
    } as ActiveTurn;

    projector.project(active, event(3, "running", "running", true));

    expect(broadcast).not.toHaveBeenCalled();
    expect(observeSubagent).not.toHaveBeenCalled();
  });
});

describe("TurnProviderEventProjector delegated-task timeline link", () => {
  function linkedProjector() {
    const upsertSubagentTrace = vi.fn((
      input: Parameters<RuntimeStore["upsertSubagentTrace"]>[0],
    ) => ({
      changed: true,
      trace: {
        ...input,
        id: `trace-${input.providerToolUseId}`,
        parentTraceId: null,
        providerStatus: input.providerStatus ?? null,
        createdAt: "2030-01-01T00:00:00.000Z",
        updatedAt: "2030-01-01T00:00:01.000Z",
      } as SubagentTrace,
    }));
    const projector = new TurnProviderEventProjector({
      store: { upsertSubagentTrace } as unknown as RuntimeStore,
      hooks: { broadcast: vi.fn(), broadcastSnapshot: vi.fn() } as unknown as TurnControllerHooks,
      agentPlans: new Map(),
      streams: {} as never,
      activities: {} as never,
      interactions: {} as never,
      scheduler: defaultTurnScheduler(),
      now: () => "2030-01-01T00:00:01.000Z",
      transition: () => false,
      observeSubagent: () => false,
      failReusedSession: () => undefined,
    });
    return { projector, upsertSubagentTrace };
  }

  it("resolves the row from the provider tool call and ignores an adapter-supplied row", () => {
    const { projector, upsertSubagentTrace } = linkedProjector();
    const active = {
      conversation: { id: "conversation-1" },
      turn: { id: "turn-1", runId: "run-1", providerId: "codex" },
    } as ActiveTurn;
    linkProviderActivity(active, "spawn-1", "activity-row-1");

    projector.project(active, { ...event(1, "running", "running", true), activityId: "forged-row" });
    projector.project(active, {
      ...event(1, "running", "running", true),
      providerAgentId: "child-2",
      providerToolUseId: "spawn-unlinked",
      activityId: "forged-row",
    });

    expect(upsertSubagentTrace).toHaveBeenNthCalledWith(1, expect.objectContaining({ activityId: "activity-row-1" }));
    expect(upsertSubagentTrace).toHaveBeenNthCalledWith(2, expect.objectContaining({ activityId: null }));
  });

  it("keeps the link after the row settles and evicts the oldest link first", () => {
    let created = 0;
    const store = {
      addActivity: vi.fn((activity: object) => ({ ...activity, id: `row-${created += 1}` })),
      updateActivity: vi.fn((id: string, update: object) => ({ id, ...update })),
    };
    const activities = new TurnActivityProjection({
      store: store as unknown as RuntimeStore,
      hooks: { broadcast: vi.fn() } as unknown as TurnControllerHooks,
      scheduler: defaultTurnScheduler(),
      now: () => "2030-01-01T00:00:01.000Z",
      onPersistenceFailure: vi.fn(),
    });
    const active = {
      conversation: { id: "conversation-1", projectId: "project-1", title: "Chat" },
      turn: { id: "turn-1", runId: "run-1", providerId: "claude" },
      runningActivities: new Map(),
      providerActivitiesById: new Map(),
      providerActivityDetailChars: 0,
      providerCommandRuns: new Map(),
      providerOutputActivityIds: new Set(),
      pendingActivityUpdates: new Map(),
      activityFlushTimer: null,
    } as unknown as ActiveTurn;
    const activity = (phase: ProviderActivityEvent["phase"]): ProviderActivityEvent => ({
      providerId: "claude",
      conversationId: "conversation-1",
      runId: "run-1",
      turnId: "turn-1",
      type: "activity",
      kind: "tool",
      phase,
      label: "Agent",
      activityId: "tool-agent",
    });
    activities.record(active, activity("started"), "tool", "running");
    activities.record(active, activity("completed"), "tool", "completed");
    expect(active.providerActivitiesById.size).toBe(0);
    expect(linkedProviderActivity(active, "tool-agent")).toBe("row-1");
    expect(linkedProviderActivity(active, null)).toBeNull();

    for (let index = 0; index < MAX_PROVIDER_ACTIVITY_LINKS; index += 1) {
      linkProviderActivity(active, `tool-${index}`, `row-filler-${index}`);
    }
    expect(active.providerActivityLinks?.size).toBe(MAX_PROVIDER_ACTIVITY_LINKS);
    expect(linkedProviderActivity(active, "tool-agent")).toBeNull();
    expect(linkedProviderActivity(active, `tool-${MAX_PROVIDER_ACTIVITY_LINKS - 1}`))
      .toBe(`row-filler-${MAX_PROVIDER_ACTIVITY_LINKS - 1}`);
  });
});

describe("TurnProviderEventProjector reasoning order", () => {
  it("lands buffered reasoning before events that end thinking, not before thinking progress", () => {
    const calls: string[] = [];
    const base = {
      providerId: "claude" as const,
      conversationId: "conversation-1",
      runId: "run-1",
      turnId: "turn-1",
    };
    const activity = (
      kind: ProviderActivityEvent["kind"],
      phase: ProviderActivityEvent["phase"],
    ): ProviderActivityEvent => ({
      ...base,
      type: "activity",
      kind,
      phase,
      label: `${kind} ${phase}`,
      activityId: `${kind}-activity`,
    });
    const projector = new TurnProviderEventProjector({
      store: { orchestration: { acknowledge: vi.fn() },
        upsertAgentPlan: vi.fn(() => calls.push("persist-plan")),
      } as unknown as RuntimeStore,
      hooks: {
        broadcast: vi.fn((message: { type: string }) => calls.push(message.type)),
        broadcastConversationShell: vi.fn(),
        broadcastSnapshot: vi.fn(),
      } as unknown as TurnControllerHooks,
      agentPlans: new Map(),
      streams: {
        closeAssistantSegment: vi.fn(() => {
          calls.push("close-assistant");
          return false;
        }),
        flush: vi.fn((_active: ActiveTurn, kind: string) => {
          calls.push(`flush-${kind}`);
          return true;
        }),
      } as never,
      activities: {
        record: vi.fn((_active: ActiveTurn, value: ProviderActivityEvent) => ({
          activity: { id: value.activityId },
          runsChanged: false,
        })),
        flushPending: vi.fn(() => calls.push("flush-activities")),
      } as never,
      interactions: {} as never,
      scheduler: defaultTurnScheduler(),
      now: () => "2030-01-01T00:00:01.000Z",
      transition: () => false,
      observeSubagent: () => false,
      failReusedSession: () => undefined,
    });
    const active = {
      conversation: { id: "conversation-1" },
      turn: { id: "turn-1", runId: "run-1", providerId: "claude" },
    } as ActiveTurn;

    projector.project(active, activity("reasoning", "started"));
    projector.project(active, activity("reasoning", "started"));
    expect(calls).toEqual([
      "close-assistant",
      "agent.activity",
      "close-assistant",
      "agent.activity",
    ]);

    calls.length = 0;
    projector.project(active, activity("tool", "started"));
    projector.project(active, activity("reasoning", "completed"));
    projector.project(active, {
      ...base,
      type: "plan",
      explanation: null,
      steps: [{ step: "Verify ordering", status: "inProgress" }],
    });
    expect(calls).toEqual([
      "close-assistant",
      "flush-reasoning",
      "agent.activity",
      "close-assistant",
      "flush-reasoning",
      "agent.activity",
      "close-assistant",
      "flush-reasoning",
      "flush-activities",
      "persist-plan",
      "agent.plan.updated",
    ]);
  });
});

describe("TurnProviderEventProjector plan updates", () => {
  function planProjector() {
    const upsertAgentPlan = vi.fn();
    const broadcast = vi.fn();
    const agentPlans = new Map<string, AgentPlan>();
    const projector = new TurnProviderEventProjector({
      store: { orchestration: { acknowledge: vi.fn() }, upsertAgentPlan } as unknown as RuntimeStore,
      hooks: {
        broadcast,
        broadcastConversationShell: vi.fn(),
        broadcastSnapshot: vi.fn(),
      } as unknown as TurnControllerHooks,
      agentPlans,
      streams: {
        closeAssistantSegment: vi.fn(() => false),
        flush: vi.fn(() => true),
      } as never,
      activities: { flushPending: vi.fn() } as never,
      interactions: {} as never,
      scheduler: defaultTurnScheduler(),
      now: () => "2030-01-01T00:00:01.000Z",
      transition: () => false,
      observeSubagent: () => false,
      failReusedSession: () => undefined,
    });
    const active = {
      conversation: { id: "conversation-1" },
      turn: { id: "turn-1", runId: "run-1", providerId: "cursor" },
    } as ActiveTurn;
    const plan = (
      explanation: string | null,
      steps: AgentPlan["steps"],
    ) => projector.project(active, {
      providerId: "cursor",
      conversationId: "conversation-1",
      runId: "run-1",
      turnId: "turn-1",
      type: "plan",
      explanation,
      steps,
    });
    return { plan, upsertAgentPlan, broadcast, agentPlans, active, projector };
  }

  it("keeps the plan document when a checklist update arrives without one", () => {
    const { plan, upsertAgentPlan, broadcast } = planProjector();
    plan("# Plan\n- Inspect\n- Ship", [
      { step: "Inspect", status: "pending" },
      { step: "Ship", status: "pending" },
    ]);
    plan(null, [
      { step: "Inspect", status: "completed" },
      { step: "Ship", status: "inProgress" },
    ]);

    const expected = {
      conversationId: "conversation-1",
      runId: "run-1",
      turnId: "turn-1",
      explanation: "# Plan\n- Inspect\n- Ship",
      steps: [
        { step: "Inspect", status: "completed" },
        { step: "Ship", status: "inProgress" },
      ],
    };
    expect(upsertAgentPlan).toHaveBeenLastCalledWith(expected);
    expect(broadcast).toHaveBeenLastCalledWith({ type: "agent.plan.updated", plan: expected });
  });

  it("keeps reported step statuses when a document arrives without steps", () => {
    const { plan, upsertAgentPlan } = planProjector();
    plan(null, [{ step: "Inspect", status: "completed" }]);
    plan("Review the final diff.", []);

    expect(upsertAgentPlan).toHaveBeenLastCalledWith(expect.objectContaining({
      explanation: "Review the final diff.",
      steps: [{ step: "Inspect", status: "completed" }],
    }));
  });

  it("clears the steps when the provider reports an empty checklist", () => {
    const { plan, upsertAgentPlan } = planProjector();
    plan("# Plan", [{ step: "Inspect", status: "completed" }]);
    plan(null, []);

    expect(upsertAgentPlan).toHaveBeenLastCalledWith(expect.objectContaining({
      explanation: "# Plan",
      steps: [],
    }));
  });

  it("clears the document when the provider removes the plan", () => {
    const { plan, upsertAgentPlan, broadcast } = planProjector();
    plan("# Plan", [{ step: "Inspect", status: "completed" }]);
    plan("", []);

    const expected = expect.objectContaining({ explanation: null, steps: [] });
    expect(upsertAgentPlan).toHaveBeenLastCalledWith(expected);
    expect(broadcast).toHaveBeenLastCalledWith({ type: "agent.plan.updated", plan: expected });
  });

  it("stores and broadcasts the same bounded checklist", () => {
    const { plan, upsertAgentPlan, broadcast, agentPlans } = planProjector();
    const steps = Array.from({ length: 80 }, (_, index) => ({ step: `Step ${index + 1}`, status: "pending" as const }));
    plan(null, steps);

    const live = agentPlans.get("conversation-1")!;
    expect(live.steps).toEqual(steps.slice(0, MAX_AGENT_PLAN_STEPS));
    expect(upsertAgentPlan).toHaveBeenLastCalledWith(live);
    expect(broadcast).toHaveBeenLastCalledWith({ type: "agent.plan.updated", plan: live });
  });

  it("does not carry a plan from another run into a new one", () => {
    const { plan, upsertAgentPlan, agentPlans } = planProjector();
    agentPlans.set("conversation-1", {
      conversationId: "conversation-1",
      runId: "run-0",
      turnId: "turn-0",
      explanation: "# Earlier plan",
      steps: [{ step: "Earlier", status: "pending" }],
    });
    plan(null, [{ step: "Inspect", status: "inProgress" }]);

    expect(upsertAgentPlan).toHaveBeenLastCalledWith(expect.objectContaining({
      runId: "run-1",
      explanation: null,
      steps: [{ step: "Inspect", status: "inProgress" }],
    }));
  });
});

describe("TurnProviderEventProjector read-only watcher turns", () => {
  function watcherProjector(readOnly: boolean, declinesErpBuild = false) {
    const interactions = {
      openApproval: vi.fn(),
      denyForReadOnly: vi.fn(),
      declineErpBuildCommand: vi.fn(() => declinesErpBuild),
      openInput: vi.fn(),
      stopForReadOnly: vi.fn(),
    };
    const broadcast = vi.fn();
    const projector = new TurnProviderEventProjector({
      store: { orchestration: { acknowledge: vi.fn() } } as unknown as RuntimeStore,
      hooks: { broadcast, broadcastSnapshot: vi.fn() } as unknown as TurnControllerHooks,
      agentPlans: new Map(),
      streams: { closeAssistantSegment: vi.fn(), flush: vi.fn() } as never,
      activities: {
        flushPending: vi.fn(),
        record: vi.fn(() => ({ activity: { id: "activity-1" }, runsChanged: false })),
      } as never,
      interactions: interactions as never,
      scheduler: defaultTurnScheduler(),
      now: () => "2030-01-01T00:00:01.000Z",
      transition: () => false,
      observeSubagent: () => false,
      failReusedSession: () => undefined,
    });
    const active = {
      conversation: { id: "conversation-1" },
      turn: { id: "turn-1", runId: "run-1", providerId: "codex" },
      ...(readOnly ? { readOnlyWatcher: { linkId: "link-1", wakeId: "wake-1", deniedApprovals: 0, editsGatedBeforeStart: false } } : {}),
    } as ActiveTurn;
    const identity = { providerId: "codex" as const, conversationId: "conversation-1", runId: "run-1", turnId: "turn-1" };
    const activity = (kind: ProviderActivityEvent["kind"], label: string, phase: ProviderActivityEvent["phase"] = "started") => {
      projector.project(active, { ...identity, type: "activity", kind, phase, label });
    };
    return { active, activity, broadcast, identity, interactions, projector };
  }

  it("declines approvals and stops on questions without opening a card", () => {
    const { active, identity, interactions, projector } = watcherProjector(true);
    const request = {
      requestId: "approval-1", kind: "command" as const, title: "Run tests",
      permissionRoots: [], availableDecisions: ["approve" as const, "deny" as const],
    };
    projector.project(active, { ...identity, type: "approval", request });
    projector.project(active, {
      ...identity,
      type: "input",
      request: { requestId: "input-1", questions: [{ id: "q", header: "", question: "Which file?", options: [] }] },
    } as never);

    expect(interactions.denyForReadOnly).toHaveBeenCalledWith(active, request);
    expect(interactions.openApproval).not.toHaveBeenCalled();
    expect(interactions.openInput).not.toHaveBeenCalled();
    expect(interactions.stopForReadOnly).toHaveBeenCalledWith(active, "input", "Which file?");
  });

  it("stops on a started write but not on commands, reads or settled writes", () => {
    const { active, activity, broadcast, interactions } = watcherProjector(true);
    activity("command", "rg TODO src");
    activity("tool", "Read src/export.ts");
    activity("tool", "Edit", "completed");
    expect(interactions.stopForReadOnly).not.toHaveBeenCalled();

    activity("tool", "File change");
    activity("tool", "Write");
    expect(interactions.stopForReadOnly).toHaveBeenNthCalledWith(1, active, "write-attempt", "File change");
    expect(interactions.stopForReadOnly).toHaveBeenNthCalledWith(2, active, "write-attempt", "Write");
    expect(broadcast).toHaveBeenCalledWith({ type: "agent.activity", activity: { id: "activity-1" } });
  });

  it("leaves ordinary turns on the normal approval and activity paths", () => {
    const { active, activity, identity, interactions, projector } = watcherProjector(false);
    activity("tool", "Edit");
    const request = {
      requestId: "approval-1", kind: "file-change" as const, title: "Edit",
      permissionRoots: [], availableDecisions: ["approve" as const, "deny" as const],
    };
    projector.project(active, { ...identity, type: "approval", request });
    expect(interactions.declineErpBuildCommand).toHaveBeenCalledWith(active, request);
    expect(interactions.openApproval).toHaveBeenCalledWith(active, request);
    expect(interactions.denyForReadOnly).not.toHaveBeenCalled();
    expect(interactions.stopForReadOnly).not.toHaveBeenCalled();
  });

  it("does not open an approval for an ERP build command the chat declines", () => {
    const { active, identity, interactions, projector } = watcherProjector(false, true);
    const request = {
      requestId: "approval-erp", kind: "command" as const, title: "Run", command: "./gradlew smartbuild",
      permissionRoots: [], availableDecisions: ["approve" as const, "deny" as const],
    };
    projector.project(active, { ...identity, type: "approval", request });
    expect(interactions.declineErpBuildCommand).toHaveBeenCalledWith(active, request);
    expect(interactions.openApproval).not.toHaveBeenCalled();
  });

  it("denies a read-only watcher's approval before the ERP build check", () => {
    const { active, identity, interactions, projector } = watcherProjector(true, true);
    const request = {
      requestId: "approval-erp", kind: "command" as const, title: "Run", command: "ant smartbuild",
      permissionRoots: [], availableDecisions: ["approve" as const, "deny" as const],
    };
    projector.project(active, { ...identity, type: "approval", request });
    expect(interactions.denyForReadOnly).toHaveBeenCalledWith(active, request);
    expect(interactions.declineErpBuildCommand).not.toHaveBeenCalled();
  });
});
