import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { Composer } from "../../src/renderer/src/components/Composer";
import {
  CheckoutBranchControlProvider,
  type CheckoutBranchControlModel,
} from "../../src/renderer/src/components/CheckoutBranchControl";
import { chatCheckoutBranch } from "../../src/renderer/src/components/workspace-scene/createWorkspaceSceneModel";
import type { Conversation, GitStatusSnapshot, Project } from "../../src/shared/contracts";
import { composerProps, conversation } from "./composer-fixtures";

const project: Project = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Studio",
  path: "/work/studio",
  normalizedPath: "/work/studio",
  repositoryIdentity: "git:/work/studio/.git",
  repositoryRoot: "/work/studio",
  repositoryRelativePath: ".",
  groupingMode: null,
  gitRepositoryLimit: 16,
  color: "#5661d8",
  status: "ready",
  createdAt: "2026-07-29T08:00:00.000Z",
  updatedAt: "2026-07-29T08:00:00.000Z",
};

function knownStatus(branch: string | null): GitStatusSnapshot {
  return {
    isRepository: true,
    root: project.path,
    branch,
    upstream: null,
    ahead: 0,
    behind: 0,
    hasRemote: false,
    files: [],
    insertions: 0,
    deletions: 0,
  };
}

function checkoutModel(gitStatus: GitStatusSnapshot | null): CheckoutBranchControlModel {
  return {
    project,
    conversation: null,
    gitStatus,
    branches: [],
    busy: false,
    onRefreshBranches: () => undefined,
    onSwitchBranch: () => undefined,
    onCreateBranch: () => undefined,
    onCreateConversationOnBranch: () => undefined,
    onCreateConversationInWorktree: () => undefined,
    onCreateConversationInIsolatedWorktree: () => undefined,
  };
}

function composerFor(current: Conversation, gitStatus: GitStatusSnapshot | null): React.JSX.Element {
  return (
    <CheckoutBranchControlProvider value={checkoutModel(gitStatus)}>
      <Composer {...composerProps(current, { checkoutBranch: chatCheckoutBranch(gitStatus) })} />
    </CheckoutBranchControlProvider>
  );
}

beforeAll(async () => {
  await import("../../src/renderer/src/components/CheckoutBranchMenuButton");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("composer branch menu", () => {
  it("opens from its trigger, stays inside its own chat and returns focus on Escape", async () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1_280);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(560);
    const box = (left: number, top: number, width: number, height: number): DOMRect =>
      ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.matches(".chat-workspace")) return box(960, 0, 320, 560);
      if (this.matches(".checkout-branch-button")) return box(980, 480, 26, 26);
      if (this.matches(".checkout-branch-portal")) {
        const style = (this as HTMLElement).style;
        return box(Number.parseFloat(style.translate) || 0, 0, Math.min(360, Number.parseFloat(style.maxWidth) || 360), 180);
      }
      return box(0, 0, 0, 0);
    });
    render(<main className="chat-workspace">{composerFor(conversation("branch-menu"), knownStatus("main"))}</main>);
    const trigger = await screen.findByRole("button", { name: "Branch main" });
    fireEvent.click(trigger);
    const portal = (await screen.findByRole("menu", { name: "Branches" })).parentElement!;
    await waitFor(() => expect(portal).toHaveAttribute("data-composer-popover-positioned", "true"));
    expect(portal.getBoundingClientRect().left).toBe(980);
    expect(portal.getBoundingClientRect().right).toBeLessThanOrEqual(1_272);
    expect(portal.dataset.popoverHorizontal).toBe("start");

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Branches" })).toBeNull());
    expect(trigger).toHaveFocus();
  });
});

describe("composer checkout branch while Git status loads", () => {
  it("shows no detached checkout until the status is known, then offers to create a branch", async () => {
    const current: Conversation = { ...conversation("unbranched-chat"), branch: null, worktreePath: null };
    const view = render(composerFor(current, null));
    const strip = await screen.findByRole("group", { name: "Chat checkout context" });
    expect(strip).toHaveAttribute("data-checkout-context", "branch");
    expect(strip).not.toHaveTextContent("Detached HEAD");
    expect(within(strip).queryByRole("button")).toBeNull();

    view.rerender(composerFor(current, knownStatus(null)));
    const trigger = await screen.findByRole("button", { name: "Detached HEAD, create or check out a branch" });
    expect(trigger.closest("[aria-label='Chat checkout context']")).not.toBeNull();
    expect(trigger).toHaveTextContent("Detached HEAD · Create branch");

    view.rerender(composerFor(current, null));
    await waitFor(() => {
      expect(screen.getByRole("group", { name: "Chat checkout context" })).not.toHaveTextContent("Detached HEAD");
    });
    expect(screen.queryByRole("button", { name: "Detached HEAD, create or check out a branch" })).toBeNull();
  });

  it("shows the stored branch while the status is unknown and the live branch once it arrives", async () => {
    const current: Conversation = { ...conversation("branched-chat"), branch: "feature/stored", worktreePath: null };
    const view = render(composerFor(current, null));
    const strip = await screen.findByRole("group", { name: "Chat checkout context" });
    expect(strip).toHaveTextContent("feature/stored");
    expect(strip).not.toHaveTextContent("Detached HEAD");

    view.rerender(composerFor(current, knownStatus("master")));
    const trigger = await screen.findByRole("button", { name: "Branch master" });
    expect(trigger.closest("[aria-label='Chat checkout context']")).not.toBeNull();
    expect(trigger).toHaveTextContent("master");
  });

  it("keeps the live branch in a new chat whose project switcher sits in the heading", async () => {
    const current: Conversation = { ...conversation("new-chat-draft"), branch: null, worktreePath: null };
    const draft = (newChatCheckout: boolean) => (
      <CheckoutBranchControlProvider value={null}>
        <Composer {...composerProps(current, { checkoutBranch: "main", newChatCheckout })} />
      </CheckoutBranchControlProvider>
    );
    const view = render(draft(false));
    await screen.findByRole("group", { name: "Composer controls" });
    expect(screen.queryByRole("group", { name: "Chat checkout context" })).toBeNull();

    view.rerender(draft(true));
    const strip = await screen.findByRole("group", { name: "Chat checkout context" });
    expect(strip).toHaveAttribute("data-checkout-context", "context");
    expect(strip.querySelector(".composer-branch-control")).toHaveTextContent(/^main$/u);
    expect(strip.querySelector(".composer-project-picker")).toBeNull();
  });
});
