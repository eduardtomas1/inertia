// @inertia-test-suite portable
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RuntimeBootState } from "../../src/server/boot/boot-state";
import { createRuntimeSnapshots } from "../../src/server/boot/snapshots";
import { createTurnRuntime } from "../../src/server/boot/turn-runtime";
import type { RuntimeOptions } from "../../src/server/runtime-types";
import type { RuntimeMutationEvent } from "../../src/shared/contracts";

type SettledTurn = { id: string; conversationId: string };

const recorded = vi.hoisted(() => {
  const state = {
    steps: [] as string[],
    recoverQueue: null as (() => Promise<void>) | null,
    settleTurn: null as ((turn: { id: string; conversationId: string }) => void) | null,
  };
  const later = async (step: string): Promise<void> => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    state.steps.push(step);
  };
  return { state, later };
});
const { state } = recorded;

vi.mock("../../src/server/runtime/turns/turn-controller", () => ({
  TurnController: class {
    constructor(...dependencies: unknown[]) {
      state.steps.push("create turns");
      state.settleTurn = (dependencies[5] as { onTurnSettled: typeof state.settleTurn }).onTurnSettled;
    }
  },
}));
vi.mock("../../src/server/runtime/delegation/delegation-runtime", () => ({
  createDelegationRuntime: () => {
    state.steps.push("create delegation");
    return {
      recover: () => recorded.later("recover delegation"),
      onTurnSettled: (turn: SettledTurn) => { state.steps.push(`delegation settles ${turn.id}`); },
      observe: (event: RuntimeMutationEvent) => { state.steps.push(`delegation observes ${event.type}`); },
    };
  },
}));
vi.mock("../../src/server/runtime/agent-thread-runtime", () => ({
  createAgentThreadRuntime: () => {
    state.steps.push("create agent threads");
    return { manager: { onSourceTurnSettled: () => undefined } };
  },
}));
vi.mock("../../src/server/runtime/queued-message-runtime", () => ({
  createQueuedMessageRuntime: () => {
    state.steps.push("create queue");
    return {
      onTurnSettled: () => undefined,
      start: (recover: () => Promise<void>) => {
        state.steps.push("start queue");
        state.recoverQueue = recover;
      },
    };
  },
}));
vi.mock("../../src/server/runtime/scheduled-tasks/scheduled-task-runtime", () => ({
  createScheduledTaskRuntime: () => {
    state.steps.push("create scheduled tasks");
    return {
      onTurnSettled: () => undefined,
      start: () => { state.steps.push("start scheduled tasks"); },
    };
  },
}));
vi.mock("../../src/server/runtime/watcher/watcher-runtime", () => ({
  createWatcherRuntime: () => {
    state.steps.push("create watchers");
    return { observe: () => undefined, onTurnSettled: () => undefined };
  },
}));
vi.mock("../../src/server/runtime/duo/duo-launch-coordinator", () => ({
  DuoLaunchCoordinator: class { onTurnSettled(): void {} },
}));
vi.mock("../../src/server/runtime/conversation-title-service", () => ({
  createConversationTitleRuntime: () => ({ onTurnSettled: () => undefined }),
}));
vi.mock("../../src/server/runtime/run-control-effect-handlers", () => ({
  registerRunControlEffectHandlers: () => () => undefined,
}));
vi.mock("../../src/server/runtime/idle-compaction-scheduler", () => ({ startIdleCompaction: () => undefined }));
vi.mock("../../src/server/usage/runtime", () => ({ usageLimitsRuntime: () => ({}) }));

type SnapshotStages = Parameters<typeof createRuntimeSnapshots>[2];
type TurnStages = Parameters<typeof createTurnRuntime>[2];

function stagedBoot() {
  const boot = new RuntimeBootState();
  const options = { defaultWorkspacePath: "/workspace", enableProviders: false } as RuntimeOptions;
  const store = {
    conversationWorktrees: { recordCreation: () => undefined },
    orchestration: { queue: { onCancel: () => undefined } },
    createInitialBackup: () => undefined,
  };
  const services = {
    terminals: {},
    compactions: { onSettled: () => undefined, isCompacting: () => false },
    backendProfileController: { attachChangeListener: () => undefined },
  };
  const startup = {
    dataDirectory: "/data",
    mascotStatus: { observe: () => undefined },
    runtimeSafetyLock: false,
    startupRecovery: {},
  };
  const providers = { cachedMetadata: () => null };
  const admission = {
    send: () => true,
    runtimeLifetimeAbort: new AbortController(),
    commandIncidents: { report: () => undefined },
  };
  const snapshots = createRuntimeSnapshots(options, boot, {
    startup,
    admission,
    storage: { store },
    services,
    providerRuntime: { providers },
    providerMaintenanceRecovery: [],
  } as unknown as SnapshotStages);
  const start = () => createTurnRuntime(options, boot, {
    startup,
    generatedAttachments: {},
    admission,
    storage: { store },
    persistence: { conversationAttachments: { directory: "/data/attachments" }, orchestrationEffects: {} },
    services,
    providerRuntime: { providers },
    snapshots: { ...snapshots, agentWorkflows: { attachNativeGoalRuntime: () => undefined } },
    runControllers: {},
    maintenance: { rateLimitChanges: { subscribe: () => () => undefined } },
  } as unknown as TurnStages);
  return { boot, snapshots, start };
}

const invalidated: RuntimeMutationEvent = { type: "conversation.detail.invalidated", conversationId: "chat" };

beforeEach(() => {
  state.steps = [];
  state.recoverQueue = null;
  state.settleTurn = null;
});

describe("turn stage order", () => {
  it("creates delegation before the queue starts and recovers it before scheduled tasks", async () => {
    const { boot, start } = stagedBoot();

    const stage = start();

    expect(state.steps).toEqual([
      "create turns",
      "create delegation",
      "create agent threads",
      "create queue",
      "create scheduled tasks",
      "start queue",
      "create watchers",
    ]);
    expect(boot.turns).toBe(stage.turns);
    expect(boot.delegation).toBe(stage.delegation);
    expect(boot.agentThreads).toBe(stage.agentThreads);
    expect(boot.watchers).toBe(stage.watchers);

    state.steps = [];
    await state.recoverQueue!();
    expect(state.steps).toEqual(["recover delegation", "start scheduled tasks"]);
  });

  it("tells delegation about settled turns and broadcast events once it exists", async () => {
    const { snapshots, start } = stagedBoot();
    snapshots.broadcast(invalidated);
    expect(state.steps).toEqual([]);

    start();
    state.steps = [];
    snapshots.broadcast(invalidated);
    expect(state.steps).toEqual(["delegation observes conversation.detail.invalidated"]);

    state.steps = [];
    state.settleTurn!({ id: "turn", conversationId: "chat" });
    await vi.waitFor(() => { expect(state.steps).toEqual(["delegation settles turn"]); });
  });
});
