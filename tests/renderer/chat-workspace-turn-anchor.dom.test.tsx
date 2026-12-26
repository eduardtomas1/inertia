import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatWorkspace } from "../../src/renderer/src/components/ChatWorkspace";
import type {
  AgentTurn,
  AgentWorkflowState,
  AgentInputRequest,
  ChatMessage,
  Conversation,
  ConversationCompactAndSendResult,
  Project,
  TurnGitArtifact,
} from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import { createStreamingAgentStore } from "../../src/renderer/src/hooks/useStreamingAgentState";
import type {
  TranscriptMessageSendAcceptance,
} from "../../src/renderer/src/utils/transcriptNavigation";
import type { FinalAnswerAutoScrollEvent } from "../../src/renderer/src/components/response-timeline/types";
import {
  COMPOSER_STOP_RESTORE_EVENT,
  type ComposerStopRestoreDetail,
} from "../../src/renderer/src/utils/composerStopRestore";
import { deferred } from "./composer-fixtures";

function streamingSource(text: string) {
  const store = createStreamingAgentStore();
  store.update([text, "", null]);
  return store;
}

vi.mock("../../src/renderer/src/hooks/useNativePreviewSuspension", () => ({
  useNativePreviewSuspension: () => undefined,
}));

const composerRenderCount = vi.hoisted(() => ({ value: 0 }));
const composerSendResult = vi.hoisted(() => ({ value: undefined as unknown }));
const composerHistoryProjection = vi.hoisted(() => ({
  value: [] as Array<{ id: string; content: string }>,
}));
const timelineCallbacks = new Map<
  string,
  (event: FinalAnswerAutoScrollEvent) => void
>();
const timelineLifecycle = vi.hoisted(() => ({
  mounts: 0,
  unmounts: 0,
}));
const timelineRenderedProps = vi.hoisted(() => ({
  values: [] as Array<Record<string, unknown>>,
}));

vi.mock("../../src/renderer/src/components/Composer", async () => {
  const { memo } = await import("react");
  const { StatusSurface } = await import("../../src/renderer/src/components/status-surface/StatusSurface");
  return {
    Composer: memo(function MockComposer({
      onSend,
      onCompact,
      onCompactAndSend,
      running,
      promptHistory,
      onStop,
    }: {
      onSend(
        content: string,
        attachments: [],
      ): Promise<TranscriptMessageSendAcceptance | null | void>;
      onCompact?: (instruction?: string) => Promise<unknown>;
      onCompactAndSend?: (content: string, attachments: []) => Promise<unknown>;
      running: boolean;
      promptHistory?: readonly { id: string; content: string }[];
      onStop: () => Promise<void>;
    }): React.JSX.Element {
      composerRenderCount.value += 1;
      composerHistoryProjection.value = [...(promptHistory ?? [])];
      return (
        <>
          <span data-testid="composer-running-state">
            {running ? "running" : "settled"}
          </span>
          <button
            type="button"
            onClick={() => {
              void onSend("Materialize this draft", []).then((result) => {
                composerSendResult.value = result;
              });
            }}
          >
            Send materialized draft
          </button>
          <button type="button" onClick={() => void onStop()}>
            Stop from composer mock
          </button>
          <StatusSurface />
          <section aria-label="Message composer">
            <textarea aria-label="Message" />
          </section>
          {onCompact && (
            <button
              type="button"
              onClick={() => void onCompact("keep the API decisions").catch(() => undefined)}
            >
              Compact from composer mock
            </button>
          )}
          {onCompactAndSend && (
            <button
              type="button"
              onClick={() => void onCompactAndSend("Pick up the migration", []).catch(() => undefined)}
            >
              Compact and send from composer mock
            </button>
          )}
        </>
      );
    }),
  };
});

vi.mock("../../src/renderer/src/components/ResponseTimeline", async () => {
  const { useEffect } = await import("react");
  return {
    ResponseTimeline: (props: {
      conversationId: string;
      turns: AgentTurn[];
      turnAnchorId: string | null;
      inputRequests: AgentInputRequest[];
      detailLoading?: boolean;
      compactingSince?: string | null;
      compactingTrigger?: string | null;
      onFinalAnswerAutoScroll?: (event: FinalAnswerAutoScrollEvent) => void;
      onReaderNavigationIntent?: () => void;
      onTurnAnchorSettled?: (turnId: string) => void;
      onStop: () => void;
    }) => {
      const {
        conversationId,
        turns,
        turnAnchorId,
        inputRequests,
        detailLoading,
        compactingSince,
        compactingTrigger,
        onFinalAnswerAutoScroll,
        onReaderNavigationIntent,
        onTurnAnchorSettled,
        onStop,
      } = props;
      timelineRenderedProps.values.push(props);
      useEffect(() => {
        timelineLifecycle.mounts += 1;
        return () => {
          timelineLifecycle.unmounts += 1;
        };
      }, []);
      if (onFinalAnswerAutoScroll) {
        timelineCallbacks.set(conversationId, onFinalAnswerAutoScroll);
      }
      return (
        <>
          <div data-testid="turn-anchor-projection">{turnAnchorId ?? "none"}</div>
          <button type="button" onClick={onReaderNavigationIntent}>
            Navigate response timeline
          </button>
          <button type="button" onClick={onStop}>Stop from timeline mock</button>
          {turnAnchorId && (
            <button
              type="button"
              onClick={() => onTurnAnchorSettled?.(turnAnchorId)}
            >
              Settle projected turn anchor
            </button>
          )}
          <div data-testid="timeline-detail-loading">
            {detailLoading ? "loading" : "ready"}
          </div>
          <div data-testid="timeline-compacting">{compactingSince ?? "none"}</div>
          <div data-testid="timeline-compacting-trigger">{compactingTrigger ?? "none"}</div>
          <div data-testid="timeline-turn-projection">
            {turns.map((turn) => (
              `${turn.conversationId}:${turn.id}:${turn.status}`
            )).join(",") || "none"}
          </div>
          {inputRequests.map((request) => (
            <section id={`agent-input-request-${request.id}`} key={request.id}>
              <input aria-label={request.questions[0]?.question} />
            </section>
          ))}
        </>
      );
    },
  };
});

const project: Project = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Anchor project",
  path: "/anchor-project",
  normalizedPath: "/anchor-project",
  repositoryIdentity: null,
  repositoryRoot: null,
  repositoryRelativePath: ".",
  groupingMode: null,
  gitRepositoryLimit: 64,
  color: "#5555ff",
  status: "ready",
  createdAt: "2026-08-02T10:00:00.000Z",
  updatedAt: "2026-08-02T10:00:00.000Z",
};

function conversation(
  id: string,
  providerId: Conversation["providerId"] = "codex",
  reasoningEffort = "medium",
): Conversation {
  return {
    id,
    projectId: project.id,
    title: id,
    providerId,
    modelSelection: providerNativeModelSelection({
      providerId,
      modelId: "provider-default",
      reasoningEffort,
    }),
    continuationIdentity: null,
    model: "",
    reasoningEffort,
    interactionMode: "build",
    accessMode: "supervised",
    status: "idle",
    attentionKind: null,
    branch: "main",
    worktreePath: null,
    providerSessionId: null,
    archivedAt: null,
    settledAt: null,
    completedAt: null,
    lastViewedAt: null,
    createdAt: "2026-08-02T10:00:00.000Z",
    updatedAt: "2026-08-02T10:00:00.000Z",
  };
}

function agentTurn(
  activeConversation: Conversation,
  status: "running" | "completed",
): AgentTurn {
  const completed = status === "completed";
  return {
    id: `${activeConversation.id}-turn`,
    conversationId: activeConversation.id,
    runId: `${activeConversation.id}-run`,
    userMessageId: `${activeConversation.id}-request`,
    terminalAssistantMessageId: completed
      ? `${activeConversation.id}-answer`
      : null,
    providerId: activeConversation.providerId,
    modelSelection: activeConversation.modelSelection,
    continuationIdentity: {
      harnessId: activeConversation.modelSelection.harnessId,
      backendProfileId: activeConversation.modelSelection.backendProfileId,
      backendConfigurationRevision:
        activeConversation.modelSelection.backendConfigurationRevision,
      endpointIdentity: null,
      modelIdentity: activeConversation.modelSelection.modelId,
    },
    harnessId: activeConversation.modelSelection.harnessId,
    backendProfileId: activeConversation.modelSelection.backendProfileId,
    model: activeConversation.modelSelection.modelId,
    modelAlias: activeConversation.modelSelection.alias,
    reasoningEffort: activeConversation.reasoningEffort,
    interactionMode: activeConversation.interactionMode,
    accessMode: activeConversation.accessMode,
    providerSessionBefore: null,
    providerSessionAfter: null,
    requestedAt: "2026-08-02T10:00:00.000Z",
    startedAt: "2026-08-02T10:00:00.000Z",
    completedAt: completed ? "2026-08-02T10:00:02.000Z" : null,
    status,
    terminalReason: completed ? "provider-completed" : null,
    checkpointId: null,
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: 1,
    association: "authoritative",
    createdAt: "2026-08-02T10:00:00.000Z",
    updatedAt: completed
      ? "2026-08-02T10:00:02.000Z"
      : "2026-08-02T10:00:01.000Z",
  };
}

function workspaceProps(
  activeConversation: Conversation,
  onSendMessage: ComponentProps<typeof ChatWorkspace>["onSendMessage"],
): ComponentProps<typeof ChatWorkspace> {
  return {
    project,
    conversation: activeConversation,
    latestTurnSummary: null,
    turns: [],
    messages: [],
    activities: [],
    subagents: [],
    reasonings: [],
    plans: [],
    checkpoints: [],
    turnGitArtifacts: [],
    usage: null,
    skills: [],
    skillsCapability: null,
    skillsLoading: false,
    skillsError: null,
    approvals: [],
    inputRequests: [],
    providers: [],
    backendProfiles: [],
    maintenanceStatus: null,
    maintenanceOperation: null,
    actions: [],
    mentionResults: [],
    showTimestamps: false,
    showThinking: false,
    usageDisplayMode: "compact",
    responseDensity: "default",
    defaultCodeWrap: false,
    autoCollapseWorkLog: true,
    showChangedFileSummaries: false,
    autoScrollToFinalAnswer: true,
    loading: false,
    sending: false,
    onAddProject: () => undefined,
    onCreateConversation: () => undefined,
    onSendMessage,
    onListSkills: async () => undefined,
    onRespondToApproval: async () => undefined,
    onRespondToInput: async () => undefined,
    onUpdateConversation: async () => undefined,
    onChooseAttachments: async () => null,
    onImportAttachments: async () => null,
    onReleaseAttachment: async () => undefined,
    onRunAction: () => undefined,
    onMentionQuery: () => undefined,
    onConnectProvider: () => undefined,
    onRefreshProvider: () => undefined,
    onOpenProviderSetup: () => undefined,
    onOpenBackendSetup: () => undefined,
    onOpenResume: () => undefined,
    onProbeBackendProfile: async () => undefined,
    onRefreshProviderMaintenance: async () => undefined,
    onUpdateProvider: async () => undefined,
    onCancelProviderUpdate: async () => undefined,
    onOpenProviderUpdateInstructions: () => undefined,
    onUsageDisplayModeChange: () => undefined,
    onStop: async () => undefined,
    onRevertCheckpoint: () => undefined,
    onOpenTurnDiff: () => undefined,
    onCompareTurnArtifacts: () => undefined,
    onOpenTurnFile: () => undefined,
  };
}

beforeEach(() => {
  timelineLifecycle.mounts = 0;
  timelineLifecycle.unmounts = 0;
  composerSendResult.value = undefined;
  composerHistoryProjection.value = [];
  timelineRenderedProps.values = [];
});

afterEach(() => {
  timelineCallbacks.clear();
  vi.restoreAllMocks();
});

describe("draft turn anchoring", () => {
  it("loads an available maintenance notice and keeps its dismissal working", async () => {
    const props = workspaceProps(conversation("maintenance-notice"), async () => null);
    const view = render(<ChatWorkspace {...props} />);
    expect(screen.queryByText("codex update available")).not.toBeInTheDocument();

    view.rerender(<ChatWorkspace {...props} maintenanceStatus={{
      providerId: "codex",
      installedVersion: "1.0.0",
      latestVersion: "2.0.0",
      versionStatus: "update-available",
      freshness: "fresh",
      checkedAt: "2030-01-01T00:00:00.000Z",
      installMethod: "npm-global",
      updateAvailability: "available",
      updateLabel: null,
      instructionsUrl: "https://example.test/update",
      message: null,
      manualCommand: null,
    }} />);

    const title = await screen.findByText("codex update available", { selector: ".status-title" });
    const notice = title.closest<HTMLElement>(".status-item")!;
    expect(notice).toHaveAttribute("data-status-kind", "notice");
    expect(notice.closest("[data-status-surface]")!.nextElementSibling).toBe(screen.getByRole("region", { name: "Message composer" }));
    expect(notice.querySelector(".status-detail")).toHaveTextContent("Installed 1.0.0 · Latest 2.0.0");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss codex update notice" }));
    expect(screen.queryByText("codex update available")).not.toBeInTheDocument();
  });

  it("projects owned prompts, arms exact-turn restoration once and forwards a repeated Stop from the other surface", async () => {
    const activeConversation = {
      ...conversation("conversation-stop-restore"),
      status: "running" as const,
    };
    const activeTurn = agentTurn(activeConversation, "running");
    const messages: ChatMessage[] = [
      {
        id: activeTurn.userMessageId,
        conversationId: activeConversation.id,
        turnId: activeTurn.id,
        role: "user",
        content: "Restore this exact request",
        attachments: [],
        createdAt: "2026-08-02T10:00:00.000Z",
      },
      {
        id: "assistant-answer",
        conversationId: activeConversation.id,
        turnId: activeTurn.id,
        role: "assistant",
        content: "Not prompt history",
        attachments: [],
        createdAt: "2026-08-02T10:00:01.000Z",
      },
      {
        id: "foreign-user-message",
        conversationId: "another-conversation",
        turnId: "foreign-turn",
        role: "user",
        content: "Never leak this prompt",
        attachments: [],
        createdAt: "2026-08-02T10:00:02.000Z",
      },
    ];
    const onStop = vi.fn(async () => undefined);
    const restoreEvents: ComposerStopRestoreDetail[] = [];
    const captureRestore = (event: Event): void => {
      restoreEvents.push(
        (event as CustomEvent<ComposerStopRestoreDetail>).detail,
      );
    };
    window.addEventListener(COMPOSER_STOP_RESTORE_EVENT, captureRestore);
    const view = render(<ChatWorkspace
      {...workspaceProps(activeConversation, async () => null)}
      turns={[activeTurn]}
      messages={messages}
      onStop={onStop}
    />);

    expect(composerHistoryProjection.value).toEqual([{
      id: activeTurn.userMessageId,
      content: "Restore this exact request",
    }]);
    fireEvent.click(screen.getByRole("button", {
      name: "Stop from composer mock",
    }));
    fireEvent.click(await screen.findByRole("button", {
      name: "Stop from timeline mock",
    }));
    await waitFor(() => expect(onStop).toHaveBeenCalledTimes(2));
    expect(restoreEvents).toHaveLength(1);
    expect(restoreEvents.map(({ phase, conversationId, turnId, messageId, text }) => ({
      phase, conversationId, turnId, messageId, text,
    }))).toEqual([{
      phase: "start",
      conversationId: activeConversation.id,
      turnId: activeTurn.id,
      messageId: activeTurn.userMessageId,
      text: "Restore this exact request",
    }]);

    restoreEvents.length = 0;
    onStop.mockClear();
    view.rerender(<ChatWorkspace
      {...workspaceProps(activeConversation, async () => null)}
      latestTurnSummary={{
        id: "turn-detail-not-loaded",
        runId: "run-detail-not-loaded",
        status: "running",
        providerId: activeTurn.providerId,
        harnessId: activeTurn.harnessId,
        backendProfileId: activeTurn.backendProfileId,
        modelSelection: activeTurn.modelSelection,
        continuationIdentity: activeTurn.continuationIdentity,
        model: activeTurn.model,
        reasoningEffort: activeTurn.reasoningEffort,
        requestedAt: activeTurn.requestedAt,
        startedAt: activeTurn.startedAt,
        completedAt: null,
        terminalReason: null,
        updatedAt: activeTurn.updatedAt,
      }}
      turns={[activeTurn]}
      messages={messages}
      onStop={onStop}
    />);
    fireEvent.click(screen.getByRole("button", {
      name: "Stop from composer mock",
    }));
    await waitFor(() => expect(onStop).toHaveBeenCalledOnce());
    expect(restoreEvents).toEqual([]);
    window.removeEventListener(COMPOSER_STOP_RESTORE_EVENT, captureRestore);
  });

  it("returns focus to the composer after Stop in the turn header is accepted", async () => {
    const activeConversation = conversation("conversation-stop-focus");
    const stopped = deferred<void>();
    render(<ChatWorkspace
      {...workspaceProps(activeConversation, async () => null)}
      turns={[agentTurn(activeConversation, "running")]}
      onStop={() => stopped.promise}
    />);
    const stop = await screen.findByRole("button", { name: "Stop from timeline mock" });
    stop.focus();
    fireEvent.click(stop);
    expect(stop).toHaveFocus();

    await act(async () => stopped.resolve());

    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
  });

  it("leaves focus where it is when Stop in the turn header fails", async () => {
    const activeConversation = conversation("conversation-stop-focus-failure");
    const stopped = deferred<void>();
    render(<ChatWorkspace
      {...workspaceProps(activeConversation, async () => null)}
      turns={[agentTurn(activeConversation, "running")]}
      onStop={() => stopped.promise}
    />);
    const stop = await screen.findByRole("button", { name: "Stop from timeline mock" });
    stop.focus();
    fireEvent.click(stop);

    await act(async () => stopped.reject(new Error("Stop failed.")));

    expect(stop).toHaveFocus();
  });

  it("keeps queued messages after the last turn, and keeps them in the composer on an empty chat", () => {
    const activeConversation = conversation("conversation-queue-slot");
    const view = render(<ChatWorkspace
      {...workspaceProps(activeConversation, async () => null)}
      turns={[agentTurn(activeConversation, "running")]}
    />);
    const timeline = document.querySelector(".response-timeline")!;
    const slot = timeline.querySelector(":scope > .timeline-queue-slot");
    expect(slot).not.toBeNull();
    expect(timeline.lastElementChild).toBe(slot);
    view.rerender(<ChatWorkspace {...workspaceProps(conversation("conversation-empty-queue"), async () => null)} />);
    expect(document.querySelector(".timeline-queue-slot")).toBeNull();
  });

  it("uses a restrained project-aware prompt for an empty chat", () => {
    const view = render(
      <ChatWorkspace
        {...workspaceProps(conversation("conversation-empty"), async () => null)}
      />,
    );

    expect(screen.getByRole("heading", {
      name: "What should we build in Anchor project?",
      level: 3,
    })).toBeVisible();

    view.rerender(
      <ChatWorkspace
        {...workspaceProps(conversation("conversation-empty"), async () => null)}
        project={{ ...project, name: "  " }}
      />,
    );
    expect(screen.getByRole("heading", {
      name: "What should we build in this project?",
      level: 3,
    })).toBeVisible();
  });

  it("offers one project switcher on a new chat, in the heading, and keeps the composer free of it", () => {
    const onChange = vi.fn();
    const other = { ...project, id: "other-project", name: "Other project" };
    const picker = { projects: [project, other], selectedProject: project, disabled: false, onChange };
    render(
      <ChatWorkspace
        {...workspaceProps(conversation("conversation-new-chat"), async () => null)}
        newChatProjectPicker={picker}
      />,
    );

    const heading = screen.getByRole("heading", { name: "What should we build in Anchor project?", level: 3 });
    const switcher = within(heading).getByRole("button", { name: "Switch project, Anchor project" });
    expect(screen.queryByRole("button", { name: "Project" })).toBeNull();
    expect(document.querySelector(".composer-project-picker")).toBeNull();
    fireEvent.keyDown(switcher, { key: "ArrowDown" });
    const dialog = screen.getByRole("dialog", { name: "Choose project" });
    fireEvent.click(within(dialog).getByRole("option", { name: /Other project/u }));
    expect(onChange).toHaveBeenCalledWith(other);
  });

  it("keeps keyboard focus through loading earlier messages and after the last page", async () => {
    const loadOlder = vi.fn();
    const props = workspaceProps(conversation("conversation-history-focus"), async () => null);
    const history = { hasOlder: true, loading: false, error: null, loadOlder, online: true };
    const view = render(<ChatWorkspace {...props} history={history} />);
    const earlier = screen.getByRole("button", { name: "Load earlier messages" });
    earlier.focus();
    fireEvent.click(earlier);
    expect(loadOlder).toHaveBeenCalledOnce();

    view.rerender(<ChatWorkspace {...props} history={{ ...history, loading: true }} />);
    const loading = screen.getByRole("button", { name: "Loading earlier messages…" });
    expect(loading).toBe(earlier);
    expect(loading).toHaveAttribute("aria-disabled", "true");
    expect(loading).not.toBeDisabled();
    expect(loading).toHaveFocus();
    fireEvent.click(loading);
    expect(loadOlder).toHaveBeenCalledOnce();

    view.rerender(<ChatWorkspace {...props} history={history} />);
    expect(earlier).toHaveFocus();
    view.rerender(<ChatWorkspace {...props} history={{ ...history, hasOlder: false }} />);
    expect(screen.queryByRole("button", { name: /earlier messages/u })).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("Thread transcript")).toHaveFocus());
  });

  it("loads earlier messages when the reader scrolls up near the top, not on programmatic scrolls", () => {
    const loadOlder = vi.fn();
    const props = workspaceProps(conversation("conversation-history-near-top"), async () => null);
    render(<ChatWorkspace {...props} history={{ hasOlder: true, loading: false, error: null, loadOlder, online: true }} />);
    const transcript = screen.getByLabelText("Thread transcript");
    Object.defineProperty(transcript, "clientHeight", { configurable: true, value: 600 });
    Object.defineProperty(transcript, "scrollHeight", { configurable: true, value: 6_000 });
    const scrollTo = (top: number) => {
      transcript.scrollTop = top;
      fireEvent.scroll(transcript);
    };
    scrollTo(2_000);
    scrollTo(300);
    expect(loadOlder).not.toHaveBeenCalled();
    scrollTo(2_000);
    fireEvent.wheel(transcript, { deltaY: -400 });
    scrollTo(300);
    expect(loadOlder).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Load earlier messages" })).toBeVisible();
  });

  it("marks Load earlier messages unavailable while offline and restores it when online", () => {
    const loadOlder = vi.fn();
    const props = workspaceProps(conversation("conversation-history-offline"), async () => null);
    const history = { hasOlder: true, loading: false, error: null, loadOlder, online: false };
    const view = render(<ChatWorkspace {...props} history={history} />);
    const earlier = screen.getByRole("button", { name: "Load earlier messages" });
    earlier.focus();
    expect(earlier).toHaveAttribute("aria-disabled", "true");
    expect(earlier).not.toBeDisabled();
    expect(earlier).toHaveAccessibleDescription("Earlier messages are unavailable while the local service is offline.");
    fireEvent.click(earlier);
    fireEvent.keyDown(earlier, { key: "Enter" });
    expect(loadOlder).not.toHaveBeenCalled();
    expect(earlier).toHaveFocus();

    view.rerender(<ChatWorkspace {...props} history={{ ...history, online: true }} />);
    expect(screen.getByRole("button", { name: "Load earlier messages" })).toBe(earlier);
    expect(earlier).not.toHaveAttribute("aria-disabled");
    expect(earlier).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByText("Earlier messages are unavailable while the local service is offline.")).toBeNull();
    expect(earlier).toHaveFocus();
    fireEvent.click(earlier);
    expect(loadOlder).toHaveBeenCalledOnce();
  });

  it("keeps the timeline mounted behind an owner-correct detail-loading boundary", async () => {
    HTMLElement.prototype.scrollTo = vi.fn();
    const first = conversation("conversation-loading-first");
    const second = conversation("conversation-loading-second");
    const firstTurn = agentTurn(first, "completed");
    const secondTurn = agentTurn(second, "completed");
    const view = render(
      <ChatWorkspace
        {...workspaceProps(first, async () => null)}
        turns={[firstTurn]}
      />,
    );

    expect(await screen.findByTestId("timeline-turn-projection"))
      .toHaveTextContent(`${first.id}:${firstTurn.id}:completed`);
    expect(timelineLifecycle).toEqual({ mounts: 1, unmounts: 0 });

    view.rerender(
      <ChatWorkspace
        {...workspaceProps(second, async () => null)}
        turns={[firstTurn]}
        loading
        detailLoading
      />,
    );

    expect(screen.getByRole("status", { name: "Loading conversation" }))
      .toBeVisible();
    expect(screen.getByTestId("timeline-detail-loading"))
      .toHaveTextContent("loading");
    expect(screen.getByTestId("timeline-turn-projection"))
      .toHaveTextContent("none");
    expect(screen.getByTestId("timeline-turn-projection"))
      .not.toHaveTextContent(first.id);
    expect(timelineLifecycle).toEqual({ mounts: 1, unmounts: 0 });

    view.rerender(
      <ChatWorkspace
        {...workspaceProps(second, async () => null)}
        turns={[secondTurn]}
      />,
    );

    expect(screen.getByTestId("timeline-detail-loading"))
      .toHaveTextContent("ready");
    expect(screen.getByTestId("timeline-turn-projection"))
      .toHaveTextContent(`${second.id}:${secondTurn.id}:completed`);
    expect(timelineLifecycle).toEqual({ mounts: 1, unmounts: 0 });
  });

  it("preserves a running timeline subscription while detail reloads", async () => {
    HTMLElement.prototype.scrollTo = vi.fn();
    const activeConversation = conversation("conversation-live-hydration");
    const runningTurn = agentTurn(activeConversation, "running");
    const settledTurn = agentTurn(activeConversation, "completed");
    const props = workspaceProps(activeConversation, async () => null);
    const view = render(<ChatWorkspace {...props} turns={[runningTurn]} />);

    expect(await screen.findByTestId("timeline-turn-projection"))
      .toHaveTextContent(`${activeConversation.id}:${runningTurn.id}:running`);
    view.rerender(
      <ChatWorkspace
        {...props}
        turns={[settledTurn]}
        loading
        detailLoading
      />,
    );
    expect(screen.getByTestId("timeline-turn-projection"))
      .toHaveTextContent(`${activeConversation.id}:${settledTurn.id}:completed`);
    expect(timelineLifecycle).toEqual({ mounts: 1, unmounts: 0 });

    view.rerender(<ChatWorkspace {...props} turns={[settledTurn]} />);
    expect(screen.getByTestId("timeline-turn-projection"))
      .toHaveTextContent(`${activeConversation.id}:${settledTurn.id}:completed`);
    expect(timelineLifecycle).toEqual({ mounts: 1, unmounts: 0 });
  });

  it("shows its own in-flight compaction in the timeline until the request settles", async () => {
    const pending: Array<{
      resolve: (value: { message: string; instructionForwarded: boolean }) => void;
      reject: (error: Error) => void;
    }> = [];
    const onCompactConversation = vi.fn(() => new Promise<{
      message: string;
      instructionForwarded: boolean;
    }>((resolve, reject) => pending.push({ resolve, reject })));
    const first = conversation("conversation-compacting");
    const view = render(
      <ChatWorkspace
        {...workspaceProps(first, async () => null)}
        onCompactConversation={onCompactConversation}
      />,
    );
    const compacting = await screen.findByTestId("timeline-compacting");
    expect(compacting).toHaveTextContent("none");

    fireEvent.click(screen.getByRole("button", { name: "Compact from composer mock" }));
    expect(onCompactConversation).toHaveBeenCalledWith("keep the API decisions");
    const since = compacting.textContent ?? "";
    expect(Number.isFinite(Date.parse(since))).toBe(true);

    view.rerender(
      <ChatWorkspace
        {...workspaceProps(conversation("conversation-elsewhere"), async () => null)}
        onCompactConversation={onCompactConversation}
      />,
    );
    expect(screen.getByTestId("timeline-compacting")).toHaveTextContent("none");
    view.rerender(
      <ChatWorkspace
        {...workspaceProps(first, async () => null)}
        onCompactConversation={onCompactConversation}
      />,
    );
    expect(screen.getByTestId("timeline-compacting")).toHaveTextContent(since);

    await act(async () => {
      pending[0]!.resolve({ message: "Compacted.", instructionForwarded: true });
    });
    expect(screen.getByTestId("timeline-compacting")).toHaveTextContent("none");

    fireEvent.click(screen.getByRole("button", { name: "Compact from composer mock" }));
    expect(screen.getByTestId("timeline-compacting")).not.toHaveTextContent("none");
    await act(async () => {
      pending[1]!.reject(new Error("Provider not ready for compaction."));
    });
    expect(screen.getByTestId("timeline-compacting")).toHaveTextContent("none");
  });

  it("shows compact and send in the timeline and follows the turn it starts", async () => {
    const pending = deferred<ConversationCompactAndSendResult>();
    const onCompactAndSendMessage = vi.fn(() => pending.promise);
    const current = conversation("conversation-returning");
    render(
      <ChatWorkspace
        {...workspaceProps(current, async () => null)}
        onCompactAndSendMessage={onCompactAndSendMessage}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Compact and send from composer mock" }));
    expect(onCompactAndSendMessage).toHaveBeenCalledWith("Pick up the migration", [], undefined);
    expect(Number.isFinite(Date.parse(screen.getByTestId("timeline-compacting").textContent ?? ""))).toBe(true);
    expect(screen.getByTestId("timeline-compacting-trigger")).toHaveTextContent("on-return");

    await act(async () => {
      pending.resolve({
        kind: "conversation.compact-and-send",
        outcome: "sent",
        conversationId: current.id,
        turnId: "turn-after-compaction",
        userMessageId: "message-after-compaction",
        disposition: "new-turn",
        compaction: { providerId: "claude", beforeTokens: 252_000, afterTokens: 18_300, instructionForwarded: false, trigger: "on-return" },
      });
      await pending.promise;
    });
    expect(screen.getByTestId("timeline-compacting")).toHaveTextContent("none");
    await waitFor(() => expect(screen.getByTestId("turn-anchor-projection")).toHaveTextContent("turn-after-compaction"));
  });

  it("shows a compaction the chat reports from another window", async () => {
    const startedAt = "2026-10-25T10:20:00.000Z";
    render(
      <ChatWorkspace
        {...workspaceProps(conversation("conversation-elsewhere-compacting"), async () => null)}
        compaction={{ state: "compacting", trigger: "on-return", startedAt }}
      />,
    );
    expect(await screen.findByTestId("timeline-compacting")).toHaveTextContent(startedAt);
    expect(screen.getByTestId("timeline-compacting-trigger")).toHaveTextContent("on-return");
  });

  it("keeps each conversation's in-flight compaction when another chat compacts meanwhile", async () => {
    const pending: Array<(value: { message: string; instructionForwarded: boolean }) => void> = [];
    const onCompactConversation = vi.fn(() => new Promise<{
      message: string;
      instructionForwarded: boolean;
    }>((resolve) => pending.push(resolve)));
    const first = conversation("conversation-compacting-a");
    const second = conversation("conversation-compacting-b");
    const view = render(
      <ChatWorkspace {...workspaceProps(first, async () => null)} onCompactConversation={onCompactConversation} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Compact from composer mock" }));
    const firstSince = screen.getByTestId("timeline-compacting").textContent ?? "";
    expect(Number.isFinite(Date.parse(firstSince))).toBe(true);

    view.rerender(
      <ChatWorkspace {...workspaceProps(second, async () => null)} onCompactConversation={onCompactConversation} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Compact from composer mock" }));
    expect(screen.getByTestId("timeline-compacting")).not.toHaveTextContent("none");
    await act(async () => {
      pending[1]!({ message: "Compacted.", instructionForwarded: true });
    });
    expect(screen.getByTestId("timeline-compacting")).toHaveTextContent("none");

    view.rerender(
      <ChatWorkspace {...workspaceProps(first, async () => null)} onCompactConversation={onCompactConversation} />,
    );
    expect(screen.getByTestId("timeline-compacting")).toHaveTextContent(firstSince);
    await act(async () => {
      pending[0]!({ message: "Compacted.", instructionForwarded: true });
    });
    expect(screen.getByTestId("timeline-compacting")).toHaveTextContent("none");
  });

  it("removes the composer running state with a projected terminal shell", () => {
    const activeConversation = {
      ...conversation("conversation-terminal-projection"),
      status: "running" as const,
    };
    const settledConversation = {
      ...activeConversation,
      status: "completed" as const,
    };
    const view = render(
      <ChatWorkspace
        {...workspaceProps(activeConversation, async () => null)}
        turns={[agentTurn(activeConversation, "running")]}
      />,
    );

    expect(screen.getByTestId("composer-running-state"))
      .toHaveTextContent("running");
    view.rerender(
      <ChatWorkspace
        {...workspaceProps(settledConversation, async () => null)}
        turns={[agentTurn(settledConversation, "completed")]}
      />,
    );

    expect(screen.getByTestId("composer-running-state"))
      .toHaveTextContent("settled");
  });

  it("ignores a completed-answer callback owned by the previous conversation", async () => {
    HTMLElement.prototype.scrollTo = vi.fn();
    const visible = vi.fn();
    const first = conversation("conversation-1");
    const second = conversation("conversation-2");
    const view = render(
      <ChatWorkspace
        {...workspaceProps(first, async () => null)}
        onLatestContentVisibilityChange={visible}
      />,
    );
    await screen.findByTestId("turn-anchor-projection");
    const firstCallback = timelineCallbacks.get(first.id)!;
    act(() => {
      firstCallback({
        status: "started",
        conversationId: first.id,
        answerId: "answer-1",
      });
    });

    view.rerender(
      <ChatWorkspace
        {...workspaceProps(second, async () => null)}
        onLatestContentVisibilityChange={visible}
      />,
    );
    await waitFor(() => expect(timelineCallbacks.has(second.id)).toBe(true));
    visible.mockClear();
    act(() => {
      firstCallback({
        status: "positioned",
        conversationId: first.id,
        answerId: "answer-1",
        followsLatest: false,
      });
    });

    expect(visible).not.toHaveBeenCalled();
  });

  it("keeps reading history after a completed answer's late programmatic scroll", async () => {
    const activeConversation = conversation("conversation-final-answer-scroll");
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo;
    render(
      <ChatWorkspace
        {...workspaceProps(activeConversation, async () => null)}
      />,
    );
    await screen.findByTestId("turn-anchor-projection");
    const transcript = screen.getByLabelText("Thread transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 500 },
      scrollTop: { configurable: true, writable: true, value: 400 },
    });
    const callback = timelineCallbacks.get(activeConversation.id)!;

    act(() => {
      callback({
        status: "started",
        conversationId: activeConversation.id,
        answerId: "answer-final",
      });
      callback({
        status: "positioned",
        conversationId: activeConversation.id,
        answerId: "answer-final",
        followsLatest: false,
      });
    });
    expect(await screen.findByRole("button", { name: "Jump to latest" }))
      .toBeVisible();

    vi.useFakeTimers();
    try {
      await act(async () => vi.advanceTimersByTime(1_000));
      fireEvent.scroll(transcript);

      expect(screen.getByRole("button", { name: "Jump to latest" }))
        .toBeVisible();

      fireEvent.wheel(transcript);
      fireEvent.scroll(transcript);

      expect(screen.queryByRole("button", { name: "Jump to latest" }))
        .not.toBeInTheDocument();
    } finally {
      await act(async () => vi.runOnlyPendingTimers());
      vi.useRealTimers();
    }
  });

  it("does not re-render the timeline for each scroll event while reading history", async () => {
    const activeConversation = conversation("conversation-reading-scroll-renders");
    HTMLElement.prototype.scrollTo = vi.fn();
    render(
      <ChatWorkspace
        {...workspaceProps(activeConversation, async () => null)}
      />,
    );
    await screen.findByTestId("turn-anchor-projection");
    const transcript = screen.getByLabelText("Thread transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 5_000 },
      scrollTop: { configurable: true, writable: true, value: 2_000 },
    });
    fireEvent.wheel(transcript);
    fireEvent.scroll(transcript);
    expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    const rendersInHistory = timelineRenderedProps.values.length;

    for (let step = 1; step <= 5; step += 1) {
      transcript.scrollTop = 2_000 - step * 40;
      fireEvent.scroll(transcript);
    }

    expect(timelineRenderedProps.values.length).toBe(rendersInHistory);
    expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  });

  it("tells the timeline when the reader returns to the latest content", async () => {
    const activeConversation = conversation("conversation-reading-returns-latest");
    HTMLElement.prototype.scrollTo = vi.fn();
    render(
      <ChatWorkspace
        {...workspaceProps(activeConversation, async () => null)}
      />,
    );
    await screen.findByTestId("turn-anchor-projection");
    expect(timelineRenderedProps.values.at(-1)).toMatchObject({ followsLatest: true });
    const transcript = screen.getByLabelText("Thread transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 5_000 },
      scrollTop: { configurable: true, writable: true, value: 2_000 },
    });
    fireEvent.wheel(transcript);
    fireEvent.scroll(transcript);
    expect(timelineRenderedProps.values.at(-1)).toMatchObject({ followsLatest: false });

    fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));

    expect(timelineRenderedProps.values.at(-1)).toMatchObject({ followsLatest: true });
    expect(screen.queryByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();
  });

  it("leaves follow mode for an upward scroll that arrives before Jump to latest re-renders", async () => {
    const activeConversation = conversation("conversation-jump-then-scroll");
    HTMLElement.prototype.scrollTo = vi.fn();
    render(
      <ChatWorkspace
        {...workspaceProps(activeConversation, async () => null)}
      />,
    );
    await screen.findByTestId("turn-anchor-projection");
    const transcript = screen.getByLabelText("Thread transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 5_000 },
      scrollTop: { configurable: true, writable: true, value: 2_000 },
    });
    fireEvent.wheel(transcript);
    fireEvent.scroll(transcript);
    const jump = screen.getByRole("button", { name: "Jump to latest" });

    act(() => {
      jump.click();
      transcript.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
      transcript.dispatchEvent(new Event("scroll", { bubbles: true }));
    });

    expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    expect(timelineRenderedProps.values.at(-1)).toMatchObject({ followsLatest: false });
  });

  it("keeps following new content after a final answer settles at the latest message", async () => {
    const activeConversation = conversation("conversation-final-answer-already-following");
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo;
    const props = workspaceProps(activeConversation, async () => null);
    const view = render(<ChatWorkspace {...props} messages={[]} />);
    await screen.findByTestId("turn-anchor-projection");
    const callback = timelineCallbacks.get(activeConversation.id)!;

    act(() => {
      callback({
        status: "started",
        conversationId: activeConversation.id,
        answerId: "answer-following",
      });
      callback({
        status: "positioned",
        conversationId: activeConversation.id,
        answerId: "answer-following",
        followsLatest: true,
      });
    });
    expect(screen.queryByRole("button", { name: "Jump to latest" }))
      .not.toBeInTheDocument();
    scrollTo.mockClear();

    const lateMessage: ChatMessage = {
      id: "final-answer-following-late-message",
      conversationId: activeConversation.id,
      turnId: null,
      role: "assistant",
      content: "New content after the settled answer.",
      attachments: [],
      createdAt: "2026-08-02T10:00:03.000Z",
    };
    view.rerender(<ChatWorkspace {...props} messages={[lateMessage]} />);

    await waitFor(() => expect(scrollTo).toHaveBeenCalled());
  });

  it("yields an awaited turn to explicit response timeline navigation", async () => {
    const activeConversation = conversation("conversation-explicit-timeline-navigation");
    const acceptance: TranscriptMessageSendAcceptance = {
      kind: "message.accepted",
      conversationId: activeConversation.id,
      turnId: "turn-explicit-navigation",
      userMessageId: "message-explicit-navigation",
      disposition: "new-turn",
    };
    HTMLElement.prototype.scrollTo = vi.fn();
    render(
      <ChatWorkspace
        {...workspaceProps(activeConversation, async () => acceptance)}
      />,
    );
    await screen.findByTestId("turn-anchor-projection");
    fireEvent.click(screen.getByRole("button", { name: "Send materialized draft" }));
    await waitFor(() => expect(screen.getByTestId("turn-anchor-projection"))
      .toHaveTextContent(acceptance.turnId));

    const transcript = screen.getByLabelText("Thread transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 500 },
      scrollTop: { configurable: true, writable: true, value: 200 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Navigate response timeline" }));

    expect(await screen.findByRole("button", { name: "Jump to latest" }))
      .toBeVisible();
  });

  it("does not reclaim an exact timeline jump after its intent guard expires", async () => {
    const activeConversation = conversation("conversation-durable-timeline-navigation");
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo;
    const props = workspaceProps(activeConversation, async () => null);
    const view = render(<ChatWorkspace {...props} messages={[]} />);
    await screen.findByTestId("turn-anchor-projection");
    scrollTo.mockClear();

    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", {
        name: "Navigate response timeline",
      }));
      expect(screen.getByRole("button", { name: "Jump to latest" }))
        .toBeVisible();
      await act(async () => vi.advanceTimersByTime(1_000));

      const lateMessage: ChatMessage = {
        id: "timeline-navigation-late-message",
        conversationId: activeConversation.id,
        turnId: null,
        role: "assistant",
        content: "A delayed measurement must not return to the active turn.",
        attachments: [],
        createdAt: "2026-08-02T10:00:03.000Z",
      };
      view.rerender(<ChatWorkspace {...props} messages={[lateMessage]} />);
      await act(async () => undefined);

      expect(scrollTo).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Jump to latest" }))
        .toBeVisible();
    } finally {
      await act(async () => vi.runOnlyPendingTimers());
      vi.useRealTimers();
    }
  });

  it("yields a followed turn to explicit response timeline navigation", async () => {
    const activeConversation = conversation("conversation-followed-timeline-navigation");
    const acceptance: TranscriptMessageSendAcceptance = {
      kind: "message.accepted",
      conversationId: activeConversation.id,
      turnId: "turn-followed-navigation",
      userMessageId: "message-followed-navigation",
      disposition: "new-turn",
    };
    HTMLElement.prototype.scrollTo = vi.fn();
    render(
      <ChatWorkspace
        {...workspaceProps(activeConversation, async () => acceptance)}
      />,
    );
    await screen.findByTestId("turn-anchor-projection");
    fireEvent.click(screen.getByRole("button", { name: "Send materialized draft" }));
    await waitFor(() => expect(screen.getByTestId("turn-anchor-projection"))
      .toHaveTextContent(acceptance.turnId));
    fireEvent.click(screen.getByRole("button", { name: "Settle projected turn anchor" }));
    expect(screen.getByTestId("turn-anchor-projection")).toHaveTextContent("none");

    const transcript = screen.getByLabelText("Thread transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 500 },
      scrollTop: { configurable: true, writable: true, value: 200 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Navigate response timeline" }));
    fireEvent.scroll(transcript);

    expect(await screen.findByRole("button", { name: "Jump to latest" }))
      .toBeVisible();
  });

  it("drops a queued content-follow frame after the final answer is positioned", async () => {
    const activeConversation = conversation("conversation-stale-follow-frame");
    const scheduled = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const frameId = ++nextFrameId;
      scheduled.set(frameId, callback);
      return frameId;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frameId) => {
      scheduled.delete(frameId);
    });
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo;
    const props = workspaceProps(activeConversation, async () => null);
    const view = render(<ChatWorkspace {...props} streaming={streamingSource("")} />);
    await screen.findByTestId("turn-anchor-projection");
    scheduled.clear();
    scrollTo.mockClear();

    view.rerender(<ChatWorkspace {...props} streaming={streamingSource("settled answer")} />);
    expect(scheduled.size).toBeGreaterThan(0);
    const staleFrames = [...scheduled.values()];
    const callback = timelineCallbacks.get(activeConversation.id)!;
    act(() => {
      callback({
        status: "started",
        conversationId: activeConversation.id,
        answerId: "answer-final",
      });
      callback({
        status: "positioned",
        conversationId: activeConversation.id,
        answerId: "answer-final",
        followsLatest: false,
      });
    });
    expect(await screen.findByRole("button", { name: "Jump to latest" }))
      .toBeVisible();

    act(() => {
      for (const frame of staleFrames) frame(0);
    });

    expect(scrollTo).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Jump to latest" }))
      .toBeVisible();
  });

  it("hands a pending final-answer position to a newly accepted turn", async () => {
    const activeConversation = conversation("conversation-answer-to-turn");
    const acceptance: TranscriptMessageSendAcceptance = {
      kind: "message.accepted",
      conversationId: activeConversation.id,
      turnId: "turn-after-answer",
      userMessageId: "message-after-answer",
      disposition: "new-turn",
    };
    let acceptMessage!: (value: TranscriptMessageSendAcceptance) => void;
    const onSendMessage = vi.fn(() => (
      new Promise<TranscriptMessageSendAcceptance>((resolve) => {
        acceptMessage = resolve;
      })
    ));
    const scheduled = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const frameId = ++nextFrameId;
      scheduled.set(frameId, callback);
      return frameId;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frameId) => {
      scheduled.delete(frameId);
    });
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo;
    const props = workspaceProps(activeConversation, onSendMessage);
    const view = render(<ChatWorkspace {...props} />);
    await screen.findByTestId("turn-anchor-projection");
    scheduled.clear();
    scrollTo.mockClear();

    fireEvent.click(screen.getByRole("button", {
      name: "Send materialized draft",
    }));
    const callback = timelineCallbacks.get(activeConversation.id)!;
    await act(async () => {
      callback({
        status: "started",
        conversationId: activeConversation.id,
        answerId: "answer-before-turn",
      });
      callback({
        status: "positioned",
        conversationId: activeConversation.id,
        answerId: "answer-before-turn",
        followsLatest: false,
      });
      acceptMessage(acceptance);
      await Promise.resolve();
    });
    expect(screen.getByTestId("turn-anchor-projection"))
      .toHaveTextContent("turn-after-answer");

    fireEvent.click(screen.getByRole("button", {
      name: "Settle projected turn anchor",
    }));
    view.rerender(<ChatWorkspace {...props} streaming={streamingSource("new turn output")} />);
    const contentFrames = [...scheduled.values()];
    act(() => {
      for (const frame of contentFrames) frame(0);
    });

    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({
      behavior: "auto",
    }));
  });


  it("keeps every timeline prop referentially stable when the workspace re-renders unchanged", async () => {
    const activeConversation = conversation("conversation-stable-props");
    const activeTurn = agentTurn(activeConversation, "running");
    const request: AgentInputRequest = {
      id: "question-stable",
      providerId: "codex",
      conversationId: activeConversation.id,
      runId: activeTurn.runId,
      turnId: activeTurn.id,
      questions: [{
        id: "scope",
        header: "Scope",
        question: "Which module should change?",
        isOther: false,
        isSecret: false,
        allowMultiple: false,
        options: [],
      }],
      autoResolutionMs: null,
    };
    HTMLElement.prototype.scrollTo = vi.fn();
    const props: ComponentProps<typeof ChatWorkspace> = {
      ...workspaceProps(activeConversation, async () => null),
      turns: [activeTurn],
      inputRequests: [request],
      latestTurnSummary: {
        id: activeTurn.id,
        runId: activeTurn.runId,
        status: "running",
        providerId: activeTurn.providerId,
        harnessId: activeTurn.harnessId,
        backendProfileId: activeTurn.backendProfileId,
        modelSelection: activeTurn.modelSelection,
        continuationIdentity: activeTurn.continuationIdentity,
        model: activeTurn.model,
        reasoningEffort: activeTurn.reasoningEffort,
        requestedAt: activeTurn.requestedAt,
        startedAt: activeTurn.startedAt,
        completedAt: null,
        terminalReason: null,
        updatedAt: activeTurn.updatedAt,
      },
    };
    const view = render(<ChatWorkspace {...props} />);
    await screen.findByTestId("turn-anchor-projection");
    const before = timelineRenderedProps.values.at(-1)!;

    view.rerender(<ChatWorkspace {...props} />);
    const after = timelineRenderedProps.values.at(-1)!;

    expect(after).not.toBe(before);
    expect(after.latestTurnSummary).toEqual({
      conversationId: activeConversation.id,
      turn: props.latestTurnSummary,
    });
    expect(after.inputRequests).toEqual([request]);
    expect(Object.keys(after).filter((key) => after[key] !== before[key]))
      .toEqual([]);
  });

  it("keeps a pending provider question actionable beside the composer", async () => {
    const request: AgentInputRequest = {
      id: "question-1",
      providerId: "codex",
      conversationId: "conversation-1",
      runId: "run-1",
      turnId: "turn-1",
      questions: [{
        id: "scope",
        header: "Scope",
        question: "Which module should change?",
        isOther: false,
        isSecret: false,
        allowMultiple: false,
        options: [],
      }],
      autoResolutionMs: null,
    };
    HTMLElement.prototype.scrollTo = vi.fn();
    render(
      <ChatWorkspace
        {...workspaceProps(conversation("conversation-1"), async () => null)}
        inputRequests={[request]}
      />,
    );

    const item = await waitFor(() => {
      const shown = document.querySelector<HTMLElement>("[data-status-surface] .status-item");
      expect(shown).toHaveAttribute("data-agent-request-id", "question-1");
      expect(shown).toHaveAttribute("data-status-form", "panel");
      return shown!;
    });
    expect(item).toHaveAttribute("data-status-kind", "question");
    expect(within(item).getByRole("textbox", { name: "Your answer" })).toBeVisible();
    expect(screen.queryByText("Agent needs your answer")).toBeNull();
  });

  it("keeps secret questions and questions queued behind the active one out of the drawer, with the notice beside the composer", async () => {
    const question = (id: string, isSecret: boolean): AgentInputRequest => ({
      id,
      providerId: "codex",
      conversationId: "conversation-1",
      runId: "run-1",
      turnId: "turn-1",
      questions: [{
        id: "scope",
        header: "Scope",
        question: `Question ${id}`,
        isOther: false,
        isSecret,
        allowMultiple: false,
        options: [],
      }],
      autoResolutionMs: null,
    });
    HTMLElement.prototype.scrollTo = vi.fn();
    render(
      <ChatWorkspace
        {...workspaceProps(conversation("conversation-1"), async () => null)}
        inputRequests={[question("secret", true), question("active", false), question("queued", false)]}
      />,
    );

    const item = await waitFor(() => {
      const shown = document.querySelector<HTMLElement>("[data-status-surface] .status-item");
      expect(shown).toHaveAttribute("data-agent-request-id", "active");
      return shown!;
    });
    expect(within(item).getByRole("group", { name: "Pending items" })).toHaveTextContent("Item 1 of 2");
    fireEvent.click(within(item).getByRole("button", { name: "Next pending item" }));
    const waiting = document.querySelector<HTMLElement>("[data-status-surface] .status-item")!;
    expect(waiting).toHaveAttribute("data-agent-request-state", "pending-input");
    expect(waiting).toHaveAccessibleName("Agent needs your answer");
    expect(within(waiting).getByRole("button", { name: "Answer" })).toBeVisible();
  });

  it("projects the accepted turn after the draft becomes server-owned", async () => {
    const draft = conversation("draft-conversation");
    const persisted = conversation("conversation-1");
    const acceptance: TranscriptMessageSendAcceptance = {
      kind: "message.accepted",
      conversationId: persisted.id,
      turnId: "turn-2",
      userMessageId: "message-2",
      disposition: "new-turn",
      materializedFromConversationId: draft.id,
    };
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo;
    const onSendMessage = vi.fn(async () => acceptance);
    const view = render(
      <ChatWorkspace {...workspaceProps(draft, onSendMessage)} />,
    );

    await screen.findByTestId("turn-anchor-projection");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", {
        name: "Send materialized draft",
      }));
      await Promise.resolve();
    });
    expect(onSendMessage).toHaveBeenCalledOnce();
    expect(composerSendResult.value).toEqual(acceptance);
    expect(screen.getByTestId("turn-anchor-projection")).toHaveTextContent(
      "none",
    );

    view.rerender(
      <ChatWorkspace {...workspaceProps(persisted, onSendMessage)} />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("turn-anchor-projection")).toHaveTextContent(
        "turn-2",
      );
    });
    expect(scrollTo).toHaveBeenCalled();
  });

  it("does not carry a materialized draft anchor into an unrelated chat", async () => {
    const draft = conversation("draft-conversation");
    const persisted = conversation("conversation-1");
    const unrelated = conversation("conversation-unrelated");
    const acceptance: TranscriptMessageSendAcceptance = {
      kind: "message.accepted",
      conversationId: persisted.id,
      turnId: "turn-draft",
      userMessageId: "message-draft",
      disposition: "new-turn",
      materializedFromConversationId: draft.id,
    };
    let settleAcceptance!: (
      value: TranscriptMessageSendAcceptance,
    ) => void;
    const onSendMessage = vi.fn(() => (
      new Promise<TranscriptMessageSendAcceptance>((resolve) => {
        settleAcceptance = resolve;
      })
    ));
    const view = render(
      <ChatWorkspace {...workspaceProps(draft, onSendMessage)} />,
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", {
        name: "Send materialized draft",
      }));
    });
    expect(onSendMessage).toHaveBeenCalledOnce();

    view.rerender(
      <ChatWorkspace {...workspaceProps(unrelated, onSendMessage)} />,
    );
    await act(async () => {
      settleAcceptance(acceptance);
      await Promise.resolve();
    });
    expect(screen.getByTestId("turn-anchor-projection")).toHaveTextContent(
      "none",
    );

    view.rerender(
      <ChatWorkspace {...workspaceProps(persisted, onSendMessage)} />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("turn-anchor-projection")).toHaveTextContent(
        "none",
      );
    });
  });
});

describe("transcript following motion", () => {
  it("keeps goal controls behind the Composer streaming boundary", async () => {
    const activeConversation = conversation("conversation-goal-boundary");
    const workflow: AgentWorkflowState = {
      conversationId: activeConversation.id,
      goalCapability: {
        kind: "inertia-local",
        available: true,
        label: "Inertia local goal",
        reason: "This route uses local objective tracking.",
      },
      goals: [],
      skills: [],
      skillsCapability: {
        kind: "unavailable",
        available: false,
        label: "Skills unavailable",
        reason: "Not part of this regression.",
      },
      goalRefreshWarning: null,
      skillDiscovery: {
        truncated: false,
        warningCount: 0,
        synchronizedAt: null,
      },
      refreshedAt: "2026-08-08T10:00:00.000Z",
    };
    const props = workspaceProps(activeConversation, async () => null);
    composerRenderCount.value = 0;
    const view = render(
      <ChatWorkspace
        {...props}
        goal={{
          workflow,
          loading: false,
          busy: false,
          error: null,
          onRetry: async () => undefined,
          onSetGoal: async () => undefined,
          onClearGoal: async () => undefined,
        }}
      />,
    );
    await screen.findByTestId("turn-anchor-projection");
    const initialRenderCount = composerRenderCount.value;

    view.rerender(
      <ChatWorkspace
        {...props}
        streaming={streamingSource("partial response")}
        goal={{
          workflow,
          loading: false,
          busy: false,
          error: null,
          onRetry: async () => undefined,
          onSetGoal: async () => undefined,
          onClearGoal: async () => undefined,
        }}
      />,
    );

    expect(composerRenderCount.value).toBe(initialRenderCount);
  });

  it("uses instant following through settlement and an explicit Jump", async () => {
    const activeConversation = conversation("conversation-follow");
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    const props = workspaceProps(activeConversation, async () => null);
    const view = render(<ChatWorkspace {...props} streaming={streamingSource("partial")} />);
    await screen.findByTestId("turn-anchor-projection");
    scrollTo.mockClear();

    const terminalMessage: ChatMessage = {
      id: "terminal-message",
      conversationId: activeConversation.id,
      turnId: null,
      role: "assistant",
      content: "Settled answer",
      attachments: [],
      createdAt: "2026-08-02T10:00:01.000Z",
    };
    view.rerender(
      <ChatWorkspace
        {...props}
        messages={[terminalMessage]}
        streaming={streamingSource("")}
      />,
    );
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());
    expect(scrollTo.mock.calls.every(([options]) =>
      options?.behavior === "auto")).toBe(true);

    const settledArtifact: TurnGitArtifact = {
      id: "artifact-follow",
      turnId: "turn-follow",
      conversationId: activeConversation.id,
      runId: "run-follow",
      repositoryIdentity: null,
      worktreeIdentity: null,
      branch: "main",
      beforeCheckpointId: null,
      beforeFingerprint: null,
      afterFingerprint: null,
      files: [],
      insertions: 0,
      deletions: 0,
      status: "ready",
      completeness: "complete",
      patchState: "none",
      patchDigest: null,
      capturedAt: "2026-08-02T10:00:02.000Z",
      terminalAssistantMessageId: terminalMessage.id,
      failureReason: null,
      absenceReason: null,
    };
    scrollTo.mockClear();
    view.rerender(
      <ChatWorkspace
        {...props}
        messages={[terminalMessage]}
        turnGitArtifacts={[settledArtifact]}
        streaming={streamingSource("")}
      />,
    );
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());

    const transcript = screen.getByLabelText("Thread transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 500 },
      scrollTop: { configurable: true, writable: true, value: 0 },
    });
    fireEvent.wheel(transcript);
    fireEvent.scroll(transcript);
    const jump = await screen.findByRole("button", { name: "Jump to latest" });
    scrollTo.mockClear();
    fireEvent.click(jump);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({
      behavior: "auto",
    }));
  });

  describe("transcript resize following", () => {
    afterEach(() => {
      cleanup();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    async function resizeFollowing() {
      const observers: TestResizeObserver[] = [];
      class TestResizeObserver implements ResizeObserver {
        readonly targets = new Set<Element>();
        readonly disconnect = vi.fn(() => this.targets.clear());
        constructor(private readonly callback: ResizeObserverCallback) {
          observers.push(this);
        }
        observe(target: Element): void { this.targets.add(target); }
        unobserve(target: Element): void { this.targets.delete(target); }
        resize(target: Element): void {
          if (!this.targets.has(target)) return;
          this.callback([{
            target,
            contentRect: target.getBoundingClientRect(),
            borderBoxSize: [],
            contentBoxSize: [],
            devicePixelContentBoxSize: [],
          }], this);
        }
      }
      vi.stubGlobal("ResizeObserver", TestResizeObserver);
      vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
      const props = workspaceProps(conversation("resize-follow"), async () => null);
      const view = render(<ChatWorkspace {...props} />);
      await screen.findByTestId("turn-anchor-projection");
      const transcript = screen.getByLabelText("Thread transcript");
      const content = view.container.querySelector<HTMLElement>(".response-timeline")!;
      const composer = view.container.querySelector<HTMLElement>(".composer-region")!;
      Object.defineProperties(transcript, {
        clientHeight: { configurable: true, writable: true, value: 100 },
        scrollHeight: { configurable: true, writable: true, value: 500 },
        scrollTop: { configurable: true, writable: true, value: 400 },
      });
      const scrollTo = vi.fn((options?: ScrollToOptions | number, y?: number) => {
        const top = typeof options === "number" ? y ?? 0 : options?.top ?? 0;
        transcript.scrollTop = Math.min(top, transcript.scrollHeight - transcript.clientHeight);
      });
      transcript.scrollTo = scrollTo;
      return { props, view, transcript, content, composer, observers, scrollTo };
    }

    it("follows both resize targets with one observer and leaves history reading alone", async () => {
      const { transcript, content, composer, observers, scrollTo } = await resizeFollowing();
      expect(observers).toHaveLength(1);
      const observer = observers[0]!;
      expect(observer.targets).toEqual(new Set([content, composer]));

      Object.defineProperty(transcript, "scrollHeight", { value: 800 });
      act(() => observer.resize(content));
      expect(transcript.scrollTop).toBe(700);
      scrollTo.mockClear();
      Object.defineProperty(transcript, "clientHeight", { value: 80 });
      act(() => observer.resize(composer));
      expect(transcript.scrollTop).toBe(720);
      expect(scrollTo).toHaveBeenCalledOnce();

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.wheel(transcript, { deltaY: -400 });
      transcript.scrollTop = 100;
      fireEvent.scroll(transcript);
      scrollTo.mockClear();
      await act(async () => vi.advanceTimersByTime(750));
      act(() => {
        observer.resize(content);
        observer.resize(composer);
      });
      expect(scrollTo).not.toHaveBeenCalled();
      expect(transcript.scrollTop).toBe(100);
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    });

    it("disconnects both targets on conversation switch and unmount", async () => {
      const { props, view, content, composer, observers, scrollTo } = await resizeFollowing();
      expect(observers).toHaveLength(1);
      const previous = observers[0]!;
      view.rerender(<ChatWorkspace {...props} conversation={conversation("resize-next")} />);
      expect(previous.disconnect).toHaveBeenCalledOnce();
      expect(previous.targets.size).toBe(0);
      expect(observers).toHaveLength(2);
      const current = observers[1]!;
      expect(current.targets).toEqual(new Set([content, composer]));
      scrollTo.mockClear();
      act(() => {
        previous.resize(content);
        previous.resize(composer);
      });
      expect(scrollTo).not.toHaveBeenCalled();
      act(() => {
        current.resize(content);
        current.resize(composer);
      });
      expect(scrollTo).toHaveBeenCalledTimes(2);

      view.unmount();
      expect(current.disconnect).toHaveBeenCalledOnce();
      expect(current.targets.size).toBe(0);
      scrollTo.mockClear();
      current.resize(content);
      current.resize(composer);
      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  describe("retained reader intent", () => {
    afterEach(() => {
      cleanup();
      vi.useRealTimers();
    });

    async function guardedFollow(extra: Partial<ComponentProps<typeof ChatWorkspace>> = {}) {
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
        callback(0);
        return 1;
      });
      const props = { ...workspaceProps(conversation("guarded-follow"), async () => null), ...extra };
      const view = render(<ChatWorkspace {...props} />);
      await screen.findByTestId("turn-anchor-projection");
      const transcript = screen.getByLabelText("Thread transcript");
      let height = 500;
      Object.defineProperties(transcript, {
        clientHeight: { configurable: true, value: 100 },
        scrollHeight: { configurable: true, get: () => height },
        scrollTop: { configurable: true, writable: true, value: 400 },
      });
      const scrollTo = vi.fn((options?: ScrollToOptions | number, y?: number) => {
        const top = typeof options === "number" ? y ?? 0 : options?.top ?? 0;
        transcript.scrollTop = Math.min(top, height - 100);
      });
      transcript.scrollTo = scrollTo;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.wheel(transcript, { deltaY: 50 });
      fireEvent.scroll(transcript);
      const grow = (streaming: boolean): void => {
        height = 800;
        view.rerender(<ChatWorkspace {...props} {...(streaming ? {
          streaming: streamingSource("Last streaming update"),
        } : {
          messages: [{
            id: "guarded-final",
            conversationId: props.conversation!.id,
            turnId: null,
            role: "assistant" as const,
            content: "Last persisted update",
            attachments: [],
            createdAt: "2026-08-02T10:00:01.000Z",
          }],
        })} />);
      };
      return { props, view, transcript, scrollTo, grow };
    }

    it.each([true, false])("follows the last content update when the guard expires (streaming: %s)", async (streaming) => {
      const { transcript, scrollTo, grow } = await guardedFollow();
      grow(streaming);
      await act(async () => vi.advanceTimersByTime(749));
      expect(scrollTo).not.toHaveBeenCalled();
      expect(transcript.scrollTop).toBe(400);
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();

      await act(async () => vi.advanceTimersByTime(1));
      expect(transcript.scrollTop).toBe(700);
      expect(scrollTo).toHaveBeenCalledWith({ top: 800, behavior: "auto" });
    });

    it.each(["wheel", "touch", "keyboard"])("renews the guard for fresh %s intent and preserves history reading", async (input) => {
      const { transcript, scrollTo, grow } = await guardedFollow();
      await act(async () => vi.advanceTimersByTime(500));
      if (input === "wheel") fireEvent.wheel(transcript, { deltaY: -40 });
      if (input === "touch") fireEvent.touchStart(transcript);
      if (input === "keyboard") fireEvent.keyDown(transcript, { key: "PageUp" });
      // A queued bottom event must not release the new gesture guard.
      fireEvent.scroll(transcript);
      grow(true);
      await act(async () => vi.advanceTimersByTime(250));
      expect(scrollTo).not.toHaveBeenCalled();
      transcript.scrollTop = 100;
      fireEvent.scroll(transcript);
      await act(async () => vi.advanceTimersByTime(1_000));
      expect(transcript.scrollTop).toBe(100);
      expect(scrollTo).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    });

    it.each([
      { input: "wheel", scrollTop: 360 },
      { input: "keyboard", scrollTop: 380 },
    ])("leaves the latest content for a small $input movement and keeps it when the guard expires", async ({ input, scrollTop }) => {
      const { transcript, scrollTo, grow } = await guardedFollow();
      await act(async () => vi.advanceTimersByTime(750));
      scrollTo.mockClear();
      if (input === "wheel") fireEvent.wheel(transcript, { deltaY: -40 });
      else fireEvent.keyDown(transcript, { key: "ArrowUp" });
      transcript.scrollTop = scrollTop;
      fireEvent.scroll(transcript);
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
      grow(true);
      await act(async () => vi.advanceTimersByTime(1_000));
      expect(scrollTo).not.toHaveBeenCalled();
      expect(transcript.scrollTop).toBe(scrollTop);
    });

    it.each([
      { altKey: true, follows: false },
      { altKey: false, follows: true },
    ])("treats End as heading for the latest content only without Alt (Alt: $altKey)", async ({ altKey, follows }) => {
      const { transcript, scrollTo, grow } = await guardedFollow();
      await act(async () => vi.advanceTimersByTime(750));
      fireEvent.wheel(transcript, { deltaY: -400 });
      transcript.scrollTop = 0;
      fireEvent.scroll(transcript);
      await act(async () => vi.advanceTimersByTime(750));
      fireEvent.keyDown(transcript, { key: "End", altKey });
      transcript.scrollTop = 200;
      fireEvent.scroll(transcript);
      expect(screen.queryByRole("button", { name: "Jump to latest" }) === null).toBe(follows);
      scrollTo.mockClear();
      grow(true);
      await act(async () => vi.advanceTimersByTime(1_000));
      if (follows) {
        expect(scrollTo).toHaveBeenCalledWith({ top: 800, behavior: "auto" });
      } else {
        expect(scrollTo).not.toHaveBeenCalled();
        expect(transcript.scrollTop).toBe(200);
      }
    });

    it("keeps a reader who stops just above the latest content and follows once they reach it", async () => {
      const { transcript, scrollTo, grow } = await guardedFollow();
      await act(async () => vi.advanceTimersByTime(750));
      fireEvent.wheel(transcript, { deltaY: -400 });
      transcript.scrollTop = 0;
      fireEvent.scroll(transcript);
      await act(async () => vi.advanceTimersByTime(750));
      fireEvent.wheel(transcript, { deltaY: 340 });
      transcript.scrollTop = 340;
      fireEvent.scroll(transcript);
      await act(async () => vi.advanceTimersByTime(1_000));
      expect(transcript.scrollTop).toBe(340);
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();

      fireEvent.wheel(transcript, { deltaY: 60 });
      transcript.scrollTop = 400;
      fireEvent.scroll(transcript);
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
      scrollTo.mockClear();
      grow(true);
      await act(async () => vi.advanceTimersByTime(750));
      expect(transcript.scrollTop).toBe(700);
      expect(scrollTo).toHaveBeenCalledWith({ top: 800, behavior: "auto" });
    });

    it("keeps the reader at the transcript start and loads earlier messages when the scroll is reported after the guard time", async () => {
      const history = { hasOlder: true, loading: false, error: null, loadOlder: vi.fn(), online: true };
      const { transcript, scrollTo } = await guardedFollow({ history });
      await act(async () => vi.advanceTimersByTime(750));
      scrollTo.mockClear();
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
      fireEvent.wheel(transcript, { deltaY: -400 });
      transcript.scrollTop = 0;
      await act(async () => vi.advanceTimersByTime(2_000));
      expect(scrollTo).not.toHaveBeenCalled();
      expect(transcript.scrollTop).toBe(0);

      fireEvent.scroll(transcript);
      expect(history.loadOlder).toHaveBeenCalledOnce();
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
      const runFrames = async (): Promise<void> => {
        await act(async () => { while (frames.length > 0) frames.shift()!(0); });
      };
      await runFrames();
      await act(async () => vi.advanceTimersByTime(750));
      await runFrames();
      expect(scrollTo).not.toHaveBeenCalled();
      expect(transcript.scrollTop).toBe(0);

      history.loadOlder.mockClear();
      transcript.scrollTop = 40;
      fireEvent.scroll(transcript);
      transcript.scrollTop = 0;
      fireEvent.scroll(transcript);
      expect(history.loadOlder).not.toHaveBeenCalled();
    });

    async function readHistoryAtTop(transcript: HTMLElement): Promise<void> {
      await act(async () => vi.advanceTimersByTime(750));
      fireEvent.wheel(transcript, { deltaY: -400 });
      transcript.scrollTop = 0;
      fireEvent.scroll(transcript);
      await act(async () => vi.advanceTimersByTime(750));
    }

    it.each(["scrollbar", "earlier messages"] as const)("forgets End when the reader then navigates with the %s", async (input) => {
      const history = { hasOlder: true, loading: false, error: null, loadOlder: vi.fn(), online: true };
      const { transcript, scrollTo, grow } = await guardedFollow({ history });
      await readHistoryAtTop(transcript);
      fireEvent.keyDown(transcript, { key: "End" });
      if (input === "scrollbar") fireEvent.pointerDown(transcript);
      else fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
      transcript.scrollTop = 150;
      fireEvent.scroll(transcript);
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
      scrollTo.mockClear();
      grow(true);
      await act(async () => vi.advanceTimersByTime(1_000));
      expect(scrollTo).not.toHaveBeenCalled();
      expect(transcript.scrollTop).toBe(150);
    });

    it("spends End once the reader moves back up from the latest content", async () => {
      const { transcript, scrollTo, grow } = await guardedFollow();
      await readHistoryAtTop(transcript);
      fireEvent.keyDown(transcript, { key: "End" });
      transcript.scrollTop = 400;
      fireEvent.scroll(transcript);
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
      fireEvent.wheel(transcript, { deltaY: -100 });
      transcript.scrollTop = 300;
      fireEvent.scroll(transcript);
      transcript.scrollTop = 350;
      fireEvent.scroll(transcript);
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
      scrollTo.mockClear();
      grow(true);
      await act(async () => vi.advanceTimersByTime(1_000));
      expect(scrollTo).not.toHaveBeenCalled();
      expect(transcript.scrollTop).toBe(350);
    });

    it("keeps following after End when the latest content grows before the End scroll settles", async () => {
      const { transcript, scrollTo, grow } = await guardedFollow();
      await readHistoryAtTop(transcript);
      fireEvent.keyDown(transcript, { key: "End" });
      transcript.scrollTop = 400;
      fireEvent.scroll(transcript);
      grow(true);
      transcript.scrollTop = 410;
      fireEvent.scroll(transcript);
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
      scrollTo.mockClear();
      await act(async () => vi.advanceTimersByTime(1_000));
      expect(scrollTo).toHaveBeenCalledWith({ top: 800, behavior: "auto" });
    });

    it("takes End to the latest content itself instead of leaving it to the browser's key scroll", async () => {
      const { transcript, scrollTo } = await guardedFollow();
      await readHistoryAtTop(transcript);
      scrollTo.mockClear();
      expect(fireEvent.keyDown(transcript, { key: "End" })).toBe(false);
      expect(scrollTo).toHaveBeenCalledWith({ top: transcript.scrollHeight, behavior: "smooth" });
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
    });

    it.each(["started", "positioned"] as const)("respects %s final-answer ownership when the guard expires", async (status) => {
      const { props, scrollTo, grow } = await guardedFollow();
      grow(false);
      const conversationId = props.conversation!.id;
      const callback = timelineCallbacks.get(conversationId)!;
      act(() => {
        callback({ status: "started", conversationId, answerId: "guarded-final" });
        if (status === "positioned") {
          callback({ status, conversationId, answerId: "guarded-final", followsLatest: false });
        }
        // Also cover expiry before the positioned navigation state commits.
        vi.advanceTimersByTime(750);
      });
      expect(scrollTo).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTime(1_000));
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("clears the old conversation's correction on switch and on unmount", async () => {
      const { props, view, transcript, scrollTo, grow } = await guardedFollow();
      grow(true);
      expect(vi.getTimerCount()).toBe(1);
      view.rerender(<ChatWorkspace {...props} conversation={conversation("next-conversation")} />);
      expect(vi.getTimerCount()).toBe(0);
      scrollTo.mockClear();
      await act(async () => vi.advanceTimersByTime(750));
      expect(scrollTo).not.toHaveBeenCalled();

      fireEvent.wheel(transcript);
      expect(vi.getTimerCount()).toBe(1);
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
      await act(async () => vi.advanceTimersByTime(750));
      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  it.each([null, 0])("keeps fresh reader intent through an early scroll event (offset: %s)", async (earlyScrollOffset) => {
    const activeConversation = conversation("conversation-delayed-measurement");
    const scheduled = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const frameId = ++nextFrameId;
      scheduled.set(frameId, callback);
      return frameId;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frameId) => {
      scheduled.delete(frameId);
    });
    let height = 500;
    let scrollTop = 0;
    const scrollTo = vi.fn((options?: ScrollToOptions | number, y?: number) => {
      const top = typeof options === "number" ? y ?? 0 : options?.top ?? 0;
      scrollTop = Math.min(Number(top), height - 100);
    });
    HTMLElement.prototype.scrollTo = scrollTo as typeof HTMLElement.prototype.scrollTo;
    const props = workspaceProps(activeConversation, async () => null);
    const view = render(<ChatWorkspace {...props} />);
    const transcript = screen.getByLabelText("Thread transcript");
    Object.defineProperties(transcript, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, get: () => height },
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        },
      },
    });
    const message: ChatMessage = {
      id: "delayed-measurement-message",
      conversationId: activeConversation.id,
      turnId: null,
      role: "assistant",
      content: "Measured on a later frame.",
      attachments: [],
      createdAt: "2026-08-02T10:00:01.000Z",
    };
    view.rerender(<ChatWorkspace {...props} messages={[message]} />);

    const firstFrame = [...scheduled.entries()].at(-1)!;
    scheduled.delete(firstFrame[0]);
    firstFrame[1](0);
    expect(scrollTop).toBe(400);
    expect(scheduled.size).toBe(1);

    height = 650;
    const secondFrame = [...scheduled.entries()].at(-1)!;
    scheduled.delete(secondFrame[0]);
    secondFrame[1](16);
    expect(scrollTop).toBe(550);
    expect(scheduled.size).toBe(1);

    fireEvent.wheel(transcript);
    // A queued correction can still report the bottom after the reader has
    // started navigating.
    const readerScrollTop = 550 + (earlyScrollOffset ?? 0);
    if (earlyScrollOffset !== null) {
      scrollTop = readerScrollTop;
      fireEvent.scroll(transcript);
    }
    height = 800;
    expect(scrollTop).toBe(readerScrollTop);
    expect(scheduled.size).toBe(0);

    scrollTo.mockClear();
    const lateMessage: ChatMessage = {
      ...message,
      id: "late-measurement-message",
      content: "A late content signal must not reclaim the reader.",
      createdAt: "2026-08-02T10:00:02.000Z",
    };
    view.rerender(
      <ChatWorkspace {...props} messages={[message, lateMessage]} />,
    );
    const lateContentFrame = [...scheduled.entries()].at(-1)!;
    scheduled.delete(lateContentFrame[0]);
    lateContentFrame[1](32);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(scrollTop).toBe(readerScrollTop);
    expect(scheduled.size).toBe(0);
  });
});
