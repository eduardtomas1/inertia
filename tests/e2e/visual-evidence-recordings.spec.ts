// @inertia-e2e-resource primary-display
import { expect, type Page } from "@playwright/test";

import {
  beat,
  ensureLiveRequest,
  launchVisualEvidence,
  leaveSettings,
  openChat,
  openSettings,
  recordFlows,
  settingsSettled,
  sidebarRow,
  type Flow,
} from "./support/visual-evidence";
import {
  dragGap,
  dragRowOver,
  dropRow,
  groupHeading,
  GROUPS_SINCE,
  OPEN_GROUP,
  seedVisualGroups,
  setGroupExpanded,
} from "./support/visual-evidence-groups";
import {
  ALL_PROJECTS,
  closeProfileEditor,
  createProfile,
  NEXT_PROFILE_KEYS,
  profileChip,
  profileEditor,
  PROFILES_SINCE,
  SHOW_ALL_PROJECTS_KEYS,
  showProfile,
} from "./support/visual-evidence-profiles";
import { openSettingsCategory, showSettingsList } from "./support/settings-navigation";
import { setStatusExpanded, statusItem } from "./support/status-surface";
import { pendingApproval, pendingQuestion, setApprovalDetails, STATUS_SINCE } from "./support/visual-evidence-status";
import { expectWhatsNewPage, openWhatsNew, WHATS_NEW_PAGES, WHATS_NEW_SINCE } from "./support/visual-evidence-whats-new";

let page!: Page;

const flows: Flow[] = [
  {
    name: "whats-new",
    since: WHATS_NEW_SINCE,
    run: async () => {
      await openChat("finished");
      const dialog = await openWhatsNew();
      await beat(2);
      for (const pageId of WHATS_NEW_PAGES.slice(1)) {
        await dialog.getByRole("button", { name: /^(?:Take a look|Next)$/u }).click();
        await expectWhatsNewPage(dialog, pageId);
        await beat(2);
      }
      await dialog.getByRole("button", { name: "Done", exact: true }).click();
      await expect(dialog).toHaveCount(0);
    },
  },
  {
    name: "settings-search",
    since: "0.0.97",
    run: async () => {
      await openChat("finished");
      await openSettings();
      await showSettingsList(page);
      await beat();
      const field = page.getByRole("combobox", { name: "Search settings" });
      await field.pressSequentially("theme", { delay: 110 });
      const matches = page.getByRole("listbox", { name: "Matching settings" }).getByRole("option");
      await expect(matches.first()).toBeVisible();
      await beat(2);
      await matches.first().click();
      await settingsSettled();
      await beat(2);
      await page.getByRole("button", { name: "Back to Settings", exact: true }).click();
      await expect(field).toHaveValue("theme");
      await expect(matches.first()).toBeVisible();
      await beat(2);
      await openSettingsCategory(page, "Chats");
      await settingsSettled();
      await beat(2);
      await leaveSettings();
    },
  },
  {
    name: "status-surface",
    since: STATUS_SINCE,
    run: async () => {
      await setGroupExpanded(OPEN_GROUP, true);
      await openChat("running");
      await expect(statusItem(page, "working")).toBeVisible();
      await beat(2);
      await openChat("approval");
      await ensureLiveRequest("approval");
      const approval = pendingApproval(page);
      await setStatusExpanded(approval, false);
      await beat();
      await setStatusExpanded(approval, true);
      await beat(2);
      await setApprovalDetails(approval, true);
      await beat(2);
      await setApprovalDetails(approval, false);
      await beat();
      await openChat("question");
      await ensureLiveRequest("question");
      const question = pendingQuestion(page);
      await setStatusExpanded(question, false);
      await beat();
      await setStatusExpanded(question, true);
      await beat();
      await question.getByRole("radio").first().focus();
      await page.keyboard.press("2");
      await expect(question.getByRole("radio", { checked: true })).toHaveCount(1);
      await beat(2);
      await page.keyboard.press("Escape");
      await expect(question).toHaveAttribute("data-status-form", "pill");
      await beat(2);
    },
  },
  {
    name: "groups-drag",
    since: GROUPS_SINCE,
    run: async () => {
      const members = OPEN_GROUP.members.length;
      await openChat("handoff");
      await setGroupExpanded(OPEN_GROUP, true);
      await beat();
      await dragRowOver("finished", sidebarRow("multi"));
      await expect(dragGap()).toHaveCount(1);
      await beat();
      await dropRow();
      await expect(groupHeading(OPEN_GROUP, members + 1)).toBeVisible();
      await beat(2);
      await dragRowOver("finished", sidebarRow("failed"));
      await expect(groupHeading(OPEN_GROUP, members)).toBeVisible();
      await beat();
      await dropRow();
      await expect(groupHeading(OPEN_GROUP, members)).toBeVisible();
      await beat(2);
      await setGroupExpanded(OPEN_GROUP, false);
      await beat(2);
      await setGroupExpanded(OPEN_GROUP, true);
    },
  },
  {
    name: "profiles-switch",
    since: PROFILES_SINCE,
    run: async () => {
      const name = "Side work";
      await openChat("finished");
      const created = await createProfile("Profile 1");
      await beat();
      const field = created.getByRole("textbox", { name: "Name", exact: true });
      await field.pressSequentially(name, { delay: 110 });
      await field.press("Enter");
      const editor = profileEditor(name);
      await expect(editor).toBeVisible();
      await beat();
      await editor.getByRole("checkbox", { name: "billing-service", exact: true }).click();
      await expect(sidebarRow("failed")).toBeVisible();
      await beat(2);
      await closeProfileEditor(editor);
      await beat();
      await showProfile(ALL_PROJECTS);
      await beat();
      await showProfile(name);
      await beat();
      await page.keyboard.press(SHOW_ALL_PROJECTS_KEYS);
      await expect(profileChip(ALL_PROJECTS)).toHaveAttribute("aria-pressed", "true");
      await beat(2);
      await page.keyboard.press(NEXT_PROFILE_KEYS);
      await expect(profileChip(name)).toHaveAttribute("aria-pressed", "true");
      await beat(2);
      await page.keyboard.press(SHOW_ALL_PROJECTS_KEYS);
      await expect(profileChip(ALL_PROJECTS)).toHaveAttribute("aria-pressed", "true");
    },
  },
];

recordFlows({
  title: "records the visual evidence flows",
  flows,
  launch: async () => {
    const evidence = await launchVisualEvidence({ name: "visual-evidence-recordings", motion: true, seedHistory: seedVisualGroups });
    ({ page } = evidence);
    return evidence;
  },
});
