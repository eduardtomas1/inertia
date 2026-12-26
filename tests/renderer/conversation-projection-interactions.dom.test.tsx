import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  defaultSettings,
  type AgentActivity,
  type AgentApprovalRequest,
  type AgentInputRequest,
  type AgentPlan,
  type AgentTurn,
  type AppSnapshot,
  type ChatMessage,
  type ConversationShell,
  type ServerEvent,
} from "../../src/shared/contracts";
import {
  continuationIdentityForSelection,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import { useConversationProjection } from "../../src/renderer/src/hooks/useConversationProjection";
import { RUNTIME_QUEUE_CHANGED } from "../../src/renderer/src/components/composer/runtimeQueueEvents";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";

const primaryId = "11111111-1111-4111-8111-111111111111";
const secondaryId = "22222222-2222-4222-8222-222222222222";

function conversation(id: string): ConversationShell {
  return {
    id,
    projectId: `${id}-project`,
    title: id === primaryId ? "Primary" : "Secondary",
    providerId: "codex",
    model: "default",
    modelSelection: providerNativeModelSelection({
      providerId: "codex",
      modelId: "default",
      reasoningEffort: "medium",
    }),
    continuationIdentity: null,
    reasoningEffort: "medium",
    interactionMode: "build",
    accessMode: "supervised",
    branch: null,
    worktreePath: null,
    status: "needs-input",
    attentionKind: "approval",
    settledAt: null,
    archivedAt: null,
    createdAt: "2026-07-28T12:00:00.000Z",
    updatedAt: "2026-07-28T12:00:00.000Z",
    completedAt: null,
    lastViewedAt: null,
    providerSessionId: null,
    latestTurn: null,
    pendingApproval: true,
    pendingInput: true,
  };
}

const snapshot: AppSnapshot = {
  projects: [],
  conversations: [
    conversation(primaryId),
    conversation(secondaryId),
  ],
  providers: [],
  backendProfiles: [],
  backendDefaults: [],
  runs: [],
  activeProjectId: `${primaryId}-project`,
  activeConversationId: primaryId,
  settings: { ...defaultSettings },
};

function runningTurn(conversationId = primaryId): AgentTurn {
  const modelSelection = providerNativeModelSelection({
    providerId: "codex",
    modelId: "default",
    reasoningEffort: "medium",
  });
  return {
    id: `${conversationId}-turn`,
    conversationId,
    runId: `${conversationId}-run`,
    userMessageId: `${conversationId}-user`,
    terminalAssistantMessageId: null,
    providerId: "codex",
    modelSelection,
    continuationIdentity: continuationIdentityForSelection(modelSelection),
    harnessId: modelSelection.harnessId,
    backendProfileId: modelSelection.backendProfileId,
    model: modelSelection.modelId,
    modelAlias: modelSelection.alias,
    reasoningEffort: modelSelection.reasoningEffort ?? "medium",
    interactionMode: "build",
    accessMode: "supervised",
    providerSessionBefore: null,
    providerSessionAfter: null,
    requestedAt: "2026-07-28T12:00:30.000Z",
    startedAt: "2026-07-28T12:00:31.000Z",
    completedAt: null,
    status: "running",
    terminalReason: null,
    checkpointId: null,
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: modelSelection.backendConfigurationRevision,
    association: "authoritative",
    createdAt: "2026-07-28T12:00:30.000Z",
    updatedAt: "2026-07-28T12:00:31.000Z",
  };
}

function approval(
  conversationId: string,
  id = `${conversationId}-approval`,
): AgentApprovalRequest {
  return {
    id,
    providerId: "codex",
    conversationId,
    runId: `${conversationId}-run`,
    turnId: `${conversationId}-turn`,
    kind: "command",
    title: "Run tests",
    detail: null,
    command: "npm test",
    cwd: "/workspace",
    reason: null,
    networkScope: null,
    permissionRoots: [],
    availableDecisions: ["approve", "deny"],
  };
}

function inputRequest(conversationId: string): AgentInputRequest {
  return {
    id: `${conversationId}-input`,
    providerId: "codex",
    conversationId,
    runId: `${conversationId}-run`,
    turnId: `${conversationId}-turn`,
    questions: [{
      id: "choice",
      header: "Choice",
      question: "Continue?",
      isOther: false,
      isSecret: false,
      allowMultiple: false,
      options: [{
        id: "yes",
        label: "Yes",
        description: "Continue the run.",
      }],
    }],
    autoResolutionMs: null,
  };
}

function createEventSource() {
  const listeners = new Set<(event: ServerEvent) => void>();
  const pendingInteractions = new PendingInteractionStore();
  const subscribe = vi.fn((listener: (event: ServerEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  return {
    subscribe,
    pendingInteractions,
    emit(event: ServerEvent) {
      act(() => {
        pendingInteractions.apply(event);
        for (const listener of listeners) listener(event);
      });
    },
  };
}

function renderProjection(
  source: ReturnType<typeof createEventSource>,
  initialProps: {
    enabled: boolean;
    targetConversationId: string | null;
  },
) {
  const request = vi.fn(
    async (_command: CommandWithoutId): Promise<ServerEvent> => {
      throw new Error("Offline projections must not load detail.");
    },
  );
  return renderHook(
    (props: {
      enabled: boolean;
      targetConversationId: string | null;
    }) => useConversationProjection({
      snapshot,
      status: "offline",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      targetConversationId: props.targetConversationId,
      enabled: props.enabled,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }),
    { initialProps },
  );
}

describe("useConversationProjection delegated task reconciliation", () => {
  it("keeps a newer live stop over a stale detail copy at the same sequence", async () => {
    const source = createEventSource();
    const base = {
      id: "trace-1",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      providerId: "codex" as const,
      providerTaskId: "task-1",
      providerAgentId: null,
      parentTraceId: null,
      parentProviderAgentId: null,
      parentProviderToolUseId: null,
      providerToolUseId: null,
      providerRole: null,
      providerName: null,
      providerStatus: null,
      description: "Review the patch",
      progress: null,
      result: null,
      model: null,
      activity: null,
      usage: null,
      toolUseCount: null,
      durationMs: null,
      modelSource: null,
      taskKind: "agent" as const,
      background: null,
      command: null,
      effort: null,
      activityId: null,
      steps: null,
      sequence: 3,
      createdAt: "2026-07-28T12:00:40.000Z",
    };
    let resolveDetail!: (event: ServerEvent) => void;
    const request = vi.fn(async (command: CommandWithoutId): Promise<ServerEvent> =>
      command.type === "conversation.detail.load"
        ? await new Promise<ServerEvent>((resolve) => { resolveDetail = resolve; })
        : { type: "request.ok", requestId: crypto.randomUUID() });
    const hook = renderHook(() => useConversationProjection({
      snapshot,
      status: "online",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      enabled: true,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }));
    await waitFor(() => expect(request).toHaveBeenCalled());

    source.emit({
      type: "agent.subagent.updated",
      trace: { ...base, status: "cancelled", isLive: false, updatedAt: "2026-07-28T12:00:50.000Z" },
    });
    act(() => {
      resolveDetail({
        type: "request.result",
        requestId: crypto.randomUUID(),
        result: {
          kind: "conversation.detail",
          conversationId: primaryId,
          state: "ready",
          detail: {
            conversation: conversation(primaryId),
            agentTurns: [runningTurn()],
            turnGitArtifacts: [],
            messages: [],
            activities: [],
            subagents: [{ ...base, status: "running", isLive: true, updatedAt: "2026-07-28T12:00:45.000Z" }],
            reasonings: [],
            usage: [],
            plans: [],
            goals: [],
            checkpoints: [],
            reviewSummaries: [],
            reviewStates: [],
            reviewNotes: [],
          },
        },
      } as unknown as ServerEvent);
    });

    await waitFor(() => expect(hook.result.current.subagents).toHaveLength(1));
    expect(hook.result.current.subagents[0]).toMatchObject({ status: "cancelled", isLive: false });
  });
});

describe("useConversationProjection pending interactions", () => {
  it("keeps the runtime listener stable across unrelated shell refreshes", () => {
    const source = createEventSource();
    const request = vi.fn(
      async (_command: CommandWithoutId): Promise<ServerEvent> => ({
        type: "request.ok",
        requestId: crypto.randomUUID(),
      }),
    );
    const hook = renderHook(
      ({ currentSnapshot }: { currentSnapshot: AppSnapshot }) =>
        useConversationProjection({
          snapshot: currentSnapshot,
          status: "offline",
          request,
          subscribe: source.subscribe,
          pendingInteractions: source.pendingInteractions,
          enabled: true,
          autoOpenPlan: false,
          onOpenPlan: vi.fn(),
          onTerminal: vi.fn(),
        }),
      { initialProps: { currentSnapshot: snapshot } },
    );

    expect(source.subscribe).toHaveBeenCalledTimes(1);
    hook.rerender({
      currentSnapshot: {
        ...snapshot,
        conversations: snapshot.conversations.map((item) =>
          item.id === primaryId
            ? { ...item, updatedAt: "2026-07-28T12:01:00.000Z" }
            : item),
      },
    });
    expect(source.subscribe).toHaveBeenCalledTimes(1);
  });

  it("asks the open chat's queue to reload when the runtime invalidates that chat", async () => {
    const source = createEventSource();
    const request = vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: crypto.randomUUID() }));
    const announced: unknown[] = [];
    const listener = (event: Event): void => { announced.push((event as CustomEvent<unknown>).detail); };
    window.addEventListener(RUNTIME_QUEUE_CHANGED, listener);
    try {
      renderHook(() => useConversationProjection({
        snapshot,
        status: "online",
        request,
        subscribe: source.subscribe,
        pendingInteractions: source.pendingInteractions,
        enabled: true,
        autoOpenPlan: false,
        onOpenPlan: vi.fn(),
        onTerminal: vi.fn(),
      }));
      act(() => {
        source.emit({ type: "conversation.detail.invalidated", conversationId: secondaryId });
        source.emit({ type: "conversation.detail.invalidated", conversationId: primaryId });
      });
      expect(announced).toEqual([primaryId]);
    } finally {
      window.removeEventListener(RUNTIME_QUEUE_CHANGED, listener);
    }
  });

  it("reloads only explicit authoritative detail invalidations without rebinding", async () => {
    const source = createEventSource();
    let messages: ChatMessage[] = [];
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId),
              agentTurns: [],
              turnGitArtifacts: [],
              messages,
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
            },
          },
        }
      : {
          type: "request.ok",
          requestId: crypto.randomUUID(),
        });
    const hook = renderHook(
      ({ currentSnapshot }: { currentSnapshot: AppSnapshot }) =>
        useConversationProjection({
          snapshot: currentSnapshot,
          status: "online",
          request,
          subscribe: source.subscribe,
          pendingInteractions: source.pendingInteractions,
          enabled: true,
          autoOpenPlan: false,
          onOpenPlan: vi.fn(),
          onTerminal: vi.fn(),
        }),
      { initialProps: { currentSnapshot: snapshot } },
    );
    await waitFor(() => expect(hook.result.current.detail).not.toBeNull());

    messages = [{
      id: "durable-user-message",
      conversationId: primaryId,
      turnId: null,
      role: "user",
      content: "A newly persisted request",
      attachments: [],
      createdAt: "2026-07-28T12:01:00.000Z",
    }];
    source.emit({
      type: "conversation.detail.invalidated",
      conversationId: primaryId,
    });

    await waitFor(() =>
      expect(hook.result.current.messages).toEqual(messages));
    expect(source.subscribe).toHaveBeenCalledTimes(1);
    expect(request.mock.calls.filter(([command]) =>
      command.type === "conversation.detail.load")).toHaveLength(2);
  });

  it("stops retrying a listed chat whose detail stays missing and reports a retryable failure", async () => {
    const source = createEventSource();
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: { kind: "conversation.detail", conversationId: primaryId, state: "missing" },
        }
      : { type: "request.ok", requestId: crypto.randomUUID() });
    const hook = renderHook(() =>
      useConversationProjection({
        snapshot,
        status: "online",
        request,
        subscribe: source.subscribe,
        pendingInteractions: source.pendingInteractions,
        enabled: true,
        missingDetailRetryDelaysMs: [1, 1],
        autoOpenPlan: false,
        onOpenPlan: vi.fn(),
        onTerminal: vi.fn(),
      }));
    // Never pinned to "loading" forever: the third answer ends the retries.
    await waitFor(() => expect(hook.result.current.detailState).toMatchObject({
      conversationId: primaryId,
      state: "failed",
      message: expect.stringContaining("could not be loaded"),
    }));
    expect(request.mock.calls.filter(([command]) =>
      command.type === "conversation.detail.load")).toHaveLength(3);
    expect(hook.result.current.detail).toBeNull();
  });

  it("projects a follow-up without reloading or duplicating live commentary", async () => {
    const source = createEventSource();
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId),
              agentTurns: [],
              turnGitArtifacts: [],
              messages: [],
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
            },
          },
        }
      : {
          type: "request.ok",
          requestId: crypto.randomUUID(),
        });
    const hook = renderHook(() => useConversationProjection({
      snapshot,
      status: "online",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      enabled: true,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }));
    await waitFor(() => expect(hook.result.current.detail).not.toBeNull());

    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      text: "I am checking the current implementation.",
    });
    const followUp: ChatMessage = {
      id: "durable-follow-up",
      conversationId: primaryId,
      turnId: `${primaryId}-turn`,
      role: "user",
      content: "Check the Windows edge too.",
      attachments: [{ id: "follow-up-image", name: "windows.png", path: "/private/windows.png", mimeType: "image/png", size: 128 }],
      createdAt: "2026-07-28T12:01:00.000Z",
    };
    source.emit({
      type: "conversation.message.persisted",
      message: followUp,
    });

    await waitFor(() => {
      expect(hook.result.current.messages).toEqual([followUp]);
      expect(hook.result.current.liveMessages).toEqual([followUp]);
      expect(hook.result.current.streaming.getSnapshot()[0])
        .toBe("I am checking the current implementation.");
    });
    expect(request.mock.calls.filter(([command]) =>
      command.type === "conversation.detail.load")).toHaveLength(1);
  });

  it("does not reload an open thread for unrelated full-snapshot refreshes", async () => {
    const source = createEventSource();
    const loadedPlan: AgentPlan = {
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      explanation: "Keep the planned timeline stable.",
      steps: [{
        step: "Preserve the current projection",
        status: "inProgress",
      }],
    };
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId),
              agentTurns: [],
              turnGitArtifacts: [],
              messages: [],
              activities: [],
              subagents: [],
              reasonings: [],
              usage: [],
              plans: [loadedPlan],
              goals: [],
              checkpoints: [],
              reviewSummaries: [],
              reviewStates: [],
              reviewNotes: [],
            },
          },
        }
      : {
          type: "request.ok",
          requestId: crypto.randomUUID(),
        });
    const hook = renderHook(
      ({ currentSnapshot }: { currentSnapshot: AppSnapshot }) =>
        useConversationProjection({
          snapshot: currentSnapshot,
          status: "online",
          request,
          subscribe: source.subscribe,
          pendingInteractions: source.pendingInteractions,
          enabled: true,
          autoOpenPlan: false,
          onOpenPlan: vi.fn(),
          onTerminal: vi.fn(),
        }),
      { initialProps: { currentSnapshot: snapshot } },
    );
    await waitFor(() => expect(hook.result.current.detail).not.toBeNull());
    expect(hook.result.current.plans).toEqual([loadedPlan]);
    const messagesBeforeRefresh = hook.result.current.messages;
    const plansBeforeRefresh = hook.result.current.plans;

    const latestSelection = providerNativeModelSelection({
      providerId: "codex",
      modelId: "default",
      reasoningEffort: "medium",
    });
    const refreshedSnapshot: AppSnapshot = {
      ...snapshot,
      conversations: snapshot.conversations.map((item) =>
        item.id === primaryId
          ? {
              ...item,
              updatedAt: "2026-07-28T12:01:00.000Z",
              latestTurn: {
                id: `${primaryId}-turn`,
                runId: `${primaryId}-run`,
                providerId: "codex",
                harnessId: latestSelection.harnessId,
                backendProfileId: latestSelection.backendProfileId,
                modelSelection: latestSelection,
                continuationIdentity:
                  continuationIdentityForSelection(latestSelection),
                model: "default",
                reasoningEffort: "medium",
                status: "running",
                requestedAt: "2026-07-28T12:00:30.000Z",
                startedAt: "2026-07-28T12:00:31.000Z",
                completedAt: null,
                terminalReason: null,
                updatedAt: "2026-07-28T12:01:00.000Z",
              },
            }
          : item),
    };
    source.emit({
      type: "snapshot.updated",
      snapshot: refreshedSnapshot,
    });
    hook.rerender({ currentSnapshot: refreshedSnapshot });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hook.result.current.detailState?.state).toBe("ready");
    expect(hook.result.current.latestTurnSummary)
      .toEqual(refreshedSnapshot.conversations[0]?.latestTurn);
    expect(hook.result.current.messages).toBe(messagesBeforeRefresh);
    expect(hook.result.current.plans).toBe(plansBeforeRefresh);
    expect(request.mock.calls.filter(([command]) =>
      command.type === "conversation.detail.load")).toHaveLength(1);
  });

  it("keeps the mounted thread visible while fresh hydration races its detail replacement", async () => {
    const source = createEventSource();
    const persistedMessage: ChatMessage = {
      id: "persisted-before-reconnect",
      conversationId: primaryId,
      turnId: `${primaryId}-turn`,
      role: "assistant",
      content: "Persisted before reconnect.",
      attachments: [],
      createdAt: "2026-07-28T12:01:00.000Z",
    };
    let detailLoads = 0;
    let resolveReconnect: ((event: ServerEvent) => void) | null = null;
    const detailResult = (): ServerEvent => ({
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: {
        kind: "conversation.detail",
        conversationId: primaryId,
        state: "ready",
        detail: {
          conversation: conversation(primaryId),
          agentTurns: [],
          turnGitArtifacts: [],
          messages: [persistedMessage],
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
        },
      },
    });
    const request = vi.fn((command: CommandWithoutId): Promise<ServerEvent> => {
      if (command.type !== "conversation.detail.load") {
        return Promise.resolve({
          type: "request.ok",
          requestId: crypto.randomUUID(),
        });
      }
      detailLoads += 1;
      if (detailLoads === 1) return Promise.resolve(detailResult());
      return new Promise((resolve) => {
        resolveReconnect = resolve;
      });
    });
    const hook = renderHook(
      ({ status }: { status: "online" | "offline" }) =>
        useConversationProjection({
          snapshot,
          status,
          request,
          subscribe: source.subscribe,
          pendingInteractions: source.pendingInteractions,
          enabled: true,
          autoOpenPlan: false,
          onOpenPlan: vi.fn(),
          onTerminal: vi.fn(),
        }),
      {
        initialProps: {
          status: "online" as "online" | "offline",
        },
      },
    );
    await waitFor(() => expect(hook.result.current.detailState?.state)
      .toBe("ready"));

    const pendingApproval = approval(primaryId, "approval-through-reconnect");
    source.emit({
      type: "agent.approval.requested",
      request: pendingApproval,
    });
    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      text: "Visible before reconnect.",
    });
    hook.rerender({ status: "offline" });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
    source.emit({
      type: "server.welcome",
      protocolVersion: 1,
      snapshot,
      sync: {
        runtimeGeneration: "runtime-after-reconnect",
        latestSequence: 8,
      },
    });

    expect(hook.result.current.detailState?.state).toBe("ready");
    expect(hook.result.current.messages).toEqual([persistedMessage]);
    expect(hook.result.current.streaming.getSnapshot()[0])
      .toBe("Visible before reconnect.");
    expect(hook.result.current.pendingApprovals).toEqual([pendingApproval]);

    source.emit({
      type: "agent.approval.requested",
      request: pendingApproval,
    });
    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      text: " Visible after reconnect.",
    });
    source.emit({
      type: "runtime.sync.completed",
      sync: {
        runtimeGeneration: "runtime-after-reconnect",
        latestSequence: 8,
      },
    });
    expect(hook.result.current.pendingApprovals).toEqual([pendingApproval]);

    hook.rerender({ status: "online" });
    await waitFor(() => expect(detailLoads).toBe(2));
    await act(async () => {
      resolveReconnect?.(detailResult());
      await Promise.resolve();
    });

    expect(hook.result.current.detailState?.state).toBe("ready");
    expect(hook.result.current.messages).toEqual([persistedMessage]);
    expect(hook.result.current.streaming.getSnapshot()[0])
      .toBe(" Visible after reconnect.");
  });

  it("keeps only post-welcome streaming deltas when hydration rolls the buffer", async () => {
    const source = createEventSource();
    const saturatedStreamingText = "t".repeat(500_000);
    const saturatedStreamingReasoning = "r".repeat(500_000);
    const textDelta = "Text after reconnect.";
    const reasoningDelta = "Reasoning after reconnect.";
    let detailLoads = 0;
    let resolveReconnect: ((event: ServerEvent) => void) | null = null;
    const detailResult: ServerEvent = {
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: {
        kind: "conversation.detail",
        conversationId: primaryId,
        state: "ready",
        detail: {
          conversation: conversation(primaryId),
          agentTurns: [],
          turnGitArtifacts: [],
          messages: [],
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
        },
      },
    };
    const request = vi.fn((command: CommandWithoutId): Promise<ServerEvent> => {
      if (command.type !== "conversation.detail.load") {
        return Promise.resolve({
          type: "request.ok",
          requestId: crypto.randomUUID(),
        });
      }
      detailLoads += 1;
      if (detailLoads === 1) return Promise.resolve(detailResult);
      return new Promise((resolve) => {
        resolveReconnect = resolve;
      });
    });
    const hook = renderHook(
      ({ status }: { status: "online" | "offline" }) =>
        useConversationProjection({
          snapshot,
          status,
          request,
          subscribe: source.subscribe,
          pendingInteractions: source.pendingInteractions,
          enabled: true,
          autoOpenPlan: false,
          onOpenPlan: vi.fn(),
          onTerminal: vi.fn(),
        }),
      { initialProps: { status: "online" as "online" | "offline" } },
    );
    await waitFor(() => expect(hook.result.current.detailState?.state)
      .toBe("ready"));

    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      text: saturatedStreamingText,
    });
    source.emit({
      type: "agent.reasoning",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      text: saturatedStreamingReasoning,
    });
    hook.rerender({ status: "offline" });
    source.emit({
      type: "server.welcome",
      protocolVersion: 1,
      snapshot,
      sync: {
        runtimeGeneration: "runtime-after-reconnect",
        latestSequence: 8,
      },
    });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      text: textDelta,
    });
    source.emit({
      type: "agent.reasoning",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      text: reasoningDelta,
    });

    expect(hook.result.current.streaming.getSnapshot()[0]).toHaveLength(500_000);
    expect(hook.result.current.streaming.getSnapshot()[0].endsWith(textDelta)).toBe(true);
    expect(hook.result.current.streaming.getSnapshot()[1]).toHaveLength(500_000);
    expect(hook.result.current.streaming.getSnapshot()[1].endsWith(reasoningDelta))
      .toBe(true);
    expect(hook.result.current.streaming.getSnapshot()[2]).toBe("reasoning");

    hook.rerender({ status: "online" });
    await waitFor(() => expect(detailLoads).toBe(2));
    await act(async () => {
      resolveReconnect?.(detailResult);
      await Promise.resolve();
    });

    expect(hook.result.current.streaming.getSnapshot()[0]).toBe(textDelta);
    expect(hook.result.current.streaming.getSnapshot()[1]).toBe(reasoningDelta);
    expect(hook.result.current.streaming.getSnapshot()[2]).toBe("reasoning");

    act(() => source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      text: "latest text",
    }));
    expect(hook.result.current.streaming.getSnapshot()[2]).toBe("text");
  });

  it("scopes live phase authority to the current provider segment", async () => {
    const source = createEventSource();
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId),
              agentTurns: [],
              turnGitArtifacts: [],
              messages: [],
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
            },
          },
        }
      : { type: "request.ok", requestId: crypto.randomUUID() });
    const hook = renderHook(() => useConversationProjection({
      snapshot,
      status: "online",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      enabled: true,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }));
    await waitFor(() => expect(hook.result.current.detail).not.toBeNull());
    const owner = {
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
    };
    const emitReasoning = (text: string): void => source.emit({
      type: "agent.reasoning",
      ...owner,
      text,
    });
    const emitText = (text: string): void => source.emit({
      type: "agent.text",
      ...owner,
      text,
    });

    emitReasoning("Reasoning before a tool.");
    expect(hook.result.current.streaming.getSnapshot()[2]).toBe("reasoning");
    source.emit({
      type: "agent.activity",
      activity: {
        id: "segment-activity",
        ...owner,
        kind: "tool",
        title: "Inspect repository",
        detail: null,
        status: "running",
        createdAt: "2026-08-12T12:00:01.000Z",
      },
    });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();

    emitText("Text before a completed activity.");
    expect(hook.result.current.streaming.getSnapshot()[2]).toBe("text");
    source.emit({
      type: "agent.activity",
      activity: {
        id: "segment-activity",
        ...owner,
        kind: "tool",
        title: "Inspect repository",
        detail: null,
        status: "completed",
        createdAt: "2026-08-12T12:00:01.000Z",
      },
    });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();

    emitReasoning("Reasoning before a plan.");
    source.emit({
      type: "agent.plan.updated",
      plan: {
        ...owner,
        explanation: "Use the current provider evidence.",
        steps: [{ step: "Verify segment ownership", status: "inProgress" }],
      },
    });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();

    emitText("Commentary before persistence.");
    source.emit({
      type: "agent.commentary.persisted",
      message: {
        id: "segment-commentary",
        conversationId: primaryId,
        turnId: owner.turnId,
        role: "assistant",
        content: "Commentary before persistence.",
        attachments: [],
        createdAt: "2026-08-12T12:00:02.000Z",
      },
    });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();

    emitReasoning("Reasoning before approval.");
    source.emit({ type: "agent.approval.requested", request: approval(primaryId) });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
    source.emit({
      type: "agent.approval.resolved",
      ...owner,
      requestId: approval(primaryId).id,
      decision: "approve",
    });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
    emitText("Provider resumed after approval.");
    expect(hook.result.current.streaming.getSnapshot()[2]).toBe("text");
    // A provider that started a text block again replaces the open segment's live text (T3 4ecbe5508).
    source.emit({ type: "agent.text", ...owner, text: "Replacement text.", replace: true });
    expect(hook.result.current.streaming.getSnapshot()[0]).toBe("Replacement text.");
    emitText(" More.");
    expect(hook.result.current.streaming.getSnapshot()[0]).toBe("Replacement text. More.");

    source.emit({
      type: "agent.input.requested",
      request: inputRequest(primaryId),
    });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
    source.emit({
      type: "agent.input.resolved",
      ...owner,
      requestId: inputRequest(primaryId).id,
    });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
    emitReasoning("Provider resumed after input.");
    expect(hook.result.current.streaming.getSnapshot()[2]).toBe("reasoning");

    // A provider that started a thinking block again replaces the turn's reasoning (T3 4ecbe5508).
    source.emit({ type: "agent.reasoning", ...owner, text: "Replacement reasoning.", replace: true });
    expect(hook.result.current.streaming.getSnapshot()[1]).toBe("Replacement reasoning.");
    expect(hook.result.current.streaming.getSnapshot()[2]).toBe("reasoning");
    emitReasoning(" Continued.");
    expect(hook.result.current.streaming.getSnapshot()[1]).toBe("Replacement reasoning. Continued.");

    source.emit({
      type: "agent.completed",
      ...owner,
      status: "completed",
      terminalReason: "provider-completed",
    });
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
  });

  it("keeps reasoning live across thinking-progress updates until thinking finishes", async () => {
    const source = createEventSource();
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId),
              agentTurns: [],
              turnGitArtifacts: [],
              messages: [],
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
            },
          },
        }
      : { type: "request.ok", requestId: crypto.randomUUID() });
    const hook = renderHook(() => useConversationProjection({
      snapshot,
      status: "online",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      enabled: true,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }));
    await waitFor(() => expect(hook.result.current.detail).not.toBeNull());
    const owner = {
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
    };
    const streaming = () => hook.result.current.streaming.getSnapshot();
    const progress = (status: AgentActivity["status"]): void => source.emit({
      type: "agent.activity",
      activity: {
        id: "thinking-progress",
        ...owner,
        kind: "reasoning",
        title: status === "running" ? "Claude is thinking" : "Claude finished thinking",
        detail: null,
        status,
        createdAt: "2026-08-12T12:00:01.000Z",
      },
    });

    progress("running");
    expect(streaming()[2]).toBeNull();
    for (const text of ["Reading the pane ", "reducer. Checking ", "the drop plans."]) {
      source.emit({ type: "agent.reasoning", ...owner, text });
      progress("running");
      expect(streaming()[2]).toBe("reasoning");
    }
    expect(streaming()[1]).toBe("Reading the pane reducer. Checking the drop plans.");
    expect(hook.result.current.activities).toEqual([
      expect.objectContaining({ id: "thinking-progress", status: "running" }),
    ]);

    progress("completed");
    expect(streaming()[2]).toBeNull();

    source.emit({ type: "agent.text", ...owner, text: "Visible commentary." });
    expect(streaming()[2]).toBe("text");
    progress("running");
    expect(streaming()).toEqual([
      "",
      "Reading the pane reducer. Checking the drop plans.",
      null,
    ]);
  });

  it("keeps streaming text when fresh hydration replays the current plan", async () => {
    const source = createEventSource();
    const baselinePlan: AgentPlan = {
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      explanation: "Keep the active plan visible.",
      steps: [{ step: "Reconnect safely", status: "inProgress" }],
    };
    let detailLoads = 0;
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type !== "conversation.detail.load") {
        return { type: "request.ok", requestId: crypto.randomUUID() };
      }
      detailLoads += 1;
      if (detailLoads > 1) throw new Error("Detail refresh failed.");
      return {
        type: "request.result",
        requestId: crypto.randomUUID(),
        result: {
          kind: "conversation.detail",
          conversationId: primaryId,
          state: "ready",
          detail: {
            conversation: conversation(primaryId),
            agentTurns: [],
            turnGitArtifacts: [],
            messages: [],
            activities: [],
            subagents: [],
            reasonings: [],
            usage: [],
            plans: [baselinePlan],
            goals: [],
            checkpoints: [],
            reviewSummaries: [],
            reviewStates: [],
            reviewNotes: [],
          },
        },
      };
    });
    const onOpenPlan = vi.fn();
    const hook = renderHook(
      ({ status }: { status: "online" | "offline" }) =>
        useConversationProjection({
          snapshot,
          status,
          request,
          subscribe: source.subscribe,
          pendingInteractions: source.pendingInteractions,
          enabled: true,
          autoOpenPlan: true,
          onOpenPlan,
          onTerminal: vi.fn(),
        }),
      { initialProps: { status: "online" as "online" | "offline" } },
    );
    await waitFor(() => expect(hook.result.current.detailState?.state)
      .toBe("ready"));

    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: baselinePlan.runId,
      turnId: baselinePlan.turnId!,
      text: "Visible through plan hydration.",
    });
    hook.rerender({ status: "offline" });
    source.emit({
      type: "server.welcome",
      protocolVersion: 1,
      snapshot,
      sync: {
        runtimeGeneration: "runtime-after-reconnect",
        latestSequence: 8,
      },
    });
    source.emit({ type: "agent.plan.updated", plan: { ...baselinePlan } });
    source.emit({
      type: "runtime.sync.completed",
      sync: {
        runtimeGeneration: "runtime-after-reconnect",
        latestSequence: 8,
      },
    });

    expect(hook.result.current.streaming.getSnapshot()[0])
      .toBe("Visible through plan hydration.");
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
    expect(onOpenPlan).not.toHaveBeenCalled();

    hook.rerender({ status: "online" });
    await waitFor(() => expect(detailLoads).toBe(2));
    expect(hook.result.current.detailState?.state).toBe("ready");
    expect(hook.result.current.streaming.getSnapshot()[0])
      .toBe("Visible through plan hydration.");
    expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();

    source.emit({
      type: "agent.plan.updated",
      plan: {
        ...baselinePlan,
        explanation: "This plan really changed after synchronization.",
      },
    });
    expect(hook.result.current.streaming.getSnapshot()[0]).toBe("");
    expect(onOpenPlan).toHaveBeenCalledWith(primaryId);
  });

  for (const scenario of [
    {
      label: "cancellation",
      status: "cancelled" as const,
      exactStatus: "cancelled" as const,
      exactConversationStatus: "idle" as const,
      exactReason: "The user stopped the turn.",
      exactTerminalAssistantMessageId: null,
      event: {
        type: "agent.completed" as const,
        conversationId: primaryId,
        runId: `${primaryId}-run-current`,
        turnId: `${primaryId}-turn-current`,
        status: "cancelled" as const,
        terminalReason: "The user stopped the turn.",
        terminalAssistantMessageId: null,
        terminalAssistantMessage: null,
      },
    },
    {
      label: "failure or interruption",
      status: "interrupted" as const,
      exactStatus: "interrupted" as const,
      exactConversationStatus: "failed" as const,
      exactReason: "The agent turn was interrupted.",
      exactTerminalAssistantMessageId: "legacy-terminal-message",
      event: {
        type: "agent.failed" as const,
        conversationId: primaryId,
        runId: `${primaryId}-run-current`,
        turnId: `${primaryId}-turn-current`,
        status: "interrupted" as const,
        terminalReason: "The agent turn was interrupted.",
        message: "The agent turn was interrupted.",
        terminalAssistantMessageId: "legacy-terminal-message",
      },
    },
  ]) {
    it(`projects terminal ${scenario.label} while its detail refresh fails`, async () => {
      const source = createEventSource();
      const staleTurn = runningTurn();
      const turn: AgentTurn = {
        ...runningTurn(),
        id: `${primaryId}-turn-current`,
        runId: `${primaryId}-run-current`,
        userMessageId: `${primaryId}-user-current`,
        createdAt: "2026-07-28T12:01:30.000Z",
        requestedAt: "2026-07-28T12:01:30.000Z",
        startedAt: "2026-07-28T12:01:31.000Z",
        updatedAt: "2026-07-28T12:01:31.000Z",
        terminalAssistantMessageId: "stale-terminal-message",
      };
      const staleApproval = {
        ...approval(primaryId, "stale-turn-approval"),
        runId: staleTurn.runId,
        turnId: staleTurn.id,
      };
      const currentApproval = {
        ...approval(primaryId, "current-turn-approval"),
        runId: turn.runId,
        turnId: turn.id,
      };
      const staleInput = {
        ...inputRequest(primaryId),
        id: "stale-turn-input",
        runId: staleTurn.runId,
        turnId: staleTurn.id,
      };
      const currentInput = {
        ...inputRequest(primaryId),
        id: "current-turn-input",
        runId: turn.runId,
        turnId: turn.id,
      };
      const runningSnapshot: AppSnapshot = {
        ...snapshot,
        conversations: snapshot.conversations.map((item) =>
          item.id === primaryId
            ? {
                ...item,
                status: "running",
                attentionKind: null,
                latestTurn: {
                  id: turn.id,
                  runId: turn.runId,
                  status: turn.status,
                  providerId: turn.providerId,
                  harnessId: turn.harnessId,
                  backendProfileId: turn.backendProfileId,
                  modelSelection: turn.modelSelection,
                  continuationIdentity: turn.continuationIdentity,
                  model: turn.model,
                  reasoningEffort: turn.reasoningEffort,
                  requestedAt: turn.requestedAt,
                  startedAt: turn.startedAt,
                  completedAt: turn.completedAt,
                  terminalReason: turn.terminalReason,
                  updatedAt: turn.updatedAt,
                },
              }
            : item),
      };
      let detailLoads = 0;
      const request = vi.fn(async (
        command: CommandWithoutId,
      ): Promise<ServerEvent> => {
        if (command.type !== "conversation.detail.load") {
          return {
            type: "request.ok",
            requestId: crypto.randomUUID(),
          };
        }
        detailLoads += 1;
        if (detailLoads > 1) {
          throw new Error("The request took too long to complete.");
        }
        return {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId),
              // A failed earlier refresh can retain stale active turn A while
              // the shell authoritatively names newer active turn B.
              agentTurns: [staleTurn, turn],
              turnGitArtifacts: [],
              messages: [],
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
            },
          },
        };
      });
      const onTerminal = vi.fn();
      const hook = renderHook(
        ({ currentSnapshot }: { currentSnapshot: AppSnapshot }) =>
          useConversationProjection({
            snapshot: currentSnapshot,
            status: "online",
            request,
            subscribe: source.subscribe,
            pendingInteractions: source.pendingInteractions,
            enabled: true,
            autoOpenPlan: false,
            onOpenPlan: vi.fn(),
            onTerminal,
          }),
        { initialProps: { currentSnapshot: runningSnapshot } },
      );
      await waitFor(() => expect(hook.result.current.detailState?.state)
        .toBe("ready"));
      expect(hook.result.current.turns.find(({ id }) => id === turn.id)?.status)
        .toBe("running");

      source.emit({ type: "agent.approval.requested", request: staleApproval });
      source.emit({ type: "agent.approval.requested", request: currentApproval });
      source.emit({ type: "agent.input.requested", request: staleInput });
      source.emit({ type: "agent.input.requested", request: currentInput });
      expect(hook.result.current.pendingApprovals.map(({ id }) => id).sort())
        .toEqual(["current-turn-approval", "stale-turn-approval"]);
      expect(hook.result.current.pendingInputs.map(({ id }) => id).sort())
        .toEqual(["current-turn-input", "stale-turn-input"]);

      source.emit({
        type: "agent.text",
        conversationId: primaryId,
        runId: turn.runId,
        turnId: turn.id,
        text: "Provider output before settlement.",
      });
      expect(hook.result.current.streaming.getSnapshot()[2]).toBe("text");
      const staleTerminalAssistantMessage: ChatMessage = {
        id: "stale-turn-terminal-message",
        conversationId: primaryId,
        turnId: staleTurn.id,
        role: "assistant",
        content: "Durable output from the stale turn.",
        attachments: [],
        createdAt: "2026-07-28T12:01:15.000Z",
      };
      source.emit({
        ...scenario.event,
        runId: staleTurn.runId,
        turnId: staleTurn.id,
        terminalAssistantMessageId: staleTerminalAssistantMessage.id,
        terminalAssistantMessage: staleTerminalAssistantMessage,
      });
      expect(hook.result.current.messages).toContainEqual(
        staleTerminalAssistantMessage,
      );
      expect(hook.result.current.streaming.getSnapshot()[2]).toBe("text");
      expect(hook.result.current.turns.find(({ id }) => id === staleTurn.id)?.status)
        .toBe("running");
      expect(hook.result.current.turns.find(({ id }) => id === turn.id)?.status)
        .toBe("running");
      expect(hook.result.current.conversation?.status).toBe("running");
      expect(hook.result.current.pendingApprovals.map(({ id }) => id))
        .toEqual(["current-turn-approval"]);
      expect(hook.result.current.pendingInputs.map(({ id }) => id))
        .toEqual(["current-turn-input"]);
      expect(onTerminal).not.toHaveBeenCalled();
      source.emit(scenario.event);

      expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
      expect(hook.result.current.terminalProjections[`${turn.runId}\0${turn.id}`]
        ?.terminalAssistantMessageId).toBe(
        scenario.exactTerminalAssistantMessageId,
      );
      expect(hook.result.current.turns.find(({ id }) => id === turn.id))
        .toMatchObject({
        id: turn.id,
        runId: turn.runId,
        status: scenario.status,
      });
      expect(hook.result.current.turns.find(({ id }) => id === turn.id)
        ?.terminalReason).toBe(
        scenario.event.terminalReason,
      );
      expect(hook.result.current.turns.find(({ id }) => id === turn.id)
        ?.terminalAssistantMessageId).toBe(
        scenario.exactTerminalAssistantMessageId,
      );
      expect(hook.result.current.pendingApprovals).toEqual([]);
      expect(hook.result.current.pendingInputs).toEqual([]);
      expect(hook.result.current.conversation).toMatchObject({
        id: primaryId,
        status: scenario.exactConversationStatus,
        attentionKind: null,
        latestTurn: {
          id: turn.id,
          runId: turn.runId,
          status: scenario.status,
        },
      });
      expect(onTerminal).toHaveBeenCalledOnce();

      source.emit({
        type: "conversation.detail.invalidated",
        conversationId: primaryId,
      });
      await waitFor(() => expect(detailLoads).toBe(2));

      expect(hook.result.current.detailState?.state).toBe("ready");
      expect(hook.result.current.turns.find(({ id }) => id === turn.id)?.status)
        .toBe(scenario.status);
      expect(hook.result.current.streaming.getSnapshot()[2]).toBeNull();
      expect(hook.result.current.conversation?.status)
        .toBe(scenario.exactConversationStatus);

      const completedAt = "2026-07-28T12:02:00.000Z";
      hook.rerender({
        currentSnapshot: {
          ...runningSnapshot,
          conversations: runningSnapshot.conversations.map((item) =>
            item.id === primaryId
              ? {
                  ...item,
                  status: scenario.exactConversationStatus,
                  latestTurn: {
                    id: turn.id,
                    runId: turn.runId,
                    status: scenario.exactStatus,
                    providerId: turn.providerId,
                    harnessId: turn.harnessId,
                    backendProfileId: turn.backendProfileId,
                    modelSelection: turn.modelSelection,
                    continuationIdentity: turn.continuationIdentity,
                    model: turn.model,
                    reasoningEffort: turn.reasoningEffort,
                    requestedAt: turn.requestedAt,
                    startedAt: turn.startedAt,
                    completedAt,
                    terminalReason: scenario.exactReason,
                    updatedAt: completedAt,
                  },
                }
              : item),
        },
      });
      expect(hook.result.current.turns.find(({ id }) => id === turn.id))
        .toMatchObject({
        id: turn.id,
        status: scenario.exactStatus,
        completedAt,
        terminalReason: scenario.exactReason,
      });
      expect(hook.result.current.conversation?.status)
        .toBe(scenario.exactConversationStatus);
    });
  }

  it("atomically projects the terminal answer before a detail refresh times out", async () => {
    const source = createEventSource();
    let detailLoads = 0;
    let authoritativeMessages: ChatMessage[] = [];
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type !== "conversation.detail.load") {
        return {
          type: "request.ok",
          requestId: crypto.randomUUID(),
        };
      }
      detailLoads += 1;
      if (detailLoads === 2) {
        throw new Error("The request took too long to complete.");
      }
      return {
        type: "request.result",
        requestId: crypto.randomUUID(),
        result: {
          kind: "conversation.detail",
          conversationId: primaryId,
          state: "ready",
          detail: {
            conversation: conversation(primaryId),
            agentTurns: [runningTurn()],
            turnGitArtifacts: [],
            messages: authoritativeMessages,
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
          },
        },
      };
    });
    const hook = renderHook(() => useConversationProjection({
      snapshot,
      status: "online",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      enabled: true,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }));
    await waitFor(() => expect(hook.result.current.detailState?.state).toBe("ready"));

    const terminalAssistantMessage: ChatMessage = {
      id: "terminal-assistant-message",
      conversationId: primaryId,
      turnId: `${primaryId}-turn`,
      role: "assistant",
      content: "The final answer remains visible.",
      attachments: [],
      createdAt: "2026-07-28T12:02:00.000Z",
    };
    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      text: "The final answer remains visible.",
    });
    source.emit({
      type: "agent.completed",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      status: "completed",
      terminalReason: "provider-completed",
      terminalAssistantMessageId: terminalAssistantMessage.id,
      terminalAssistantMessage,
    });
    expect(hook.result.current.messages).toEqual([terminalAssistantMessage]);
    expect(hook.result.current.turns[0]?.terminalAssistantMessageId)
      .toBe(terminalAssistantMessage.id);
    source.emit({
      type: "conversation.detail.invalidated",
      conversationId: primaryId,
    });

    await waitFor(() => expect(detailLoads).toBe(2));
    expect(hook.result.current.detailState?.state).toBe("ready");
    expect(hook.result.current.detail).not.toBeNull();
    expect(hook.result.current.messages).toEqual([terminalAssistantMessage]);
    expect(hook.result.current.streaming.getSnapshot()[0])
      .toBe("The final answer remains visible.");

    authoritativeMessages = [terminalAssistantMessage];
    source.emit({
      type: "conversation.detail.invalidated",
      conversationId: primaryId,
    });

    await waitFor(() => {
      expect(detailLoads).toBe(3);
      expect(hook.result.current.streaming.getSnapshot()[0]).toBe("");
      expect(hook.result.current.messages).toEqual(authoritativeMessages);
    });
  });

  it("keeps a completed turn projected until the conversation shell settles", async () => {
    const source = createEventSource();
    let detailTurn = runningTurn();
    let completedDetailsServed = 0;
    const request = vi.fn(async (command: CommandWithoutId): Promise<ServerEvent> => {
      if (command.type !== "conversation.detail.load") {
        return { type: "request.ok", requestId: crypto.randomUUID() };
      }
      if (detailTurn.status === "completed") completedDetailsServed += 1;
      return {
        type: "request.result",
        requestId: crypto.randomUUID(),
        result: {
          kind: "conversation.detail",
          conversationId: primaryId,
          state: "ready",
          detail: {
            conversation: conversation(primaryId), agentTurns: [detailTurn], turnGitArtifacts: [],
            messages: [], activities: [], subagents: [], reasonings: [], usage: [], plans: [],
            goals: [], checkpoints: [], reviewSummaries: [], reviewStates: [], reviewNotes: [],
          },
        },
      };
    });
    const summary = (turn: AgentTurn) => ({
      id: turn.id, runId: turn.runId, status: turn.status, providerId: turn.providerId,
      harnessId: turn.harnessId, backendProfileId: turn.backendProfileId,
      modelSelection: turn.modelSelection, continuationIdentity: turn.continuationIdentity,
      model: turn.model, reasoningEffort: turn.reasoningEffort, requestedAt: turn.requestedAt,
      startedAt: turn.startedAt, completedAt: turn.completedAt,
      terminalReason: turn.terminalReason, updatedAt: turn.updatedAt,
    });
    const shellSnapshot = (status: ConversationShell["status"], turn: AgentTurn): AppSnapshot => ({
      ...snapshot,
      conversations: [
        { ...conversation(primaryId), status, attentionKind: null, pendingApproval: false,
          pendingInput: false, latestTurn: summary(turn) },
        conversation(secondaryId),
      ],
    });
    const hook = renderHook(({ current }) => useConversationProjection({
      snapshot: current,
      status: "online",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      enabled: true,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }), { initialProps: { current: shellSnapshot("running", runningTurn()) } });
    await waitFor(() => expect(hook.result.current.detailState?.state).toBe("ready"));

    source.emit({
      type: "agent.completed",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      status: "completed",
      terminalReason: "provider-completed",
      terminalAssistantMessageId: null,
    });
    expect(hook.result.current.conversation?.status).toBe("completed");

    const completedTurn: AgentTurn = {
      ...runningTurn(), status: "completed", terminalReason: "provider-completed",
      completedAt: "2026-07-28T12:02:00.000Z", updatedAt: "2026-07-28T12:02:00.000Z",
    };
    detailTurn = completedTurn;
    source.emit({ type: "conversation.detail.invalidated", conversationId: primaryId });
    await waitFor(() => expect(completedDetailsServed).toBeGreaterThan(0));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(hook.result.current.conversation?.status).toBe("completed");

    hook.rerender({ current: shellSnapshot("completed", completedTurn) });
    expect(hook.result.current.conversation?.status).toBe("completed");
    expect(hook.result.current.conversation?.latestTurn?.status).toBe("completed");
  });

  it("does not reload detail for bounded activity-shell refreshes", async () => {
    const source = createEventSource();
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId),
              agentTurns: [],
              turnGitArtifacts: [],
              messages: [],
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
            },
          },
        }
      : {
          type: "request.ok",
          requestId: crypto.randomUUID(),
        });
    const hook = renderHook(() => useConversationProjection({
      snapshot,
      status: "online",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      enabled: true,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }));
    await waitFor(() => expect(hook.result.current.detail).not.toBeNull());

    source.emit({
      type: "conversation.shell.updated",
      conversation: {
        ...conversation(primaryId),
        updatedAt: "2026-07-28T12:01:00.000Z",
      },
      runs: [],
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(request.mock.calls.filter(([command]) =>
      command.type === "conversation.detail.load")).toHaveLength(1);
  });

  it("projects persisted commentary without waiting for a detail reload", () => {
    const source = createEventSource();
    const hook = renderProjection(source, {
      enabled: true,
      targetConversationId: primaryId,
    });
    const commentary: ChatMessage = {
      id: "commentary-message",
      conversationId: primaryId,
      turnId: `${primaryId}-turn`,
      role: "assistant",
      content: "The provider route is safe; now I am checking the renderer.",
      attachments: [],
      createdAt: "2026-07-28T12:00:01.000Z",
    };

    source.emit({
      type: "agent.commentary.persisted",
      message: commentary,
    });
    source.emit({
      type: "agent.activity",
      activity: {
        id: "commentary-activity",
        conversationId: primaryId,
        runId: `${primaryId}-run`,
        turnId: `${primaryId}-turn`,
        kind: "command",
        title: "Run focused tests",
        detail: null,
        status: "running",
        createdAt: "2026-07-28T12:00:02.000Z",
      },
    });

    expect(hook.result.current.messages).toEqual([commentary]);
    expect(hook.result.current.activities).toHaveLength(1);
  });

  it("atomically replaces stale active-turn text with the durable canonical message", async () => {
    const source = createEventSource();
    const turn = runningTurn();
    const userMessage: ChatMessage = {
      id: turn.userMessageId,
      conversationId: primaryId,
      turnId: turn.id,
      role: "user",
      content: "Correct the response.",
      attachments: [],
      createdAt: "2026-07-28T12:00:30.000Z",
    };
    const staleFirst: ChatMessage = {
      id: "stale-first",
      conversationId: primaryId,
      turnId: turn.id,
      role: "assistant",
      content: "Stale first segment.",
      attachments: [],
      createdAt: "2026-07-28T12:00:32.000Z",
    };
    const staleSecond: ChatMessage = {
      ...staleFirst,
      id: "stale-second",
      content: "Stale second segment.",
      createdAt: "2026-07-28T12:00:33.000Z",
    };
    const canonical: ChatMessage = {
      ...staleSecond,
      content: "Authoritative replacement.",
    };
    let authoritativeMessages = [userMessage, staleFirst, staleSecond];
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId),
              agentTurns: [turn],
              turnGitArtifacts: [],
              messages: authoritativeMessages,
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
            },
          },
        }
      : {
          type: "request.ok",
          requestId: crypto.randomUUID(),
        });
    const hook = renderHook(() => useConversationProjection({
      snapshot,
      status: "online",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      enabled: true,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }));
    await waitFor(() => expect(hook.result.current.detail).not.toBeNull());

    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: turn.runId,
      turnId: turn.id,
      text: "Stale live suffix.",
    });
    expect(hook.result.current.streaming.getSnapshot()[0]).toBe("Stale live suffix.");

    source.emit({
      type: "agent.text.replaced",
      conversationId: primaryId,
      runId: turn.runId,
      turnId: turn.id,
      message: canonical,
    });

    expect(hook.result.current.streaming.getSnapshot()[0]).toBe("");
    expect(hook.result.current.messages).toEqual([userMessage, canonical]);

    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: turn.runId,
      turnId: turn.id,
      text: " Fresh suffix.",
    });
    expect(hook.result.current.streaming.getSnapshot()[0]).toBe(" Fresh suffix.");

    authoritativeMessages = [userMessage, canonical];
    source.emit({
      type: "conversation.detail.invalidated",
      conversationId: primaryId,
    });
    await waitFor(() => {
      expect(request.mock.calls.filter(([command]) =>
        command.type === "conversation.detail.load")).toHaveLength(2);
      expect(hook.result.current.messages).toEqual([userMessage, canonical]);
      expect(hook.result.current.streaming.getSnapshot()[0]).toBe(" Fresh suffix.");
    });
  });

  it("keeps the answer before a follow-up when a correction replaces only the later reply", async () => {
    const source = createEventSource();
    const turn = runningTurn();
    const base = { conversationId: primaryId, turnId: turn.id, attachments: [] };
    const userMessage: ChatMessage = { ...base, id: turn.userMessageId, role: "user", content: "First task.", createdAt: "2026-07-28T12:00:30.000Z" };
    const earlier: ChatMessage = { ...base, id: "earlier-answer", role: "assistant", content: "Earlier answer.", createdAt: "2026-07-28T12:00:31.000Z" };
    const followUp: ChatMessage = { ...base, id: "follow-up", role: "user", content: "Also rename it.", createdAt: "2026-07-28T12:00:32.000Z" };
    const reply: ChatMessage = { ...base, id: "reply", role: "assistant", content: "Draft reply.", createdAt: "2026-07-28T12:00:33.000Z" };
    const canonical: ChatMessage = { ...reply, content: "Final reply." };
    const request = vi.fn(async (command: CommandWithoutId): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId), agentTurns: [turn], turnGitArtifacts: [],
              messages: [userMessage, earlier, followUp, reply], activities: [], subagents: [], reasonings: [],
              usage: [], plans: [], goals: [], checkpoints: [], reviewSummaries: [], reviewStates: [], reviewNotes: [],
            },
          },
        }
      : { type: "request.ok", requestId: crypto.randomUUID() });
    const hook = renderHook(() => useConversationProjection({
      snapshot, status: "online", request, subscribe: source.subscribe, pendingInteractions: source.pendingInteractions, enabled: true,
      autoOpenPlan: false, onOpenPlan: vi.fn(), onTerminal: vi.fn(),
    }));
    await waitFor(() => expect(hook.result.current.detail).not.toBeNull());

    source.emit({
      type: "agent.text.replaced",
      conversationId: primaryId,
      runId: turn.runId,
      turnId: turn.id,
      message: canonical,
      after: followUp.createdAt,
    });

    expect(hook.result.current.messages).toEqual([userMessage, earlier, followUp, canonical]);
  });

  it("does not clear a newer turn stream for a delayed older replacement", () => {
    const source = createEventSource();
    const hook = renderProjection(source, {
      enabled: true,
      targetConversationId: primaryId,
    });
    source.emit({
      type: "agent.started",
      conversationId: primaryId,
      runId: "new-run",
      turnId: "new-turn",
    });
    source.emit({
      type: "agent.text",
      conversationId: primaryId,
      runId: "new-run",
      turnId: "new-turn",
      text: "New turn text",
    });
    const olderCanonical: ChatMessage = {
      id: "older-canonical",
      conversationId: primaryId,
      turnId: "older-turn",
      role: "assistant",
      content: "Corrected older answer",
      attachments: [],
      createdAt: "2026-07-28T12:00:00.000Z",
    };

    source.emit({
      type: "agent.text.replaced",
      conversationId: primaryId,
      runId: "older-run",
      turnId: "older-turn",
      message: olderCanonical,
    });

    expect(hook.result.current.streaming.getSnapshot()[0]).toBe("New turn text");
    expect(hook.result.current.messages).toContainEqual(olderCanonical);
  });

  it("retains every unhydrated commentary segment until detail catches up", () => {
    const source = createEventSource();
    const hook = renderProjection(source, {
      enabled: true,
      targetConversationId: primaryId,
    });

    for (let index = 0; index < 70; index += 1) {
      source.emit({
        type: "agent.commentary.persisted",
        message: {
          id: `commentary-${index}`,
          conversationId: primaryId,
          turnId: `${primaryId}-turn`,
          role: "assistant",
          content: `Commentary ${index}`,
          attachments: [],
          createdAt: new Date(
            Date.parse("2026-07-28T12:00:00.000Z") + index,
          ).toISOString(),
        },
      });
    }

    expect(hook.result.current.messages).toHaveLength(70);
    expect(hook.result.current.messages[0]?.content).toBe("Commentary 0");
    expect(hook.result.current.messages.at(-1)?.content).toBe("Commentary 69");
  });

  it("retains every unhydrated activity until detail catches up", () => {
    const source = createEventSource();
    const hook = renderProjection(source, {
      enabled: true,
      targetConversationId: primaryId,
    });

    for (let index = 0; index < 110; index += 1) {
      source.emit({
        type: "agent.activity",
        activity: {
          id: `activity-${index}`,
          conversationId: primaryId,
          runId: `${primaryId}-run`,
          turnId: `${primaryId}-turn`,
          kind: "command",
          title: `Command ${index}`,
          detail: null,
          status: "completed",
          createdAt: new Date(
            Date.parse("2026-07-28T12:00:00.000Z") + index,
          ).toISOString(),
        },
      });
    }

    expect(hook.result.current.activities).toHaveLength(110);
    expect(hook.result.current.activities[0]?.title).toBe("Command 0");
    expect(hook.result.current.activities.at(-1)?.title).toBe("Command 109");
  });

  it("retires a live activity once authoritative detail catches up", async () => {
    const source = createEventSource();
    const liveActivity: AgentActivity = {
      id: "retired-live-activity",
      conversationId: primaryId,
      runId: `${primaryId}-run`,
      turnId: `${primaryId}-turn`,
      kind: "command",
      title: "Run focused tests",
      detail: null,
      status: "running",
      createdAt: "2026-07-28T12:00:02.000Z",
    };
    let authoritativeActivities: AgentActivity[] = [];
    const request = vi.fn(async (
      command: CommandWithoutId,
    ): Promise<ServerEvent> => command.type === "conversation.detail.load"
      ? {
          type: "request.result",
          requestId: crypto.randomUUID(),
          result: {
            kind: "conversation.detail",
            conversationId: primaryId,
            state: "ready",
            detail: {
              conversation: conversation(primaryId),
              agentTurns: [],
              turnGitArtifacts: [],
              messages: [],
              activities: authoritativeActivities,
              subagents: [],
              reasonings: [],
              usage: [],
              plans: [],
              goals: [],
              checkpoints: [],
              reviewSummaries: [],
              reviewStates: [],
              reviewNotes: [],
            },
          },
        }
      : {
          type: "request.ok",
          requestId: crypto.randomUUID(),
        });
    const hook = renderHook(() => useConversationProjection({
      snapshot,
      status: "online",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      enabled: true,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }));
    await waitFor(() => expect(hook.result.current.detail).not.toBeNull());

    source.emit({ type: "agent.activity", activity: liveActivity });
    expect(hook.result.current.activities[0]?.status).toBe("running");

    authoritativeActivities = [liveActivity];
    act(() => hook.result.current.refreshDetail());
    await waitFor(() =>
      expect(request.mock.calls.filter(([command]) =>
        command.type === "conversation.detail.load")).toHaveLength(2));
    await waitFor(() =>
      expect(hook.result.current.activities[0]).toBe(liveActivity));

    authoritativeActivities = [{
      ...liveActivity,
      status: "completed",
    }];
    act(() => hook.result.current.refreshDetail());
    await waitFor(() =>
      expect(hook.result.current.activities[0]?.status).toBe("completed"));
  });

  it("does not let a newly reported plan steal focus unless the user opted in", () => {
    expect(defaultSettings.autoOpenPlan).toBe(false);
    for (const autoOpenPlan of [false, true]) {
      const source = createEventSource();
      const onOpenPlan = vi.fn();
      const request = vi.fn(async (
        _command: CommandWithoutId,
      ): Promise<ServerEvent> => ({
        type: "request.ok",
        requestId: crypto.randomUUID(),
      }));
      const hook = renderHook(() => useConversationProjection({
        snapshot,
        status: "offline",
        request,
        subscribe: source.subscribe,
        pendingInteractions: source.pendingInteractions,
        enabled: true,
        autoOpenPlan,
        onOpenPlan,
        onTerminal: vi.fn(),
      }));

      source.emit({
        type: "agent.plan.updated",
        plan: {
          conversationId: primaryId,
          runId: `${primaryId}-run`,
          turnId: `${primaryId}-turn`,
          explanation: "Keep the current workspace panel focused.",
          steps: [{ step: "Publish the plan", status: "inProgress" }],
        },
      });

      expect(onOpenPlan).toHaveBeenCalledTimes(autoOpenPlan ? 1 : 0);
      hook.unmount();
    }
  });

  it("subscribes and unsubscribes a mounted pane explicitly", () => {
    const owner = "quaternary";
    const source = createEventSource();
    const request = vi.fn(
      async (_command: CommandWithoutId): Promise<ServerEvent> => ({
        type: "request.ok",
        requestId: crypto.randomUUID(),
      }),
    );
    const initialProps: {
      enabled: boolean;
      targetConversationId: string | null;
    } = {
      enabled: true,
      targetConversationId: secondaryId,
    };
    const hook = renderHook(
      (props: {
        enabled: boolean;
        targetConversationId: string | null;
      }) => useConversationProjection({
        snapshot,
        status: "offline",
        request,
        subscribe: source.subscribe,
        pendingInteractions: source.pendingInteractions,
        targetConversationId: props.targetConversationId,
        subscriptionOwner: owner,
        enabled: props.enabled,
        autoOpenPlan: false,
        onOpenPlan: vi.fn(),
        onTerminal: vi.fn(),
      }),
      {
        initialProps,
      },
    );

    expect(request).toHaveBeenLastCalledWith({
      type: "conversation.detail.subscription",
      payload: {
        owner,
        conversationId: secondaryId,
      },
    });

    hook.rerender({
      enabled: false,
      targetConversationId: null,
    });
    expect(request).toHaveBeenLastCalledWith({
      type: "conversation.detail.subscription",
      payload: {
        owner,
        conversationId: null,
      },
    });

    hook.rerender({
      enabled: true,
      targetConversationId: primaryId,
    });
    expect(request).toHaveBeenLastCalledWith({
      type: "conversation.detail.subscription",
      payload: {
        owner,
        conversationId: primaryId,
      },
    });
  });

  it("retains hydrated requests while a secondary pane is closed and reopened", () => {
    const source = createEventSource();
    const hook = renderProjection(source, {
      enabled: false,
      targetConversationId: null,
    });
    const pendingApproval = approval(secondaryId);
    const pendingInput = inputRequest(secondaryId);

    source.emit({
      type: "server.welcome",
      protocolVersion: 1,
      snapshot,
    });
    source.emit({
      type: "agent.approval.requested",
      request: pendingApproval,
    });
    source.emit({
      type: "agent.input.requested",
      request: pendingInput,
    });

    hook.rerender({
      enabled: true,
      targetConversationId: secondaryId,
    });
    expect(hook.result.current.pendingApprovals).toEqual([pendingApproval]);
    expect(hook.result.current.pendingInputs).toEqual([pendingInput]);

    hook.rerender({
      enabled: false,
      targetConversationId: null,
    });
    hook.rerender({
      enabled: true,
      targetConversationId: secondaryId,
    });
    expect(hook.result.current.pendingApprovals).toEqual([pendingApproval]);
    expect(hook.result.current.pendingInputs).toEqual([pendingInput]);

    hook.rerender({
      enabled: false,
      targetConversationId: null,
    });
    source.emit({
      type: "agent.approval.resolved",
      conversationId: secondaryId,
      runId: pendingApproval.runId,
      turnId: pendingApproval.turnId,
      requestId: pendingApproval.id,
      decision: "approve",
    });
    hook.rerender({
      enabled: true,
      targetConversationId: secondaryId,
    });
    expect(hook.result.current.pendingApprovals).toEqual([]);
    expect(hook.result.current.pendingInputs).toEqual([pendingInput]);

    hook.rerender({
      enabled: false,
      targetConversationId: null,
    });
    source.emit({
      type: "agent.input.resolved",
      conversationId: secondaryId,
      runId: pendingInput.runId,
      turnId: pendingInput.turnId,
      requestId: pendingInput.id,
    });
    hook.rerender({
      enabled: true,
      targetConversationId: secondaryId,
    });
    expect(hook.result.current.pendingApprovals).toEqual([]);
    expect(hook.result.current.pendingInputs).toEqual([]);
  });

  it("retains hydrated background requests without exposing another chat's controls", () => {
    const source = createEventSource();
    const hook = renderProjection(source, {
      enabled: true,
      targetConversationId: primaryId,
    });
    const primaryApproval = approval(primaryId);
    const secondaryApproval = approval(secondaryId);
    const secondaryInput = inputRequest(secondaryId);

    source.emit({
      type: "server.welcome",
      protocolVersion: 1,
      snapshot,
    });
    source.emit({
      type: "agent.approval.requested",
      request: primaryApproval,
    });
    source.emit({
      type: "agent.approval.requested",
      request: secondaryApproval,
    });
    source.emit({
      type: "agent.input.requested",
      request: secondaryInput,
    });

    expect(hook.result.current.pendingApprovals).toEqual([primaryApproval]);
    expect(hook.result.current.pendingInputs).toEqual([]);

    hook.rerender({
      enabled: true,
      targetConversationId: secondaryId,
    });
    expect(hook.result.current.pendingApprovals).toEqual([
      secondaryApproval,
    ]);
    expect(hook.result.current.pendingInputs).toEqual([secondaryInput]);

    source.emit({
      type: "server.welcome",
      protocolVersion: 1,
      snapshot,
    });
    source.emit({
      type: "runtime.sync.completed",
      sync: { runtimeGeneration: "reconnected", latestSequence: 0 },
    });
    expect(hook.result.current.pendingApprovals).toEqual([]);
    expect(hook.result.current.pendingInputs).toEqual([]);

    source.emit({
      type: "agent.approval.requested",
      request: secondaryApproval,
    });
    hook.rerender({
      enabled: true,
      targetConversationId: primaryId,
    });
    expect(hook.result.current.pendingApprovals).toEqual([]);

    hook.rerender({
      enabled: true,
      targetConversationId: secondaryId,
    });
    expect(hook.result.current.pendingApprovals).toEqual([
      secondaryApproval,
    ]);
  });

  it("retries an interrupted older page after a second reconnect rebuilds a failed chat detail", async () => {
    const source = createEventSource();
    const older = { at: "2026-07-28T12:00:00.000Z", id: "older-message", kind: "message" as const };
    const detailLoads: Extract<CommandWithoutId, { type: "conversation.detail.load" }>["payload"][] = [];
    const request = vi.fn((command: CommandWithoutId): Promise<ServerEvent> => {
      if (command.type !== "conversation.detail.load") return Promise.resolve({ type: "request.ok", requestId: crypto.randomUUID() });
      detailLoads.push(command.payload);
      if (command.payload.history) return new Promise<ServerEvent>(() => undefined);
      return Promise.resolve({ type: "request.result", requestId: crypto.randomUUID(), result: detailLoads.filter(({ history }) => !history).length === 2
        ? { kind: "conversation.detail", conversationId: primaryId, state: "failed", message: "Temporarily unavailable." }
        : { kind: "conversation.detail", conversationId: primaryId, state: "ready", detail: { conversation: conversation(primaryId),
          agentTurns: [], turnGitArtifacts: [], messages: [], activities: [], subagents: [], reasonings: [], usage: [], plans: [],
          goals: [], checkpoints: [], reviewSummaries: [], reviewStates: [], reviewNotes: [], history: { older } } } });
    });
    const hook = renderHook(({ status }: { status: "online" | "offline" }) => useConversationProjection({ snapshot, status, request,
      subscribe: source.subscribe, pendingInteractions: source.pendingInteractions, enabled: true, autoOpenPlan: false, onOpenPlan: vi.fn(), onTerminal: vi.fn() }),
    { initialProps: { status: "online" as "online" | "offline" } });
    const olderLoads = () => detailLoads.filter(({ history }) => history).length;
    const reconnect = () => {
      hook.rerender({ status: "offline" });
      source.emit({ type: "server.welcome", protocolVersion: 1, snapshot, sync: { runtimeGeneration: "reconnected", latestSequence: 1 } });
      hook.rerender({ status: "online" });
    };
    await waitFor(() => expect(hook.result.current.detailState?.state).toBe("ready"));
    act(() => hook.result.current.history.loadOlder());
    reconnect();
    await waitFor(() => expect(hook.result.current.detailState?.state).toBe("failed"));
    expect(olderLoads()).toBe(2);
    reconnect();
    await waitFor(() => expect(hook.result.current.detailState?.state).toBe("ready"));
    await waitFor(() => expect(olderLoads()).toBe(3));
    expect(detailLoads.at(-1)).toEqual({ conversationId: primaryId, history: { before: older } });
  });
});
