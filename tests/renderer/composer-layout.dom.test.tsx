import { readFileSync } from "node:fs";

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Composer } from "../../src/renderer/src/components/Composer";
import { CheckoutBranchControlProvider } from "../../src/renderer/src/components/CheckoutBranchControl";
import { TOOLTIP_DELAY_MS } from "../../src/renderer/src/components/Tooltip";
import { composerCheckoutStrip } from "../../src/renderer/src/components/composer/ComposerToolbar";
import { COMPOSER_LABEL_STEPS } from "../../src/renderer/src/components/composer/useComposerLabelRoom";
import type { GitStatusSnapshot, Project, ProviderInfo } from "../../src/shared/contracts";
import { MAX_CHAT_MESSAGE_CHARS } from "../../src/shared/diff-review";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import { composerProps, conversation, routedProvider } from "./composer-fixtures";
import {
  compactSteps,
  SIMULATED_FOOTER_WIDTH,
  SIMULATED_LABEL_WIDTHS,
  SIMULATED_TOOLS_WIDTH,
  simulateComposerLayout,
  type SimulatedComposerLayout,
} from "./composer-label-layout";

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

let layout: SimulatedComposerLayout | null = null;

afterEach(() => {
  layout?.restore();
  layout = null;
  window.localStorage.clear();
});

describe("composer layout", () => {
  it("shows the checkout at the start of the footer row, apart from the model chips, with everything it showed before", async () => {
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
    expect([...footer.children].map((child) => child.className)).toEqual(["composer-context-rail", "composer-primary-rail", "composer-tools-rail"]);
    expect(checkout.parentElement).toBe(footer.firstElementChild);
    expect(footer.closest(".composer-entry")).toBeNull();
    expect([...options.children].filter((child) => child.matches('[role="group"]')).map((group) => group.getAttribute("aria-label")))
      .toEqual(["Composer settings", "Run settings"]);
    const branch = await within(checkout).findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    expect(branch).toHaveTextContent(/^main$/u);
    expect(branch).toHaveAttribute("title", "main");
    expect(branch).toHaveClass("composer-chip");
    expect(branch.querySelector(".composer-setting-icon")).toHaveAttribute("width", "14");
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

  it("puts Attach before the message and Send after it, with branch and mode at the left of the footer and the rest at its right", () => {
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
    const messageActions = within(entry).getByRole("group", { name: "Message actions" });
    expect(messageActions.className).toBe("composer-input-actions");
    const options = within(footer).getByRole("group", { name: "Model and run settings" });
    const sequence = [
      attach,
      within(entry).getByRole("textbox", { name: "Message" }),
      within(messageActions).getByRole("button", { name: "Send message" }),
      within(footer.querySelector<HTMLElement>(".composer-context-rail")!).getByRole("button", { name: /^Choose work mode/u }),
      within(options).getByRole("button", { name: /^Choose model/u }),
      within(options).getByRole("button", { name: /^Choose reasoning level/u }),
      within(options).getByRole("button", { name: /^Choose response speed/u }),
      within(options).getByRole("button", { name: /^Choose project access/u }),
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
    ]);
    for (const chip of chips) {
      expect(chip.querySelector(".composer-setting-chevron"), chip.getAttribute("aria-label")!).toBeNull();
      expect(chip, chip.getAttribute("aria-label")!).toHaveAttribute("aria-haspopup");
    }
    expect([...footer.children].map((child) => child.className)).toEqual(["composer-context-rail", "composer-primary-rail", "composer-tools-rail"]);
  });

  it("keeps the footer at full strength while a turn runs and draws it inside the box with tokens only", () => {
    const current = settingsConversation("footer-running");
    const view = render(<Composer {...composerProps(current, { providers: [settingsProvider] })} />);
    const footer = (): HTMLElement => screen.getByRole("group", { name: "Composer controls" });
    const resting = [...footer().attributes].map(({ name, value }) => `${name}=${value}`);
    view.rerender(<Composer {...composerProps({ ...current, status: "running" }, { providers: [settingsProvider], running: true })} />);
    expect([...footer().attributes].map(({ name, value }) => `${name}=${value}`)).toEqual(resting);
    expect(within(footer()).getByRole("button", { name: /^Choose work mode/u })).toBeEnabled();

    const css = readFileSync("src/renderer/src/components/composer/ComposerFooter.css", "utf8");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu);
    expect(css).not.toMatch(/transition:[^;]*height/u);
    expect(css).not.toContain("mask-image");
    expect(css).not.toMatch(/opacity|data-running/u);
    expect(css).toMatch(/\.composer-toolbar \{[^}]*border-top: 1px solid var\(--composer-edge\);[^}]*background: var\(--composer-shelf\);/u);
    const surface = readFileSync("src/renderer/src/components/composer/ComposerSurface.css", "utf8");
    expect(surface).toMatch(/\.composer > \.composer-surface \{[^}]*inset: 0;/u);
    expect(surface).toMatch(/\.composer-chip \{[^}]*height: var\(--composer-footer-height\);[^}]*color: var\(--text-muted\);[^}]*font-size: var\(--text-sm\);/u);
  });

  it("keeps Send in place at rest, where it focuses the message while the draft is empty, disables it while sending is blocked, and shows Stop while running", () => {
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

  it("gives up labels in order as the footer narrows and keeps every control in it", async () => {
    layout = simulateComposerLayout(1_000);
    renderWithBranch("label-order");
    await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    expect(COMPOSER_LABEL_STEPS).toEqual(["mode", "access", "effort", "model", "branch", "model-icon"]);
    expect(compactSteps()).toEqual([]);
    const footer = screen.getByRole("group", { name: "Composer controls" });
    const controls = (): Element[] => within(footer).getAllByRole("button");
    const everything = controls();
    expect(everything.map((control) => control.getAttribute("aria-label"))).toEqual([
      "Branch main",
      expect.stringMatching(/^Choose work mode/u),
      expect.stringMatching(/^Choose model/u),
      expect.stringMatching(/^Choose reasoning level/u),
      expect.stringMatching(/^Choose response speed/u),
      expect.stringMatching(/^Choose project access/u),
    ]);

    let width = SIMULATED_FOOTER_WIDTH;
    const narrowing: Array<[number, string[]]> = [[width, []]];
    COMPOSER_LABEL_STEPS.forEach((step, index) => {
      narrowing.push([width - 1, COMPOSER_LABEL_STEPS.slice(0, index + 1)]);
      width -= SIMULATED_LABEL_WIDTHS[step];
    });
    for (const [available, expected] of [...narrowing, ...narrowing.toReversed()]) {
      layout.setAvailableWidth(available);
      expect(compactSteps(), String(available)).toEqual(expected);
      expect(controls(), String(available)).toEqual(everything);
    }
    expect(footer).not.toHaveAttribute("data-measuring");
  });

  it("gives up a label as soon as the row is a fraction of a pixel too narrow", async () => {
    layout = simulateComposerLayout(SIMULATED_FOOTER_WIDTH);
    renderWithBranch("label-fraction");
    await screen.findByRole("button", { name: /^Choose model/u });

    expect(compactSteps()).toEqual([]);
    layout.setAvailableWidth(SIMULATED_FOOTER_WIDTH - 0.25);
    expect(compactSteps()).toEqual(["mode"]);
  });

  it("only turns labels into icons when the tools open", async () => {
    layout = simulateComposerLayout(SIMULATED_FOOTER_WIDTH);
    const current = settingsConversation("labels-tools");
    render(
      <CheckoutBranchControlProvider value={checkoutModel("main")}>
        <Composer {...composerProps(current, { providers: [settingsProvider] })} />
      </CheckoutBranchControlProvider>,
    );
    await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    const footer = screen.getByRole("group", { name: "Composer controls" });
    const before = within(footer).getAllByRole("button");
    expect(compactSteps()).toEqual([]);
    expect(SIMULATED_TOOLS_WIDTH).toBeGreaterThan(SIMULATED_LABEL_WIDTHS.mode);

    fireEvent.click(screen.getByRole("button", { name: "More tools" }));
    expect(compactSteps()).toEqual(["mode", "access"]);
    expect(within(footer).getAllByRole("button")).toEqual(expect.arrayContaining(before));
    expect(before.at(-1)).toBe(screen.getByRole("button", { name: "More tools" }));
    expect(footer.lastElementChild!.lastElementChild).toBe(before.at(-1));
    expect(footer).not.toHaveAttribute("data-rows");

    fireEvent.click(screen.getByRole("button", { name: "More tools" }));
    expect(compactSteps()).toEqual([]);
  });

  it("moves the open tools and the overflow button to a second row together, only when icons cannot share one", async () => {
    const icons = SIMULATED_FOOTER_WIDTH - Object.values(SIMULATED_LABEL_WIDTHS).reduce((sum, label) => sum + label, 0);
    layout = simulateComposerLayout(icons + SIMULATED_TOOLS_WIDTH);
    render(
      <CheckoutBranchControlProvider value={checkoutModel("main")}>
        <Composer {...composerProps(settingsConversation("tools-row"), { providers: [settingsProvider] })} />
      </CheckoutBranchControlProvider>,
    );
    await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    const footer = screen.getByRole("group", { name: "Composer controls" });
    fireEvent.click(screen.getByRole("button", { name: "More tools" }));
    expect(compactSteps()).toEqual([...COMPOSER_LABEL_STEPS]);
    expect(footer).not.toHaveAttribute("data-rows");

    layout.setAvailableWidth(icons + SIMULATED_TOOLS_WIDTH - 1);
    expect(footer).toHaveAttribute("data-rows");
    expect(compactSteps().length).toBeLessThan(COMPOSER_LABEL_STEPS.length);
    const second = footer.lastElementChild!;
    expect(within(second as HTMLElement).getByRole("group", { name: "Add context" })).toBeInTheDocument();
    expect(second.lastElementChild).toBe(screen.getByRole("button", { name: "More tools" }));
    expect(within(footer).getAllByRole("button").filter((control) => !second.contains(control)).map((control) => control.getAttribute("aria-label"))).toEqual([
      "Branch main",
      expect.stringMatching(/^Choose work mode/u),
      expect.stringMatching(/^Choose model/u),
      expect.stringMatching(/^Choose reasoning level/u),
      expect.stringMatching(/^Choose response speed/u),
      expect.stringMatching(/^Choose project access/u),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "More tools" }));
    expect(footer).not.toHaveAttribute("data-rows");
  });

  it("names a control in its tooltip only while its label is hidden", async () => {
    layout = simulateComposerLayout(1_000);
    renderWithBranch("label-tooltips");
    await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    const access = screen.getByRole("button", { name: /^Choose project access/u });
    const tooltip = (): Element | null => document.querySelector('[role="tooltip"]');
    fireEvent.pointerEnter(access);
    await new Promise((resolve) => { setTimeout(resolve, TOOLTIP_DELAY_MS + 50); });
    expect(tooltip()).toBeNull();
    fireEvent.pointerLeave(access);

    layout.setAvailableWidth(SIMULATED_FOOTER_WIDTH - SIMULATED_LABEL_WIDTHS.mode - 1);
    expect(compactSteps()).toEqual(["mode", "access"]);
    fireEvent.pointerEnter(access);
    await waitFor(() => expect(tooltip()).toHaveTextContent("Access: Supervised"));
    expect(access).toHaveTextContent("Supervised");
  });

  it("keeps a branch that needs attention marked in the footer at every width", async () => {
    layout = simulateComposerLayout(1_000);
    const current = settingsConversation("label-attention");
    const props = composerProps(current, { providers: [settingsProvider], promptPresetsEnabled: false, promptStashEnabled: false });
    const view = render(
      <CheckoutBranchControlProvider value={{ ...checkoutModel("feature/other"), conversation: current }}>
        <Composer {...props} />
      </CheckoutBranchControlProvider>,
    );
    const chip = await screen.findByRole("button", { name: "Checkout context differs, current branch main" });
    expect(chip).toHaveAttribute("data-attention", "true");
    layout.setAvailableWidth(200);
    expect(compactSteps()).toEqual([...COMPOSER_LABEL_STEPS]);
    expect(chip).toBeVisible();
    expect(screen.getByRole("group", { name: "Chat checkout context" }).contains(chip)).toBe(true);

    view.rerender(
      <CheckoutBranchControlProvider value={checkoutModel(null)}>
        <Composer {...props} />
      </CheckoutBranchControlProvider>,
    );
    expect(await screen.findByRole("button", { name: "Detached HEAD, create or check out a branch" }))
      .toHaveAttribute("data-attention", "true");
  });

  it("reports an attachment import in the status surface above, so the footer keeps its labels", async () => {
    layout = simulateComposerLayout(SIMULATED_FOOTER_WIDTH);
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
    expect(compactSteps()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Attach images, documents, or spreadsheets" }));
    const status = await screen.findByText("Adding attachments…", { selector: ".status-title" });
    expect(status.closest("[data-status-surface]")).not.toBeNull();
    expect(status.closest(".composer-toolbar, .composer-entry")).toBeNull();
    expect(status.closest(".status-item")).toHaveAttribute("data-status-kind", "activity");
    expect(document.querySelector('[data-status-surface] [aria-live="polite"]')).toHaveTextContent("Adding attachments…");
    layout.setAvailableWidth(SIMULATED_FOOTER_WIDTH);
    expect(compactSteps()).toEqual([]);

    finishChoosing!();
    await waitFor(() => expect(screen.queryByText("Adding attachments…", { selector: ".status-title" })).toBeNull());
    expect(compactSteps()).toEqual([]);
  });

  it("opens a control's menu from its icon at the narrowest width", async () => {
    layout = simulateComposerLayout(200);
    renderWithBranch("narrow-menus");
    const branch = await screen.findByRole("button", { name: "Branch main" }, { timeout: 5_000 });
    expect(compactSteps()).toEqual([...COMPOSER_LABEL_STEPS]);
    const speed = screen.getByRole("button", { name: /^Choose response speed/u });
    speed.focus();
    fireEvent.click(speed);
    const menu = screen.getByRole("menu", { name: "Response speed" });
    layout.setAvailableWidth(1_000);
    expect(compactSteps()).toEqual([]);
    expect(screen.getByRole("menu", { name: "Response speed" })).toBe(menu);
    fireEvent.keyDown(menu, { key: "Escape" });
    fireEvent.click(branch);
    expect(branch).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("menu", { name: "Branches" }, { timeout: 5_000 })).toBeInTheDocument();
  });
});
