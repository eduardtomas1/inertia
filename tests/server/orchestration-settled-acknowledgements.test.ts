import { afterEach, describe, expect, it, vi } from "vitest";

import type { OrchestrationEventStore } from "../../src/server/orchestration-v2/event-store";
import { SettledRunAcknowledgements } from "../../src/server/orchestration-v2/settled-run-acknowledgements";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import {
  cleanupTurnControllerTestDirectories,
  createTurnControllerTestRuntime,
  flushTurnControllerTestPromises,
  turnControllerTestIdentity,
} from "../support/turn-controller-runtime";

afterEach(() => {
  vi.restoreAllMocks();
  return cleanupTurnControllerTestDirectories();
});

function fakeLog() {
  const heads = new Map<string, string>();
  const runs = new Map<string, string>();
  const reads = { projection: 0, head: 0 };
  const events = {
    projection: (kind: string, id: string) => {
      reads.projection += 1;
      const threadId = kind === "run" ? runs.get(id) : undefined;
      return threadId === undefined ? null : { threadId };
    },
    headEventId: (threadId: string) => {
      reads.head += 1;
      return heads.get(threadId) ?? null;
    },
  } as unknown as OrchestrationEventStore;
  return { events, heads, runs, reads };
}

describe("settled run acknowledgements", () => {
  it("skips an acknowledgement that changed nothing until the thread's log advances", () => {
    const { events, heads, runs, reads } = fakeLog();
    runs.set("run-1", "thread-1");
    heads.set("thread-1", "event-1");
    const settled = new SettledRunAcknowledgements(events);
    const acknowledge = vi.fn();

    settled.acknowledge("run-1", acknowledge);
    expect(acknowledge).toHaveBeenCalledTimes(1);
    reads.projection = 0;
    reads.head = 0;
    for (let index = 0; index < 50; index += 1) settled.acknowledge("run-1", acknowledge);
    expect(acknowledge).toHaveBeenCalledTimes(1);
    expect(reads).toEqual({ projection: 0, head: 50 });

    heads.set("thread-1", "event-2");
    settled.acknowledge("run-1", acknowledge);
    expect(acknowledge).toHaveBeenCalledTimes(2);
    settled.acknowledge("run-1", acknowledge);
    expect(acknowledge).toHaveBeenCalledTimes(2);
  });

  it("repeats an acknowledgement that wrote to the log", () => {
    const { events, heads, runs } = fakeLog();
    runs.set("run-1", "thread-1");
    heads.set("thread-1", "event-1");
    const settled = new SettledRunAcknowledgements(events);
    let writes = 2;
    const acknowledge = vi.fn(() => {
      if (writes === 0) return;
      writes -= 1;
      heads.set("thread-1", `written-${writes}`);
    });

    for (let index = 0; index < 5; index += 1) settled.acknowledge("run-1", acknowledge);
    expect(acknowledge).toHaveBeenCalledTimes(3);
  });

  it("tracks each run against its own thread", () => {
    const { events, heads, runs } = fakeLog();
    runs.set("run-1", "thread-1");
    runs.set("run-2", "thread-2");
    heads.set("thread-1", "event-1");
    heads.set("thread-2", "event-1");
    const settled = new SettledRunAcknowledgements(events);
    const first = vi.fn();
    const second = vi.fn();
    settled.acknowledge("run-1", first);
    settled.acknowledge("run-2", second);

    heads.set("thread-2", "event-2");
    settled.acknowledge("run-1", first);
    settled.acknowledge("run-2", second);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it("never skips for a run the log does not know", () => {
    const { events } = fakeLog();
    const settled = new SettledRunAcknowledgements(events);
    const acknowledge = vi.fn();
    for (let index = 0; index < 3; index += 1) settled.acknowledge("unknown-run", acknowledge);
    expect(acknowledge).toHaveBeenCalledTimes(3);
  });

  it("does not remember an acknowledgement that failed", () => {
    const { events, heads, runs } = fakeLog();
    runs.set("run-1", "thread-1");
    heads.set("thread-1", "event-1");
    const settled = new SettledRunAcknowledgements(events);
    const acknowledge = vi.fn(() => { throw new Error("unreadable"); });
    expect(() => settled.acknowledge("run-1", acknowledge)).toThrow("unreadable");
    expect(() => settled.acknowledge("run-1", acknowledge)).toThrow("unreadable");
    expect(acknowledge).toHaveBeenCalledTimes(2);
  });

  it("remembers a bounded number of runs", () => {
    const { events, heads, runs } = fakeLog();
    const settled = new SettledRunAcknowledgements(events);
    const counts = new Map<string, number>();
    const acknowledge = (runId: string) => settled.acknowledge(runId, () => {
      counts.set(runId, (counts.get(runId) ?? 0) + 1);
    });
    for (let index = 0; index < 65; index += 1) {
      runs.set(`run-${index}`, `thread-${index}`);
      heads.set(`thread-${index}`, "event-1");
      acknowledge(`run-${index}`);
    }
    acknowledge("run-64");
    acknowledge("run-1");
    acknowledge("run-0");
    expect(counts.get("run-64")).toBe(1);
    expect(counts.get("run-1")).toBe(1);
    expect(counts.get("run-0")).toBe(2);
  });
});

describe("provider output acknowledgement", () => {
  it("reads only the log head for repeated output and acknowledges again after the log advances", async () => {
    const runtime = await createTurnControllerTestRuntime();
    const { orchestration } = runtime.store;
    const first = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Start on Codex" });
    runtime.controller.start(first.turn.id);
    runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "session", sessionId: "codex-native" });
    runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "text", text: "Codex answer" });
    runtime.provider.resolve({ sessionId: "codex-native" });
    await flushTurnControllerTestPromises();

    runtime.store.updateConversation(runtime.conversationId, {
      providerId: "claude",
      modelSelection: providerNativeModelSelection({ providerId: "claude", modelId: "claude-test" }),
    });
    const second = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Continue on Claude" });
    runtime.controller.start(second.turn.id);
    const identity = turnControllerTestIdentity(runtime);
    const runId = second.turn.runId;
    expect(orchestration.backings.handoff(runId)).toMatchObject({ state: "dispatching", method: "inline" });

    const backings = vi.spyOn(orchestration.backings, "acknowledge");
    const history = vi.spyOn(orchestration.history, "acknowledge");
    const mergeBacks = vi.spyOn(orchestration.mergeBacks, "acknowledge");
    const passes = () => [backings, history, mergeBacks].map((spy) => spy.mock.calls.length);

    for (let index = 0; index < 4; index += 1) expect(orchestration.acknowledge(runId)).toBeNull();
    expect(passes()).toEqual([1, 1, 1]);
    expect(orchestration.backings.handoff(runId)?.state).toBe("dispatching");

    runtime.provider.emit({ ...identity, type: "session", sessionId: "claude-native" });
    const lookup = {
      threadId: runtime.conversationId,
      providerId: "claude",
      workspaceKey: runtime.workspace,
      identity: second.turn.continuationIdentity,
      nativeSessionId: "claude-native",
    } as const;
    expect(orchestration.backings.find(lookup)?.status).toBe("uncertain");

    runtime.provider.emit({ ...identity, type: "text", text: "Claude" });
    expect(orchestration.backings.handoff(runId)?.state).toBe("delivered");
    expect(orchestration.backings.find(lookup)?.status).toBe("ready");
    const afterDelivery = passes();
    expect(afterDelivery).toEqual([2, 2, 2]);

    const revision = orchestration.events.revision(runtime.conversationId);
    for (let index = 0; index < 20; index += 1) {
      runtime.provider.emit({ ...identity, type: "text", text: " more" });
    }
    expect(passes()).toEqual([3, 3, 3]);
    expect(orchestration.events.revision(runtime.conversationId)).toBe(revision);
    expect(orchestration.acknowledge(runId, { attemptId: "another-attempt" })).toMatchObject({
      reason: "attempt-not-current",
      runId,
    });

    runtime.provider.resolve({ sessionId: "claude-native" });
    await flushTurnControllerTestPromises();
    expect(runtime.store.agentTurn(second.turn.id).status).toBe("completed");
    runtime.store.close();
  });
});
