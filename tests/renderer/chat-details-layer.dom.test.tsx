import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { GitStatusSnapshot } from "../../src/shared/contracts";
import { WorkspaceHeader } from "../../src/renderer/src/components/WorkspaceHeader";
import { ChatDetailsEditorMenu } from "../../src/renderer/src/components/workspace-header/details/ChatDetailsEditorMenu";
import { chatDetailsLayerPlacement } from "../../src/renderer/src/components/workspace-header/details/chatDetailsLayer";
import { resetChatDetailsStateForTests } from "../../src/renderer/src/components/workspace-header/details/chatDetailsState";
import { conversation } from "./composer-fixtures";

vi.mock("../../src/renderer/src/components/WorkspaceGitActionMenu", () => new Promise(() => undefined));

type HeaderProps = ComponentProps<typeof WorkspaceHeader>;

const VIEWPORT = { width: 1000, height: 600 };

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function headerProps(overrides: Partial<HeaderProps> = {}): HeaderProps {
  const status: GitStatusSnapshot = {
    isRepository: true, root: "/home/me/studio", branch: "main", upstream: "origin/main", ahead: 0, behind: 0, hasRemote: true,
    pullRequest: { available: true, remoteName: "origin", forge: "github", unavailableReason: null },
    files: [], insertions: 0, deletions: 0,
  };
  return {
    project: {
      id: "11111111-1111-4111-8111-111111111111", name: "Studio", path: "/studio",
      normalizedPath: "/studio", repositoryIdentity: null, repositoryRoot: null,
      repositoryRelativePath: "", groupingMode: null, gitRepositoryLimit: 64,
      color: "#6366f1", status: "ready", createdAt: "2026-09-09T00:00:00.000Z",
      updatedAt: "2026-09-09T00:00:00.000Z",
    },
    conversation: conversation("30000000-0000-4000-8000-000000000000"), view: "workspace", checkoutPath: "/home/me/studio",
    sidebarCollapsed: false, gitStatus: status, branches: [], actions: [], busy: false,
    onOpenSidebar: vi.fn(), onOpenSettings: vi.fn(), onCloseSettings: vi.fn(),
    onOpenFolder: vi.fn(), onRevealFolder: vi.fn(), onOpenFiles: vi.fn(),
    onRefreshBranches: vi.fn(), onSwitchBranch: vi.fn(),
    onCreateBranch: vi.fn(), onCreateConversationOnBranch: vi.fn(),
    onCreateConversationInWorktree: vi.fn(), onCreateConversationInIsolatedWorktree: vi.fn(),
    onCommit: vi.fn(), onOpenPullRequest: vi.fn(), onPull: vi.fn(), onPush: vi.fn(),
    onRunAction: vi.fn(),
    ...overrides,
  };
}

beforeAll(async () => {
  await Promise.all([
    import("../../src/renderer/src/components/workspace-header/WorkspaceHeaderActions"),
    import("../../src/renderer/src/components/workspace-header/details/ChatDetails"),
    import("../../src/renderer/src/components/workspace-header/details/ChatDetailsCard"),
  ]);
});

beforeEach(() => {
  window.localStorage.clear();
  resetChatDetailsStateForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("chat details layer placement", () => {
  it("hangs below its trigger with the right edges aligned", () => {
    expect(chatDetailsLayerPlacement(rect(700, 100, 28, 28), { width: 260, height: 300 }, VIEWPORT))
      .toEqual({ top: 132, left: 468, maxHeight: 460 });
  });

  it("flips above the trigger when the window is too short below it", () => {
    expect(chatDetailsLayerPlacement(rect(700, 420, 28, 28), { width: 260, height: 300 }, VIEWPORT))
      .toEqual({ top: 116, left: 468, maxHeight: 408 });
  });

  it("takes the roomier side and caps its height when the menu fits on neither", () => {
    const short = { width: 1000, height: 360 };
    expect(chatDetailsLayerPlacement(rect(700, 120, 28, 28), { width: 260, height: 300 }, short))
      .toEqual({ top: 152, left: 468, maxHeight: 200 });
    expect(chatDetailsLayerPlacement(rect(700, 240, 28, 28), { width: 260, height: 300 }, short))
      .toEqual({ top: 8, left: 468, maxHeight: 228 });
  });

  it("stays inside the window when the trigger sits near its left edge", () => {
    expect(chatDetailsLayerPlacement(rect(100, 100, 28, 28), { width: 260, height: 100 }, VIEWPORT).left).toBe(8);
    expect(chatDetailsLayerPlacement(rect(100, 100, 28, 28), { width: 260, height: 100 }, { width: 240, height: 600 }).left).toBe(8);
  });
});

describe("chat details layer", () => {
  function editorMenu(onClose: (restoreFocus: boolean) => void) {
    const boxes = new Map<Element, DOMRect>();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return boxes.get(this) ?? rect(0, 0, 0, 0);
    });
    const scroller = document.createElement("div");
    scroller.className = "chat-details-scroll";
    const anchor = document.createElement("button");
    scroller.append(anchor);
    document.body.append(scroller);
    boxes.set(scroller, rect(600, 60, 280, 300));
    boxes.set(anchor, rect(840, 100, 28, 28));
    render(
      <ChatDetailsEditorMenu
        id="editor-menu"
        anchor={anchor}
        options={[{ id: "vscode", label: "VS Code" }, { id: "zed", label: "Zed" }]}
        current="vscode"
        onSelect={vi.fn()}
        onClose={onClose}
      />,
    );
    return { scroller, anchor, boxes, menu: screen.getByRole("menu", { name: "Open in editor" }) };
  }

  it("follows its trigger while the card scrolls and closes once the trigger scrolls out of the card", () => {
    const onClose = vi.fn();
    const { scroller, anchor, boxes, menu } = editorMenu(onClose);
    expect(menu.style.top).toBe("132px");
    boxes.set(anchor, rect(840, 180, 28, 28));
    fireEvent.scroll(scroller);
    expect(menu.style.top).toBe("212px");
    expect(onClose).not.toHaveBeenCalled();
    boxes.set(anchor, rect(840, 20, 28, 28));
    fireEvent.scroll(scroller);
    expect(onClose).toHaveBeenCalledWith(false);
    scroller.remove();
  });

  it("keeps its place while its own list scrolls and moves with the window size", () => {
    const { scroller, anchor, boxes, menu } = editorMenu(vi.fn());
    boxes.set(anchor, rect(840, 300, 28, 28));
    fireEvent.scroll(menu);
    expect(menu.style.top).toBe("132px");
    fireEvent(window, new Event("resize"));
    expect(menu.style.top).toBe("332px");
    scroller.remove();
  });

  it("closes only the Git menu on Escape while its actions are still loading", async () => {
    const user = userEvent.setup();
    render(<WorkspaceHeader {...headerProps()} />);
    await user.click(await screen.findByRole("button", { name: "Toggle chat details" }));
    const card = screen.getByRole("dialog", { name: "Chat details" });
    const more = await within(card).findByRole("button", { name: "More Git actions" });
    await user.click(more);
    expect(screen.getByRole("status")).toHaveTextContent("Loading Git actions…");
    expect(more).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("status")).toBeNull();
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(more).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();

    await user.click(more);
    await user.keyboard("{Tab}");
    expect(screen.queryByRole("status")).toBeNull();
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(more).not.toHaveFocus();
  });
});
