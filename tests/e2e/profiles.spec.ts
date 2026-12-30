// @inertia-e2e-resource isolated
import { expect, test, type Locator, type TestInfo } from "@playwright/test";

import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { setAppearanceInPlace } from "./support/appearance";

const mac = process.platform === "darwin";
const stepModifiers = mac ? "Meta+Alt" : process.platform === "win32" ? "Control+Alt" : "Alt";
const SHOW_ALL_PROJECTS_KEYS = mac ? "Control+1" : "Alt+1";
const SHOW_FIRST_PROFILE_KEYS = mac ? "Control+2" : "Alt+2";
const NEXT_PROFILE_KEYS = `${stepModifiers}+ArrowRight`;
const PREVIOUS_PROFILE_KEYS = `${stepModifiers}+ArrowLeft`;
const SEARCH_EVERYTHING_KEYS = mac ? "Meta+k" : "Control+k";

let app!: AppFixture;

test.beforeAll(async () => {
  app = await createAppFixture({ name: "profiles", initialState: "conversation", seedSecondProject: true });
});

test.afterAll(async () => {
  await app.close();
});

interface Box { x: number; y: number; width: number; height: number }

async function box(locator: Locator): Promise<Box> {
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  return bounds!;
}

function expectWithinPixel(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1);
}

async function capture(info: TestInfo, name: string): Promise<void> {
  const path = info.outputPath(`${name}.png`);
  await app.page.screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

function sidebarParts() {
  const sidebar = app.page.getByRole("complementary", { name: "Project navigation", exact: true });
  const row = sidebar.getByRole("toolbar", { name: "Profiles", exact: true });
  const chips = row.locator(".sidebar-profile-chips");
  const footer = sidebar.locator(".sidebar-utility-footer");
  const chip = (name: string): Locator => row.getByRole("button", { name, exact: true });
  const destination = (name: string): Locator => footer.getByRole("button", { name, exact: true });
  const chat = (title: string, project: string): Locator => (
    sidebar.getByRole("button", { name: new RegExp(`^${title}, Codex, ${project}, `, "u") })
  );
  return { sidebar, row, chips, footer, chip, destination, chat };
}

async function recordLabelPills(sidebar: Locator): Promise<() => Promise<string[]>> {
  const shown = await sidebar.evaluateHandle((element) => {
    const texts: string[] = [];
    new MutationObserver(() => {
      const text = element.querySelector(".profile-label-pill")?.textContent;
      if (text && texts.at(-1) !== text) texts.push(text);
    }).observe(element, { childList: true, subtree: true });
    return texts;
  });
  return () => shown.jsonValue();
}

async function expectFooterGeometry(): Promise<void> {
  const { sidebar, row, footer, chip, destination } = sidebarParts();
  const [sidebarBox, rowBox, footerBox, settings, tasks, schedules, library, all, add] = await Promise.all([
    box(sidebar), box(row), box(footer), box(destination("Settings")), box(destination("Tasks")),
    box(destination("Schedules")), box(destination("Library")), box(chip("All projects")), box(chip("New profile")),
  ]);
  for (const destinationBox of [tasks, schedules, library]) {
    expectWithinPixel(destinationBox.y, settings.y);
    expectWithinPixel(destinationBox.height, settings.height);
  }
  expectWithinPixel(tasks.x, settings.x + settings.width + 2);
  expectWithinPixel(schedules.x, tasks.x + tasks.width + 2);
  expectWithinPixel(library.x, schedules.x + schedules.width + 2);
  expect(rowBox.y).toBeGreaterThanOrEqual(footerBox.y);
  expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(settings.y + 1);
  expect(rowBox.x).toBeGreaterThanOrEqual(sidebarBox.x);
  expect(rowBox.x + rowBox.width).toBeLessThanOrEqual(sidebarBox.x + sidebarBox.width + 1);
  expectWithinPixel(all.x, settings.x);
  expectWithinPixel(all.width, 24);
  expectWithinPixel(all.height, 24);
  expectWithinPixel(add.width, 24);
  expectWithinPixel(add.height, 24);
  expectWithinPixel((settings.y + settings.height / 2) - (all.y + all.height / 2), 18 + settings.height / 2);
}

test("creates, edits and switches profiles from the sidebar footer", async ({ browserName: _browserName }, info) => {
  const page = app.page;
  await app.resizeWindow(1280, 860);
  const { sidebar, row, chip, destination, chat } = sidebarParts();
  await expect(row).toBeVisible();
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await expect(row.getByRole("button")).toHaveCount(2);
  await expectFooterGeometry();
  const settingsAtRest = await box(destination("Settings"));
  const fixtureChat = chat("profiles fixture", "Inertia");
  const companionChat = chat("profiles companion", "Companion");
  await expect(fixtureChat).toBeVisible();
  await expect(companionChat).toBeVisible();

  await chip("New profile").click();
  const firstEditor = page.getByRole("dialog", { name: "Edit profile Profile 1", exact: true });
  await expect(firstEditor).toBeVisible();
  await expect(firstEditor).toHaveAttribute("aria-modal", "true");
  await expect(chip("Profile 1")).toHaveAttribute("aria-pressed", "true");
  await expect(sidebar.getByText("No projects in Profile 1", { exact: true })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "Choose projects", exact: true })).toHaveCount(0);
  await expect(fixtureChat).toHaveCount(0);
  await expect(companionChat).toHaveCount(0);
  const name = firstEditor.getByRole("textbox", { name: "Profile name", exact: true });
  await expect(name).toBeFocused();
  await capture(info, "profile-empty-with-editor");

  await name.fill("Side work");
  await name.press("Enter");
  const editor = page.getByRole("dialog", { name: "Edit profile Side work", exact: true });
  await expect(editor).toBeVisible();
  const editorBox = await box(editor);
  const chipBox = await box(chip("Side work"));
  expectWithinPixel(editorBox.width, 256);
  expect(editorBox.y + editorBox.height).toBeLessThanOrEqual(chipBox.y);
  const colours = editor.getByRole("radiogroup", { name: "Profile colour", exact: true });
  await expect(colours.getByRole("radio")).toHaveCount(8);
  await colours.getByRole("radio", { name: "Teal", exact: true }).click();
  await expect(colours.getByRole("radio", { name: "Teal", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(colours.getByRole("radio", { checked: true })).toHaveCount(1);
  await expect(colours.locator("svg")).toHaveCount(1);
  const fills = await colours.locator(".project-swatch-fill").evaluateAll((swatches) => (
    swatches.map((swatch) => getComputedStyle(swatch).backgroundColor)
  ));
  expect(new Set(fills).size).toBe(8);
  expect(fills).not.toContain("rgba(0, 0, 0, 0)");
  await editor.getByRole("checkbox", { name: "Companion", exact: true }).click();
  await expect(editor.getByRole("checkbox", { name: "Companion", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(editor.getByRole("checkbox", { name: "Inertia", exact: true })).toHaveAttribute("aria-checked", "false");
  await expect(companionChat).toBeVisible();
  await expect(fixtureChat).toHaveCount(0);
  await capture(info, "profile-editor-with-project");

  await page.keyboard.press("Tab");
  await expect(editor.locator(":focus")).toHaveCount(1);
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(chip("Side work")).toBeFocused();
  await expect(chip("Side work").locator('span[aria-hidden="true"]').first()).toHaveText("S");

  await page.keyboard.press("Shift+F10");
  await expect(editor).toBeVisible();
  const rename = editor.getByRole("textbox", { name: "Profile name", exact: true });
  await expect(rename).toBeFocused();
  await rename.fill("Side projects");
  await page.keyboard.press(NEXT_PROFILE_KEYS);
  await page.keyboard.press(SHOW_ALL_PROJECTS_KEYS);
  await page.keyboard.press(SEARCH_EVERYTHING_KEYS);
  await expect(editor).toBeVisible();
  await expect(rename).toHaveValue("Side projects");
  await expect(chip("Side work")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".palette-backdrop")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(chip("Side work")).toBeFocused();
  await expect(chip("Side projects")).toHaveCount(0);

  const pill = sidebar.locator(".profile-label-pill");
  await expect(pill).toHaveCount(0);
  const labelPills = await recordLabelPills(sidebar);
  await chip("All projects").click();
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(labelPills).toEqual(["All projects"]);
  await expect(pill).toHaveCount(0);
  await expect(fixtureChat).toBeVisible();
  await expect(companionChat).toBeVisible();

  const inactive = await box(chip("Side work"));
  await chip("Side work").click();
  const active = await box(chip("Side work"));
  expect(active).toEqual(inactive);
  expect(await box(destination("Settings"))).toEqual(settingsAtRest);
  await expectFooterGeometry();

  await page.keyboard.press(SHOW_ALL_PROJECTS_KEYS);
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(SHOW_FIRST_PROFILE_KEYS);
  await expect(chip("Side work")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(NEXT_PROFILE_KEYS);
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(PREVIOUS_PROFILE_KEYS);
  await expect(chip("Side work")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(SHOW_ALL_PROJECTS_KEYS);
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");

  await fixtureChat.click();
  await chip("Side work").click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
  await expect(chip("Side work")).toHaveAttribute("aria-pressed", "true");
  await expect(companionChat).toBeVisible();
  await expect(fixtureChat).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByRole("heading", { name: "What should we build in Companion?", exact: true })).toBeVisible();
  await expect(chip("Side work")).toHaveAttribute("aria-pressed", "true");
  await expect(fixtureChat).toHaveCount(0);

  if (mac) {
    await sidebar.locator(".project-list").hover();
    await page.mouse.wheel(80, 0);
    await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
    await page.mouse.wheel(0, 200);
    await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  }

  for (const theme of ["dark", "light"] as const) {
    await setAppearanceInPlace(app, theme);
    await page.mouse.move(0, 0);
    await capture(info, `profile-chips-${theme}`);
  }
  await app.expectNoViewportOverflow();
  expect(app.rendererErrors).toEqual([]);
});

test("keeps the footer in place at the narrowest sidebar and every profile within reach", async ({ browserName: _browserName }, info) => {
  const page = app.page;
  await app.resizeWindow(1100, 760);
  const { sidebar, row, chips, chip, destination } = sidebarParts();
  const handle = page.getByRole("separator", { name: "Resize project navigation" });
  await handle.focus();
  await handle.press("Home");
  await expect(handle).toHaveAttribute("aria-valuenow", "220");
  await expectFooterGeometry();
  expect(await chips.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const settingsBefore = await box(destination("Settings"));
  const buttonsBefore = await row.getByRole("button").count();

  const created: string[] = [];
  for (let index = 0; index < 10; index += 1) {
    await chip("New profile").click();
    const editor = page.getByRole("dialog", { name: /^Edit profile Profile \d+$/u });
    await expect(editor).toBeVisible();
    created.push((await editor.getAttribute("aria-label") ?? "").replace("Edit profile ", ""));
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();
  }
  expect(new Set(created).size).toBe(10);
  const lastName = created.at(-1)!;
  await expect(row.getByRole("button")).toHaveCount(buttonsBefore + 10);
  await expect(chip(lastName)).toHaveAttribute("aria-pressed", "true");
  await expect(chip(lastName)).toBeFocused();
  expect(await chips.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(await box(destination("Settings"))).toEqual(settingsBefore);
  const sidebarBox = await box(sidebar);
  const rowBox = await box(row);
  expect(rowBox.x + rowBox.width).toBeLessThanOrEqual(sidebarBox.x + sidebarBox.width + 1);
  const addBox = await box(chip("New profile"));
  expect(addBox.x + addBox.width).toBeLessThanOrEqual(sidebarBox.x + sidebarBox.width);
  const activeBox = await box(chip(lastName));
  expect(activeBox.x).toBeGreaterThanOrEqual(rowBox.x - 1);
  expect(activeBox.x + activeBox.width).toBeLessThanOrEqual(addBox.x);
  await capture(info, "profile-chips-many-narrow");

  await page.keyboard.press(SHOW_ALL_PROJECTS_KEYS);
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await expect(chip("All projects")).toBeInViewport({ ratio: 1 });
  await expectFooterGeometry();

  await page.keyboard.press("End");
  await expect(chip("New profile")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(chip(lastName)).toBeFocused();
  await expect(chip(lastName)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Home");
  await expect(chip("All projects")).toBeFocused();
  await expect(chip("All projects")).toBeInViewport({ ratio: 1 });

  await chips.hover();
  await page.mouse.wheel(0, 2000);
  await expect(chip(lastName)).toBeInViewport({ ratio: 1 });
  await expect(chip("New profile")).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, -2000);
  await expect(chip("All projects")).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, 2000);

  await chip(lastName).dblclick();
  const editor = page.getByRole("dialog", { name: `Edit profile ${lastName}`, exact: true });
  await expect(editor).toBeVisible();
  const editorBox = await box(editor);
  expect(editorBox.x).toBeGreaterThanOrEqual(0);
  expect(editorBox.x + editorBox.width).toBeLessThanOrEqual(1100);
  await editor.getByRole("button", { name: "Delete…", exact: true }).click();
  const confirm = editor.getByRole("group", { name: `Confirm deleting ${lastName}`, exact: true });
  await expect(confirm.getByText("Delete profile?", { exact: true })).toBeVisible();
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await capture(info, "profile-delete-confirmation");
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "Delete…", exact: true })).toBeFocused();
  await expect(chip(lastName)).toBeVisible();
  await page.keyboard.press("Enter");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(chip(lastName)).toHaveCount(0);
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await expect(chip("All projects")).toBeFocused();
  await expect(chip("All projects")).toBeInViewport({ ratio: 1 });
  await expect(row.getByRole("button")).toHaveCount(buttonsBefore + 9);
  await app.expectNoViewportOverflow();
  expect(app.rendererErrors).toEqual([]);
});
