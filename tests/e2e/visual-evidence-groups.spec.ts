// @inertia-e2e-resource primary-display
import { expect, type Page } from "@playwright/test";

import {
  arrangeSidebar,
  capture,
  captureSurfaces,
  launchVisualEvidence,
  openChat,
  openCommandPalette,
  sidebar,
  sidebarRow,
  type Surface,
} from "./support/visual-evidence";
import { VISUAL_TITLES } from "./support/visual-evidence-fixture";
import {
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
  openSelectionMenu,
  seedVisualGroups,
  selectChats,
  SELECTED_CHATS,
  setGroupExpanded,
  SETTLED_GROUP,
  SNOOZED_GROUP,
  undoNotice,
} from "./support/visual-evidence-groups";

let page!: Page;

async function showGroup(expanded: boolean): Promise<void> {
  await openChat("handoff");
  await arrangeSidebar();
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
    },
  },
  {
    name: "groups-heading-hover",
    run: async (theme, size) => {
      await showGroup(true);
      const pointer = await middleOf(groupHeadingRow(OPEN_GROUP));
      await page.mouse.move(pointer.x, pointer.y);
      await expect(sidebar().getByRole("button", { name: `Group actions for ${OPEN_GROUP.name}`, exact: true })).toBeVisible();
      await capture("groups-heading-hover", theme, size, { pointer });
    },
  },
  {
    name: "groups-heading-menu",
    run: async (theme, size) => {
      await showGroup(true);
      await openGroupMenu(OPEN_GROUP);
      await capture("groups-heading-menu", theme, size, { keepFocus: true });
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
    },
  },
  {
    name: "groups-drag-into",
    run: async (theme, size) => {
      await showGroup(true);
      const pointer = await dragRowOver("finished", sidebarRow("multi"));
      await expect(dragGap()).toHaveCount(1);
      await expect(dragLift().locator(".work-drag-lift-row")).toHaveClass(/is-member/u);
      await expect(groupHeading(OPEN_GROUP)).toBeVisible();
      await capture("groups-drag-into", theme, size, { keepFocus: true, pointer });
    },
  },
  {
    name: "groups-drag-onto-collapsed",
    run: async (theme, size) => {
      await showGroup(false);
      const pointer = await dragRowOver("finished", groupHeadingRow(OPEN_GROUP));
      await expect(groupHeadingRow(OPEN_GROUP)).toHaveClass(/is-drop-target/u);
      await capture("groups-drag-onto-collapsed", theme, size, { keepFocus: true, pointer });
    },
  },
  {
    name: "groups-partial-heading",
    run: async (theme, size) => {
      await showGroup(true);
      await filterWorkByProject("docs-site");
      await expect(groupHeading(OPEN_GROUP, OPEN_GROUP.members.length, 1)).toBeVisible();
      await expect(groupHeadingRow(OPEN_GROUP).locator(".work-group-count")).toHaveText("1 of 3");
      await capture("groups-partial-heading", theme, size);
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
      await expect(undoNotice()).toContainText(`Joined ${SNOOZED_GROUP.name}, snoozed`);
      const pointer = await middleOf(undoNotice());
      const shown = await capture("groups-join-snoozed", theme, size, { quick: true, pointer, ready: () => undoNotice().isVisible() });
      if (!shown) throw new Error("The undo notice cleared before it could be captured.");
    },
  },
  {
    name: "groups-selection",
    run: async (theme, size) => {
      await showGroup(true);
      await selectChats(SELECTED_CHATS);
      await expect(sidebarRow("handoff")).toHaveAttribute("aria-current", "page");
      await capture("groups-selection", theme, size);
    },
  },
  {
    name: "groups-selection-menu",
    run: async (theme, size) => {
      await showGroup(true);
      await selectChats(SELECTED_CHATS);
      const menu = await openSelectionMenu(SELECTED_CHATS);
      await expect(menu.getByRole("menuitem", { name: `Pin ${SELECTED_CHATS.length} chats` })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: `Add ${SELECTED_CHATS.length} chats to group` })).toBeVisible();
      await capture("groups-selection-menu", theme, size, { keepFocus: true });
    },
  },
  {
    name: "groups-selection-undo",
    run: async (theme, size) => {
      await showGroup(true);
      await selectChats(SELECTED_CHATS);
      const menu = await openSelectionMenu(SELECTED_CHATS);
      const add = `Add ${SELECTED_CHATS.length} chats to group`;
      await menu.getByRole("menuitem", { name: add }).click();
      await page.getByRole("menu", { name: add, exact: true }).getByRole("menuitem", { name: OPEN_GROUP.name }).click();
      await expect(undoNotice()).toContainText(`Moved ${SELECTED_CHATS.length} chats to ${OPEN_GROUP.name}`);
      await expect(groupHeading(OPEN_GROUP, OPEN_GROUP.members.length + SELECTED_CHATS.length)).toBeVisible();
      const pointer = await middleOf(undoNotice());
      const shown = await capture("groups-selection-undo", theme, size, { quick: true, pointer, ready: () => undoNotice().isVisible() });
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
    },
  },
  {
    name: "groups-settled",
    run: async (theme, size) => {
      await showGroup(true);
      await arrangeSidebar({ settled: true });
      await groupHeading(SETTLED_GROUP).scrollIntoViewIfNeeded();
      await expect(groupHeading(SETTLED_GROUP)).toHaveAttribute("aria-expanded", "false");
      await capture("groups-settled", theme, size);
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
