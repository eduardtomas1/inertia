// @inertia-e2e-resource isolated
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { compareReleaseVersions, RELEASE_HIGHLIGHT_VERSIONS } from "../../src/shared/release-highlights";
import { INERTIA_VERSION } from "../../src/shared/version";
import { createAppFixture } from "./support/app-fixture";

const NEWEST = [...RELEASE_HIGHLIGHT_VERSIONS].sort(compareReleaseVersions).at(-1)!;
const BUILD_CARRIES_HIGHLIGHTS = compareReleaseVersions(NEWEST, INERTIA_VERSION) <= 0;

function showcase(page: Page): Locator {
  return page.getByRole("dialog").filter({ hasText: `What’s new in Inertia ${NEWEST}` });
}

function pendingVersion(page: Page): Promise<string | null> {
  return page.evaluate(async () => (await window.inertia.getReleaseHighlights()).pendingVersion);
}

async function expectNoShowcase(page: Page): Promise<void> {
  expect(await pendingVersion(page)).toBeNull();
  await expect(showcase(page)).toHaveCount(0);
}

test("shows the release showcase once to a profile that updated, then only on request", async () => {
  test.skip(!BUILD_CARRIES_HIGHLIGHTS, `Highlights start at ${NEWEST}; this build is ${INERTIA_VERSION}.`);
  test.setTimeout(180_000);
  const app = await createAppFixture({ name: "whats-new", initialState: "conversation" });
  try {
    const statePath = join(app.testDirectory, "electron-profile", "release-highlights.json");
    const recorded = async (): Promise<unknown> => JSON.parse(await readFile(statePath, "utf8"));

    await expect.poll(recorded).toEqual({ acknowledgedVersion: INERTIA_VERSION });
    await expectNoShowcase(app.page);

    const upgrade = await app.restart({
      afterQuit: () => writeFile(statePath, JSON.stringify({ acknowledgedVersion: "0.0.97" })),
    });
    const overview = showcase(upgrade.page);
    await expect(overview).toBeVisible({ timeout: 30_000 });
    await app.resizeWindow(1280, 800);
    const current = overview.getByRole("list", { name: "In this release" });
    await expect(current.getByRole("button").last()).toBeInViewport({ ratio: 1 });
    const previous = overview.getByRole("list", { name: "Previous release 0.0.97" });
    await expect(previous.getByRole("button").last()).toBeInViewport({ ratio: 1 });
    await app.resizeWindow(760, 600);
    await app.expectNoViewportOverflow();
    await previous.getByRole("button").last().focus();
    await expect(previous.getByRole("button").last()).toBeInViewport({ ratio: 1 });
    await previous.getByRole("button", { name: "Profiles for sets of projects" }).click();
    const profiles = upgrade.page.getByRole("dialog", { name: "Profiles for sets of projects" });
    await expect(profiles).toContainText("What’s new in Inertia 0.0.97");
    await expect(profiles.getByRole("button", { name: "Next", exact: true })).toBeFocused();
    await app.expectNoViewportOverflow();
    await profiles.getByRole("button", { name: "All changes" }).click();
    await overview.getByRole("button", { name: "Live feedback from a watcher", exact: true }).click();
    await expect(overview.locator(".vg-watcher")).toBeVisible();
    await overview.getByRole("button", { name: "Skip" }).click();
    await expect.poll(recorded).toEqual({ acknowledgedVersion: INERTIA_VERSION });
    await expectNoShowcase(upgrade.page);

    const updated = await app.restart({ afterQuit: () => rm(statePath) });
    const dialog = showcase(updated.page);
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByRole("button", { name: "Take a look" })).toBeFocused();
    await expect(dialog.getByRole("status")).toContainText("1 of ");
    await dialog.getByRole("button", { name: "Take a look" }).click();
    await expect(dialog.getByRole("status")).toContainText("2 of ");
    await updated.page.keyboard.press("ArrowRight");
    await expect(dialog.getByRole("status")).toContainText("3 of ");
    await expect(dialog.locator(".whats-new-panel:not(.is-leaving) .vg-stage")).toBeVisible();
    await app.expectNoViewportOverflow();
    await dialog.getByRole("button", { name: "Skip" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(recorded).toEqual({ acknowledgedVersion: INERTIA_VERSION });

    const relaunched = await app.restart();
    await expectNoShowcase(relaunched.page);

    await relaunched.page.keyboard.press(process.platform === "darwin" ? "Meta+K" : "Control+K");
    const search = relaunched.page.getByRole("combobox", { name: "Search commands, projects, chats, and messages" });
    await search.pressSequentially("what's new");
    const tour = relaunched.page.getByRole("option", { name: /What’s new/u });
    await expect(tour).toHaveAttribute("aria-selected", "true");
    await search.fill("whats new");
    await expect(tour).toHaveAttribute("aria-selected", "true");
    await search.press("Enter");
    const reopened = showcase(relaunched.page);
    await expect(reopened).toBeVisible();
    await relaunched.page.keyboard.press("Escape");
    await expect(reopened).toHaveCount(0);

    expect(app.rendererErrors).toEqual([]);
  } finally {
    await app.close();
  }
});
