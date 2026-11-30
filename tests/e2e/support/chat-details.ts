import { expect, type Page } from "@playwright/test";

export const DOCKED_CARD_CLEARANCE = 32;

export function chatDetailsToggle(page: Page) {
  return page.getByRole("button", { name: "Toggle chat details" });
}

export async function closeChatDetails(page: Page): Promise<void> {
  const toggle = chatDetailsToggle(page);
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-pressed") === "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".chat-details-card")).toHaveCount(0);
}

export async function openDockedChatDetails(page: Page): Promise<void> {
  const toggle = chatDetailsToggle(page);
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await expect(page.locator('.chat-details-card[data-chat-details-placement="docked"]')).toBeVisible();
}

export async function dockedLaneGeometry(page: Page) {
  return await page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('.chat-details-card[data-chat-details-placement="docked"]');
    const chat = document.querySelector<HTMLElement>(".workspace-chat-column > .chat-workspace");
    const composer = chat?.querySelector<HTMLElement>(".composer-shell > .composer") ?? null;
    const turns = [...(chat?.querySelectorAll<HTMLElement>(".response-turn") ?? [])]
      .filter((turn) => turn.getBoundingClientRect().height > 0);
    if (!card || !chat || !composer) return null;
    const cardBox = card.getBoundingClientRect();
    return {
      cardLeft: cardBox.left,
      chatRight: chat.getBoundingClientRect().right,
      composerRight: composer.getBoundingClientRect().right,
      turnRights: turns.map((turn) => turn.getBoundingClientRect().right),
    };
  });
}

export async function expectDockedLaneClearsCard(page: Page): Promise<void> {
  await openDockedChatDetails(page);
  await expect.poll(async () => {
    const geometry = await dockedLaneGeometry(page);
    if (!geometry) return "missing";
    const limit = geometry.cardLeft - DOCKED_CARD_CLEARANCE + 1;
    const overlaps = [geometry.composerRight, ...geometry.turnRights].filter((right) => right > limit);
    return overlaps.length === 0 ? "clear" : `overlap ${overlaps.map(Math.round).join(",")} > ${Math.round(limit)}`;
  }).toBe("clear");
}
