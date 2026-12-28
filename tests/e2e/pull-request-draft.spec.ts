import { expect, test } from "@playwright/test";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { createAppFixture } from "./support/app-fixture";
import { ensureWorkspaceTools, selectWorkspaceTool } from "./support/workspace-tools";

const exec = promisify(execFile);
const repository = "studio/catalog";
const branch = "search/compact-index";
const link = "https://media.example.com/search/results.gif";
const prUrl = `https://github.com/${repository}/pull/42`;
const template = "## Verification\n\n- [ ] Compare the search results before and after.";

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await exec("git", ["-c", "user.name=Inertia", "-c", "user.email=fixture@example.com", ...args],
    { cwd, timeout: 15_000, maxBuffer: 64 * 1024 })).stdout.trim();
}

const api = String.raw`
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { query, variables } = JSON.parse(readFileSync(0, "utf8"));
if (!process.argv.includes("graphql") || !query.startsWith("query PullRequestDraft")
  || variables.owner + "/" + variables.name !== "${repository}" || variables.head !== "refs/heads/${branch}") process.exit(1);
const revision = name => execFileSync("git", ["rev-parse", "refs/remotes/origin/" + name], { encoding: "utf8" }).trim();
const body = ${JSON.stringify(template)};
const oid = "3".repeat(40);
const target = { oid: revision("main") };
if (query.includes("file(path:")) {
  for (const match of query.matchAll(/(template\d+): file\(path: "([^"]+)"\)/g)) {
    target[match[1]] = match[2] === ".github/PULL_REQUEST_TEMPLATE.md"
      ? { path: match[2], oid, type: "blob", mode: 33188, size: Buffer.byteLength(body) } : null;
  }
}
process.stdout.write(JSON.stringify({ data: { repository: {
  id: "R_fixture", nameWithOwner: "${repository}",
  head: { name: "${branch}", target: { oid: revision("${branch}") } },
  defaultBranchRef: { name: "main", target },
  blob: variables.oid === oid ? { oid, text: body, byteSize: Buffer.byteLength(body), isBinary: false, isTruncated: false } : null
} } }));
`;

const pr = String.raw`
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
if (args[0] !== "create" || args[args.indexOf("--repo") + 1] !== "github.com/${repository}"
  || !args.includes("--body-file")) process.exit(1);
appendFileSync(".git/pr-create.jsonl", JSON.stringify({ args, body: readFileSync(0, "utf8") }) + "\n");
process.stdout.write("${prUrl}\n");
`;

test("drafts a PR, reviews evidence after a push and sends exactly the preview", async ({ browserName: _browserName }, testInfo) => {
  test.setTimeout(180_000);
  const index = Array.from({ length: 140 }, (_, i) => ({ id: i, name: `Product ${i}`, category: "Home" }));
  const path = "docs/search-index.json";
  const app = await createAppFixture({
    name: "Catalog search", initialState: "conversation", githubCliSources: { api, pr },
    beforeLaunch: async ({ workspaceDirectory: cwd }) => {
      await git(cwd, "branch", "-m", branch);
      await git(cwd, "remote", "add", "origin", `https://github.com/${repository}.git`);
      await writeFile(join(cwd, path), JSON.stringify(index, null, 2));
      await git(cwd, "add", "--", path, "sample.ts");
      await git(cwd, "commit", "-qm", "Index the catalog");
      await git(cwd, "update-ref", "refs/remotes/origin/main", "HEAD");
      await writeFile(join(cwd, path), JSON.stringify(index));
      await git(cwd, "commit", "-qm", "Compact the search index", "--", path);
      await git(cwd, "update-ref", `refs/remotes/origin/${branch}`, "HEAD");
      await git(cwd, "branch", "--set-upstream-to", `origin/${branch}`);
    },
  });
  const { page, workspaceDirectory: cwd } = app;
  try {
    await app.electronApp.evaluate(({ shell }) => {
      const opened: string[] = [];
      Reflect.set(globalThis, "__draftLinks", opened);
      Reflect.set(shell, "openExternal", async (url: string) => { opened.push(url); });
    });
    const requests: string[] = [];
    page.on("request", (request) => { if (request.url().startsWith("https://media.example.com")) requests.push(request.url()); });
    const before = await git(cwd, "cat-file", "-s", `refs/remotes/origin/main:${path}`);
    const after = await git(cwd, "cat-file", "-s", `HEAD:${path}`);
    const original = await git(cwd, "rev-parse", "HEAD");
    const receipt = join(cwd, ".git", "pr-create.jsonl");
    await app.resizeWindow(1280, 960);
    await selectWorkspaceTool(await ensureWorkspaceTools(page), "Changes");
    const trigger = page.getByRole("button", { name: /^More actions for /u });
    await trigger.click();
    await page.getByRole("menu", { name: /^More actions for /u }).getByRole("menuitem", { name: "PR", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Create GitHub pull request" });
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    const field = (name: string) => dialog.getByRole("textbox", { name, exact: true });
    const capture = async (label: string, theme: "dark" | "light"): Promise<void> => {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.style.colorScheme = theme;
      }, theme);
      await page.mouse.move(8, 400);
      const clip = await dialog.boundingBox();
      expect(clip).not.toBeNull();
      const screenshot = testInfo.outputPath(`${label}.png`);
      await page.screenshot({ path: screenshot, animations: "disabled", clip: clip! });
      await testInfo.attach(label, { path: screenshot, contentType: "image/png" });
    };
    await expect(field("Title")).toBeFocused();
    await field("Title").fill("Reduce the catalog search index");
    const summary = "Keep the same results while downloading a smaller search index.";
    await field("Description").fill(summary);
    await field("Description").evaluate((editor: HTMLTextAreaElement) => {
      editor.setSelectionRange(editor.value.length, editor.value.length);
    });
    await button("Insert template").press("Enter");
    await expect(field("Description")).toHaveValue(`${summary}\n\n${template}`);
    await expect(field("Description")).toBeFocused();
    await field("Description").fill(`${summary}\n\n${template.replace("[ ]", "[x]")}`);
    await page.keyboard.press("Tab");
    await expect(button("Add evidence")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(button("Add link")).toBeEnabled();
    await expect(button("Add evidence")).toBeFocused();
    await page.keyboard.press("Tab");
    const check = button("Check revision");
    await expect(check).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(check).toBeEnabled();
    await expect(check).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(button("Add link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(field("Capture link")).toBeFocused();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await field("Capture link").fill(link.slice(0, -3));
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
    await page.keyboard.type("gif");
    await expect(check).toBeEnabled();
    await expect(field("Capture link")).toBeFocused();
    await expect(field("Capture link")).toHaveValue(link);
    const main = "refs/remotes/origin/main";
    const base = await git(cwd, "rev-parse", main);
    const movedBase = await git(cwd, "commit-tree", `${base}^{tree}`, "-p", base, "-m", "Update the base");
    await git(cwd, "update-ref", main, movedBase);
    await button("Create pull request").press("Enter");
    await expect(dialog.getByRole("alert")).toContainText(`The base moved from ${base.slice(0, 8)} to ${movedBase.slice(0, 8)}`);
    await expect(button("Keep")).toBeFocused();
    await expect(button("Create pull request")).toBeDisabled();
    await expect(readFile(receipt, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await page.keyboard.press("Tab");
    await expect(button("Remove evidence")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(check).toBeFocused();
    await expect(field("Capture link")).toHaveCount(0);
    await expect(field("Description")).toHaveValue(`${summary}\n\n${template.replace("[ ]", "[x]")}`);
    await git(cwd, "update-ref", main, base);
    await page.keyboard.press("Enter");
    await expect(check).toBeEnabled();
    await expect(dialog.locator(".pr-source")).toContainText(base.slice(0, 8));
    await expect(check).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(button("Add link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(field("Capture link")).toBeFocused();
    await dialog.getByRole("combobox", { name: "Capture type" }).selectOption("GIF");
    await field("Capture link").fill(link);
    await button("Add measurement").press("Enter");
    await expect(field("Measurement name")).toBeFocused();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await field("Measurement name").fill("Search index");
    await field("Before").fill(before);
    await field("After").fill(after);
    await field("Unit").fill("bytes");
    await expect(button("Create pull request")).toBeEnabled();
    await capture("pull-request-evidence-dark", "dark");
    await button("Preview").click();
    const preview = await field("Final description").inputValue();
    expect(preview).toContain(`| Search index | ${before} | ${after} | bytes |`);
    expect(preview).toContain(link);
    expect(preview).toContain(original);
    expect(preview).toContain("[x]");
    await expect(dialog.locator("img,video,iframe")).toHaveCount(0);
    await capture("pull-request-preview-light", "light");
    await app.resizeWindow(760, 800);
    await expect.poll(async () => dialog.evaluate((surface) => {
      const body = surface.querySelector(".dialog-shell-body")!;
      return surface.scrollWidth <= surface.clientWidth + 1 && body.scrollWidth <= body.clientWidth + 1
        && [...surface.querySelectorAll("h2, .dialog-shell-footer button, .dialog-shell-close")].every((target) => {
          const box = target.getBoundingClientRect();
          return target.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        });
    })).toBe(true);
    await app.expectNoViewportOverflow();
    await git(cwd, "commit", "--allow-empty", "-qm", "Refine the catalog search");
    await git(cwd, "update-ref", `refs/remotes/origin/${branch}`, "HEAD");
    const current = await git(cwd, "rev-parse", "HEAD");
    await expect(check).toBeEnabled();
    await check.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText(`The branch is now ${current.slice(0, 8)}`);
    await expect(button("Create pull request")).toBeDisabled();
    await expect(readFile(receipt, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(check).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(button("Keep")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(check).toBeFocused();
    const kept = await field("Final description").inputValue();
    expect(kept).toContain("Earlier evidence");
    expect(kept).toContain(original);
    expect(kept).toContain(current);
    await button("Create pull request").press("Enter");
    await expect(dialog).toBeHidden({ timeout: 45_000 });
    const rows = (await readFile(receipt, "utf8")).trim().split("\n");
    expect(rows).toHaveLength(1);
    const submitted = JSON.parse(rows[0]);
    expect(submitted.body).toBe(kept);
    expect(submitted.args).toEqual(["create", "--repo", `github.com/${repository}`, "--title", "Reduce the catalog search index",
      "--body-file", "-", "--head", branch, "--base", "main", "--draft"]);
    expect(await app.electronApp.evaluate(() => Reflect.get(globalThis, "__draftLinks"))).toEqual([prUrl]);
    expect(requests).toEqual([]);
    expect(app.rendererErrors).toEqual([]);
  } finally {
    await app.close();
  }
});
