import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { ActivityThreadRow } from "../../src/renderer/src/components/sidebar/ActivityThreadRow";
import { loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import {
  vignetteChat,
  vignetteProject,
  vignetteRowContext,
} from "../../src/renderer/src/components/whats-new/vignettes/sidebarFixtures";

import { sidebarTasksLabel, tasksNeedingYou } from "../../src/renderer/src/components/sidebar/sidebarTaskCount";
import { currentChatDrag } from "../../src/renderer/src/utils/chatDrag";
import type {
  ConversationShell,
  Project,
  ServerEvent,
  WorkspaceRun,
} from "../../src/shared/contracts";
import type { Todo } from "../../src/shared/todos";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import { defaultProjectPreferences } from "../../src/shared/project-preference-defaults";
import { INTERFACE_LOCALE } from "../../src/renderer/src/lib/locale";
import { WATCHED_ID, WATCHER_ID, link } from "./watcher-fixtures";
import { resetWatcherDockStore, watcherDockStorageKey } from "../../src/renderer/src/hooks/useWatcherDock";
import { WORK_ROW_HEIGHT } from "../../src/renderer/src/hooks/useSidebarWorkIndex";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";
import { applyConversationShellEvent } from "../../src/renderer/src/utils/runtimeSnapshotProjection";
import { provideWindowPendingInteractions } from "../../src/renderer/src/utils/waitingRequests";
import {
  conversation,
  dismissedRun,
  searchField,
  project,
  renderSidebar,
  runningRun,
  SIDEBAR_WORK_SECTIONS_STORAGE_KEY,
  snapshot,
} from "./sidebar-work-fixtures";
import { profile, profileActionSpies } from "./work-scope-fixtures";

const workRenders = vi.hoisted(() => ({ statusDot: 0 }));
vi.mock("../../src/renderer/src/components/sidebar/WorkStatusDot", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/sidebar/WorkStatusDot")>();
  return {
    ...actual,
    WorkStatusDot: (props: Parameters<typeof actual.WorkStatusDot>[0]) => {
      workRenders.statusDot += 1;
      return actual.WorkStatusDot(props);
    },
  };
});

beforeAll(async () => { await loadThreadActions(); });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(SIDEBAR_WORK_SECTIONS_STORAGE_KEY);
});

describe("compact Work sidebar", () => {
  it("lists chats without a project by status like every other chat and names the chat folder", () => {
    const scratch: Project = { ...project, id: "scratch", name: "No project", workspaceKind: "scratch" };
    const ordinary = conversation("ordinary", "Build the app", new Date());
    const free = conversation("free", "Weekend plans", new Date(), { projectId: scratch.id });
    renderSidebar([ordinary, free], undefined, [], { projects: [project, scratch] });
    expect(screen.queryByRole("heading", { name: /No project/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Idle 2" })).toBeVisible();
    const freeRow = screen.getByRole("button", { name: /^Weekend plans,/ });
    expect(freeRow.closest("[data-work-section]")).toHaveAttribute("data-work-section", "idle");
    expect(freeRow.querySelector(".activity-thread-context-text")).toHaveTextContent(/^Chat folder$/u);
    expect(freeRow.querySelector(".activity-thread-branch")).toBeNull();
    expect(freeRow).toHaveAccessibleName(/, No project,/u);
    const ordinaryRow = screen.getByRole("button", { name: /^Build the app,/ });
    expect(ordinaryRow.querySelector(".activity-thread-context-text")).toHaveTextContent(/^Studio$/u);
    expect(ordinaryRow).toHaveAccessibleName(/, Repository acme-monorepo\/apps\/studio,/u);
    fireEvent.click(screen.getByRole("button", { name: "Filter work by project" }));
    expect(screen.queryByRole("option", { name: /No project/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /Studio/ }));
    expect(screen.getByRole("button", { name: /^Weekend plans,/ })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Idle 2" })).toBeVisible();
  });

  it("puts the dot, title and time on the first line and one line of context on the second", () => {
    const plain: Project = { ...project, id: "project-plain", name: "Plain", path: "/workspace/plain", normalizedPath: "/workspace/plain", repositoryIdentity: null, repositoryRoot: null, repositoryRelativePath: "." };
    const now = new Date();
    const approval = conversation("approval", "Run the migration on staging", now, { projectId: plain.id, status: "needs-input", attentionKind: "approval", pendingApproval: true });
    const isolated = conversation("isolated", "Try the parser idea", now, { projectId: plain.id, worktreePath: "/workspace/.inertia/worktrees/parser" });
    const branched = conversation("branched", "Fix the login redirect", now, { projectId: plain.id, branch: "fix/login" });
    renderSidebar([approval, isolated, branched], undefined, [], { projects: [plain] });
    const approvalRow = screen.getByRole("button", { name: /^Run the migration on staging,/u });
    expect(approvalRow).toHaveAccessibleName(/, Approval(?:,|$)/u);
    expect(approvalRow).not.toHaveTextContent("Approval");
    const topline = approvalRow.querySelector(".activity-thread-topline")!;
    expect([...topline.children].map((child) => child.className)).toEqual([
      "activity-thread-dot",
      "activity-thread-title",
      "activity-thread-time",
    ]);
    expect(topline.querySelector('.activity-thread-dot [data-work-status="approval"]')).not.toBeNull();
    expect(topline.querySelector("time")).toHaveAttribute("datetime", now.toISOString());
    expect(approvalRow.querySelector(".activity-thread-context-text")).toHaveTextContent(/^Plain$/u);
    expect(approvalRow.closest("[data-work-section]")).toHaveAttribute("data-work-section", "needs-you");
    const isolatedRow = screen.getByRole("button", { name: /^Try the parser idea,/u });
    expect(isolatedRow).toHaveAccessibleName(/, Worktree,/u);
    expect(isolatedRow.querySelector(".activity-thread-dot")).toBeEmptyDOMElement();
    expect(isolatedRow.querySelector(".activity-thread-branch")).toBeNull();
    const branchedRow = screen.getByRole("button", { name: /^Fix the login redirect,/u });
    expect(branchedRow).toHaveAccessibleName(/, Branch fix\/login,/u);
    expect(branchedRow.querySelector(".activity-thread-context-text")).toHaveTextContent(/^Plain$/u);
  });

  it("shows the pending command or the question on the second line while a chat waits on you", () => {
    const now = new Date();
    const approval = conversation("approval", "Run the migration on staging", now, { status: "needs-input", attentionKind: "approval", pendingApproval: true });
    const question = conversation("question", "Pick a database", now, { status: "needs-input", attentionKind: "input", pendingInput: true });
    const quiet = conversation("quiet", "Draft the notes", now);
    const store = new PendingInteractionStore();
    const withdraw = provideWindowPendingInteractions(store);
    try {
      renderSidebar([approval, question, quiet]);
      const approvalRow = screen.getByRole("button", { name: /^Run the migration on staging,/u });
      const questionRow = screen.getByRole("button", { name: /^Pick a database,/u });
      const contextText = (row: HTMLElement) => row.querySelector(".activity-thread-context-text");
      expect(contextText(approvalRow)).toHaveTextContent(/^Studio$/u);
      act(() => {
        store.apply({ type: "agent.approval.requested", request: { id: "approval-1", conversationId: approval.id, title: "Run a command", command: "npm run migrate -- --env staging" } } as ServerEvent);
        store.apply({ type: "agent.input.requested", request: { id: "input-1", conversationId: question.id, questions: [{ question: "Postgres or SQLite?" }] } } as ServerEvent);
        store.apply({ type: "agent.approval.requested", request: { id: "approval-2", conversationId: quiet.id, title: "Stale", command: "ignored" } } as ServerEvent);
      });
      expect(contextText(approvalRow)).toHaveTextContent(/^npm run migrate -- --env staging$/u);
      expect(contextText(approvalRow)).toHaveAttribute("data-waiting-on");
      expect(approvalRow.querySelector(".activity-thread-mark .project-monogram")).toHaveTextContent("ST");
      expect(approvalRow).toHaveAccessibleName(/, Approval, npm run migrate -- --env staging(?:,|$)/u);
      expect(contextText(questionRow)).toHaveTextContent(/^Postgres or SQLite\?$/u);
      expect(questionRow.querySelector('[data-work-status="input"]')).not.toBeNull();
      expect(contextText(screen.getByRole("button", { name: /^Draft the notes,/u }))).toHaveTextContent(/^Studio$/u);
      act(() => {
        store.apply({ type: "agent.approval.resolved", conversationId: approval.id, requestId: "approval-1" } as ServerEvent);
      });
      expect(contextText(approvalRow)).toHaveTextContent(/^Studio$/u);
    } finally {
      withdraw();
    }
  });

  it("names the secret a chat is waiting for, and stops once it is answered", () => {
    const waiting = conversation("secret", "Deploy the site", new Date(), { status: "needs-input", attentionKind: "input", pendingInput: true });
    const store = new PendingInteractionStore();
    const withdraw = provideWindowPendingInteractions(store);
    const publish = (status: string): void => act(() => store.apply({
      type: "conversation.message.persisted",
      message: { id: "message", conversationId: waiting.id, turnId: "turn", role: "system", content: "Asked for a secret: Deploy token",
        secretRequest: { requestId: "secret-1", title: "Deploy token", description: "From the hosting dashboard.", status } },
    } as unknown as ServerEvent));
    try {
      renderSidebar([waiting]);
      const row = screen.getByRole("button", { name: /^Deploy the site,/u });
      publish("pending");
      expect(row.querySelector("[data-waiting-on]")).toHaveTextContent(/^Deploy token$/u);
      expect(row).toHaveAccessibleName(/, Input, Deploy token(?:,|$)/u);
      publish("saved");
      expect(row.querySelector("[data-waiting-on]")).toBeNull();
      expect(row.querySelector(".activity-thread-context-text")).toHaveTextContent(/^Studio$/u);
    } finally {
      withdraw();
    }
  });

  it("re-renders only the row a pending request belongs to, from the requests its list supplies", () => {
    const studio = vignetteProject("Studio", "blue");
    const asking = vignetteChat("Run the migration on staging", studio, "approval", 1);
    const other = vignetteChat("Pick a database", studio, "input", 2);
    const requests = new PendingInteractionStore();
    const rendered: string[] = [];
    const context = {
      ...vignetteRowContext([asking, other], [studio]),
      waiting: requests,
    };
    const view = render(
      <>
        {[asking, other].map(({ conversation }, index) => (
          <Profiler key={conversation.id} id={conversation.id} onRender={(id) => rendered.push(id)}>
            <ActivityThreadRow conversation={conversation} position={index + 1} setSize={2} sectionId="needs-you" context={context} />
          </Profiler>
        ))}
      </>,
    );
    const contextTexts = (): string[] => [...view.container.querySelectorAll(".activity-thread-context-text")]
      .map((node) => node.textContent ?? "");
    expect(contextTexts()).toEqual(["Studio", "Studio"]);
    rendered.length = 0;

    act(() => {
      requests.apply({ type: "agent.approval.requested", request: { id: "approval-1", conversationId: asking.conversation.id, title: "Run a command", command: "npm run migrate" } } as ServerEvent);
    });
    expect(contextTexts()).toEqual(["npm run migrate", "Studio"]);
    expect(rendered).toEqual([asking.conversation.id]);
    rendered.length = 0;

    act(() => {
      requests.apply({ type: "agent.input.requested", request: { id: "input-1", conversationId: other.conversation.id, questions: [{ question: "Postgres or SQLite?" }] } } as ServerEvent);
    });
    expect(contextTexts()).toEqual(["npm run migrate", "Postgres or SQLite?"]);
    expect(rendered).toEqual([other.conversation.id]);
  });

  it("navigates to a chat without a project beyond the virtualized viewport", () => {
    vi.useFakeTimers();
    const now = new Date(2026, 7, 11, 12);
    vi.setSystemTime(now);
    const scratch: Project = { ...project, id: "scratch", name: "No project", workspaceKind: "scratch" };
    const entries = Array.from({ length: 80 }, (_, index) => conversation(
      `project-${index}`, `Project task ${index}`, now, { status: "running" },
    ));
    const free = conversation("free", "Weekend plans", new Date(now.getTime() - 60_000), { projectId: scratch.id, status: "running" });
    renderSidebar([...entries, free], undefined, entries.map(runningRun), { projects: [project, scratch] });
    fireEvent.keyDown(screen.getAllByRole("button", { name: /^Project task \d+,/ })[0]!, { key: "End" });
    act(() => { vi.advanceTimersByTime(100); });
    const target = screen.getByRole("button", { name: /^Weekend plans,/ });
    expect(target).toHaveFocus();
    expect(target.closest("[data-work-section]")).toHaveAttribute("data-work-section", "working");
    expect(target.closest("[role=listitem]")).toHaveAttribute("aria-posinset", "81");
  });

  it("pages Settled across projects and chats without a project together and keeps the open chat listed", () => {
    const now = new Date();
    const scratch: Project = { ...project, id: "scratch", name: "No project", workspaceKind: "scratch" };
    const ordinary = conversation("ordinary", "Project task", new Date(now.getTime() - 86_400_000), { settledAt: now.toISOString() });
    const free = Array.from({ length: 11 }, (_, index) => conversation(`free-${index}`, `Plan ${index}`, now, {
      projectId: scratch.id, settledAt: now.toISOString(),
    }));
    renderSidebar([ordinary, ...free], undefined, [], { projects: [project, scratch] });
    expect(screen.queryByRole("heading", { name: /No project/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Settled 12" }));
    expect(document.querySelectorAll('.activity-thread[data-work-section="done"]')).toHaveLength(11);
    expect(screen.getByRole("button", { name: /^Project task,/ })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Show more 1 older" }));
    expect(document.querySelectorAll('.activity-thread[data-work-section="done"]')).toHaveLength(12);
  });

  it("says there are no projects when only the folder for chats without a project exists", () => {
    const scratch: Project = { ...project, id: "scratch", name: "No project", workspaceKind: "scratch" };
    renderSidebar([], undefined, [], { projects: [scratch] });
    expect(screen.getByText("No projects yet")).toBeInTheDocument();
  });

  it("pages Idle and Settled separately", () => {
    const now = new Date();
    const idle = Array.from({ length: 12 }, (_, index) => conversation(`idle-${index}`, `Task ${index}`, now));
    const settled = Array.from({ length: 11 }, (_, index) => conversation(`settled-${index}`, `Plan ${index}`, now, {
      settledAt: now.toISOString(),
    }));
    renderSidebar([...idle, ...settled]);
    expect(screen.getByRole("heading", { name: "Idle 12" })).toBeVisible();
    expect(document.querySelectorAll('.activity-thread[data-work-section="idle"]')).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Settled 11" }));
    expect(document.querySelectorAll('.activity-thread[data-work-section="done"]')).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Show more 2 older" }));
    expect(document.querySelectorAll('.activity-thread[data-work-section="idle"]')).toHaveLength(12);
    expect(document.querySelectorAll('.activity-thread[data-work-section="done"]')).toHaveLength(10);
    expect(screen.getByRole("button", { name: "Show more 1 older" })).toBeVisible();
  });

  it("keeps a snoozed chat without a project under Snoozed and restores keyboard focus when it wakes", () => {
    vi.useFakeTimers();
    const now = new Date(2026, 7, 11, 12);
    vi.setSystemTime(now);
    const scratch: Project = { ...project, id: "scratch", name: "No project", workspaceKind: "scratch" };
    const free = conversation("free", "Weekend plans", now, {
      projectId: scratch.id, snoozedUntil: new Date(now.getTime() + 60_000).toISOString(),
    });
    const view = renderSidebar([free], undefined, [], { projects: [project, scratch] });
    expect(screen.queryByRole("button", { name: /^Weekend plans,/ })).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Snoozed 1" });
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: /^Weekend plans,/ }).closest("[data-work-section]"))
      .toHaveAttribute("data-work-section", "snoozed");
    toggle.focus();
    view.rerenderSnapshot(snapshot([{ ...free, snoozedUntil: null }], [], [project, scratch]));
    expect(screen.queryByRole("button", { name: "Snoozed 1" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Weekend plans,/ })).toHaveFocus();
  });

  it("opens Daily work from the footer after the destinations and before Usage", () => {
    const view = renderSidebar([]);
    const footerButtons = within(view.container.querySelector(".sidebar-footer")!)
      .getAllByRole("button");

    expect(footerButtons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "All projects",
      "New profile",
      "Settings",
      "Tasks",
      "Schedules",
      "Library",
      "Daily work",
      "Usage",
      "Help",
    ]);
    const dailyWork = screen.getByRole("button", { name: "Daily work" });
    expect(dailyWork.querySelector(".daily-work-mark")).toHaveAttribute("aria-hidden", "true");
    expect(dailyWork).toHaveAttribute("aria-haspopup", "dialog");
    expect(dailyWork).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(dailyWork);
    expect(view.onOpenDailyWork).toHaveBeenCalledTimes(1);
    expect(view.onClose).toHaveBeenCalledTimes(1);
    view.unmount();

    renderSidebar([], vi.fn(), [], { dailyWorkOpen: true });
    expect(screen.getByRole("button", { name: "Daily work" })).toHaveAttribute("aria-expanded", "true");
  });

  it("names the Duo trigger New duo and shows it as a tooltip", async () => {
    renderSidebar([]);
    const trigger = screen.getByRole("button", { name: "New duo" });
    expect(trigger).toHaveClass("multi-spawn-button");
    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
    await waitFor(() => expect(document.querySelector('[role="tooltip"]')).toHaveTextContent(/^New duo$/u));
    fireEvent.pointerLeave(trigger, { pointerType: "mouse" });
  });

  it("keeps New chat on its own row and puts Search with the project filter on the next", () => {
    const view = renderSidebar([]);
    const primaryRow = view.container.querySelector<HTMLElement>(".sidebar-primary-row")!;
    const searchRow = primaryRow.nextElementSibling as HTMLElement;
    const controls = (row: HTMLElement): Array<string | null | undefined> => [...row.querySelectorAll<HTMLElement>("button, input")]
      .map((element) => element.getAttribute("aria-label") ?? element.textContent?.trim());
    expect(controls(primaryRow)).toEqual(["New chat", "New duo"]);
    expect(controls(searchRow)).toEqual(["Search projects and conversations", "Filter work by project", "Add project"]);
    fireEvent.change(searchField(), { target: { value: "anything" } });
    fireEvent.click(within(searchRow).getByRole("button", { name: "Clear search" }));
    expect(searchField()).toHaveValue("");
    expect(within(searchRow).queryByRole("button", { name: "Clear search" })).toBeNull();
  });

  it("opens Tasks, Schedules and Settings from labelled footer icons with tooltips and shortcuts", async () => {
    const view = renderSidebar([], vi.fn(), [], { tasksShortcut: "Ctrl+T", settingsShortcut: "Ctrl+," });
    const footer = view.container.querySelector<HTMLElement>(".sidebar-footer")!;
    const tasks = within(footer).getByRole("button", { name: "Tasks" });
    expect(tasks).toHaveClass("sidebar-destination");
    expect(tasks.querySelector(".lucide-list-todo")).toHaveAttribute("aria-hidden", "true");
    expect(tasks).toHaveAccessibleDescription("Ctrl+T");
    const schedules = within(footer).getByRole("button", { name: "Schedules" });
    expect(schedules.querySelector(".lucide-clock")).toHaveAttribute("aria-hidden", "true");
    const settings = within(footer).getByRole("button", { name: "Settings" });
    expect(settings).toHaveAccessibleDescription("Ctrl+,");
    fireEvent.pointerEnter(schedules, { pointerType: "mouse" });
    await waitFor(() => expect(document.querySelector('[role="tooltip"]')).toHaveTextContent(/^Schedules/u));
    fireEvent.pointerLeave(schedules, { pointerType: "mouse" });
    expect(tasks).not.toHaveAttribute("aria-current");
    expect(tasks).not.toHaveClass("is-active");
    fireEvent.click(tasks);
    expect(view.onViewChange).toHaveBeenCalledWith("tasks");
    fireEvent.click(schedules);
    expect(view.onViewChange).toHaveBeenCalledWith("schedules");
    fireEvent.click(settings);
    expect(view.onViewChange).toHaveBeenCalledWith("settings");
    expect(view.onClose).toHaveBeenCalledTimes(3);
    view.unmount();

    for (const destination of ["tasks", "schedules", "settings"] as const) {
      const active = renderSidebar([], vi.fn(), [], { view: destination });
      const button = within(active.container.querySelector<HTMLElement>(".sidebar-footer")!)
        .getByRole("button", { name: destination === "tasks" ? "Tasks" : destination === "schedules" ? "Schedules" : "Settings" });
      expect(button).toHaveAttribute("aria-current", "page");
      expect(button).toHaveClass("is-active");
      expect(within(active.container.querySelector<HTMLElement>(".sidebar-footer")!).getByRole("button", { name: "Workspace" })).toBeVisible();
      active.unmount();
    }
  });

  it("opens the Library from its footer icon after Schedules", () => {
    const view = renderSidebar([]);
    const library = screen.getByRole("button", { name: "Library" });
    expect(library).not.toHaveAttribute("aria-current");
    fireEvent.click(library);
    expect(view.onViewChange).toHaveBeenCalledWith("library");
    expect(view.onClose).toHaveBeenCalledTimes(1);
    view.unmount();

    renderSidebar([], vi.fn(), [], { view: "library" });
    const active = screen.getByRole("button", { name: "Library" });
    expect(active).toHaveAttribute("aria-current", "page");
    expect(active).toHaveClass("is-active");
  });

  it("counts the tasks that need you on the Tasks row and names them", () => {
    const now = new Date();
    const ready = conversation("11111111-1111-4111-8111-111111111111", "Clean downloads", now, { status: "completed" });
    const asking = conversation("22222222-2222-4222-8222-222222222222", "Rename files", now, { status: "needs-input", attentionKind: "approval" });
    const running = conversation("33333333-3333-4333-8333-333333333333", "Write notes", now, { status: "running" });
    const task = (id: string, conversationId: string | null, overrides: Partial<Todo> = {}): Todo => ({
      id,
      title: `Task ${id.slice(0, 1)}`,
      note: "",
      priority: null,
      dueDate: null,
      dueTime: null,
      projectId: null,
      completedAt: null,
      conversationId,
      linkedAt: conversationId ? now.toISOString() : null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      ...overrides,
    });
    const view = renderSidebar([ready, asking, running]);
    const tasks = () => view.container.querySelector<HTMLButtonElement>(".sidebar-destination-tasks")!;
    const classes = tasks().getAttribute("class");
    expect(tasks()).toHaveAccessibleName("Tasks");
    expect(tasks().querySelector(".sidebar-tasks-dot")).toBeNull();

    const todos = [
      task("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ready.id),
      task("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", asking.id),
      task("cccccccc-cccc-4ccc-8ccc-cccccccccccc", running.id),
      task("dddddddd-dddd-4ddd-8ddd-dddddddddddd", null),
      task("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", ready.id, { completedAt: now.toISOString() }),
    ];
    view.rerenderSnapshot({ ...snapshot([ready, asking, running]), todos });
    expect(tasks()).toHaveAccessibleName("Tasks, 2 need you");
    const dot = tasks().querySelector(".sidebar-tasks-dot")!;
    expect(dot).toHaveAttribute("aria-hidden", "true");
    expect(dot).toHaveTextContent("");
    expect(tasks().getAttribute("class")).toBe(classes);

    view.rerenderSnapshot({ ...snapshot([ready, asking, running]), todos: todos.slice(1) });
    expect(tasks()).toHaveAccessibleName("Tasks, 1 needs you");

    view.rerenderSnapshot({ ...snapshot([ready, asking, { ...running, archivedAt: now.toISOString() }]), todos: todos.slice(2) });
    expect(tasks()).toHaveAccessibleName("Tasks");
    expect(tasks().querySelector(".sidebar-tasks-dot")).toBeNull();
  });

  it("counts only the tasks the sidebar's project scope shows", () => {
    expect(tasksNeedingYou({
      todos: [
        { conversationId: "c1", completedAt: null, linkedAt: null, projectId: "studio" },
        { conversationId: "c2", completedAt: null, linkedAt: null, projectId: "website" },
        { conversationId: "c3", completedAt: null, linkedAt: null, projectId: null },
      ] as Todo[],
      conversations: ["c1", "c2", "c3"].map((id) => conversation(id, id, new Date(), { status: "failed" })),
      threadViews: new Map([["c1", { status: "failed" }], ["c2", { status: "failed" }], ["c3", { status: "completed" }]]),
      projectIds: new Set(["studio"]),
      now: Date.now(),
    })).toBe(2);
    expect(sidebarTasksLabel(0)).toBe("Tasks");
    expect(sidebarTasksLabel(3)).toBe("Tasks, 3 need you");
  });

  it("keeps the repository label in the original path case for Windows projects", () => {
    const windowsProject: Project = {
      ...project,
      id: "project-web",
      name: "Web",
      path: "C:\\Src\\MyMonorepo\\packages\\Web",
      normalizedPath: "c:/src/mymonorepo/packages/web",
      repositoryIdentity: "git:c:/src/mymonorepo/.git",
      repositoryRoot: "c:/src/mymonorepo",
      repositoryRelativePath: "packages/web",
    };
    const row = conversation("web", "Ship the web app", new Date(), { projectId: windowsProject.id });
    renderSidebar([row], undefined, [], { projects: [windowsProject] });
    expect(screen.getByRole("button", { name: /^Ship the web app,/ }))
      .toHaveAccessibleName(/, Repository MyMonorepo\/packages\/Web,/u);
  });

  it("lists rows under status headings with the project and provider and keeps branch details in the label", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const recent = conversation(
      "recent",
      "Polish compact Work rows",
      new Date(2026, 7, 11, 9),
      {
        branch: "codex/compact-work-tab",
        pinnedAt: new Date(2026, 7, 11, 10).toISOString(),
      },
    );
    const yesterday = conversation(
      "yesterday",
      "Review provider metadata",
      new Date(2026, 7, 10, 17),
      {
        providerId: "claude",
        modelSelection: providerNativeModelSelection({ providerId: "claude" }),
        branch: "main",
        status: "completed",
        completedAt: new Date(2026, 7, 10, 18).toISOString(),
      },
    );
    const earlier = conversation(
      "earlier",
      "Earlier investigation",
      new Date(2026, 7, 6, 9),
      { branch: "fix/earlier" },
    );
    const done = conversation(
      "done",
      "Settled cleanup",
      new Date(2026, 7, 5, 9),
      { settledAt: new Date(2026, 7, 5, 10).toISOString() },
    );
    const view = renderSidebar([recent, yesterday, earlier, done]);

    expect(screen.queryByRole("group", { name: "Filter conversations" }))
      .not.toBeInTheDocument();
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "Needs you1",
      "Idle2",
      "Settled1",
    ]);
    expect(screen.queryByRole("button", { name: /^(?:Needs you|Idle) \d/u })).not.toBeInTheDocument();

    const recentRow = screen.getByRole("button", {
      name: "Polish compact Work rows, OpenAI, Studio, Repository acme-monorepo/apps/studio, Branch codex/compact-work-tab, Idle, Pinned",
    });
    expect(recentRow).toHaveAttribute("aria-current", "page");
    expect(recentRow.querySelector(".activity-thread-context-text")).toHaveTextContent(/^Studio$/u);
    expect(recentRow.querySelector(".activity-thread-dot")).toBeEmptyDOMElement();
    expect(recentRow.querySelector("[data-provider-id]")).toHaveAttribute("data-provider-id", "codex");

    const yesterdayRow = screen.getByRole("button", {
      name: "Review provider metadata, Anthropic, Studio, Repository acme-monorepo/apps/studio, Branch main, Done, New completion",
    });
    expect(yesterdayRow.querySelector('.activity-thread-dot [data-work-status="unread"]')).not.toBeNull();
    expect(yesterdayRow).not.toHaveTextContent("Done");
    expect(yesterdayRow.closest("[data-work-section]")).toHaveAttribute("data-work-section", "needs-you");

    expect(screen.getByText("Earlier investigation")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settled 1" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Settled cleanup")).not.toBeInTheDocument();

    yesterdayRow.focus();
    fireEvent.keyDown(yesterdayRow, { key: "ArrowDown" });
    expect(recentRow).toHaveFocus();

    fireEvent.click(recentRow);
    expect(view.onSelectConversation).toHaveBeenCalledWith(recent);
    expect(view.onViewChange).toHaveBeenCalledBefore(view.onSelectConversation);
  });

  it("keeps chats from several projects in one time order, each row naming its project", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const docsProject: Project = { ...project, id: "project-docs", name: "Docs", path: "/workspace/docs" };
    const studioNewest = conversation("studio-newest", "Studio newest", new Date(2026, 7, 11, 11));
    const docsMiddle = conversation("docs-middle", "Docs middle", new Date(2026, 7, 11, 10), { projectId: docsProject.id });
    const studioOlder = conversation("studio-older", "Studio older", new Date(2026, 7, 11, 9));
    const docsYesterday = conversation("docs-yesterday", "Docs yesterday", new Date(2026, 7, 10, 9), { projectId: docsProject.id });
    const view = renderSidebar([studioNewest, docsMiddle, studioOlder, docsYesterday], vi.fn(), [], {
      projects: [project, docsProject],
    });
    const stream = view.container.querySelector(".activity-thread-stream")!;
    expect([...stream.querySelectorAll(".activity-thread-title")].map((element) => element.textContent))
      .toEqual(["Studio newest", "Docs middle", "Studio older", "Docs yesterday"]);
    expect(stream.querySelectorAll("h3, .work-project-group")).toHaveLength(0);
    expect([...stream.querySelectorAll(".activity-thread-context-text")].map((element) => element.textContent))
      .toEqual(["Studio", "Docs", "Studio", "Docs"]);
    const first = screen.getByRole("button", { name: /^Studio newest,/u });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: /^Docs middle,/u })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: /^Studio older,/u })).toHaveFocus();
  });

  it("keeps Work row action focus inside its menu and dismisses it predictably", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const menuConversation = conversation(
      "menu-focus",
      "Keyboard menu work",
      new Date(2026, 7, 11, 9),
    );
    const view = renderSidebar([menuConversation]);

    const trigger = screen.getByRole("button", {
      name: /^Keyboard menu work,/u,
    });
    expect(screen.queryByRole("button", { name: "Thread actions for Keyboard menu work" })).not.toBeInTheDocument();
    fireEvent.keyDown(trigger, { key: "F10", shiftKey: true });

    const menu = screen.getByRole("menu", {
      name: "Thread actions for Keyboard menu work",
    });
    const pin = within(menu).getByRole("menuitem", { name: "Pin thread" });
    const settle = within(menu).getByRole("menuitem", { name: "Settle thread" });
    const remove = within(menu).getByRole("menuitem", { name: "Delete" });
    expect(pin).toHaveFocus();
    expect(pin).toHaveAttribute("tabindex", "-1");
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    view.rerenderSnapshot(snapshot([{ ...menuConversation }]));
    expect(screen.getByRole("menu", {
      name: "Thread actions for Keyboard menu work",
    })).toBeInTheDocument();
    expect(pin).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    fireEvent.keyDown(pin, { key: "ArrowDown" });
    expect(settle).toHaveFocus();
    fireEvent.keyDown(settle, { key: "End" });
    expect(remove).toHaveFocus();
    fireEvent.keyDown(remove, { key: "Home" });
    expect(pin).toHaveFocus();

    fireEvent.keyDown(pin, { key: "Escape" });
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(screen.queryByRole("menu", {
      name: "Thread actions for Keyboard menu work",
    })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.contextMenu(trigger);
    expect(within(screen.getByRole("menu", {
      name: "Thread actions for Keyboard menu work",
    })).getByRole("menuitem", { name: "Pin thread" })).toHaveFocus();
    fireEvent.pointerDown(searchField());
    expect(screen.queryByRole("menu", {
      name: "Thread actions for Keyboard menu work",
    })).not.toBeInTheDocument();
  });

  it("uses the lone search field across title and visible metadata and expands matches", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    renderSidebar([
      conversation("codex", "Compact rows", new Date(2026, 7, 11, 9), {
        branch: "codex/compact-work-tab",
      }),
      conversation("claude", "Review metadata", new Date(2026, 7, 10, 17), {
        providerId: "claude",
        modelSelection: providerNativeModelSelection({ providerId: "claude" }),
        branch: "main",
      }),
      conversation("earlier", "Audit legacy focus", new Date(2026, 7, 6, 9), {
        branch: "fix/focus",
      }),
      conversation("done", "Ship completed cleanup", new Date(2026, 7, 5, 9), {
        settledAt: new Date(2026, 7, 5, 10).toISOString(),
      }),
    ]);

    const search = searchField();
    const work = screen.getByRole("list", { name: "Work" });
    for (const query of ["main", "Anthropic", "Review metadata"]) {
      fireEvent.change(search, { target: { value: query } });
      expect(within(work).queryByText("Compact rows")).not.toBeInTheDocument();
      expect(within(work).getByText("Review metadata")).toBeInTheDocument();
    }

    for (const query of [
      "Studio",
      "acme-monorepo",
      "apps/studio",
      "acme-monorepo/apps/studio",
    ]) {
      fireEvent.change(search, { target: { value: query } });
      expect(within(work).getByText("Compact rows")).toBeInTheDocument();
      expect(within(work).getByText("Review metadata")).toBeInTheDocument();
    }

    fireEvent.change(search, { target: { value: "legacy focus" } });
    expect(within(work).getByText("Audit legacy focus")).toBeInTheDocument();
    expect(within(work).getByRole("heading", { name: "Idle 1" }))
      .toBeInTheDocument();

    fireEvent.change(search, { target: { value: "completed cleanup" } });
    expect(within(work).getByText("Ship completed cleanup")).toBeInTheDocument();
    expect(within(work).queryByRole("button", { name: "Settled 1" }))
      .not.toBeInTheDocument();
    expect(within(work).getByRole("heading", { name: "Settled 1" }))
      .toBeInTheDocument();

    fireEvent.change(search, { target: { value: "no-such-work" } });
    expect(within(work).getByText("No matching work")).toBeInTheDocument();
    expect(within(work).queryByRole("heading")).not.toBeInTheDocument();
  });

  it("paginates Settled without mounting older rows until requested", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const entries = Array.from({ length: 11 }, (_, index) => conversation(
      `done-${index}`,
      `Completed task ${index}`,
      new Date(2026, 7, 10 - index, 9),
      { settledAt: new Date(2026, 7, 10 - index, 10).toISOString() },
    ));
    const view = renderSidebar(entries);

    fireEvent.click(screen.getByRole("button", { name: "Settled 11" }));
    const work = view.container.querySelector(".activity-thread-stream");
    expect(work).not.toBeNull();
    expect(work?.querySelectorAll(".activity-thread")).toHaveLength(10);

    const showMore = within(work as HTMLElement).getByRole("button", {
      name: "Show more 1 older",
    });
    showMore.focus();
    fireEvent.click(showMore);
    expect(work?.querySelectorAll(".activity-thread")).toHaveLength(11);
    expect(screen.getByRole("button", { name: /^Completed task 10,/ })).toHaveFocus();
  });

  it("persists expanded secondary sections across sidebar remounts", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const settled = conversation(
      "persisted-settled",
      "Keep settled work open",
      new Date(2026, 7, 6, 9),
      { settledAt: new Date(2026, 7, 6, 10).toISOString() },
    );
    const firstView = renderSidebar([settled]);

    fireEvent.click(screen.getByRole("button", { name: "Settled 1" }));
    expect(screen.getByText("Keep settled work open")).toBeInTheDocument();
    firstView.unmount();

    renderSidebar([settled]);
    expect(screen.getByRole("button", { name: "Settled 1" }))
      .toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Keep settled work open")).toBeInTheDocument();
  });

  it("ignores corrupt and unknown persisted section identifiers", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const settled = conversation(
      "safe-persistence",
      "Recover safe section state",
      new Date(2026, 7, 6, 9),
      { settledAt: new Date(2026, 7, 6, 10).toISOString() },
    );
    window.localStorage.setItem(SIDEBAR_WORK_SECTIONS_STORAGE_KEY, "not-json");
    const corruptView = renderSidebar([settled]);
    expect(screen.getByRole("button", { name: "Settled 1" }))
      .toHaveAttribute("aria-expanded", "false");
    corruptView.unmount();

    window.localStorage.setItem(
      SIDEBAR_WORK_SECTIONS_STORAGE_KEY,
      "working,unknown,done",
    );
    renderSidebar([settled]);
    expect(screen.getByRole("button", { name: "Settled 1" }))
      .toHaveAttribute("aria-expanded", "true");
    expect(window.localStorage.getItem(SIDEBAR_WORK_SECTIONS_STORAGE_KEY))
      .toBe("done");
  });

  it("virtualizes large Work indexes while retaining list position metadata", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const entries = Array.from({ length: 80 }, (_, index) => conversation(
      `virtual-${index}`,
      `Virtual work ${index}`,
      new Date(2026, 7, 11, 11, 59 - index),
      { status: "running" },
    ));
    const view = renderSidebar(entries);

    const stream = view.container.querySelector<HTMLElement>(
      ".activity-thread-stream",
    );
    expect(stream).toHaveAttribute("data-work-index-virtualized", "true");
    const mountedRows = stream?.querySelectorAll(".activity-thread") ?? [];
    expect(mountedRows.length).toBeGreaterThan(0);
    expect(mountedRows.length).toBeLessThan(entries.length);
    expect(mountedRows[0]).toHaveAttribute("aria-posinset");
    expect(mountedRows[0]).toHaveAttribute("aria-setsize", "80");
    expect(screen.getByRole("button", { name: /^Virtual work 0,/ }))
      .toHaveAttribute("aria-current", "page");
  });

  it("does not re-render the Work index while scrolling inside one row", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const entries = Array.from({ length: 80 }, (_, index) => conversation(
      `scroll-${index}`,
      `Scrolled work ${index}`,
      new Date(2026, 7, 11, 11, 59 - index),
      { status: "running" },
    ));
    let commits = 0;
    const view = renderSidebar(entries, vi.fn(), [], { onRender: () => { commits += 1; } });
    const navigation = view.container.querySelector<HTMLElement>(".project-list")!;
    const mounted = () => [...view.container.querySelectorAll(".activity-thread")]
      .map((row) => row.getAttribute("data-sidebar-motion-id"));
    Object.defineProperty(navigation, "clientHeight", { configurable: true, value: 12 * WORK_ROW_HEIGHT });
    navigation.scrollTop = 5;
    fireEvent.scroll(navigation);
    const before = mounted();
    workRenders.statusDot = 0;
    commits = 0;

    for (let scrollTop = 6; scrollTop <= 25; scrollTop += 1) {
      navigation.scrollTop = scrollTop;
      fireEvent.scroll(navigation);
    }

    expect({ commits, statusDot: workRenders.statusDot }).toEqual({ commits: 0, statusDot: 0 });
    expect(mounted()).toEqual(before);

    navigation.scrollTop = 1_500;
    fireEvent.scroll(navigation);
    expect(commits).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Scrolled work 30,/u })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Scrolled work 0,/u })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Scrolled work 2,/u })).toBeNull();
  });

  it("does not re-render Work rows when an agent command run starts and finishes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const entries = Array.from({ length: 80 }, (_, index) => conversation(
      `command-${index}`,
      `Command work ${index}`,
      new Date(2026, 7, 11, 11, 59 - index),
      index === 1 ? { status: "running" } : {},
    ));
    const agentRun: WorkspaceRun = {
      ...dismissedRun(entries[1]!),
      status: "running",
      attentionState: "unseen",
      canStop: true,
      finishedAt: null,
    };
    const initial = snapshot(entries, [agentRun]);
    const view = renderSidebar(entries, vi.fn(), [agentRun]);
    const commandRun: WorkspaceRun = {
      ...agentRun,
      id: "command-run",
      kind: "check",
      label: "npm test",
      startedAt: new Date(2026, 7, 11, 11, 59, 30).toISOString(),
    };
    const shellEvent = (runs: WorkspaceRun[]) => ({
      type: "conversation.shell.updated" as const,
      conversation: structuredClone(entries[1]!),
      runs: structuredClone(runs),
    });
    workRenders.statusDot = 0;

    const started = applyConversationShellEvent(initial, shellEvent([commandRun, agentRun]));
    view.rerenderSnapshot(started);
    const finished = applyConversationShellEvent(started, shellEvent([
      { ...commandRun, status: "succeeded", canStop: false, finishedAt: new Date(2026, 7, 11, 11, 59, 40).toISOString() },
      agentRun,
    ]));
    view.rerenderSnapshot(finished);

    expect(finished).not.toBe(initial);
    expect(workRenders.statusDot).toBe(0);
    expect(screen.getByRole("button", { name: /^Command work 1,.*Working/u })).toBeInTheDocument();
  });

  it("refreshes a virtualized Work window when its viewport grows", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    let notifyResize = (): void => undefined;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) {
        notifyResize = () => callback([], this as unknown as ResizeObserver);
      }

      observe(): void {}
      disconnect(): void {}
    });
    const entries = Array.from({ length: 80 }, (_, index) => conversation(
      `resize-${index}`,
      `Resizable work ${index}`,
      new Date(2026, 7, 11, 11, 59 - index),
      { status: "running" },
    ));
    const view = renderSidebar(entries);
    const navigation = view.container.querySelector<HTMLElement>(".project-list");
    const stream = view.container.querySelector<HTMLElement>(
      ".activity-thread-stream",
    );
    expect(navigation).not.toBeNull();
    expect(stream).not.toBeNull();
    const initialRows = stream?.querySelectorAll(".activity-thread").length ?? 0;

    Object.defineProperty(navigation, "clientHeight", {
      configurable: true,
      value: 2_400,
    });
    act(() => notifyResize());

    const resizedRows = stream?.querySelectorAll(".activity-thread").length ?? 0;
    expect(resizedRows).toBeGreaterThan(initialRows);
  });

  it("initializes a large Work index for legacy Projects preferences", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      observe = observe;
      disconnect = disconnect;
    });
    const entries = Array.from({ length: 80 }, (_, index) => conversation(
      `mode-viewport-${index}`,
      `Mode viewport work ${index}`,
      new Date(2026, 7, 11, 11, 59 - index),
      { status: "running" },
    ));
    const view = renderSidebar(entries, vi.fn());
    const navigation = view.container.querySelector<HTMLElement>(".project-list");
    expect(navigation).not.toBeNull();
    expect(observe).toHaveBeenCalledWith(navigation);
    Object.defineProperty(navigation, "clientHeight", {
      configurable: true,
      value: 2_400,
    });

    fireEvent.scroll(navigation!);
    view.rerenderSnapshot(snapshot(entries));

    const stream = view.container.querySelector<HTMLElement>(
      ".activity-thread-stream",
    );
    expect(stream).toHaveAttribute("data-work-index-virtualized", "true");
    expect(stream?.querySelectorAll(".activity-thread").length).toBeGreaterThan(25);
    expect(observe).toHaveBeenCalledWith(navigation);
    expect(disconnect).not.toHaveBeenCalled();
  });

  it("keeps distant row actions reachable through keyboard navigation", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const entries = Array.from({ length: 80 }, (_, index) => conversation(
      `classic-actions-${index}`,
      `Classic actions ${index}`,
      new Date(2026, 7, 11, 11, 59 - index),
      { status: "running" },
    ));
    renderSidebar(entries, vi.fn());

    fireEvent.keyDown(screen.getByRole("button", { name: /^Classic actions 0,/ }), { key: "End" });
    act(() => { vi.advanceTimersByTime(100); });
    fireEvent.contextMenu(screen.getByRole("button", {
      name: /^Classic actions 79,/u,
    }));
    const rename = screen.getByRole("menuitem", { name: "Rename thread" });
    expect(rename).toBeInTheDocument();
    fireEvent.click(rename);

    expect(screen.getByRole("textbox", { name: "Rename Classic actions 79" }))
      .toHaveFocus();
  });

  it.each(["pointer", "keyboard"] as const)("keeps a %s-focused row mounted while the Work index scrolls and updates", (method) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const entries = Array.from({ length: 80 }, (_, index) => conversation(
      `retained-${index}`,
      `Retained work ${index}`,
      new Date(2026, 7, 11, 11, 50 - index),
      { status: "running" },
    ));
    const view = renderSidebar(entries);
    const navigation = view.container.querySelector<HTMLElement>(".project-list")!;
    if (method === "pointer") {
      screen.getByRole("button", { name: /^Retained work 5,/u }).focus();
    } else {
      const first = screen.getByRole("button", { name: /^Retained work 0,/u });
      first.focus();
      for (let step = 0; step < 5; step += 1) {
        fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
        act(() => { vi.advanceTimersByTime(20); });
      }
    }
    const focused = screen.getByRole("button", { name: /^Retained work 5,/u });
    expect(focused).toHaveFocus();

    navigation.scrollTop = 3_000;
    fireEvent.scroll(navigation);
    expect(screen.queryByRole("button", { name: /^Retained work 70,/u })).not.toBeNull();
    expect(focused).toHaveFocus();
    view.rerenderSnapshot({
      ...snapshot([conversation("retained-new", "Retained new work", new Date(2026, 7, 11, 11, 55)), ...entries]),
      activeConversationId: entries[0]!.id,
    });
    act(() => { vi.advanceTimersByTime(100); });

    expect(screen.getByRole("button", { name: /^Retained work 5,/u })).toHaveFocus();
    expect(navigation.scrollTop).toBe(3_000);
  });

  it("explains why Remove project is unavailable while the project has running work", () => {
    const startedAt = new Date(2026, 7, 11, 11, 57);
    const running = conversation("remove-running", "Running task", startedAt, { status: "running" });
    renderSidebar([running], vi.fn(), [{
      id: "run-remove-running",
      kind: "agent",
      projectId: running.projectId,
      conversationId: running.id,
      actionId: null,
      label: running.title,
      detail: null,
      status: "running",
      attentionState: "acknowledged",
      canStop: true,
      port: null,
      startedAt: startedAt.toISOString(),
      finishedAt: null,
    }]);
    fireEvent.click(screen.getByRole("button", { name: "Filter work by project" }));
    fireEvent.click(screen.getByRole("button", { name: "Project actions for Studio" }));
    const remove = screen.getByRole("menuitem", { name: "Remove project" });
    expect(remove).toHaveAttribute("aria-disabled", "true");
    expect(remove).toHaveAccessibleDescription("Stop this project's running work before removing it.");
  });

  it("dismisses project actions on outside pointer and restores filter focus on Escape", () => {
    vi.useFakeTimers();
    renderSidebar([]);
    const trigger = screen.getByRole("button", { name: "Filter work by project" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Project actions for Studio" }));
    const menu = screen.getByRole("menu", { name: "Project actions for Studio" });
    const newChat = within(menu).getByRole("menuitem", { name: "New chat in Studio" });
    expect(newChat).toHaveFocus();
    fireEvent.keyDown(newChat, { key: "ArrowDown" });
    expect(within(menu).getByRole("menuitem", { name: "Open folder" })).toHaveFocus();
    fireEvent.keyDown(newChat, { key: "End" });
    expect(within(menu).getByRole("menuitem", { name: "Remove project" })).toHaveFocus();
    fireEvent.keyDown(newChat, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(100); });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Project actions for Studio" }));
    fireEvent.pointerDown(searchField());
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("cancels a mobile project rename without closing navigation", () => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: query === "(max-width: 760px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })));
    const view = renderSidebar([], vi.fn());

    fireEvent.click(screen.getByRole("button", { name: "Filter work by project" }));
    fireEvent.click(screen.getByRole("button", {
      name: "Project actions for Studio",
    }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const rename = screen.getByRole("textbox", { name: "Rename project" });
    fireEvent.keyDown(rename, { key: "Escape" });

    expect(screen.queryByRole("textbox", { name: "Rename project" }))
      .not.toBeInTheDocument();
    expect(searchField()).toBeInTheDocument();
    expect(view.onClose).not.toHaveBeenCalled();
  });

  it("keeps focus in the project rename field after dismissing its menu", async () => {
    renderSidebar([], vi.fn());

    fireEvent.click(screen.getByRole("button", { name: "Filter work by project" }));
    fireEvent.click(screen.getByRole("button", {
      name: "Project actions for Studio",
    }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename project" });

    expect(renameInput).toHaveFocus();
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
    });
    expect(renameInput).toHaveFocus();
  });

  it("keeps Home and End keyboard navigation working across virtual windows", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const entries = Array.from({ length: 80 }, (_, index) => conversation(
      `keyboard-${index}`,
      `Keyboard work ${index}`,
      new Date(2026, 7, 11, 11, 59 - index),
      { status: "running" },
    ));
    renderSidebar(entries);

    const first = screen.getByRole("button", { name: /^Keyboard work 0,/ });
    first.focus();
    fireEvent.keyDown(first, { key: "End" });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    const last = screen.getByRole("button", { name: /^Keyboard work 79,/ });
    expect(last).toHaveFocus();

    fireEvent.keyDown(last, { key: "Home" });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByRole("button", { name: /^Keyboard work 0,/ }))
      .toHaveFocus();
  });

  it("keeps project and split-workspace identity explicit in compact rows", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const docsProject: Project = {
      ...project,
      id: "project-docs",
      name: "Docs",
      path: "/workspace/acme-monorepo/apps/docs",
      normalizedPath: "/workspace/acme-monorepo/apps/docs",
      repositoryRelativePath: "apps/docs",
      color: "#288064",
    };
    const studioThread = conversation(
      "studio-thread",
      "Polish Studio",
      new Date(2026, 7, 11, 11),
    );
    const docsThread = conversation(
      "docs-thread",
      "Polish Docs",
      new Date(2026, 7, 11, 10),
      { projectId: docsProject.id },
    );
    const view = renderSidebar(
      [studioThread, docsThread],
      vi.fn(),
      [],
      { projects: [project, docsProject], splitConversationId: docsThread.id },
    );

    expect(screen.getByRole("button", {
      name: "Polish Studio, OpenAI, Studio, Repository acme-monorepo/apps/studio, Idle",
    })).toBeInTheDocument();
    const docsRow = screen.getByRole("button", {
      name: "Polish Docs, OpenAI, Docs, Repository acme-monorepo/apps/docs, Idle, Open in split view",
    });
    expect(docsRow).toHaveTextContent("Docs");
    expect(docsRow.closest(".activity-thread")).toHaveClass("is-split");
    expect(within(docsRow).getByLabelText("Open in split view"))
      .toBeInTheDocument();
    expect(view.container.querySelectorAll(".activity-thread")).toHaveLength(2);
  });

  it("lets rows be dragged toward split view unless the chat has its own window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const active = conversation("active-thread", "Active work", new Date(2026, 7, 11, 11));
    const companion = conversation("companion-thread", "Companion work", new Date(2026, 7, 11, 10));
    const windowed = conversation("windowed-thread", "Windowed work", new Date(2026, 7, 11, 9));
    const drag = (name: RegExp) => {
      fireEvent.pointerDown(screen.getByRole("button", { name }), {
        button: 0,
        buttons: 1,
        pointerId: 1,
        clientX: 10,
        clientY: 10,
      });
      fireEvent.pointerMove(document, { pointerId: 1, buttons: 1, clientX: 60, clientY: 10 });
      const started = currentChatDrag();
      fireEvent.pointerUp(document, { pointerId: 1, buttons: 0 });
      act(() => {
        vi.advanceTimersByTime(1);
      });
      return started;
    };
    const view = renderSidebar([active, companion, windowed], vi.fn(), [], {
      detachedConversationIds: new Set([windowed.id]),
    });

    expect(drag(/^Companion work,/)).toMatchObject({
      conversationId: companion.id,
      title: "Companion work",
    });
    expect(drag(/^Windowed work,/)).toBeNull();
    view.unmount();

    renderSidebar([active, companion], vi.fn(), [], { view: "home" });
    expect(drag(/^Companion work,/)).toBeNull();
  });

  it("does not reopen a row menu after its Work section is collapsed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    renderSidebar([
      conversation("open", "Open chat", new Date(2026, 7, 11, 11)),
      conversation("settled", "Settled menu work", new Date(2026, 7, 6, 9), {
        settledAt: new Date(2026, 7, 6, 10).toISOString(),
      }),
    ]);

    const settledToggle = screen.getByRole("button", { name: "Settled 1" });
    fireEvent.click(settledToggle);
    fireEvent.contextMenu(screen.getByRole("button", {
      name: /^Settled menu work,/u,
    }));
    expect(screen.getByRole("menuitem", { name: "Rename thread" })).toBeInTheDocument();

    fireEvent.click(settledToggle);
    expect(screen.queryByRole("menuitem", { name: "Rename thread" })).not.toBeInTheDocument();
    fireEvent.click(settledToggle);
    expect(screen.queryByRole("menuitem", { name: "Rename thread" })).not.toBeInTheDocument();
  });

  it("clears a row menu when automatic regrouping hides its owner", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    renderSidebar([
      conversation("open", "Open chat", new Date(2026, 7, 11, 11)),
      conversation("expiring", "Hidden after snooze", new Date(2026, 7, 6, 9), {
        settledAt: new Date(2026, 7, 6, 10).toISOString(),
        snoozedUntil: new Date(start.getTime() + 100).toISOString(),
      }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Snoozed 1" }));
    fireEvent.contextMenu(screen.getByRole("button", {
      name: /^Hidden after snooze,/u,
    }));
    expect(screen.getByRole("menuitem", { name: "Rename thread" })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(101);
    });
    expect(screen.queryByRole("menuitem", { name: "Rename thread" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Settled 1" }));
    expect(screen.queryByRole("menuitem", { name: "Rename thread" })).not.toBeInTheDocument();
  });

  it("keeps Work and its search available when a saved legacy mode is loaded", () => {
    const work = conversation("legacy", "Keep my task", new Date());
    renderSidebar([work], vi.fn());
    expect(screen.queryByRole("button", { name: "Projects" })).not.toBeInTheDocument();
    expect(screen.queryByText("Work", { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Work" })).toBeInTheDocument();
    fireEvent.change(searchField(), { target: { value: "Keep my task" } });
    expect(screen.getByRole("button", { name: /^Keep my task,/ })).toBeInTheDocument();
  });

  it("filters Work by project while retaining the task search", () => {
    const second = { ...project, id: "project-two", name: "Runtime", path: "/work/runtime" };
    const first = conversation("website", "Fix website", new Date());
    const other = conversation("runtime", "Fix runtime", new Date(), { projectId: second.id });
    const view = renderSidebar([first, other]);
    view.rerenderSnapshot(snapshot([first, other], [], [project, second]));
    fireEvent.change(searchField(), { target: { value: "Fix" } });
    fireEvent.click(screen.getByRole("button", { name: "Filter work by project" }));
    fireEvent.click(screen.getByRole("option", { name: /Runtime/u }));
    expect(screen.getByRole("button", { name: /^Fix runtime,/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Fix website,/ })).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("Fix");
  });

  it("ends a row rename when automatic regrouping hides its owner", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    renderSidebar([
      conversation("existing", "Existing recent work", new Date(2026, 7, 11, 10)),
      conversation("expiring", "Rename before expiry", new Date(2026, 7, 6, 9), {
        settledAt: new Date(2026, 7, 6, 10).toISOString(),
        snoozedUntil: new Date(start.getTime() + 100).toISOString(),
      }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Snoozed 1" }));
    fireEvent.contextMenu(screen.getByRole("button", {
      name: /^Rename before expiry,/u,
    }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename thread" }));
    expect(screen.getByRole("textbox", { name: "Rename Rename before expiry" }))
      .toHaveFocus();

    act(() => {
      vi.advanceTimersByTime(101);
    });
    expect(screen.queryByRole("textbox", { name: "Rename Rename before expiry" }))
      .not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settled 1" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Settled 1" }));
    expect(screen.queryByRole("textbox", { name: "Rename Rename before expiry" }))
      .not.toBeInTheDocument();
  });

  it("keeps a generated title that lands while an untouched row rename is open", () => {
    const updatedAt = new Date();
    const view = renderSidebar([conversation("titled", "Fix login bug", updatedAt)]);
    const startRename = (): HTMLInputElement => {
      fireEvent.contextMenu(screen.getByRole("button", { name: /^(Fix login bug|Login bug fix),/u }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename thread" }));
      return screen.getByRole("textbox", { name: /^Rename / });
    };

    const untouched = startRename();
    view.rerenderSnapshot(snapshot([conversation("titled", "Login bug fix", updatedAt)]));
    expect(untouched).toHaveValue("Fix login bug");
    fireEvent.submit(untouched.closest("form")!);
    expect(view.onRenameConversation).not.toHaveBeenCalled();

    const typed = startRename();
    fireEvent.change(typed, { target: { value: "  Repair sign-in  " } });
    fireEvent.submit(typed.closest("form")!);
    expect(view.onRenameConversation).toHaveBeenCalledOnce();
    expect(view.onRenameConversation).toHaveBeenCalledWith(
      expect.objectContaining({ id: "titled" }),
      "Repair sign-in",
    );
  });

  it("returns focus to the row after a rename is saved or cancelled", async () => {
    const view = renderSidebar([conversation("refocus", "Rename and return", new Date())]);
    const row = () => screen.getByRole("button", { name: /^(Rename and return|Renamed work),/u });
    const startRename = (): HTMLInputElement => {
      fireEvent.contextMenu(row());
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename thread" }));
      return screen.getByRole("textbox", { name: /^Rename / });
    };

    const cancelled = startRename();
    fireEvent.change(cancelled, { target: { value: "Discard this" } });
    fireEvent.keyDown(cancelled, { key: "Escape" });
    await waitFor(() => expect(row()).toHaveFocus());
    expect(view.onRenameConversation).not.toHaveBeenCalled();

    const saved = startRename();
    fireEvent.change(saved, { target: { value: "Renamed work" } });
    fireEvent.submit(saved.closest("form")!);
    await waitFor(() => expect(row()).toHaveFocus());
    expect(view.onRenameConversation).toHaveBeenCalledWith(expect.objectContaining({ id: "refocus" }), "Renamed work");
  });

  it("keeps a typed row name when focus leaves the rename field or the window", () => {
    const view = renderSidebar([conversation("blurred", "Blur rename", new Date())]);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Blur rename,/u }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename thread" }));
    const input = screen.getByRole("textbox", { name: "Rename Blur rename" });
    fireEvent.change(input, { target: { value: "Typed before switching apps" } });

    const windowFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    fireEvent.blur(input);
    windowFocus.mockRestore();
    expect(screen.getByRole("textbox", { name: "Rename Blur rename" })).toHaveValue("Typed before switching apps");
    expect(view.onRenameConversation).not.toHaveBeenCalled();

    searchField().focus();
    fireEvent.blur(input);
    expect(screen.queryByRole("textbox", { name: "Rename Blur rename" })).not.toBeInTheDocument();
    expect(view.onRenameConversation).toHaveBeenCalledWith(expect.objectContaining({ id: "blurred" }), "Typed before switching apps");
  });

  it("returns focus to the project filter after a project rename is saved or cancelled", () => {
    const view = renderSidebar([], vi.fn());
    const filter = screen.getByRole("button", { name: "Filter work by project" });
    const startRename = (): HTMLInputElement => {
      fireEvent.click(filter);
      fireEvent.click(screen.getByRole("button", { name: "Project actions for Studio" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
      return screen.getByRole("textbox", { name: "Rename project" });
    };

    fireEvent.keyDown(startRename(), { key: "Escape" });
    expect(filter).toHaveFocus();
    const saved = startRename();
    fireEvent.change(saved, { target: { value: "Studio renamed" } });
    fireEvent.submit(saved.closest("form")!);
    expect(filter).toHaveFocus();
    expect(view.onRenameProject).toHaveBeenCalledWith(expect.objectContaining({ id: "project-studio" }), "Studio renamed");
  });

  it("keeps snoozed work reachable so it can be unsnoozed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const snoozed = conversation(
      "snoozed",
      "Restore this task",
      new Date(2026, 7, 11, 9),
      { snoozedUntil: new Date(2026, 7, 12, 12).toISOString() },
    );
    const view = renderSidebar([snoozed], vi.fn(), [dismissedRun(snoozed)]);

    const snoozedToggle = screen.getByRole("button", { name: "Snoozed 1" });
    expect(snoozedToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Restore this task")).not.toBeInTheDocument();
    fireEvent.click(snoozedToggle);

    expect(screen.getByRole("button", {
      name: "Restore this task, OpenAI, Studio, Repository acme-monorepo/apps/studio, Failed, Snoozed",
    })).toBeInTheDocument();
    fireEvent.contextMenu(screen.getByRole("button", {
      name: /^Restore this task,/u,
    }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Snooze" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Unsnooze" }));
    expect(view.onSnoozeConversation).toHaveBeenCalledWith(snoozed, null);
  });

  it("focuses the first snooze choice when the inline Snooze action opens the menu", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const idle = conversation("inline-snooze", "Snooze from the row", new Date(2026, 7, 11, 9));
    const view = renderSidebar([idle]);

    fireEvent.click(screen.getByRole("button", { name: "Snooze Snooze from the row" }));
    const choices = within(screen.getByRole("menu", { name: "Snooze" })).getAllByRole("menuitem");
    expect(choices[0]).toHaveFocus();
    fireEvent.click(document.activeElement!);
    expect(view.onSnoozeConversation).toHaveBeenCalledWith(idle, expect.any(String));
  });

  it("moves focus to Settled after a row's inline Settle action regroups the thread", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const settling = conversation("inline-settle", "Settle from the row", new Date(2026, 7, 11, 9));
    const other = conversation("inline-other", "Other work", new Date(2026, 7, 11, 10));
    const view = renderSidebar([other, settling]);

    const settle = screen.getByRole("button", { name: "Settle Settle from the row" });
    settle.focus();
    fireEvent.click(settle);
    view.rerenderSnapshot(snapshot([other, { ...settling, settledAt: new Date(2026, 7, 11, 12).toISOString() }]));

    expect(screen.getByRole("button", { name: "Settled 1" })).toHaveFocus();
  });

  it("moves focus to the collapsed section that receives regrouped rows", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    const parked = (id: string, title: string, hour: number) => conversation(id, title, new Date(2026, 7, 10, hour), {
      settledAt: new Date(2026, 7, 10, hour + 1).toISOString(),
      snoozedUntil: new Date(start.getTime() + 100).toISOString(),
    });
    renderSidebar([
      conversation("open", "Open chat", new Date(2026, 7, 11, 11)),
      parked("first", "First parked task", 10),
      parked("second", "Second parked task", 9),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Snoozed 2" }));
    screen.getByRole("button", { name: /^Second parked task,/ }).focus();
    act(() => {
      vi.advanceTimersByTime(101);
    });

    expect(screen.queryByRole("button", { name: /^Snoozed/u })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settled 2" })).toHaveFocus();
  });

  it("does not reclaim focus after the user points at blank sidebar space", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    renderSidebar([
      conversation("open", "Open chat", new Date(2026, 7, 11, 11)),
      conversation("expiring", "Leave Work inside the sidebar", new Date(2026, 7, 11, 9), {
        snoozedUntil: new Date(start.getTime() + 100).toISOString(),
      }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Snoozed 1" }));
    const row = screen.getByRole("button", { name: /^Leave Work inside the sidebar,/ });
    row.focus();
    fireEvent.pointerDown(screen.getByLabelText("Project navigation"));
    row.blur();
    act(() => {
      vi.advanceTimersByTime(101);
    });

    expect(screen.getByRole("button", { name: /^Leave Work inside the sidebar,/ }).closest("[data-work-section]"))
      .toHaveAttribute("data-work-section", "idle");
    expect(screen.getByRole("button", { name: /^Leave Work inside the sidebar,/ }))
      .not.toHaveFocus();
    expect(searchField()).not.toHaveFocus();
  });

  it("moves focus from a disappearing Snoozed disclosure to the regrouped row", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    renderSidebar([
      conversation("existing", "Existing recent work", new Date(2026, 7, 11, 10)),
      conversation("expiring", "Snooze expires now", new Date(2026, 7, 11, 9), {
        snoozedUntil: new Date(start.getTime() + 100).toISOString(),
      }),
    ]);

    screen.getByRole("button", { name: "Snoozed 1" }).focus();
    act(() => {
      vi.advanceTimersByTime(101);
    });

    expect(screen.queryByRole("button", { name: "Snoozed 1" }))
      .not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Snooze expires now,/ }))
      .toHaveFocus();
  });

  it("moves a disappearing disclosure to its collapsed destination section", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    renderSidebar([
      conversation("expiring", "Old snooze expires", new Date(2026, 7, 6, 9), {
        settledAt: new Date(2026, 7, 6, 10).toISOString(),
        snoozedUntil: new Date(start.getTime() + 100).toISOString(),
      }),
      conversation("done", "Completed task", new Date(2026, 7, 5, 9), {
        settledAt: new Date(2026, 7, 5, 10).toISOString(),
      }),
    ]);

    screen.getByRole("button", { name: "Snoozed 1" }).focus();
    act(() => {
      vi.advanceTimersByTime(101);
    });

    expect(screen.queryByRole("button", { name: /^Snoozed/u })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settled 2" })).toHaveFocus();
  });

  it("tracks the remaining owner of a disclosure across staggered regrouping", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    renderSidebar([
      conversation("first-expiring", "First snooze expires", new Date(2026, 7, 11, 9), {
        snoozedUntil: new Date(start.getTime() + 100).toISOString(),
      }),
      conversation("last-expiring", "Last snooze expires", new Date(2026, 7, 6, 9), {
        settledAt: new Date(2026, 7, 6, 10).toISOString(),
        snoozedUntil: new Date(start.getTime() + 200).toISOString(),
      }),
      conversation("done", "Completed task", new Date(2026, 7, 5, 9), {
        settledAt: new Date(2026, 7, 5, 10).toISOString(),
      }),
    ]);

    screen.getByRole("button", { name: "Snoozed 2" }).focus();
    act(() => {
      vi.advanceTimersByTime(101);
    });
    expect(screen.getByRole("button", { name: "Snoozed 1" })).toHaveFocus();

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByRole("button", { name: "Settled 2" })).toHaveFocus();
    expect(screen.getByRole("button", { name: /^First snooze expires,/ }))
      .not.toHaveFocus();
  });

  it("refreshes a surviving disclosure's fallback position before it disappears", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    const dismissed = conversation(
      "dismissed-last",
      "Dismissed snooze expires last",
      new Date(2026, 7, 6, 9),
      { snoozedUntil: new Date(start.getTime() + 200).toISOString() },
    );
    renderSidebar([
      conversation("first-expiring", "First snooze expires", new Date(2026, 7, 11, 9), {
        snoozedUntil: new Date(start.getTime() + 100).toISOString(),
      }),
      dismissed,
      conversation("done", "Completed task", new Date(2026, 7, 5, 9), {
        settledAt: new Date(2026, 7, 5, 10).toISOString(),
      }),
    ], vi.fn(), [dismissedRun(dismissed)]);

    screen.getByRole("button", { name: "Snoozed 2" }).focus();
    act(() => {
      vi.advanceTimersByTime(101);
    });
    expect(screen.getByRole("button", { name: "Snoozed 1" })).toHaveFocus();

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByRole("button", { name: "Settled 1" })).toHaveFocus();
    expect(screen.getByRole("button", {
      name: /^First snooze expires,/u,
    })).not.toHaveFocus();
  });

  it("retains row action menu focus while its Work owner regroups", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    renderSidebar([
      conversation("existing", "Existing recent work", new Date(2026, 7, 11, 10)),
      conversation("expiring", "Menu snooze expires", new Date(2026, 7, 11, 9), {
        snoozedUntil: new Date(start.getTime() + 100).toISOString(),
      }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Snoozed 1" }));
    const trigger = screen.getByRole("button", {
      name: /^Menu snooze expires,/u,
    });
    fireEvent.contextMenu(trigger);
    const rename = screen.getByRole("menuitem", { name: "Rename thread" });
    rename.focus();
    act(() => {
      vi.advanceTimersByTime(101);
    });

    expect(rename).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });

  it("moves focus to Search when an expired dismissed snooze leaves Work", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    const snoozed = conversation(
      "dismissed-expiring",
      "Dismissed snooze expires",
      new Date(2026, 7, 11, 9),
      { snoozedUntil: new Date(start.getTime() + 100).toISOString() },
    );
    renderSidebar([snoozed], vi.fn(), [dismissedRun(snoozed)]);

    fireEvent.click(screen.getByRole("button", { name: "Snoozed 1" }));
    screen.getByRole("button", { name: /^Dismissed snooze expires,/ }).focus();
    act(() => {
      vi.advanceTimersByTime(101);
    });

    expect(screen.queryByRole("button", { name: /^Dismissed snooze expires,/ }))
      .not.toBeInTheDocument();
    expect(searchField()).toHaveFocus();
  });

  it("moves focus to the nearest remaining control when dismissed Work disappears", () => {
    vi.useFakeTimers();
    const start = new Date(2026, 7, 11, 12);
    vi.setSystemTime(start);
    const snoozed = conversation(
      "dismissed-expiring",
      "Dismissed snooze expires",
      new Date(2026, 7, 11, 9),
      { snoozedUntil: new Date(start.getTime() + 100).toISOString() },
    );
    renderSidebar([
      conversation("existing", "Existing recent work", new Date(2026, 7, 11, 10)),
      snoozed,
    ], vi.fn(), [dismissedRun(snoozed)]);

    fireEvent.click(screen.getByRole("button", { name: "Snoozed 1" }));
    screen.getByRole("button", { name: /^Dismissed snooze expires,/ }).focus();
    act(() => {
      vi.advanceTimersByTime(101);
    });

    expect(screen.getByRole("button", {
      name: /^Existing recent work,/u,
    })).toHaveFocus();
  });

  it("keeps empty and missing-project states explicit", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const emptyView = renderSidebar([]);
    expect(screen.getByText("No work yet")).toBeInTheDocument();
    emptyView.unmount();

    const missingProject = conversation(
      "missing-project",
      "Recover detached work",
      new Date(2026, 7, 11, 9),
      { projectId: "missing" },
    );
    renderSidebar([missingProject]);
    const row = screen.getByRole("button", {
      name: "Recover detached work, OpenAI, Unknown project, Idle",
    });
    expect(row).toHaveTextContent("Unknown project");

    const search = searchField();
    fireEvent.change(search, { target: { value: "Unknown project" } });
    expect(row).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "Studio" } });
    expect(screen.getByText("No matching work")).toBeInTheDocument();
  });

  it("marks each status with its own dot under its section and leaves an idle row unmarked", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const statusCases = [
      ["open", "idle", null, null, "idle"],
      ["working", "running", null, "working", "working"],
      ["approval", "needs-input", "approval", "approval", "needs-you"],
      ["input", "needs-input", "input", "input", "needs-you"],
      ["failed", "failed", null, "failed", "needs-you"],
      ["completed", "completed", null, "unread", "needs-you"],
      ["idle", "idle", null, null, "idle"],
    ] as const;
    renderSidebar(statusCases.map(([id, status, attentionKind]) => conversation(
      id,
      `${id} task`,
      new Date(2026, 7, 11, 9),
      { status, attentionKind, completedAt: status === "completed" ? new Date(2026, 7, 11, 10).toISOString() : null },
    )));

    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Needs you4", "Idle2", "Working1"]);
    for (const [id, , , dot, section] of statusCases) {
      const row = screen.getByText(`${id} task`).closest<HTMLElement>(".activity-thread")!;
      expect(row).toHaveAttribute("data-work-section", section);
      const slot = row.querySelector(".activity-thread-dot")!;
      if (dot === null) expect(slot).toBeEmptyDOMElement();
      else expect(slot.querySelectorAll(`[data-work-status="${dot}"]`)).toHaveLength(1);
      expect(row.querySelector(".activity-thread-topline > time")).not.toBeNull();
      expect(row.querySelector(".activity-thread-select svg:is(.lucide-shield-alert, .lucide-circle-x, .lucide-circle-check)")).toBeNull();
    }
    expect(document.querySelector('[data-work-status="working"] .agent-pixel-loader')).not.toBeNull();
    expect(document.querySelector('[data-work-status="approval"] > .work-status-dot')).not.toBeNull();
  });

  it("labels a chat stopped by a usage limit as Limited with its own dot", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const failed = conversation("usage-limited", "Limited task", new Date(2026, 7, 11, 9), { status: "failed" });
    const latestTurn = { id: "limited-turn", status: "failed", usageLimited: true } as unknown as NonNullable<ConversationShell["latestTurn"]>;
    renderSidebar([conversation("open", "Open chat", new Date(2026, 7, 11, 10)), { ...failed, latestTurn }]);
    const row = screen.getByRole("button", { name: /Limited task.*Limited$/u });
    expect(row).toBeVisible();
    expect(row.querySelector('.activity-thread-dot [data-work-status="limited"]')).not.toBeNull();
    expect(row.querySelector('[data-work-status="failed"]')).toBeNull();
    expect(row).not.toHaveTextContent("Limited task" + "Limited");
    expect(row.closest("[data-work-section]")).toHaveAttribute("data-work-section", "needs-you");
  });

  it("shows the orbiting pixel glyph and how long a running thread has been working", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const startedAt = new Date(2026, 7, 11, 11, 57);
    const running = conversation("elapsed-working", "Elapsed task", startedAt, { status: "running" });
    renderSidebar([running], vi.fn(), [{
      id: "run-elapsed-working",
      kind: "agent",
      projectId: running.projectId,
      conversationId: running.id,
      actionId: null,
      label: running.title,
      detail: null,
      status: "running",
      attentionState: "acknowledged",
      canStop: true,
      port: null,
      startedAt: startedAt.toISOString(),
      finishedAt: null,
    }]);

    const cue = document.querySelector('[data-work-status="working"]');
    expect(cue?.querySelector('.agent-pixel-loader[data-rhythm="orbit"][data-animated="true"]'))
      .not.toBeNull();
    expect(cue?.querySelectorAll(".agent-pixel-loader > span")).toHaveLength(9);
    const time = cue?.closest("button")?.querySelector("time.activity-thread-time");
    expect(time).toHaveAttribute("datetime", startedAt.toISOString());
    expect(time).toHaveTextContent(/^3m$/u);
    expect(cue?.closest("button")).toHaveAccessibleDescription(
      `Working since ${startedAt.toLocaleString(INTERFACE_LOCALE)}. Right-click or press Shift+F10 for thread actions.`,
    );
  });

  function scopeTo(name: string): HTMLElement {
    const scope = screen.getByRole("button", { name: "Filter work by project" });
    fireEvent.click(scope);
    fireEvent.click(screen.getByRole("option", { name }));
    expect(scope).toHaveAccessibleDescription(name === "All projects" ? "Showing all projects" : `Showing ${name}`);
    return scope;
  }

  function otherProject(id: string, name: string): Project {
    return {
      ...project,
      id,
      name,
      path: `/workspace/${id}`,
      normalizedPath: `/workspace/${id}`,
      repositoryIdentity: null,
      repositoryRoot: null,
      repositoryRelativePath: ".",
    };
  }

  it("scopes Work to a newly created project once it becomes active", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const studioThread = conversation("studio-thread", "Polish studio", new Date(2026, 7, 11, 9));
    const launchpad = otherProject("project-launchpad", "Launchpad");
    const view = renderSidebar([studioThread]);
    const scope = scopeTo("Studio");

    view.rerenderSnapshot({
      ...snapshot([studioThread], [], [project, launchpad]),
      activeProjectId: launchpad.id,
      activeConversationId: null,
    });

    expect(scope).toHaveAccessibleDescription("Showing Launchpad");
    expect(screen.queryByText("Polish studio")).not.toBeInTheDocument();
    expect(screen.getByText("No work in Launchpad")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^New chat$/u }), { shiftKey: true });
    expect(view.onCreateConversation).toHaveBeenCalledExactlyOnceWith();
  });

  it("keeps the chosen scope when no newly created project becomes active", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const studioThread = conversation("studio-thread", "Polish studio", new Date(2026, 7, 11, 9));
    const runtime = otherProject("project-runtime", "Runtime");
    const launchpad = otherProject("project-launchpad", "Launchpad");
    const view = renderSidebar([studioThread], vi.fn(), [], { projects: [project, runtime] });
    expect(screen.getByRole("button", { name: "Filter work by project" })).toHaveAccessibleDescription("Showing all projects");
    const scope = scopeTo("Studio");

    view.rerenderSnapshot(snapshot([studioThread], [], [project, runtime]));
    expect(scope).toHaveAccessibleDescription("Showing Studio");

    view.rerenderSnapshot({ ...snapshot([studioThread], [], [project, runtime]), activeProjectId: runtime.id });
    expect(scope).toHaveAccessibleDescription("Showing Studio");

    view.rerenderSnapshot({ ...snapshot([studioThread], [], [project, runtime, launchpad]), activeProjectId: runtime.id });
    expect(scope).toHaveAccessibleDescription("Showing Studio");
    expect(screen.getByText("Polish studio")).toBeInTheDocument();

    scopeTo("All projects");
    view.rerenderSnapshot({ ...snapshot([studioThread], [], [project, runtime, launchpad]), activeProjectId: launchpad.id });
    expect(scope).toHaveAccessibleDescription("Showing all projects");
  });

  it("keeps the scope while collapsed and selects a project created before reopening", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const studioThread = conversation("studio-thread", "Polish studio", new Date(2026, 7, 11, 9));
    const launchpad = otherProject("project-launchpad", "Launchpad");
    const view = renderSidebar([studioThread]);
    scopeTo("Studio");

    view.rerenderSnapshot(snapshot([studioThread]), true);
    expect(screen.queryByRole("button", { name: "Filter work by project" })).not.toBeInTheDocument();
    view.rerenderSnapshot(snapshot([studioThread]));
    expect(screen.getByRole("button", { name: "Filter work by project" })).toHaveAccessibleDescription("Showing Studio");

    const created = {
      ...snapshot([studioThread], [], [project, launchpad]),
      activeProjectId: launchpad.id,
      activeConversationId: null,
    };
    view.rerenderSnapshot(snapshot([studioThread]), true);
    view.rerenderSnapshot(created, true);
    view.rerenderSnapshot(created);

    expect(screen.getByRole("button", { name: "Filter work by project" })).toHaveAccessibleDescription("Showing Launchpad");
    expect(screen.queryByText("Polish studio")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^New chat$/u }), { shiftKey: true });
    expect(view.onCreateConversation).toHaveBeenCalledExactlyOnceWith();
  });

  it("starts a new chat directly when there is only one project", () => {
    const view = renderSidebar([]);
    const newChat = screen.getByRole("button", { name: /^New chat$/u });
    expect(newChat).not.toHaveAttribute("aria-haspopup");
    fireEvent.click(newChat);
    expect(view.onCreateConversation).toHaveBeenCalledExactlyOnceWith();
    expect(view.onChooseNewChatProject).not.toHaveBeenCalled();
  });

  it("asks where to start when a chat without a project is open beside the only project", () => {
    const view = renderSidebar([]);
    const scratch = { ...otherProject("project-scratch", "No project"), workspaceKind: "scratch" as const };
    view.rerenderSnapshot({ ...snapshot([], [], [project, scratch]), activeProjectId: scratch.id });
    const newChat = screen.getByRole("button", { name: /^New chat$/u });
    expect(newChat).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(newChat);
    expect(view.onChooseNewChatProject).toHaveBeenCalledOnce();
    expect(view.onCreateConversation).not.toHaveBeenCalled();
  });

  it("asks for the project when several exist unless Shift is held", () => {
    const launchpad = otherProject("project-launchpad", "Launchpad");
    const view = renderSidebar([], vi.fn(), [], { projects: [project, launchpad] });
    const newChat = screen.getByRole("button", { name: /^New chat$/u });
    expect(newChat).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(newChat);
    expect(view.onChooseNewChatProject).toHaveBeenCalledTimes(1);
    expect(view.onCreateConversation).not.toHaveBeenCalled();
    fireEvent.click(newChat, { shiftKey: true });
    expect(view.onCreateConversation).toHaveBeenCalledExactlyOnceWith();
    expect(view.onChooseNewChatProject).toHaveBeenCalledTimes(1);
  });

  it("nests an attached watcher under its chat and includes it in arrow-key order", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12, 30));
    const watched = conversation(WATCHED_ID, "Refactor parser", new Date(2026, 7, 11, 11));
    const watcher = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", new Date(2026, 7, 11, 12));
    const docs = conversation("docs", "Docs", new Date(2026, 7, 11, 10));
    const onSelectConversation = vi.fn();
    const view = renderSidebar([watched, watcher, docs], onSelectConversation);
    view.rerenderSnapshot({ ...snapshot([watched, watcher, docs]), watchers: [link({ projectId: project.id })] });
    const stream = view.container.querySelector(".activity-thread-stream")!;
    expect([...stream.querySelectorAll(".activity-thread-title")].map((element) => element.textContent))
      .toEqual(["Refactor parser", "Docs"]);
    const nested = screen.getByRole("button", { name: "Watcher · Reviewer, watching Refactor parser, Idle" });
    const nestedRow = nested.closest(".activity-thread")!;
    expect(nestedRow).toHaveClass("is-watcher");
    const rows = [...stream.querySelectorAll(".activity-thread")];
    expect(rows.indexOf(nestedRow)).toBe(1);
    expect(rows.map((row) => [row.getAttribute("aria-posinset"), row.getAttribute("aria-setsize")]))
      .toEqual([["1", "3"], ["2", "3"], ["3", "3"]]);
    const parent = screen.getByRole("button", { name: /^Refactor parser,/u });
    parent.focus();
    fireEvent.keyDown(parent, { key: "ArrowDown" });
    expect(nested).toHaveFocus();
    fireEvent.keyDown(nested, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: /^Docs,/u })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(nested).toHaveFocus();
    fireEvent.click(nested);
    expect(onSelectConversation).toHaveBeenCalledWith(expect.objectContaining({ id: WATCHER_ID }));

    view.rerenderSnapshot({ ...snapshot([watched, watcher, docs]), watchers: [link({
      projectId: project.id,
      status: "detached",
      detachedReason: "user",
      watchedConversationId: null,
    })] });
    expect([...stream.querySelectorAll(".activity-thread-title")].map((element) => element.textContent))
      .toEqual(["Watcher · Reviewer · Refactor parser", "Refactor parser", "Docs"]);
    expect(stream.querySelector(".activity-thread.is-watcher")).toBeNull();
  });

  it("gives a nested watcher the same thread actions as other rows", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12, 30));
    const watched = conversation(WATCHED_ID, "Refactor parser", new Date(2026, 7, 11, 11));
    const watcher = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", new Date(2026, 7, 11, 12));
    const view = renderSidebar([watched, watcher]);
    view.rerenderSnapshot({ ...snapshot([watched, watcher]), watchers: [link({ projectId: project.id })] });
    const nested = screen.getByRole("button", { name: /^Watcher · Reviewer, watching Refactor parser/u });
    expect(nested).toHaveAttribute("aria-haspopup", "menu");
    expect(nested).toHaveAccessibleDescription("Right-click or press Shift+F10 for thread actions.");
    fireEvent.keyDown(nested, { key: "F10", shiftKey: true });
    const menu = screen.getByRole("menu", { name: "Thread actions for Watcher · Reviewer · Refactor parser" });
    expect(within(menu).getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
    expect(nested).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(within(menu).getAllByRole("menuitem")[0]!, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: /Thread actions for Watcher/u })).not.toBeInTheDocument();
    fireEvent.contextMenu(nested);
    expect(screen.getByRole("menu", { name: "Thread actions for Watcher · Reviewer · Refactor parser" })).toBeInTheDocument();
  });

  it("shows a nested watcher's unseen findings as plain text", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12, 30));
    resetWatcherDockStore();
    window.localStorage.removeItem(watcherDockStorageKey(WATCHED_ID));
    const watched = conversation(WATCHED_ID, "Refactor parser", new Date(2026, 7, 11, 11));
    const watcher = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", new Date(2026, 7, 11, 12));
    const view = renderSidebar([watched, watcher]);
    view.rerenderSnapshot({ ...snapshot([watched, watcher]), watchers: [link({
      projectId: project.id,
      latestFindingAt: new Date(2026, 7, 11, 12).toISOString(),
      counters: { ...link().counters, findingsTotal: 2 },
    })] });
    const row = screen.getByRole("button", { name: /^Watcher · Reviewer, watching Refactor parser, 2 new,/u });
    expect(row.querySelector(".watcher-work-row-new")).toHaveTextContent(/^2 new$/u);
    resetWatcherDockStore();
  });

  it("returns focus to a nested watcher row after renaming it from the keyboard", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12, 30));
    const watched = conversation(WATCHED_ID, "Refactor parser", new Date(2026, 7, 11, 11));
    const watcher = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", new Date(2026, 7, 11, 12));
    const docs = conversation("docs", "Docs", new Date(2026, 7, 11, 10));
    const view = renderSidebar([watched, watcher, docs], vi.fn());
    view.rerenderSnapshot({ ...snapshot([watched, watcher, docs]), watchers: [link({ projectId: project.id })] });
    const nested = screen.getByRole("button", { name: /^Watcher · Reviewer, watching Refactor parser/u });
    nested.focus();
    fireEvent.keyDown(nested, { key: "F10", shiftKey: true });
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename thread" }));
    const input = screen.getByRole("textbox", { name: /^Rename Watcher/u });
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(50); });
    expect(screen.getByRole("button", { name: /^Watcher · Reviewer, watching Refactor parser/u })).toHaveFocus();
  });

  it("keeps focus on a watcher whose row moves from under its chat to the top level", () => {
    vi.useFakeTimers();
    const now = new Date(2026, 7, 11, 12, 30);
    vi.setSystemTime(now);
    const watched = conversation(WATCHED_ID, "Refactor parser", new Date(2026, 7, 11, 11));
    const watcher = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", now, { status: "running" });
    const docs = conversation("docs", "Docs", new Date(2026, 7, 11, 10));
    window.localStorage.setItem(SIDEBAR_WORK_SECTIONS_STORAGE_KEY, "working");
    const runs: WorkspaceRun[] = [{
      id: "run-watcher",
      kind: "agent",
      projectId: project.id,
      conversationId: WATCHER_ID,
      actionId: null,
      label: watcher.title,
      detail: null,
      status: "running",
      attentionState: "acknowledged",
      canStop: true,
      port: null,
      startedAt: now.toISOString(),
      finishedAt: null,
    }];
    const view = renderSidebar([watched, watcher, docs], vi.fn(), runs);
    view.rerenderSnapshot({ ...snapshot([watched, watcher, docs], runs), watchers: [link({ projectId: project.id, status: "waking" })] });
    const nested = screen.getByRole("button", { name: /^Watcher · Reviewer, watching Refactor parser/u });
    nested.focus();
    const settled = { ...watched, settledAt: new Date(2026, 7, 11, 12).toISOString() };
    view.rerenderSnapshot({ ...snapshot([settled, watcher, docs], runs), watchers: [link({ projectId: project.id, status: "waking" })] });
    const topLevel = screen.getByRole("button", { name: /^Watcher · Reviewer · Refactor parser, Watcher · Reviewer, watching Refactor parser,/u });
    expect(topLevel.closest("[data-work-section]")).toHaveAttribute("data-work-section", "working");
    expect(topLevel).toHaveFocus();
  });

  describe("a watcher waiting on you", () => {
    const now = new Date();
    const asking = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", now, {
      status: "needs-input",
      attentionKind: "approval",
      pendingApproval: true,
    });

    function renderWatched(overrides: Partial<ConversationShell>) {
      const store = new PendingInteractionStore();
      onTestFinished(provideWindowPendingInteractions(store));
      const docs = conversation("docs", "Docs", now);
      const chats = [docs, conversation(WATCHED_ID, "Refactor parser", now, overrides), asking];
      const view = renderSidebar(chats, vi.fn(), [], {
        projectProfiles: [profile("work", "Work", [project.id])],
        profileActions: profileActionSpies(),
      });
      view.rerenderSnapshot({
        ...snapshot(chats),
        projectProfiles: [profile("work", "Work", [project.id])],
        watchers: [link({ projectId: project.id, status: "waking" })],
      });
      act(() => store.apply({
        type: "agent.approval.requested",
        request: { id: "approval-1", conversationId: WATCHER_ID, title: "Run a command", command: "npm run lint" },
      } as ServerEvent));
    }

    function section(id: string): string[] {
      return [...document.querySelectorAll<HTMLElement>(`[data-work-section="${id}"] .activity-thread-title`)]
        .map((title) => title.textContent!);
    }

    it("lists its chat in Needs you and shows what it waits for", () => {
      renderWatched({});
      expect(section("needs-you")).toEqual(["Refactor parser"]);
      expect(section("idle")).toEqual(["Docs"]);
      const nested = screen.getByRole("button", { name: "Watcher · Reviewer, watching Refactor parser, Approval, npm run lint" });
      expect(nested.closest(".activity-thread")).toHaveClass("is-asking");
      expect(nested.querySelector('[data-work-status="approval"]')).not.toBeNull();
      expect(nested.querySelector("[data-waiting-on]")).toHaveTextContent(/^npm run lint$/u);
      expect(nested.querySelector(".watcher-work-row-state")).toBeNull();
      expect(screen.getByRole("button", { name: /^Refactor parser,/u }).querySelector("[data-work-status]")).toBeNull();
      expect(within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("button", { name: /^Work/u }))
        .toHaveAttribute("data-profile-signal", "approval");
    });

    it("brings it out of a snoozed chat", () => {
      renderWatched({ snoozedUntil: new Date(now.getTime() + 3_600_000).toISOString() });
      expect(section("needs-you")).toEqual(["Refactor parser"]);
      expect(screen.getByRole("button", { name: /^Watcher · Reviewer, watching Refactor parser, Approval,/u })).toBeVisible();
      expect(document.querySelector('[data-work-section-heading="snoozed"]')).toBeNull();
    });

    it("lists it on its own while its chat stays settled", () => {
      renderWatched({ settledAt: now.toISOString() });
      expect(section("needs-you")).toEqual(["Watcher · Reviewer · Refactor parser"]);
      expect(document.querySelector('[data-work-section-heading="done"]')).toHaveTextContent(/^Settled1$/u);
      expect(document.querySelector("[data-waiting-on]")).toHaveTextContent(/^npm run lint$/u);
    });
  });

  it("keeps the watcher marker when the watched chat is archived", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12, 30));
    const watched = conversation(WATCHED_ID, "Refactor parser", new Date(2026, 7, 11, 11), {
      archivedAt: new Date(2026, 7, 11, 12).toISOString(),
    });
    const watcher = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", new Date(2026, 7, 11, 12));
    const view = renderSidebar([watched, watcher]);
    view.rerenderSnapshot({ ...snapshot([watched, watcher]), watchers: [link({
      projectId: project.id,
      status: "paused",
      pauseReason: "watched-archived",
    })] });
    const row = screen.getByRole("button", { name: /^Watcher · Reviewer · Refactor parser, Watcher · Reviewer, watching Refactor parser,/u });
    expect(row.querySelector(".thread-watcher-mark")).toHaveTextContent("Watcher");
  });

  it("never gives a top-level watcher row the generic new-completion mark", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12, 30));
    const watched = conversation(WATCHED_ID, "Refactor parser", new Date(2026, 7, 11, 11), {
      archivedAt: new Date(2026, 7, 11, 12).toISOString(),
    });
    const watcher = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", new Date(2026, 7, 11, 12), {
      completedAt: new Date(2026, 7, 11, 12, 10).toISOString(),
      lastViewedAt: new Date(2026, 7, 11, 12).toISOString(),
    });
    const view = renderSidebar([watched, watcher]);
    view.rerenderSnapshot({ ...snapshot([watched, watcher]), watchers: [link({
      projectId: project.id,
      status: "paused",
      pauseReason: "watched-archived",
    })] });
    const row = screen.getByRole("button", { name: /^Watcher · Reviewer · Refactor parser, Watcher · Reviewer, watching Refactor parser,/u });
    expect(row).not.toHaveAccessibleName(/New completion/u);
    expect(row.closest(".activity-thread")).not.toHaveClass("is-unread");
    expect(row.closest(".activity-thread")!.querySelector(".thread-unread-mark")).toBeNull();
  });

  it("lists a watcher running its final check while its chat sits in a collapsed Settled section", () => {
    vi.useFakeTimers();
    const now = new Date(2026, 7, 11, 12, 30);
    vi.setSystemTime(now);
    const watched = conversation(WATCHED_ID, "Refactor parser", new Date(2026, 7, 11, 11), {
      settledAt: new Date(2026, 7, 11, 12).toISOString(),
    });
    const watcher = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", now, { status: "running" });
    const runs: WorkspaceRun[] = [{
      id: "run-watcher",
      kind: "agent",
      projectId: project.id,
      conversationId: WATCHER_ID,
      actionId: null,
      label: watcher.title,
      detail: null,
      status: "running",
      attentionState: "acknowledged",
      canStop: true,
      port: null,
      startedAt: now.toISOString(),
      finishedAt: null,
    }];
    const view = renderSidebar([watched, watcher], vi.fn(), runs);
    view.rerenderSnapshot({ ...snapshot([watched, watcher], runs), watchers: [link({ projectId: project.id, status: "waking" })] });
    expect(screen.getByRole("button", { name: /^Settled/u })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^Refactor parser,/u })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Working 1" })).toBeVisible();
    const row = screen.getByRole("button", { name: /^Watcher · Reviewer · Refactor parser, Watcher · Reviewer, watching Refactor parser,/u });
    expect(row.closest("[data-work-section]")).toHaveAttribute("data-work-section", "working");
    expect(row.querySelector(".thread-watcher-mark")).not.toBeNull();
  });
});

describe("inbox sidebar structure", () => {
  it("lists running chats under Working after Idle and moves them out when they ask or finish", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const open = conversation("open-run", "Open running chat", new Date(2026, 7, 11, 11), { status: "running" });
    const background = conversation("bg-run", "Background running chat", new Date(2026, 7, 11, 10), { status: "running" });
    const idle = conversation("idle", "Quiet chat", new Date(2026, 7, 11, 9));
    const runs = [runningRun(open), runningRun(background)];
    const view = renderSidebar([open, background, idle], vi.fn(), runs);
    const work = screen.getByRole("list", { name: "Work" });
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Idle1", "Working2"]);
    expect(screen.queryByRole("button", { name: /^Working/u })).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Working" })).not.toBeInTheDocument();
    const rows = within(work).getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("data-work-section"))).toEqual(["idle", "working", "working"]);
    expect(rows.map((row) => row.getAttribute("aria-posinset"))).toEqual(["1", "2", "3"]);
    expect(rows.every((row) => row.getAttribute("aria-setsize") === "3")).toBe(true);
    expect(within(work).getByRole("button", { name: /^Open running chat,.*Working/u })).toHaveAttribute("aria-current", "page");
    within(work).getByRole("button", { name: /^Open running chat,/u }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(within(work).getByRole("button", { name: /^Background running chat,/u })).toHaveFocus();

    const asking = { ...background, status: "needs-input" as const, attentionKind: "input" as const, pendingInput: true };
    const finished = {
      ...open,
      status: "completed" as const,
      completedAt: new Date(2026, 7, 11, 11, 30).toISOString(),
    };
    view.rerenderSnapshot(snapshot([finished, asking, idle], [
      { ...runningRun(open), status: "succeeded", canStop: false, finishedAt: new Date(2026, 7, 11, 11, 30).toISOString() },
    ]));
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Needs you1", "Idle2"]);
    expect(within(work).getByRole("button", { name: /^Background running chat,.*Input/u }).closest("[data-work-section]"))
      .toHaveAttribute("data-work-section", "needs-you");
    expect(within(work).getByRole("button", { name: /^Open running chat,/u }).closest("[data-work-section]"))
      .toHaveAttribute("data-work-section", "idle");
  });

  it("marks only what needs you and lets every other row recede", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const active = conversation("active", "Open chat", new Date(2026, 7, 11, 11, 30));
    const unseen = conversation("unseen", "Unseen finish", new Date(2026, 7, 11, 11), {
      status: "completed",
      completedAt: new Date(2026, 7, 11, 11).toISOString(),
      lastViewedAt: new Date(2026, 7, 11, 10).toISOString(),
    });
    const seen = conversation("seen", "Seen finish", new Date(2026, 7, 11, 10), {
      status: "completed",
      completedAt: new Date(2026, 7, 11, 10).toISOString(),
      lastViewedAt: new Date(2026, 7, 11, 10, 30).toISOString(),
    });
    const marked = conversation("marked", "Marked for later", new Date(2026, 7, 11, 9), {
      markedUnreadAt: new Date(2026, 7, 11, 9, 30).toISOString(),
    });
    const approval = conversation("approval", "Needs approval", new Date(2026, 7, 11, 8), {
      status: "needs-input",
      attentionKind: "approval",
      pendingApproval: true,
    });
    const failed = conversation("failed", "Failed loudly", new Date(2026, 7, 11, 7), { status: "failed" });
    const acknowledged = conversation("acknowledged", "Failed quietly", new Date(2026, 7, 11, 6), { status: "failed" });
    renderSidebar([active, unseen, seen, marked, approval, failed, acknowledged], vi.fn(), [
      { ...dismissedRun(acknowledged), attentionState: "acknowledged" },
    ]);
    const button = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title},`, "u") });
    const row = (title: string) => button(title).closest<HTMLElement>(".activity-thread")!;
    const dot = (title: string) => row(title).querySelector(".activity-thread-dot [data-work-status]")?.getAttribute("data-work-status") ?? null;
    const section = (title: string) => row(title).getAttribute("data-work-section");

    expect(dot("Unseen finish")).toBe("unread");
    expect(section("Unseen finish")).toBe("needs-you");
    expect(row("Unseen finish")).toHaveClass("is-unread");
    expect(row("Unseen finish")).not.toHaveClass("is-receded");
    expect(row("Unseen finish")).not.toHaveTextContent("Done");
    expect(button("Unseen finish")).toHaveAccessibleName(/, Done, New completion$/u);

    expect(dot("Seen finish")).toBeNull();
    expect(section("Seen finish")).toBe("idle");
    expect(row("Seen finish")).toHaveClass("is-receded");
    expect(button("Seen finish")).toHaveAccessibleName(/, Completed$/u);

    expect(dot("Marked for later")).toBe("unread");
    expect(row("Marked for later")).not.toHaveClass("is-receded");
    expect(button("Marked for later")).toHaveAccessibleName(/, Unread$/u);
    expect(dot("Needs approval")).toBe("approval");
    expect(row("Needs approval")).not.toHaveClass("is-receded");
    expect(row("Needs approval")).not.toHaveTextContent("Approval");
    expect(dot("Failed loudly")).toBe("failed");
    expect(section("Failed loudly")).toBe("needs-you");
    expect(row("Failed loudly")).not.toHaveClass("is-receded");
    expect(dot("Failed quietly")).toBeNull();
    expect(section("Failed quietly")).toBe("idle");
    expect(row("Failed quietly")).toHaveClass("is-receded");
    expect(button("Failed quietly")).toHaveAccessibleName(/, Failed$/u);
    expect(dot("Open chat")).toBeNull();
    expect(row("Open chat")).not.toHaveClass("is-receded");
    expect(document.querySelector(".thread-unread-mark")).toBeNull();
  });

  it("shows one current provider per chat even with a single provider, distinct titles or a handoff", () => {
    const codex = conversation("one", "Fix login", new Date());
    const other = conversation("two", "Tidy the docs", new Date(), {
      providerId: "claude",
      modelSelection: providerNativeModelSelection({ providerId: "claude" }),
    });
    const view = renderSidebar([codex]);
    const mark = (id: string) => document.querySelectorAll(
      `[data-sidebar-motion-id="thread:${id}"] .activity-thread-provider [data-provider-id]`,
    );
    expect(mark("one")).toHaveLength(1);
    expect(mark("one")[0]).toHaveAttribute("data-provider-id", "codex");
    const twin = conversation("three", "Fix login", new Date(), {
      providerId: "claude",
      modelSelection: providerNativeModelSelection({ providerId: "claude" }),
    });
    view.rerenderSnapshot(snapshot([codex, other, twin]));
    for (const id of ["one", "two", "three"]) {
      expect(mark(id)).toHaveLength(1);
      expect(mark(id)[0]).toHaveAttribute("data-provider-id", id === "one" ? "codex" : "claude");
      expect(mark(id)[0]).toHaveAttribute("aria-hidden", "true");
    }
    expect(document.querySelector(".activity-thread-topline .activity-thread-provider")).toBeNull();
    for (const name of [/^Fix login, OpenAI,/u, /^Fix login, Anthropic,/u, /^Tidy the docs, Anthropic,/u]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    view.rerenderSnapshot(snapshot([{ ...codex, providerId: other.providerId, modelSelection: other.modelSelection }]));
    expect(mark("one")).toHaveLength(1);
    expect(mark("one")[0]).toHaveAttribute("data-provider-id", "claude");
    expect(screen.getByRole("button", { name: /^Fix login, Anthropic,/u })).toBeInTheDocument();
  });

  it("marks each row with the project's monogram unless the project has its own icon", () => {
    const docs: Project = { ...project, id: "project-docs", name: "Docs site", path: "/workspace/docs" };
    const iconic: Project = {
      ...project,
      id: "project-iconic",
      name: "Iconic",
      path: "/workspace/iconic",
      preferences: { ...defaultProjectPreferences(), icon: { kind: "symbol", name: "globe" } },
    };
    renderSidebar([
      conversation("studio", "Studio chat", new Date()),
      conversation("docs", "Docs chat", new Date(), { projectId: docs.id }),
      conversation("iconic", "Iconic chat", new Date(), { projectId: iconic.id }),
    ], vi.fn(), [], { projects: [project, docs, iconic] });
    const mark = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title},`, "u") })
      .querySelector(".activity-thread-context > .activity-thread-mark .project-monogram");
    expect(mark("Studio chat")).toHaveTextContent(/^ST$/u);
    expect(mark("Studio chat")).toHaveAttribute("aria-hidden", "true");
    expect(mark("Docs chat")).toHaveTextContent(/^DS$/u);
    expect(mark("Iconic chat")).toBeNull();
    expect(screen.getByRole("button", { name: /^Iconic chat,/u }).querySelector(".lucide-globe")).not.toBeNull();
  });

  it("offers Snooze and Settle on an open row and Reopen on a settled one", () => {
    const row = conversation("row", "Hover me", new Date());
    const settled = conversation("settled", "Settled chat", new Date(), { settledAt: new Date().toISOString() });
    renderSidebar([row, settled]);
    const item = screen.getByRole("button", { name: /^Hover me,/u }).closest<HTMLElement>(".activity-thread")!;
    const actions = item.querySelector(".thread-inline-actions")!;
    expect(actions.parentElement).toBe(item);
    expect(within(actions as HTMLElement).getByRole("button", { name: "Snooze Hover me" })).toBeInTheDocument();
    expect(within(actions as HTMLElement).getByRole("button", { name: "Settle Hover me" })).toHaveTextContent(/^Settle$/u);
    fireEvent.click(screen.getByRole("button", { name: "Settled 1" }));
    expect(screen.getByRole("button", { name: "Reopen Settled chat" })).toHaveTextContent(/^Reopen$/u);
  });

  it("filters by project from an anchored popover that can also add a project", () => {
    const docs: Project = { ...project, id: "project-docs", name: "Docs", path: "/workspace/docs" };
    const view = renderSidebar([conversation("studio", "Studio chat", new Date())], vi.fn(), [], { projects: [project, docs] });
    const trigger = screen.getByRole("button", { name: "Filter work by project" });
    expect(trigger).toHaveAccessibleDescription("Showing all projects");
    expect(trigger.querySelector(".lucide-folder")).not.toBeNull();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const dialog = screen.getByRole("dialog", { name: "Choose project filter" });
    expect(dialog.closest(".project-scope-popover")).not.toBeNull();
    expect(within(dialog).getByRole("option", { name: "All projects" })).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByRole("option", { name: "Docs" }).querySelector(".project-monogram")).toHaveTextContent("DO");
    fireEvent.click(within(dialog).getByRole("option", { name: "Docs" }));
    expect(trigger).toHaveAccessibleDescription("Showing Docs");
    expect(trigger).toHaveClass("is-filtered");
    expect(trigger.querySelector(".project-monogram")).toHaveTextContent("DO");

    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Choose project filter" })).getByRole("button", { name: "Add project…" }));
    expect(view.props.onImportProject).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Choose project filter" })).not.toBeInTheDocument();
  });

  it("rests the aurora light while nothing runs or waits", () => {
    const idle = conversation("idle", "Quiet chat", new Date());
    const view = renderSidebar([idle]);
    const aurora = view.container.querySelector(".sidebar-aurora")!;
    expect(aurora).toHaveClass("is-still");
    const running = { ...idle, status: "running" as const };
    view.rerenderSnapshot(snapshot([running], [runningRun(running)]));
    expect(aurora).toHaveClass("is-moving");
    expect(aurora).toHaveAttribute("data-activity", "working");
  });
});
