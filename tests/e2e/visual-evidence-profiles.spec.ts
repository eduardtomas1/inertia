// @inertia-e2e-resource isolated
import { expect, type Page } from "@playwright/test";

import {
  capture,
  captureSurfaces,
  launchVisualEvidence,
  leaveSettings,
  openChat,
  openCommandPalette,
  openSettings,
  settingsSettled,
  sidebar,
  sidebarRow,
  type Surface,
} from "./support/visual-evidence";
import { groupHeading, OPEN_GROUP, seedVisualGroups } from "./support/visual-evidence-groups";
import {
  ALL_PROJECTS,
  askToDeleteProfile,
  BILLING_PROFILE,
  closeProfileEditor,
  createProfile,
  deleteProfile,
  editProfile,
  profileChip,
  profileChips,
  PROFILES_SINCE,
  seedVisualProfiles,
  showProfile,
  WRITING_PROFILE,
} from "./support/visual-evidence-profiles";
import { openSettingsCategory } from "./support/settings-navigation";

const CROWD = ["Profile 1", "Profile 2", "Profile 3", "Profile 4", "Profile 5", "Profile 6"] as const;

let page!: Page;

async function showAllProjects(): Promise<void> {
  await showProfile(ALL_PROJECTS);
  await openChat("finished");
}

const profileSurfaces: Array<Omit<Surface, "since">> = [
  {
    name: "profiles-strip",
    run: async (theme, size) => {
      await showAllProjects();
      await expect(profileChip(BILLING_PROFILE.name).locator(".profile-chip-dot")).toBeVisible();
      await expect(profileChip(WRITING_PROFILE.name)).toBeVisible();
      await capture("profiles-strip", theme, size);
    },
  },
  {
    name: "profiles-active",
    run: async (theme, size) => {
      await showAllProjects();
      await showProfile(BILLING_PROFILE.name);
      await expect(groupHeading(OPEN_GROUP, 2)).toBeVisible();
      await expect(sidebarRow("finished")).toHaveCount(0);
      await capture("profiles-active", theme, size);
      await showProfile(ALL_PROJECTS);
    },
  },
  {
    name: "profiles-editor",
    run: async (theme, size) => {
      await showAllProjects();
      const editor = await editProfile(BILLING_PROFILE.name);
      await expect(editor.getByRole("checkbox", { name: "billing-service", exact: true })).toHaveAttribute("aria-checked", "true");
      await expect(editor.getByRole("radio", { name: "Teal", exact: true })).toHaveAttribute("aria-checked", "true");
      await expect(editor.getByRole("radio", { checked: true })).toHaveCount(1);
      await capture("profiles-editor", theme, size, { keepFocus: true });
      await closeProfileEditor(editor);
      await showProfile(ALL_PROJECTS);
    },
  },
  {
    name: "profiles-delete-confirmation",
    run: async (theme, size) => {
      await showAllProjects();
      const editor = await editProfile(BILLING_PROFILE.name);
      const confirm = await askToDeleteProfile(editor, BILLING_PROFILE.name);
      await expect(confirm.getByText("Delete this profile?", { exact: true })).toBeVisible();
      await capture("profiles-delete-confirmation", theme, size, { keepFocus: true });
      await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
      await closeProfileEditor(editor);
      await showProfile(ALL_PROJECTS);
    },
  },
  {
    name: "profiles-new",
    run: async (theme, size) => {
      await showAllProjects();
      await createProfile(CROWD[0]);
      await expect(sidebar().getByText(`Double-click ${CROWD[0]} below to choose its projects`, { exact: true })).toBeVisible();
      await capture("profiles-new", theme, size, { keepFocus: true });
      await deleteProfile(CROWD[0]);
    },
  },
  {
    name: "profiles-empty",
    run: async (theme, size) => {
      await showAllProjects();
      const editor = await createProfile(CROWD[0]);
      await page.keyboard.press("Escape");
      await expect(editor).toBeHidden();
      await expect(sidebar().getByText(`Double-click ${CROWD[0]} below to choose its projects`, { exact: true })).toBeVisible();
      await capture("profiles-empty", theme, size);
      await deleteProfile(CROWD[0]);
    },
  },
  {
    name: "profiles-many-narrow",
    run: async (theme, size) => {
      await showAllProjects();
      const handle = page.getByRole("separator", { name: "Resize project navigation" });
      const width = await handle.getAttribute("aria-valuenow") ?? "";
      await handle.focus();
      await handle.press("Home");
      await expect(handle).toHaveAttribute("aria-valuenow", "220");
      for (const name of CROWD) {
        const editor = await createProfile(name);
        await page.keyboard.press("Escape");
        await expect(editor).toBeHidden();
      }
      await expect.poll(() => profileChips().evaluate((chips) => chips.scrollWidth > chips.clientWidth)).toBe(true);
      await expect(profileChip("New profile")).toBeInViewport({ ratio: 1 });
      await capture("profiles-many-narrow", theme, size);
      for (const name of CROWD) await deleteProfile(name);
      await handle.focus();
      await handle.press("Enter");
      await expect(handle).toHaveAttribute("aria-valuenow", width);
    },
  },
  {
    name: "profiles-palette",
    run: async (theme, size) => {
      await showAllProjects();
      const search = await openCommandPalette();
      await search.fill("profile");
      const commands = page.getByRole("listbox", { name: "Search results", exact: true }).getByRole("group", { name: "Profiles", exact: true });
      await expect(commands.getByRole("option")).toHaveCount(4);
      await capture("profiles-palette", theme, size, { keepFocus: true });
      await page.keyboard.press("Escape");
      await expect(search).toHaveCount(0);
    },
  },
  {
    name: "profiles-keyboard-settings",
    run: async (theme, size) => {
      await showAllProjects();
      await openSettings();
      await openSettingsCategory(page, "Keyboard");
      await settingsSettled();
      const row = page.locator('[data-setting-id="show-profile"]');
      await row.scrollIntoViewIfNeeded();
      await expect(page.locator('[data-setting-id="switch-profile"]')).toBeInViewport();
      await expect(row).toBeInViewport();
      await capture("profiles-keyboard-settings", theme, size);
      await leaveSettings();
    },
  },
];

const surfaces = profileSurfaces.map((surface): Surface => ({ ...surface, since: PROFILES_SINCE }));

captureSurfaces({
  title: "captures the profile evidence set",
  surfaces,
  launch: async () => {
    const evidence = await launchVisualEvidence({
      name: "visual-evidence-profiles",
      seedHistory: (input) => {
        seedVisualGroups(input);
        seedVisualProfiles(input);
      },
    });
    ({ page } = evidence);
    return evidence;
  },
});
