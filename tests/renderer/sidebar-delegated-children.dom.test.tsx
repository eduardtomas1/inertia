import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sorts = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../src/renderer/src/utils/sidebarModel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/utils/sidebarModel")>();
  return {
    ...actual,
    sortSidebarThreadViews: (...args: Parameters<typeof actual.sortSidebarThreadViews>) => {
      sorts.count += 1;
      return actual.sortSidebarThreadViews(...args);
    },
  };
});

import { Sidebar } from "../../src/renderer/src/components/Sidebar";
import { loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import { setWorkingShelfEnabled } from "../../src/renderer/src/components/sidebar/sidebarPreferences";
import type { SidebarProps } from "../../src/renderer/src/components/sidebar/SidebarProps";
import type { AppSnapshot, ArchivedDelegatedChild, ConversationShell, Project, WorkspaceRun } from "../../src/shared/contracts";
import { defaultSettings } from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import { fixedWorkScope, profileActionSpies } from "./work-scope-fixtures";

beforeAll(async () => { await loadThreadActions(); });
afterEach(() => {
  vi.useRealTimers();
  window.localStorage.removeItem("inertia:sidebar:work-sections:v1");
  setWorkingShelfEnabled(true);
});

const NOW = new Date(2026, 10, 29, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  setWorkingShelfEnabled(false);
});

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

const PROJECTS = [project];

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

function snapshot(
  conversations: ConversationShell[],
  activeConversationId: string | null,
  runs: WorkspaceRun[] = [],
  archivedDelegatedChildren: ArchivedDelegatedChild[] = [],
): AppSnapshot {
  return {
    archivedDelegatedChildren,
    projects: PROJECTS,
    conversations,
    runs,
    providers: [],
    settings: defaultSettings,
    activeProjectId: project.id,
    activeConversationId,
  };
}

function renderSidebar(conversations: ConversationShell[], activeConversationId: string | null = null, runs: WorkspaceRun[] = []) {
  const props: SidebarProps = {
    snapshot: snapshot(conversations, activeConversationId, runs),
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
    workScope: fixedWorkScope(),
    profileActions: profileActionSpies(),
  };
  const view = render(<Sidebar {...props} />);
  return {
    ...view,
    props,
    rerenderSnapshot(conversationsNext: ConversationShell[], active: string | null, runsNext: WorkspaceRun[] = runs,
      archived: ArchivedDelegatedChild[] = []) {
      view.rerender(<Sidebar {...props} snapshot={snapshot(conversationsNext, active, runsNext, archived)} />);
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
    expect(screen.getByRole("button", { name: /^Coordinate the release,/u })).toHaveAccessibleName(/, Waiting, 1 subagent running/u);
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "working");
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
    expect(screen.getByRole("button", { name: "Settled 1" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Snoozed 1" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settled 1" }));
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

  it("highlights the root and rolls up a grandchild's approval through an archived intermediate child", () => {
    const parent = shell("parent", "Coordinate the release", { updatedAt: earlier });
    const plain = shell("plain", "Plain chat", { updatedAt: later });
    const grandchild = shell("grandchild", "Delegated grandchild", { ...under("child"), status: "needs-input", attentionKind: "approval" });
    const archivedChild: ArchivedDelegatedChild = {
      id: "child", projectId: project.id, title: "Archived child", providerId: "codex", modelLabel: null,
      createdAt: NOW.toISOString(), archivedAt: NOW.toISOString(), delegatedFrom: { parentConversationId: "parent" }, latestTurn: null,
    };
    const view = renderSidebar([parent, plain, grandchild]);
    view.rerenderSnapshot([parent, plain, grandchild], "grandchild", [], [archivedChild]);
    const parentRow = () => screen.getByRole("button", { name: /^Coordinate the release,/u });
    expect(parentRow()).toHaveAttribute("aria-current", "page");
    view.rerenderSnapshot([parent, plain, { ...grandchild, pendingApproval: true }], "plain", [], [archivedChild]);
    expect(parentRow()).toHaveAccessibleName(/, Approval/u);
    expect(rowTitles()).toEqual(["Coordinate the release", "Plain chat"]);
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "attention");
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
    const waiting = screen.getByRole("button", { name: /^Coordinate the release,/u });
    expect(waiting).not.toHaveAccessibleName(/Approval/u);
    expect(waiting).toHaveAccessibleName(/, Waiting, 1 subagent running/u);
    expect(waiting.closest(".activity-thread")).toHaveClass("status-waiting");
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "working");
    act(() => view.rerenderSnapshot([parent, plain, { ...child, pendingApproval: false, status: "completed", attentionKind: null }], null));
    expect(rowTitles()).toEqual(["Plain chat", "Coordinate the release"]);
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "idle");
  });

  it("badges a parent row with the count of its running subagents", () => {
    const parent = shell("parent", "Coordinate the release");
    const plain = shell("plain", "Plain chat");
    const view = renderSidebar([parent, plain, shell("child", "Delegated child", { ...under("parent"), status: "completed" })]);
    expect(document.querySelector(".sidebar-subagent-badge")).toBeNull();
    view.rerenderSnapshot([
      parent,
      plain,
      shell("child", "Delegated child", { ...under("parent"), status: "running" }),
      shell("child-2", "Second child", { ...under("parent"), status: "running" }),
    ], null);
    const parentButton = screen.getByRole("button", { name: /^Coordinate the release,/u });
    expect(parentButton.getAttribute("aria-label")).toContain("2 subagents running");
    const parentRow = parentButton.closest(".activity-thread")!;
    const badge = within(parentRow as HTMLElement).getByRole("img", { name: "2 subagents running" });
    expect(badge).toHaveClass("sidebar-subagent-badge");
    expect(badge).toHaveTextContent(/^2$/u);
    expect(badge.querySelector("svg")).not.toBeNull();
    const plainRow = screen.getByRole("button", { name: /^Plain chat,/u }).closest(".activity-thread")!;
    expect(plainRow.querySelector(".sidebar-subagent-badge")).toBeNull();
    view.rerenderSnapshot([parent, plain, shell("child", "Delegated child", { ...under("parent"), status: "needs-input" })], null);
    expect(screen.getByRole("img", { name: "1 subagent running" })).toHaveTextContent(/^1$/u);
  });

  it("shows a finished or settled parent as waiting while its subagents run, as T3 does", () => {
    const parent = shell("parent", "Coordinate the release", { status: "completed", settledAt: earlier });
    const plain = shell("plain", "Plain chat");
    const view = renderSidebar([parent, plain, shell("child", "Delegated child", { ...under("parent"), status: "completed" })]);
    expect(rowTitles()).toEqual(["Plain chat"]);
    view.rerenderSnapshot([parent, plain, shell("child", "Delegated child", { ...under("parent"), status: "running" })], null);
    const row = screen.getByRole("button", { name: /^Coordinate the release,/u });
    expect(row).toHaveAccessibleName(/, Waiting, 1 subagent running/u);
    expect(row.closest("[data-work-section]")).toHaveAttribute("data-work-section", "recent");
    view.rerenderSnapshot([parent, plain, shell("child", "Delegated child", { ...under("parent"), status: "completed" })], null);
    expect(rowTitles()).toEqual(["Plain chat"]);
  });

  it("files a waiting parent in the Working shelf when the shelf is on", () => {
    setWorkingShelfEnabled(true);
    const parent = shell("parent", "Coordinate the release", { status: "completed" });
    const plain = shell("plain", "Plain chat");
    renderSidebar([parent, plain, shell("child", "Delegated child", { ...under("parent"), status: "running" })]);
    const shelf = document.querySelector<HTMLElement>(".sidebar-working-shelf")!;
    expect(within(shelf).getByRole("button", { name: /^Working\b/u })).toBeVisible();
    fireEvent.click(within(shelf).getByRole("button", { name: /^Working\b/u }));
    expect(within(shelf).getByRole("button", { name: /^Coordinate the release,/u }))
      .toHaveAccessibleName(/, Waiting, 1 subagent running/u);
    expect(rowTitles().sort()).toEqual(["Coordinate the release", "Plain chat"]);
  });

  it("brings a settled parent out of Done while its child waits on an approval", () => {
    const parent = shell("parent", "Coordinate the release", { settledAt: earlier });
    const plain = shell("plain", "Plain chat");
    const child = shell("child", "Delegated child", { ...under("parent"), status: "needs-input", attentionKind: "approval" });
    const view = renderSidebar([parent, plain, child]);
    expect(rowTitles()).toEqual(["Plain chat"]);
    expect(screen.getByRole("button", { name: "Settled 1" })).toBeVisible();
    view.rerenderSnapshot([parent, plain, { ...child, pendingApproval: true }], null);
    expect(rowTitles()).toEqual(["Coordinate the release", "Plain chat"]);
    expect(screen.getByRole("button", { name: /^Coordinate the release,/u }).closest("[data-work-section]"))
      .toHaveAttribute("data-work-section", "recent");
    expect(screen.queryByRole("button", { name: /^Settled/u })).toBeNull();
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "attention");
  });

  it("brings back a parent whose own run was dismissed while its child waits on an approval", () => {
    const parent = shell("parent", "Coordinate the release");
    const run: WorkspaceRun = {
      id: "parent-run", kind: "agent", projectId: project.id, conversationId: "parent", actionId: null, label: "Parent run",
      detail: null, status: "succeeded", attentionState: "dismissed", canStop: false, port: null,
      startedAt: earlier, finishedAt: earlier,
    };
    const child = shell("child", "Delegated child", under("parent"));
    const view = renderSidebar([parent, child], null, [run]);
    expect(rowTitles()).toEqual([]);
    view.rerenderSnapshot([parent, { ...child, pendingApproval: true }], null);
    expect(screen.getByRole("button", { name: /^Coordinate the release,/u })).toHaveAccessibleName(/, Approval/u);
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "attention");
  });

  it("keeps the parent's own run actions when a child approval rolls up", async () => {
    const parent = shell("parent", "Coordinate the release");
    const run: WorkspaceRun = {
      id: "parent-run", kind: "agent", projectId: project.id, conversationId: "parent", actionId: null, label: "Parent run",
      detail: null, status: "succeeded", attentionState: "seen", canStop: false, port: null,
      startedAt: earlier, finishedAt: earlier,
    };
    renderSidebar([parent, shell("child", "Delegated child", { ...under("parent"), pendingApproval: true })], null, [run]);
    const row = screen.getByRole("button", { name: /^Coordinate the release,/u });
    expect(row).toHaveAccessibleName(/, Approval/u);
    fireEvent.contextMenu(row);
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Acknowledge" })).toBeNull();
  });

  it("rolls up a child question addressed to the user but not one the parent agent can answer", () => {
    const parent = shell("parent", "Coordinate the release", { settledAt: earlier });
    const child = shell("child", "Delegated child", { ...under("parent"), status: "needs-input", attentionKind: "input", pendingInput: true });
    const view = renderSidebar([parent, child]);
    expect(rowTitles()).toEqual([]);
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "idle");
    view.rerenderSnapshot([parent, { ...child, pendingUserInput: true }], null);
    const row = screen.getByRole("button", { name: /^Coordinate the release,/u });
    expect(row).toHaveAccessibleName(/, Input/u);
    expect(row.closest(".activity-thread")).toHaveClass("status-input");
    expect(document.querySelector("[data-activity]")).toHaveAttribute("data-activity", "attention");
    view.rerenderSnapshot([parent, { ...child, pendingInput: true, pendingUserInput: true, pendingApproval: true }], null);
    expect(screen.getByRole("button", { name: /^Coordinate the release,/u })).toHaveAccessibleName(/, Approval/u);
  });

  it("does not re-sort listed rows when only a hidden child's shell changes", () => {
    const parent = shell("parent", "Coordinate the release");
    const plain = shell("plain", "Plain chat");
    const child = shell("child", "Delegated child", { ...under("parent"), pendingApproval: true });
    const view = renderSidebar([parent, child, plain]);
    const before = sorts.count;
    view.rerenderSnapshot([parent, { ...child, title: "Renamed child", updatedAt: later }, plain], null);
    view.rerenderSnapshot([{ ...child, status: "running", updatedAt: later }, parent, plain], null);
    expect(sorts.count).toBe(before);
    view.rerenderSnapshot([parent, { ...child, pendingApproval: false }, plain], null);
    expect(sorts.count).toBe(before + 1);
    view.rerenderSnapshot([parent, { ...child, pendingApproval: false }, { ...plain, title: "Renamed plain" }], null);
    expect(sorts.count).toBe(before + 2);
  });
});
