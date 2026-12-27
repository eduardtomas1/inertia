import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatWorkspace } from "../../src/renderer/src/components/ChatWorkspace";
import { createStreamingAgentStore } from "../../src/renderer/src/hooks/useStreamingAgentState";
import {
  createPendingRequestRevealer,
  REVEAL_PENDING_REQUEST_MAX_FRAMES,
} from "../../src/renderer/src/utils/agentInputNavigation";
import type { SecretRequestReference } from "../../src/shared/agent-secrets";
import type {
  AgentTurn,
  ChatMessage,
  Conversation,
  ConversationLatestTurnSummary,
  Project,
  ServerEvent,
} from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import {
  isSecretRequestMessage,
  type SecretRequestCommandRunner,
  type SecretRequestMessage,
} from "../../src/renderer/src/utils/response-timeline/secretRequests";

const nativePreviewSuspension = vi.fn();

vi.mock("../../src/renderer/src/hooks/useNativePreviewSuspension", () => ({
  useNativePreviewSuspension: (suspended: boolean) => nativePreviewSuspension(suspended),
}));

vi.mock("../../src/renderer/src/components/Composer", async () => {
  const { StatusSurface } = await import("../../src/renderer/src/components/status-surface/StatusSurface");
  return {
    Composer: () => (
      <section aria-label="Message composer">
        <StatusSurface />
        <textarea aria-label="Message" defaultValue="" />
      </section>
    ),
  };
});

const project: Project = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Hydration project",
  path: "/hydration-project",
  normalizedPath: "/hydration-project",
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

function conversation(id: string): Conversation {
  return {
    id,
    projectId: project.id,
    title: id,
    providerId: "codex",
    modelSelection: providerNativeModelSelection({
      providerId: "codex",
      modelId: "provider-default",
      reasoningEffort: "high",
    }),
    continuationIdentity: null,
    model: "",
    reasoningEffort: "high",
    interactionMode: "build",
    accessMode: "supervised",
    status: "running",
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

function turn(
  activeConversation: Conversation,
  index: number,
  status: "running" | "completed",
): AgentTurn {
  const at = `2026-08-02T10:00:${String(index).padStart(2, "0")}.000Z`;
  const completed = status === "completed";
  return {
    id: `${activeConversation.id}-turn-${index}`,
    conversationId: activeConversation.id,
    runId: `${activeConversation.id}-run-${index}`,
    userMessageId: `${activeConversation.id}-request-${index}`,
    terminalAssistantMessageId: completed
      ? `${activeConversation.id}-answer-${index}`
      : null,
    providerId: "codex",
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
    requestedAt: at,
    startedAt: at,
    completedAt: completed ? at : null,
    status,
    terminalReason: completed ? "provider-completed" : null,
    checkpointId: null,
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: 1,
    association: "authoritative",
    createdAt: at,
    updatedAt: at,
  };
}

function latestTurnSummary(
  agentTurn: AgentTurn,
  status: "running" | "completed",
): ConversationLatestTurnSummary {
  return {
    id: agentTurn.id,
    runId: agentTurn.runId,
    status,
    providerId: agentTurn.providerId,
    harnessId: agentTurn.harnessId,
    backendProfileId: agentTurn.backendProfileId,
    modelSelection: agentTurn.modelSelection,
    continuationIdentity: agentTurn.continuationIdentity,
    model: agentTurn.model,
    reasoningEffort: agentTurn.reasoningEffort,
    requestedAt: agentTurn.requestedAt,
    startedAt: agentTurn.startedAt,
    completedAt: status === "completed" ? agentTurn.updatedAt : null,
    terminalReason: status === "completed" ? "provider-completed" : null,
    updatedAt: agentTurn.updatedAt,
  };
}

function workspaceProps(
  activeConversation: Conversation,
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
    onSendMessage: async () => null,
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
    onProbeBackendProfile: async () => undefined,
    onRefreshProviderMaintenance: async () => undefined,
    onUpdateProvider: async () => undefined,
    onCancelProviderUpdate: async () => undefined,
    onOpenProviderUpdateInstructions: () => undefined,
    onOpenResume: () => undefined,
    onUsageDisplayModeChange: () => undefined,
    onStop: async () => undefined,
    onRevertCheckpoint: () => undefined,
    onOpenTurnDiff: () => undefined,
    onCompareTurnArtifacts: () => undefined,
    onOpenTurnFile: () => undefined,
  };
}

const SECRET = "fake-token-workspace-VALUE";
const REQUEST_ID = "0d9c8d7e-6f5a-4b3c-9d2e-1f0a9b8c7d6e";
const PENDING_ROW = "Asking for a secret: Tailscale auth key";

function secretMessage(agentTurn: AgentTurn, update: Partial<SecretRequestReference> = {}): ChatMessage {
  const secretRequest: SecretRequestReference = {
    requestId: REQUEST_ID,
    title: "Tailscale auth key",
    description: "Create a reusable, ephemeral key tagged tag:ci.",
    ttlHours: 24,
    status: "pending",
    answeredAt: null,
    expiresAt: null,
    storage: null,
    ...update,
  };
  return {
    id: `${agentTurn.id}-secret`,
    conversationId: agentTurn.conversationId,
    turnId: agentTurn.id,
    role: "system",
    content: `Asked for a secret: ${secretRequest.title}`,
    attachments: [],
    createdAt: agentTurn.requestedAt.replace(".000Z", ".500Z"),
    secretRequest,
  };
}

function waitingSecret(messages: readonly ChatMessage[]): SecretRequestMessage | null {
  return messages.filter(isSecretRequestMessage).find(({ secretRequest }) => secretRequest.status === "pending") ?? null;
}

function requestMessage(agentTurn: AgentTurn): ChatMessage {
  return {
    id: agentTurn.userMessageId,
    conversationId: agentTurn.conversationId,
    turnId: agentTurn.id,
    role: "user",
    content: "Join the CI VMs to the tailnet.",
    attachments: [],
    createdAt: agentTurn.requestedAt,
  };
}

let saveAgentSecret: ReturnType<typeof vi.fn>;
let onSecretRequestCommand: ReturnType<typeof vi.fn<SecretRequestCommandRunner>>;

function renderWorkspace(messages: (agentTurn: AgentTurn) => ChatMessage[]) {
  const activeConversation = conversation("12121212-1212-4121-8121-121212121212");
  const runningTurn = turn(activeConversation, 1, "running");
  const props = workspaceProps(activeConversation);
  const view = render(
    <ChatWorkspace
      {...props}
      latestTurnSummary={latestTurnSummary(runningTurn, "running")}
      turns={[runningTurn]}
      messages={[requestMessage(runningTurn), ...messages(runningTurn)]}
      secretRequest={waitingSecret(messages(runningTurn))}
      onSecretRequestCommand={onSecretRequestCommand}
    />,
  );
  return { view, runningTurn, activeConversation, props };
}

beforeAll(async () => {
  await import("../../src/renderer/src/components/ResponseTimeline");
});

beforeEach(() => {
  nativePreviewSuspension.mockClear();
  saveAgentSecret = vi.fn(async () => ({ status: "saved", expiresAt: "2026-10-30T12:00:00.000Z", storage: "keychain" }));
  onSecretRequestCommand = vi.fn<SecretRequestCommandRunner>(async () => ({ type: "request.ok", requestId: "ok" }) as ServerEvent);
  Object.defineProperty(window, "inertia", {
    configurable: true,
    writable: true,
    value: { saveAgentSecret, getPlatform: () => "linux" },
  });
  HTMLElement.prototype.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, "inertia", { configurable: true, writable: true, value: undefined });
});

describe("secret requests in the chat workspace", () => {
  it("leaves a quiet row in the transcript and asks for the secret in the panel above the composer", async () => {
    renderWorkspace((agentTurn) => [secretMessage(agentTurn)]);
    const card = await screen.findByRole("region", { name: PENDING_ROW }, { timeout: 5_000 });
    expect(card).toHaveAttribute("id", `secret-request-${REQUEST_ID}`);
    expect(card.closest('[aria-label="Agent work transcript"]')).not.toBeNull();
    expect(card.querySelector("input")).toBeNull();
    expect(screen.queryByRole("article", { name: "Agent system notice" })).toBeNull();
    const field = await screen.findByLabelText("Tailscale auth key", { selector: "input" });
    const item = field.closest("[data-status-kind]")!;
    expect(item).toHaveAttribute("data-status-kind", "secret");
    expect(item).toHaveAttribute("data-secret-request-status", REQUEST_ID);
    expect(item.closest('[aria-label="Agent work transcript"]')).toBeNull();
    expect(item.closest('[aria-label="Message composer"]')).not.toBeNull();
    screen.getByLabelText("Message").focus();
    fireEvent.click(within(card).getByRole("button", { name: "Answer below" }));
    expect(field).toHaveFocus();
  });

  it("saves through the bridge and declines through the scene's runtime command runner", async () => {
    renderWorkspace((agentTurn) => [secretMessage(agentTurn)]);
    const field = await screen.findByLabelText("Tailscale auth key", { selector: "input" }, { timeout: 5_000 });
    fireEvent.change(field, { target: { value: SECRET } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Save securely" })).toHaveAttribute("aria-disabled", "false"));
    await act(async () => { fireEvent.submit(field.closest("form")!); });
    expect(saveAgentSecret).toHaveBeenCalledWith({
      conversationId: "12121212-1212-4121-8121-121212121212",
      requestId: REQUEST_ID,
      secret: SECRET,
    });
    expect((field as HTMLInputElement).value).toBe("");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Decline" })); });
    expect(onSecretRequestCommand).toHaveBeenCalledWith("secret-request.decline", {
      type: "secret-request.decline",
      payload: { conversationId: "12121212-1212-4121-8121-121212121212", requestId: REQUEST_ID },
    });
    expect(JSON.stringify(onSecretRequestCommand.mock.calls)).not.toContain(SECRET);
  });

  it("drops the panel and shows a quiet row once the request is answered", async () => {
    const { view, runningTurn, props } = renderWorkspace((agentTurn) => [secretMessage(agentTurn)]);
    await screen.findByLabelText("Tailscale auth key", { selector: "input" }, { timeout: 5_000 });
    view.rerender(
      <ChatWorkspace
        {...props}
        latestTurnSummary={latestTurnSummary(runningTurn, "running")}
        turns={[runningTurn]}
        messages={[requestMessage(runningTurn), secretMessage(runningTurn, { status: "declined", answeredAt: runningTurn.requestedAt })]}
        onSecretRequestCommand={onSecretRequestCommand}
      />,
    );
    await waitFor(() => expect(document.querySelector("[data-secret-request-status]")).toBeNull());
    expect(screen.queryByRole("region", { name: /Tailscale auth key/u })).toBeNull();
    const row = document.getElementById(`secret-request-${REQUEST_ID}`)!;
    expect(row).toHaveAttribute("data-secret-request-state", "declined");
    expect(row).toHaveTextContent("Declined");
  });

  it("keeps earlier prose above a pending row and later streamed text below it without remounting the row or the panel", async () => {
    const activeConversation = conversation("13131313-1313-4131-8131-131313131313");
    const runningTurn = turn(activeConversation, 1, "running");
    const props = workspaceProps(activeConversation);
    const streaming = createStreamingAgentStore();
    const prose = "I need the Tailscale auth key before the VMs can join.";
    const later = "Thanks, joining the VMs to the tailnet now.";
    const commentary: ChatMessage = {
      id: `${runningTurn.id}-plan`,
      conversationId: activeConversation.id,
      turnId: runningTurn.id,
      role: "assistant",
      content: prose,
      attachments: [],
      createdAt: runningTurn.requestedAt.replace(".000Z", ".499Z"),
    };
    const workspace = (messages: ChatMessage[]) => (
      <ChatWorkspace
        {...props}
        latestTurnSummary={latestTurnSummary(runningTurn, "running")}
        turns={[runningTurn]}
        messages={[requestMessage(runningTurn), ...messages]}
        secretRequest={waitingSecret(messages)}
        streaming={streaming}
        onSecretRequestCommand={onSecretRequestCommand}
      />
    );
    const view = render(workspace([]));
    act(() => streaming.update([prose, "", "text"]));
    await screen.findByText(prose, undefined, { timeout: 5_000 });

    act(() => streaming.update(["", "", null]));
    view.rerender(workspace([commentary, secretMessage(runningTurn)]));
    const field = await screen.findByLabelText("Tailscale auth key", { selector: "input" }, { timeout: 5_000 });
    const card = document.getElementById(`secret-request-${REQUEST_ID}`)!;
    expect(screen.getAllByText(prose)).toHaveLength(1);
    const before = screen.getByText(prose);
    expect(before.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    field.focus();
    fireEvent.change(field, { target: { value: "fixture-par" } });
    act(() => streaming.update([later, "", "text"]));
    const after = await screen.findByText(later);
    expect(card.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.getElementById(`secret-request-${REQUEST_ID}`)).toBe(card);
    expect(screen.getByLabelText("Tailscale auth key", { selector: "input" })).toBe(field);
    expect(field).toHaveValue("fixture-par");
    expect(field).toHaveFocus();
  });

  it("suspends native browser preview while a secret request is pending and resumes when settled", async () => {
    const { view, runningTurn, props } = renderWorkspace((agentTurn) => [secretMessage(agentTurn)]);
    await screen.findByRole("region", { name: PENDING_ROW }, { timeout: 5_000 });
    expect(nativePreviewSuspension).toHaveBeenLastCalledWith(true);

    view.rerender(
      <ChatWorkspace
        {...props}
        latestTurnSummary={latestTurnSummary(runningTurn, "running")}
        turns={[runningTurn]}
        messages={[requestMessage(runningTurn), secretMessage(runningTurn, { status: "declined", answeredAt: runningTurn.requestedAt })]}
        onSecretRequestCommand={onSecretRequestCommand}
      />,
    );
    await waitFor(() => expect(nativePreviewSuspension).toHaveBeenLastCalledWith(false));
  });

  it("opens the panel from the transcript row without scrolling the transcript", async () => {
    renderWorkspace((agentTurn) => [secretMessage(agentTurn)]);
    const field = await screen.findByLabelText("Tailscale auth key", { selector: "input" }, { timeout: 5_000 });
    const scrollTo = HTMLElement.prototype.scrollTo as ReturnType<typeof vi.fn>;
    scrollTo.mockClear();

    screen.getByLabelText("Message").focus();
    fireEvent.click(screen.getByRole("button", { name: "Answer below" }));
    expect(field).toHaveFocus();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("says where to answer, with nothing to fill in, when the window cannot answer", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      writable: true,
      value: { getPlatform: () => "linux" },
    });
    renderWorkspace((agentTurn) => [secretMessage(agentTurn)]);
    const card = await screen.findByRole("region", { name: PENDING_ROW }, { timeout: 5_000 });
    expect(card).toHaveAttribute("data-secret-request-mode", "read-only");
    const item = document.querySelector("[data-secret-request-status]")!;
    expect(item).toHaveAttribute("data-secret-request-mode", "read-only");
    expect(item).toHaveAttribute("data-status-form", "pill");
    expect(item.querySelector(".status-row")).toHaveTextContent("Secret waitingWaiting for your answer in the main windowView request");
    expect(item.querySelector("input")).toBeNull();

    const reveal = vi.spyOn(Element.prototype, "scrollIntoView");
    fireEvent.click(within(item as HTMLElement).getByRole("button", { name: "View request" }));
    expect(reveal).toHaveBeenCalled();
    expect(card).toHaveFocus();
  });

  it("retries virtualized reveals up to 12 frames in one loop and cancels on re-click or cleanup", () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextId = 0;
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      nextId += 1;
      frames.set(nextId, cb);
      return nextId;
    });
    const caf = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      frames.delete(id);
    });
    const flushFrame = (): void => {
      const first = frames.entries().next().value;
      if (!first) return;
      frames.delete(first[0]);
      first[1](0);
    };

    const revealer = createPendingRequestRevealer();
    const onScrollToLatest = vi.fn();
    const onRevealed = vi.fn();

    // Mounts on frame 6 (within the 12-frame cap)
    let calls = 0;
    revealer.reveal(() => {
      calls += 1;
      return calls === 7; // 1 sync + 6 rAF retries
    }, { onScrollToLatest, onRevealed });

    expect(onScrollToLatest).toHaveBeenCalledOnce();
    expect(onRevealed).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);
    for (let i = 0; i < 6; i += 1) flushFrame();
    expect(onRevealed).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);

    // Exhausts cleanly at REVEAL_PENDING_REQUEST_MAX_FRAMES (12)
    onScrollToLatest.mockClear();
    onRevealed.mockClear();
    const neverFound = vi.fn(() => false);
    revealer.reveal(neverFound, { onScrollToLatest, onRevealed });
    expect(onScrollToLatest).toHaveBeenCalledOnce();
    for (let i = 0; i < REVEAL_PENDING_REQUEST_MAX_FRAMES + 5; i += 1) flushFrame();
    expect(neverFound).toHaveBeenCalledTimes(1 + REVEAL_PENDING_REQUEST_MAX_FRAMES);
    expect(onRevealed).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);

    // Re-click cancels prior loop; cancel() clears active frame
    revealer.reveal(() => false, { onScrollToLatest, onRevealed });
    const firstFrameId = [...frames.keys()][0]!;
    revealer.reveal(() => false, { onScrollToLatest, onRevealed });
    expect(caf).toHaveBeenCalledWith(firstFrameId);
    expect(frames.size).toBe(1);
    revealer.cancel();
    expect(frames.size).toBe(0);
    expect(raf).toHaveBeenCalled();
  });
});
