// @inertia-e2e-resource isolated
import { expect, test, type Locator, type TestInfo } from "@playwright/test";

import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { setAppearanceInPlace } from "./support/appearance";

const mac = process.platform === "darwin";
const showAllProjects = mac ? "Control+1" : "Alt+1";
const showFirstProfile = mac ? "Control+2" : "Alt+2";
const nextProfile = mac ? "Meta+Alt+ArrowRight" : "Control+Alt+ArrowRight";
const previousProfile = mac ? "Meta+Alt+ArrowLeft" : "Control+Alt+ArrowLeft";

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
  const footer = sidebar.locator(".sidebar-utility-footer");
  const chip = (name: string): Locator => row.getByRole("button", { name, exact: true });
  const destination = (name: string): Locator => footer.getByRole("button", { name, exact: true });
  return { sidebar, row, footer, chip, destination };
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
  const { sidebar, row, chip, destination } = sidebarParts();
  await expect(row).toBeVisible();
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await expect(row.getByRole("button")).toHaveCount(2);
  await expectFooterGeometry();
  const settingsAtRest = await box(destination("Settings"));
  const fixtureChat = sidebar.getByRole("button", { name: "profiles fixture, Codex, Inertia, Idle", exact: true });
  await expect(fixtureChat).toBeVisible();

  await chip("New profile").click();
  const firstEditor = page.getByRole("dialog", { name: "Edit profile Profile 1", exact: true });
  await expect(firstEditor).toBeVisible();
  await expect(chip("Profile 1")).toHaveAttribute("aria-pressed", "true");
  await expect(sidebar.getByText("No projects in Profile 1 yet", { exact: true })).toBeVisible();
  await expect(sidebar.getByText("Double-click the profile below to choose its projects.", { exact: true })).toBeVisible();
  const name = firstEditor.getByRole("textbox", { name: "Name", exact: true });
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
  await editor.getByRole("radiogroup", { name: "Colour", exact: true }).getByRole("radio", { name: "Teal", exact: true }).click();
  await editor.getByRole("checkbox", { name: "Companion", exact: true }).click();
  await expect(editor.getByRole("checkbox", { name: "Companion", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(sidebar.getByText("No work in Side work", { exact: true })).toBeVisible();
  await expect(fixtureChat).toHaveCount(0);
  await capture(info, "profile-editor-with-project");

  await page.keyboard.press("Tab");
  await expect(editor.locator(":focus")).toHaveCount(1);
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(chip("Side work")).toBeFocused();
  await expect(chip("Side work").locator('span[aria-hidden="true"]').first()).toHaveText("S");

  await chip("All projects").click();
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await expect(fixtureChat).toBeVisible();
  const pill = sidebar.locator(".profile-label-pill");
  await expect(pill).toHaveText("All projects");
  await expect(pill).toHaveCount(0);

  const inactive = await box(chip("Side work"));
  await chip("Side work").click();
  const active = await box(chip("Side work"));
  expect(active).toEqual(inactive);
  expect(await box(destination("Settings"))).toEqual(settingsAtRest);
  await expectFooterGeometry();

  await page.keyboard.press(showAllProjects);
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(showFirstProfile);
  await expect(chip("Side work")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(nextProfile);
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(previousProfile);
  await expect(chip("Side work")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(showAllProjects);

  await fixtureChat.click();
  await chip("Side work").click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
  await expect(chip("Side work")).toHaveAttribute("aria-pressed", "true");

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

test("keeps the footer in place at the narrowest sidebar and with many profiles", async ({ browserName: _browserName }, info) => {
  const page = app.page;
  await app.resizeWindow(1100, 760);
  const { sidebar, row, chip, destination } = sidebarParts();
  const handle = page.getByRole("separator", { name: "Resize project navigation" });
  await handle.focus();
  await handle.press("Home");
  await expect(handle).toHaveAttribute("aria-valuenow", "220");
  await expectFooterGeometry();
  expect(await row.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const settingsBefore = await box(destination("Settings"));

  for (let index = 0; index < 10; index += 1) {
    await chip("New profile").click();
    const editor = page.getByRole("dialog", { name: /^Edit profile Profile \d+$/u });
    await expect(editor).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();
  }
  await expect(row.getByRole("button")).toHaveCount(13);
  expect(await row.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(await box(destination("Settings"))).toEqual(settingsBefore);
  const sidebarBox = await box(sidebar);
  const rowBox = await box(row);
  expect(rowBox.x + rowBox.width).toBeLessThanOrEqual(sidebarBox.x + sidebarBox.width + 1);
  const activeChip = row.getByRole("button", { pressed: true });
  const activeBox = await box(activeChip);
  expect(activeBox.x).toBeGreaterThanOrEqual(rowBox.x - 1);
  expect(activeBox.x + activeBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
  await capture(info, "profile-chips-many-narrow");

  await page.keyboard.press(showAllProjects);
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  const firstBox = await box(chip("All projects"));
  expect(firstBox.x).toBeGreaterThanOrEqual(rowBox.x - 1);
  await expectFooterGeometry();

  await chip("Side work").dblclick();
  const editor = page.getByRole("dialog", { name: "Edit profile Side work", exact: true });
  await expect(editor).toBeVisible();
  const editorBox = await box(editor);
  expect(editorBox.x).toBeGreaterThanOrEqual(0);
  expect(editorBox.x + editorBox.width).toBeLessThanOrEqual(1100);
  await editor.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(chip("Side work")).toHaveCount(0);
  await expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
  await expect(row.getByRole("button")).toHaveCount(12);
  await app.expectNoViewportOverflow();
  expect(app.rendererErrors).toEqual([]);
});
