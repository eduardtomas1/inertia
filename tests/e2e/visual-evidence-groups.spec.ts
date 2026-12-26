// @inertia-e2e-resource primary-display
import { expect, type Page } from "@playwright/test";

import {
  capture,
  captureSurfaces,
  launchVisualEvidence,
  openChat,
  openCommandPalette,
  setDisclosure,
  settledToggle,
  sidebar,
  sidebarRow,
  type Surface,
} from "./support/visual-evidence";
import { VISUAL_TITLES } from "./support/visual-evidence-fixture";
import {
  cancelDrag,
  dismissMenus,
  dragGap,
  dragLift,
  dragRowOver,
  filterWorkByProject,
  groupHeading,
  groupHeadingRow,
  GROUPS_SINCE,
  middleOf,
  OPEN_GROUP,
  openChatMenu,
  openGroupMenu,
  partialGroupHeading,
  seedVisualGroups,
  setGroupExpanded,
  SETTLED_GROUP,
  SNOOZED_GROUP,
  undoFromNotice,
  undoNotice,
} from "./support/visual-evidence-groups";

let page!: Page;

async function showGroup(expanded: boolean): Promise<void> {
  await openChat("handoff");
  await setGroupExpanded(OPEN_GROUP, expanded);
}

const groupSurfaces: Array<Omit<Surface, "since">> = [
  {
    name: "groups-expanded",
    run: async (theme, size) => {
      await showGroup(true);
      await expect(sidebar().locator(".work-group-member")).toHaveCount(OPEN_GROUP.members.length);
      await capture("groups-expanded", theme, size);
    },
  },
  {
    name: "groups-active",
    run: async (theme, size) => {
      await openChat("multi");
      await setGroupExpanded(OPEN_GROUP, true);
      await expect(groupHeadingRow(OPEN_GROUP)).toHaveClass(/is-active/u);
      await capture("groups-active", theme, size);
    },
  },
  {
    name: "groups-collapsed",
    run: async (theme, size) => {
      await showGroup(false);
      await expect(sidebarRow("multi")).toHaveCount(0);
      await capture("groups-collapsed", theme, size);
      await setGroupExpanded(OPEN_GROUP, true);
    },
  },
  {
    name: "groups-collapsed-open-chat",
    run: async (theme, size) => {
      await openChat("multi");
      await setGroupExpanded(OPEN_GROUP, false);
      await expect(sidebarRow("multi")).toBeVisible();
      await expect(sidebarRow("yesterday")).toHaveCount(0);
      await capture("groups-collapsed-open-chat", theme, size);
      await setGroupExpanded(OPEN_GROUP, true);
    },
  },
  {
    name: "groups-heading-hover",
    run: async (theme, size) => {
      await showGroup(true);
      const pointer = await middleOf(groupHeadingRow(OPEN_GROUP));
      await page.mouse.move(pointer.x, pointer.y);
      await expect(sidebar().getByRole("button", { name: `Group actions for ${OPEN_GROUP.name}`, exact: true })).toHaveCSS("opacity", "1");
      await capture("groups-heading-hover", theme, size, { pointer });
    },
  },
  {
    name: "groups-heading-menu",
    run: async (theme, size) => {
      await showGroup(true);
      await openGroupMenu(OPEN_GROUP);
      await capture("groups-heading-menu", theme, size, { keepFocus: true });
      await dismissMenus();
    },
  },
  {
    name: "groups-snooze-menu",
    run: async (theme, size) => {
      await showGroup(true);
      const menu = await openGroupMenu(OPEN_GROUP);
      const trigger = menu.getByRole("menuitem", { name: "Snooze group" });
      await trigger.click();
      await expect(page.getByRole("menu", { name: "Snooze group", exact: true }).getByRole("menuitem").first()).toBeVisible();
      await capture("groups-snooze-menu", theme, size, { keepFocus: true, pointer: await middleOf(trigger) });
      await dismissMenus();
    },
  },
  {
    name: "groups-rename",
    run: async (theme, size) => {
      await showGroup(true);
      const menu = await openGroupMenu(OPEN_GROUP);
      await menu.getByRole("menuitem", { name: "Rename group" }).click();
      const field = sidebar().getByRole("textbox", { name: `Rename group ${OPEN_GROUP.name}`, exact: true });
      await expect(field).toBeFocused();
      await capture("groups-rename", theme, size, { keepFocus: true });
      await field.press("Escape");
      await expect(groupHeading(OPEN_GROUP)).toBeVisible();
    },
  },
  {
    name: "groups-chat-menu",
    run: async (theme, size) => {
      await showGroup(true);
      const menu = await openChatMenu("finished");
      const trigger = menu.getByRole("menuitem", { name: "Add to group" });
      await trigger.click();
      const groups = page.getByRole("menu", { name: "Add to group", exact: true });
      await expect(groups.getByRole("menuitem", { name: OPEN_GROUP.name })).toBeVisible();
      await expect(groups.getByRole("menuitem", { name: SNOOZED_GROUP.name })).toContainText("Snoozed");
      await expect(groups.getByRole("menuitem", { name: "New group" })).toBeVisible();
      await capture("groups-chat-menu", theme, size, { keepFocus: true, pointer: await middleOf(trigger) });
      await dismissMenus();
    },
  },
  {
    name: "groups-member-menu",
    run: async (theme, size) => {
      await showGroup(true);
      const menu = await openChatMenu("multi");
      await expect(menu.getByRole("menuitem", { name: "Move to group" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Move up in group" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Move down in group" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Remove from group" })).toBeVisible();
      await capture("groups-member-menu", theme, size, { keepFocus: true });
      await dismissMenus();
    },
  },
  {
    name: "groups-drag-into",
    run: async (theme, size) => {
      await showGroup(true);
      const pointer = await dragRowOver("finished", sidebarRow("multi"));
      await expect(dragGap()).toHaveCount(1);
      await expect(dragLift().locator(".work-drag-lift-row")).toHaveClass(/is-member/u);
      await expect(groupHeading(OPEN_GROUP, OPEN_GROUP.members.length + 1)).toBeVisible();
      await capture("groups-drag-into", theme, size, { keepFocus: true, pointer });
      await cancelDrag();
      await expect(groupHeading(OPEN_GROUP)).toBeVisible();
    },
  },
  {
    name: "groups-drag-onto-collapsed",
    run: async (theme, size) => {
      await showGroup(false);
      const pointer = await dragRowOver("finished", groupHeadingRow(OPEN_GROUP));
      await expect(groupHeadingRow(OPEN_GROUP)).toHaveClass(/is-drop-target/u);
      await capture("groups-drag-onto-collapsed", theme, size, { keepFocus: true, pointer });
      await cancelDrag();
      await setGroupExpanded(OPEN_GROUP, true);
    },
  },
  {
    name: "groups-partial-heading",
    run: async (theme, size) => {
      await showGroup(true);
      await filterWorkByProject("docs-site");
      await expect(partialGroupHeading(OPEN_GROUP, 1)).toBeVisible();
      await expect(groupHeadingRow(OPEN_GROUP).locator(".work-group-count")).toHaveText("1 of 3");
      await capture("groups-partial-heading", theme, size);
      await filterWorkByProject("All projects");
      await expect(groupHeading(OPEN_GROUP)).toBeVisible();
    },
  },
  {
    name: "groups-partial-menu",
    run: async (theme, size) => {
      await showGroup(true);
      await filterWorkByProject("docs-site");
      const menu = await openGroupMenu(OPEN_GROUP);
      await expect(menu).toContainText("These apply to all 3 chats in the group. 2 are not listed here.");
      await capture("groups-partial-menu", theme, size, { keepFocus: true });
      await dismissMenus();
      await filterWorkByProject("All projects");
      await expect(groupHeading(OPEN_GROUP)).toBeVisible();
    },
  },
  {
    name: "groups-undo-notice",
    run: async (theme, size) => {
      await showGroup(true);
      const menu = await openGroupMenu(OPEN_GROUP);
      await menu.getByRole("menuitem", { name: "Pin group" }).click();
      await expect(undoNotice()).toContainText("Pinned group");
      const pointer = await middleOf(undoNotice());
      const shown = await capture("groups-undo-notice", theme, size, { quick: true, pointer, ready: () => undoNotice().isVisible() });
      await undoFromNotice(`Undo pinned group ${OPEN_GROUP.name}`);
      await expect(groupHeading(OPEN_GROUP)).toBeVisible();
      await expect((await openGroupMenu(OPEN_GROUP)).getByRole("menuitem", { name: "Pin group" })).toBeVisible();
      await dismissMenus();
      if (!shown) throw new Error("The undo notice cleared before it could be captured.");
    },
  },
  {
    name: "groups-ungroup-undo",
    run: async (theme, size) => {
      await showGroup(true);
      const menu = await openGroupMenu(OPEN_GROUP);
      await menu.getByRole("menuitem", { name: "Ungroup chats" }).click();
      await expect(undoNotice()).toContainText("Ungrouped");
      await expect(groupHeadingRow(OPEN_GROUP)).toHaveCount(0);
      const pointer = await middleOf(undoNotice());
      const shown = await capture("groups-ungroup-undo", theme, size, { quick: true, pointer, ready: () => undoNotice().isVisible() });
      await undoFromNotice(`Undo ungrouped ${OPEN_GROUP.name}`);
      await expect(groupHeading(OPEN_GROUP)).toBeVisible();
      await expect(sidebar().locator(".work-group-member")).toHaveCount(OPEN_GROUP.members.length);
      if (!shown) throw new Error("The undo notice cleared before it could be captured.");
    },
  },
  {
    name: "groups-join-snoozed",
    run: async (theme, size) => {
      await showGroup(true);
      const menu = await openChatMenu("finished");
      await menu.getByRole("menuitem", { name: "Add to group" }).click();
      await page.getByRole("menu", { name: "Add to group", exact: true }).getByRole("menuitem", { name: SNOOZED_GROUP.name }).click();
      await expect(undoNotice()).toContainText("Snoozed with its group");
      const pointer = await middleOf(undoNotice());
      const shown = await capture("groups-join-snoozed", theme, size, { quick: true, pointer, ready: () => undoNotice().isVisible() });
      await undoFromNotice(`Undo snoozed with its group ${VISUAL_TITLES.finished}`);
      await expect(sidebarRow("finished")).toBeVisible();
      await expect(sidebarRow("finished").locator("xpath=ancestor::*[contains(@class, 'work-group-member')]")).toHaveCount(0);
      if (!shown) throw new Error("The undo notice cleared before it could be captured.");
    },
  },
  {
    name: "groups-palette",
    run: async (theme, size) => {
      await openChat("multi");
      await setGroupExpanded(OPEN_GROUP, true);
      const search = await openCommandPalette();
      await search.fill("group");
      for (const command of ["Remove from group", "Move up in group", "Ungroup chats"]) {
        await expect(page.getByRole("option", { name: new RegExp(`^${command}`, "u") })).toBeVisible();
      }
      await capture("groups-palette", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(search).toHaveCount(0);
    },
  },
  {
    name: "groups-header-menu",
    run: async (theme, size) => {
      await openChat("multi");
      await setGroupExpanded(OPEN_GROUP, true);
      await page.locator(".header-title-button").click();
      const menu = page.getByRole("menu", { name: `Thread actions for ${VISUAL_TITLES.multi}`, exact: true });
      await expect(menu.getByRole("menuitem", { name: "Move to group" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Move up in group" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Remove from group" })).toBeVisible();
      await capture("groups-header-menu", theme, size, { keepFocus: true });
      await dismissMenus();
    },
  },
  {
    name: "groups-settled",
    run: async (theme, size) => {
      await showGroup(true);
      await setDisclosure(settledToggle(), true);
      await expect(groupHeading(SETTLED_GROUP)).toHaveAttribute("aria-expanded", "false");
      await capture("groups-settled", theme, size);
      await setDisclosure(settledToggle(), false);
    },
  },
];

const surfaces = groupSurfaces.map((surface): Surface => ({ ...surface, since: GROUPS_SINCE }));

captureSurfaces({
  title: "captures the chat group evidence set",
  surfaces,
  launch: async () => {
    const evidence = await launchVisualEvidence({ name: "visual-evidence-groups", seedHistory: seedVisualGroups });
    ({ page } = evidence);
    return evidence;
  },
});
