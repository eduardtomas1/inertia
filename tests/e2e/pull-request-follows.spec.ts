import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, test, type Page } from "@playwright/test";
import Database from "better-sqlite3";

import { apiSource, prSource } from "../helpers/pull-request-follow-github";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { chatDetailsToggle, closeChatDetails } from "./support/chat-details";
import { closeWorkspaceTools, ensureWorkspaceTools, selectWorkspaceTool } from "./support/workspace-tools";

const execute = promisify(execFile);

let app: AppFixture;
let head: string;

function setPhase(testDirectory: string, phase: string): Promise<void> {
  return writeFile(join(testDirectory, "data", "pr-observation.json"), JSON.stringify({ phase, head }), "utf8");
}

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "pull-request-follows", initialState: "conversation", githubCliSources: { api: apiSource, pr: prSource },
    beforeLaunch: async ({ workspaceDirectory, testDirectory }) => {
      const git = async (...args: string[]) => (await execute("git", args, { cwd: workspaceDirectory })).stdout.trim();
      await git("add", "sample.ts");
      await git("-c", "user.name=Inertia", "-c", "user.email=e2e@inertia.local", "-c", "commit.gpgsign=false", "commit", "-qm", "Release validation");
      await git("branch", "-m", "release/validation");
      await git("remote", "add", "origin", "https://github.com/acme/widgets.git");
      head = await git("rev-parse", "HEAD");
      await git("update-ref", "refs/remotes/origin/release/validation", head);
      await git("branch", "--set-upstream-to=origin/release/validation", "release/validation");
      await writeFile(join(testDirectory, "data", "api"), apiSource, "utf8");
      await setPhase(testDirectory, "healthy");
      const db = new Database(join(testDirectory, "data", "inertia.sqlite"));
      try {
        db.prepare("UPDATE conversations SET title = 'Verify release checks'").run();
      } finally {
        db.close();
      }
    },
  });
});

test.afterAll(async () => {
  await app?.close();
});

async function details(page: Page): Promise<void> {
  const toggle = chatDetailsToggle(page);
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await expect(page.locator(".chat-details-card")).toBeVisible();
}

async function menu(page: Page, name: string): Promise<void> {
  await details(page);
  const trigger = page.getByRole("button", { name: "Pull request actions" });
  await expect(trigger).toBeEnabled();
  await trigger.click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

test("follows a verified PR through restart, new blockers, lost access, recovery and merge", async ({ browserName: _browserName }, testInfo) => {
  let page = app.page;
  await app.resizeWindow(1440, 920);
  await closeChatDetails(page);
  await selectWorkspaceTool(await ensureWorkspaceTools(page), "Changes");
  await page.getByRole("button", { name: /^More actions for /u }).click();
  await page.getByRole("menu", { name: /^More actions for /u }).getByRole("menuitem", { name: "Confidence" }).click();
  const dialog = page.locator(".pre-merge-dialog");
  await app.resizeWindow(760, 800);
  await expect(dialog.getByRole("button", { name: "Follow this PR" })).toBeVisible();
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("follow-pr-narrow.png") });
  await dialog.getByRole("button", { name: "Follow this PR" }).click();
  await expect(dialog.getByRole("button", { name: "Stop following #834" })).toBeVisible();
  await page.mouse.move(8, 400);
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("following-pr-narrow.png") });
  await app.expectNoViewportOverflow();
  await dialog.getByRole("button", { name: "Done" }).click();
  await app.resizeWindow(1440, 920);
  await closeWorkspaceTools(page);
  await details(page);
  await expect(page.getByRole("button", { name: /PR #834 · Required checks passed/u })).toBeVisible();
  await expect(page.locator('[data-work-status="pull-request"]')).toHaveCount(0);

  ({ page } = await app.restart({ afterQuit: async () => {
    await setPhase(app.testDirectory, "failed");
    const db = new Database(join(app.testDirectory, "data", "inertia.sqlite"));
    try {
      expect(db.prepare("UPDATE pull_request_follows SET next_poll_at = 0 WHERE repository = 'acme/widgets' AND number = 834").run().changes).toBe(1);
    } finally {
      db.close();
    }
  } }));
  await app.resizeWindow(1440, 920);
  const active = page.locator(".activity-thread.is-active");
  const alert = page.locator('[data-status-kind="notice"]');
  const message = page.getByRole("textbox", { name: "Message" });
  await expect(active).toHaveAttribute("data-work-section", "needs-you", { timeout: 30_000 });
  await expect(active).toContainText("PR #834 · Failed · merge-ready");
  await expect(alert).toContainText("PR #834 · Failed · merge-ready");
  await expect(message).toHaveValue("");
  await details(page);
  await expect(page.getByRole("button", { name: /^PR #834 · Failed · merge-ready/u })).toBeVisible();
  await page.mouse.move(8, 400);
  const path = testInfo.outputPath("followed-pr-needs-you.png");
  await page.screenshot({ animations: "disabled", path });
  await testInfo.attach("Followed pull request in Needs you", { path, contentType: "image/png" });
  await app.expectNoViewportOverflow();
  await closeChatDetails(page);

  await message.fill("Please explain the release status.");
  await alert.getByRole("button", { name: "Draft request" }).click();
  await expect(message).toHaveValue(/^Please explain the release status\.\n\nPlease investigate the blockers on https:\/\/github\.com\/acme\/widgets\/pull\/834/u);
  await alert.getByRole("button", { name: "View evidence" }).click();
  const evidence = page.locator(".pre-merge-dialog");
  await expect(evidence.getByRole("heading", { name: "Pull request #834" })).toBeVisible();
  await expect(evidence.locator(".pre-merge-summary dd").first()).toHaveAttribute("data-state", "failed");
  await evidence.getByRole("button", { name: "Done" }).click();
  await expect(active).not.toHaveAttribute("data-work-section", "needs-you");
  await menu(page, "Refresh");
  await expect(page.getByRole("button", { name: /PR #834 · Required check failed/u })).toBeVisible();
  await expect(alert).toHaveCount(0);

  await setPhase(app.testDirectory, "signed-out");
  await menu(page, "Refresh");
  await expect(page.getByRole("button", { name: /PR #834 · Last checked/u })).toBeVisible();
  await expect(active).not.toHaveAttribute("data-work-section", "needs-you");
  await setPhase(app.testDirectory, "review");
  await menu(page, "Retry");
  await expect(alert).toContainText("Changes requested");
  await closeChatDetails(page);
  await alert.getByRole("button", { name: "Dismiss pull request alert" }).click();
  await expect(alert).toHaveCount(0);
  await setPhase(app.testDirectory, "conflict");
  await menu(page, "Refresh");
  await expect(alert).toContainText("Merge conflict");
  await setPhase(app.testDirectory, "new-head");
  await menu(page, "Refresh");
  await expect(alert).toContainText("Failed · merge-ready");
  await setPhase(app.testDirectory, "merged");
  await menu(page, "Refresh");
  await expect(page.getByRole("button", { name: /PR #834 · Merged/u })).toBeVisible();
  await expect(alert).toHaveCount(0);
  await menu(page, "Remove link");
  await expect(page.getByRole("button", { name: "Pull request actions" })).toHaveCount(0);
  await expect(message).toHaveValue(/Please investigate the blockers/u);
  expect(app.rendererErrors).toEqual([]);
});
