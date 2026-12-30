import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  HEADER_ACTIONS_COLLAPSE_WIDTH,
  headerActionsCollapsed,
  WorkspaceHeader,
} from "../../src/renderer/src/components/WorkspaceHeader";
import type { GitStatusSnapshot, Project } from "../../src/shared/contracts";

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

const gitStatus: GitStatusSnapshot = {
  isRepository: true,
  root: "/workspace/inertia",
  branch: "feature/header",
  upstream: "origin/feature/header",
  ahead: 0,
  behind: 0,
  hasRemote: true,
  files: [{
    path: "src/app.ts",
    status: "modified",
    insertions: 2,
    deletions: 1,
    untracked: false,
    staged: false,
    unstaged: true,
    indexStatus: ".",
    worktreeStatus: "M",
  }],
  insertions: 2,
  deletions: 1,
};

type HeaderProps = ComponentProps<typeof WorkspaceHeader>;

function headerProps(overrides: Partial<HeaderProps> = {}): HeaderProps {
  return {
    project,
    conversation: null,
    view: "workspace",
    sidebarCollapsed: false,
    gitStatus,
    branches: [],
    actions: [
      { id: "dev", label: "Dev server", command: "npm run dev", preview: true },
      { id: "test", label: "Tests", command: "npm test", preview: false },
    ],
    busy: false,
    onOpenSidebar: vi.fn(),
    onOpenSettings: vi.fn(), onCloseSettings: vi.fn(),
   
    onOpenFolder: vi.fn(),
    onRevealFolder: vi.fn(),
    onOpenFiles: vi.fn(),
    onAddAction: vi.fn(),
    onRefreshBranches: vi.fn(),
    onSwitchBranch: vi.fn(),
    onCreateBranch: vi.fn(),
    onCreateConversationOnBranch: vi.fn(),
    onCreateConversationInWorktree: vi.fn(),
    onCreateConversationInIsolatedWorktree: vi.fn(),
    onCommit: vi.fn(),
    onOpenPullRequest: vi.fn(),
    onPull: vi.fn(),
    onPush: vi.fn(),
    onRunAction: vi.fn(),
    ...overrides,
  };
}

function restoreMeasure(name: "scrollWidth" | "clientWidth", original: PropertyDescriptor | undefined): void {
  if (original) Object.defineProperty(HTMLElement.prototype, name, original);
  else Reflect.deleteProperty(HTMLElement.prototype, name);
}

describe("workspace header overflow", () => {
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

  it("folds the three groups below 520px and on compact navigation", () => {
    expect(HEADER_ACTIONS_COLLAPSE_WIDTH).toBe(520);
    expect(headerActionsCollapsed({ containerWidth: 519, compact: false })).toBe(true);
    expect(headerActionsCollapsed({ containerWidth: 520, compact: false })).toBe(false);
    expect(headerActionsCollapsed({ containerWidth: 1200, compact: true })).toBe(true);
  });

  it("folds the groups at any width where the title truncated, until the header grows past it", () => {
    expect(headerActionsCollapsed({ containerWidth: 640, compact: false, titleTruncatedAt: 640 })).toBe(true);
    expect(headerActionsCollapsed({ containerWidth: 600, compact: false, titleTruncatedAt: 640 })).toBe(true);
    expect(headerActionsCollapsed({ containerWidth: 641, compact: false, titleTruncatedAt: 640 })).toBe(false);
    expect(headerActionsCollapsed({ containerWidth: 900, compact: false, titleTruncatedAt: null })).toBe(false);
  });

  it("expands the actions again when a narrowed header grows back to a width where the title fits", async () => {
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal("ResizeObserver", class implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) { observers.push(callback); }
      disconnect(): void {}
      observe(): void {}
      unobserve(): void {}
    });
    let width = 1_000;
    const inline = (): boolean => document.querySelector(".header-actions > .header-actions-portal") !== null;
    const scrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get(this: HTMLElement) { return this.classList.contains("header-title-text") ? 300 : 0; },
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains("header-title-text")) return Math.min(300, Math.max(0, width - (inline() ? 500 : 100)));
        return this.classList.contains("workspace-header") ? width : 0;
      },
    });
    const resize = (next: number): void => {
      width = next;
      act(() => { for (const observer of observers) observer([], {} as ResizeObserver); });
    };
    try {
      render(<WorkspaceHeader {...headerProps()} />);
      const anchor = document.querySelector<HTMLElement>(".header-overflow-anchor")!;
      await waitFor(() => expect(inline()).toBe(true));
      expect(anchor).toHaveAttribute("hidden");
      resize(700);
      await waitFor(() => expect(anchor).not.toHaveAttribute("hidden"));
      expect(inline()).toBe(false);
      resize(760);
      expect(anchor).not.toHaveAttribute("hidden");
      resize(1_000);
      await waitFor(() => expect(anchor).toHaveAttribute("hidden"));
      expect(inline()).toBe(true);
      expect(await screen.findByRole("group", { name: "Project actions" })).toBeInTheDocument();
    } finally {
      restoreMeasure("scrollWidth", scrollWidth);
      restoreMeasure("clientWidth", clientWidth);
      vi.unstubAllGlobals();
    }
  });

  it("moves the actions into the overflow menu when they would truncate the chat title, in the same place", async () => {
    const scrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get(this: HTMLElement) { return this.classList.contains("header-title-text") ? 400 : 0; },
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains("header-title-text")) return 180;
        return this.classList.contains("workspace-header") ? 700 : 0;
      },
    });
    try {
      const props = headerProps();
      const view = render(<WorkspaceHeader {...props} />);
      const anchor = document.querySelector<HTMLElement>(".header-overflow-anchor")!;
      await waitFor(() => expect(anchor).not.toHaveAttribute("hidden"));
      const more = screen.getByRole("button", { name: "More header actions" });
      expect(screen.queryByRole("group", { name: "Project actions" })).not.toBeInTheDocument();
      fireEvent.click(more);
      const menu = await screen.findByRole("menu", { name: "Header actions" });
      expect(await within(menu).findByRole("menuitem", { name: "Commit" })).toBeInTheDocument();
      fireEvent.keyDown(menu, { key: "Escape" });
      Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, get: () => 0 });
      view.rerender(<WorkspaceHeader {...props} project={{ ...project, name: "Short" }} />);
      await waitFor(() => expect(document.querySelector(".header-overflow-anchor")).toHaveAttribute("hidden"));
      expect(await screen.findByRole("group", { name: "Project actions" })).toBeInTheDocument();
    } finally {
      restoreMeasure("scrollWidth", scrollWidth);
      restoreMeasure("clientWidth", clientWidth);
    }
  });

  it.each(["selection", "Escape", "focus out"])("keeps actions open when Git arrives and folds after %s", async (close) => {
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { observers.push(callback); }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    });
    try {
      const props = headerProps({ gitStatus: null });
      const view = render(<WorkspaceHeader {...props} />);
      fireEvent.click(await screen.findByRole("button", { name: "Project action options" }));
      const action = await screen.findByRole("menuitem", { name: /Dev server/u });
      await waitFor(() => expect(action).toHaveFocus());
      view.rerender(<WorkspaceHeader {...props} gitStatus={gitStatus} />);
      await screen.findByRole("group", { name: "Git actions" });
      Object.defineProperty(view.container.querySelector(".workspace-header")!, "clientWidth", { value: 737 });
      Object.defineProperties(view.container.querySelector(".header-title-text")!, {
        clientWidth: { value: 134 }, scrollWidth: { value: 167 },
      });
      act(() => { for (const observer of observers) observer([], {} as ResizeObserver); });

      expect(action).toHaveFocus();
      expect(props.onRunAction).not.toHaveBeenCalled();
      const outside = screen.getByRole("button", { name: "Toggle project navigation" });
      if (close === "selection") fireEvent.click(action);
      else if (close === "Escape") fireEvent.keyDown(action, { key: "Escape" });
      else act(() => outside.focus());

      const overflow = await screen.findByRole("button", { name: "More header actions" });
      expect(overflow).toBeVisible();
      if (close === "selection") expect(props.onRunAction).toHaveBeenCalledExactlyOnceWith(props.actions[0]);
      else expect(props.onRunAction).not.toHaveBeenCalled();
      if (close === "Escape") await waitFor(() => expect(overflow).toHaveFocus());
      if (close === "focus out") expect(outside).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("measures the title only when it or the room for it changes, not on every render", async () => {
    const observed: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = [];
    vi.stubGlobal("ResizeObserver", class implements ResizeObserver {
      readonly targets: Element[] = [];
      constructor(callback: ResizeObserverCallback) { observed.push({ callback, targets: this.targets }); }
      disconnect(): void { this.targets.length = 0; }
      observe(target: Element): void { this.targets.push(target); }
      unobserve(): void {}
    });
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const measured = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) { measured(); return this.classList.contains("workspace-header") ? 900 : 0; },
    });
    try {
      const props = headerProps();
      const view = render(<WorkspaceHeader {...props} />);
      expect(await screen.findByRole("group", { name: "Project actions" })).toBeInTheDocument();
      const title = view.container.querySelector(".header-title-text")!;
      const watching = observed.find(({ targets }) => targets.includes(title))!;
      expect(watching.targets).toContain(view.container.querySelector(".header-actions"));
      measured.mockClear();
      view.rerender(<WorkspaceHeader {...props} busy />);
      expect(measured).not.toHaveBeenCalled();
      act(() => { watching.callback([], {} as ResizeObserver); });
      expect(measured).toHaveBeenCalled();
      measured.mockClear();
      view.rerender(<WorkspaceHeader {...props} project={{ ...project, name: "Renamed" }} />);
      expect(measured).toHaveBeenCalled();
    } finally {
      restoreMeasure("clientWidth", clientWidth);
      vi.unstubAllGlobals();
    }
  });

  it("keeps Run, Open and Git in the same order inside the overflow menu", async () => {
    const props = headerProps({ compact: true });
    render(<WorkspaceHeader {...props} />);
    expect(screen.queryByRole("group", { name: "Project actions" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More header actions" }));
    const menu = await screen.findByRole("menu", { name: "Header actions" });
    await within(menu).findByRole("menuitem", { name: "Commit" });
    const labels = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels).toEqual([
      "Run Dev server",
      "Project actions",
      "Open in Folder",
      "Open in…",
      "Commit",
      "Git actions",
    ]);
    expect(within(menu).getAllByRole("separator")).toHaveLength(2);

    fireEvent.click(within(menu).getByRole("menuitem", { name: "Commit" }));
    expect(props.onCommit).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "More header actions" }))
        .toHaveAttribute("aria-expanded", "false"));
    expect(menu).not.toBeVisible();
  });

  it("focuses the first folded action and moves through them with the keyboard", async () => {
    render(<WorkspaceHeader {...headerProps({ compact: true })} />);
    const trigger = screen.getByRole("button", { name: "More header actions" });
    trigger.focus();
    fireEvent.click(trigger);
    const menu = await screen.findByRole("menu", { name: "Header actions" });
    await within(menu).findByRole("menuitem", { name: "Commit" });
    const item = (name: string): HTMLElement => within(menu).getByRole("menuitem", { name });

    await waitFor(() => expect(item("Run Dev server")).toHaveFocus());

    fireEvent.keyDown(item("Run Dev server"), { key: "ArrowDown" });
    expect(item("Project actions")).toHaveFocus();

    fireEvent.keyDown(item("Project actions"), { key: "End" });
    expect(item("Git actions")).toHaveFocus();

    fireEvent.keyDown(item("Git actions"), { key: "Home" });
    expect(item("Run Dev server")).toHaveFocus();

    fireEvent.keyDown(item("Run Dev server"), { key: "ArrowUp" });
    expect(item("Git actions")).toHaveFocus();
  });

  it("returns focus to the overflow trigger when a branch menu opened from it closes", async () => {
    render(<WorkspaceHeader {...headerProps({ compact: true })} />);
    const trigger = screen.getByRole("button", { name: "More header actions" });
    fireEvent.click(trigger);
    const menu = await screen.findByRole("menu", { name: "Header actions" });
    fireEvent.click(await within(menu).findByRole("menuitem", { name: "Git actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Switch branch|^Create branch/u }));
    await screen.findByRole("menu", { name: "Branches" });
    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("menu", { name: "Branches" })).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("closes the folded header menu when keyboard focus leaves it", async () => {
    render(<WorkspaceHeader {...headerProps({ compact: true })} />);
    const trigger = screen.getByRole("button", { name: "More header actions" });
    fireEvent.click(trigger);
    await within(await screen.findByRole("menu", { name: "Header actions" })).findByRole("menuitem", { name: "Commit" });
    act(() => screen.getByRole("button", { name: "Toggle project navigation" }).focus());

    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("leaves arrow keys alone on inline header actions", async () => {
    render(<WorkspaceHeader {...headerProps()} />);
    const run = await screen.findByRole("button", { name: "Run Dev server" });
    run.focus();

    const event = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    run.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(run).toHaveFocus();
  });

  it("keeps the preferred project action when the header folds and unfolds", async () => {
    const props = headerProps();
    const view = render(<WorkspaceHeader {...props} />);
    fireEvent.click(await screen.findByRole("button", { name: "Project action options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Tests/u }));
    expect(props.onRunAction).toHaveBeenLastCalledWith(props.actions[1]);
    expect(screen.getByRole("button", { name: "Run Tests" })).toBeVisible();

    view.rerender(<WorkspaceHeader {...props} compact />);
    fireEvent.click(screen.getByRole("button", { name: "More header actions" }));
    const menu = await screen.findByRole("menu", { name: "Header actions" });
    fireEvent.click(await within(menu).findByRole("menuitem", { name: "Run Tests" }));
    expect(props.onRunAction).toHaveBeenLastCalledWith(props.actions[1]);

    view.rerender(<WorkspaceHeader {...props} />);
    expect(await screen.findByRole("button", { name: "Run Tests" })).toBeVisible();
  });
});
