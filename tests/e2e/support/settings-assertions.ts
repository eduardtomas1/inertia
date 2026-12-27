import { expect, type Locator } from "@playwright/test";

export async function expectCardSettingsSections(settings: Locator): Promise<void> {
  await expect(settings.getByText("Make it yours", { exact: true })).toHaveCount(0);
  await expect(settings.getByText("Keep the workspace calm, capable, and predictable.", { exact: true }))
    .toHaveCount(0);
  await expect(settings.getByText("Personalize your workspace", { exact: true })).toHaveCount(0);
  const cards = settings.locator(".settings-card");
  expect(await cards.count()).toBeGreaterThan(0);
  for (const card of await cards.all()) {
    await expect(card).toBeVisible();
    const style = await card.evaluate((element) => {
      const computed = getComputedStyle(element);
      return {
        spacing: Number.parseFloat(computed.marginBottom),
        border: Number.parseFloat(computed.borderTopWidth),
        background: computed.backgroundColor,
        radius: computed.borderTopLeftRadius,
        overflow: computed.overflow,
      };
    });
    expect(style.spacing).toBeGreaterThan(0);
    expect(style.border).toBe(1);
    expect(style.background).not.toBe("rgba(0, 0, 0, 0)");
    expect(style.radius).toBe("12px");
    expect(style.overflow).toBe("visible");
  }
  await expectSettingsPageHeader(settings);
}

export async function expectSettingsPageHeader(settings: Locator): Promise<void> {
  await expect(settings.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
  await expect(settings.getByRole("navigation", { name: "Settings sections" })).toHaveCount(0);
  const header = settings.locator(".settings-page-header");
  await expect(header).toBeVisible();
  await expect(header.getByRole("button", { name: "Back to Settings", exact: true })).toHaveText("Settings");
  await expect(header.getByRole("heading", { level: 2 })).toHaveCount(1);
  await expect(settings.locator(".settings-content .settings-page-title")).toHaveCount(0);
  const geometry = await header.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const content = element.parentElement!.querySelector(".settings-content")!;
    const style = getComputedStyle(element);
    return {
      height: bounds.height,
      border: Number.parseFloat(style.borderBottomWidth),
      above: bounds.bottom <= content.getBoundingClientRect().top + 0.5,
      columnStart: bounds.left + Number.parseFloat(style.paddingLeft),
      cardStart: content.querySelector(".settings-card")!.getBoundingClientRect().left,
    };
  });
  expect(geometry.height).toBeGreaterThanOrEqual(40);
  expect(geometry.border).toBe(0);
  expect(geometry.above).toBe(true);
  expect(Math.abs(geometry.columnStart - geometry.cardStart)).toBeLessThan(1);
}

export async function expectBorderlessSettingsRows(settings: Locator): Promise<void> {
  const rows = settings.locator(".settings-rows:not(.working-indicator-switches)");
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) await expect(row).toHaveCSS("border-top-width", "0px");
}
