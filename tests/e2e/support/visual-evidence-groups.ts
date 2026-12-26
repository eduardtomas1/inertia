import { expect, type Locator } from "@playwright/test";
import { join } from "node:path";

import { RuntimeStore } from "../../../src/server/database";
import { setDisclosure, sidebar, sidebarRow } from "./visual-evidence";
import type { VisualChat } from "./visual-evidence-fixture";

export const GROUPS_SINCE = "0.0.97";
const DRAG_STEPS = 24;

interface VisualGroup {
  id: string;
  name: string;
  members: readonly VisualChat[];
}

export const OPEN_GROUP: VisualGroup = { id: "group-invoice-export", name: "Invoice export", members: ["approval", "multi", "yesterday"] };
export const SETTLED_GROUP: VisualGroup = { id: "group-docs-cleanup", name: "Docs cleanup", members: ["threeDays", "sixDays"] };
export const SNOOZED_GROUP: VisualGroup = { id: "group-key-rotation", name: "Key rotation", members: ["failed"] };
const SNOOZED_UNTIL = "2999-01-01T09:00:00.000Z";

export function seedVisualGroups(input: {
  testDirectory: string;
  workspaceDirectory: string;
  conversations: Record<VisualChat, string>;
}): void {
  const store = new RuntimeStore(join(input.testDirectory, "data", "inertia.sqlite"), input.workspaceDirectory, {
    recoverInterruptedRuns: false,
  });
  try {
    for (const { id, name, members } of [OPEN_GROUP, SETTLED_GROUP, SNOOZED_GROUP]) {
      for (const member of members) {
        store.conversationGroups.set({ conversationId: input.conversations[member], group: { id, name } });
      }
    }
    for (const member of SETTLED_GROUP.members) store.settleConversation(input.conversations[member], true);
    for (const member of SNOOZED_GROUP.members) {
      store.updateConversation(input.conversations[member], { snoozedUntil: SNOOZED_UNTIL });
    }
  } finally {
    store.close();
  }
}

export function groupHeading(group: VisualGroup, count: number = group.members.length): Locator {
  return sidebar().getByRole("button", { name: new RegExp(`^${group.name}, group of ${count} chats`, "u") });
}

export function partialGroupHeading(group: VisualGroup, listed: number): Locator {
  return sidebar().getByRole("button", {
    name: new RegExp(`^${group.name}, group of ${group.members.length} chats, ${listed} listed here`, "u"),
  });
}

export async function filterWorkByProject(project: string): Promise<void> {
  const page = sidebar().page();
  await sidebar().getByRole("button", { name: "Filter work by project" }).click();
  await page.getByRole("dialog", { name: "Choose project filter" }).getByRole("option", { name: project }).click();
  await expect(page.getByRole("dialog", { name: "Choose project filter" })).toHaveCount(0);
}

export function undoNotice(): Locator {
  return sidebar().page().locator('.sidebar-undo-notice[data-visible="true"]');
}

export async function undoFromNotice(label: string): Promise<void> {
  await sidebar().getByRole("button", { name: label, exact: true }).click();
  await expect(undoNotice()).toHaveCount(0, { timeout: 10_000 });
}

export function groupHeadingRow(group: VisualGroup): Locator {
  return sidebar().locator(".work-group-heading").filter({ hasText: group.name });
}

export async function setGroupExpanded(group: VisualGroup, expanded: boolean): Promise<void> {
  await setDisclosure(groupHeading(group), expanded);
}

export async function openGroupMenu(group: VisualGroup): Promise<Locator> {
  await groupHeadingRow(group).hover();
  await sidebar().getByRole("button", { name: `Group actions for ${group.name}`, exact: true }).click();
  const menu = sidebar().page().getByRole("menu", { name: `Group actions for ${group.name}`, exact: true });
  await expect(menu.getByRole("menuitem", { name: "Rename group" })).toBeVisible();
  return menu;
}

export async function openChatMenu(chat: VisualChat): Promise<Locator> {
  await sidebarRow(chat).click({ button: "right" });
  const menu = sidebar().page().getByRole("menu", { name: /^Thread actions for /u });
  await expect(menu).toBeVisible();
  return menu;
}

export async function dismissMenus(): Promise<void> {
  const page = sidebar().page();
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

export async function middleOf(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox();
  if (!box) throw new Error("The target has no box.");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export function dragGap(): Locator {
  return sidebar().locator("[data-work-drag-gap]");
}

export function dragLift(): Locator {
  return sidebar().locator(".work-drag-lift");
}

export async function dragRowOver(chat: VisualChat, target: Locator): Promise<{ x: number; y: number }> {
  const page = sidebar().page();
  const from = await middleOf(sidebarRow(chat));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  let y = from.y + 10;
  await page.mouse.move(from.x, y, { steps: 3 });
  for (let pass = 0; pass < 2; pass += 1) {
    const box = await target.boundingBox();
    if (!box) throw new Error("The drop target has no box.");
    const goal = box.y + box.height / 4;
    for (let step = 1; step <= DRAG_STEPS; step += 1) {
      await page.mouse.move(from.x, y + ((goal - y) * step) / DRAG_STEPS);
      await page.waitForTimeout(16);
    }
    y = goal;
  }
  await expect(dragLift()).toBeVisible();
  return { x: from.x, y };
}

export async function cancelDrag(): Promise<void> {
  const page = sidebar().page();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(dragLift()).toHaveCount(0);
  await expect(dragGap()).toHaveCount(0);
}

export async function dropRow(): Promise<void> {
  await sidebar().page().mouse.up();
  await expect(dragLift()).toHaveCount(0);
  await expect(dragGap()).toHaveCount(0);
}
