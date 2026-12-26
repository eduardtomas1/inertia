import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentInputRequest,
  AgentPlan,
  ProviderInfo,
  ServerEvent,
} from "../../src/shared/contracts";
import { RuntimeStore } from "../../src/server/database";
import {
  providerRunTerminal,
  type ProviderEvent,
  type ProviderRunCallbacks,
  type ProviderRunInput,
  type ProviderRunResult,
} from "../../src/server/provider/contracts";
import { TurnController } from "../../src/server/runtime/turns/turn-controller";
import type {
  TurnControllerHooks,
  TurnProviderRuntime,
  TurnTimerScheduler,
} from "../../src/server/runtime/turns/turn-controller-types";
import { RuntimeSyncHub } from "../../src/server/runtime/runtime-sync-hub";
import { SerializedRuntimeEvent } from "../../src/server/serialized-runtime-event";
import {
  TurnStreamCoalescer,
  type StreamDeltaFlush,
} from "../../src/server/runtime/turns/turn-stream-coalescer";
import {
  STREAM_PROJECTION_FIRST_FLUSH_MS,
  TurnStreamChannel,
} from "../../src/server/runtime/turns/turn-stream-channel";
import { resolveNativeModelRoute } from "./model-route-fixture";

const directories: string[] = [];

class ManualScheduler implements TurnTimerScheduler {
  private sequence = 0;
  readonly timers = new Map<number, { callback: () => void; delayMs: number }>();

  setTimeout(callback: () => void, delayMs: number): number {
    const id = ++this.sequence;
    this.timers.set(id, { callback, delayMs });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }

  runThrough(maximumDelayMs: number): void {
    for (const [id, timer] of this.timers) {
      if (timer.delayMs > maximumDelayMs) continue;
      this.timers.delete(id);
      timer.callback();
    }
  }

  shortTimerCount(): number {
    return [...this.timers.values()].filter(({ delayMs }) => delayMs < 1_000).length;
  }
}

class ClockScheduler implements TurnTimerScheduler {
  private sequence = 0;
  private now = 0;
  private readonly timers = new Map<
    number,
    { callback: () => void; dueAt: number }
  >();

  setTimeout(callback: () => void, delayMs: number): number {
    const id = ++this.sequence;
    this.timers.set(id, { callback, dueAt: this.now + delayMs });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }

  get currentTime(): number {
    return this.now;
  }

  advance(delayMs: number): void {
    const target = this.now + delayMs;
    while (true) {
      const next = [...this.timers.entries()]
        .filter(([, timer]) => timer.dueAt <= target)
        .sort((left, right) =>
          left[1].dueAt - right[1].dueAt || left[0] - right[0])[0];
      if (!next) break;
      this.timers.delete(next[0]);
      this.now = next[1].dueAt;
      next[1].callback();
    }
    this.now = target;
  }
}

class ControlledProvider implements TurnProviderRuntime {
  providerCapabilityAvailable(): boolean {
    return true;
  }
  input: ProviderRunInput | null = null;
  callbacks: ProviderRunCallbacks | null = null;
  cancelCount = 0;
  private resolveRun: ((result: ProviderRunResult) => void) | null = null;

  resolveModelRoute = resolveNativeModelRoute;

  harnessIdFor(input: ProviderRunInput): string {
    return input.harnessId;
  }

  run(input: ProviderRunInput, callbacks: ProviderRunCallbacks): Promise<ProviderRunResult> {
    this.input = input;
    this.callbacks = callbacks;
    callbacks.onStarted?.();
    return new Promise((resolve) => {
      this.resolveRun = resolve;
    });
  }

  emit(event: ProviderEvent): void {
    this.callbacks?.onEvent?.(event);
  }

  resolve(result: Partial<ProviderRunResult> = {}): void {
    if (!this.input || !this.resolveRun) throw new Error("Provider is not running.");
    const status = result.status ?? "completed";
    this.resolveRun({
      ...providerRunTerminal(this.input, status, result.failure),
      text: "",
      textTruncated: false,
      exitCode: 0,
      signal: null,
      cleanupConfirmed: true,
      ...result,
    });
  }

  cancel(): boolean {
    this.cancelCount += 1;
    return true;
  }

  async stopOwned(): Promise<"settled"> {
    return "settled";
  }

  isRunning(): boolean {
    return this.input !== null;
  }

  ownsRun(
    conversationId: string,
    identity: { runId: string; turnId: string },
  ): boolean {
    return this.input?.conversationId === conversationId
      && this.input.runId === identity.runId
      && this.input.turnId === identity.turnId;
  }

  respondToApproval(
    _conversationId: string,
    _requestId: string,
    _decision: AgentApprovalDecision,
  ): boolean {
    return true;
  }

  respondToInput(): boolean {
    return true;
  }

  async disposeAll(): Promise<void> {}
}

interface ControllerRuntime {
  store: RuntimeStore;
  databasePath: string;
  workspacePath: string;
  provider: ControlledProvider;
  scheduler: ManualScheduler;
  controller: TurnController;
  conversationId: string;
  events: ServerEvent[];
}

function providerInfo(): ProviderInfo {
  const metadata = {
    freshness: "fresh" as const,
    provenance: "provider" as const,
    updatedAt: "2030-01-01T00:00:00.000Z",
    lastAttemptedAt: "2030-01-01T00:00:00.000Z",
    refreshing: false,
  };
  return {
    id: "codex",
    label: "Codex",
    command: "fake-codex",
    available: true,
    version: "test",
    executable: "fake-codex",
    installState: "installed",
    authState: "authenticated",
    canRun: true,
    statusMessage: null,
    models: [{
      id: "gpt-test",
      label: "GPT Test",
      description: "Test model",
      isDefault: true,
      inputModalities: ["text"],
      reasoningOptions: [],
      defaultReasoningEffort: "",
    }],
    rateLimits: [],
    metadataState: { models: metadata, rateLimits: metadata },
  };
}

async function controllerRuntime(
  hookOverrides: Partial<Pick<
    TurnControllerHooks,
    "broadcast" | "broadcastSnapshot" | "broadcastConversationShell"
  >> = {},
): Promise<ControllerRuntime> {
  const directory = await mkdtemp(join(tmpdir(), "inertia-stream-coalescer-"));
  directories.push(directory);
  const workspace = join(directory, "workspace");
  await mkdir(workspace);
  const databasePath = join(directory, "inertia.sqlite");
  const store = new RuntimeStore(
    databasePath,
    workspace,
    { recoverInterruptedRuns: false },
  );
  const project = store.createProject("Streaming", workspace);
  const conversation = store.createConversation(project.id, "Coalesced turn", {
    providerId: "codex",
    model: "gpt-test",
  });
  const provider = new ControlledProvider();
  const scheduler = new ManualScheduler();
  const events: ServerEvent[] = [];
  const controller = new TurnController(
    store,
    provider,
    new Map<string, AgentApprovalRequest>(),
    new Map<string, AgentInputRequest>(),
    new Map<string, AgentPlan>(),
    {
      broadcast: hookOverrides.broadcast ?? ((event) => events.push(event)),
      broadcastSnapshot: hookOverrides.broadcastSnapshot ?? (() => undefined),
      broadcastConversationShell: hookOverrides.broadcastConversationShell,
      providerInfo: () => [providerInfo()],
    },
    {
      scheduler,
      id: (() => {
        let id = 0;
        return () => `stream-controller-${++id}`;
      })(),
      clock: (() => {
        let now = Date.parse("2030-01-01T00:00:00.000Z");
        return () => new Date(now++);
      })(),
      turnTimeoutMs: 10_000,
    },
  );
  return {
    store,
    databasePath,
    workspacePath: workspace,
    provider,
    scheduler,
    controller,
    conversationId: conversation.id,
    events,
  };
}

function providerIdentity(runtime: ControllerRuntime) {
  const input = runtime.provider.input;
  if (!input?.runId || !input.turnId) throw new Error("Turn is not running.");
  return {
    providerId: input.providerId,
    conversationId: runtime.conversationId,
    runId: input.runId,
    turnId: input.turnId,
  } as const;
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

async function closeRuntime(runtime: ControllerRuntime): Promise<void> {
  await runtime.controller.dispose();
  runtime.store.close();
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })));
});

describe("TurnStreamCoalescer", () => {
  it("defers the first meaningful flush and preserves leading whitespace", () => {
    const scheduler = new ManualScheduler();
    const flushes: StreamDeltaFlush[] = [];
    const coalescer = new TurnStreamCoalescer({
      scheduler,
      onFlush: (flush) => flushes.push(flush),
      onTimerError: (error) => {
        throw error;
      },
    });

    coalescer.append(" \n");
    expect(scheduler.timers).toHaveLength(0);
    coalescer.append("A");
    expect(flushes).toEqual([]);
    expect(scheduler.timers).toHaveLength(1);

    scheduler.runThrough(11);
    expect(flushes).toEqual([]);
    scheduler.runThrough(12);
    expect(flushes).toEqual([{ delta: " \nA", replacement: false }]);
    expect(coalescer.hasPending).toBe(false);
    expect(coalescer.hasScheduledFlush).toBe(false);
  });

  it("uses the character safety valve and substantially reduces flushes", () => {
    const scheduler = new ManualScheduler();
    const chunks: string[] = [];
    const coalescer = new TurnStreamCoalescer({
      scheduler,
      maxBufferedChars: 100,
      onFlush: ({ delta }) => chunks.push(delta),
      onTimerError: (error) => {
        throw error;
      },
    });

    for (let index = 0; index < 275; index += 1) coalescer.append("x");
    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100]);
    expect(scheduler.timers).toHaveLength(1);
    scheduler.runThrough(96);
    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 75]);
    expect(chunks.join("")).toBe("x".repeat(275));
    expect(chunks).toHaveLength(3);
  });

  it("keeps a sustained hundred-thousand-delta session bounded and lossless", () => {
    const scheduler = new ManualScheduler();
    const chunks: string[] = [];
    const coalescer = new TurnStreamCoalescer({
      scheduler,
      onFlush: ({ delta }) => chunks.push(delta),
      onTimerError: (error) => {
        throw error;
      },
    });

    for (let index = 0; index < 100_000; index += 1) {
      coalescer.append(String(index % 10));
    }
    coalescer.flush();

    expect(chunks.join("")).toBe(
      Array.from({ length: 100_000 }, (_, index) => String(index % 10)).join(""),
    );
    expect(chunks).toHaveLength(Math.ceil(100_000 / 1_024));
    expect(chunks.every((chunk) => chunk.length <= 1_024)).toBe(true);
    expect(coalescer.hasPending).toBe(false);
    expect(coalescer.hasScheduledFlush).toBe(false);
  });

  it("contains timer failures, retains pending text, and cancels resources on dispose", () => {
    const scheduler = new ManualScheduler();
    const errors: unknown[] = [];
    const coalescer = new TurnStreamCoalescer({
      scheduler,
      onFlush: () => {
        throw new Error("persistence failed");
      },
      onTimerError: (error) => errors.push(error),
    });

    coalescer.append("pending");
    scheduler.runThrough(12);
    expect(errors).toEqual([expect.objectContaining({ message: "persistence failed" })]);
    expect(coalescer.hasPending).toBe(true);
    expect(coalescer.hasScheduledFlush).toBe(false);
    coalescer.dispose();
    expect(coalescer.hasPending).toBe(false);
    expect(scheduler.timers).toHaveLength(0);
  });
});

describe("TurnStreamChannel performance cadence", () => {
  it("keeps continuous delivery below 100ms without reverting to per-token writes", () => {
    const oldScheduler = new ClockScheduler();
    const oldFlushes: string[] = [];
    const oldChannel = new TurnStreamCoalescer({
      scheduler: oldScheduler,
      firstFlushMs: 24,
      flushIntervalMs: 240,
      maxBufferedChars: 16_384,
      onFlush: ({ delta }) => oldFlushes.push(delta),
      onTimerError: (error) => {
        throw error;
      },
    });
    const nextScheduler = new ClockScheduler();
    const projected: string[] = [];
    const projectedAt: number[] = [];
    const persisted: string[] = [];
    const nextChannel = new TurnStreamChannel({
      scheduler: nextScheduler,
      onProjectionFlush: ({ delta }) => {
        projected.push(delta);
        projectedAt.push(nextScheduler.currentTime);
      },
      onPersistenceFlush: ({ delta }) => persisted.push(delta),
      onTimerError: (error) => {
        throw error;
      },
    });
    const chunk = "0123456789".repeat(10);

    for (let index = 0; index < 100; index += 1) {
      oldChannel.append(chunk);
      nextChannel.append(chunk);
      oldScheduler.advance(10);
      nextScheduler.advance(10);
    }
    oldChannel.flush();
    nextChannel.flush();

    expect(projected.join("")).toBe(chunk.repeat(100));
    expect(persisted).toEqual(projected);
    expect(projected).toHaveLength(15);
    expect(oldFlushes).toHaveLength(6);
    expect(projected.length).toBeLessThan(100);
    expect(projectedAt[0]).toBe(STREAM_PROJECTION_FIRST_FLUSH_MS);
    for (let index = 1; index < projectedAt.length - 1; index += 1) {
      const gap = projectedAt[index]! - projectedAt[index - 1]!;
      expect(gap).toBeGreaterThanOrEqual(64);
      expect(gap).toBeLessThan(75);
    }
  });

  it("bounds sparse-token visibility after the first fast flush", () => {
    const scheduler = new ClockScheduler();
    const projected: Array<{ delta: string; at: number }> = [];
    const channel = new TurnStreamChannel({
      scheduler,
      onProjectionFlush: ({ delta }) => projected.push({
        delta,
        at: scheduler.currentTime,
      }),
      onPersistenceFlush: () => undefined,
      onTimerError: (error) => {
        throw error;
      },
    });

    channel.append("first🙂");
    scheduler.advance(11);
    expect(projected).toEqual([]);
    scheduler.advance(1);
    scheduler.advance(120);
    channel.append(" second🧠");
    scheduler.advance(63);
    expect(projected).toEqual([{ delta: "first🙂", at: 12 }]);
    scheduler.advance(1);
    expect(projected).toEqual([
      { delta: "first🙂", at: 12 },
      { delta: " second🧠", at: 196 },
    ]);
  });

  it("keeps projection responsive while reducing sustained persistence rewrites", () => {
    const scheduler = new ManualScheduler();
    const projected: string[] = [];
    const persisted: string[] = [];
    const channel = new TurnStreamChannel({
      scheduler,
      onProjectionFlush: ({ delta }) => projected.push(delta),
      onPersistenceFlush: ({ delta }) => persisted.push(delta),
      onTimerError: (error) => {
        throw error;
      },
    });

    for (let index = 0; index < 100_000; index += 1) channel.append("x");
    channel.flush();

    expect(projected.join("")).toBe("x".repeat(100_000));
    expect(persisted.join("")).toBe("x".repeat(100_000));
    expect(projected).toHaveLength(7);
    expect(persisted).toHaveLength(7);
    expect(persisted.length).toBeLessThan(
      Math.ceil(100_000 / 1_024) / 10,
    );
    expect(scheduler.timers).toHaveLength(0);
  });

  it("flushes durable state before every live and terminal projection", () => {
    const scheduler = new ManualScheduler();
    const order: string[] = [];
    const channel = new TurnStreamChannel({
      scheduler,
      onProjectionFlush: () => order.push("projected"),
      onPersistenceFlush: () => order.push("persisted"),
      onTimerError: (error) => {
        throw error;
      },
    });

    channel.append("terminal");
    scheduler.runThrough(STREAM_PROJECTION_FIRST_FLUSH_MS);

    expect(order).toEqual(["persisted", "projected"]);
    channel.append(" suffix");
    channel.flush();
    expect(order).toEqual([
      "persisted",
      "projected",
      "persisted",
      "projected",
    ]);
  });

  it("does not publish a suffix when its durable flush fails", () => {
    const scheduler = new ManualScheduler();
    const projected: string[] = [];
    const channel = new TurnStreamChannel({
      scheduler,
      onProjectionFlush: ({ delta }) => projected.push(delta),
      onPersistenceFlush: () => {
        throw new Error("disk unavailable");
      },
      onTimerError: () => undefined,
    });

    channel.append("not visible yet");
    scheduler.runThrough(STREAM_PROJECTION_FIRST_FLUSH_MS);

    expect(projected).toEqual([]);
    expect(channel.hasPending).toBe(true);
  });
});

describe("TurnController coalesced streaming", () => {
  it("projects activity through a bounded shell without rebuilding the full snapshot", async () => {
    const broadcastSnapshot = vi.fn();
    const broadcastConversationShell = vi.fn();
    const runtime = await controllerRuntime({
      broadcastSnapshot,
      broadcastConversationShell,
    });
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Inspect one file.",
    });
    runtime.controller.start(queued.turn.id);
    broadcastSnapshot.mockClear();
    broadcastConversationShell.mockClear();

    runtime.provider.emit({
      ...providerIdentity(runtime),
      type: "activity",
      kind: "command",
      phase: "started",
      label: "npm test",
    });
    runtime.provider.emit({
      ...providerIdentity(runtime),
      type: "activity",
      kind: "tool",
      phase: "info",
      label: "Read source",
    });

    expect(broadcastConversationShell).toHaveBeenCalledTimes(1);
    expect(broadcastConversationShell)
      .toHaveBeenCalledWith(runtime.conversationId);
    expect(broadcastSnapshot).not.toHaveBeenCalled();
    runtime.controller.cancel(runtime.conversationId);
    await flushPromises();
    await closeRuntime(runtime);
  });

  it("reopens every suffix that was visible before an abrupt runtime loss", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Persist before projecting.",
    });
    runtime.controller.start(queued.turn.id);
    runtime.provider.emit({
      ...providerIdentity(runtime),
      type: "text",
      text: "This visible prefix must survive.",
    });
    runtime.scheduler.runThrough(STREAM_PROJECTION_FIRST_FLUSH_MS);
    expect(runtime.events).toContainEqual(expect.objectContaining({
      type: "agent.text",
      text: "This visible prefix must survive.",
    }));

    // Deliberately bypass TurnController.dispose(): this models a utility
    // process disappearing after projection rather than a graceful shutdown.
    runtime.store.close();
    const reopened = new RuntimeStore(
      runtime.databasePath,
      runtime.workspacePath,
      { recoverInterruptedRuns: false },
    );
    expect(reopened.conversationDetail(runtime.conversationId)?.messages)
      .toContainEqual(expect.objectContaining({
        turnId: queued.turn.id,
        content: "This visible prefix must survive.",
      }));
    reopened.close();
  });

  it("removes a segment a replacement emptied when boot recovery interrupts its turn", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Crash mid-replacement." });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({ ...identity, type: "text", text: "Checked." });
    runtime.provider.emit({ ...identity, type: "activity", kind: "tool", phase: "completed", label: "read", activityId: "t-1" });
    runtime.provider.emit({ ...identity, type: "text", text: "Abandoned" });
    runtime.scheduler.runThrough(100);
    expect(runtime.store.snapshot().messages.map(({ content }) => content)).toContain("Abandoned");
    runtime.provider.emit({ ...identity, type: "text-snapshot", itemId: "pi:2:text", text: "", scope: "segment" });

    // The utility process disappears while the emptied segment's message is still open. Its provider cleanup is
    // then confirmed, as boot does for a dead runtime generation, before recovery runs.
    const generation = runtime.store.providerRunOwnership.all()[0]?.runtimeGenerationId;
    runtime.store.close();
    const reopened = new RuntimeStore(runtime.databasePath, runtime.workspacePath, { recoverInterruptedRuns: false });
    if (generation) reopened.providerRunOwnership.clearRuntimeGeneration(generation);
    reopened.recoverInterruptedRuns();
    expect(reopened.agentTurn(queued.turn.id)).toMatchObject({ status: "interrupted", terminalAssistantMessageId: null });
    expect(reopened.snapshot().messages
      .filter(({ turnId, role }) => turnId === queued.turn.id && role === "assistant")
      .map(({ content }) => content)).toEqual(["Checked."]);
    reopened.close();
  });

  it("hydrates an already projected live suffix exactly once for each renderer", async () => {
    const deliveries = new Map<string, ServerEvent[]>();
    const hub = new RuntimeSyncHub<string>((socket, event) => {
      const events = deliveries.get(socket) ?? [];
      events.push(event instanceof SerializedRuntimeEvent ? event.event : event);
      deliveries.set(socket, events);
    });
    let runtime!: ControllerRuntime;
    runtime = await controllerRuntime({
      broadcast: (event) => hub.broadcast(event),
      broadcastSnapshot: () => hub.broadcastSnapshot((sync) => ({
        ...runtime.store.shellSnapshot([providerInfo()]),
        sync,
      })),
    });
    const hydration = () => ({
      beforeFreshSnapshot: () =>
        runtime.controller.flushActiveStreamsForHydration(),
      snapshot: (sync: ReturnType<typeof hub.cursor>) => ({
        ...runtime.store.shellSnapshot([providerInfo()]),
        sync,
      }),
      approvals: [],
      inputs: [],
      secretRequests: [],
      plans: [],
    });

    hub.connect("existing", { kind: "none" }, hydration());
    hub.setConversationSubscription(
      "existing",
      "primary",
      runtime.conversationId,
    );
    deliveries.set("existing", []);
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Reconnect during live projection.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({
      ...identity,
      type: "text",
      text: "Durable before visible.",
    });
    runtime.provider.emit({
      ...identity,
      type: "reasoning-summary",
      text: "Reasoning is durable too.",
    });
    runtime.scheduler.runThrough(STREAM_PROJECTION_FIRST_FLUSH_MS);

    const existingLive = deliveries.get("existing")?.filter(
      (event) => event.type === "runtime.event"
        && (
          event.event.type === "agent.text"
          || event.event.type === "agent.reasoning"
        ),
    ) ?? [];
    expect(existingLive).toHaveLength(2);
    expect(existingLive.map((frame) =>
      frame.type === "runtime.event" ? frame.event.type : null,
    )).toEqual(["agent.text", "agent.reasoning"]);

    hub.connect("fresh", { kind: "none" }, hydration());
    expect(deliveries.get("fresh")?.some(
      (event) => event.type === "server.welcome",
    )).toBe(true);
    const freshDetail = runtime.store.conversationDetail(
      runtime.conversationId,
    );
    expect(freshDetail?.messages).toContainEqual(
      expect.objectContaining({
        turnId: queued.turn.id,
        content: "Durable before visible.",
      }),
    );
    expect(freshDetail?.reasonings).toContainEqual(
      expect.objectContaining({
        turnId: queued.turn.id,
        content: "Reasoning is durable too.",
      }),
    );
    expect(deliveries.get("existing")?.filter(
      (event) => event.type === "runtime.event"
        && (
          event.event.type === "agent.text"
          || event.event.type === "agent.reasoning"
        ),
    )).toHaveLength(2);

    hub.setConversationSubscription(
      "fresh",
      "primary",
      runtime.conversationId,
    );
    runtime.provider.emit({ ...identity, type: "text", text: " Next." });
    runtime.scheduler.runThrough(240);
    for (const socket of ["existing", "fresh"]) {
      const suffixes = deliveries.get(socket)?.filter(
        (event): event is Extract<ServerEvent, { type: "runtime.event" }> =>
          event.type === "runtime.event"
          && event.event.type === "agent.text"
          && event.event.text === " Next.",
      ) ?? [];
      expect(suffixes).toHaveLength(1);
    }

    runtime.controller.cancel(runtime.conversationId);
    await flushPromises();
    await closeRuntime(runtime);
  });

  it("flushes live durable state before a fresh renderer hydration", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Reconnect while this answer is streaming.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);

    runtime.provider.emit({
      ...identity,
      type: "text",
      text: "Visible before the reconnect.",
    });
    runtime.scheduler.runThrough(STREAM_PROJECTION_FIRST_FLUSH_MS);
    expect(runtime.events).toContainEqual(expect.objectContaining({
      type: "agent.text",
      text: "Visible before the reconnect.",
    }));
    expect(runtime.store.snapshot().messages).toContainEqual(
      expect.objectContaining({
        turnId: queued.turn.id,
        content: "Visible before the reconnect.",
      }),
    );

    runtime.controller.flushActiveStreamsForHydration();

    expect(runtime.store.snapshot().messages).toContainEqual(
      expect.objectContaining({
        turnId: queued.turn.id,
        content: "Visible before the reconnect.",
      }),
    );
    runtime.controller.cancel(runtime.conversationId);
    await flushPromises();
    await closeRuntime(runtime);
  });

  it("persists assistant prose on both sides of provider work as separate ordered messages", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Inspect, then explain.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);

    runtime.provider.emit({ ...identity, type: "text", text: "I’m checking the implementation." });
    runtime.provider.emit({
      ...identity,
      type: "activity",
      kind: "tool",
      phase: "started",
      label: "Read source",
    });
    runtime.provider.emit({
      ...identity,
      type: "activity",
      kind: "tool",
      phase: "completed",
      label: "Read source",
    });
    runtime.provider.emit({ ...identity, type: "text", text: "The source confirms the fix." });
    runtime.provider.resolve({
      status: "completed",
      text: "I’m checking the implementation.The source confirms the fix.",
    });
    await flushPromises();

    const turn = runtime.store.agentTurn(queued.turn.id);
    const assistantMessages = runtime.store.snapshot().messages
      .filter((message) => message.turnId === turn.id && message.role === "assistant");
    expect(assistantMessages.map(({ content }) => content)).toEqual([
      "I’m checking the implementation.",
      "The source confirms the fix.",
    ]);
    expect(turn.terminalAssistantMessageId).toBe(assistantMessages[1]?.id);
    const activity = runtime.store.snapshot().activities.find(({ turnId }) => turnId === turn.id);
    expect(activity).toMatchObject({
      turnId: turn.id,
      title: "Read source",
      status: "completed",
    });
    expect(Date.parse(assistantMessages[0]!.createdAt)).toBeLessThan(Date.parse(activity!.createdAt));
    expect(Date.parse(activity!.createdAt)).toBeLessThan(Date.parse(assistantMessages[1]!.createdAt));
    expect(runtime.events.filter(({ type }) =>
      type === "agent.text"
      || type === "agent.activity"
      || type === "agent.completed")).toEqual([
      expect.objectContaining({
        type: "agent.text",
        text: "I’m checking the implementation.",
      }),
      expect.objectContaining({
        type: "agent.activity",
        activity: expect.objectContaining({ status: "running" }),
      }),
      expect.objectContaining({
        type: "agent.activity",
        activity: expect.objectContaining({ status: "completed" }),
      }),
      expect.objectContaining({
        type: "agent.text",
        text: "The source confirms the fix.",
      }),
      expect.objectContaining({ type: "agent.completed" }),
    ]);

    const persistedAtSettlement = assistantMessages.map(({ id, content }) => ({ id, content }));
    expect(runtime.controller.handleProviderEvent({
      ...identity,
      type: "text",
      text: "late duplicate terminal text",
    })).toBe(false);
    expect(runtime.controller.handleProviderEvent({
      ...identity,
      type: "activity",
      kind: "tool",
      phase: "info",
      label: "Late activity",
    })).toBe(false);
    expect(runtime.store.snapshot().messages
      .filter((message) => message.turnId === turn.id && message.role === "assistant")
      .map(({ id, content }) => ({ id, content }))).toEqual(persistedAtSettlement);
    expect(runtime.events.filter(({ type }) => type === "agent.completed")).toHaveLength(1);
    await closeRuntime(runtime);
  });

  it("coalesces hundreds of interleaved deltas and drains both channels before approval", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Stream a long answer.",
    });
    const createMessage = vi.spyOn(runtime.store, "createMessage");
    const updateMessage = vi.spyOn(runtime.store, "updateMessageContent");
    const appendMessage = vi.spyOn(runtime.store, "appendMessageContent");
    const createReasoning = vi.spyOn(runtime.store, "createReasoning");
    const updateReasoning = vi.spyOn(runtime.store, "updateReasoning");
    const appendReasoning = vi.spyOn(runtime.store, "appendReasoningContent");
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);

    for (let index = 0; index < 600; index += 1) {
      runtime.provider.emit({ ...identity, type: "text", text: "a" });
      runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "r" });
    }
    expect(runtime.events.filter(({ type }) =>
      type === "agent.text" || type === "agent.reasoning")).toEqual([]);
    expect(createMessage).not.toHaveBeenCalled();
    expect(createReasoning).not.toHaveBeenCalled();

    runtime.scheduler.runThrough(96);
    expect(runtime.events.filter(({ type }) => type === "agent.text")).toEqual([
      expect.objectContaining({ text: "a".repeat(600) }),
    ]);
    expect(runtime.events.filter(({ type }) => type === "agent.reasoning")).toEqual([
      expect.objectContaining({ text: "r".repeat(600) }),
    ]);

    for (let index = 0; index < 350; index += 1) {
      runtime.provider.emit({ ...identity, type: "text", text: "b" });
      runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "s" });
    }
    runtime.provider.emit({
      ...identity,
      type: "approval",
      request: {
        requestId: "stream-approval",
        kind: "command",
        title: "Run the final check",
        permissionRoots: [],
        availableDecisions: ["approve", "cancel"],
      },
    });

    const streamed = runtime.events.filter(({ type }) =>
      type === "agent.text" || type === "agent.reasoning" || type === "agent.approval.requested");
    expect(streamed).toEqual([
      expect.objectContaining({ type: "agent.text", text: "a".repeat(600) }),
      expect.objectContaining({ type: "agent.reasoning", text: "r".repeat(600) }),
      expect.objectContaining({ type: "agent.text", text: "b".repeat(350) }),
      expect.objectContaining({ type: "agent.reasoning", text: "s".repeat(350) }),
      expect.objectContaining({ type: "agent.approval.requested" }),
    ]);
    expect(runtime.scheduler.shortTimerCount()).toBe(0);
    expect(createMessage).toHaveBeenCalledTimes(1);
    expect(updateMessage).not.toHaveBeenCalled();
    expect(appendMessage).toHaveBeenCalledTimes(1);
    expect(createReasoning).toHaveBeenCalledTimes(1);
    expect(updateReasoning).not.toHaveBeenCalled();
    expect(appendReasoning).toHaveBeenCalledTimes(2);
    expect(runtime.events.filter(({ type }) =>
      type === "agent.commentary.persisted")).toEqual([
      expect.objectContaining({
        message: expect.objectContaining({
          content: `${"a".repeat(600)}${"b".repeat(350)}`,
        }),
      }),
    ]);
    expect(
      createMessage.mock.calls.length
      + updateMessage.mock.calls.length
      + appendMessage.mock.calls.length
      + createReasoning.mock.calls.length
      + updateReasoning.mock.calls.length
      + appendReasoning.mock.calls.length,
    ).toBeLessThan(10);

    runtime.provider.emit({
      ...identity,
      type: "approval-resolved",
      requestId: "stream-approval",
      decision: "approve",
    });
    runtime.provider.resolve({
      text: `${"a".repeat(600)}${"b".repeat(350)}`,
    });
    await flushPromises();

    const turn = runtime.store.agentTurn(queued.turn.id);
    expect(runtime.store.snapshot().messages).toContainEqual(expect.objectContaining({
      id: turn.terminalAssistantMessageId,
      content: `${"a".repeat(600)}${"b".repeat(350)}`,
    }));
    expect(runtime.store.snapshot().reasonings).toContainEqual(expect.objectContaining({
      turnId: queued.turn.id,
      content: `${"r".repeat(600)}${"s".repeat(350)}`,
      status: "completed",
    }));
    expect(runtime.scheduler.timers).toHaveLength(0);
    await closeRuntime(runtime);
  });

  it("replaces the turn's reasoning when the provider republishes it whole (T3 4ecbe5508)", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Think twice." });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "Earlier message. " });
    runtime.scheduler.runThrough(100);
    runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "Abandoned attempt" });
    runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "Earlier message. ", replace: true });
    runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "Replacement attempt" });
    runtime.provider.resolve({ status: "completed", text: "" });
    await flushPromises();

    expect(runtime.store.snapshot().reasonings.filter(({ turnId }) => turnId === queued.turn.id))
      .toEqual([expect.objectContaining({ content: "Earlier message. Replacement attempt" })]);
    expect(runtime.events.filter(({ type }) => type === "agent.reasoning")).toEqual([
      expect.objectContaining({ text: "Earlier message. " }),
      expect.objectContaining({ text: "Earlier message. ", replace: true }),
      expect.objectContaining({ text: "Replacement attempt" }),
    ]);
    await closeRuntime(runtime);
  });

  it.each([
    ["joined with blank lines (Pi, Grok, OpenCode)", "A\n\nB\n\nC"],
    ["concatenated (Codex, Claude)", "ABC"],
  ])("corrects only the last of three messages when the final result is %s", async (_style, final) => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Three steps." });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    // The streamed last message differs from the result, so the result is mapped onto the closed segments.
    for (const [index, text] of ["A", "B", "C draft"].entries()) {
      if (index > 0) runtime.provider.emit({ ...identity, type: "text-boundary" });
      runtime.provider.emit({ ...identity, type: "text", text });
      if (index < 2) runtime.provider.emit({ ...identity, type: "activity", kind: "tool", phase: "completed", label: "read", activityId: `t-${index}` });
    }
    runtime.provider.resolve({ status: "completed", text: final });
    await flushPromises();
    const messages = runtime.store.snapshot().messages.filter(({ turnId, role }) => turnId === queued.turn.id && role === "assistant");
    expect(messages.map(({ content }) => content)).toEqual(["A", "B", "C"]);
    expect(runtime.store.agentTurn(queued.turn.id).terminalAssistantMessageId).toBe(messages[2]!.id);
    await closeRuntime(runtime);
  });

  it("tells renderers when the final result empties the open segment, and settles without its message", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Two steps." });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({ ...identity, type: "text", text: "Checked." });
    runtime.provider.emit({ ...identity, type: "activity", kind: "tool", phase: "completed", label: "read", activityId: "t-1" });
    runtime.provider.emit({ ...identity, type: "text", text: "Abandoned" });
    runtime.scheduler.runThrough(100);
    runtime.provider.resolve({ status: "completed", text: "Checked." });
    await flushPromises();
    const messages = runtime.store.snapshot().messages.filter(({ turnId, role }) => turnId === queued.turn.id && role === "assistant");
    expect(messages.map(({ content }) => content)).toEqual(["Checked."]);
    expect(runtime.store.agentTurn(queued.turn.id).terminalAssistantMessageId).toBe(messages[0]!.id);
    const replaced = runtime.events.findIndex((event) => event.type === "agent.text" && event.replace === true && event.text === "");
    expect(replaced).toBeGreaterThan(-1);
    expect(runtime.events[replaced + 1]).toEqual({ type: "conversation.detail.invalidated", conversationId: runtime.conversationId });
    await closeRuntime(runtime);
  });

  it("does not start the last message with the blank line a joined result puts between two messages", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Two steps." });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({ ...identity, type: "text", text: "First." });
    runtime.provider.emit({ ...identity, type: "text-boundary" });
    runtime.provider.emit({ ...identity, type: "text", text: "Second." });
    runtime.provider.resolve({ status: "completed", text: "First.\n\nSecond." });
    await flushPromises();
    expect(runtime.store.snapshot().messages.filter(({ turnId, role }) => turnId === queued.turn.id && role === "assistant")
      .map(({ content }) => content)).toEqual(["First.", "Second."]);
    await closeRuntime(runtime);
  });

  it("keeps unsaved reasoning when a replacement equals what streamed", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Think once." });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "B" });
    runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "B", replace: true });
    runtime.provider.resolve({ status: "completed", text: "" });
    await flushPromises();
    expect(runtime.store.snapshot().reasonings.filter(({ turnId }) => turnId === queued.turn.id))
      .toEqual([expect.objectContaining({ content: "B" })]);
    expect(runtime.events.filter(({ type }) => type === "agent.reasoning")).toEqual([
      expect.objectContaining({ text: "B" }),
    ]);
    await closeRuntime(runtime);
  });

  it("replaces only the open assistant segment, leaving earlier segments before their activity", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Read and answer." });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({ ...identity, type: "text", text: "Let me read the file." });
    runtime.provider.emit({ ...identity, type: "activity", kind: "tool", phase: "started", label: "read", activityId: "read-1" });
    runtime.provider.emit({ ...identity, type: "activity", kind: "tool", phase: "completed", label: "read", activityId: "read-1" });
    runtime.provider.emit({ ...identity, type: "text-boundary" });
    runtime.provider.emit({ ...identity, type: "text", text: "Abandoned attempt" });
    runtime.scheduler.runThrough(100);
    runtime.provider.emit({ ...identity, type: "text-snapshot", itemId: "pi:2:text", text: "", scope: "segment" });
    runtime.provider.emit({ ...identity, type: "text", text: "Final answer" });
    runtime.provider.resolve({ status: "completed", text: "Let me read the file.\n\nFinal answer" });
    await flushPromises();

    const messages = runtime.store.snapshot().messages
      .filter(({ turnId, role }) => turnId === queued.turn.id && role === "assistant");
    expect(messages.map(({ content }) => content)).toEqual(["Let me read the file.", "Final answer"]);
    const activity = runtime.store.conversationDetail(runtime.conversationId)!.activities.find(({ title }) => title === "read")!;
    expect(Date.parse(messages[0]!.createdAt)).toBeLessThanOrEqual(Date.parse(activity.createdAt));
    expect(Date.parse(messages[1]!.createdAt)).toBeGreaterThanOrEqual(Date.parse(activity.createdAt));
    expect(runtime.events).toContainEqual(expect.objectContaining({ type: "agent.text", text: "", replace: true }));
    // A detail loaded before the replacement must not keep showing the abandoned text.
    const replaced = runtime.events.findIndex((event) => event.type === "agent.text" && event.replace === true);
    expect(runtime.events[replaced + 1]).toEqual({ type: "conversation.detail.invalidated", conversationId: runtime.conversationId });
    expect(runtime.events.some(({ type }) => type === "agent.text.replaced")).toBe(false);
    await closeRuntime(runtime);
  });

  it("flushes exact assistant and reasoning content when completion beats the timers", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Complete before the stream timer.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    for (const character of "pending assistant") {
      runtime.provider.emit({ ...identity, type: "text", text: character });
    }
    for (const character of "pending reasoning") {
      runtime.provider.emit({ ...identity, type: "reasoning-summary", text: character });
    }

    runtime.provider.resolve({
      status: "completed",
      text: "pending assistant",
    });
    await flushPromises();

    const turn = runtime.store.agentTurn(queued.turn.id);
    const terminalAssistantMessage = runtime.store.snapshot().messages.find(
      ({ id }) => id === turn.terminalAssistantMessageId,
    );
    expect(terminalAssistantMessage).toMatchObject({
      id: turn.terminalAssistantMessageId,
      content: "pending assistant",
    });
    expect(runtime.store.snapshot().reasonings).toContainEqual(expect.objectContaining({
      turnId: queued.turn.id,
      content: "pending reasoning",
      status: "completed",
    }));
    const streamEvents = runtime.events.filter(({ type }) =>
      type === "agent.text" || type === "agent.reasoning" || type === "agent.completed");
    expect(streamEvents).toEqual([
      expect.objectContaining({ type: "agent.text", text: "pending assistant" }),
      expect.objectContaining({ type: "agent.reasoning", text: "pending reasoning" }),
      expect.objectContaining({ type: "agent.completed" }),
    ]);
    const terminalEvent = runtime.events.find((event) => (
      event.type === "agent.completed" && event.turnId === queued.turn.id
    ));
    expect(terminalEvent).toMatchObject({
      type: "agent.completed",
      terminalAssistantMessageId: terminalAssistantMessage?.id,
      terminalAssistantMessage,
    });
    expect(runtime.events).not.toContainEqual({
      type: "conversation.message.persisted",
      message: terminalAssistantMessage,
    });
    expect(runtime.scheduler.timers).toHaveLength(0);
    await closeRuntime(runtime);
  });

  it("normalizes once at authoritative ingress while preserving surrogate pairs split across provider deltas", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Stream split Unicode.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({ ...identity, type: "text", text: "a\ud83d" });
    runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "r\ud83e" });
    runtime.controller.flushActiveStreamsForHydration();
    expect(runtime.events.filter(({ type }) => type === "agent.text"))
      .toEqual([expect.objectContaining({ text: "a" })]);
    expect(runtime.events.filter(({ type }) => type === "agent.reasoning"))
      .toEqual([expect.objectContaining({ text: "r" })]);
    runtime.provider.emit({ ...identity, type: "text", text: "\ude00b\ud800" });
    runtime.provider.emit({ ...identity, type: "reasoning-summary", text: "\udde0s\udc00" });
    runtime.provider.resolve({
      status: "completed",
      text: "",
    });
    await flushPromises();

    const turn = runtime.store.agentTurn(queued.turn.id);
    expect(runtime.events.filter(({ type }) => type === "agent.text")
      .map((event) => event.type === "agent.text" ? event.text : "").join(""))
      .toBe("a😀b\ufffd");
    expect(runtime.events.filter(({ type }) => type === "agent.reasoning")
      .map((event) => event.type === "agent.reasoning" ? event.text : "").join(""))
      .toBe("r🧠s\ufffd");
    expect(runtime.store.message(turn.terminalAssistantMessageId!).content)
      .toBe("a😀b\ufffd");
    expect(runtime.store.snapshot().reasonings.find(
      ({ turnId }) => turnId === turn.id,
    )?.content).toBe("r🧠s\ufffd");

    await runtime.controller.dispose();
    runtime.store.close();
    const reopened = new RuntimeStore(
      runtime.databasePath,
      runtime.workspacePath,
      { recoverInterruptedRuns: false },
    );
    expect(reopened.message(turn.terminalAssistantMessageId!).content)
      .toBe("a😀b\ufffd");
    expect(reopened.snapshot().reasonings.find(
      ({ turnId }) => turn.id === turnId,
    )?.content).toBe("r🧠s\ufffd");
    reopened.close();
  });

  it("persists an authoritative terminal correction without appending it as a delta", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Correct the terminal value.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({ ...identity, type: "text", text: "draft value" });
    runtime.scheduler.runThrough(STREAM_PROJECTION_FIRST_FLUSH_MS);
    expect(runtime.events.filter(({ type }) => type === "agent.text")).toEqual([
      expect.objectContaining({ text: "draft value" }),
    ]);

    runtime.provider.resolve({
      status: "completed",
      text: "authoritative final value",
      textTruncated: false,
    });
    await flushPromises();

    const turn = runtime.store.agentTurn(queued.turn.id);
    expect(runtime.store.snapshot().messages).toContainEqual(expect.objectContaining({
      id: turn.terminalAssistantMessageId,
      content: "authoritative final value",
    }));
    expect(runtime.events.filter(({ type }) => type === "agent.text")).toHaveLength(1);
    expect(runtime.events.filter(({ type }) => type === "agent.completed")).toHaveLength(1);
    expect(runtime.scheduler.timers).toHaveLength(0);
    await closeRuntime(runtime);
  });

  it("flushes pending text before a cancellation wins a terminal race", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Cancel this turn.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    for (let index = 0; index < 400; index += 1) {
      runtime.provider.emit({ ...identity, type: "text", text: "z" });
    }

    expect(runtime.controller.cancel(runtime.conversationId)).toBe(true);
    runtime.provider.resolve({ status: "completed", text: "late provider result" });
    await flushPromises();

    const turn = runtime.store.agentTurn(queued.turn.id);
    expect(turn).toMatchObject({
      status: "cancelled",
      terminalReason: "user-cancelled",
    });
    expect(runtime.store.snapshot().messages).toContainEqual(expect.objectContaining({
      id: turn.terminalAssistantMessageId,
      content: "z".repeat(400),
    }));
    const terminalIndex = runtime.events.findIndex(({ type }) =>
      type === "agent.completed" || type === "agent.failed");
    const textIndex = runtime.events.findIndex(({ type }) => type === "agent.text");
    expect(textIndex).toBeGreaterThanOrEqual(0);
    expect(textIndex).toBeLessThan(terminalIndex);
    expect(runtime.events.filter(({ type }) =>
      type === "agent.completed" || type === "agent.failed")).toHaveLength(1);
    expect(runtime.scheduler.timers).toHaveLength(0);
    expect(runtime.controller.handleProviderEvent({
      ...identity,
      type: "text",
      text: "stale",
    })).toBe(false);
    expect(runtime.scheduler.timers).toHaveLength(0);
    await closeRuntime(runtime);
  });

  it("drains pending channels before runtime shutdown interrupts the turn", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Interrupt during shutdown.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({ ...identity, type: "text", text: "saved before shutdown" });
    runtime.provider.emit({
      ...identity,
      type: "reasoning-summary",
      text: "reasoning before shutdown",
    });

    await runtime.controller.dispose("runtime-shutdown");

    const turn = runtime.store.agentTurn(queued.turn.id);
    expect(turn).toMatchObject({
      status: "interrupted",
      terminalReason: "runtime-shutdown",
      terminalAssistantMessageId: expect.any(String),
    });
    expect(runtime.store.snapshot().messages).toContainEqual(expect.objectContaining({
      id: turn.terminalAssistantMessageId,
      content: "saved before shutdown",
    }));
    expect(runtime.store.snapshot().reasonings).toContainEqual(expect.objectContaining({
      turnId: turn.id,
      content: "reasoning before shutdown",
      status: "failed",
    }));
    const terminalAssistantMessage = runtime.store.snapshot().messages.find(
      ({ id }) => id === turn.terminalAssistantMessageId,
    );
    expect(runtime.events.filter(({ type }) =>
      type === "agent.text" || type === "agent.reasoning" || type === "agent.failed")).toEqual([
      expect.objectContaining({ type: "agent.text", text: "saved before shutdown" }),
      expect.objectContaining({ type: "agent.reasoning", text: "reasoning before shutdown" }),
      expect.objectContaining({
        type: "agent.failed",
        terminalAssistantMessageId: terminalAssistantMessage?.id,
        terminalAssistantMessage,
      }),
    ]);
    expect(runtime.events).not.toContainEqual({
      type: "conversation.message.persisted",
      message: terminalAssistantMessage,
    });
    expect(runtime.scheduler.timers).toHaveLength(0);
    await closeRuntime(runtime);
  });

  it("drains pending channels before a runtime crash interrupts the turn", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Preserve pending output across a runtime crash.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    runtime.provider.emit({
      ...identity,
      type: "text",
      text: "assistant output before crash",
    });
    runtime.provider.emit({
      ...identity,
      type: "reasoning-summary",
      text: "reasoning before crash",
    });

    await runtime.controller.dispose("runtime-crash");

    const turn = runtime.store.agentTurn(queued.turn.id);
    expect(turn).toMatchObject({
      status: "interrupted",
      terminalReason: "runtime-crash",
      terminalAssistantMessageId: expect.any(String),
    });
    expect(runtime.store.snapshot().messages).toContainEqual(expect.objectContaining({
      id: turn.terminalAssistantMessageId,
      turnId: turn.id,
      content: "assistant output before crash",
    }));
    expect(runtime.store.snapshot().reasonings).toContainEqual(expect.objectContaining({
      turnId: turn.id,
      content: "reasoning before crash",
      status: "failed",
    }));
    expect(runtime.events.filter(({ type }) =>
      type === "agent.text" || type === "agent.reasoning" || type === "agent.failed")).toEqual([
      expect.objectContaining({ type: "agent.text", text: "assistant output before crash" }),
      expect.objectContaining({ type: "agent.reasoning", text: "reasoning before crash" }),
      expect.objectContaining({ type: "agent.failed" }),
    ]);
    expect(runtime.scheduler.timers).toHaveLength(0);
    await closeRuntime(runtime);
  });

  it("settles a timer persistence error exactly once without leaking a timer exception", async () => {
    const runtime = await controllerRuntime();
    const queued = runtime.controller.queue({
      conversationId: runtime.conversationId,
      content: "Exercise persistence failure.",
    });
    runtime.controller.start(queued.turn.id);
    const identity = providerIdentity(runtime);
    const originalCreateMessage = runtime.store.createMessage.bind(runtime.store);
    vi.spyOn(runtime.store, "createMessage").mockImplementation((...args) => {
      if (args[2] === "assistant") throw new Error("forced assistant persistence failure");
      return originalCreateMessage(...args);
    });

    runtime.provider.emit({ ...identity, type: "text", text: "uncommitted text" });
    expect(() => runtime.scheduler.runThrough(120)).not.toThrow();
    await flushPromises();

    expect(runtime.store.agentTurn(queued.turn.id)).toMatchObject({
      status: "failed",
      terminalReason: expect.stringContaining("stream-persistence-failed"),
    });
    expect(runtime.provider.cancelCount).toBe(1);
    expect(runtime.events.filter(({ type }) => type === "agent.failed")).toHaveLength(1);
    expect(runtime.events.filter(({ type }) => type === "agent.text")).toHaveLength(0);
    expect(runtime.scheduler.timers).toHaveLength(0);
    runtime.provider.emit({ ...identity, type: "text", text: "late" });
    expect(runtime.events.filter(({ type }) => type === "agent.failed")).toHaveLength(1);
    await closeRuntime(runtime);
  });
});
