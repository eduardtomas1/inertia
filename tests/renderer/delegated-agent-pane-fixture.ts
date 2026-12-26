import { vi } from "vitest";

import {
  defaultSettings,
  type AgentApprovalRequest,
  type AgentInputRequest,
  type AppSnapshot,
  type ConversationDetail,
  type ConversationShell,
  type Project,
  type ServerEvent,
} from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import type { DelegatedAgentPaneProps } from "../../src/renderer/src/components/delegated-agents/delegatedAgentPaneTypes";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";

export const projectId = "99999999-9999-4999-8999-999999999999";
export const parentId = "11111111-1111-4111-8111-111111111111";
export const childId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

export const project = {
  id: projectId,
  name: "Inertia",
  path: "/inertia",
  normalizedPath: "/inertia",
  repositoryIdentity: null,
  repositoryRoot: null,
  repositoryRelativePath: ".",
  groupingMode: null,
  gitRepositoryLimit: 64,
  color: "#5555ff",
  status: "ready",
  createdAt: "2026-11-29T08:00:00.000Z",
  updatedAt: "2026-11-29T08:00:00.000Z",
} as Project;

export function shell(id: string, title: string, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return {
    id,
    projectId,
    title,
    providerId: "codex",
    model: "default",
    modelSelection: providerNativeModelSelection({ providerId: "codex", modelId: "default", reasoningEffort: "medium" }),
    continuationIdentity: null,
    reasoningEffort: "medium",
    interactionMode: "build",
    accessMode: "supervised",
    branch: null,
    worktreePath: null,
    status: "running",
    attentionKind: null,
    settledAt: null,
    archivedAt: null,
    createdAt: "2026-11-29T08:00:00.000Z",
    updatedAt: "2026-11-29T08:00:00.000Z",
    completedAt: null,
    lastViewedAt: null,
    providerSessionId: null,
    latestTurn: null,
    pendingApproval: false,
    pendingInput: false,
    ...overrides,
  };
}

export function snapshot(child: Partial<ConversationShell> = {}): AppSnapshot {
  return {
    projects: [project],
    conversations: [
      shell(parentId, "Parent chat"),
      shell(childId, "Fix Private Connect pairing", { delegatedFrom: { parentConversationId: parentId }, ...child }),
    ],
    providers: [],
    backendProfiles: [],
    backendDefaults: [],
    runs: [],
    activeProjectId: projectId,
    activeConversationId: parentId,
    settings: { ...defaultSettings },
  };
}

export const approval = {
  id: "child-approval",
  conversationId: childId,
  providerId: "codex",
  kind: "command",
  title: "Run tests",
  detail: "npm test",
} as unknown as AgentApprovalRequest;

export function readyDetail(conversation: ConversationShell, extra: Partial<ConversationDetail> = {}): ServerEvent {
  const { latestTurn: _turn, pendingApproval: _approval, pendingInput: _input, delegatedFrom: _from, ...plain } = conversation;
  return {
    type: "request.result",
    requestId: "load",
    result: {
      kind: "conversation.detail",
      conversationId: conversation.id,
      state: "ready",
      detail: {
        conversation: plain,
        agentTurns: [], turnGitArtifacts: [], messages: [], activities: [], subagents: [], reasonings: [],
        usage: [], plans: [], goals: [], checkpoints: [], reviewSummaries: [], reviewStates: [], reviewNotes: [],
        ...extra,
      },
    },
  } satisfies ServerEvent;
}

export function setupPane(child: Partial<ConversationShell> = {}, options: {
  archived?: boolean;
  detail?: "deleted";
  ready?: Partial<ConversationDetail>;
  pending?: { approvals: AgentApprovalRequest[]; inputs: AgentInputRequest[] };
} = {}) {
  const requests: CommandWithoutId[] = [];
  const sent: CommandWithoutId[] = [];
  const archivedChild = shell(childId, "Fix Private Connect pairing", {
    status: "completed",
    archivedAt: "2026-11-29T09:00:00.000Z",
    delegatedFrom: { parentConversationId: parentId },
  });
  const request = vi.fn((command: CommandWithoutId): Promise<ServerEvent> => {
    requests.push(command);
    if (options.archived && command.type === "conversation.detail.load") return Promise.resolve(readyDetail(archivedChild));
    if (options.ready && command.type === "conversation.detail.load") {
      return Promise.resolve(readyDetail(shell(childId, "Fix Private Connect pairing", {
        delegatedFrom: { parentConversationId: parentId }, ...child,
      }), options.ready));
    }
    if (options.detail === "deleted" && command.type === "conversation.detail.load") {
      return Promise.resolve({
        type: "request.result",
        requestId: "load",
        result: { kind: "conversation.detail", conversationId: childId, state: "deleted" },
      } satisfies ServerEvent);
    }
    return new Promise<ServerEvent>(() => undefined);
  });
  const sendCommand = vi.fn(async (command: CommandWithoutId): Promise<ServerEvent> => {
    sent.push(command);
    return { type: "request.ok", requestId: "x" } satisfies ServerEvent;
  });
  const actions = {
    importProject: vi.fn(async () => undefined),
    createConversation: vi.fn(),
    respondToApproval: vi.fn(async () => undefined),
    respondToInput: vi.fn(async () => undefined),
    updateSettings: vi.fn(async () => undefined),
    chooseCodexBinary: vi.fn(async () => undefined),
    refreshProvider: vi.fn(),
    refreshUsage: vi.fn(async () => undefined),
    connectProvider: vi.fn(),
    openProviderSetup: vi.fn(),
    openBackendSetup: vi.fn(),
    openSettings: vi.fn(),
    openProjectPath: vi.fn(),
    sendMessageToConversation: vi.fn(async () => null),
    compactConversation: vi.fn(async () => ({ message: "", instructionForwarded: false })),
    compactAndSendToConversation: vi.fn(),
    runQueueCommand: vi.fn(),
    runLimitResetCommand: vi.fn(),
    loadBackgroundTasks: vi.fn(),
    updateConversationById: vi.fn(async () => undefined),
  };
  const hostTools = { openTurnDiff: vi.fn(), compareTurnArtifacts: vi.fn(), openTurnFile: vi.fn() };
  const listeners = new Set<(event: ServerEvent) => void>();
  const pendingInteractions = new PendingInteractionStore();
  for (const request of options.pending?.approvals ?? []) pendingInteractions.apply({ type: "agent.approval.requested", request });
  for (const request of options.pending?.inputs ?? []) pendingInteractions.apply({ type: "agent.input.requested", request });
  const emit = (event: ServerEvent): void => {
    pendingInteractions.apply(event);
    for (const listener of Array.from(listeners)) listener(event);
  };
  const openDelegatedAgent = vi.fn((_conversationId: string, _intent: string) => true);
  const dropDelegatedAgent = vi.fn();
  const host = {
    visible: true,
    hostTools,
    openDelegatedAgent,
    dropDelegatedAgent,
    shared: {
      snapshotProjects: [project],
      settings: { ...defaultSettings },
      connection: {
        snapshot: options.archived
          ? { ...snapshot(child), conversations: snapshot(child).conversations.filter(({ id }) => id !== childId) }
          : snapshot(child),
        status: "online",
        subscribe: (listener: (event: ServerEvent) => void) => {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        sendCommand,
        pendingInteractions,
      },
      providerMaintenance: { statuses: new Map(), operations: new Map(), refresh: vi.fn(), update: vi.fn(), cancel: vi.fn() },
      backendProfileActions: { probeBackendProfile: vi.fn() },
      appUpdate: { openRelease: vi.fn() },
      busyAction: null,
      setBusyAction: vi.fn(),
      setActionError: vi.fn(),
      gitRefreshVersion: 0,
      request,
      actions,
      sendingConversationIds: new Set<string>(),
      onTerminal: vi.fn(),
      attentionObstructed: false,
      attentionVisibilityVersion: 0,
    },
  };
  const props = {
    childConversationId: childId,
    parentConversationId: parentId,
    paneOwner: "primary",
    host: { get: () => host, subscribe: () => () => undefined },
  } as unknown as DelegatedAgentPaneProps;
  return { props, host, requests, sent, actions, hostTools, openDelegatedAgent, dropDelegatedAgent, request, emit };
}
