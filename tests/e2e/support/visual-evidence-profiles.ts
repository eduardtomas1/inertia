import { expect, type Locator } from "@playwright/test";
import { join } from "node:path";

import { RuntimeStore } from "../../../src/server/database";
import type { ProjectColorName } from "../../../src/shared/project-colors";
import { sidebar } from "./visual-evidence";

export const PROFILES_SINCE = "0.0.97";
export const ALL_PROJECTS = "All projects";

const mac = process.platform === "darwin";
export const SHOW_ALL_PROJECTS_KEYS = mac ? "Control+1" : "Alt+1";
export const NEXT_PROFILE_KEYS = mac ? "Meta+Alt+ArrowRight" : process.platform === "win32" ? "Control+Alt+ArrowRight" : "Alt+ArrowRight";


interface VisualProfile {
  id: string;
  name: string;
  color: ProjectColorName;
  projects: readonly string[];
}

export const BILLING_PROFILE: VisualProfile = {
  id: "2f6b1c1e-6f0a-4c58-9a51-7d0f3b0c9a11",
  name: "Billing",
  color: "teal",
  projects: ["billing-service"],
};
export const WRITING_PROFILE: VisualProfile = {
  id: "8c2f4d7a-3b9e-4e16-8f6d-1a5c7e9b2d42",
  name: "Writing",
  color: "violet",
  projects: ["docs-site"],
};

export function seedVisualProfiles(input: { testDirectory: string; workspaceDirectory: string }): void {
  const store = new RuntimeStore(join(input.testDirectory, "data", "inertia.sqlite"), input.workspaceDirectory, {
    recoverInterruptedRuns: false,
  });
  try {
    const projectIds = new Map(store.shellSnapshot().projects.map(({ id, name }) => [name, id]));
    for (const { id, name, color, projects } of [BILLING_PROFILE, WRITING_PROFILE]) {
      store.projectProfiles.create(id, {
        name,
        color,
        projectIds: projects.map((project) => {
          const projectId = projectIds.get(project);
          if (!projectId) throw new Error(`The visual evidence seed has no project named ${project}.`);
          return projectId;
        }),
      });
    }
  } finally {
    store.close();
  }
}

function profileRow(): Locator {
  return sidebar().getByRole("toolbar", { name: "Profiles", exact: true });
}

export function profileChip(name: string): Locator {
  return profileRow().getByRole("button", { name, exact: true });
}

export function profileChips(): Locator {
  return profileRow().locator(".sidebar-profile-chips");
}

export function profileEditor(name: string): Locator {
  return sidebar().page().getByRole("dialog", { name: `Edit profile ${name}`, exact: true });
}

export function profileNameField(editor: Locator): Locator {
  return editor.getByRole("textbox", { name: "Profile name", exact: true });
}

export async function showProfile(name: string): Promise<void> {
  const chip = profileChip(name);
  if (await chip.getAttribute("aria-pressed") !== "true") await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(sidebar().locator(".profile-label-pill")).toHaveCount(0);
}

export async function createProfile(name: string): Promise<Locator> {
  await profileChip("New profile").click();
  const editor = profileEditor(name);
  await expect(profileNameField(editor)).toBeFocused();
  await expect(profileChip(name)).toHaveAttribute("aria-pressed", "true");
  return editor;
}

export async function editProfile(name: string): Promise<Locator> {
  await profileChip(name).dblclick();
  const editor = profileEditor(name);
  await expect(profileNameField(editor)).toBeFocused();
  return editor;
}

export async function closeProfileEditor(editor: Locator): Promise<void> {
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await expect(editor).toBeHidden();
}

export async function askToDeleteProfile(editor: Locator, name: string): Promise<Locator> {
  await editor.getByRole("button", { name: "Delete…", exact: true }).click();
  const confirm = editor.getByRole("group", { name: `Confirm deleting ${name}`, exact: true });
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  return confirm;
}

export async function deleteProfile(name: string): Promise<void> {
  const editor = await profileEditor(name).isVisible() ? profileEditor(name) : await editProfile(name);
  const confirm = await askToDeleteProfile(editor, name);
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(profileChip(name)).toHaveCount(0);
  await expect(profileChip(ALL_PROJECTS)).toHaveAttribute("aria-pressed", "true");
}
