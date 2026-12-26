import { readFileSync } from "node:fs";

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Composer } from "../../src/renderer/src/components/Composer";
import { CheckoutBranchControlProvider } from "../../src/renderer/src/components/CheckoutBranchControl";
import { composerCheckoutStrip } from "../../src/renderer/src/components/composer/ComposerToolbar";
import {
  COMPOSER_FOLD_ORDER,
  nextComposerFoldCount,
} from "../../src/renderer/src/components/composer/useComposerChipFolding";
import type { GitStatusSnapshot, Project, ProviderInfo } from "../../src/shared/contracts";
import { MAX_CHAT_MESSAGE_CHARS } from "../../src/shared/diff-review";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import { composerProps, conversation, routedProvider } from "./composer-fixtures";
import { simulateComposerLayout, type SimulatedComposerLayout } from "./composer-fold-layout";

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

const settingsProvider: ProviderInfo = {
  ...routedProvider,
  models: [{
    id: "agent",
    label: "Routed Agent",
    description: "",
    isDefault: true,
    inputModalities: ["text"],
    reasoningOptions: [
      { value: "medium", label: "Medium", description: "Balanced" },
      { value: "high", label: "High", description: "Deeper" },
    ],
    defaultReasoningEffort: "medium",
    fastMode: { providerValue: "priority", label: "Fast", description: "Faster replies", isDefault: false },
  }],
};

function checkoutModel(branch: string | null) {
  return {
    project,
    conversation: null,
    gitStatus: { isRepository: true, root: "/work/studio", branch } as GitStatusSnapshot,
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

function settingsConversation(id: string) {
  return {
    ...conversation(id),
    modelSelection: providerNativeModelSelection({ providerId: "codex", modelId: "agent", reasoningEffort: "high" }),
    reasoningEffort: "high",
  };
}

function renderWithBranch(id: string, branch = "main"): ReturnType<typeof render> {
  return render(
    <CheckoutBranchControlProvider value={checkoutModel(branch)}>
      <Composer {...composerProps(settingsConversation(id), { providers: [settingsProvider], promptPresetsEnabled: false, promptStashEnabled: false })} />
    </CheckoutBranchControlProvider>,
  );
}

const foldedChips = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-folded="true"]')]
  .map((element) => element.dataset.composerFold ?? "");

let layout: SimulatedComposerLayout | null = null;

afterEach(() => {
  layout?.restore();
  layout = null;
  window.localStorage.clear();
});

describe("composer layout", () => {
  it("shows the checkout at the start of the footer row, apart from the chips, with everything it showed before", async () => {
    const base = { showCheckoutContext: true, scratchWorkspace: false, newChatProjectPicker: false, worktreePath: null, repository: true };
    expect(composerCheckoutStrip(base)).toBe("branch");
    expect(composerCheckoutStrip({ ...base, repository: false })).toBe("hidden");
    expect(composerCheckoutStrip({ ...base, worktreePath: "/work/studio-worktree" })).toBe("context");
    expect(composerCheckoutStrip({ ...base, scratchWorkspace: true })).toBe("hidden");
    expect(composerCheckoutStrip({ ...base, scratchWorkspace: true, newChatProjectPicker: true })).toBe("context");
    expect(composerCheckoutStrip({ ...base, showCheckoutContext: false, worktreePath: "/work/x" })).toBe("hidden");

    const current = settingsConversation("checkout-chip");
    const props = composerProps(current, { providers: [settingsProvider] });
    const view = render(
      <CheckoutBranchControlProvider value={checkoutModel("main")}>
        <Composer {...props} />
      </CheckoutBranchControlProvider>,
    );
    const options = screen.getByRole("group", { name: "Model and run settings" });
    const footer = screen.getByRole("group", { name: "Composer controls" });
    const checkout = within(footer).getByRole("group", { name: "Chat checkout context" });
    expect(checkout).toHaveAttribute("data-checkout-context", "branch");
    expect(options.contains(checkout)).toBe(false);
    expect([...footer.children].map((child) => child.className)).toEqual(["composer-checkout-context", "composer-primary-rail"]);
    expect(footer.closest(".composer-entry")).toBeNull();
    expect([...options.children].filter((child) => child.matches('[role="group"]')).map((group) => group.getAttribute("aria-label")))
      .toEqual(["Composer settings", "Run settings"]);
    const branch = await within(checkout).findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    expect(branch).toHaveTextContent(/^main$/u);
    expect(branch).toHaveAttribute("title", "main");
    expect(branch).toHaveClass("composer-chip");
    expect(branch.querySelector(".composer-setting-icon")).toHaveAttribute("width", "16");
    expect(branch.querySelector(".composer-setting-icon")).toHaveClass("lucide-git-branch");
    expect(branch.querySelector(".composer-setting-chevron")).toBeNull();
    fireEvent.click(branch);
    expect(branch).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("menu", { name: "Branches" }, { timeout: 5_000 })).toBeInTheDocument();
    fireEvent.click(branch);

    const longName = "feature/composer-two-row-layout";
    view.rerender(
      <CheckoutBranchControlProvider value={checkoutModel(longName)}>
        <Composer {...composerProps({ ...current, branch: longName }, { providers: [settingsProvider] })} />
      </CheckoutBranchControlProvider>,
    );
    const long = await screen.findByRole("button", { name: `Branch ${longName}` });
    expect(long.textContent).toHaveLength(16);
    expect(long).toHaveTextContent(/^feature…w-layout$/u);
    expect(long).toHaveAttribute("title", longName);

    view.rerender(
      <CheckoutBranchControlProvider value={{ ...checkoutModel("feature/other"), conversation: current }}>
        <Composer {...props} />
      </CheckoutBranchControlProvider>,
    );
    expect(await screen.findByRole("button", { name: "Checkout context differs, current branch main" }))
      .toHaveTextContent("Current checkout · main");

    view.rerender(
      <CheckoutBranchControlProvider value={checkoutModel("main")}>
        <Composer {...composerProps({ ...current, worktreePath: "/work/studio-worktree" }, { providers: [settingsProvider] })} />
      </CheckoutBranchControlProvider>,
    );
    const isolated = await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    expect(screen.getByRole("group", { name: "Chat checkout context" })).toHaveAttribute("data-checkout-context", "context");
    expect(isolated).toHaveAttribute("aria-description", "Isolated worktree");
    expect(isolated).toHaveAttribute("title", "Isolated worktree · main");
    expect(isolated.querySelector(".composer-setting-icon")).toHaveClass("lucide-folder-git-2");

    view.rerender(
      <CheckoutBranchControlProvider value={checkoutModel(null)}>
        <Composer {...props} />
      </CheckoutBranchControlProvider>,
    );
    const detached = await screen.findByRole("button", { name: "Detached HEAD, create or check out a branch" });
    expect(detached).toHaveTextContent("Detached HEAD · Create branch");
    expect(detached).toHaveClass("is-detached");
    expect(detached.querySelector(".composer-setting-icon")).toHaveClass("lucide-triangle-alert");

    view.rerender(
      <CheckoutBranchControlProvider value={{ ...checkoutModel("main"), gitStatus: { isRepository: false } as GitStatusSnapshot }}>
        <Composer {...props} />
      </CheckoutBranchControlProvider>,
    );
    expect(screen.queryByRole("group", { name: "Chat checkout context" })).toBeNull();
  });

  it("keeps the new chat project picker beside the branch chip", async () => {
    const current = settingsConversation("new-chat-picker");
    render(
      <CheckoutBranchControlProvider value={checkoutModel("main")}>
        <Composer {...composerProps(current, {
          providers: [settingsProvider],
          newChatProjectPicker: { projects: [project], selectedProject: project, disabled: false, onChange: () => undefined },
        })} />
      </CheckoutBranchControlProvider>,
    );
    const checkout = screen.getByRole("group", { name: "Chat checkout context" });
    const picker = within(checkout).getByRole("button", { name: "Project" });
    expect(picker).toHaveClass("composer-chip");
    expect(picker).toHaveTextContent("Studio");
    expect(picker.querySelector(".composer-setting-chevron")).toBeNull();
    const branch = await within(checkout).findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    expect(picker.compareDocumentPosition(branch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts Attach before the message and Send in the capsule after it, with one chip per concern in the footer below", () => {
    render(<Composer {...composerProps(settingsConversation("two-tiers"), { providers: [settingsProvider] })} />);
    const composer = screen.getByRole("region", { name: "Message composer" });
    const entry = composer.querySelector<HTMLElement>(".composer-entry")!;
    const footer = screen.getByRole("group", { name: "Composer controls" });
    expect(footer).toHaveClass("composer-toolbar");
    expect(entry.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const attach = within(entry).getByRole("button", { name: "Attach images, documents, or spreadsheets" });
    expect(attach.closest('[role="group"]')).toHaveAttribute("aria-label", "Attach");
    expect(attach.querySelector("svg")).toHaveAttribute("width", "16");
    expect(attach.querySelector("svg")).toHaveClass("lucide-plus");
    const capsule = within(entry).getByRole("group", { name: "Message actions" });
    expect(capsule).toHaveClass("composer-input-actions", "capsule-group");
    const options = within(footer).getByRole("group", { name: "Model and run settings" });
    const sequence = [
      attach,
      within(entry).getByRole("textbox", { name: "Message" }),
      within(capsule).getByRole("button", { name: "Send message" }),
      within(options).getByRole("button", { name: /^Choose model/u }),
      within(options).getByRole("button", { name: /^Choose reasoning level/u }),
      within(options).getByRole("button", { name: /^Choose response speed/u }),
      within(options).getByRole("button", { name: /^Choose project access/u }),
      within(options).getByRole("button", { name: /^Choose work mode/u }),
      within(footer).getByRole("group", { name: "Usage" }),
      within(footer).getByRole("button", { name: "More tools" }),
    ];
    for (let index = 1; index < sequence.length; index += 1) {
      expect(sequence[index - 1]!.compareDocumentPosition(sequence[index]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(index)).toBeTruthy();
    }
    expect(within(footer).queryByRole("button", { name: /^Attach|^Send message$/u })).toBeNull();
    expect(within(entry).queryByRole("button", { name: /^Choose /u })).toBeNull();
    const chips = [...options.querySelectorAll<HTMLElement>("button.composer-chip, button.selected-model-chip")];
    expect(chips.map((chip) => chip.getAttribute("aria-label")!.replace(/[.,].*$/u, ""))).toEqual([
      "Choose model",
      "Choose reasoning level",
      "Choose response speed",
      "Choose project access",
      "Choose work mode",
    ]);
    for (const chip of chips) {
      expect(chip.querySelector(".composer-setting-chevron"), chip.getAttribute("aria-label")!).toBeNull();
      expect(chip, chip.getAttribute("aria-label")!).toHaveAttribute("aria-haspopup");
    }
    expect(footer.querySelectorAll(":scope > *")).toHaveLength(1);
  });

  it("dims the footer while a turn runs and draws it under the card with tokens only", () => {
    const current = settingsConversation("footer-running");
    const view = render(<Composer {...composerProps(current, { providers: [settingsProvider] })} />);
    const footer = (): HTMLElement => screen.getByRole("group", { name: "Composer controls" });
    expect(footer()).not.toHaveAttribute("data-running");
    view.rerender(<Composer {...composerProps({ ...current, status: "running" }, { providers: [settingsProvider], running: true })} />);
    expect(footer()).toHaveAttribute("data-running", "true");
    expect(within(footer()).getByRole("button", { name: /^Choose work mode/u })).toBeEnabled();

    const css = readFileSync("src/renderer/src/components/composer/ComposerFooter.css", "utf8");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu);
    expect(css).not.toMatch(/transition:[^;]*height/u);
    expect(css).not.toContain("mask-image");
    expect(css).toMatch(/\.composer-toolbar\[data-running="true"\] \{\s*opacity: 0\.6;/u);
    expect(css).toMatch(/\.composer-toolbar \{[^}]*height: var\(--composer-footer-height\);/u);
    expect(css).toMatch(/--composer-strip-offset: calc\(var\(--composer-footer-height\) \+ var\(--composer-footer-gap\)\);/u);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (forced-colors: active)");
    const surface = readFileSync("src/renderer/src/components/composer/ComposerSurface.css", "utf8");
    expect(surface).toMatch(/inset: 0 0 var\(--composer-strip-offset, 0px\)/u);
    expect(surface).toMatch(/\.composer-chip \{[^}]*height: var\(--composer-footer-height\);[^}]*color: var\(--text-muted\);[^}]*font-size: var\(--text-sm\);/u);
  });

  it("keeps Send as an ink disc that focuses the message while the draft is empty, disables it while sending is blocked, and shows Stop while running", () => {
    const sent: string[] = [];
    const current = settingsConversation("send-at-rest");
    const view = render(<Composer {...composerProps(current, {
      providers: [settingsProvider],
      onSend: async (content) => { sent.push(content); },
    })} />);
    const input = screen.getByRole("textbox", { name: "Message" });
    const send = screen.getByRole("button", { name: "Send message" });
    expect(send).toHaveAttribute("data-composer-action-state", "send-disabled");
    expect(send).toHaveAttribute("aria-disabled", "true");
    expect(send).not.toBeDisabled();
    expect(send).toHaveClass("send-button");
    expect(send).not.toHaveClass("stop-button");
    input.blur();
    expect(input).not.toHaveFocus();
    fireEvent.click(send);
    expect(input).toHaveFocus();
    expect(sent).toEqual([]);

    fireEvent.change(input, { target: { value: "Ship it" } });
    expect(screen.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled");
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Send message" })).toHaveAttribute("aria-disabled", "true");

    fireEvent.change(input, { target: { value: "x".repeat(MAX_CHAT_MESSAGE_CHARS + 1) } });
    const oversized = screen.getByRole("button", { name: "Send message" });
    expect(oversized).toBeDisabled();
    expect(oversized).not.toHaveAttribute("aria-disabled");
    fireEvent.change(input, { target: { value: "" } });

    view.rerender(<Composer {...composerProps(current, { providers: [settingsProvider], disabled: true })} />);
    const unavailable = screen.getByRole("button", { name: "Send message" });
    expect(unavailable).toBeDisabled();
    expect(unavailable).not.toHaveAttribute("aria-disabled");
    view.rerender(<Composer {...composerProps(current, { providers: [settingsProvider] })} />);
    expect(screen.getByRole("button", { name: "Send message" })).toHaveAttribute("aria-disabled", "true");

    view.rerender(<Composer {...composerProps({ ...current, status: "running" }, { providers: [settingsProvider], running: true })} />);
    const stop = screen.getByRole("button", { name: "Stop agent" });
    expect(stop).toHaveAttribute("data-composer-action-state", "stop-ready");
    expect(stop).not.toHaveAttribute("aria-disabled");
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
  });

  it("folds speed, then reasoning, into More as the composer narrows while the footer keeps access, mode and branch", async () => {
    layout = simulateComposerLayout(1_000);
    renderWithBranch("fold-order");
    await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    expect(foldedChips()).toEqual([]);
    expect(document.querySelector(".composer-more-control")).not.toHaveAttribute("data-overflow");

    const expectations: Array<[number, string[]]> = [
      [300, ["speed"]],
      [200, ["reasoning", "speed"]],
    ];
    for (const [width, expected] of expectations) {
      layout.setAvailableWidth(width);
      expect(foldedChips().sort(), String(width)).toEqual([...expected].sort());
      expect(document.querySelector(".composer-more-control"), String(width)).toHaveAttribute("data-overflow", "true");
    }
    expect(document.querySelector(".composer-options")).toHaveAttribute("data-fold-exhausted", "true");
    const footer = screen.getByRole("group", { name: "Composer controls" });
    for (const name of [/^Choose project access/u, /^Choose work mode/u, /^Branch main$/u]) {
      expect(within(footer).getByRole("button", { name })).toBeVisible();
    }

    fireEvent.click(screen.getByRole("button", { name: "More composer options" }));
    const more = screen.getByRole("menu", { name: "More composer options" });
    expect(within(more).getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
      "ReasoningHigh",
      "Response speedStandard",
    ]);
    fireEvent.keyDown(more, { key: "Escape" });

    layout.setAvailableWidth(300);
    expect(foldedChips()).toEqual(["speed"]);
    fireEvent.click(screen.getByRole("button", { name: "More composer options" }));
    expect(within(screen.getByRole("menu", { name: "More composer options" })).getAllByRole("menuitem").map((row) => row.textContent))
      .toEqual(["Response speedStandard"]);
    fireEvent.keyDown(screen.getByRole("menu", { name: "More composer options" }), { key: "Escape" });

    layout.setAvailableWidth(1_000);
    expect(foldedChips()).toEqual([]);
    expect(document.querySelector(".composer-more-control")).not.toHaveAttribute("data-overflow");
  });

  it("keeps a branch that needs attention in the footer and never marks More for it", async () => {
    layout = simulateComposerLayout(1_000);
    const current = settingsConversation("fold-attention");
    const props = composerProps(current, { providers: [settingsProvider], promptPresetsEnabled: false, promptStashEnabled: false });
    const view = render(
      <CheckoutBranchControlProvider value={{ ...checkoutModel("feature/other"), conversation: current }}>
        <Composer {...props} />
      </CheckoutBranchControlProvider>,
    );
    const chip = await screen.findByRole("button", { name: "Checkout context differs, current branch main" });
    expect(chip).toHaveAttribute("data-attention", "true");
    layout.setAvailableWidth(200);
    expect(foldedChips().sort()).toEqual(["reasoning", "speed"]);
    expect(chip).toBeVisible();
    expect(screen.getByRole("group", { name: "Chat checkout context" }).contains(chip)).toBe(true);
    expect(screen.getByRole("button", { name: "More composer options" })).not.toHaveAttribute("data-attention");
    fireEvent.click(screen.getByRole("button", { name: "More composer options" }));
    expect(within(screen.getByRole("menu", { name: "More composer options" })).getAllByRole("menuitem").map((row) => row.textContent))
      .toEqual(["ReasoningHigh", "Response speedStandard"]);
    fireEvent.keyDown(screen.getByRole("menu", { name: "More composer options" }), { key: "Escape" });

    view.rerender(
      <CheckoutBranchControlProvider value={checkoutModel(null)}>
        <Composer {...props} />
      </CheckoutBranchControlProvider>,
    );
    expect(await screen.findByRole("button", { name: "Detached HEAD, create or check out a branch" }))
      .toHaveAttribute("data-attention", "true");
    expect(screen.getByRole("button", { name: "More composer options" })).not.toHaveAttribute("data-attention");
  });

  it("reports an attachment import in the status surface above, so the footer chips keep their space", async () => {
    layout = simulateComposerLayout(440);
    let finishChoosing: (() => void) | null = null;
    render(
      <CheckoutBranchControlProvider value={checkoutModel("main")}>
        <Composer {...composerProps(settingsConversation("status-space"), {
          providers: [settingsProvider],
          promptPresetsEnabled: false,
          promptStashEnabled: false,
          onChooseAttachments: () => new Promise((resolve) => { finishChoosing = () => resolve(null); }),
        })} />
      </CheckoutBranchControlProvider>,
    );
    await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    expect(foldedChips()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Attach images, documents, or spreadsheets" }));
    const status = await screen.findByText("Adding attachments…", { selector: ".status-title" });
    expect(status.closest("[data-status-surface]")).not.toBeNull();
    expect(status.closest(".composer-toolbar, .composer-entry")).toBeNull();
    expect(status.closest(".status-item")).toHaveAttribute("data-status-kind", "activity");
    expect(document.querySelector('[data-status-surface] [aria-live="polite"]')).toHaveTextContent("Adding attachments…");
    layout.setAvailableWidth(440);
    expect(foldedChips()).toEqual([]);

    finishChoosing!();
    await waitFor(() => expect(screen.queryByText("Adding attachments…", { selector: ".status-title" })).toBeNull());
    expect(foldedChips()).toEqual([]);
  });

  it("keeps every chip in place while a setting menu that overflows the row is open", async () => {
    layout = simulateComposerLayout(400);
    renderWithBranch("open-menu-overflow");
    await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    expect(foldedChips()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: /^Choose response speed/u }));
    const menu = screen.getByRole("menu", { name: "Response speed" });
    await waitFor(() => expect(document.querySelector(".composer-popover")).not.toBeNull());
    layout.setAvailableWidth(400);
    expect(foldedChips()).toEqual([]);
    expect(menu).toBeInTheDocument();
    expect(screen.getByRole("menu", { name: "Response speed" })).toBe(menu);
  });

  it("opens the branch menu from its footer chip and never lists access, mode or branch in More", async () => {
    layout = simulateComposerLayout(200);
    renderWithBranch("strip-branch");
    const branch = await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    await waitFor(() => expect(foldedChips().sort()).toEqual(["reasoning", "speed"]));
    fireEvent.click(screen.getByRole("button", { name: "More composer options" }));
    const more = screen.getByRole("menu", { name: "More composer options" });
    expect(within(more).queryByRole("menuitem", { name: /^(Branch|Mode|Access)/u })).toBeNull();
    fireEvent.keyDown(more, { key: "Escape" });
    fireEvent.click(branch);
    expect(branch).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("menu", { name: "Branches" }, { timeout: 5_000 })).toBeInTheDocument();
  });

  it("closes More once nothing is folded and moves focus off a chip that folds", async () => {
    layout = simulateComposerLayout(300);
    renderWithBranch("fold-focus");
    await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    await waitFor(() => expect(foldedChips()).toEqual(["speed"]));
    fireEvent.click(screen.getByRole("button", { name: "More composer options" }));
    within(screen.getByRole("menu", { name: "More composer options" })).getAllByRole("menuitem")[0]!.focus();

    layout.setAvailableWidth(1_000);
    expect(foldedChips()).toEqual([]);
    await waitFor(() => expect(screen.queryByRole("menu", { name: "More composer options" })).toBeNull());
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();

    const reasoning = screen.getByRole("button", { name: /^Choose reasoning level/u });
    reasoning.focus();
    layout.setAvailableWidth(200);
    expect(foldedChips().sort()).toEqual(["reasoning", "speed"]);
    await waitFor(() => expect(screen.getByRole("button", { name: "More composer options" })).toHaveFocus());
  });

  it("decides each fold from the spill, the free space and the remembered chip widths", () => {
    const widths = new Map([["speed", 90], ["reasoning", 80]] as const);
    const present = COMPOSER_FOLD_ORDER;
    expect(present).toEqual(["speed", "reasoning"]);
    const measure = { present, widths, gap: 12, freedWhenUnfolded: 0 };
    expect(nextComposerFoldCount({ ...measure, folded: 0, spill: 0, slack: 0 })).toBe(0);
    expect(nextComposerFoldCount({ ...measure, folded: 0, spill: 4, slack: 0 })).toBe(1);
    expect(nextComposerFoldCount({ ...measure, folded: 2, spill: 4, slack: 0 })).toBe(2);
    expect(nextComposerFoldCount({ ...measure, folded: 2, spill: 0, slack: 93 })).toBe(1);
    expect(nextComposerFoldCount({ ...measure, folded: 2, spill: 0, slack: 92.5 })).toBe(2);
    expect(nextComposerFoldCount({ ...measure, folded: 1, spill: 0, slack: 60 })).toBe(1);
    expect(nextComposerFoldCount({ ...measure, folded: 1, spill: 0, slack: 60, freedWhenUnfolded: 40 })).toBe(1);
    expect(nextComposerFoldCount({ ...measure, folded: 1, spill: 0, slack: 60, freedWhenUnfolded: 43 })).toBe(0);
    expect(nextComposerFoldCount({ ...measure, folded: 2, spill: 0, slack: 500 })).toBe(1);
  });
});
