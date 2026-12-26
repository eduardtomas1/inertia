import type { Locator, Page } from "@playwright/test";

type SettingsScope = Pick<Page, "getByRole">;

export function settingsCategory(scope: SettingsScope, label: string): Locator {
  const name = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:,|$)`, "u");
  return scope.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name });
}

export function settingsCategoryTitle(scope: SettingsScope, label: string): Locator {
  return scope.getByRole("main", { name: "Settings", exact: true }).getByRole("heading", { level: 2, name: label, exact: true });
}

export async function showSettingsList(scope: SettingsScope): Promise<void> {
  const list = scope.getByRole("navigation", { name: "Settings sections" });
  const back = scope.getByRole("button", { name: "Back to Settings", exact: true });
  const search = scope.getByRole("combobox", { name: "Search settings" });
  await list.or(back).or(search).first().waitFor();
  if (await back.isVisible()) await back.click();
  await list.or(search).first().waitFor();
  if (await search.isVisible() && await search.inputValue() !== "") await search.fill("");
  await list.waitFor();
}

export async function openSettingsCategory(scope: SettingsScope, label: string): Promise<void> {
  await showSettingsList(scope);
  await settingsCategory(scope, label).click();
  await settingsCategoryTitle(scope, label).waitFor();
}
