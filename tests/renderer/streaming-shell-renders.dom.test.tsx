import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  defaultSettings,
  type AgentTurn,
  type AppSnapshot,
  type ClientCommand,
  type ConversationDetail,
  type ConversationShell,
  type Project,
  type RuntimeMutationEvent,
  type ServerEvent,
} from "../../src/shared/contracts";
import { continuationIdentityForSelection } from "../../src/shared/model-routing";
import {
  buildDraftConversation,
  buildNewConversationPayload,
} from "../../src/renderer/src/lib/newConversation";
import type { RenderCounts } from "../helpers/render-counts";

const harness = vi.hoisted(() => ({ counts: null as unknown }));

async function counts(): Promise<RenderCounts> {
  const { createRenderCounts } = await import("../helpers/render-counts");
  harness.counts ??= createRenderCounts();
  return harness.counts as RenderCounts;
}

vi.mock("../../src/renderer/src/hooks/useProjectChatNavigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/hooks/useProjectChatNavigation")>();
  const { trackIdentity } = await counts();
  return {
    ...actual,
    useProjectChatNavigation: (...args: Parameters<typeof actual.useProjectChatNavigation>) => {
      const navigation = actual.useProjectChatNavigation(...args);
      trackIdentity("sendMessage", navigation.sendMessage);
      trackIdentity("openGlobalChat", navigation.openGlobalChat);
      trackIdentity("selectGlobalChatProject", navigation.selectGlobalChatProject);
      trackIdentity("importProject", navigation.importProject);
      return navigation;
    },
  };
});
vi.mock("../../src/renderer/src/components/AppLayout", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/AppLayout")>();
  return { ...actual, AppLayout: (await counts()).countMemo("AppLayout", actual.AppLayout) };
});
vi.mock("../../src/renderer/src/components/Sidebar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/Sidebar")>();
  return { ...actual, Sidebar: (await counts()).countMemo("Sidebar", actual.Sidebar) };
});
vi.mock("../../src/renderer/src/components/WorkspaceScene", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/WorkspaceScene")>();
  return { ...actual, WorkspaceScene: (await counts()).countMemo("WorkspaceScene", actual.WorkspaceScene) };
});
vi.mock("../../src/renderer/src/components/Composer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/Composer")>();
  return { ...actual, Composer: (await counts()).countMemo("Composer", actual.Composer) };
});

const projectId = "71717171-7171-4171-8171-717171717171";
const conversationId = "72727272-7272-4272-8272-727272727272";
const now = "2026-12-26T10:00:00.000Z";
const project: Project = {
  id: projectId,
  name: "Inertia",
  path: "/workspace/inertia",
  normalizedPath: "/workspace/inertia",
  repositoryIdentity: null,
  repositoryRoot: null,
  repositoryRelativePath: "",
  groupingMode: null,
  gitRepositoryLimit: 64,
  color: "#6366f1",
  status: "ready",
  createdAt: now,
  updatedAt: now,
};
const draft = buildDraftConversation(
  buildNewConversationPayload(projectId, defaultSettings),
  { id: conversationId, now },
);
const selection = draft.modelSelection;
const route = {
  providerId: draft.providerId,
  harnessId: selection.harnessId,
  backendProfileId: selection.backendProfileId,
  modelSelection: selection,
  continuationIdentity: continuationIdentityForSelection(selection),
  model: selection.modelId,
  reasoningEffort: selection.reasoningEffort ?? "",
  requestedAt: now,
  startedAt: now,
  completedAt: null,
  terminalReason: null,
  updatedAt: now,
} as const;
const turn: AgentTurn = {
  ...route,
  id: "streaming-turn",
  conversationId,
  runId: "streaming-run",
  userMessageId: "streaming-request",
  terminalAssistantMessageId: null,
  modelAlias: selection.alias,
  interactionMode: "build",
  accessMode: "supervised",
  providerSessionBefore: null,
  providerSessionAfter: null,
  status: "running",
  checkpointId: null,
  usageAtStart: null,
  usageAtCompletion: null,
  configurationRevision: selection.backendConfigurationRevision,
  association: "authoritative",
  suspendedDurationMs: 0,
  createdAt: now,
};
const conversation: ConversationShell = {
  ...draft,
  title: "Streaming chat",
  status: "running",
  latestTurn: { ...route, id: turn.id, runId: turn.runId, status: "running" },
  pendingApproval: false,
  pendingInput: false,
};
const snapshot: AppSnapshot = {
  projects: [project],
  conversations: [conversation],
  providers: [],
  backendProfiles: [],
  backendDefaults: [],
  runs: [],
  activeProjectId: projectId,
  activeConversationId: conversationId,
  settings: defaultSettings,
};
const detail: ConversationDetail = {
  conversation,
  agentTurns: [turn],
  turnGitArtifacts: [],
  messages: [{
    id: turn.userMessageId,
    conversationId,
    turnId: turn.id,
    role: "user",
    content: "Explain the streaming path.",
    attachments: [],
    createdAt: now,
  }],
  activities: [],
  subagents: [],
  reasonings: [],
  usage: [],
  plans: [],
  goals: [],
  checkpoints: [],
  reviewSummaries: [],
  reviewStates: [],
  reviewNotes: [],
  contextPackets: [],
};
const runtimeGeneration = "streaming-shell";

class RuntimeSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static current: RuntimeSocket | null = null;
  readyState = RuntimeSocket.OPEN;
  private sequence = 0;

  constructor(readonly url: string) {
    super();
    RuntimeSocket.current = this;
    queueMicrotask(() => {
      const sync = { runtimeGeneration, latestSequence: 0 };
      this.deliver({ type: "server.welcome", protocolVersion: 1, snapshot: { ...snapshot, sync }, sync });
      this.deliver({ type: "runtime.sync.completed", sync });
    });
  }

  send(serialized: string): void {
    const command = JSON.parse(serialized) as ClientCommand;
    if (command.type === "conversation.detail.load") {
      queueMicrotask(() => this.deliver({
        type: "request.result",
        requestId: command.requestId,
        result: { kind: "conversation.detail", conversationId, state: "ready", detail },
      }));
    }
  }

  close(): void {
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }

  publish(event: RuntimeMutationEvent): void {
    this.sequence += 1;
    this.deliver({
      type: "runtime.event",
      sync: { runtimeGeneration, latestSequence: this.sequence },
      scope: event.type === "conversation.shell.updated"
        ? { kind: "shell" }
        : { kind: "conversation-detail", conversationId },
      event,
    });
  }

  private deliver(event: ServerEvent): void {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
  }
}

const EVENTS = 20;
const STARTUP_TIMERS_MS = 5_000;

beforeEach(() => {
  vi.stubGlobal("WebSocket", RuntimeSocket);
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: new Proxy({}, {
      get: (_target, key) => {
        if (key === "getPlatform") return () => "darwin";
        if (key === "getRuntimeConnection") {
          return async () => ({ websocketUrl: "ws://127.0.0.1:12345/runtime/test" });
        }
        if (key === "getDetachedChatWindows") return async () => [];
        if (key === "getPendingDetachedChatDrafts") return async () => [];
        if (typeof key === "string" && key.startsWith("on")) return () => () => undefined;
        return () => new Promise(() => undefined);
      },
    }),
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  RuntimeSocket.current = null;
  Reflect.deleteProperty(window, "inertia");
  window.localStorage.clear();
});

async function mountStreamingChat() {
  const tally = await counts();
  await import("../../src/renderer/src/components/ResponseTimeline");
  const { default: App } = await import("../../src/renderer/src/App");
  let appRenders = 0;
  function CountedApp(): React.JSX.Element {
    appRenders += 1;
    return App();
  }
  const view = render(<CountedApp />);
  let settled = 0;
  for (let cycle = 0; cycle < 200 && settled < 3; cycle += 1) {
    const before = appRenders;
    await act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(50);
    });
    const ready = view.container.querySelector(`[data-turn-id="${turn.id}"]`) !== null
      && Object.values(tally.renders).every((count) => count > 0);
    settled = ready && appRenders === before ? settled + 1 : 0;
  }
  expect(settled).toBe(3);
  await act(async () => { await vi.advanceTimersByTimeAsync(STARTUP_TIMERS_MS); });
  tally.reset();
  appRenders = 0;
  return { view, tally, appRenders: () => appRenders };
}

function streamText(index: number): void {
  act(() => RuntimeSocket.current!.publish({
    type: "agent.text", conversationId, runId: turn.runId, turnId: turn.id, text: `token${index} `,
  }));
  act(() => { vi.advanceTimersByTime(20); });
}

const STILL_NAVIGATION = {
  sendMessage: 0,
  openGlobalChat: 0,
  selectGlobalChatProject: 0,
  importProject: 0,
};

describe("the app shell while a chat streams", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
    });
  });

  it("renders no memoised child when only app-local state changes between words", async () => {
    const { view, tally, appRenders } = await mountStreamingChat();
    for (let index = 0; index < EVENTS; index += 1) {
      streamText(index);
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    }

    expect(appRenders()).toBeGreaterThanOrEqual(EVENTS);
    expect(tally.renders).toEqual({ AppLayout: 0, Sidebar: 0, WorkspaceScene: 0, Composer: 0 });
    expect(tally.identities).toEqual(STILL_NAVIGATION);
    expect(RuntimeSocket.current!.readyState).toBe(RuntimeSocket.OPEN);
    vi.useRealTimers();
    await waitFor(() => expect(view.container.textContent).toContain(`token${EVENTS - 1}`));
  });

  it("renders the layout once per tool call and leaves the sidebar, composer and navigation still", async () => {
    const { tally } = await mountStreamingChat();
    for (let index = 0; index < EVENTS; index += 1) {
      act(() => RuntimeSocket.current!.publish({
        type: "agent.activity",
        activity: {
          id: `activity-${index}`, conversationId, runId: turn.runId, turnId: turn.id,
          kind: "tool", title: `Read file ${index}`, detail: null, status: "running", createdAt: now,
        },
      }));
    }

    expect(tally.renders).toEqual({ AppLayout: EVENTS, Sidebar: 0, WorkspaceScene: EVENTS, Composer: 0 });
    expect(tally.identities).toEqual(STILL_NAVIGATION);
    expect(RuntimeSocket.current!.readyState).toBe(RuntimeSocket.OPEN);
  });

  it("renders each memoised child once per chat update and keeps the draft actions still", async () => {
    const { tally } = await mountStreamingChat();
    for (let index = 0; index < EVENTS; index += 1) {
      act(() => RuntimeSocket.current!.publish({
        type: "conversation.shell.updated",
        conversation: { ...conversation, updatedAt: `2026-12-26T10:00:${10 + index}.000Z` },
        runs: [],
      }));
    }

    expect(tally.renders).toEqual({
      AppLayout: EVENTS, Sidebar: EVENTS, WorkspaceScene: EVENTS, Composer: EVENTS,
    });
    expect(tally.identities).toMatchObject({ sendMessage: 0, importProject: 0 });
    expect(RuntimeSocket.current!.readyState).toBe(RuntimeSocket.OPEN);
  });
});
