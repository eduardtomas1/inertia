// @inertia-test-suite portable
import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { startRuntime } from "../../src/server";
import type { RuntimeOptions } from "../../src/server/runtime-types";

const recorded = vi.hoisted(() => {
  const state = { steps: [] as string[], listenError: null as Error | null };
  const now = <Value>(step: string, value?: Value) => () => {
    state.steps.push(step);
    return value as Value;
  };
  const later = <Value>(step: string, value?: Value) => async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    state.steps.push(step);
    return value as Value;
  };
  return { state, now, later };
});
const { later } = recorded;

class RecordingServer extends EventEmitter {
  listen(_port: number, _host: string, listening: () => void): void {
    setImmediate(() => {
      const { listenError, steps } = recorded.state;
      steps.push("listen");
      if (listenError) this.emit("error", listenError);
      else listening();
    });
  }
  address = () => ({ port: 4321 });
  close = (closed: () => void): void => {
    void later("close http server")().then(closed);
  };
}

vi.mock("../../src/server/boot/startup", () => ({
  prepareRuntimeStartup: recorded.now("startup", {
    dataDirectory: "/data",
    runtimeSafetyLock: false,
    manuallyRetiredGenerations: [],
    authorizedModernGenerationIds: new Set(),
    startupRecovery: { exitedUnconfirmedGenerations: [], priorBootLeasesCleared: true },
    mascotStatus: { close: recorded.now("close mascot status") },
  }),
}));
vi.mock("../../src/server/git/runner", async (original) => ({
  ...await original<typeof import("../../src/server/git/runner")>(),
  prepareGitExecutable: recorded.later("git executable"),
}));
vi.mock("../../src/server/runtime/attachments/private-generated-attachments", () => ({
  PrivateGeneratedAttachmentStore: { create: recorded.later("generated attachments", {}) },
}));
vi.mock("../../src/server/boot/admission", () => ({
  createRuntimeAdmission: recorded.now("admission", {
    runtimeLifetimeAbort: new AbortController(),
    postReady: { artifactReconciliation: Promise.resolve() },
    updatePreparation: { drainTracked: recorded.later("drain tracked commands") },
  }),
}));
vi.mock("../../src/server/boot/store", () => ({
  openRuntimeStore: recorded.now("store", {
    store: {
      databaseRecoveryReport: () => null,
      beginShutdown: recorded.now("begin store shutdown"),
      orchestration: { lanes: { close: recorded.later("close queue lanes") } },
      close: recorded.now("close store without backup"),
      backupAndClose: recorded.later("close store"),
    },
  }),
}));
vi.mock("../../src/server/runtime-startup-recovery", async (original) => ({
  ...await original<typeof import("../../src/server/runtime-startup-recovery")>(),
  initializeRuntimePersistence: recorded.later("persistence", {
    conversationAttachments: { close: recorded.later("close attachments") },
    orchestrationEffects: { stop: recorded.later("stop effects") },
  }),
}));
vi.mock("../../src/server/boot/workspace-services", () => ({
  createWorkspaceServices: recorded.now("workspace services", {
    secureFileAuthorities: { clear: recorded.now("clear file authorities") },
    projectIdentities: {
      dispose: recorded.now("dispose project identities"),
      drain: recorded.later("drain project identities"),
    },
    turnGitArtifacts: {
      beginShutdown: recorded.now("begin artifact shutdown"),
      settleShutdown: recorded.later("settle artifacts"),
    },
    terminals: { disposeAll: recorded.later("dispose terminals") },
    backendProfileController: { initialize: recorded.later("backend profiles") },
  }),
}));
vi.mock("../../src/server/boot/provider-runtime", () => ({
  createProviderRuntime: recorded.now("provider runtime", {
    providers: { beginShutdown: recorded.now("begin provider shutdown") },
    maintenanceCleanupAuthorities: new Set(),
  }),
}));
vi.mock("../../src/server/provider/maintenance-recovery", () => ({
  recoverProviderMaintenanceJournal: recorded.later("provider maintenance recovery", []),
}));
vi.mock("../../src/server/boot/snapshots", () => ({
  createRuntimeSnapshots: () => recorded.now("snapshots", {
    server: new RecordingServer(),
    websocketPath: "/runtime/test",
    detachedChatRuntimeSecurity: { activate: recorded.now("detached chats") },
    currentSnapshot: recorded.now("running runtime"),
    snapshotBroadcasts: { close: recorded.now("close snapshot broadcasts") },
    runtimeSync: { terminateAll: recorded.now("disconnect clients") },
  })(),
}));
vi.mock("../../src/server/boot/run-controllers", () => ({
  createRunControllers: recorded.now("run controllers", {
    isolatedRuns: { dispose: recorded.later("dispose isolated runs") },
  }),
}));
vi.mock("../../src/server/boot/provider-maintenance", () => ({
  createProviderMaintenance: recorded.now("provider maintenance", {
    providerMaintenance: { dispose: recorded.later("dispose provider maintenance") },
    refreshProviderInfo: {},
  }),
}));
vi.mock("../../src/server/boot/turn-runtime", () => ({
  createTurnRuntime: recorded.now("turn runtime", {
    turns: { dispose: recorded.later("dispose turns") },
    agentThreads: {
      secrets: { whenRestored: recorded.later("agent secrets") },
      creation: { setup: { shutdown: recorded.later("stop worktree setup") } },
    },
    delegation: { dispose: recorded.now("dispose delegation") },
    scheduledTasks: { dispose: recorded.now("dispose scheduled tasks") },
    watchers: { dispose: recorded.now("dispose watchers") },
    unregisterRunControlEffects: recorded.now("unregister run control"),
  }),
}));
vi.mock("../../src/server/boot/command-boundary", () => ({
  createCommandBoundary: recorded.now("command boundary", {
    webSocketBoundary: { close: recorded.later("close websocket boundary") },
  }),
}));
vi.mock("../../src/server/boot/private-connect", () => ({
  createPrivateConnectBoundary: recorded.now("private connect", {}),
}));

const options = { defaultWorkspacePath: "/workspace" } as RuntimeOptions;

const BOOT_THROUGH_LISTEN = [
  "startup",
  "git executable",
  "generated attachments",
  "admission",
  "store",
  "persistence",
  "workspace services",
  "provider runtime",
  "provider maintenance recovery",
  "snapshots",
  "run controllers",
  "provider maintenance",
  "backend profiles",
  "turn runtime",
  "command boundary",
  "listen",
];

beforeEach(() => {
  recorded.state.steps = [];
  recorded.state.listenError = null;
});

describe("runtime boot order", () => {
  it("finishes each stage before the next one starts", async () => {
    const runtime = await startRuntime(options);

    expect(recorded.state.steps).toEqual([
      ...BOOT_THROUGH_LISTEN,
      "detached chats",
      "private connect",
      "agent secrets",
      "running runtime",
    ]);
    expect(runtime.websocketUrl).toBe("ws://127.0.0.1:4321/runtime/test");
  });

  it("closes the store and stops when the server cannot listen", async () => {
    recorded.state.listenError = new Error("The port is taken.");

    await expect(startRuntime(options)).rejects.toThrow("The port is taken.");

    expect(recorded.state.steps).toEqual([...BOOT_THROUGH_LISTEN, "close store without backup"]);
  });
});

describe("runtime shutdown order", () => {
  it("stops new work, then runs, then clients, the server and last the store", async () => {
    const runtime = await startRuntime(options);
    recorded.state.steps = [];

    await Promise.all([runtime.close(), runtime.close()]);

    const { steps } = recorded.state;
    const quiesced = [
      "begin store shutdown",
      "dispose project identities",
      "close snapshot broadcasts",
      "close mascot status",
      "dispose watchers",
      "dispose scheduled tasks",
      "dispose delegation",
      "clear file authorities",
      "begin artifact shutdown",
      "begin provider shutdown",
      "close queue lanes",
      "unregister run control",
      "stop effects",
      "drain tracked commands",
      "drain project identities",
    ];
    const owned = [
      "stop worktree setup",
      "close attachments",
      "dispose terminals",
      "dispose provider maintenance",
      "dispose isolated runs",
      "dispose turns",
    ];
    expect(steps.slice(0, quiesced.length)).toEqual(quiesced);
    expect(steps.slice(quiesced.length, quiesced.length + owned.length).sort()).toEqual([...owned].sort());
    expect(steps.indexOf("dispose turns")).toBeGreaterThan(steps.indexOf("dispose isolated runs"));
    expect(steps.slice(quiesced.length + owned.length)).toEqual([
      "settle artifacts",
      "disconnect clients",
      "close websocket boundary",
      "close http server",
      "close store",
    ]);
  });
});
