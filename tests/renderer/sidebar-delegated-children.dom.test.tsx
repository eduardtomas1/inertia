import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { Sidebar } from "../../src/renderer/src/components/Sidebar";
import { loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import type { SidebarProps } from "../../src/renderer/src/components/sidebar/SidebarProps";
import type { AppSnapshot, ConversationShell, Project } from "../../src/shared/contracts";
import { defaultSettings } from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

beforeAll(async () => { await loadThreadActions(); });
afterEach(() => { vi.useRealTimers(); });

const NOW = new Date(2026, 10, 29, 12);

const project: Project = {
  id: "project-studio",
  name: "Studio",
  path: "/workspace/studio",
  normalizedPath: "/workspace/studio",
  repositoryIdentity: null,
  repositoryRoot: "/workspace/studio",
  repositoryRelativePath: ".",
  groupingMode: null,
  gitRepositoryLimit: 128,
  color: "#5661d8",
  status: "working",
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
};

function shell(id: string, title: string, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return {
    id,
    projectId: project.id,
    title,
    providerId: "codex",
    modelSelection: providerNativeModelSelection({ providerId: "codex" }),
    continuationIdentity: null,
    model: "",
    reasoningEffort: "",
    interactionMode: "build",
    accessMode: "supervised",
    status: "idle",
    attentionKind: null,
    branch: null,
    worktreePath: null,
    providerSessionId: null,
    archivedAt: null,
    settledAt: null,
    completedAt: null,
    lastViewedAt: NOW.toISOString(),
    pinnedAt: null,
    snoozedUntil: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    latestTurn: null,
    pendingApproval: false,
    pendingInput: false,
    ...overrides,
  };
}

function under(parentConversationId: string): Partial<ConversationShell> {
  return { delegatedFrom: { parentConversationId } };
}

function snapshot(conversations: ConversationShell[], activeConversationId: string | null): AppSnapshot {
  return {
    projects: [project],
    conversations,
    runs: [],
    providers: [],
    settings: defaultSettings,
    activeProjectId: project.id,
    activeConversationId,
  };
}

function renderSidebar(conversations: ConversationShell[], activeConversationId: string | null = null) {
  const props: SidebarProps = {
    snapshot: snapshot(conversations, activeConversationId),
    connectionStatus: "online",
    view: "workspace",
    open: true,
    busy: false,
    layoutWidth: 276,
    onClose: vi.fn(),
    onViewChange: vi.fn(),
    onOpenHome: vi.fn(),
    onImportProject: vi.fn(),
    onSelectConversation: vi.fn(),
    splitConversationIds: new Set(),
    onOpenConversationInSplit: vi.fn(),
    onCloseConversationSplit: vi.fn(),
    onCreateConversation: vi.fn(),
    onChooseNewChatProject: vi.fn(),
    onOpenMultiSpawn: vi.fn(),
    onOpenDailyWork: vi.fn(),
    dailyWorkOpen: false,
    onRenameConversation: vi.fn(),
    onPinConversation: vi.fn(),
    onSnoozeConversation: vi.fn(),
    onArchiveConversation: vi.fn(),
    onSettleConversation: vi.fn(),
    onRestoreConversation: vi.fn(),
    onDeleteConversation: vi.fn(),
    onAcknowledgeRun: vi.fn(),
    onDismissRun: vi.fn(),
    onOpenProject: vi.fn(),
    onRenameProject: vi.fn(),
    onSetProjectGrouping: vi.fn(),
    onSetProjectGitRepositoryLimit: vi.fn(),
    onRemoveProject: vi.fn(),
    projectScopeId: null,
    onProjectScopeChange: vi.fn(),
  };
  const view = render(<Sidebar {...props} />);
  return {
    ...view,
    props,
    rerenderSnapshot(conversationsNext: ConversationShell[], active: string | null) {
      view.rerender(<Sidebar {...props} snapshot={snapshot(conversationsNext, active)} />);
    },
  };
}

function rowTitles(): string[] {
  return [...document.querySelectorAll(".activity-thread-title")].map((title) => title.textContent ?? "");
}

const later = new Date(NOW.getTime() + 60 * 60_000).toISOString();
const earlier = new Date(NOW.getTime() - 60_000).toISOString();

describe("delegated children in the sidebar", () => {
  it("lists parents, plain chats and managed chats but no delegated child in any section", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    renderSidebar([
      shell("parent", "Coordinate the release"),
      shell("plain", "Plain chat"),
      shell("managed", "Top-level chat started by an agent", { delegatedFrom: null }),
      shell("child-working", "Child that is working", { ...under("parent"), status: "running" }),
      shell("child-failed", "Child that failed", { ...under("parent"), status: "failed" }),
      shell("child-pinned", "Child that is pinned", { ...under("parent"), pinnedAt: earlier }),
      shell("child-unread", "Child with an unread completion", { ...under("parent"), completedAt: later }),
      shell("grandchild", "Grandchild", under("child-working")),
    ]);
    expect(rowTitles().sort()).toEqual(["Coordinate the release", "Plain chat", "Top-level chat started by an agent"]);
    expect(screen.queryByText(/^Child /u)).toBeNull();
    expect(screen.queryByText("Grandchild")).toBeNull();
    expect(document.querySelector(".is-unread")).toBeNull();
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "idle");
  });

  it("keeps children out of the Done and Snoozed shelves and their counts", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    renderSidebar([
      shell("parent", "Coordinate the release"),
      shell("settled", "Settled chat", { settledAt: earlier }),
      shell("snoozed", "Snoozed chat", { snoozedUntil: later }),
      shell("child-settled-1", "Settled child one", { ...under("parent"), settledAt: earlier }),
      shell("child-settled-2", "Settled child two", { ...under("parent"), settledAt: earlier }),
      shell("child-snoozed", "Snoozed child", { ...under("parent"), snoozedUntil: later }),
    ]);
    expect(screen.getByRole("button", { name: "Done 1" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Snoozed 1" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Done 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Snoozed 1" }));
    expect(rowTitles().sort()).toEqual(["Coordinate the release", "Settled chat", "Snoozed chat"]);
  });

  it("never matches a child by title, branch or provider in search", () => {
    renderSidebar([
      shell("parent", "Coordinate the release"),
      shell("child", "Investigate the cache needle", { ...under("parent"), branch: "needle-branch" }),
    ]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "needle" } });
    expect(rowTitles()).toEqual([]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Coordinate" } });
    expect(rowTitles()).toEqual(["Coordinate the release"]);
  });

  it("highlights the nearest listed ancestor while a child or grandchild is open", () => {
    const conversations = [
      shell("parent", "Coordinate the release"),
      shell("plain", "Plain chat"),
      shell("child", "Delegated child", under("parent")),
      shell("grandchild", "Delegated grandchild", under("child")),
    ];
    const view = renderSidebar(conversations, "child");
    const parentRow = () => screen.getByRole("button", { name: /^Coordinate the release,/u });
    expect(parentRow()).toHaveAttribute("aria-current", "page");
    expect(parentRow().closest(".activity-thread")).toHaveClass("is-active");
    expect(screen.getByRole("button", { name: /^Plain chat,/u })).not.toHaveAttribute("aria-current");
    view.rerenderSnapshot(conversations, "grandchild");
    expect(parentRow()).toHaveAttribute("aria-current", "page");
    view.rerenderSnapshot(conversations, "plain");
    expect(parentRow()).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("button", { name: /^Plain chat,/u })).toHaveAttribute("aria-current", "page");
  });

  it("highlights no row when an open child's parent is missing or its lineage loops", () => {
    const view = renderSidebar([
      shell("plain", "Plain chat"),
      shell("orphan", "Orphan child", under("archived-parent")),
    ], "orphan");
    expect(document.querySelector('[aria-current="page"]')).toBeNull();
    view.rerenderSnapshot([
      shell("plain", "Plain chat"),
      shell("loop-a", "Loop A", under("loop-b")),
      shell("loop-b", "Loop B", under("loop-a")),
    ], "loop-a");
    expect(document.querySelector('[aria-current="page"]')).toBeNull();
    expect(rowTitles()).toEqual(["Plain chat"]);
  });

  it("moves keyboard focus between listed rows only", () => {
    renderSidebar([
      shell("first", "First chat", { updatedAt: new Date(NOW.getTime() + 2 * 60_000).toISOString() }),
      shell("child", "Delegated child", { ...under("first"), updatedAt: new Date(NOW.getTime() + 60_000).toISOString() }),
      shell("second", "Second chat"),
    ]);
    const first = screen.getByRole("button", { name: /^First chat,/u });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: /^Second chat,/u })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(first).toHaveFocus();
  });

  it("rolls a child's pending approval up onto the parent row and the activity glow", () => {
    const parent = shell("parent", "Coordinate the release", { updatedAt: earlier });
    const plain = shell("plain", "Plain chat", { updatedAt: later });
    const child = shell("child", "Delegated child", { ...under("parent"), status: "needs-input", attentionKind: "approval" });
    const view = renderSidebar([parent, plain, { ...child, pendingApproval: false, status: "failed", attentionKind: null }]);
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "idle");
    expect(screen.getByRole("button", { name: /^Coordinate the release,/u })).not.toHaveAccessibleName(/Approval/u);
    view.rerenderSnapshot([parent, plain, { ...child, pendingApproval: true }], null);
    const parentRow = screen.getByRole("button", { name: /^Coordinate the release,/u });
    expect(parentRow).toHaveAccessibleName(/, Approval/u);
    expect(parentRow.closest(".activity-thread")).toHaveClass("status-approval");
    expect(rowTitles()).toEqual(["Coordinate the release", "Plain chat"]);
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "attention");
    act(() => view.rerenderSnapshot([parent, plain, { ...child, pendingApproval: false, status: "running", attentionKind: null }], null));
    expect(screen.getByRole("button", { name: /^Coordinate the release,/u })).not.toHaveAccessibleName(/Approval/u);
    expect(rowTitles()).toEqual(["Plain chat", "Coordinate the release"]);
  });
});
