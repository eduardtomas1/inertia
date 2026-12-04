import { expect, type Locator } from "@playwright/test";

export async function expectCardSettingsSections(settings: Locator): Promise<void> {
  await expect(settings.getByText("Make it yours", { exact: true })).toHaveCount(0);
  await expect(settings.getByText("Keep the workspace calm, capable, and predictable.", { exact: true }))
    .toHaveCount(0);
  await expect(settings.getByText("Personalize your workspace", { exact: true })).toHaveCount(0);
  await expect(settings.locator(".settings-navigation-heading")).toHaveCount(0);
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
  await expectSettingsBreadcrumb(settings);
}

export async function expectSettingsBreadcrumb(settings: Locator): Promise<void> {
  await expect(settings.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
  const breadcrumb = settings.locator(".settings-breadcrumb-bar .settings-breadcrumb");
  await expect(breadcrumb).toBeVisible();
  await expect(breadcrumb.locator(".settings-breadcrumb-root")).toHaveText("Settings");
  await expect(breadcrumb.locator(".settings-breadcrumb-separator")).toHaveAttribute("aria-hidden", "true");
  const current = await settings.getByRole("navigation", { name: "Settings sections" })
    .locator("button[aria-current='page']").textContent();
  await expect(breadcrumb.getByRole("heading", { level: 2 })).toHaveText(current ?? "");
  await expect(settings.locator(".settings-content .settings-page-title")).toHaveCount(0);
  const bar = await settings.locator(".settings-breadcrumb-bar").evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const content = element.parentElement!.querySelector(".settings-content")!.getBoundingClientRect();
    return { height: bounds.height, border: Number.parseFloat(getComputedStyle(element).borderBottomWidth), above: bounds.bottom <= content.top + 0.5 };
  });
  expect(bar.height).toBeGreaterThanOrEqual(40);
  expect(bar.border).toBe(1);
  expect(bar.above).toBe(true);
  const navigation = settings.getByRole("navigation", { name: "Settings sections" });
  for (const label of ["Agents", "Code", "Connections"]) {
    await expect(navigation.getByRole("group", { name: label, exact: true })).toHaveCount(1);
  }
}

export async function expectBorderlessSettingsRows(settings: Locator): Promise<void> {
  const rows = settings.locator(".settings-rows:not(.working-indicator-switches)");
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) await expect(row).toHaveCSS("border-top-width", "0px");
}
