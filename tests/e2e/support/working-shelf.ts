import { expect, type Page } from "@playwright/test";

export async function expandWorkingShelf(page: Page): Promise<void> {
  const toggle = page.locator(".sidebar-working-shelf").getByRole("button", { name: /^Working \d+$/u });
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}
