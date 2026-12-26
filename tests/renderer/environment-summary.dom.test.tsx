import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/lazySurfaceLoaders", () => ({
  loadCommitDialog: vi.fn(),
  prefetchWorkspaceTool: vi.fn(),
}));

import { BackgroundTasksSurface } from "../../src/renderer/src/components/BackgroundTasksSurface";
import { AttachmentsSurface } from "../../src/renderer/src/components/AttachmentsSurface";
import {
  CheckoutBranchControlProvider,
  CheckoutBranchSlot,
} from "../../src/renderer/src/components/CheckoutBranchControl";
import { UsageSurface } from "../../src/renderer/src/components/UsageSurface";
import WorkspaceGitActionMenu from "../../src/renderer/src/components/WorkspaceGitActionMenu";
import { WorkspaceHeader } from "../../src/renderer/src/components/WorkspaceHeader";
import { OpenInControl } from "../../src/renderer/src/components/workspace-header/OpenInControl";
import { PanelLayoutControls } from "../../src/renderer/src/components/workspace-header/PanelLayoutControls";
import { ProjectActionsControl } from "../../src/renderer/src/components/workspace-header/ProjectActionsControl";
import type { EnvironmentSummarySnapshot } from "../../src/renderer/src/utils/environmentSummary";
import type { WorkspaceRunsModel } from "../../src/renderer/src/utils/workspaceRuns";
import type { Project } from "../../src/shared/contracts";
import { nativePreviewSuspended } from "../../src/renderer/src/utils/nativePreviewOverlay";

type EnvironmentRun = EnvironmentSummarySnapshot["checks"][number];

function environmentRun(
  overrides: Partial<EnvironmentRun> = {},
): EnvironmentRun {
  return {
    id: "check",
    kind: "check",
    projectId: "project-1",
    conversationId: null,
    label: "Check",
    status: "running",
    canStop: false,
    port: null,
    contextLabel: null,
    canOpenPreview: false,
    canAcknowledge: false,
    canDismiss: false,
    ...overrides,
  };
}

const summary: EnvironmentSummarySnapshot = {
  projectName: "Inertia",
  workspace: {
    label: "Worktree",
    value: "environment-panel",
    path: "/workspace/worktrees/environment-panel",
  },
  openTarget: {
    name: "inertia",
    path: "/workspace/worktrees/environment-panel",
  },
  runtime: { status: "online" },
  changes: {
    files: 2,
    insertions: 9,
    deletions: 4,
    repositories: 2,
  },
  gitState: "ready",
  gitNotice: null,
  branch: { label: "Branches", value: "2 repositories" },
  repositories: [{
    repositoryPath: ".",
    state: "ready",
    error: null,
    branch: "codex/summary",
    upstream: "origin/codex/summary",
    ahead: 1,
    behind: 0,
    hasRemote: true,
    pullRequest: {
      available: true,
      remoteName: "origin",
      forge: "github",
      unavailableReason: null,
    },
    files: 2,
    insertions: 9,
    deletions: 4,
    clean: false,
    truncated: false,
    authorityRef: "root-authority",
    commitAction: {
      id: "commit",
      label: "Commit",
      detail: "Review and commit 2 changed files.",
      disabled: false,
    },
    pushAction: {
      id: "push",
      label: "Push 1",
      detail: "Commit local changes before pushing.",
      disabled: true,
    },
  }, {
    repositoryPath: "packages/docs",
    state: "ready",
    error: null,
    branch: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    hasRemote: false,
    pullRequest: undefined,
    files: 0,
    insertions: 0,
    deletions: 0,
    clean: true,
    truncated: false,
    authorityRef: "docs-authority",
    commitAction: {
      id: "commit",
      label: "Commit",
      detail: "There are no local changes to commit.",
      disabled: true,
    },
    pushAction: {
      id: "push",
      label: "Push",
      detail: "Check out a local branch first.",
      disabled: true,
    },
  }],
  checks: [],
  localServers: [{
    ...environmentRun({
      id: "preview-service",
      kind: "service",
      conversationId: "conversation-2",
      label: "Docs preview",
      canStop: true,
      port: 4173,
      contextLabel: "Docs chat (docs/preview) · npm run preview",
      canOpenPreview: true,
    }),
    url: "http://127.0.0.1:4173",
  }],
  usage: {
    providerId: "codex",
    providerLabel: "Codex",
    modelNames: [],
    context: {
      quality: "current",
      remainingPercent: 72,
      valueLabel: "72%",
      accessibleLabel: "Context 72% remaining",
      updatedAt: "2026-08-12T10:00:00.000Z",
    },
    quota: {
      freshness: "current",
      source: "selected-route",
      updatedAt: "2026-08-12T10:00:00.000Z",
      limits: [{
        id: "five-hour",
        label: "Five-hour limit",
        remainingPercent: 64,
        windowMinutes: 300,
        resetsAt: "2026-08-12T12:00:00.000Z",
      }],
    },
  },
  subagents: [{
    id: "trace-1",
    providerName: "Review",
    providerRole: "reviewer",
    status: "running",
  }],
  attachments: [
    { id: "attachment-1", name: "reference.png", mimeType: "image/png", size: 1024 },
    { id: "attachment-2", name: "requirements.pdf", mimeType: "application/pdf", size: 2048 },
    {
      id: "attachment-3",
      name: "forecast.xlsx",
      size: 4096,
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
  ],
};

const project: Project = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Inertia",
  path: "/workspace/inertia",
  normalizedPath: "/workspace/inertia",
  repositoryIdentity: null,
  repositoryRoot: null,
  repositoryRelativePath: "",
  groupingMode: null,
  gitRepositoryLimit: 64,
  color: "#6366f1",
  status: "ready",
  createdAt: "2026-07-29T10:00:00.000Z",
  updatedAt: "2026-07-29T10:00:00.000Z",
};

function runsModel(
  overrides: Partial<WorkspaceRunsModel> = {},
): WorkspaceRunsModel {
  return {
    localServers: summary.localServers,
    checks: summary.checks,
    onStopRun: vi.fn(),
    onOpenRunPreview: vi.fn(),
    onAcknowledgeRun: vi.fn(),
    onDismissRun: vi.fn(),
    ...overrides,
  };
}

function backgroundTasksSurface(): React.JSX.Element {
  return (
    <BackgroundTasksSurface
      runtimeStatus={summary.runtime.status}
      subagents={[]}
      turns={[]}
      runs={[]}
      conversationId={null}
    />
  );
}

function attachmentsSurface(overrides: Partial<EnvironmentSummarySnapshot> = {}): React.JSX.Element {
  return <AttachmentsSurface attachments={(overrides.attachments ?? summary.attachments)} />;
}

function RunControl({
  runs,
  actions = [],
}: {
  runs: WorkspaceRunsModel;
  actions?: Parameters<typeof ProjectActionsControl>[0]["actions"];
}): React.JSX.Element {
  return (
    <ProjectActionsControl
      presentation="toolbar"
      projectId={project.id}
      actions={actions}
      runs={runs}
      onRunAction={vi.fn()}
      onAddAction={vi.fn()}
    />
  );
}

async function openRunMenu(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole("button", { name: "Project action options" }));
  const menu = await screen.findByRole("menu", { name: "Project actions" });
  await within(menu).findByRole("group", { name: "Running" });
  return menu;
}

describe("Environment content in its workspace surfaces", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      media: "",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  it("explains an empty chat and shows all available attachments without an expansion step", () => {
    const view = render(attachmentsSurface({ attachments: [] }));
    expect(screen.getByText("No attachments")).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
    const attachments = Array.from({ length: 9 }, (_, index) => ({
      id: `gallery-${index}`, name: `shot-${index}.png`, mimeType: "image/png" as const, size: 2048,
    }));
    view.rerender(attachmentsSurface({ attachments }));
    expect(within(screen.getByRole("list", { name: "Chat attachments" })).getAllByRole("listitem")).toHaveLength(9);
    expect(screen.getByRole("heading", { name: "9 attachments" })).toBeVisible();
    expect(screen.queryByText("No attachments")).toBeNull();
  });

  it("labels the bounded gallery truthfully and keeps split attachment headings unique", () => {
    const attachments = Array.from({ length: 60 }, (_, index) => ({
      id: `gallery-${index}`, name: `shot-${index}.png`, mimeType: "image/png" as const, size: 2048,
    }));
    const view = render(<>{attachmentsSurface({ attachments })}{attachmentsSurface()}</>);
    expect(screen.getByRole("heading", { name: "Newest 60 attachments" })).toBeVisible();
    const labels = [...view.container.querySelectorAll(".environment-attachments")]
      .map((element) => element.getAttribute("aria-labelledby"));
    expect(new Set(labels).size).toBe(2);
    for (const label of labels) expect(document.getElementById(label!)).not.toBeNull();
  });

  it("opens real recent-attachment previews by ID from Attachments and closes on context change", async () => {
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element): void {
        this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      disconnect(): void {}
    });
    const view = render(attachmentsSurface());
    const list = screen.getByRole("list", { name: "Chat attachments" });
    const imageButton = within(list).getByRole("button", { name: "Preview attachment reference.png" });
    const thumbnail = imageButton.querySelector("img")!;
    expect(thumbnail).toHaveAttribute("src", "inertia://bundle/attachment-preview/attachment-1");
    expect(imageButton).toHaveTextContent("PNG image · 1.0 KB");
    fireEvent.load(thumbnail);
    expect(thumbnail.parentElement).toHaveAttribute("data-thumbnail-state", "ready");
    await userEvent.click(imageButton);
    expect(nativePreviewSuspended()).toBe(true);
    const preview = await screen.findByRole("dialog", { name: "reference.png" });
    const fullImage = within(preview).getByRole("img", { name: "reference.png" });
    expect(fullImage).toHaveAttribute("src", thumbnail.getAttribute("src"));
    fireEvent.error(fullImage);
    expect(within(preview).getByRole("alert")).toHaveTextContent("Preview unavailable");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(nativePreviewSuspended()).toBe(false);
    await userEvent.click(imageButton);
    await screen.findByRole("dialog", { name: "reference.png" });
    view.rerender(attachmentsSurface({ attachments: [] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("list", { name: "Chat attachments" })).toBeNull();
    expect(nativePreviewSuspended()).toBe(false);
  });

  it("separates background tasks from the dedicated attachment browser", () => {
    render(<>{backgroundTasksSurface()}{attachmentsSurface()}</>);
    const tasks = screen.getByRole("region", { name: "Background tasks" });
    expect(within(tasks).getByText("No background tasks")).toBeVisible();
    expect(within(tasks).queryByRole("list", { name: "Chat attachments" })).toBeNull();
    const attachments = screen.getByRole("region", { name: "Attachments" });
    expect(within(attachments).getByText("reference.png")).toBeVisible();
    expect(within(attachments).getByText("requirements.pdf")).toBeVisible();
    expect(within(attachments).getByText("forecast.xlsx")).toBeVisible();
    expect(attachments.querySelector(".lucide-file-spreadsheet")).not.toBeNull();
  });

  it("shows every provider limit with its window, reset and this chat's context in Usage", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-12T10:00:00.000Z"));
    render(<UsageSurface usage={summary.usage} onRefreshUsage={vi.fn()} />);
    const usage = screen.getByRole("region", { name: "Usage" });
    expect(within(usage).getByRole("heading", { name: "Codex" })).toBeVisible();
    expect(within(usage).getByText("Current")).toBeVisible();
    const meter = within(usage).getByRole("meter", { name: "Five-hour limit remaining" });
    expect(meter).toHaveAttribute("aria-valuenow", "64");
    expect(within(usage).getByText("64% left")).toBeVisible();
    expect(within(usage).getByText("Context window")).toBeVisible();
    // The visible value is aria-hidden; the readable label sits beside it as
    // visually hidden text instead of an aria-label on a generic element.
    expect(within(usage).getByText("Context 72% remaining").closest("b")).toHaveTextContent("72%");
    expect(within(usage).queryByRole("button", { name: "Refresh usage" })).not.toBeInTheDocument();
  });

  it("shows a window whose reset has passed as reset instead of its old percentage", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-08-12T12:00:05.000Z"));
      render(
        <UsageSurface
          usage={{
            ...summary.usage!,
            quota: {
              ...summary.usage!.quota,
              limits: [{ ...summary.usage!.quota.limits[0]!, remainingPercent: 12 }],
            },
          }}
        />,
      );
      const meter = screen.getByRole("meter", { name: "Five-hour limit remaining" });
      expect(meter).not.toHaveAttribute("aria-valuenow");
      expect(meter).toHaveAttribute("aria-valuetext", "Reset due, usage not yet updated");
      expect(screen.getByText("Reset")).toBeVisible();
      expect(screen.getByText("Reset due · updating")).toBeVisible();
      expect(screen.queryByText("12% left")).not.toBeInTheDocument();
      expect(meter.closest("li")).not.toHaveAttribute("data-low");
    } finally {
      vi.useRealTimers();
    }
  });

  it("switches a window to reset at its reset time without waiting for the minute tick", () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-08-12T11:59:50.000Z"));
    render(<UsageSurface usage={summary.usage} />);
    expect(screen.getByText("64% left")).toBeVisible();
    act(() => { vi.advanceTimersByTime(10_100); });
    expect(screen.getByText("Reset")).toBeVisible();
    expect(screen.getByText("Reset due · updating")).toBeVisible();
  });

  it("shows a manual usage refresh as pending and reports a failed one", async () => {
    let settle: { resolve: () => void; reject: (error: Error) => void } | null = null;
    const onRefreshUsage = vi.fn(() => new Promise<void>((resolve, reject) => {
      settle = { resolve, reject };
    }));
    const stale = {
      ...summary.usage!,
      quota: { ...summary.usage!.quota, freshness: "stale" as const },
    };
    const view = render(<UsageSurface usage={stale} onRefreshUsage={onRefreshUsage} />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh usage" }));
    expect(onRefreshUsage).toHaveBeenCalledOnce();
    const pending = screen.getByRole("button", { name: "Refreshing…" });
    expect(pending).toBeDisabled();
    expect(screen.getByText("Refreshing")).toBeVisible();
    fireEvent.click(pending);
    expect(onRefreshUsage).toHaveBeenCalledOnce();

    await act(async () => settle!.reject(new Error("The provider did not report usage.")));
    expect(await screen.findByRole("status")).toHaveTextContent("Could not refresh. Showing cached usage.");
    expect(screen.getByRole("button", { name: "Refresh usage" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Refresh usage" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await act(async () => settle!.resolve());
    view.rerender(
      <UsageSurface
        usage={{ ...stale, quota: { ...stale.quota, freshness: "current", updatedAt: "2026-08-12T10:05:00.000Z" } }}
        onRefreshUsage={onRefreshUsage}
      />,
    );
    expect(screen.getByText("Current")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Refresh/u })).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows current, stale, refreshing, and unavailable Usage without inventing quota", () => {
    const onRefreshUsage = vi.fn();
    const view = render(<UsageSurface usage={summary.usage} onRefreshUsage={onRefreshUsage} />);
    expect(screen.getByText("Current")).toBeVisible();

    view.rerender(
      <UsageSurface
        onRefreshUsage={onRefreshUsage}
        usage={{
          ...summary.usage!,
          context: {
            ...summary.usage!.context,
            quality: "stale",
            valueLabel: "72% · stale",
            accessibleLabel: "Context 72% remaining, stale",
          },
          quota: { ...summary.usage!.quota, freshness: "stale", updatedAt: null, limits: [] },
        }}
      />,
    );
    expect(screen.getByText("Stale")).toBeVisible();
    expect(screen.getByText("No provider limits reported")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Refresh usage" }));
    expect(onRefreshUsage).toHaveBeenCalledOnce();

    view.rerender(
      <UsageSurface
        onRefreshUsage={onRefreshUsage}
        usage={{
          ...summary.usage!,
          quota: { ...summary.usage!.quota, freshness: "refreshing", limits: [] },
        }}
      />,
    );
    expect(screen.getByText("Refreshing provider limits…")).toBeVisible();
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();

    view.rerender(
      <UsageSurface
        onRefreshUsage={onRefreshUsage}
        usage={{
          ...summary.usage!,
          quota: {
            ...summary.usage!.quota,
            freshness: "unavailable",
            source: "isolated",
            limits: [],
          },
        }}
      />,
    );
    expect(screen.getByText("Unavailable for this backend")).toBeVisible();
    expect(screen.getByText(/not shared with this custom backend route/u)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Refresh usage" })).not.toBeInTheDocument();

    view.rerender(<UsageSurface usage={null} onRefreshUsage={onRefreshUsage} />);
    expect(screen.getByText("No provider route selected")).toBeVisible();
  });

  it("labels Usage older than the freshness window as cached with its age", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-08-12T10:09:40.000Z"));
      render(<UsageSurface usage={{ ...summary.usage!, quota: { ...summary.usage!.quota, freshness: "stale" } }} />);
      expect(screen.getByText("Cached · updated 9 min ago")).toBeVisible();
      expect(screen.queryByText("Stale")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves local servers into Run with their status in text, not a dot", async () => {
    const runs = runsModel();
    render(<RunControl runs={runs} />);
    expect(screen.getByRole("button", { name: "Add action, 1 running" })).toBeVisible();

    const menu = await openRunMenu();
    const server = within(menu).getByRole("group", {
      name: "Docs preview · Docs chat (docs/preview) · npm run preview",
    });
    expect(within(server).getByText("Running · http://127.0.0.1:4173 · Docs chat (docs/preview) · npm run preview"))
      .toBeVisible();
    expect(document.querySelector(".header-live-dot, .header-run-state")).toBeNull();
    fireEvent.click(within(server).getByRole("menuitem", { name: /Stop Docs preview · Docs chat/u }));
    expect(runs.onStopRun).toHaveBeenCalledWith(summary.localServers[0]);
    fireEvent.click(within(server).getByRole("menuitem", { name: /Open preview for Docs preview/u }));
    expect(runs.onOpenRunPreview).toHaveBeenCalledWith(summary.localServers[0]);
    expect(screen.queryByRole("menu", { name: "Project actions" })).not.toBeInTheDocument();
  });

  it("offers only Add action when no validated server or check is active", () => {
    render(<RunControl runs={runsModel({ localServers: [], checks: [] })} />);
    expect(screen.getByRole("button", { name: "Add action" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Project action options" })).not.toBeInTheDocument();
    expect(screen.queryByText(/running/iu)).not.toBeInTheDocument();
  });

  it("preserves all run controls and sibling owner context in Run", async () => {
    const failed = environmentRun({
      id: "failed-check",
      conversationId: "conversation-2",
      label: "Typecheck",
      status: "failed",
      contextLabel: "Release chat (codex/release)",
      canAcknowledge: true,
      canDismiss: true,
    });
    const runs = runsModel({ checks: [failed] });
    render(<RunControl runs={runs} />);
    const menu = await openRunMenu();
    fireEvent.click(within(menu).getByRole("menuitem", {
      name: "Acknowledge Typecheck · Release chat (codex/release)",
    }));
    fireEvent.click(within(menu).getByRole("menuitem", {
      name: "Dismiss Typecheck · Release chat (codex/release)",
    }));
    expect(runs.onAcknowledgeRun).toHaveBeenCalledWith(failed);
    expect(runs.onDismissRun).toHaveBeenCalledWith(failed);
    expect(within(menu).getByText(/Needs attention/u)).toBeVisible();
  });

  it("names each run row action in the shared tooltip instead of a native title", async () => {
    const failed = environmentRun({
      id: "failed-check",
      label: "Typecheck",
      status: "failed",
      canAcknowledge: true,
      canDismiss: true,
    });
    render(<RunControl runs={runsModel({ checks: [failed] })} />);
    const menu = await openRunMenu();
    const actions = [
      within(menu).getByRole("menuitem", { name: /^Stop Docs preview/u }),
      within(menu).getByRole("menuitem", { name: /^Open preview for Docs preview/u }),
      within(menu).getByRole("menuitem", { name: "Acknowledge Typecheck" }),
      within(menu).getByRole("menuitem", { name: "Dismiss Typecheck" }),
    ];
    for (const action of actions) expect(action).not.toHaveAttribute("title");
    fireEvent.pointerEnter(actions[0]!, { pointerType: "mouse" });
    await waitFor(() => expect([...document.querySelectorAll('[role="tooltip"]')].map(({ textContent }) => textContent)).toContain("Stop"));
    fireEvent.pointerLeave(actions[0]!, { pointerType: "mouse" });
  });

  it("moves focus to the next run action when a row disappears", async () => {
    const running = environmentRun({ id: "build", label: "Build", canStop: true });
    const failed = environmentRun({
      id: "typecheck",
      label: "Typecheck",
      status: "failed",
      canAcknowledge: true,
    });
    const runs = runsModel({ localServers: [], checks: [running, failed] });
    const view = render(<RunControl runs={runs} />);
    const menu = await openRunMenu();
    const stop = within(menu).getByRole("menuitem", { name: "Stop Build" });
    stop.focus();
    fireEvent.click(stop);
    view.rerender(<RunControl runs={{ ...runs, checks: [failed] }} />);
    expect(screen.getByRole("menuitem", { name: "Acknowledge Typecheck" })).toHaveFocus();
  });

  it("does not steal focus after the user leaves a disappearing run action", async () => {
    const running = environmentRun({ id: "build", label: "Build", canStop: true });
    const failed = environmentRun({
      id: "typecheck",
      label: "Typecheck",
      status: "failed",
      canAcknowledge: true,
    });
    const runs = runsModel({ localServers: [], checks: [running, failed] });
    const view = render(
      <>
        <RunControl runs={runs} />
        <button type="button">Outside</button>
      </>,
    );
    const menu = await openRunMenu();
    const stop = within(menu).getByRole("menuitem", { name: "Stop Build" });
    stop.focus();
    fireEvent.click(stop);
    screen.getByRole("button", { name: "Outside" }).focus();
    view.rerender(
      <>
        <RunControl runs={{ ...runs, checks: [failed] }} />
        <button type="button">Outside</button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Outside" })).toHaveFocus();
  });

  it("names the platform file manager truthfully in Open", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin", copyText: vi.fn() },
    });
    try {
      const onRevealFolder = vi.fn();
      render(
        <OpenInControl
          presentation="toolbar"
          checkoutName="inertia"
          checkoutPath={summary.openTarget?.path ?? null}
          filesAvailable
          onOpenFolder={vi.fn()}
          onRevealFolder={onRevealFolder}
          onOpenFiles={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Choose where to open" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: /^Finder/u }));
      expect(onRevealFolder).toHaveBeenCalledOnce();
      expect(screen.getByRole("button", { name: "Open inertia in Finder" })).toBeVisible();
    } finally {
      Reflect.deleteProperty(window, "inertia");
    }
  });

  it("names detached state in the checkout strip branch selector", async () => {
    const onRefreshBranches = vi.fn();
    render(
      <CheckoutBranchControlProvider
        value={{
          project,
          conversation: null,
          gitStatus: {
            isRepository: true,
            root: project.path,
            branch: null,
            upstream: null,
            ahead: 0,
            behind: 0,
            hasRemote: false,
            files: [],
            insertions: 0,
            deletions: 0,
          },
          branches: [],
          busy: false,
          onRefreshBranches,
          onSwitchBranch: vi.fn(),
          onCreateBranch: vi.fn(),
          onCreateConversationOnBranch: vi.fn(),
          onCreateConversationInWorktree: vi.fn(),
          onCreateConversationInIsolatedWorktree: vi.fn(),
        }}
      >
        <CheckoutBranchSlot branch="Detached HEAD" />
      </CheckoutBranchControlProvider>,
    );
    const trigger = await screen.findByRole("button", {
      name: "Detached HEAD, create or check out a branch",
    });
    expect(trigger).toHaveTextContent("Detached HEAD · Create branch");
    fireEvent.click(trigger);
    expect(onRefreshBranches).toHaveBeenCalledOnce();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });

  it("surfaces Git failures in the Git menu instead of a separate Environment row", () => {
    render(
      <WorkspaceGitActionMenu
        status={{
          isRepository: true,
          root: project.path,
          branch: "main",
          upstream: null,
          ahead: 0,
          behind: 0,
          hasRemote: false,
          files: [],
          insertions: 0,
          deletions: 0,
        }}
        busy={false}
        notice="Permission denied."
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByText("Permission denied.")).toHaveAttribute("role", "status");
  });

  it("does not offer workspace actions before a task has a project", () => {
    render(
      <WorkspaceHeader
        project={null}
        conversation={null}
        view="workspace"
        sidebarCollapsed={false}
        gitStatus={null}
        branches={[]}
        actions={[]}
        busy={false}
        onOpenSidebar={vi.fn()}
        onOpenSettings={vi.fn()}
        onCloseSettings={vi.fn()}
        onOpenFolder={vi.fn()}
        onRevealFolder={vi.fn()}
        onOpenFiles={vi.fn()}
        onRefreshBranches={vi.fn()}
        onSwitchBranch={vi.fn()}
        onCreateBranch={vi.fn()}
        onCreateConversationOnBranch={vi.fn()}
        onCreateConversationInWorktree={vi.fn()}
        onCreateConversationInIsolatedWorktree={vi.fn()}
        onCommit={vi.fn()}
        onOpenPullRequest={vi.fn()}
        onPull={vi.fn()}
        onPush={vi.fn()}
        onRunAction={vi.fn()}
      />,
    );
    expect(screen.queryByRole("group", { name: "Project actions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Open checkout" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Git actions" })).not.toBeInTheDocument();
  });

  it("explains why provisional worktree tools are unavailable while the right panel stays reachable", () => {
    const reason = "Workspace tools are available after the first message creates this isolated worktree.";
    const onToggleRightPanel = vi.fn();
    render(
      <PanelLayoutControls
        usage={null}
        terminalAvailable={false}
        terminalOpen={false}
        terminalShortcutLabel={null}
        terminalUnavailableLabel={reason}
        rightPanelAvailable
        rightPanelOpen={false}
        activeBackgroundTaskCount={0}
        onToggleTerminal={vi.fn()}
        onToggleRightPanel={onToggleRightPanel}
        onOpenUsage={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: reason })).toBeDisabled();
    const toggle = screen.getByRole("button", { name: "Toggle right panel" });
    expect(toggle).toBeEnabled();
    fireEvent.click(toggle);
    expect(onToggleRightPanel).toHaveBeenCalledOnce();
  });
});
