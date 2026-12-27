import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";

import type { AppSnapshot, ConversationShell } from "../../src/shared/contracts";
import { DEFAULT_COMPLETION_SOUND } from "../../src/shared/completion-sound";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import { conversationDeletionPrompt } from "../../src/renderer/src/utils/conversationDeletionPrompt";
import { tasksNeedingYou } from "../../src/renderer/src/components/sidebar/sidebarTaskCount";
import { updateEverythingPlan } from "../../src/renderer/src/components/sidebar/updateEverythingPlan";
import { completionSoundTriggered } from "../../src/renderer/src/hooks/useCompletionSounds";
import { ThreadNotifications } from "../../src/renderer/src/hooks/useThreadNotifications";
import { registerPanelTabHost, takePendingReopen } from "../../src/renderer/src/utils/closedPanelTabs";
import { delegatedAgentSurface } from "../../src/renderer/src/utils/delegatedAgentPanel";
import { openLineageAware } from "../../src/renderer/src/utils/openLineageAware";
import { applyConversationShellEvent } from "../../src/renderer/src/utils/runtimeSnapshotProjection";

function makeShell(overrides: Partial<ConversationShell> & { id: string }): ConversationShell {
  const modelSelection = providerNativeModelSelection({ providerId: "codex", modelId: "gpt-test" });
  return {
    projectId: "proj-1",
    title: overrides.id,
    providerId: "codex",
    modelSelection,
    continuationIdentity: null,
    model: "gpt-test",
    reasoningEffort: "",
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
    lastViewedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    latestTurn: null,
    pendingApproval: false,
    pendingInput: false,
    ...overrides,
  };
}

function makeSnapshot(conversations: ConversationShell[]): AppSnapshot {
  return {
    projects: [{
      id: "proj-1",
      name: "Project",
      path: "/tmp/project",
      normalizedPath: "/tmp/project",
      repositoryIdentity: null,
      repositoryRoot: "/tmp/project",
      repositoryRelativePath: ".",
      groupingMode: "repository",
      gitRepositoryLimit: 10,
      color: "#000000",
      status: "ready",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }],
    conversations,
    archivedConversationRefs: [],
    archivedDelegatedChildren: [],
    archivedConversationCount: 0,
    runs: [],
    providers: [],
    promptPresets: [],
    customAgents: [],
    todos: [],
    library: { categories: [], savedAnswers: [] },
    watchers: [],
    settings: {} as AppSnapshot["settings"],
    activeProjectId: "proj-1",
    activeConversationId: null,
  };
}

describe("WS-A renderer subagent visibility and lineage-aware navigation", () => {
  it("rolls subagent approval/input notifications onto root listed ancestor and suppresses completion/failure notices", () => {
    const showThreadNotification = vi.fn(async () => true);
    let activateListener: ((conversationId: string) => void) | null = null;
    const previousInertia = window.inertia;
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        ...previousInertia,
        showThreadNotification,
        onThreadNotificationActivated: (listener: (conversationId: string) => void) => {
          activateListener = listener;
          return () => { activateListener = null; };
        },
      },
    });
    try {
      const root = makeShell({ id: "root-1", title: "Root", status: "running" });
      const child = makeShell({
        id: "child-1",
        title: "Child",
        status: "running",
        relationshipToParent: "subagent",
        delegatedFrom: { parentConversationId: "root-1" },
      });
      const grandchild = makeShell({
        id: "grandchild-1",
        title: "Grandchild",
        status: "running",
        relationshipToParent: "subagent",
        delegatedFrom: { parentConversationId: "child-1" },
      });
      const onActivate = vi.fn();
      const emptySplit = new Set<string>();
      const view = render(
        <ThreadNotifications
          snapshot={makeSnapshot([root, child, grandchild])}
          documentActive={false}
          activeConversationVisible={false}
          splitConversationIds={emptySplit}
          enabled
          onActivate={onActivate}
        />,
      );

      view.rerender(
        <ThreadNotifications
          snapshot={makeSnapshot([
            root,
            { ...child, status: "completed", completedAt: "2026-01-01T00:05:00.000Z" },
            { ...grandchild, status: "failed" },
          ])}
          documentActive={false}
          activeConversationVisible={false}
          splitConversationIds={emptySplit}
          enabled
          onActivate={onActivate}
        />,
      );
      expect(showThreadNotification).not.toHaveBeenCalled();

      const approvalSnapshot = makeSnapshot([
        root,
        { ...child, status: "completed", completedAt: "2026-01-01T00:05:00.000Z" },
        { ...grandchild, status: "needs-input", attentionKind: "approval" },
      ]);
      view.rerender(
        <ThreadNotifications
          snapshot={approvalSnapshot}
          documentActive={false}
          activeConversationVisible={false}
          splitConversationIds={emptySplit}
          enabled
          onActivate={onActivate}
        />,
      );
      expect(showThreadNotification).toHaveBeenCalledWith({
        conversationId: "root-1",
        kind: "approval",
      });

      act(() => {
        activateListener?.("root-1");
      });
      expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: "grandchild-1" }));
      view.unmount();
    } finally {
      Object.defineProperty(window, "inertia", { configurable: true, value: previousInertia });
    }
  });

  it("excludes subagents from completion sounds and sidebar task counts but counts them as running chats for update-everything", () => {
    const root = makeShell({ id: "root-1", status: "running" });
    const subagent = makeShell({
      id: "sub-1",
      status: "running",
      relationshipToParent: "subagent",
      delegatedFrom: { parentConversationId: "root-1" },
      latestTurn: {
        id: "t-1",
        runId: "r-1",
        status: "running",
        providerId: "codex",
        harnessId: "codex-app-server",
        backendProfileId: "native:codex:app-server",
        modelSelection: root.modelSelection,
        continuationIdentity: {
          harnessId: "codex-app-server",
          backendProfileId: "native:codex:app-server",
          backendConfigurationRevision: 1,
          endpointIdentity: "native:codex",
          modelIdentity: "gpt-test",
        },
        model: "gpt-test",
        reasoningEffort: "",
        requestedAt: "2026-01-01T00:00:00.000Z",
        startedAt: "2026-01-01T00:00:00.000Z",
        completedAt: null,
        terminalReason: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const prev = new Map([[root.id, root], [subagent.id, subagent]]);
    const soundSettings = { ...DEFAULT_COMPLETION_SOUND, enabled: true, minimumDurationSeconds: 0 };
    const nextSnap = makeSnapshot([
      root,
      { ...subagent, status: "completed", completedAt: "2026-01-01T00:01:00.000Z" },
    ]);
    expect(completionSoundTriggered(nextSnap, prev, new Map(), soundSettings, new Set())).toBe(false);

    const plan = updateEverythingPlan({
      snapshot: makeSnapshot([root, subagent]),
      statuses: new Map([
        ["codex", {
          providerId: "codex",
          installedVersion: "0.170.0",
          latestVersion: "0.172.0",
          versionStatus: "update-available",
          updateAvailability: "available",
          installMethod: "npm",
        } as never],
      ]),
      operations: new Map(),
      appStatus: null,
    });
    expect(plan?.runningChats).toBe(1);
    expect(plan?.continuingChats).toBe(1);

    const count = tasksNeedingYou({
      todos: [{
        id: "todo-1",
        title: "Check",
        note: "",
        priority: null,
        dueDate: null,
        dueTime: null,
        projectId: "proj-1",
        conversationId: subagent.id,
        linkedAt: "2026-01-01T00:00:00.000Z",
        sourceConversationId: null,
        completedAt: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }],
      conversations: [{ ...subagent, status: "needs-input", attentionKind: "approval" }],
      threadViews: new Map([[subagent.id, { status: "approval" }]]),
      projectIds: new Set(["proj-1"]),
      now: Date.now(),
    });
    expect(count).toBe(0);
  });

  it("routes subagents through openLineageAware to root plus delegated agent panel without selecting the child", () => {
    const root = makeShell({ id: "11111111-1111-4111-8111-111111111111", title: "Root" });
    const child = makeShell({
      id: "22222222-2222-4222-8222-222222222222",
      title: "Child",
      relationshipToParent: "subagent",
      delegatedFrom: { parentConversationId: root.id },
    });
    const snapshot = makeSnapshot([root, child]);
    const selectConversation = vi.fn();
    const opened: string[] = [];
    const unregister = registerPanelTabHost(root.id, {
      isOpen: () => false,
      open: (surface) => { opened.push(surface); },
    });
    try {
      expect(openLineageAware(child, snapshot, selectConversation)).toBe(true);
      expect(selectConversation).toHaveBeenCalledWith(root);
      expect(selectConversation).not.toHaveBeenCalledWith(child);
      expect(opened).toEqual([delegatedAgentSurface(child.id)]);
    } finally {
      unregister();
    }

    selectConversation.mockClear();
    expect(openLineageAware(child, snapshot, selectConversation)).toBe(true);
    expect(selectConversation).toHaveBeenCalledWith(root);
    expect(takePendingReopen(root.id)).toBe(delegatedAgentSurface(child.id));
  });

  it("opens a subagent of an archived root on that root, like the archived root itself", () => {
    const root = makeShell({ id: "33333333-3333-4333-8333-333333333333", title: "Archived root", archivedAt: "2026-01-02T00:00:00.000Z" });
    const child = makeShell({
      id: "44444444-4444-4444-8444-444444444444",
      title: "Child",
      relationshipToParent: "subagent",
      delegatedFrom: { parentConversationId: root.id },
    });
    const selectConversation = vi.fn();
    expect(openLineageAware(child, makeSnapshot([root, child]), selectConversation)).toBe(true);
    expect(selectConversation).toHaveBeenCalledWith(root);
    expect(takePendingReopen(root.id)).toBe(delegatedAgentSurface(child.id));
    expect(openLineageAware(child, makeSnapshot([child]), selectConversation)).toBe(false);
  });

  it("mentions agent subtree count in conversationDeletionPrompt and keeps archived subagents out of archivedConversationRefs", () => {
    const root = makeShell({ id: "root-1", title: "Main thread" });
    const liveChild = makeShell({
      id: "child-1",
      relationshipToParent: "subagent",
      delegatedFrom: { parentConversationId: "root-1" },
    });
    const grandchild = makeShell({
      id: "grandchild-1",
      relationshipToParent: "subagent",
      delegatedFrom: { parentConversationId: "child-1" },
    });
    const snapshot = makeSnapshot([root, liveChild, grandchild]);
    expect(conversationDeletionPrompt(root, snapshot)).toBe(
      "Delete “Main thread” and its 2 agents? This cannot be undone.",
    );
    expect(conversationDeletionPrompt(root, makeSnapshot([root]))).toBe(
      "Delete “Main thread”? This cannot be undone.",
    );

    const projected = applyConversationShellEvent(makeSnapshot([root, liveChild]), {
      type: "conversation.shell.updated",
      conversation: { ...liveChild, archivedAt: "2026-01-02T00:00:00.000Z" },
      runs: [],
    });
    expect(projected.conversations.map(({ id }) => id)).toEqual([root.id]);
    expect(projected.archivedConversationRefs).toEqual([]);
    expect(projected.archivedDelegatedChildren?.map(({ id }) => id)).toEqual([liveChild.id]);
  });
});
