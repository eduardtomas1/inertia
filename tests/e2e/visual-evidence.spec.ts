// @inertia-e2e-resource isolated
import { expect, type Locator, type Page } from "@playwright/test";

import type { AppFixture } from "./support/app-fixture";
import { openTerminalDock, closeWorkspaceTools } from "./support/workspace-tools";
import type { VisualSeed } from "./support/visual-evidence-fixture";
import {
  buildHas,
  capture,
  captureSurfaces,
  composerInput,
  ensureLiveRequest,
  launchVisualEvidence,
  leaveSettings,
  openChat,
  openCommandPalette,
  openPanel,
  openSettings,
  publishLiveRequests,
  releaseTranscriptEdge,
  resetTerminalPrompt,
  scrollTranscript,
  settingsSettled,
  settle,
  waitForDeclaredPlacement,
  type Surface,
} from "./support/visual-evidence";
import { openSettingsCategory, showSettingsList } from "./support/settings-navigation";
import { decideApproval } from "./support/status-surface";
import { pendingApproval, STATUS_SINCE } from "./support/visual-evidence-status";
import { openWhatsNew, WHATS_NEW_PAGES, WHATS_NEW_SINCE, showWhatsNewPage } from "./support/visual-evidence-whats-new";

let app!: AppFixture;
let page!: Page;
let seed!: VisualSeed;

function finishedTurn(): Locator {
  return page.locator(`[data-turn-id="${seed.turns.finished.id}"]`);
}

async function searchSettings(query: string): Promise<Locator> {
  await openSettings();
  await showSettingsList(page);
  const field = page.getByRole("combobox", { name: "Search settings" });
  await field.fill(query);
  return field;
}

async function leaveSettingsSearch(field: Locator): Promise<void> {
  await field.fill("");
  await leaveSettings();
}

const surfaces: Surface[] = [
  {
    name: "welcome",
    run: async (theme, size) => {
      await openChat("welcome");
      await capture("welcome", theme, size);
    },
  },
  {
    name: "sidebar",
    run: async (theme, size) => {
      await openChat("multi");
      const earlier = page.getByRole("button", { name: /^Earlier/u });
      if (await earlier.count() && await earlier.first().getAttribute("aria-expanded") === "false") {
        await earlier.first().click();
      }
      await capture("sidebar", theme, size);
    },
  },
  {
    name: "transcript-running",
    sizes: "all",
    run: async (theme, size) => {
      await openChat("running");
      await scrollTranscript("bottom");
      await capture("transcript-running", theme, size);
    },
  },
  {
    name: "transcript-finished",
    sizes: "all",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      await capture("transcript-finished", theme, size);
    },
  },
  {
    name: "transcript-finished-expanded",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      const fold = finishedTurn().locator(".turn-fold-toggle");
      const folded = await fold.count() > 0;
      if (folded) {
        await fold.click();
        await expect(fold).toHaveAttribute("aria-expanded", "true");
        await fold.evaluate((element) => element.scrollIntoView({ block: "start" }));
        releaseTranscriptEdge();
      }
      await capture("transcript-finished-expanded", theme, size);
      if (folded) {
        await fold.click();
        await expect(fold).toHaveAttribute("aria-expanded", "false");
        await scrollTranscript("bottom");
      }
    },
  },
  {
    name: "transcript-finished-hover",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      const answer = finishedTurn().locator('[data-turn-layer="final-answer"]');
      const box = (await answer.boundingBox())!;
      const bottom = Math.min(box.y + box.height, size.height - 220);
      await capture("transcript-finished-hover", theme, size, {
        pointer: { x: box.x + box.width / 2, y: bottom - 12 },
      });
    },
  },
  {
    name: "transcript-user-hover",
    run: async (theme, size) => {
      await openChat("finished");
      const request = finishedTurn().getByRole("article", { name: "Your request" });
      await request.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(200);
      const bubble = (await request.boundingBox())!;
      await capture("transcript-user-hover", theme, size, {
        pointer: { x: bubble.x + bubble.width / 2, y: bubble.y + bubble.height / 2 },
      });
    },
  },
  {
    name: "transcript-multi",
    run: async (theme, size) => {
      await openChat("multi");
      await scrollTranscript("top");
      await capture("transcript-multi", theme, size);
    },
  },
  {
    name: "transcript-failed",
    run: async (theme, size) => {
      await openChat("failed");
      if (buildHas("0.0.97")) {
        await expect(page.locator(".turn-settled-summary .turn-failure-heading > strong")).toBeVisible();
      }
      await scrollTranscript("bottom");
      await capture("transcript-failed", theme, size);
    },
  },
  {
    name: "transcript-handoff",
    run: async (theme, size) => {
      await openChat("handoff");
      await scrollTranscript("bottom");
      await capture("transcript-handoff", theme, size);
    },
  },
  {
    name: "transcript-approval",
    run: async (theme, size) => {
      await openChat("approval");
      await ensureLiveRequest("approval");
      await scrollTranscript("bottom");
      await capture("transcript-approval", theme, size);
    },
  },
  {
    name: "transcript-question",
    run: async (theme, size) => {
      await openChat("question");
      await ensureLiveRequest("question");
      await scrollTranscript("bottom");
      await capture("transcript-question", theme, size);
    },
  },
  {
    name: "composer",
    sizes: "all",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      await capture("composer", theme, size);
    },
  },
  {
    name: "composer-filled",
    run: async (theme, size) => {
      await openChat("finished");
      await app.electronApp.evaluate(({ dialog }, path) => {
        Reflect.set(dialog, "showOpenDialog", async () => ({ canceled: false, filePaths: [path], bookmarks: [] }));
      }, app.attachmentDocumentPath);
      await page.getByRole("button", { name: "Attach images, documents, or spreadsheets" }).click();
      const attachments = page.getByRole("list", { name: "Attachments" });
      await expect(attachments.getByRole("listitem")).toHaveCount(1);
      await composerInput().fill("Add a short example record to the export format doc, then link it from the README.");
      await scrollTranscript("bottom");
      await capture("composer-filled", theme, size);
      await composerInput().fill("");
      await attachments.getByRole("button", { name: /^Remove/u }).click();
      await expect(attachments).toHaveCount(0);
    },
  },
  {
    name: "composer-queued",
    run: async (theme, size) => {
      await openChat("running");
      await composerInput().fill("When this lands, also check the timeline at 760 wide.");
      await composerInput().press("Tab");
      const queue = page.getByRole("list", { name: "Queued messages" });
      await expect(queue.getByRole("listitem")).toHaveCount(1);
      await scrollTranscript("bottom");
      await capture("composer-queued", theme, size);
      await queue.getByRole("button", { name: "Remove queued message" }).click();
      await expect(queue).toHaveCount(0);
    },
  },
  {
    name: "model-chooser",
    run: async (theme, size) => {
      await openChat("finished");
      const trigger = page.getByRole("button", { name: /^Choose model\./u });
      const chooser = page.getByRole("dialog", { name: "Choose model" });
      for (let warmUp = 0; warmUp < 3; warmUp += 1) {
        await trigger.click();
        await expect(chooser.getByRole("row").first()).toBeVisible();
        await settle();
        await page.keyboard.press("Escape");
        await expect(chooser).toHaveCount(0);
      }
      await trigger.click();
      await expect(chooser.getByRole("row").first()).toBeVisible();
      await waitForDeclaredPlacement(chooser, page.locator(".model-chooser-anchor .selected-model-chip"), size);
      await capture("model-chooser", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(chooser).toHaveCount(0);
    },
  },
  {
    name: "command-palette",
    run: async (theme, size) => {
      await openChat("finished");
      const search = await openCommandPalette();
      await search.fill("export");
      await expect(page.getByRole("option").first()).toBeVisible();
      await capture("command-palette", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(search).toHaveCount(0);
    },
  },
  {
    name: "panel-changes",
    run: async (theme, size) => {
      await openChat("finished");
      const panel = await openPanel("Changes");
      const changedFile = panel.getByRole("button", { name: /Button\.tsx/u }).first();
      if (await changedFile.getAttribute("aria-expanded") !== "true") await changedFile.click();
      await expect(changedFile).not.toHaveAttribute("aria-expanded", "false");
      await expect(panel.getByText("Loading diff…")).toHaveCount(0);
      await expect(panel.getByText("data-tone={tone}", { exact: false }).first()).toBeVisible();
      await capture("panel-changes", theme, size);
      await closeWorkspaceTools(page);
    },
  },
  {
    name: "panel-files",
    run: async (theme, size) => {
      await openChat("finished");
      const panel = await openPanel("Files");
      await expect(panel.getByText("Loading…")).toHaveCount(0);
      await expect(panel.getByText("Checking Git changes…")).toHaveCount(0);
      await panel.getByRole("treeitem", { name: /^sample\.ts/u }).click();
      await expect(panel.getByText("export const ready = true;").first()).toBeVisible();
      await capture("panel-files", theme, size);
      await closeWorkspaceTools(page);
    },
  },
  {
    name: "panel-terminal",
    run: async (theme, size) => {
      await openChat("finished");
      const dock = await openTerminalDock(page);
      await resetTerminalPrompt(dock);
      await scrollTranscript("bottom");
      await capture("panel-terminal", theme, size);
      await page.locator("[data-panel-layout-controls]").getByRole("button", { name: /^Toggle terminal/u }).click();
      await expect(dock).toBeHidden();
    },
  },
  {
    name: "settings",
    run: async (theme, size) => {
      await openSettings();
      await showSettingsList(page);
      const sections = page.getByRole("navigation", { name: "Settings sections" });
      if (buildHas("0.0.97")) {
        await expect(sections.locator(".settings-index-summary").first()).toBeVisible();
      } else {
        await sections.getByRole("button").first().click();
        await settingsSettled();
      }
      await capture("settings", theme, size);
      await leaveSettings();
    },
  },
  {
    name: "settings-appearance",
    run: async (theme, size) => {
      await openSettings();
      await openSettingsCategory(page, "Appearance");
      await settingsSettled();
      await capture("settings-appearance", theme, size);
      await leaveSettings();
    },
  },
  {
    name: "settings-chats",
    run: async (theme, size) => {
      await openSettings();
      await openSettingsCategory(page, "Chats");
      await settingsSettled();
      await capture("settings-chats", theme, size);
      await leaveSettings();
    },
  },
  {
    name: "settings-search",
    run: async (theme, size) => {
      const field = await searchSettings("theme");
      await expect(page.getByRole("listbox", { name: "Matching settings" }).getByRole("option").first()).toBeVisible();
      await capture("settings-search", theme, size, { keepFocus: true });
      await leaveSettingsSearch(field);
    },
  },
  {
    name: "settings-search-empty",
    run: async (theme, size) => {
      const field = await searchSettings("zzzz");
      await expect(page.getByText("No settings match", { exact: true })).toBeVisible();
      await capture("settings-search-empty", theme, size, { keepFocus: true });
      await leaveSettingsSearch(field);
    },
  },
  {
    name: "background-tasks",
    run: async (theme, size) => {
      await openChat("running");
      await openPanel("Background tasks");
      await expect(page.getByRole("region", { name: "Background tasks" })).toBeVisible();
      await capture("background-tasks", theme, size);
      await closeWorkspaceTools(page);
    },
  },
  {
    name: "toast",
    run: async (theme, size) => {
      await openChat("approval");
      const card = pendingApproval(page);
      await ensureLiveRequest("approval");
      if (buildHas(STATUS_SINCE)) await decideApproval(card, "approve");
      else await card.getByRole("button", { name: "Approve once" }).click();
      const toast = page.locator(".status-overlay-stack [role='alert']").first();
      await expect(toast).toBeVisible();
      await capture("toast", theme, size);
      await toast.getByRole("button", { name: /^Dismiss/u }).click();
      await expect(toast).toHaveCount(0);
      await publishLiveRequests();
      await expect(card).toBeVisible();
    },
  },
  {
    name: "dialog-commit",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      await page.getByRole("group", { name: "Git actions" }).getByRole("button", { name: "Commit", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Commit changes" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("main");
      await capture("dialog-commit", theme, size, { keepFocus: true });
      await dialog.getByRole("button", { name: "Close commit dialog" }).click();
      await expect(dialog).toHaveCount(0);
    },
  },
  {
    name: "composer-menu",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      const trigger = page.getByRole("button", { name: /^Choose project access\./u });
      await trigger.click();
      const menu = page.getByRole("menu", { name: "Project access" });
      await expect(menu).toBeVisible();
      await waitForDeclaredPlacement(menu, trigger, size);
      await capture("composer-menu", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    },
  },
  {
    name: "composer-reasoning-menu",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      const trigger = page.getByRole("button", { name: /^Choose reasoning level\./u });
      await trigger.click();
      const menu = page.getByRole("menu", { name: "Reasoning level" });
      await expect(menu).toBeVisible();
      await waitForDeclaredPlacement(menu, trigger, size);
      await capture("composer-reasoning-menu", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    },
  },
  {
    name: "composer-branch-menu",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      await page.locator(".composer-checkout-branch").click();
      const menu = page.getByRole("menu", { name: "Branches" });
      await expect(menu.getByRole("menuitem").first()).toBeVisible();
      await capture("composer-branch-menu", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    },
  },
  ...WHATS_NEW_PAGES.map((pageId): Surface => ({
    name: `whats-new-${pageId}`,
    since: WHATS_NEW_SINCE,
    run: async (theme, size) => {
      await openChat("finished");
      const dialog = await openWhatsNew();
      await showWhatsNewPage(dialog, pageId);
      await capture(`whats-new-${pageId}`, theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    },
  })),
];

captureSurfaces({
  title: "captures the visual evidence set",
  surfaces,
  launch: async () => {
    const evidence = await launchVisualEvidence({ name: "visual-evidence" });
    ({ app, page, seed } = evidence);
    return evidence;
  },
});
