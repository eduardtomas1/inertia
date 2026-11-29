import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  defaultSettings,
  type AgentApprovalRequest,
  type AppSnapshot,
  type ConversationShell,
  type Project,
  type ServerEvent,
} from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import type { ChatWorkspace } from "../../src/renderer/src/components/ChatWorkspace";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import type { DelegatedAgentPaneProps } from "../../src/renderer/src/components/delegated-agents/delegatedAgentPaneTypes";
import { requestDelegatedAgentComposerFocus } from "../../src/renderer/src/components/delegated-agents/delegatedAgentFocus";
import { createDelegatedAgentHostStore } from "../../src/renderer/src/components/delegated-agents/delegatedAgentHostStore";

type ChatProps = ComponentProps<typeof ChatWorkspace>;
const chatProps: ChatProps[] = [];

vi.mock("../../src/renderer/src/components/ChatWorkspace", () => ({
  ChatWorkspace: (props: ChatProps) => {
    chatProps.push(props);
    return (
      <section className="chat-workspace" aria-label={`Chat ${props.conversation?.title ?? "none"}`}>
        <textarea aria-label="Message" defaultValue="" />
        <button type="button" onClick={() => void props.onSendMessage("Child follow-up", [])}>Send</button>
        <button type="button" onClick={() => void props.onStop()}>Stop</button>
        <button
          type="button"
          onClick={() => void props.onRespondToApproval(props.approvals[0]!, "approve")}
        >Approve</button>
        <button type="button" onClick={() => void props.onUpdateConversation({ reasoningEffort: "low" })}>Model</button>
        <button type="button" onClick={() => props.onOpenTurnDiff("child-turn", "src/a.ts")}>Diff</button>
        <button type="button" onClick={() => props.onOpenTurnFile("src/a.ts")}>File</button>
      </section>
    );
  },
}));

import { DelegatedAgentPane } from "../../src/renderer/src/components/delegated-agents/DelegatedAgentPane";

const projectId = "99999999-9999-4999-8999-999999999999";
const parentId = "11111111-1111-4111-8111-111111111111";
const childId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const project = {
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

function shell(id: string, title: string, overrides: Partial<ConversationShell> = {}): ConversationShell {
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

function snapshot(child: Partial<ConversationShell> = {}): AppSnapshot {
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

const approval = {
  id: "child-approval",
  conversationId: childId,
  providerId: "codex",
  kind: "command",
  title: "Run tests",
  detail: "npm test",
} as unknown as AgentApprovalRequest;

function readyDetail(conversation: ConversationShell): ServerEvent {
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
      },
    },
  } as unknown as ServerEvent;
}

function setup(child: Partial<ConversationShell> = {}, options: { archived?: boolean } = {}) {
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
    return new Promise<ServerEvent>(() => undefined);
  });
  const sendCommand = vi.fn(async (command: CommandWithoutId): Promise<ServerEvent> => {
    sent.push(command);
    return { type: "request.ok", requestId: "x" } as unknown as ServerEvent;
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
  const openDelegatedAgent = vi.fn();
  const host = {
    visible: true,
    hostTools,
    openDelegatedAgent,
    shared: {
      snapshotProjects: [project],
      settings: { ...defaultSettings },
      connection: {
        snapshot: options.archived
          ? { ...snapshot(child), conversations: snapshot(child).conversations.filter(({ id }) => id !== childId) }
          : snapshot(child),
        status: "online",
        subscribe: () => () => undefined,
        sendCommand,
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
  return { props, host, requests, sent, actions, hostTools, openDelegatedAgent, request };
}

afterEach(() => {
  chatProps.length = 0;
});

describe("embedded delegated agent pane", () => {
  it("registers the companion detail subscription before loading the child and releases it on close", async () => {
    const { props, requests } = setup();
    const view = render(<DelegatedAgentPane {...props} />);
    await waitFor(() => expect(requests.some(({ type }) => type === "conversation.detail.load")).toBe(true));
    const subscribe = requests.findIndex((command) =>
      command.type === "conversation.detail.subscription"
      && command.payload.owner === "primary-agent"
      && command.payload.conversationId === childId);
    const load = requests.findIndex((command) =>
      command.type === "conversation.detail.load" && command.payload.conversationId === childId);
    expect(load).toBeGreaterThanOrEqual(0);
    expect(subscribe).toBeGreaterThanOrEqual(0);
    expect(subscribe).toBeLessThan(load);
    expect(requests.some((command) =>
      command.type === "conversation.detail.subscription" && command.payload.owner !== "primary-agent")).toBe(false);
    view.unmount();
    expect(requests.at(-1)).toEqual({
      type: "conversation.detail.subscription",
      payload: { owner: "primary-agent", conversationId: null },
    });
  });

  it("uses the companion owner of its own pane", async () => {
    const { props, requests } = setup();
    render(<DelegatedAgentPane {...props} paneOwner="tertiary" />);
    await waitFor(() => expect(requests.some((command) =>
      command.type === "conversation.detail.subscription" && command.payload.owner === "tertiary-agent")).toBe(true));
  });

  it("renders the child's own chat with no parent navigation and targets every write at the child", async () => {
    const { props, sent, actions, openDelegatedAgent } = setup();
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    expect(chat.closest("[data-delegated-agent-pane]")).toHaveAttribute("data-delegated-agent-pane", childId);
    const latest = chatProps.at(-1)!;
    expect(latest.embedded).toBe(true);
    expect(latest.conversation?.id).toBe(childId);
    expect(latest.onOpenSurface).toBeUndefined();
    expect(latest.actions).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(actions.sendMessageToConversation).toHaveBeenCalledExactlyOnceWith(
      childId, "Child follow-up", [], undefined, false,
    ));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(sent).toContainEqual(expect.objectContaining({
      type: "agent.stop",
      payload: expect.objectContaining({ conversationId: childId }),
    })));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    await waitFor(() => expect(actions.updateConversationById).toHaveBeenCalledExactlyOnceWith(childId, { reasoningEffort: "low" }));
    expect(openDelegatedAgent).not.toHaveBeenCalled();
    expect(sent.some((command) => command.type === "conversation.select")).toBe(false);
    expect(sent.every((command) => {
      const payload = "payload" in command ? command.payload as { conversationId?: string } : {};
      return payload.conversationId === undefined || payload.conversationId === childId;
    })).toBe(true);
  });

  it("answers the child's approval in place", async () => {
    const { props, actions } = setup({ pendingApproval: true });
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const latest = chatProps.at(-1)!;
    await act(async () => {
      await latest.onRespondToApproval(approval, "approve");
    });
    expect(actions.respondToApproval).toHaveBeenCalledExactlyOnceWith(approval, "approve");
    expect(approval.conversationId).toBe(childId);
  });

  it("opens the child's diffs and files through the parent's tools for the child conversation", async () => {
    const { props, hostTools } = setup();
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    fireEvent.click(screen.getByRole("button", { name: "Diff" }));
    expect(hostTools.openTurnDiff).toHaveBeenCalledExactlyOnceWith(
      "child-turn",
      "src/a.ts",
      expect.objectContaining({ conversationId: childId }),
    );
    fireEvent.click(screen.getByRole("button", { name: "File" }));
    expect(hostTools.openTurnFile).toHaveBeenCalledExactlyOnceWith("src/a.ts", undefined, undefined);
  });

  it("opens a child file from its own checkout in the editor instead of the parent's Files tab", async () => {
    const { props, hostTools, actions } = setup({ worktreePath: "/worktrees/child" });
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    fireEvent.click(screen.getByRole("button", { name: "File" }));
    expect(hostTools.openTurnFile).not.toHaveBeenCalled();
    expect(actions.openProjectPath).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      projectId,
      conversationId: childId,
      relativePath: "src/a.ts",
    }));
  });

  it("puts the caret in the child's composer when opened from the parent, leaving the parent's draft alone", async () => {
    const parentComposer = document.createElement("textarea");
    parentComposer.setAttribute("aria-label", "Message");
    parentComposer.value = "Parent draft";
    document.body.append(parentComposer);
    parentComposer.focus();
    const { props } = setup();
    requestDelegatedAgentComposerFocus(childId);
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const childComposer = chat.querySelector("textarea")!;
    await waitFor(() => expect(childComposer).toHaveFocus());
    expect(parentComposer.value).toBe("Parent draft");
    parentComposer.remove();
  });

  it("follows the host's live state without the parent scene re-rendering", async () => {
    const { props, host } = setup();
    const store = createDelegatedAgentHostStore(host as never);
    render(<DelegatedAgentPane {...props} host={store} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    expect(chatProps.at(-1)!.sending).toBe(false);
    store.set({ ...host, shared: { ...host.shared, sendingConversationIds: new Set([childId]) } } as never);
    expect(chatProps.at(-1)!.sending).toBe(false);
    act(() => store.publish());
    expect(chatProps.at(-1)!.sending).toBe(true);
  });

  it("shows an archived child read-only with a way to restore it", async () => {
    const { props, sent } = setup({}, { archived: true });
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const latest = chatProps.at(-1)!;
    expect(latest.readOnlyBar).toBeTruthy();
    expect(latest.conversation?.archivedAt).toBe("2026-11-29T09:00:00.000Z");
    expect(latest.approvals).toEqual([]);
    expect(latest.goal).toBeNull();
    expect(latest.onForkCommand).toBeUndefined();
    expect(latest.onQueueCommand).toBeUndefined();
    const { unmount } = render(<>{latest.readOnlyBar}</>);
    expect(screen.getByRole("status")).toHaveTextContent("This agent's chat is archived. Its transcript is read-only.");
    fireEvent.click(screen.getByRole("button", { name: "Restore chat" }));
    await waitFor(() => expect(sent).toContainEqual({
      type: "conversation.unarchive",
      payload: { conversationId: childId },
      requestId: expect.any(String),
    }));
    unmount();
  });

  it("keeps a live child writable", async () => {
    const { props } = setup();
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    expect(chatProps.at(-1)!.readOnlyBar).toBeUndefined();
  });

  it("routes a descendant opened inside the child to the hosting parent's opener", async () => {
    const { props, openDelegatedAgent } = setup();
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const grandchild = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    act(() => { chatProps.at(-1)!.onOpenConversation?.(grandchild); });
    expect(openDelegatedAgent).toHaveBeenCalledExactlyOnceWith(grandchild, "primary");
  });

  it("does not steal focus when a tab is restored", async () => {
    const { props } = setup();
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(chat.querySelector("textarea")).not.toHaveFocus();
  });
});
