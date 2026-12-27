// @inertia-e2e-resource primary-display
import { expect, type Locator, type Page } from "@playwright/test";

import {
  beat,
  ensureLiveRequest,
  glide,
  launchVisualEvidence,
  openChat,
  openSettings,
  recordFlows,
  settingsSettled,
  sidebarRow,
  type Flow,
} from "./support/visual-evidence";
import type { VisualChat } from "./support/visual-evidence-fixture";
import {
  dragLift,
  dragRowOver,
  dropRow,
  groupHeading,
  GROUPS_SINCE,
  OPEN_GROUP,
  seedVisualGroups,
  selectChats,
  SELECTED_CHATS,
  setGroupExpanded,
  undoNotice,
} from "./support/visual-evidence-groups";
import {
  ALL_PROJECTS,
  BILLING_PROFILE,
  expectProfileShown,
  NEXT_PROFILE_KEYS,
  PROFILES_SINCE,
  seedVisualProfiles,
  SHOW_ALL_PROJECTS_KEYS,
  showProfile,
  WRITING_PROFILE,
} from "./support/visual-evidence-profiles";
import { openSettingsCategory, showSettingsList } from "./support/settings-navigation";
import { setStatusExpanded, statusItem } from "./support/status-surface";
import { pendingApproval, pendingQuestion, setApprovalDetails, STATUS_SINCE } from "./support/visual-evidence-status";
import {
  expectWhatsNewPage,
  openWhatsNew,
  WHATS_NEW_PAGES,
  WHATS_NEW_SINCE,
  whatsNewDialog,
} from "./support/visual-evidence-whats-new";

let page!: Page;

async function dragAndDrop(chat: VisualChat, target: Locator): Promise<void> {
  await sidebarRow(chat).hover();
  await glide(async () => {
    await dragRowOver(chat, target);
    await dropRow();
  });
}

async function rowIsBelow(chat: VisualChat, other: VisualChat): Promise<boolean> {
  const [box, otherBox] = [await sidebarRow(chat).boundingBox(), await sidebarRow(other).boundingBox()];
  return box !== null && otherBox !== null && box.y > otherBox.y;
}

const flows: Flow[] = [
  {
    name: "whats-new",
    since: WHATS_NEW_SINCE,
    themes: ["light", "dark"],
    prepare: async () => {
      await openChat("finished");
      await openWhatsNew(page);
    },
    run: async () => {
      const dialog = whatsNewDialog(page);
      for (const pageId of WHATS_NEW_PAGES.slice(1)) {
        await dialog.getByRole("button", { name: /^(?:Take a look|Next)$/u }).click();
        await expectWhatsNewPage(dialog, pageId);
        await beat();
      }
      await dialog.getByRole("button", { name: "Done", exact: true }).click();
      await expect(dialog).toHaveCount(0);
    },
  },
  {
    name: "settings-search",
    since: "0.0.97",
    themes: ["light"],
    prepare: async () => {
      await openChat("finished");
    },
    run: async () => {
      await openSettings();
      await showSettingsList(page);
      await beat();
      const field = page.getByRole("combobox", { name: "Search settings" });
      await field.pressSequentially("theme", { delay: 110 });
      const matches = page.getByRole("listbox", { name: "Matching settings" }).getByRole("option");
      await expect(matches.first()).toBeVisible();
      await beat();
      await matches.first().click();
      await settingsSettled();
      await beat();
      await page.getByRole("button", { name: "Back to Settings", exact: true }).click();
      await expect(field).toHaveValue("theme");
      await expect(matches.first()).toBeVisible();
      await beat();
      await openSettingsCategory(page, "Chats");
      await settingsSettled();
    },
  },
  {
    name: "status-surface",
    since: STATUS_SINCE,
    themes: ["light", "dark"],
    prepare: async () => {
      await setGroupExpanded(OPEN_GROUP, true);
      await openChat("running");
      await expect(statusItem(page, "working")).toBeVisible();
    },
    run: async () => {
      await openChat("approval");
      await ensureLiveRequest("approval");
      const approval = pendingApproval(page);
      await setStatusExpanded(approval, false);
      await beat();
      await setStatusExpanded(approval, true);
      await setApprovalDetails(approval, true);
      await beat();
      await openChat("question");
      await ensureLiveRequest("question");
      const question = pendingQuestion(page);
      await setStatusExpanded(question, true);
      await expect(question.getByRole("radio").first()).toBeEnabled();
      await question.getByRole("radio").first().focus();
      await page.keyboard.press("2");
      await expect(question.getByRole("radio", { checked: true })).toHaveCount(1);
      await beat();
      await page.keyboard.press("Escape");
      await expect(question).toHaveAttribute("data-status-form", "pill");
    },
  },
  {
    name: "groups-drag",
    since: GROUPS_SINCE,
    themes: ["light", "dark"],
    prepare: async () => {
      await openChat("handoff");
      await setGroupExpanded(OPEN_GROUP, true);
    },
    run: async () => {
      const members = OPEN_GROUP.members.length;
      await dragAndDrop("finished", sidebarRow("multi"));
      await expect(groupHeading(OPEN_GROUP, members + 1)).toBeVisible();
      await beat();
      await dragAndDrop("finished", sidebarRow("yesterday"));
      await expect.poll(() => rowIsBelow("finished", "multi")).toBe(true);
      await beat();
      await dragAndDrop("finished", sidebarRow("failed"));
      await expect(groupHeading(OPEN_GROUP, members)).toBeVisible();
      await beat();
      await setGroupExpanded(OPEN_GROUP, false);
    },
  },
  {
    name: "groups-selection",
    since: GROUPS_SINCE,
    themes: ["light", "dark"],
    prepare: async () => {
      await openChat("handoff");
      await setGroupExpanded(OPEN_GROUP, true);
    },
    run: async () => {
      const members = OPEN_GROUP.members.length;
      await selectChats(SELECTED_CHATS);
      await beat();
      await sidebarRow("failed").hover();
      await glide(async () => {
        await dragRowOver("failed", sidebarRow("approval"), 3 / 4);
        await expect(dragLift()).toContainText(`And ${SELECTED_CHATS.length - 1} more`);
        await beat();
        await dropRow();
      });
      await expect(groupHeading(OPEN_GROUP, members + SELECTED_CHATS.length)).toBeVisible();
      await expect(undoNotice()).toContainText(`Moved ${SELECTED_CHATS.length} chats to ${OPEN_GROUP.name}`);
      await beat();
      await undoNotice().getByRole("button").click();
      await expect(groupHeading(OPEN_GROUP, members)).toBeVisible();
      await expect(undoNotice()).toHaveCount(0);
    },
  },
  {
    name: "profiles-switch",
    since: PROFILES_SINCE,
    themes: ["light", "dark"],
    prepare: async () => {
      await showProfile(ALL_PROJECTS);
      await openChat("finished");
    },
    run: async () => {
      await showProfile(BILLING_PROFILE.name);
      await beat();
      await showProfile(WRITING_PROFILE.name);
      await beat();
      await page.keyboard.press(SHOW_ALL_PROJECTS_KEYS);
      await expectProfileShown(ALL_PROJECTS);
      await beat();
      await page.keyboard.press(NEXT_PROFILE_KEYS);
      await expectProfileShown(BILLING_PROFILE.name);
    },
  },
];

recordFlows({
  title: "records the visual evidence flows",
  flows,
  launch: async () => {
    const evidence = await launchVisualEvidence({
      name: "visual-evidence-recordings",
      motion: true,
      seedHistory: (input) => {
        seedVisualGroups(input);
        seedVisualProfiles(input);
      },
    });
    ({ page } = evidence);
    return evidence;
  },
});
