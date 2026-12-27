import { expect, type Locator } from "@playwright/test";

const RUN_MENU_TRIGGERS = [/^Choose work mode/u, /^Choose project access/u, /^Choose model/u] as const;
const FOLDING_MENU_TRIGGERS = [
  { name: /^Choose reasoning level/u, item: /^Reasoning\b/u },
  { name: /^Choose response speed/u, item: /^Response speed\b/u },
] as const;
const TOOL_MENU_TRIGGERS = [/^Prompt presets/u, /^Scratch prompts/u] as const;

const EDGE_GAP = 8;
const BRANCH_MENU_GAP = 12;
const TRIGGER_GAP = 4;
const SLACK = 1;

async function menuPlacement(menu: Locator, trigger: Locator, chat: Locator): Promise<{
  inside: boolean;
  lined: boolean;
  clearOfTrigger: boolean;
}> {
  const bounds = await menu.evaluate((element: HTMLElement) => {
    const surface = element.matches(".composer-more-layer")
      ? element.querySelector(":scope > .composer-more-popover")!
      : element;
    const { left, right, top, bottom } = surface.getBoundingClientRect();
    return { left, right, top, bottom, horizontal: element.dataset.popoverHorizontal };
  });
  const anchor = (await trigger.boundingBox())!;
  const area = (await chat.boundingBox())!;
  return {
    inside: bounds.left >= area.x + EDGE_GAP - SLACK
      && bounds.right <= area.x + area.width - EDGE_GAP + SLACK
      && bounds.top >= area.y + EDGE_GAP - SLACK
      && bounds.bottom <= area.y + area.height - EDGE_GAP + SLACK,
    lined: bounds.horizontal === "clamped"
      || (bounds.horizontal === "start"
        ? Math.abs(bounds.left - anchor.x) <= SLACK
        : Math.abs(bounds.right - anchor.x - anchor.width) <= SLACK),
    clearOfTrigger: bounds.bottom <= anchor.y || bounds.top >= anchor.y + anchor.height,
  };
}

async function expectMenuInsideChat(chat: Locator, trigger: Locator, check?: () => Promise<void>): Promise<void> {
  const page = chat.page();
  const open = page.locator('[data-composer-popover-positioned="true"]:visible');
  const name = await trigger.getAttribute("aria-label");
  await trigger.click();
  await expect(open, `${name} opens one menu`).toHaveCount(1);
  await expect.poll(() => menuPlacement(open, trigger, chat), { message: `${name} stays inside its chat` })
    .toEqual({ inside: true, lined: true, clearOfTrigger: true });
  await check?.();
  await page.keyboard.press("Escape");
  await expect(open, `${name} closes on Escape`).toHaveCount(0);
  await expect(trigger, `${name} takes focus back`).toBeFocused();
}

async function expectBranchMenuAboveChip(chat: Locator): Promise<void> {
  const page = chat.page();
  const trigger = chat.locator("button.composer-checkout-branch");
  const menu = page.getByRole("menu", { name: "Branches" });
  await expect(trigger).toBeVisible();
  await trigger.click();
  await expect(menu).toBeVisible();
  await expect.poll(async () => {
    const anchor = (await trigger.boundingBox())!;
    const area = (await chat.boundingBox())!;
    const bounds = await page.locator(".checkout-branch-portal > .header-popover").evaluate((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    });
    return {
      insideChat: bounds.left >= area.x + BRANCH_MENU_GAP - SLACK
        && bounds.right <= area.x + area.width - BRANCH_MENU_GAP + SLACK
        && bounds.top >= 0,
      aboveChip: Math.abs(anchor.y - TRIGGER_GAP - bounds.bottom) <= SLACK,
    };
  }, { message: "the branch menu opens above its chip, inside its chat" }).toEqual({ insideChat: true, aboveChip: true });
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
}

async function setComposerTools(chat: Locator, open: boolean): Promise<void> {
  const toggle = chat.getByRole("button", { name: "More tools", exact: true });
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-expanded") !== String(open)) await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", String(open));
  await chat.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

export async function expectComposerMenusInsideChat(chat: Locator): Promise<void> {
  const controls = chat.getByRole("group", { name: "Composer controls" });
  await setComposerTools(chat, false);
  await expectBranchMenuAboveChip(chat);
  for (const name of RUN_MENU_TRIGGERS) await expectMenuInsideChat(chat, controls.getByRole("button", { name }));
  const folded: RegExp[] = [];
  for (const { name, item } of FOLDING_MENU_TRIGGERS) {
    const trigger = controls.getByRole("button", { name });
    if (await trigger.isVisible()) await expectMenuInsideChat(chat, trigger);
    else folded.push(item);
  }
  if (folded.length > 0) {
    await expectMenuInsideChat(chat, controls.getByRole("button", { name: "More composer options" }), async () => {
      const menu = chat.getByRole("menu", { name: "More composer options" });
      for (const item of folded) await expect(menu.getByRole("menuitem", { name: item })).toBeEnabled();
    });
  }
  await expectMenuInsideChat(chat, controls.locator(".usage-popover-trigger"));
  await setComposerTools(chat, true);
  for (const name of TOOL_MENU_TRIGGERS) await expectMenuInsideChat(chat, controls.getByRole("button", { name }));
}
