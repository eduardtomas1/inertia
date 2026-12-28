// @inertia-e2e-resource isolated
import { expect, test, type Locator } from "@playwright/test";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { mixedPreMergeChecks } from "../helpers/pre-merge-checks";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { ensureWorkspaceTools, selectWorkspaceTool } from "./support/workspace-tools";

const execFileAsync = promisify(execFile);
const pullRequestUrl = "https://github.com/eduardtomas1/inertia/pull/834";

const fixtureSource = String.raw`
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const scenario = existsSync(".pre-merge-state") ? readFileSync(".pre-merge-state", "utf8").trim() : "exact";
const attention = scenario === "attention";
const repository = "eduardtomas1/inertia";
const identity = {
  number: 834, state: "OPEN", headRefOid: head,
  headRefName: "feature/confidence", headRepository: { nameWithOwner: repository },
  baseRefName: "main", baseRefOid: "b".repeat(40),
  updatedAt: "2026-08-22T16:00:00.000Z",
};
const mixed = ${JSON.stringify(mixedPreMergeChecks)};
const checks = attention ? [
  { name: "merge-ready", workflowName: "CI", status: "COMPLETED", conclusion: "FAILURE" },
  { name: "Linux x64", workflowName: "CI", status: "COMPLETED", conclusion: "SUCCESS" },
  { name: "Windows x64", workflowName: "CI", status: "COMPLETED", conclusion: "SKIPPED" },
] : scenario === "exact" ? mixed.filter(check => check.conclusion === "SUCCESS") : mixed;
const print = value => process.stdout.write(JSON.stringify(value));
`;

const prSource = fixtureSource + String.raw`
print({
  ...identity,
  url: "${pullRequestUrl}",
  title: "Show required checks and platform coverage",
  isDraft: attention,
  mergeStateStatus: attention ? "BLOCKED" : "CLEAN",
  reviewDecision: attention ? "CHANGES_REQUESTED" : "APPROVED",
  changedFiles: 7,
  body: "## Verification\n\n- npm run check\n\nThis is author-entered PR text.",
  files: [
    { path: "src/server/git/github-pre-merge.ts", additions: 412, deletions: 0 },
    { path: "src/shared/contracts/git.ts", additions: 103, deletions: 0 },
    { path: "src/renderer/src/components/PreMergeConfidenceDialog.tsx", additions: 386, deletions: 0 },
    { path: "src/renderer/src/components/PreMergeChecks.tsx", additions: 44, deletions: 0 },
    { path: "src/renderer/src/components/PreMergeConfidenceDialog.css", additions: 150, deletions: 0 },
    { path: "tests/server/github-pre-merge.test.ts", additions: 188, deletions: 0 },
    { path: "tests/renderer/pre-merge-confidence-dialog.dom.test.tsx", additions: 210, deletions: 0 }
  ],
  statusCheckRollup: checks,
});
`;

const apiSource = fixtureSource + String.raw`
if (process.argv.some(arg => arg.endsWith("/branches/main"))) {
  if (scenario === "permission") {
    process.stderr.write("HTTP 403: Resource not accessible");
    process.exitCode = 1;
  } else {
    print({
      name: "main", protected: true, commit: { sha: "c".repeat(40) },
      protection: { required_status_checks: {
        contexts: ["merge-ready"], checks: [{ context: "merge-ready", app_id: 15368 }],
      } },
    });
  }
} else if (process.argv.includes("graphql")) {
  const request = JSON.parse(readFileSync(0, "utf8"));
  const nodes = attention ? [{
    id: "codex-thread-1",
    isResolved: false,
    isOutdated: false,
    path: "src/server/git/github-pre-merge.ts",
    line: 218,
    comments: { nodes: [{
      author: { login: "chatgpt-codex-connector" },
      body: "Keep the final GitHub head revalidation tied to the review-thread evidence.",
      url: "${pullRequestUrl}#discussion_r1"
    }] }
  }] : [];
  const page = nodes => ({ nodes, totalCount: nodes.length, pageInfo: { hasNextPage: false } });
  const required = {
    baseRef: {
      name: "main",
      target: { oid: "c".repeat(40) },
      refUpdateRule: { requiredStatusCheckContexts: ["merge-ready"] },
      rules: page([]),
    },
    potentialMergeCommit: null,
    commits: { nodes: [{ commit: { oid: head, statusCheckRollup: {
      contexts: page(checks.map(check => ({
        ...check, __typename: "CheckRun", pendingDeploymentRequest: null,
        isRequired: check.name === "merge-ready" && scenario !== "wrong-source",
        checkSuite: { app: { databaseId: scenario === "wrong-source" ? 9 : 15368 } },
        detailsUrl: "https://github.com/eduardtomas1/inertia/actions/runs/52172551524/job/161350692304",
      }))),
    } } }] },
  };
  const fields = request.query.includes("reviewThreads") ? { reviewThreads: page(nodes) } : required;
  print({ data: { repository: { nameWithOwner: repository, pullRequest: { ...identity, ...fields } } } });
} else {
  print([{
    number: identity.number,
    state: "open",
    head: { ref: identity.headRefName, sha: head, repo: { full_name: repository } },
    base: { ref: "main", repo: { full_name: repository, html_url: "https://github.com/" + repository } },
  }]);
}
`;

let app!: AppFixture;
let page!: AppFixture["page"];

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "pre-merge-confidence",
    initialState: "conversation",
    githubCliSources: {
      pr: prSource,
      api: apiSource,
      excludedFiles: [".pre-merge-state"],
    },
    beforeLaunch: async ({ workspaceDirectory }) => {
      await execFileAsync("git", ["add", "sample.ts"], { cwd: workspaceDirectory });
      await execFileAsync("git", [
        "-c", "user.name=Inertia", "-c", "user.email=e2e@inertia.local",
        "commit", "-qm", "Feature head",
      ], { cwd: workspaceDirectory });
      await execFileAsync("git", [
        "branch", "-m", "feature/confidence",
      ], { cwd: workspaceDirectory });
      await execFileAsync("git", [
        "remote", "add", "origin", "https://github.com/eduardtomas1/inertia.git",
      ], { cwd: workspaceDirectory });
    },
  });
  page = app.page;
});

test.afterAll(async () => {
  await app.close();
});

async function expectVisibleTargets(dialog: Locator, width: number): Promise<void> {
  await app.resizeWindow(width, 880);
  await expect.poll(async () => dialog.evaluate((surface) => {
    const problems: string[] = [];
    const bounds = surface.getBoundingClientRect();
    const scroll = surface.querySelector(".pre-merge-scroll")!;
    if (bounds.left < 0 || bounds.right > innerWidth + 1 || bounds.top < 0 || bounds.bottom > innerHeight + 1) {
      problems.push("dialog outside the window");
    }
    if (surface.scrollWidth > surface.clientWidth + 1 || scroll.scrollWidth > scroll.clientWidth + 1) {
      problems.push("horizontal overflow");
    }
    for (const selector of [
      "#pre-merge-title", ".pre-merge-summary dt", ".pre-merge-summary dd",
      ".pre-merge-summary .pre-merge-check-link", ".dialog-shell-footer time",
      "button[aria-label='Refresh pre-merge evidence']", "button[aria-label='Close pre-merge confidence']",
      ".dialog-shell-footer .secondary-button", ".dialog-shell-footer .primary-button",
    ]) {
      const target = surface.querySelector(selector);
      if (!target) {
        problems.push(`missing ${selector}`);
        continue;
      }
      const box = target.getBoundingClientRect();
      const left = document.elementFromPoint(box.left + 1, box.top + 6);
      const center = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!box.width || !box.height || !target.contains(center) || (!target.matches("button") && !target.contains(left))) {
        problems.push(`covered ${selector}`);
      }
    }
    return problems;
  }), { message: `Confidence text and actions should accept hits at ${width}px` }).toEqual([]);
  await app.expectNoViewportOverflow();
}

test("separates required and strict results across Electron widths, refreshes and keyboard navigation", async ({ browserName: _browserName }, testInfo) => {
  const capture = async (label: string): Promise<void> => {
    await page.mouse.move(8, 400);
    const path = testInfo.outputPath(`${label}.png`);
    await page.screenshot({ animations: "disabled", path });
    await testInfo.attach(label, { path, contentType: "image/png" });
  };
  const setScenario = async (name: string): Promise<void> => {
    await writeFile(join(app.workspaceDirectory, ".pre-merge-state"), name, "utf8");
  };
  await app.resizeWindow(1440, 920);
  await selectWorkspaceTool(await ensureWorkspaceTools(page), "Changes");
  const trigger = page.getByRole("button", { name: /^More actions for /u });
  await trigger.click();
  await page.getByRole("menu", { name: /^More actions for /u })
    .getByRole("menuitem", { name: "Confidence" }).click();
  const dialog = page.locator(".pre-merge-dialog");
  const header = dialog.getByRole("heading", { name: "Pull request #834" });
  const required = dialog.locator(".pre-merge-summary dd").first();
  const strict = dialog.locator(".pre-merge-summary dd").nth(3);
  const refresh = dialog.getByRole("button", { name: "Refresh pre-merge evidence" });
  const close = dialog.getByRole("button", { name: "Close pre-merge confidence" });
  const done = dialog.getByRole("button", { name: "Done" });
  await expect(header).toBeVisible();
  await expect(required).toHaveAttribute("data-state", "passed");
  await expect(strict).toHaveText(/Met/u);
  await expect(close).toBeFocused();
  await expect(dialog.getByText("0 Codex · 0 other unresolved")).toBeVisible();
  await expect(dialog.getByText("No authoritative bundle delta", { exact: false })).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
    document.documentElement.style.colorScheme = "dark";
  });
  await capture("pre-merge-confidence-exact-dark-wide");

  await setScenario("mixed");
  await page.keyboard.press("Shift+Tab");
  await expect(refresh).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("23 passed · 7 skipped")).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(required).toHaveAttribute("data-state", "passed");
  await expect(required).toContainText("merge-ready");
  await expect(strict).toContainText("Not met");
  await expect(dialog.getByText("Not proven", { exact: true })).toBeVisible();
  for (const text of ["4 passed · 2 skipped", "9 passed · 1 skipped", "6 passed · 1 skipped"]) {
    await expect(dialog.getByText(text, { exact: true })).toBeVisible();
  }
  await page.keyboard.press("Shift+Tab");
  await expect(done).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(refresh).toBeFocused();
  await header.click();

  for (const width of [1440, 1366, 1344, 1280, 1200, 1100, 1024, 960, 760, 700]) {
    await expectVisibleTargets(dialog, width);
    if (width === 1280) await capture("pre-merge-confidence-mixed-dark-1280");
  }
  await app.resizeWindow(1280, 880);
  const disclosure = dialog.getByText("Skipped jobs (7)");
  await disclosure.click();
  await expect(dialog.getByText("Linux interaction and lifecycle", { exact: true })).toBeVisible();
  await expect(disclosure).toBeFocused();
  await page.keyboard.press("Space");
  await expect(dialog.getByText("Linux interaction and lifecycle", { exact: true })).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("Linux interaction and lifecycle", { exact: true })).toBeVisible();

  const checkedAt = await dialog.locator("time").getAttribute("datetime");
  await setScenario("permission");
  await refresh.click();
  await expect(dialog.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(required).toContainText("Unknown");
  await expect(dialog.locator("time")).toHaveAttribute("datetime", checkedAt!);
  await app.resizeWindow(760, 800);
  await capture("pre-merge-confidence-unavailable-dark-narrow");
  await setScenario("wrong-source");
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(required).toHaveAttribute("data-state", "missing");
  await expect(dialog.getByText(/Expected GitHub App #15368/u)).toBeVisible();
  await capture("pre-merge-confidence-missing-dark-narrow");

  await setScenario("attention");
  await refresh.click();
  await expect(required).toHaveAttribute("data-state", "failed");
  await expect(header).toBeVisible();
  await expect(required.getByRole("button", { name: "Open merge-ready on GitHub" })).toBeVisible();
  const reasons = strict.getByText("8 reasons");
  await expect(strict.getByText("The pull request is still a draft.")).toBeVisible();
  await expect(dialog.getByText("1 Codex · 0 other unresolved")).toBeVisible();
  await expect(dialog.getByText("macOS coverage is missing.")).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.style.colorScheme = "light";
  });
  await app.resizeWindow(1440, 920);
  await dialog.locator(".pre-merge-thread-list").scrollIntoViewIfNeeded();
  await expect(dialog.getByText("Keep the final GitHub head revalidation", { exact: false })).toBeVisible();
  await capture("pre-merge-confidence-codex-thread-light-wide");
  await app.resizeWindow(760, 800);
  await dialog.locator(".pre-merge-scroll").evaluate((element) => { element.scrollTop = 0; });
  await expect(dialog.getByText("Release", { exact: true })).toBeVisible();
  await expect(done).toBeVisible();
  await app.expectNoViewportOverflow();
  await capture("pre-merge-confidence-blocked-light-narrow");
  await reasons.focus();
  await page.keyboard.press("Enter");
  await expect(strict.getByText("The pull request is still a draft.")).toBeHidden();
  await page.keyboard.press("Space");
  await expect(strict.getByText("The pull request is still a draft.")).toBeVisible();
  await app.resizeWindow(1440, 920);
  await expect(trigger).toBeVisible();
  await refresh.focus();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(app.rendererErrors).toEqual([]);
});
