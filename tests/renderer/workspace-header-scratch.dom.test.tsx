import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { SidebarGroupActionsProvider } from "../../src/renderer/src/components/sidebar/SidebarGroupActions";
import { loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import { resetChatDetailsStateForTests } from "../../src/renderer/src/components/workspace-header/details/chatDetailsState";
import { WorkspaceHeader } from "../../src/renderer/src/components/WorkspaceHeader";
import type { AppSnapshot } from "../../src/shared/contracts";
import { conversation } from "./composer-fixtures";
import { hoverTooltipText } from "./tooltip-fixtures";

type HeaderProps = ComponentProps<typeof WorkspaceHeader>;

function props(project: Partial<NonNullable<HeaderProps["project"]>>): HeaderProps {
  return {
    project: {
      id: "11111111-1111-4111-8111-111111111111", name: "Studio", path: "/studio",
      normalizedPath: "/studio", repositoryIdentity: null, repositoryRoot: null,
      repositoryRelativePath: "", groupingMode: null, gitRepositoryLimit: 64,
      color: "#6366f1", status: "ready", createdAt: "2026-09-09T00:00:00.000Z",
      updatedAt: "2026-09-09T00:00:00.000Z", ...project,
    },
    conversation: conversation("33333333-3333-4333-8333-333333333333"), view: "workspace",
    sidebarCollapsed: false, gitStatus: null, branches: [], actions: [], busy: false,
    onOpenSidebar: vi.fn(), onOpenSettings: vi.fn(), onCloseSettings: vi.fn(),
    onOpenFolder: vi.fn(), onRevealFolder: vi.fn(), onOpenFiles: vi.fn(),
    onRefreshBranches: vi.fn(), onSwitchBranch: vi.fn(),
    onCreateBranch: vi.fn(), onCreateConversationOnBranch: vi.fn(),
    onCreateConversationInWorktree: vi.fn(), onCreateConversationInIsolatedWorktree: vi.fn(),
    onCommit: vi.fn(), onOpenPullRequest: vi.fn(), onPull: vi.fn(), onPush: vi.fn(),
    onRunAction: vi.fn(), onCreateConversationInProject: vi.fn(),
  };
}

describe("workspace header project crumb", () => {
  it("names a new chat without a project instead of a project called No project", () => {
    const callbacks = props({ name: "No project", path: "/data/scratch", workspaceKind: "scratch" });
    render(<WorkspaceHeader {...callbacks} />);
    const crumb = screen.getByRole("button", { name: "New chat without a project" });
    expect(crumb).not.toHaveAttribute("title");
    expect(hoverTooltipText(crumb)).toBe("New chat without a project");
    expect(screen.queryByRole("button", { name: "New chat in No project" })).not.toBeInTheDocument();
    fireEvent.click(crumb);
    expect(callbacks.onCreateConversationInProject).toHaveBeenCalledOnce();
  });

  it.each([
    ["offers", {}, true],
    ["leaves out", { workspaceKind: "scratch" as const }, false],
  ])("%s the project's settings and actions", async (_name, project, offered) => {
    resetChatDetailsStateForTests();
    await loadThreadActions();
    const callbacks = props(project);
    const noop = vi.fn();
    render(
      <WorkspaceHeader
        {...callbacks}
        onAddAction={noop}
        conversationMenu={{
          activeConversationId: callbacks.conversation!.id, detachedChatLimitReached: false, isDetached: false,
          runs: [], splitConversationIds: new Set(), onAcknowledgeRun: noop, onArchiveConversation: noop,
          onCloseConversationSplit: noop, onDeleteConversation: noop, onDismissRun: noop,
          onOpenConversationInSplit: noop, onOpenConversationInWindow: noop, onPinConversation: noop,
          onRestoreConversation: noop, onSettleConversation: noop, onSnoozeConversation: noop,
          onProjectSettings: noop,
        }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Toggle chat details" }));
    await screen.findByRole("region", { name: "Workspace" });
    expect(screen.queryAllByRole("button", { name: "Add action" }).length > 0).toBe(offered);
    fireEvent.click(screen.getByRole("button", { name: callbacks.conversation!.title }));
    const menu = await screen.findByRole("menu", { name: /^Thread actions/u });
    expect(within(menu).queryAllByRole("menuitem", { name: "Project settings" })).toHaveLength(offered ? 1 : 0);
  });

  it("keeps naming the project for project chats", () => {
    render(<WorkspaceHeader {...props({})} />);
    expect(hoverTooltipText(screen.getByRole("button", { name: "New chat in Studio" }))).toBe("New chat in Studio");
  });

  it("describes the title hint outside the heading text", () => {
    const callbacks = props({});
    const noop = vi.fn();
    render(
      <WorkspaceHeader
        {...callbacks}
        conversationMenu={{
          activeConversationId: callbacks.conversation!.id, detachedChatLimitReached: false, isDetached: false,
          runs: [], splitConversationIds: new Set(), onAcknowledgeRun: noop, onArchiveConversation: noop,
          onCloseConversationSplit: noop, onDeleteConversation: noop, onDismissRun: noop,
          onOpenConversationInSplit: noop, onOpenConversationInWindow: noop, onPinConversation: noop,
          onRestoreConversation: noop, onSettleConversation: noop, onSnoozeConversation: noop,
        }}
      />,
    );
    const heading = screen.getByRole("heading", { level: 1 });
    const title = callbacks.conversation!.title;
    expect(heading).toHaveTextContent(new RegExp(`^${title}$`, "u"));
    expect(screen.getByRole("button", { name: title })).toHaveAccessibleDescription("Chat actions · double-click to rename");
  });
});

describe("workspace header chat actions", () => {
  it("offers the chat's group actions in the title menu and sends them through the group controller", async () => {
    await loadThreadActions();
    const callbacks = props({});
    const noop = vi.fn();
    const launch = { id: "group-launch", name: "Launch" };
    const open = { ...callbacks.conversation!, title: "Plan the launch", group: { ...launch, order: 1 } };
    const next = { ...conversation("44444444-4444-4444-8444-444444444444"), group: { ...launch, order: 2 } };
    const other = { ...conversation("55555555-5555-4555-8555-555555555555"), group: { id: "group-auth", name: "Auth", order: 1 } };
    const sent: unknown[] = [];
    const appSnapshot = { projects: [], conversations: [open, next, other], runs: [] } as unknown as AppSnapshot;
    render(
      <SidebarGroupActionsProvider
        snapshot={appSnapshot}
        run={(_key, command) => {
          sent.push(command);
          return Promise.resolve({
            type: "request.result",
            requestId: "request",
            result: { kind: "conversation.group.changed", snoozed: null, previous: null, current: null },
          });
        }}
        createConversation={noop}
      >
        <WorkspaceHeader
          {...callbacks}
          conversation={open}
          conversationMenu={{
            activeConversationId: open.id, detachedChatLimitReached: false, isDetached: false,
            runs: [], splitConversationIds: new Set(), onAcknowledgeRun: noop, onArchiveConversation: noop,
            onCloseConversationSplit: noop, onDeleteConversation: noop, onDismissRun: noop,
            onOpenConversationInSplit: noop, onOpenConversationInWindow: noop, onPinConversation: noop,
            onRestoreConversation: noop, onSettleConversation: noop, onSnoozeConversation: noop,
          }}
        />
      </SidebarGroupActionsProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Plan the launch" }));
    const menu = await screen.findByRole("menu", { name: "Thread actions for Plan the launch" });
    expect(within(menu).getByRole("menuitem", { name: "Move to group" })).toBeVisible();
    expect(within(menu).getByRole("menuitem", { name: "Move up in group" })).toBeDisabled();
    expect(within(menu).getByRole("menuitem", { name: "Remove from group" })).toBeVisible();

    fireEvent.click(within(menu).getByRole("menuitem", { name: "Move down in group" }));

    expect(sent).toEqual([{
      type: "conversation.group.move",
      payload: { conversationId: open.id, offset: 1, amongConversationIds: [open.id, next.id] },
    }]);
  });
});

describe("workspace header rename", () => {
  function renameHarness() {
    const callbacks = props({});
    const onRenameConversation = vi.fn();
    const noop = vi.fn();
    const conversationMenu = {
      activeConversationId: callbacks.conversation!.id, detachedChatLimitReached: false, isDetached: false,
      runs: [], splitConversationIds: new Set<string>(), onAcknowledgeRun: noop, onArchiveConversation: noop,
      onCloseConversationSplit: noop, onDeleteConversation: noop, onDismissRun: noop,
      onOpenConversationInSplit: noop, onOpenConversationInWindow: noop, onPinConversation: noop,
      onRestoreConversation: noop, onSettleConversation: noop, onSnoozeConversation: noop,
    };
    const header = (title: string) => (
      <WorkspaceHeader
        {...callbacks}
        conversation={{ ...callbacks.conversation!, title }}
        conversationMenu={conversationMenu}
        onRenameConversation={onRenameConversation}
      />
    );
    const view = render(header("Fix login bug"));
    return {
      onRenameConversation,
      startRename(): HTMLInputElement {
        fireEvent.keyDown(screen.getByRole("button", { name: /Fix login bug|Login bug fix/u }), { key: "F2" });
        return screen.getByRole("textbox", { name: "Chat title" });
      },
      retitle(title: string) {
        view.rerender(header(title));
      },
    };
  }

  it("keeps a generated title that lands while an untouched rename is open", () => {
    const harness = renameHarness();
    const blurred = harness.startRename();
    expect(blurred).toHaveValue("Fix login bug");
    harness.retitle("Login bug fix");
    fireEvent.blur(blurred);
    expect(harness.onRenameConversation).not.toHaveBeenCalled();

    const entered = harness.startRename();
    harness.retitle("Login bug fixed");
    fireEvent.keyDown(entered, { key: "Enter" });
    expect(harness.onRenameConversation).not.toHaveBeenCalled();

    const typed = harness.startRename();
    harness.retitle("Login fix");
    fireEvent.change(typed, { target: { value: "  Repair sign-in  " } });
    fireEvent.keyDown(typed, { key: "Enter" });
    expect(harness.onRenameConversation).toHaveBeenCalledOnce();
    expect(harness.onRenameConversation).toHaveBeenCalledWith("Repair sign-in");
  });
});
