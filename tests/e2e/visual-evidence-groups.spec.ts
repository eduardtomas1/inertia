// @inertia-e2e-resource primary-display
import { expect, type Locator, type Page } from "@playwright/test";

import {
  capture,
  captureSurfaces,
  launchVisualEvidence,
  openChat,
  sidebar,
  sidebarRow,
  type Surface,
} from "./support/visual-evidence";
import {
  cancelDrag,
  dismissMenus,
  dragGap,
  dragLift,
  dragRowOver,
  groupHeading,
  groupHeadingRow,
  GROUPS_SINCE,
  middleOf,
  OPEN_GROUP,
  openChatMenu,
  openGroupMenu,
  seedVisualGroups,
  setGroupExpanded,
  SETTLED_GROUP,
} from "./support/visual-evidence-groups";

let page!: Page;

function settledToggle(): Locator {
  return sidebar().getByRole("button", { name: /^Settled\s*\d+$/u });
}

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
    name: "groups-settled",
    run: async (theme, size) => {
      await showGroup(true);
      const toggle = settledToggle();
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(groupHeading(SETTLED_GROUP)).toHaveAttribute("aria-expanded", "false");
      await capture("groups-settled", theme, size);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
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
