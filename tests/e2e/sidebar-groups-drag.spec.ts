// @inertia-e2e-resource primary-display
import { expect, test, type Locator } from "@playwright/test";
import Database from "better-sqlite3";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { createAppFixture, type AppFixture } from "./support/app-fixture";

let app!: AppFixture;
let page!: AppFixture["page"];

const group = { id: "group-launch", name: "Launch" };
const firstTitle = "Plan the launch";
const secondTitle = "Write the announcement";
const looseTitle = "Collect the feedback";
const unreadTitle = "Answer the reviewers";
const seededTitle = "sidebar-groups-drag fixture";

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "sidebar-groups-drag",
    initialState: "conversation",
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(
        join(testDirectory, "data", "inertia.sqlite"),
        workspaceDirectory,
        { recoverInterruptedRuns: false },
      );
      const seeded = store.snapshot().conversations.find(({ title }) => title === seededTitle);
      if (!seeded) throw new Error("Expected the seeded chat.");
      const first = store.createConversation(seeded.projectId, firstTitle, { activate: false });
      const second = store.createConversation(seeded.projectId, secondTitle, { activate: false });
      store.createConversation(seeded.projectId, looseTitle, { activate: false });
      const unread = store.createConversation(seeded.projectId, unreadTitle, { activate: false });
      store.markConversationUnread(unread.id);
      store.conversationGroups.set({ conversationId: first.id, group });
      store.conversationGroups.set({ conversationId: second.id, group });
      store.selectConversation(seeded.id);
      store.close();
    },
  });
  page = app.page;
});

test.afterAll(async () => {
  await app?.close();
});

test("drags chats into, within and out of a sidebar group", async () => {
  await app.resizeWindow(1280, 860);
  await page.keyboard.press("Escape");

  const sidebar = page.getByRole("complementary", { name: "Project navigation", exact: true });
  const list = sidebar.getByRole("list", { name: "Work", exact: true });
  const row = (title: string): Locator => list
    .locator(".activity-thread-select")
    .filter({ hasText: title });
  const heading = (count: number): Locator => list.getByRole("button", {
    name: new RegExp(`^Launch, group of ${count} chats?`, "u"),
  });
  const gap = list.locator("[data-work-drag-gap]");
  const lift = sidebar.locator(".work-drag-lift");
  const box = async (locator: Locator) => {
    const bounds = await locator.boundingBox();
    if (!bounds) throw new Error("Expected a visible element.");
    return bounds;
  };
  const middle = async (locator: Locator): Promise<number> => {
    const bounds = await box(locator);
    return bounds.y + bounds.height / 2;
  };
  const settled = async (): Promise<void> => {
    await expect.poll(() => list.evaluate((node) => node.getAnimations({ subtree: true }).filter((animation) => (
      animation.playState !== "finished" && Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))
    )).length)).toBe(0);
  };
  const pickUp = async (source: Locator): Promise<{ x: number; y: number }> => {
    const start = await box(source);
    const x = start.x + start.width / 2;
    const y = start.y + start.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 10, { steps: 3 });
    return { x, y };
  };
  const groupedTitles = async (): Promise<string[]> => list
    .locator(".work-group-member .activity-thread-title")
    .allTextContents();
  const storedTitles = (): string[] => {
    const database = new Database(join(app.testDirectory, "data", "inertia.sqlite"), { readonly: true, fileMustExist: true });
    try {
      return database
        .prepare("SELECT title FROM conversations WHERE group_id = ? ORDER BY group_order")
        .pluck()
        .all(group.id) as string[];
    } finally {
      database.close();
    }
  };
  const committed = async (titles: string[]): Promise<void> => {
    await expect(lift).toHaveCount(0);
    await expect(gap).toHaveCount(0);
    await expect.poll(storedTitles).toEqual(titles);
    await expect(list).not.toHaveAttribute("data-group-write", "pending");
    expect(await groupedTitles()).toEqual(titles);
    await settled();
  };

  await expect(heading(2)).toBeVisible();
  await expect(heading(2)).toHaveAttribute("aria-expanded", "true");
  expect(await groupedTitles()).toEqual([firstTitle, secondTitle]);
  await settled();
  expect((await box(heading(2))).y).toBeLessThan((await box(row(firstTitle))).y);
  expect((await box(row(secondTitle))).y).toBeLessThan((await box(row(looseTitle))).y);
  const memberIndent = (await box(row(firstTitle))).x - (await box(row(looseTitle))).x;
  expect(memberIndent).toBeGreaterThan(12);
  expect((await box(row(firstTitle))).height).toBeCloseTo((await box(row(looseTitle))).height, 0);

  const groupHeading = list.locator(".work-group-heading");
  const name = groupHeading.locator(".work-group-name");
  const menuButton = groupHeading.getByRole("button", { name: "Group actions for Launch" });
  const restingName = await box(name);
  const restingHeading = await box(groupHeading);
  await expect(menuButton).toBeVisible();
  await groupHeading.hover();
  expect(await box(name)).toEqual(restingName);
  expect(await box(groupHeading)).toEqual(restingHeading);

  const from = await pickUp(row(looseTitle));
  const secondTop = (await box(row(secondTitle))).y;
  await page.mouse.move(from.x, secondTop + 8, { steps: 10 });
  await expect(gap).toHaveCount(1);
  await expect(lift).toBeVisible();
  await expect(lift.locator(".work-drag-lift-row")).toHaveClass(/is-member/u);
  await expect(page.locator(".chat-drag-chip")).toHaveCount(0);
  await expect(heading(2)).toBeVisible();
  await expect.poll(async () => {
    const slot = await middle(gap);
    return slot > await middle(row(firstTitle)) && slot < await middle(row(secondTitle));
  }).toBe(true);
  const lifted = await box(lift);
  expect(Math.abs(lifted.y + lifted.height / 2 - (secondTop + 8))).toBeLessThan(lifted.height);
  await expect(sidebar).toHaveClass(/is-chat-dragging/u);
  await expect(page.locator(".thread-hover-preview")).toHaveCount(0);
  await expect(list.locator(".thread-inline-actions:visible")).toHaveCount(0);
  await page.mouse.up();
  await expect(sidebar).not.toHaveClass(/is-chat-dragging/u);

  await committed([firstTitle, looseTitle, secondTitle]);
  await expect(heading(3)).toBeVisible();

  await pickUp(row(firstTitle));
  const lastBottom = await box(row(secondTitle));
  await page.mouse.move(from.x, lastBottom.y + lastBottom.height - 6, { steps: 10 });
  await expect.poll(async () => await middle(gap) > await middle(row(secondTitle))).toBe(true);
  await page.mouse.up();
  await committed([looseTitle, secondTitle, firstTitle]);

  await pickUp(row(secondTitle));
  await page.mouse.move(from.x, (await middle(row(firstTitle))) - 4, { steps: 8 });
  await expect(gap).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(lift).toHaveCount(0);
  await expect(gap).toHaveCount(0);
  await page.mouse.up();
  await committed([looseTitle, secondTitle, firstTitle]);

  await pickUp(row(looseTitle));
  const outside = await box(row(seededTitle));
  await page.mouse.move(from.x, outside.y + outside.height / 2, { steps: 12 });
  await expect(heading(3)).toBeVisible();
  await expect(lift.locator(".work-drag-lift-row")).not.toHaveClass(/is-member/u);
  await page.mouse.up();
  await committed([secondTitle, firstTitle]);
  expect((await box(row(firstTitle))).x - (await box(row(looseTitle))).x).toBeCloseTo(memberIndent, 0);

  await heading(2).click();
  await expect(heading(2)).toHaveAttribute("aria-expanded", "false");
  await expect(row(firstTitle)).toHaveCount(0);

  await page.reload();
  await expect(heading(2)).toHaveAttribute("aria-expanded", "false");
  await heading(2).click();
  await expect.poll(groupedTitles).toEqual([secondTitle, firstTitle]);
  await expect(row(looseTitle)).toBeVisible();

  await heading(2).click();
  await expect(row(firstTitle)).toHaveCount(0);
  const sections = list.locator("[data-work-section-heading]");
  const sectionIds = async (): Promise<(string | undefined)[]> => sections.evaluateAll((nodes) => (
    nodes.map((node) => (node as HTMLElement).dataset.workSectionHeading)
  ));
  await expect.poll(sectionIds).toEqual(["needs-you", "idle"]);
  await settled();
  const foldedAt = await box(groupHeading);
  const placeAt = await box(row(unreadTitle));
  await pickUp(row(unreadTitle));
  for (const offset of [6, 12, 18, 24, 18, 12, 12, 12]) {
    await page.mouse.move(from.x, foldedAt.y + offset, { steps: 2 });
    await expect(groupHeading).toHaveClass(/is-drop-target/u);
    await expect(heading(2)).toBeVisible();
    await expect(gap).toHaveCount(1);
    expect((await box(groupHeading)).y).toBeCloseTo(foldedAt.y, 0);
    expect((await box(gap)).y).toBeCloseTo(placeAt.y, 0);
    expect(await sectionIds()).toEqual(["needs-you", "idle"]);
  }
  await page.mouse.up();
  await expect(lift).toHaveCount(0);
  await expect.poll(storedTitles).toEqual([secondTitle, firstTitle, unreadTitle]);
  await expect(row(unreadTitle)).toHaveCount(0);
  await expect(heading(3)).toHaveAttribute("aria-expanded", "false");
  expect(app.rendererErrors).toEqual([]);
});
