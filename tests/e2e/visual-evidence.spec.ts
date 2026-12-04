// @inertia-e2e-resource isolated
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";

import type { AppFixture } from "./support/app-fixture";
import { setAppearanceInPlace } from "./support/appearance";
import { openTerminalDock, closeWorkspaceTools } from "./support/workspace-tools";
import type { VisualSeed } from "./support/visual-evidence-fixture";
import {
  attachVisualFailure,
  capture,
  closeVisualEvidence,
  composerInput,
  ensureLiveRequest,
  evidenceDirectory,
  EXTRA_SIZES,
  launchVisualEvidence,
  openChat,
  openPanel,
  publishLiveRequests,
  releaseTranscriptEdge,
  resetTerminalPrompt,
  scrollTranscript,
  selectedSurfaces,
  settingsSettled,
  settle,
  setViewport,
  THEMES,
  waitForDeclaredPlacement,
  WIDE,
  type Size,
  type Theme,
} from "./support/visual-evidence";

test.skip(!evidenceDirectory, "Set INERTIA_VISUAL_EVIDENCE_DIR to capture the visual evidence set.");

let app!: AppFixture;
let page!: Page;
let seed!: VisualSeed;

function finishedTurn(): Locator {
  return page.locator(`[data-turn-id="${seed.turns.finished.id}"]`);
}

type SurfaceCapture = (theme: Theme, size: Size) => Promise<void>;

const surfaces: Array<{ name: string; sizes: "wide" | "all"; run: SurfaceCapture }> = [
  {
    name: "welcome",
    sizes: "wide",
    run: async (theme, size) => {
      await openChat("welcome");
      await capture("welcome", theme, size);
    },
  },
  {
    name: "sidebar",
    sizes: "wide",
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
    sizes: "wide",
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
    sizes: "wide",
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
    sizes: "wide",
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
    sizes: "wide",
    run: async (theme, size) => {
      await openChat("multi");
      await scrollTranscript("top");
      await capture("transcript-multi", theme, size);
    },
  },
  {
    name: "transcript-failed",
    sizes: "wide",
    run: async (theme, size) => {
      await openChat("failed");
      await scrollTranscript("bottom");
      await capture("transcript-failed", theme, size);
    },
  },
  {
    name: "transcript-handoff",
    sizes: "wide",
    run: async (theme, size) => {
      await openChat("handoff");
      await scrollTranscript("bottom");
      await capture("transcript-handoff", theme, size);
    },
  },
  {
    name: "transcript-approval",
    sizes: "wide",
    run: async (theme, size) => {
      await openChat("approval");
      await ensureLiveRequest("approval");
      await scrollTranscript("bottom");
      await capture("transcript-approval", theme, size);
    },
  },
  {
    name: "transcript-question",
    sizes: "wide",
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
    sizes: "wide",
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
    sizes: "wide",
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
    sizes: "wide",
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
    sizes: "wide",
    run: async (theme, size) => {
      await openChat("finished");
      await page.keyboard.press("Control+K");
      const search = page.getByRole("combobox", { name: "Search commands, projects, chats, and messages" });
      await expect(search).toBeFocused();
      await search.fill("export");
      await expect(page.getByRole("option").first()).toBeVisible();
      await capture("command-palette", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(search).toHaveCount(0);
    },
  },
  {
    name: "panel-changes",
    sizes: "wide",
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
    sizes: "wide",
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
    sizes: "wide",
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
    name: "settings-appearance",
    sizes: "wide",
    run: async (theme, size) => {
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Appearance", exact: true }).click();
      await settingsSettled();
      await capture("settings-appearance", theme, size);
    },
  },
  {
    name: "settings-chats",
    sizes: "wide",
    run: async (theme, size) => {
      await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Chats", exact: true }).click();
      await settingsSettled();
      await capture("settings-chats", theme, size);
      await page.getByRole("button", { name: "Workspace", exact: true }).click();
      await expect(page.getByRole("main", { name: "Settings" })).toHaveCount(0);
    },
  },
  {
    name: "background-tasks",
    sizes: "wide",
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
    sizes: "wide",
    run: async (theme, size) => {
      await openChat("approval");
      const card = page.locator('[data-agent-request-state="approval"]');
      await ensureLiveRequest("approval");
      await card.getByRole("button", { name: "Approve once" }).click();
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
    sizes: "wide",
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
    sizes: "wide",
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
];

test.beforeAll(async () => {
  const unknown = [...selectedSurfaces].filter((name) => !surfaces.some((surface) => surface.name === name));
  expect(unknown, "Unknown surfaces in INERTIA_VISUAL_EVIDENCE_SURFACES").toEqual([]);
  test.setTimeout(300_000);
  ({ app, page, seed } = await launchVisualEvidence({ name: "visual-evidence" }));
});

test.afterEach(async ({ browserName: _browserName }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;
  await attachVisualFailure(testInfo);
});

test.afterAll(async () => {
  await closeVisualEvidence();
});

test("captures the visual evidence set", async () => {
  test.setTimeout(1_800_000);
  await mkdir(evidenceDirectory!, { recursive: true });
  for (const theme of THEMES) {
    await setAppearanceInPlace(app, theme);
    for (const surface of surfaces.filter(({ name }) => selectedSurfaces.size === 0 || selectedSurfaces.has(name))) {
      for (const size of surface.sizes === "all" ? [WIDE, ...EXTRA_SIZES] : [WIDE]) {
        await test.step(`${surface.name} ${theme} ${size.width}x${size.height}`, async () => {
          releaseTranscriptEdge();
          await setViewport(size);
          await surface.run(theme, size);
        });
      }
    }
  }
  await setViewport(WIDE);
  expect(app.rendererErrors).toEqual([]);
});
