import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentTurn, ConversationDetail, SubagentTrace } from "../../src/shared/contracts";
import type { UpsertSubagentTraceInput } from "../../src/server/persistence/types";
import {
  MAX_LISTED_AGENT_DESCRIPTION_CHARS,
  MAX_LISTED_AGENT_TRACES,
} from "../../src/shared/listed-agent-traces";
import { listedAgentTracesCoherent } from "../../src/shared/listed-agent-traces-schema";
import { CONVERSATION_HISTORY_PAGE_SIZE } from "../../src/shared/conversation-history";
import { serverEventSchema } from "../../src/shared/contracts/server-event-schema";
import { cleanupTurnControllerTestDirectories, createTurnControllerTestRuntime, flushTurnControllerTestPromises,
  type TurnControllerTestRuntime } from "../support/turn-controller-runtime";

afterEach(() => { vi.restoreAllMocks(); return cleanupTurnControllerTestDirectories(); });

async function finish(runtime: TurnControllerTestRuntime, label: string): Promise<AgentTurn> {
  const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: `${label} request` });
  runtime.controller.start(queued.turn.id);
  runtime.provider.resolve({ text: `${label} answer` });
  await flushTurnControllerTestPromises();
  return queued.turn;
}

function trace(runtime: TurnControllerTestRuntime, turn: AgentTurn, sequence: number,
  update: Partial<UpsertSubagentTraceInput> = {}): SubagentTrace {
  const result = runtime.store.upsertSubagentTrace({
    conversationId: runtime.conversationId,
    runId: turn.runId,
    turnId: turn.id,
    providerId: "claude",
    providerTaskId: `task-${turn.id}-${sequence}`,
    providerAgentId: `agent-${turn.id}-${sequence}`,
    parentProviderAgentId: null,
    parentProviderToolUseId: null,
    providerToolUseId: `tool-${turn.id}-${sequence}`,
    providerRole: null,
    providerName: `Agent ${sequence}`,
    status: "completed",
    isLive: false,
    description: `Task ${sequence}`,
    progress: "Read the parsers",
    result: "Three parsers read usage.",
    model: "claude-opus-5-5",
    activity: "Reading files",
    toolUseCount: 4,
    durationMs: 12_000,
    steps: [{ label: "Read src/usage.ts", status: "completed" }],
    taskKind: "agent",
    sequence,
    ...update,
  });
  if (!result) throw new Error("Trace was not recorded.");
  return result.trace;
}

function latest(runtime: TurnControllerTestRuntime): ConversationDetail {
  const detail = runtime.store.conversationHistory(runtime.conversationId);
  if (!detail) throw new Error("History is unavailable.");
  return detail;
}

describe("listed agent traces on the latest history page", () => {
  it("lists every agent the provider ran, without heavy text, and leaves background commands out", async () => {
    const runtime = await createTurnControllerTestRuntime();
    try {
      const turn = await finish(runtime, "first");
      const long = "a".repeat(MAX_LISTED_AGENT_DESCRIPTION_CHARS + 50);
      const agent = trace(runtime, turn, 1, { description: long, effort: "low" });
      const workflow = trace(runtime, turn, 2, { taskKind: "workflow", description: "Run the review workflow" });
      trace(runtime, turn, 3, { taskKind: "shell", description: "npm test", command: "npm test", background: true });
      const detail = latest(runtime);
      expect(detail.agentTraces?.map(({ id }) => id)).toEqual([agent.id, workflow.id]);
      const listed = detail.agentTraces![0]!;
      expect(listed).toMatchObject({
        id: agent.id, conversationId: runtime.conversationId, turnId: turn.id, providerId: "claude",
        providerTaskId: agent.providerTaskId, status: "completed", isLive: false, model: "claude-opus-5-5",
        effort: "low", toolUseCount: 4, durationMs: 12_000, taskKind: "agent",
        progress: null, result: null, activity: null, usage: null, steps: null, command: null,
      });
      expect(listed.description).toHaveLength(MAX_LISTED_AGENT_DESCRIPTION_CHARS);
      expect(detail.subagents.find(({ id }) => id === agent.id)?.result).toBe("Three parsers read usage.");
      expect(listedAgentTracesCoherent(detail.agentTraces, runtime.conversationId)).toBe(true);
      const event = { type: "request.result", requestId: "r", result: {
        kind: "conversation.detail", conversationId: runtime.conversationId, state: "ready", detail,
      } };
      expect(serverEventSchema.safeParse(event).success).toBe(true);
      const foreign = { ...event, result: { ...event.result, detail: { ...detail,
        agentTraces: [{ ...listed, conversationId: "40000000-0000-4000-8000-000000000000" }] } } };
      expect(serverEventSchema.safeParse(foreign).success).toBe(false);
    } finally { runtime.store.close(); }
  });

  it("keeps agents from turns outside the loaded page and leaves the field off older pages", async () => {
    const runtime = await createTurnControllerTestRuntime();
    try {
      const turns: AgentTurn[] = [];
      for (let index = 0; index < CONVERSATION_HISTORY_PAGE_SIZE + 2; index += 1) turns.push(await finish(runtime, `turn-${index}`));
      const early = trace(runtime, turns[0]!, 1, { description: "Survey the oldest parsers" });
      const recent = trace(runtime, turns.at(-1)!, 2, { status: "running", isLive: true, description: "Check the newest parsers" });
      const page = latest(runtime);
      expect(page.history?.older).not.toBeNull();
      expect(page.subagents.map(({ id }) => id)).not.toContain(early.id);
      expect(page.agentTraces?.map(({ id }) => id)).toEqual([early.id, recent.id]);
      const older = runtime.store.conversationHistory(runtime.conversationId, { before: page.history!.older! });
      expect(older?.subagents.map(({ id }) => id)).toContain(early.id);
      expect(older).not.toHaveProperty("agentTraces");
    } finally { runtime.store.close(); }
  });

  it("omits the field for a chat whose provider ran no agents", async () => {
    const runtime = await createTurnControllerTestRuntime();
    try {
      const turn = await finish(runtime, "plain");
      trace(runtime, turn, 1, { taskKind: "monitor", description: "Watch the build" });
      expect(latest(runtime)).not.toHaveProperty("agentTraces");
    } finally { runtime.store.close(); }
  });

  it("keeps only the newest agents when a chat ran more than the listing holds", async () => {
    const runtime = await createTurnControllerTestRuntime();
    try {
      const recorded: SubagentTrace[] = [];
      for (let index = 0; index < 3; index += 1) {
        const turn = await finish(runtime, `wide-${index}`);
        for (let sequence = 1; sequence <= 100; sequence += 1) recorded.push(trace(runtime, turn, sequence));
      }
      const listed = latest(runtime).agentTraces ?? [];
      expect(listed).toHaveLength(MAX_LISTED_AGENT_TRACES);
      const newest = [...recorded].sort((left, right) => left.createdAt.localeCompare(right.createdAt)
        || left.sequence - right.sequence || left.id.localeCompare(right.id)).slice(-MAX_LISTED_AGENT_TRACES);
      expect(new Set(listed.map(({ id }) => id))).toEqual(new Set(newest.map(({ id }) => id)));
    } finally { runtime.store.close(); }
  });
});

describe("listed agent trace validation", () => {
  const base = (id: string, update: Partial<SubagentTrace> = {}): SubagentTrace => ({
    id, conversationId: "c-1", runId: "run-1", turnId: "turn-1", providerId: "codex",
    providerTaskId: null, providerAgentId: "agent", parentTraceId: null, parentProviderAgentId: null,
    parentProviderToolUseId: null, providerToolUseId: null, providerRole: null, providerName: "Explorer",
    providerStatus: null, status: "running", isLive: true, description: "Map the parsers", progress: null,
    result: null, model: null, activity: null, usage: null, toolUseCount: null, durationMs: null,
    modelSource: null, taskKind: "agent", background: null, command: null, effort: null, activityId: null,
    steps: null, sequence: 1, createdAt: "2030-01-01T00:00:00.000Z", updatedAt: "2030-01-01T00:00:00.000Z",
    ...update,
  });

  it("accepts a missing field and a coherent listing", () => {
    expect(listedAgentTracesCoherent(undefined, "c-1")).toBe(true);
    expect(listedAgentTracesCoherent([base("a"), base("b", { taskKind: "remote" })], "c-1")).toBe(true);
  });

  it("rejects listings that belong elsewhere, repeat agents, list commands, run long or overflow", () => {
    expect(listedAgentTracesCoherent([base("a", { conversationId: "c-2" })], "c-1")).toBe(false);
    expect(listedAgentTracesCoherent([base("a"), base("a")], "c-1")).toBe(false);
    expect(listedAgentTracesCoherent([base("a", { taskKind: "shell" })], "c-1")).toBe(false);
    expect(listedAgentTracesCoherent([base("a", { description: "x".repeat(MAX_LISTED_AGENT_DESCRIPTION_CHARS + 1) })], "c-1")).toBe(false);
    expect(listedAgentTracesCoherent(Array.from({ length: MAX_LISTED_AGENT_TRACES + 1 }, (_, index) => base(`t-${index}`)), "c-1")).toBe(false);
    expect(listedAgentTracesCoherent("listed", "c-1")).toBe(false);
    expect(listedAgentTracesCoherent([{ id: "a" }], "c-1")).toBe(false);
  });
});
