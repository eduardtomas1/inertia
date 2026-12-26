import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GitStatusSnapshot, Project, ServerEvent, WorkspaceRun } from "../../src/shared/contracts";
import { defaultSettings } from "../../src/shared/contracts/app";
import { CheckoutBranchControlProvider } from "../../src/renderer/src/components/CheckoutBranchControl";
import { Composer } from "../../src/renderer/src/components/Composer";
import { buildDraftConversation, buildNewConversationPayload } from "../../src/renderer/src/lib/newConversation";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { useConversationPaneLayout } from "../../src/renderer/src/hooks/useConversationPaneLayout";
import type { InertiaConnection } from "../../src/renderer/src/hooks/useInertiaConnection";
import { useSplitPaneScenes } from "../../src/renderer/src/hooks/useSplitPaneScenes";
import type { SplitPanes } from "../../src/renderer/src/hooks/useSplitPanes";
import { composerProps } from "./composer-fixtures";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";

const now = "2026-09-15T10:00:00.000Z";
const project: Project = {
  id: "61616161-6161-4161-8161-616161616161",
  name: "Project",
  path: "/workspace/project",
  normalizedPath: "/workspace/project",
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
const conversation = (id: string) => ({
  ...buildDraftConversation(buildNewConversationPayload(project.id, defaultSettings), { id, now }),
  title: id,
});
const primary = conversation("primary");
const secondary = conversation("secondary");
const split = {
  pinned: { secondary, tertiary: null, quaternary: null },
  visibleOwners: ["secondary"],
  layout: { axis: "columns", ratio: 50, first: { owner: "primary" }, second: { owner: "secondary" } },
  commitLayout: vi.fn(), closePane: vi.fn(), setPaneConversation: vi.fn(), updateSplitConversationId: vi.fn(),
} as unknown as SplitPanes;
const pendingCommand = (): Promise<ServerEvent> => new Promise<ServerEvent>(() => undefined);
const connection: InertiaConnection = {
  snapshot: null,
  runtimeGeneration: null,
  status: "offline",
  error: null,
  runtimeStopped: null,
  restartRuntime: async () => undefined,
  databaseRecoveryNotice: null,
  dismissDatabaseRecoveryNotice: () => undefined,
  clearError: () => undefined,
  sendCommand: pendingCommand,
  subscribe: () => () => undefined,
  pendingInteractions: new PendingInteractionStore(),
};
const shared = {
  snapshotProjects: [project], settings: defaultSettings, connection,
  providerMaintenance: { statuses: new Map(), operations: new Map() },
  backendProfileActions: {}, appUpdate: {},
  busyAction: null, setBusyAction: vi.fn(), setActionError: vi.fn(), gitRefreshVersion: 0,
  request: pendingCommand, actions: {}, sendingConversationIds: new Set<string>(), onTerminal: vi.fn(),
} as unknown as Parameters<typeof useSplitPaneScenes>[0]["shared"];

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: {
      onPreviewState: vi.fn(() => () => undefined),
      previewConnect: vi.fn(() => new Promise(() => undefined)),
      previewClose: vi.fn(async () => undefined),
    },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "inertia");
});

it.each(["primary", "secondary"] as const)("reports the open launcher for the %s pane without a selected surface", (owner) => {
  const hook = renderHook(() => {
    const primaryLayout = useConversationPaneLayout(primary.id);
    return useSplitPaneScenes({
      split, shared, visible: true, conversation: primary, project, primaryLayout,
      openConversationInWindow: vi.fn(), openPrimaryWorkspaceRunPreview: vi.fn(), openInMainView: vi.fn(() => true),
    });
  });
  const pane = () => hook.result.current.splitScene!.panes.find((entry) => entry.owner === owner)!;
  const other = () => hook.result.current.splitScene!.panes.find((entry) => entry.owner !== owner)!;
  expect(pane().toolsOpen).toBe(false);
  expect(other().toolsOpen).toBe(false);

  act(() => pane().onToggleTools());

  expect(JSON.parse(window.localStorage.getItem(`inertia:layout:split-pane-panel:${owner}:v1`)!))
    .toEqual({ isOpen: true, surfaces: [], activeSurfaceId: null });
  expect(pane().toolsOpen).toBe(true);
  expect(other().toolsOpen).toBe(false);

  act(() => pane().onToggleTools());

  expect(pane().toolsOpen).toBe(false);
  expect(other().toolsOpen).toBe(false);
});

it("marks a split chat's finished run seen only while its window is focused and its latest reply is in view", () => {
  const request = vi.fn<(command: { type: string }) => Promise<ServerEvent>>(pendingCommand);
  const run: WorkspaceRun = {
    id: "71717171-7171-4171-8171-717171717171", kind: "agent", projectId: project.id, conversationId: secondary.id, actionId: null,
    label: "Codex", detail: null, status: "succeeded", attentionState: "unseen", canStop: false, port: null, startedAt: now, finishedAt: now,
  };
  const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const hook = renderHook(({ version }: { version: number }) => {
    const primaryLayout = useConversationPaneLayout(primary.id);
    return useSplitPaneScenes({
      split, visible: true, conversation: primary, project, primaryLayout,
      shared: { ...shared, request, connection: { ...connection, snapshot: { runs: [run], conversations: [], projects: [project], providers: [] } as never }, attentionObstructed: false, attentionVisibilityVersion: version },
      openConversationInWindow: vi.fn(), openPrimaryWorkspaceRunPreview: vi.fn(), openInMainView: vi.fn(() => true),
    });
  }, { initialProps: { version: 0 } });
  const pane = () => hook.result.current.splitScene!.panes.find((entry) => entry.owner === "secondary")!;
  const marked = () => request.mock.calls.filter(([command]) => command.type === "activity.mark-seen");
  act(() => pane().scene!.chat.onLatestContentVisibilityChange?.(true));
  expect(marked()).toEqual([]);
  focused.mockReturnValue(true);
  hook.rerender({ version: 1 });
  expect(marked()).toEqual([[{ type: "activity.mark-seen", payload: { runId: run.id } }]]);
  focused.mockRestore();
});

it("hands the secondary pane its own checkout so a detached HEAD shows in its composer", async () => {
  const detached = {
    isRepository: true, root: project.path, branch: null, upstream: null, ahead: 0, behind: 0,
    hasRemote: false, files: [], insertions: 0, deletions: 0,
  } satisfies GitStatusSnapshot;
  const request = vi.fn((command: CommandWithoutId): Promise<ServerEvent> => command.type === "git.refresh"
    ? Promise.resolve({ type: "request.result", requestId: "git", result: { kind: "git.status", status: detached } } as unknown as ServerEvent)
    : pendingCommand());
  const online = { ...shared, connection: { ...connection, status: "online" }, request } as typeof shared;
  const hook = renderHook(() => {
    const primaryLayout = useConversationPaneLayout(primary.id);
    return useSplitPaneScenes({
      split, shared: online, visible: true, conversation: primary, project, primaryLayout,
      openConversationInWindow: vi.fn(), openPrimaryWorkspaceRunPreview: vi.fn(), openInMainView: vi.fn(() => true),
    });
  });
  const scene = () => hook.result.current.splitScene!.panes.find((entry) => entry.owner === "secondary")!.scene!;
  await waitFor(() => expect(scene().checkoutBranch?.gitStatus).toEqual(detached));

  render(
    <CheckoutBranchControlProvider value={scene().checkoutBranch!}>
      <Composer {...composerProps(secondary, { checkoutBranch: scene().chat.checkoutBranch })} />
    </CheckoutBranchControlProvider>,
  );
  expect(scene().chat.checkoutBranch).toBeNull();
  expect(screen.getByRole("group", { name: "Chat checkout context" })).toHaveAttribute("data-checkout-context", "branch");
  expect(await screen.findByRole("button", { name: "Detached HEAD, create or check out a branch" })).toBeInTheDocument();
});

it("gives a pinned split chat its own lineage with the task controls and the pane's opener", () => {
  const delegated = { ...conversation("secondary-child"), delegatedFrom: { parentConversationId: secondary.id } };
  const archivedChildren = [{
    id: "secondary-archived", projectId: project.id, title: "Archived audit", providerId: "codex" as const, modelLabel: null,
    createdAt: now, archivedAt: now, delegatedFrom: { parentConversationId: secondary.id }, latestTurn: null,
  }];
  const snapshot = {
    projects: [project], conversations: [primary, secondary, delegated], archivedDelegatedChildren: archivedChildren,
    runs: [], providers: [], backendProfiles: [], backendDefaults: [], settings: defaultSettings,
    activeProjectId: project.id, activeConversationId: primary.id,
  };
  const withSnapshot = { ...shared, connection: { ...connection, snapshot } } as unknown as typeof shared;
  const hook = renderHook(() => {
    const primaryLayout = useConversationPaneLayout(primary.id);
    return useSplitPaneScenes({
      split, shared: withSnapshot, visible: true, conversation: primary, project, primaryLayout,
      openConversationInWindow: vi.fn(), openPrimaryWorkspaceRunPreview: vi.fn(), openInMainView: vi.fn(() => true),
    });
  });
  const chat = hook.result.current.splitScene!.panes.find((entry) => entry.owner === "secondary")!.scene!.chat;
  expect(chat.lineage).toMatchObject({ conversations: snapshot.conversations, archivedChildren });
  expect(chat.lineage!.openAgent).toBe(chat.delegatedAgentOpener!.openAgent);
  expect(chat.lineage!.run).toBe(chat.onDelegationCommand);
});

it("lets a pinned split chat maximize its stacked panel over its own chat and restore it", () => {
  const hook = renderHook(() => {
    const primaryLayout = useConversationPaneLayout(primary.id);
    return useSplitPaneScenes({
      split, shared, visible: true, conversation: primary, project, primaryLayout,
      openConversationInWindow: vi.fn(), openPrimaryWorkspaceRunPreview: vi.fn(), openInMainView: vi.fn(() => true),
    });
  });
  const pane = () => hook.result.current.splitScene!.panes.find((entry) => entry.owner === "secondary")!;
  act(() => pane().onToggleTools());
  const tools = () => pane().scene!.tools!;
  expect(tools().panel.maximized).toBe(false);
  expect(pane().scene!.resizeHandle).not.toBeNull();
  act(() => tools().panel.onToggleMaximize!());
  expect(tools().panel.maximized).toBe(true);
  expect(pane().scene!.resizeHandle).toBeNull();
  act(() => tools().panel.onToggleMaximize!());
  expect(tools().panel.maximized).toBe(false);
});
