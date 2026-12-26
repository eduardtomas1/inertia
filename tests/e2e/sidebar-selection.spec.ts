// @inertia-e2e-resource primary-display
import { expect, test, type Locator } from "@playwright/test";
import Database from "better-sqlite3";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { createAppFixture, type AppFixture } from "./support/app-fixture";

let app!: AppFixture;
let page!: AppFixture["page"];

const group = { id: "group-launch", name: "Launch" };
const memberTitle = "Plan the launch";
const looseTitles = ["Collect the feedback", "Answer the reviewers", "Check the numbers"];
const seededTitle = "sidebar-selection fixture";
const toggleKey = process.platform === "darwin" ? "Meta" : "Control";

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "sidebar-selection",
    initialState: "conversation",
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(
        join(testDirectory, "data", "inertia.sqlite"),
        workspaceDirectory,
        { recoverInterruptedRuns: false },
      );
      const seeded = store.snapshot().conversations.find(({ title }) => title === seededTitle);
      if (!seeded) throw new Error("Expected the seeded chat.");
      const member = store.createConversation(seeded.projectId, memberTitle, { activate: false });
      for (const title of looseTitles) store.createConversation(seeded.projectId, title, { activate: false });
      store.conversationGroups.set({ conversationId: member.id, group });
      store.selectConversation(seeded.id);
      store.close();
    },
  });
  page = app.page;
});

test.afterAll(async () => {
  await app?.close();
});

test("selects several chats and settles, groups, drags and undoes them together", async () => {
  await app.resizeWindow(1280, 860);
  await page.keyboard.press("Escape");

  const sidebar = page.getByRole("complementary", { name: "Project navigation", exact: true });
  const list = sidebar.getByRole("list", { name: "Work", exact: true });
  const row = (title: string): Locator => list.locator(".activity-thread-select").filter({ hasText: title });
  const selected = list.locator(".activity-thread.is-selected .activity-thread-title");
  const status = sidebar.locator("[data-sidebar-selection-status]");
  const undo = sidebar.locator(".sidebar-undo-notice-action");
  const stored = (query: string): string[] => {
    const database = new Database(join(app.testDirectory, "data", "inertia.sqlite"), { readonly: true, fileMustExist: true });
    try {
      return database.prepare(query).pluck().all() as string[];
    } finally {
      database.close();
    }
  };
  const grouped = (): string[] => stored("SELECT title FROM conversations WHERE group_id IS NOT NULL ORDER BY group_order");
  const settled = (): string[] => stored("SELECT title FROM conversations WHERE settled_at IS NOT NULL ORDER BY title");
  const center = async (locator: Locator): Promise<{ x: number; y: number }> => {
    const bounds = await locator.boundingBox();
    if (!bounds) throw new Error("Expected a visible element.");
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  };

  await expect(row(memberTitle)).toBeVisible();
  const order = await list.locator(".activity-thread:not(.work-group-member *) .activity-thread-title").allTextContents();
  const shown = order.filter((title) => looseTitles.includes(title));
  expect(shown).toHaveLength(3);
  const [first, second, third] = shown as [string, string, string];

  await row(first).click({ modifiers: [toggleKey] });
  await row(third).click({ modifiers: ["Shift"] });
  await expect(selected).toHaveText(order.slice(order.indexOf(first), order.indexOf(third) + 1));
  await expect(row(seededTitle)).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(selected).toHaveCount(0);
  await expect(status).toHaveText("Selection cleared");

  await row(first).focus();
  await page.keyboard.press("Shift+Space");
  await row(second).focus();
  await page.keyboard.press("Shift+Space");
  await expect(selected).toHaveText([first, second]);
  await expect(status).toHaveText("2 chats selected. Shift+F10 opens actions for them.");
  await expect(row(seededTitle)).toHaveAttribute("aria-current", "page");

  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Actions for 2 chats" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(selected).toHaveCount(2);

  await row(second).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Settle 2 chats" }).click();
  await expect.poll(settled).toEqual([first, second].sort());
  await undo.click();
  await expect.poll(settled).toEqual([]);
  await expect(row(first)).toBeVisible();

  await row(first).click({ modifiers: [toggleKey] });
  await row(second).click({ modifiers: [toggleKey] });
  await expect(selected).toHaveCount(2);
  const carried = await selected.allTextContents();
  expect([...carried].sort()).toEqual([first, second].sort());
  const from = await center(row(first));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 10, { steps: 3 });
  const target = await center(row(memberTitle));
  await page.mouse.move(target.x, target.y + 6, { steps: 12 });
  await expect(sidebar.locator(".work-drag-lift")).toContainText("And 1 more");
  await page.mouse.up();
  await expect.poll(grouped).toEqual([memberTitle, ...carried]);
  await expect(selected).toHaveText(carried);
  await undo.click();
  await expect.poll(grouped).toEqual([memberTitle]);

  await row(third).click();
  await expect(row(third)).toHaveAttribute("aria-current", "page");
  await expect(selected).toHaveCount(0);
  expect(app.rendererErrors).toEqual([]);
});
