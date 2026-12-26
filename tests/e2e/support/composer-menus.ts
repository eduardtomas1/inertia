import { expect, type Locator } from "@playwright/test";

const COMPOSER_MENU_TRIGGERS = [
  /^(?:Branch|Checkout context differs|Detached HEAD)/u,
  /^Choose work mode/u,
  /^Choose model/u,
  /^Choose reasoning level/u,
  /^Choose response speed/u,
  /^Choose project access/u,
  /^Prompt presets/u,
  /^Scratch prompts/u,
] as const;

const EDGE_GAP = 8;

async function menuPlacement(menu: Locator, trigger: Locator, chat: Locator): Promise<{
  inside: boolean;
  lined: boolean;
  clearOfTrigger: boolean;
}> {
  const bounds = await menu.evaluate((element) => {
    const face = element.matches(".checkout-branch-portal") ? element.firstElementChild! : element;
    const { left, right, top, bottom } = face.getBoundingClientRect();
    return { left, right, top, bottom, horizontal: (element as HTMLElement).dataset.popoverHorizontal };
  });
  const anchor = (await trigger.boundingBox())!;
  const area = (await chat.boundingBox())!;
  const slack = 1;
  return {
    inside: bounds.left >= area.x + EDGE_GAP - slack
      && bounds.right <= area.x + area.width - EDGE_GAP + slack
      && bounds.top >= area.y + EDGE_GAP - slack
      && bounds.bottom <= area.y + area.height - EDGE_GAP + slack,
    lined: bounds.horizontal === "clamped"
      || (bounds.horizontal === "start"
        ? Math.abs(bounds.left - anchor.x) <= slack
        : Math.abs(bounds.right - anchor.x - anchor.width) <= slack),
    clearOfTrigger: bounds.bottom <= anchor.y || bounds.top >= anchor.y + anchor.height,
  };
}

export async function expectComposerMenusInsideChat(chat: Locator): Promise<void> {
  const page = chat.page();
  const footer = chat.getByRole("group", { name: "Composer controls" });
  const open = page.locator('[data-composer-popover-positioned="true"]:visible');
  const triggers = [
    ...COMPOSER_MENU_TRIGGERS.map((name) => footer.getByRole("button", { name })),
    footer.locator(".usage-popover-trigger"),
  ];
  for (const trigger of triggers) {
    const name = await trigger.getAttribute("aria-label");
    await trigger.click();
    await expect(open, `${name} opens one menu`).toHaveCount(1);
    await expect.poll(() => menuPlacement(open, trigger, chat), { message: `${name} stays inside its chat` })
      .toEqual({ inside: true, lined: true, clearOfTrigger: true });
    await page.keyboard.press("Escape");
    await expect(open, `${name} closes on Escape`).toHaveCount(0);
    await expect(trigger, `${name} takes focus back`).toBeFocused();
  }
}
