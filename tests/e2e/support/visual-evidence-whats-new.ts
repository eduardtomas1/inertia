import { expect, type Locator, type Page } from "@playwright/test";

import { buildHas, openCommandPalette } from "./visual-evidence";

export const WHATS_NEW_SINCE = "0.0.97";
const WORKFLOWS_SINCE = "0.0.98";
const previous = ["sidebar", "groups", "profiles", "status", "environment", "settings"] as const;
const current = ["watcher", "brief", "reviews", "follow", "worktree", "dictation", "computer-use", "mascot"] as const;
type WhatsNewPage = "opening" | "closing" | (typeof previous)[number] | (typeof current)[number];
const previousPages: readonly WhatsNewPage[] = ["opening", ...previous, "closing"];
export const WHATS_NEW_PAGES: readonly WhatsNewPage[] = buildHas(WORKFLOWS_SINCE)
  ? ["opening", ...current, "closing"]
  : previousPages;
export const WHATS_NEW_SURFACES = [
  ...previousPages.map((pageId) => ({ pageId, since: WHATS_NEW_SINCE })),
  ...current.map((pageId) => ({ pageId, since: WORKFLOWS_SINCE })),
];

export function whatsNewDialog(page: Page): Locator {
  return page.getByRole("dialog").filter({ hasText: "What’s new in Inertia" });
}

export async function openWhatsNew(page: Page): Promise<Locator> {
  const search = await openCommandPalette();
  await search.fill("What’s new");
  await page.locator('[id="palette-action:whats-new"]').click();
  const dialog = whatsNewDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("navigation", { name: "Panels" }).getByRole("button")).toHaveCount(WHATS_NEW_PAGES.length);
  await expectWhatsNewPage(dialog, "opening");
  return dialog;
}

export async function expectWhatsNewPage(dialog: Locator, pageId: WhatsNewPage): Promise<void> {
  const pages = WHATS_NEW_PAGES.includes(pageId) ? WHATS_NEW_PAGES : previousPages;
  const position = pages.indexOf(pageId) + 1;
  await expect(dialog.getByRole("status")).toContainText(`${position} of ${pages.length}`);
  await expect(dialog.locator(`.whats-new-panel[data-panel="${pageId}"]:not(.is-leaving)`)).toBeVisible();
  await expect(dialog.locator(".whats-new-panel.is-leaving")).toHaveCount(0);
}

export async function showWhatsNewPage(dialog: Locator, pageId: WhatsNewPage): Promise<void> {
  if (!WHATS_NEW_PAGES.includes(pageId)) {
    await dialog.getByRole("list", { name: "Previous release 0.0.97" }).getByRole("button")
      .nth(previousPages.indexOf(pageId) - 1).click();
  } else if (pageId !== "opening") {
    await dialog.getByRole("navigation", { name: "Panels" }).getByRole("button")
      .nth(WHATS_NEW_PAGES.indexOf(pageId)).click();
  }
  await expectWhatsNewPage(dialog, pageId);
}
