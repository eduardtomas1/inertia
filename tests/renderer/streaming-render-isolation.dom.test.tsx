import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Profiler, useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  defaultSettings,
  type AgentTurn,
  type AppSnapshot,
  type ChatMessage,
  type ConversationDetail,
  type Project,
  type ServerEvent,
} from "../../src/shared/contracts";
import { continuationIdentityForSelection } from "../../src/shared/model-routing";
import {
  buildDraftConversation,
  buildNewConversationPayload,
} from "../../src/renderer/src/lib/newConversation";
import type { InertiaConnection } from "../../src/renderer/src/hooks/useInertiaConnection";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";

const counting = vi.hoisted(() => {
  const renders: Record<string, number> = {};
  const memoType = Symbol.for("react.memo");
  type Render = (props: object) => unknown;
  type Memo = { $$typeof: symbol; type: Render; compare: null | ((left: object, right: object) => boolean) };
  function counted<Component>(
    name: string,
    component: Component,
    memo: (render: Render, compare?: (left: object, right: object) => boolean) => unknown,
  ): Component {
    const target = component as unknown as Memo | Render;
    const inner = typeof target === "function" ? target : target.type;
    const wrapped = (props: object) => {
      renders[name] = (renders[name] ?? 0) + 1;
      return inner(props);
    };
    if (typeof target === "function" || target.$$typeof !== memoType) {
      return wrapped as unknown as Component;
    }
    return memo(wrapped, target.compare ?? undefined) as Component;
  }
  return { renders, counted };
});

const harness = vi.hoisted(() => ({
  connection: null as unknown,
  listeners: new Set<(event: unknown) => void>(),
  queueReads: [] as string[],
}));

vi.mock("../../src/renderer/src/hooks/useInertiaConnection", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/renderer/src/hooks/useInertiaConnection")>(),
  useInertiaConnection: () => harness.connection,
}));
vi.mock("../../src/renderer/src/components/AppLayout", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/AppLayout")>();
  const { memo } = await import("react");
  return { ...actual, AppLayout: counting.counted("AppLayout", actual.AppLayout, memo as never) };
});
vi.mock("../../src/renderer/src/components/Sidebar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/Sidebar")>();
  const { memo } = await import("react");
  return { ...actual, Sidebar: counting.counted("Sidebar", actual.Sidebar, memo as never) };
});
vi.mock("../../src/renderer/src/components/WorkspaceHeader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/WorkspaceHeader")>();
  const { memo } = await import("react");
  return { ...actual, WorkspaceHeader: counting.counted("WorkspaceHeader", actual.WorkspaceHeader, memo as never) };
});
vi.mock("../../src/renderer/src/components/WorkspaceScene", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/WorkspaceScene")>();
  const { memo } = await import("react");
  return { ...actual, WorkspaceScene: counting.counted("WorkspaceScene", actual.WorkspaceScene, memo as never) };
});
vi.mock("../../src/renderer/src/components/ChatWorkspace", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/ChatWorkspace")>();
  const { memo } = await import("react");
  return { ...actual, ChatWorkspace: counting.counted("ChatWorkspace", actual.ChatWorkspace, memo as never) };
});
vi.mock("../../src/renderer/src/components/Composer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/Composer")>();
  const { memo } = await import("react");
  return { ...actual, Composer: counting.counted("Composer", actual.Composer, memo as never) };
});
vi.mock("../../src/renderer/src/components/status-surface/StatusSurface", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/status-surface/StatusSurface")>();
  const { memo } = await import("react");
  return { ...actual, StatusSurfaceProvider: counting.counted("StatusSurfaceProvider", actual.StatusSurfaceProvider, memo as never) };
});
vi.mock("../../src/renderer/src/components/status-surface/WorkingStatus", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/status-surface/WorkingStatus")>();
  const { memo } = await import("react");
  return { ...actual, WorkingStatus: counting.counted("WorkingStatus", actual.WorkingStatus, memo as never) };
});
vi.mock("../../src/renderer/src/components/response-timeline/viewport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/response-timeline/viewport")>();
  const { memo } = await import("react");
  return { ...actual, ResponseTimeline: counting.counted("ResponseTimeline", actual.ResponseTimeline, memo as never) };
});
vi.mock("../../src/renderer/src/components/response-timeline/turn", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/response-timeline/turn")>();
  const { memo } = await import("react");
  return { ...actual, TurnTimeline: counting.counted("TurnTimeline", actual.TurnTimeline, memo as never) };
});

const TOKENS = 200;
const COUNTED_SHELL = [
  "App",
  "AppLayout",
  "Sidebar",
  "WorkspaceHeader",
  "WorkspaceScene",
  "ChatWorkspace",
  "Composer",
  "ResponseTimeline",
  "TurnTimeline",
] as const;
const projectId = "51515151-5151-4151-8151-515151515151";
const conversationId = "52525252-5252-4252-8252-525252525252";
const now = "2026-09-15T10:00:00.000Z";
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
const turn: AgentTurn = {
  id: "streaming-turn",
  conversationId,
  runId: "streaming-run",
  userMessageId: "streaming-request",
  terminalAssistantMessageId: null,
  providerId: draft.providerId,
  modelSelection: selection,
  continuationIdentity: continuationIdentityForSelection(selection),
  harnessId: selection.harnessId,
  backendProfileId: selection.backendProfileId,
  model: selection.modelId,
  modelAlias: selection.alias,
  reasoningEffort: selection.reasoningEffort ?? "medium",
  interactionMode: "build",
  accessMode: "supervised",
  providerSessionBefore: null,
  providerSessionAfter: null,
  requestedAt: now,
  startedAt: now,
  completedAt: null,
  status: "running",
  terminalReason: null,
  checkpointId: null,
  usageAtStart: null,
  usageAtCompletion: null,
  configurationRevision: selection.backendConfigurationRevision,
  association: "authoritative",
  createdAt: now,
  updatedAt: now,
};
const conversation = {
  ...draft,
  title: "Streaming chat",
  status: "running" as const,
  latestTurn: {
    id: turn.id,
    runId: turn.runId,
    status: "running" as const,
    providerId: draft.providerId,
    harnessId: selection.harnessId,
    backendProfileId: selection.backendProfileId,
    modelSelection: selection,
    continuationIdentity: continuationIdentityForSelection(selection),
    model: selection.modelId,
    reasoningEffort: selection.reasoningEffort ?? "medium",
    requestedAt: now,
    startedAt: now,
    completedAt: null,
    terminalReason: null,
    updatedAt: now,
  },
  pendingApproval: false,
  pendingInput: false,
};
const request: ChatMessage = {
  id: turn.userMessageId,
  conversationId,
  turnId: turn.id,
  role: "user",
  content: "Explain the streaming path.",
  attachments: [],
  createdAt: now,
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
  messages: [request],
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

const pendingInteractions = new PendingInteractionStore();

function emit(event: ServerEvent): void {
  pendingInteractions.apply(event);
  for (const listener of harness.listeners) listener(event);
}

beforeEach(async () => {
  harness.listeners.clear();
  harness.queueReads.length = 0;
  harness.connection = {
    snapshot,
    runtimeGeneration: "streaming-generation",
    status: "online",
    error: null,
    runtimeStopped: null,
    restartRuntime: async () => undefined,
    databaseRecoveryNotice: null,
    dismissDatabaseRecoveryNotice: () => undefined,
    clearError: () => undefined,
    sendCommand: async (command) => {
      if (command.type === "conversation.detail.load") {
        return {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "conversation.detail",
            conversationId,
            state: "ready",
            detail,
          },
        } as unknown as ServerEvent;
      }
      if (command.type === "message.queue.get") {
        harness.queueReads.push(command.payload.conversationId);
        return {
          type: "request.result",
          requestId: command.requestId,
          result: { kind: "message.queue", conversationId: command.payload.conversationId, entries: [], receipt: null },
        } as unknown as ServerEvent;
      }
      return await new Promise<ServerEvent>(() => undefined);
    },
    pendingInteractions,
    subscribe: (listener) => {
      harness.listeners.add(listener as (event: unknown) => void);
      return () => {
        harness.listeners.delete(listener as (event: unknown) => void);
      };
    },
  } satisfies InertiaConnection;
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: new Proxy({}, {
      get: (_target, key) => {
        if (key === "getPlatform") return () => "darwin";
        if (key === "getDetachedChatWindows") return async () => [];
        if (key === "getPendingDetachedChatDrafts") return async () => [];
        if (typeof key === "string" && key.startsWith("on")) {
          return () => () => undefined;
        }
        return () => new Promise(() => undefined);
      },
    }),
  });
  // Measure streaming renders after the real lazy transcript module is ready.
  await import("../../src/renderer/src/components/ResponseTimeline");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(window, "inertia");
});

async function renderReadyTranscript(ui: React.ReactNode) {
  const view = render(ui);
  await act(async () => { await vi.dynamicImportSettled(); });
  await waitFor(() => expect(
    view.container.querySelector(`[data-turn-id="${turn.id}"]`),
  ).not.toBeNull(), { timeout: 5_000 });
  return view;
}

const STREAMING_TIMERS = [
  "setInterval",
  "clearInterval",
  "setTimeout",
  "clearTimeout",
  "requestAnimationFrame",
  "cancelAnimationFrame",
] as const;

async function mountQuietApp() {
  const { default: App } = await import("../../src/renderer/src/App");
  const counter = { commits: 0 };
  const rootFlush = { current: () => undefined as void };
  function RootFlusher({ children }: { children: React.ReactNode }): React.JSX.Element {
    const [, setTick] = useState(0);
    useLayoutEffect(() => {
      rootFlush.current = () => setTick((tick) => tick + 1);
    }, []);
    return <>{children}</>;
  }
  function CountedApp(): React.JSX.Element {
    counting.renders.App = (counting.renders.App ?? 0) + 1;
    return App();
  }
  const view = render(
    <Profiler id="app" onRender={() => { counter.commits += 1; }}>
      <RootFlusher><CountedApp /></RootFlusher>
    </Profiler>,
  );
  let quietCycles = 0;
  for (let cycle = 0; cycle < 200 && quietCycles < 3; cycle += 1) {
    const commitsBefore = counter.commits;
    await act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(50);
    });
    const mounted = COUNTED_SHELL.every((name) => (counting.renders[name] ?? 0) > 0)
      && view.container.querySelector(`[data-turn-id="${turn.id}"]`) !== null;
    quietCycles = mounted && counter.commits === commitsBefore ? quietCycles + 1 : 0;
  }
  expect(COUNTED_SHELL.filter((name) => !counting.renders[name])).toEqual([]);
  expect(quietCycles).toBe(3);

  act(() => rootFlush.current());
  for (const name of Object.keys(counting.renders)) counting.renders[name] = 0;
  counter.commits = 0;
  return { view, counter };
}

describe("streamed agent text", () => {
  it("coalesces same-frame tokens into one transcript commit, moves the working pill to its next phase in one commit of its own, and keeps the shell and the surface still", async () => {
    // LiveElapsed ticks independently of token delivery. Keep its clock fixed
    // while counting token commits, including on slower Windows workers.
    vi.useFakeTimers({ toFake: [...STREAMING_TIMERS] });
    const { view, counter } = await mountQuietApp();
    for (let index = 0; index < TOKENS; index += 1) {
      act(() => {
        emit({
          type: "agent.text",
          conversationId,
          runId: turn.runId,
          turnId: turn.id,
          text: `token${index} `,
        });
      });
    }
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect({ commits: counter.commits, ...counting.renders }).toEqual({
      commits: 3,
      App: 0,
      AppLayout: 0,
      Sidebar: 0,
      WorkspaceHeader: 0,
      WorkspaceScene: 0,
      ChatWorkspace: 0,
      Composer: 0,
      StatusSurfaceProvider: 0,
      WorkingStatus: 1,
      ResponseTimeline: 2,
      TurnTimeline: 2,
    });
    expect(counter.commits - counting.renders.WorkingStatus!).toBe(counting.renders.ResponseTimeline);
    expect(view.container.querySelector("[data-working-phase]")).toHaveAttribute("data-working-phase", "responding");
    vi.useRealTimers();
    await waitFor(() => expect(view.container.textContent)
      .toContain(`token${TOKENS - 1}`));
  });

  it("keeps App and shell still when bulleted lists stream in build mode", async () => {
    vi.useFakeTimers({ toFake: [...STREAMING_TIMERS] });
    const { view, counter } = await mountQuietApp();
    for (let index = 0; index < 25; index += 1) {
      act(() => {
        emit({
          type: "agent.text",
          conversationId,
          runId: turn.runId,
          turnId: turn.id,
          text: `${index === 0 ? "" : "\n"}- Build mode item ${index} streaming text`,
        });
      });
      act(() => {
        vi.advanceTimersByTime(20);
      });
    }
    expect(counter.commits).toBeGreaterThan(0);
    expect({
      App: counting.renders.App,
      AppLayout: counting.renders.AppLayout,
      Sidebar: counting.renders.Sidebar,
      Composer: counting.renders.Composer,
    }).toEqual({ App: 0, AppLayout: 0, Sidebar: 0, Composer: 0 });
    vi.useRealTimers();
    await waitFor(() => expect(view.container.textContent)
      .toContain("Build mode item 24"));
  });

  it("keeps the composer and sidebar still while tool activity streams", async () => {
    vi.useFakeTimers({ toFake: [...STREAMING_TIMERS] });
    const { counter } = await mountQuietApp();
    const EVENTS = 20;
    for (let index = 0; index < EVENTS; index += 1) {
      act(() => {
        emit({
          type: "agent.activity",
          activity: {
            id: `activity-${index}`,
            conversationId,
            runId: turn.runId,
            turnId: turn.id,
            kind: "tool",
            title: `Read file ${index}`,
            detail: null,
            status: "running",
            createdAt: now,
          },
        });
      });
    }
    expect(counter.commits).toBeGreaterThan(0);
    expect({ Sidebar: counting.renders.Sidebar ?? 0, Composer: counting.renders.Composer ?? 0 })
      .toEqual({ Sidebar: 0, Composer: 0 });
    vi.useRealTimers();
  });

  it("keeps the composer and sidebar still while a delegated agent's steps stream", async () => {
    vi.useFakeTimers({ toFake: [...STREAMING_TIMERS] });
    const { counter } = await mountQuietApp();
    act(() => {
      emit({
        type: "agent.activity",
        activity: {
          id: "activity-agent",
          conversationId,
          runId: turn.runId,
          turnId: turn.id,
          kind: "tool",
          title: "Agent",
          detail: null,
          status: "running",
          createdAt: now,
        },
      });
    });
    const steps: Array<{ label: string; status: "running" | "completed" | "failed" }> = [];
    for (let index = 0; index < 12; index += 1) {
      steps.push({ label: `Read · file-${index}.ts`, status: "running" });
      act(() => {
        emit({
          type: "agent.subagent.updated",
          trace: {
            id: "trace-agent",
            conversationId,
            runId: turn.runId,
            turnId: turn.id,
            providerId: "claude",
            providerTaskId: "task-agent",
            providerAgentId: null,
            parentTraceId: null,
            parentProviderAgentId: null,
            parentProviderToolUseId: null,
            providerToolUseId: "tool-agent",
            providerRole: "general-purpose",
            providerName: null,
            providerStatus: null,
            status: "running",
            isLive: true,
            description: "Survey the repository",
            progress: null,
            result: null,
            model: "claude-haiku-4-5",
            activity: steps.at(-1)!.label,
            usage: null,
            toolUseCount: null,
            durationMs: null,
            modelSource: "observed",
            taskKind: "agent",
            background: false,
            command: null,
            effort: null,
            activityId: "activity-agent",
            steps: steps.slice(-8),
            sequence: index + 1,
            createdAt: now,
            updatedAt: now,
          },
        });
      });
    }
    expect(counter.commits).toBeGreaterThan(0);
    expect({ Sidebar: counting.renders.Sidebar ?? 0, Composer: counting.renders.Composer ?? 0 })
      .toEqual({ Sidebar: 0, Composer: 0 });
    vi.useRealTimers();
    await waitFor(() => expect(document.querySelector('[data-subagent-member="trace:trace-agent"]')?.textContent)
      .toContain("Read · file-11.ts"));
  });

  it("keeps the open chat still when another chat asks for approval, an answer or a secret", async () => {
    vi.useFakeTimers({ toFake: [...STREAMING_TIMERS] });
    const { counter } = await mountQuietApp();
    const owner = { conversationId: "53535353-5353-4353-8353-535353535353", runId: "other-run", turnId: "other-turn" };
    act(() => {
      emit({ type: "agent.approval.requested", request: { ...owner, id: "other-approval", title: "Run a command" } } as ServerEvent);
      emit({ type: "agent.input.requested", request: { ...owner, id: "other-input", questions: [] } } as unknown as ServerEvent);
      emit({ type: "conversation.message.persisted", message: { ...request, ...owner, id: "other-secret", role: "system",
        secretRequest: { requestId: "other-secret", title: "Deploy token", status: "pending" } } } as unknown as ServerEvent);
    });
    expect(pendingInteractions.approvals()).toHaveLength(1);
    expect(pendingInteractions.secrets()).toHaveLength(1);
    expect(counter.commits).toBe(0);
    act(() => { emit({ type: "agent.completed", ...owner } as ServerEvent); });
    expect(pendingInteractions.secrets()).toEqual([]);
    expect(counter.commits).toBe(0);
    vi.useRealTimers();
  });

  it("keeps the chat workspace still while transcript scrolls leave navigation unchanged", async () => {
    vi.useFakeTimers({ toFake: [...STREAMING_TIMERS] });
    const { view } = await mountQuietApp();
    const transcript = view.container.querySelector<HTMLElement>(".message-scroll")!;
    const SCROLLS = 50;
    for (let index = 0; index < SCROLLS; index += 1) {
      act(() => { fireEvent.scroll(transcript); });
    }
    act(() => { fireEvent.wheel(transcript); });
    for (let index = 0; index < SCROLLS; index += 1) {
      act(() => { fireEvent.scroll(transcript); });
    }
    expect(counting.renders.ChatWorkspace ?? 0).toBe(0);

    Object.defineProperties(transcript, {
      scrollHeight: { configurable: true, value: 5_000 },
      clientHeight: { configurable: true, value: 600 },
    });
    act(() => { fireEvent.scroll(transcript); });
    expect(counting.renders.ChatWorkspace ?? 0).toBeGreaterThan(0);
    vi.useRealTimers();
  });

  it("reads the queue of a saved running chat on mount and push invalidation without 10s polling, and never reads one for an unsaved new chat", async () => {
    vi.useFakeTimers({ toFake: [...STREAMING_TIMERS] });
    const { view } = await mountQuietApp();
    expect(harness.queueReads.filter((id) => id === conversationId).length).toBeGreaterThanOrEqual(1);

    harness.queueReads.length = 0;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(harness.queueReads.filter((id) => id === conversationId)).toEqual([]);

    await act(async () => {
      emit({ type: "conversation.queue.changed", conversationId, revision: 1 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(harness.queueReads.filter((id) => id === conversationId)).toHaveLength(1);

    harness.queueReads.length = 0;
    act(() => { fireEvent.click(screen.getByRole("button", { name: "Start a new chat" })); });
    await act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.container.querySelector(`[data-turn-id="${turn.id}"]`)).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
    await act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(harness.queueReads.filter((id) => id !== conversationId)).toEqual([]);
    vi.useRealTimers();
  });

  it("shows the configured shortcuts on the new chat row and in the navigation tooltip", async () => {
    const { default: App } = await import("../../src/renderer/src/App");
    await renderReadyTranscript(<App />);
    const newChat = screen.getAllByRole("button", { name: "New chat" })
      .find((candidate) => candidate.classList.contains("sidebar-primary-action"))!;
    expect(newChat.querySelector("kbd")).toHaveTextContent("⌘N");
    expect(newChat).toHaveAccessibleDescription("⌘N");
    for (const [name, shortcut] of [["Toggle project navigation", "⌘B"]] as const) {
      const button = screen.getAllByRole("button", { name })
        .find((candidate) => candidate.classList.contains("icon-button"))!;
      fireEvent.pointerEnter(button, { pointerType: "mouse" });
      await waitFor(() => expect(document.querySelector('[role="tooltip"] kbd')).toHaveTextContent(shortcut), { timeout: 2_000 });
      fireEvent.pointerLeave(button, { pointerType: "mouse" });
      await waitFor(() => expect(document.querySelector('[role="tooltip"]')).toBeNull());
    }
  });

  it("opens the prefetched command palette without re-rendering the background transcript", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { default: App } = await import("../../src/renderer/src/App");
    const { loadCommandPalette } = await import("../../src/renderer/src/components/lazySurfaceLoaders");
    await loadCommandPalette();
    await renderReadyTranscript(<App />);
    const background = ["WorkspaceScene", "ChatWorkspace", "Composer", "ResponseTimeline", "TurnTimeline"];
    for (const name of background) counting.renders[name] = 0;

    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true });

    expect(screen.getByRole("dialog", { name: "Search Inertia" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Search commands, projects, chats, and messages" })).toHaveFocus();
    expect(Object.fromEntries(background.map((name) => [name, counting.renders[name]])))
      .toEqual(Object.fromEntries(background.map((name) => [name, 0])));
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(screen.queryByRole("dialog", { name: "Search Inertia" })).not.toBeInTheDocument();
    expect(Object.fromEntries(background.map((name) => [name, counting.renders[name]])))
      .toEqual(Object.fromEntries(background.map((name) => [name, 0])));
  });

  it("keeps the app layout still when only app-local attention state changes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { default: App } = await import("../../src/renderer/src/App");
    let appRenders = 0;
    function CountedApp(): React.JSX.Element {
      appRenders += 1;
      return App();
    }
    await renderReadyTranscript(<CountedApp />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    appRenders = 0;
    counting.renders.AppLayout = 0;

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(appRenders).toBeGreaterThan(0);
    expect(counting.renders.AppLayout).toBe(0);
  });

  it("streams each word into the same live block and fades in only new paragraphs", async () => {
    const { default: App } = await import("../../src/renderer/src/App");
    const view = await renderReadyTranscript(<App />);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const words = Array.from({ length: 12 }, (_, index) => `word${index}`);
    const blocks = () => [...view.container.querySelectorAll(
      `[data-turn-id="${turn.id}"] [data-stream-motion="block-fade"] .response-stream-block`,
    )];
    let first: Element | undefined;
    for (const [index, word] of words.entries()) {
      act(() => {
        emit({
          type: "agent.text",
          conversationId,
          runId: turn.runId,
          turnId: turn.id,
          text: index === 0 ? word : ` ${word}`,
        });
        vi.advanceTimersByTime(20);
      });
      expect(blocks()).toHaveLength(1);
      expect(blocks()[0]!.textContent).toBe(words.slice(0, index + 1).join(" "));
      first ??= blocks()[0];
      expect(blocks()[0]).toBe(first);
    }
    act(() => {
      emit({ type: "agent.text", conversationId, runId: turn.runId, turnId: turn.id, text: "\n\nNext" });
      vi.advanceTimersByTime(20);
    });
    expect(blocks()).toHaveLength(2);
    expect(blocks()[0]).toBe(first);
    expect(blocks()[1]!.textContent).toBe("Next");
  });
});
