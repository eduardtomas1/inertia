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
  it("opens 4px above its trigger with its right edge on the trigger's, stays inside its own split pane and returns focus on Escape", async () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1_280);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(560);
    let trigger = { left: 980, right: 1_006, top: 480 };
    const panes: Record<string, { left: number; right: number; top: number }> = {
      primary: { left: 0, right: 950, top: 0 },
      secondary: { left: 960, right: 1_280, top: 0 },
    };
    const box = ({ left, right, top }: typeof trigger): DOMRect =>
      ({ x: left, y: top, left, top, right, bottom: top + 26, width: right - left, height: 26, toJSON: () => ({}) });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.matches(".conversation-split-pane")) return box(panes[this.id]!);
      return box(this.matches(".checkout-branch-button") ? trigger : { left: 0, right: 0, top: 0 });
    });
    const frame = (pane: string | null) => (
      <div className={pane ? "conversation-split-pane" : undefined} id={pane ?? undefined}>
        {composerFor(conversation("branch-menu"), knownStatus("main"))}
      </div>
    );
    const view = render(frame(null));
    const button = await screen.findByRole("button", { name: "Branch main" });
    fireEvent.click(button);
    const portal = (await screen.findByRole("menu", { name: "Branches" })).parentElement!;
    expect([portal.style.left, portal.style.bottom]).toEqual(["626px", "84px"]);
    for (const [left, edge] of [[40, "12px"], [1_270, "888px"]] as const) {
      trigger = { left, right: left + 26, top: 480 };
      fireEvent(window, new Event("resize"));
      expect([portal.style.left, portal.style.width]).toEqual([edge, "380px"]);
    }

    trigger = { left: 980, right: 1_006, top: 480 };
    for (const [pane, left, width] of [["secondary", "972px", "296px"], ["primary", "558px", "380px"]] as const) {
      view.rerender(frame(pane));
      fireEvent(window, new Event("resize"));
      expect([portal.style.left, portal.style.width]).toEqual([left, width]);
    }

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Branches" })).toBeNull());
    expect(button).toHaveFocus();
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
    await screen.findByRole("group", { name: "Run context" });
    expect(screen.queryByRole("group", { name: "Chat checkout context" })).toBeNull();

    view.rerender(draft(true));
    const strip = await screen.findByRole("group", { name: "Chat checkout context" });
    expect(strip).toHaveAttribute("data-checkout-context", "context");
    expect(strip.querySelector(".composer-branch-control")).toHaveTextContent(/^main$/u);
    expect(strip.querySelector(".composer-project-picker")).toBeNull();
  });
});
