// @inertia-e2e-resource isolated
import { expect, type Locator, type Page } from "@playwright/test";
import { rm } from "node:fs/promises";
import { delimiter } from "node:path";

import type { AppFixture } from "./support/app-fixture";
import { updateSettingsInPlace } from "./support/appearance";
import { closeWorkspaceTools, ensureWorkspaceTools, openTerminalDock } from "./support/workspace-tools";
import { VISUAL_TITLES, type VisualSeed } from "./support/visual-evidence-fixture";
import {
  prepareFakeEditors,
  seedStructureHistory,
  seedStructureLive,
  STRUCTURE_TITLES,
  type StructureHistory,
} from "./support/visual-evidence-structure-fixture";
import {
  arrangeSidebar,
  buildHas,
  capture,
  captureSurfaces,
  composerInput,
  ensureLiveRequest,
  launchVisualEvidence,
  leaveSettings,
  openChat,
  openConversation,
  openPanel,
  openSettings,
  resetTerminalPrompt,
  scrollIntoTranscriptView,
  scrollTranscript,
  setDisclosure,
  settingsSettled,
  settle,
  settledToggle,
  sidebar,
  SIDEBAR_SINCE,
  sidebarRow,
  sidebarRowTitled,
  sidebarSectionRows,
  transcript,
  waitForDeclaredPlacement,
  workingRows,
  type Surface,
} from "./support/visual-evidence";
import { openSettingsCategory } from "./support/settings-navigation";
import { setStatusExpanded, statusDetail, statusTitle } from "./support/status-surface";
import { pendingApproval, pendingQuestion, STATUS_SINCE, statusState } from "./support/visual-evidence-status";

let app!: AppFixture;
let page!: Page;
let seed!: VisualSeed;
let structure!: StructureHistory;
let editorsDirectory: string | null = null;

function turn(id: string): Locator {
  return page.locator(`[data-turn-id="${id}"]`);
}

function runContext(): Locator {
  return page.getByRole("group", { name: buildHas(STATUS_SINCE) ? "Composer controls" : "Run context" });
}

async function openNewChat(): Promise<Locator> {
  const hero = page.getByRole("heading", { name: /^What should we build in .+\?$/u });
  if (!await hero.isVisible().catch(() => false)) await sidebar().getByRole("button", { name: "Start a new chat" }).click();
  await expect(hero).toBeVisible();
  return hero;
}

async function pointerOver(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox();
  if (!box) throw new Error("The hover target has no box.");
  return { x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 120) };
}

async function setChangedFiles(expanded: boolean): Promise<void> {
  const card = turn(seed.turns.finished.id).getByRole("region", { name: "Changed by this turn" });
  await expect(card).toBeVisible();
  await setDisclosure(card.locator(".turn-changed-files-disclosure"), expanded);
}

async function openChatDetails(): Promise<Locator> {
  const toggle = page.getByRole("button", { name: "Toggle chat details" });
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const card = page.locator(".chat-details-card");
  await expect(card).toBeVisible();
  await expect(card.locator("[data-chat-details-changes]")).toBeVisible();
  if (buildHas("0.0.97")) {
    await expect(card.locator('[data-chat-details-meter="limit"]')).toHaveCount(2);
    await expect(card.locator('[data-chat-details-meter="context"]')).toBeVisible();
    await expect(card.locator("[data-chat-details-compact]")).toBeVisible();
  }
  return card;
}

async function closeChatDetails(): Promise<void> {
  const toggle = page.getByRole("button", { name: "Toggle chat details" });
  if (await toggle.getAttribute("aria-pressed") === "true") await toggle.click();
  await expect(page.locator(".chat-details-card")).toHaveCount(0);
}

async function emptyPanel(): Promise<Locator> {
  await openChat("finished");
  const panel = await ensureWorkspaceTools(page);
  const closers = panel.locator("[data-tab-close]");
  for (let count = await closers.count(); count > 0; count = await closers.count()) {
    await closers.first().click();
    await expect(closers).toHaveCount(count - 1);
  }
  const emptied = await ensureWorkspaceTools(page);
  await expect(emptied.getByRole("group", { name: "Open a surface" })).toBeVisible();
  return emptied;
}

async function changesPanel(): Promise<{ panel: Locator; layout: Locator }> {
  await openChat("finished");
  const panel = await openPanel("Changes");
  const layout = panel.locator(".changes-layout");
  await expect(layout).toBeVisible();
  await expect(panel.getByText("Loading diff…")).toHaveCount(0);
  return { panel, layout };
}

function toolsResizeHandle(): Locator {
  return page.getByRole("separator", { name: "Resize workspace tools" });
}

async function openAppearanceSettings(): Promise<void> {
  await openSettings();
  await openSettingsCategory(page, "Appearance");
  await settingsSettled();
}

function appearanceResetTrigger(): Locator {
  return page.locator(".settings-page-header").getByRole("button", { name: "Restore appearance defaults" });
}

async function openDestination(name: string | RegExp): Promise<void> {
  await sidebar().getByRole("button", typeof name === "string" ? { name, exact: true } : { name }).click();
}

function terminalLayout(dock: Locator): Locator {
  return dock.locator(".terminal-tabs-panel");
}

async function reopenSettled(title: string): Promise<void> {
  const toggle = settledToggle();
  await setDisclosure(toggle, true);
  await sidebarRowTitled(title).hover();
  await sidebar().getByRole("button", { name: `Reopen ${title}` }).click();
  await expect(sidebarRowTitled(title)).toBeVisible();
  await arrangeSidebar();
}

const surfaces: Surface[] = [
  {
    name: "chat-empty-hero",
    run: async (theme, size) => {
      const hero = await openNewChat();
      await expect(hero.getByRole("button", { name: /^Switch project, /u })).toBeEnabled();
      await capture("chat-empty-hero", theme, size);
    },
  },
  {
    name: "chat-empty-hero-switcher",
    run: async (theme, size) => {
      const hero = await openNewChat();
      await hero.getByRole("button", { name: /^Switch project, /u }).click();
      const dialog = page.getByRole("dialog", { name: "Choose project", exact: true });
      await expect(dialog).toBeVisible();
      await capture("chat-empty-hero-switcher", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await openChat("finished");
    },
  },
  {
    name: "chat-run-context",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      await expect(runContext().getByRole("button", { name: /^Choose work mode\./u })).toBeVisible();
      await capture("chat-run-context", theme, size);
    },
  },
  {
    name: "chat-run-context-mode-menu",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      const trigger = runContext().getByRole("button", { name: /^Choose work mode\./u });
      await trigger.click();
      const menu = page.getByRole("menu", { name: "Work mode" });
      await expect(menu).toContainText("Inspect and propose steps first");
      await waitForDeclaredPlacement(menu, trigger, size);
      await capture("chat-run-context-mode-menu", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    },
  },
  {
    name: "chat-working-header",
    run: async (theme, size) => {
      await openChat("running");
      const working = statusState(page, "working");
      if (buildHas(STATUS_SINCE)) {
        await expect(statusTitle(working)).toHaveText("Working");
        await expect(statusDetail(working)).toHaveText(/\d/u);
        await expect(turn(seed.turns.running.id).locator("[data-active-work-region]")).toBeVisible();
        await scrollTranscript("bottom");
      } else {
        await expect(working).toHaveAttribute("data-working-header", "working");
        await expect(working).toContainText("Working for");
        await scrollIntoTranscriptView(working);
      }
      await capture("chat-working-header", theme, size);
    },
  },
  {
    name: "chat-question-drawer",
    run: async (theme, size) => {
      await openChat("question");
      await ensureLiveRequest("question");
      const question = pendingQuestion(page);
      if (buildHas(STATUS_SINCE)) await setStatusExpanded(question, true);
      else await setDisclosure(question.locator(".composer-question-toggle"), true);
      await expect(question.getByRole("radio")).toHaveCount(2);
      const answer = buildHas(STATUS_SINCE) ? question.getByRole("textbox", { name: "Your answer" }) : composerInput();
      await answer.fill("A compact table with the total pinned to the right");
      await scrollTranscript("bottom");
      await capture("chat-question-drawer", theme, size, { keepFocus: true });
      await answer.fill("");
    },
  },
  {
    name: "chat-approval-row",
    run: async (theme, size) => {
      await openChat("approval");
      await ensureLiveRequest("approval");
      if (buildHas(STATUS_SINCE)) await setStatusExpanded(pendingApproval(page), true);
      const row = page.locator(buildHas(STATUS_SINCE) ? '[data-agent-request-state="approval-row"]' : ".approval-row");
      await expect(row).toBeVisible();
      await scrollIntoTranscriptView(row);
      await capture("chat-approval-row", theme, size);
    },
  },
  {
    name: "chat-answer-footer-hover",
    run: async (theme, size) => {
      await openChat("multi");
      const middle = turn("visual-multi-2");
      await scrollIntoTranscriptView(middle);
      const answer = middle.locator('[data-turn-layer="final-answer"]');
      const pointer = await pointerOver(await answer.count() ? answer : middle);
      await page.mouse.move(pointer.x, pointer.y);
      const footer = middle.locator(".turn-meta-primary");
      if (await footer.count()) await expect(footer.first()).toHaveCSS("opacity", "1");
      await capture("chat-answer-footer-hover", theme, size, { pointer });
    },
  },
  {
    name: "chat-edit-from-here",
    run: async (theme, size) => {
      await openChat("multi");
      const latest = turn("visual-multi-3");
      await scrollIntoTranscriptView(latest);
      const edit = latest.getByRole("button", { name: /^Edit from here \(Turn \d+\)$/u });
      await expect(edit).not.toHaveAttribute("aria-disabled", "true");
      await edit.click();
      const confirm = latest.getByRole("group", { name: "Confirm edit from here" });
      await expect(confirm).toBeVisible();
      const answer = latest.locator('[data-turn-layer="final-answer"]');
      const pointer = await pointerOver(await answer.count() ? answer : latest);
      await capture("chat-edit-from-here", theme, size, { keepFocus: true, pointer });
      await confirm.getByRole("button", { name: "Cancel" }).click();
      await expect(confirm).toHaveCount(0);
    },
  },
  {
    name: "chat-changed-files-open",
    run: async (theme, size) => {
      await openChat("finished");
      await setChangedFiles(true);
      await scrollTranscript("bottom");
      await capture("chat-changed-files-open", theme, size);
    },
  },
  {
    name: "chat-changed-files-collapsed",
    run: async (theme, size) => {
      await openChat("finished");
      await setChangedFiles(false);
      await scrollTranscript("bottom");
      await capture("chat-changed-files-collapsed", theme, size);
      await setChangedFiles(true);
    },
  },
  {
    name: "chat-failure-row",
    run: async (theme, size) => {
      await openChat("failed");
      const row = transcript().locator('.turn-work-log[data-settled-work-status="failed"]').first();
      await expect(row).toBeVisible();
      await scrollIntoTranscriptView(row);
      await capture("chat-failure-row", theme, size);
    },
  },
  {
    name: "chat-stopped",
    run: async (theme, size) => {
      await openConversation(STRUCTURE_TITLES.stopped);
      await expect(transcript().getByText(/^You stopped after /u).first()).toBeVisible();
      await scrollTranscript("bottom");
      await capture("chat-stopped", theme, size);
    },
  },
  {
    name: "chat-queued-bubbles",
    run: async (theme, size) => {
      await openChat("running");
      const queue = page.locator(".timeline-queue-slot").getByRole("list", { name: "Queued messages" });
      for (const [index, message] of [
        "When this lands, also check the timeline at 760 wide.",
        "Then run the scroll anchor tests once more.",
      ].entries()) {
        await composerInput().fill(message);
        await expect(composerInput()).toHaveValue(message);
        await composerInput().press("Tab");
        await expect(queue.getByRole("listitem")).toHaveCount(index + 1);
        await expect(composerInput()).toHaveValue("");
      }
      await expect(queue.getByRole("listitem")).toHaveCount(2);
      await scrollTranscript("bottom");
      await capture("chat-queued-bubbles", theme, size);
      while (await queue.count()) {
        const remaining = await queue.getByRole("listitem").count();
        await queue.getByRole("button", { name: "Remove queued message" }).first().click();
        await expect(queue.getByRole("listitem")).toHaveCount(Math.max(remaining - 1, 0));
      }
    },
  },
  {
    name: "shell-details-card",
    run: async (theme, size) => {
      await openChat("finished");
      await openChatDetails();
      await capture("shell-details-card", theme, size);
      await closeChatDetails();
    },
  },
  {
    name: "shell-details-git-menu",
    since: "0.0.97",
    run: async (theme, size) => {
      await openChat("finished");
      const card = await openChatDetails();
      await card.getByRole("button", { name: "More Git actions" }).click();
      const menu = page.getByRole("menu", { name: "Git actions" });
      await expect(menu.getByRole("menuitem").first()).toBeVisible();
      await capture("shell-details-git-menu", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await closeChatDetails();
    },
  },
  {
    name: "shell-details-editor-menu",
    run: async (theme, size) => {
      await openChat("finished");
      const card = await openChatDetails();
      await card.getByRole("button", { name: "Choose editor" }).click();
      const menu = page.getByRole("menu", { name: "Open in editor" });
      await expect(menu.getByRole("menuitemradio").nth(1)).toBeVisible();
      await capture("shell-details-editor-menu", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await closeChatDetails();
    },
  },
  {
    name: "shell-panel-launcher",
    run: async (theme, size) => {
      await emptyPanel();
      await capture("shell-panel-launcher", theme, size);
      await closeWorkspaceTools(page);
    },
  },
  {
    name: "shell-panel-empty-add-menu",
    run: async (theme, size) => {
      const panel = await emptyPanel();
      const add = panel.getByRole("button", { name: "Add panel surface" });
      await add.click();
      const menu = page.getByRole("menu", { name: "Add panel surface" });
      await expect(menu.getByRole("menuitem").first()).toBeVisible();
      await capture("shell-panel-empty-add-menu", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      if (await menu.isVisible().catch(() => false)) await add.click();
      await expect(menu).toHaveCount(0);
      await closeWorkspaceTools(page);
    },
  },
  {
    name: "shell-changes-stacked",
    run: async (theme, size) => {
      const { panel, layout } = await changesPanel();
      await expect(layout).toHaveClass(/is-accordion/u);
      const diff = panel.getByLabel(/Diff for|Unified diff/u).first();
      if (!await diff.isVisible().catch(() => false)) {
        await panel.getByRole("button", { name: /^Expand /u }).first().click();
      }
      await expect(diff).toBeVisible();
      await capture("shell-changes-stacked", theme, size);
    },
  },
  {
    name: "shell-changes-two-pane",
    run: async (theme, size) => {
      const { panel, layout } = await changesPanel();
      await toolsResizeHandle().focus();
      await toolsResizeHandle().press("End");
      await expect(layout).not.toHaveClass(/is-accordion/u);
      await expect(panel.getByLabel(/Diff for|Unified diff/u).first()).toBeVisible();
      await capture("shell-changes-two-pane", theme, size);
      await toolsResizeHandle().focus();
      await toolsResizeHandle().press("Enter");
      await expect(layout).toHaveClass(/is-accordion/u);
    },
  },
  {
    name: "shell-changes-review-menu",
    run: async (theme, size) => {
      const { panel } = await changesPanel();
      await panel.getByRole("button", { name: /hunks reviewed/u }).click();
      const menu = page.getByRole("menu", { name: "Review" });
      await expect(menu.getByRole("menuitemradio").first()).toBeVisible();
      await capture("shell-changes-review-menu", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await closeWorkspaceTools(page);
    },
  },
  {
    name: "shell-terminal-single",
    run: async (theme, size) => {
      await openChat("finished");
      const dock = await openTerminalDock(page);
      await expect(terminalLayout(dock)).toHaveAttribute("data-terminal-layout", "single");
      await resetTerminalPrompt(dock);
      await scrollTranscript("bottom");
      await capture("shell-terminal-single", theme, size);
    },
  },
  {
    name: "shell-terminal-tabs",
    run: async (theme, size) => {
      await openChat("finished");
      const dock = await openTerminalDock(page);
      const tabs = dock.getByRole("tablist", { name: "Terminals" });
      if (await tabs.getByRole("tab").count() < 2) await dock.getByRole("button", { name: "New terminal" }).click();
      await expect(tabs.getByRole("tab")).toHaveCount(2);
      await expect(terminalLayout(dock)).toHaveAttribute("data-terminal-layout", "tabs");
      await resetTerminalPrompt(dock.locator(".terminal-session-slot:not([hidden])"));
      await scrollTranscript("bottom");
      await capture("shell-terminal-tabs", theme, size);
      await tabs.getByRole("button", { name: /^Close /u }).last().click();
      await expect(terminalLayout(dock)).toHaveAttribute("data-terminal-layout", "single");
      await page.locator("[data-panel-layout-controls]").getByRole("button", { name: /^Toggle terminal/u }).click();
      await expect(dock).toBeHidden();
    },
  },
  {
    name: "settings-section-bar",
    run: async (theme, size) => {
      await openAppearanceSettings();
      await expect(appearanceResetTrigger()).toBeVisible();
      await capture("settings-section-bar", theme, size);
    },
  },
  {
    name: "settings-appearance-reset-confirm",
    run: async (theme, size) => {
      await openAppearanceSettings();
      await appearanceResetTrigger().click();
      const confirm = page.getByRole("group", { name: "Confirm restore appearance defaults" });
      await expect(confirm).toBeVisible();
      await capture("settings-appearance-reset-confirm", theme, size, { keepFocus: true });
      await confirm.getByRole("button", { name: "Cancel" }).click();
      await expect(confirm).toHaveCount(0);
      await leaveSettings();
    },
  },
  {
    name: "empty-tasks",
    run: async (theme, size) => {
      await openDestination(/^Tasks(?:, .+)?$/u);
      await expect(page.locator(".tasks-empty")).toBeVisible();
      await capture("empty-tasks", theme, size);
    },
  },
  {
    name: "empty-schedules",
    run: async (theme, size) => {
      await openDestination("Schedules");
      await expect(page.locator(".scheduled-empty")).toBeVisible();
      await capture("empty-schedules", theme, size);
    },
  },
  {
    name: "empty-library-search",
    run: async (theme, size) => {
      await openDestination("Library");
      const library = page.getByRole("main", { name: "Library" });
      const search = library.getByRole("searchbox", { name: "Search the Library" });
      await search.fill("quarterly forecast");
      await expect(library.locator(".library-empty")).toContainText("Nothing matches");
      await capture("empty-library-search", theme, size);
      await search.fill("");
      await openChat("finished");
    },
  },
  {
    name: "shell-header-collapsed",
    run: async (theme, size) => {
      await openConversation(STRUCTURE_TITLES.longTitle);
      await ensureWorkspaceTools(page);
      await expect(page.getByRole("button", { name: "More header actions" })).toBeVisible();
      await capture("shell-header-collapsed", theme, size);
      await closeWorkspaceTools(page);
    },
  },
  {
    name: "sidebar-working-shelf",
    run: async (theme, size) => {
      await openChat("finished");
      await arrangeSidebar({ working: true });
      const working = workingRows();
      await expect(working.getByRole("button", { name: new RegExp(`^${STRUCTURE_TITLES.parent}, .*Waiting`, "u") })).toBeVisible();
      await expect(working.getByRole("button", { name: new RegExp(`^${STRUCTURE_TITLES.secondRunning}, `, "u") })).toBeVisible();
      await working.last().scrollIntoViewIfNeeded();
      await capture("sidebar-working-shelf", theme, size);
      await arrangeSidebar();
    },
  },
  {
    name: "sidebar-row-hover",
    run: async (theme, size) => {
      await openChat("finished");
      await arrangeSidebar();
      const row = sidebarRow("multi").locator("xpath=..");
      const box = await row.boundingBox();
      if (!box) throw new Error("The sidebar row has no box.");
      const pointer = { x: box.x + box.width - 30, y: box.y + box.height - 12 };
      await page.mouse.move(pointer.x, pointer.y);
      await expect(row.locator(".thread-inline-actions")).toBeVisible();
      await capture("sidebar-row-hover", theme, size, { pointer });
    },
  },
  {
    name: "sidebar-settled-open",
    run: async (theme, size) => {
      await openChat("finished");
      await arrangeSidebar({ settled: true });
      await sidebarRowTitled(STRUCTURE_TITLES.settled).scrollIntoViewIfNeeded();
      await expect(sidebarRowTitled(STRUCTURE_TITLES.settled)).toBeVisible();
      await capture("sidebar-settled-open", theme, size);
      await arrangeSidebar();
    },
  },
  {
    name: "sidebar-snoozed-open",
    run: async (theme, size) => {
      await openChat("finished");
      await arrangeSidebar({ snoozed: true });
      await sidebarRowTitled(STRUCTURE_TITLES.snoozed).scrollIntoViewIfNeeded();
      await expect(sidebarRowTitled(STRUCTURE_TITLES.snoozed)).toBeVisible();
      await capture("sidebar-snoozed-open", theme, size);
      await arrangeSidebar();
    },
  },
  {
    name: "sidebar-needs-you",
    since: SIDEBAR_SINCE,
    run: async (theme, size) => {
      await openChat("finished");
      await arrangeSidebar();
      const needsYou = sidebarSectionRows("needs-you");
      await sidebarRow("yesterday").click({ button: "right" });
      await page.getByRole("menu", { name: /^Thread actions for /u }).getByRole("menuitem", { name: "Mark unread", exact: true }).click();
      await expect(needsYou.filter({ hasText: VISUAL_TITLES.yesterday }).locator('[data-work-status="unread"]')).toBeVisible();
      await expect(needsYou.filter({ hasText: VISUAL_TITLES.approval }).locator("[data-waiting-on]")).toHaveText(seed.approvalRequest.command ?? "");
      await expect(needsYou.filter({ hasText: VISUAL_TITLES.question }).locator("[data-waiting-on]")).toHaveText(seed.inputRequest.questions[0]!.question);
      await capture("sidebar-needs-you", theme, size);
      await openChat("yesterday");
      await openChat("finished");
      await expect(sidebarSectionRows("idle").filter({ hasText: VISUAL_TITLES.yesterday })).toBeVisible();
    },
  },
  {
    name: "sidebar-compact",
    run: async (theme, size) => {
      await openChat("finished");
      await arrangeSidebar();
      await updateSettingsInPlace(app, { compactSidebar: true });
      await expect(sidebar()).toHaveClass(/is-compact/u);
      await capture("sidebar-compact", theme, size);
      await updateSettingsInPlace(app, { compactSidebar: false });
      await expect(sidebar()).not.toHaveClass(/is-compact/u);
    },
  },
  {
    name: "sidebar-search",
    run: async (theme, size) => {
      await openChat("finished");
      await arrangeSidebar();
      if (buildHas(SIDEBAR_SINCE)) await sidebar().getByRole("button", { name: "Search", exact: true }).click();
      const field = sidebar().getByRole("searchbox", { name: "Search projects and conversations" });
      await field.fill("invoice");
      await expect(sidebarRow("question")).toBeVisible();
      await expect(sidebarRow("welcome")).toHaveCount(0);
      await capture("sidebar-search", theme, size, { keepFocus: true });
      await field.fill("");
      if (buildHas(SIDEBAR_SINCE)) await field.press("Escape");
      await expect(sidebarRow("welcome")).toBeVisible();
    },
  },
  {
    name: "sidebar-undo-notice",
    run: async (theme, size) => {
      await openChat("finished");
      await arrangeSidebar();
      const title = VISUAL_TITLES.handoff;
      await expect(sidebarRow("handoff")).toBeVisible();
      await settle();
      await sidebarRow("handoff").hover();
      await sidebar().getByRole("button", { name: `Settle ${title}` }).click();
      const notice = page.locator('.sidebar-undo-notice[data-visible="true"]');
      await expect(notice).toContainText("Settled");
      const box = await notice.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThan(120);
      const pointer = box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : undefined;
      const shown = await capture("sidebar-undo-notice", theme, size, { quick: true, pointer, ready: () => notice.isVisible() });
      const undo = sidebar().getByRole("button", { name: `Undo settled ${title}` });
      if (await undo.isVisible().catch(() => false)) await undo.click();
      else await reopenSettled(title);
      await expect(sidebarRow("handoff")).toBeVisible();
      await expect(page.locator('.sidebar-undo-notice[data-visible="true"]')).toHaveCount(0, { timeout: 10_000 });
      if (!shown) throw new Error("The undo notice cleared before it could be captured.");
    },
  },
];

captureSurfaces({
  title: "captures the structure evidence set",
  surfaces,
  launch: async () => {
    editorsDirectory = await prepareFakeEditors();
    const evidence = await launchVisualEvidence({
      name: "visual-evidence-structure",
      additionalEnvironment: { PATH: `${editorsDirectory}${delimiter}${process.env.PATH ?? ""}` },
      seedHistory: (input) => {
        structure = seedStructureHistory(input);
      },
      seedLive: (input) => seedStructureLive(input, structure),
    });
    ({ app, page, seed } = evidence);
    await updateSettingsInPlace(app, { confirmDestructiveActions: true });
    return evidence;
  },
  close: async () => {
    if (editorsDirectory) await rm(editorsDirectory, { recursive: true, force: true });
  },
});
