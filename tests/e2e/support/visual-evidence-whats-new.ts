import { expect, type Locator } from "@playwright/test";

import { openCommandPalette } from "./visual-evidence";

export const WHATS_NEW_SINCE = "0.0.97";
export const WHATS_NEW_PAGES = ["opening", "groups", "profiles", "composer", "environment", "settings", "closing"] as const;
export type WhatsNewPage = (typeof WHATS_NEW_PAGES)[number];

export async function openWhatsNew(): Promise<Locator> {
  const search = await openCommandPalette();
  await search.fill("What’s new");
  const page = search.page();
  await page.locator('[id="palette-action:whats-new"]').click();
  const dialog = page.getByRole("dialog").filter({ hasText: "What’s new in Inertia" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("navigation", { name: "Panels" }).getByRole("button")).toHaveCount(WHATS_NEW_PAGES.length);
  await expectWhatsNewPage(dialog, "opening");
  return dialog;
}

export async function expectWhatsNewPage(dialog: Locator, pageId: WhatsNewPage): Promise<void> {
  const position = WHATS_NEW_PAGES.indexOf(pageId) + 1;
  await expect(dialog.getByRole("status")).toContainText(`${position} of ${WHATS_NEW_PAGES.length}`);
  await expect(dialog.locator(`.whats-new-panel[data-panel="${pageId}"]:not(.is-leaving)`)).toBeVisible();
  await expect(dialog.locator(".whats-new-panel.is-leaving")).toHaveCount(0);
}

export async function showWhatsNewPage(dialog: Locator, pageId: WhatsNewPage): Promise<void> {
  for (const next of WHATS_NEW_PAGES.slice(1, WHATS_NEW_PAGES.indexOf(pageId) + 1)) {
    await dialog.page().keyboard.press("ArrowRight");
    await expectWhatsNewPage(dialog, next);
  }
}
