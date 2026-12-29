import { expect, test } from "@playwright/test";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { providerNativeBackendProfile } from "../../src/shared/model-routing";
import { finding, other, writeReviewTeamProvider } from "../helpers/review-team-provider";
import { createAppFixture } from "./support/app-fixture";
import { attachRuntimeLifecycleFailureDiagnostic } from "./support/runtime-lifecycle-diagnostics";
import { ensureWorkspaceTools, selectWorkspaceTool } from "./support/workspace-tools";

test("saves a six-person review team and drafts one verified finding without sending", async ({ browserName: _browserName }, testInfo) => {
  test.setTimeout(240_000);
  const environment: Record<string, string> = { OPENAI_API_KEY: "", CODEX_API_KEY: "", CODEX_ACCESS_TOKEN: "" };
  const app = await createAppFixture({
    name: "Parser review",
    initialState: "conversation",
    additionalEnvironment: environment,
    beforeLaunch: async ({ testDirectory, workspaceDirectory }) => {
      const receipts = join(testDirectory, "receipts");
      const releases = join(testDirectory, "releases");
      const home = join(testDirectory, "codex-home");
      await mkdir(receipts);
      await mkdir(releases);
      await mkdir(home);
      environment.CODEX_HOME = home;
      await writeFile(join(home, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { account_id: "fixture" } }));
      await writeFile(join(home, "config.toml"), 'cli_auth_credentials_store = "file"\n');
      const binary = writeReviewTeamProvider(join(testDirectory, "provider-bin"), receipts, releases);
      environment.INERTIA_PACKAGE_SMOKE_CODEX_EXPECTED = binary;
      await writeFile(join(workspaceDirectory, "sample.ts"), [
        "export const version = '0.0.1';",
        "export const first = (tokens: string[]) => tokens[0].trim();",
        "export const count = (tokens: string[]) => tokens.length;",
        "",
      ].join("\n"));
      const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory);
      try {
        store.updateSettings({ codexBinaryPath: binary });
        store.updateConversation(store.shellSnapshot().conversations[0]!.id, { title: "Check the expression parser" });
      } finally {
        store.close();
      }
    },
  });
  const { page } = app;
  try {
    await app.resizeWindow(1280, 900);
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Preserve the public API.");
    await selectWorkspaceTool(await ensureWorkspaceTools(page), "Changes");
    const trigger = page.getByRole("button", { name: /^More actions for /u });
    const dialog = page.locator("body > .dialog-backdrop .review-team-dialog");
    const open = async () => {
      await trigger.click();
      const action = page.getByRole("menuitem", { name: "Review with team…" });
      await expect(action).not.toHaveAttribute("aria-disabled", "true");
      await action.click();
      await expect(dialog).toBeVisible();
    };
    await open();
    await dialog.getByRole("button", { name: "New team" }).click();
    await dialog.getByLabel("Team name").fill("Release review");
    const add = dialog.getByRole("button", { name: "Add group" });
    const codex = providerNativeBackendProfile("codex");
    const provider = dialog.getByLabel("Provider 1", { exact: true });
    await provider.selectOption(codex.id, { timeout: 45_000 });
    const backendName = await provider.locator("option:checked").innerText();
    await dialog.getByLabel("Model 1").selectOption("atlas", { timeout: 45_000 });
    await dialog.getByLabel("Effort 1").selectOption("high");
    await dialog.getByLabel("Count 1").selectOption("3");
    await add.click();
    await dialog.getByLabel("Provider 2", { exact: true }).selectOption(codex.id);
    await dialog.getByLabel("Model 2").selectOption("comet");
    await dialog.getByLabel("Effort 2").selectOption("high");
    await dialog.getByLabel("Count 2").selectOption("3");
    await app.resizeWindow(1040, 780);
    await app.expectNoViewportOverflow();
    await page.mouse.move(8, 400);
    await page.screenshot({ path: testInfo.outputPath("review-team-editor.png"), animations: "disabled" });
    await app.resizeWindow(1280, 900);
    await dialog.getByRole("button", { name: "Save team" }).click();
    const start = dialog.getByRole("button", { name: "Start 6 reviews" });
    await expect(start).toBeEnabled({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await open();
    await expect(start).toBeEnabled({ timeout: 30_000 });
    await expect(dialog.getByText(`3 × ${backendName} · Atlas · High effort`)).toBeVisible();
    await expect(dialog.getByText(`3 × ${backendName} · Comet · High effort`)).toBeVisible();
    await expect(dialog.getByText(/6 reviewers · 1 file · commit/u)).toBeVisible();
    const refresh = dialog.getByRole("button", { name: "Refresh teams and diff" });
    await refresh.click();
    await expect(refresh).not.toHaveAttribute("aria-disabled", "true");
    await expect(refresh).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await open();
    await expect(start).toBeEnabled({ timeout: 30_000 });
    await page.mouse.move(8, 400);
    await page.screenshot({ path: testInfo.outputPath("review-team-plan.png"), animations: "disabled" });
    await start.click();
    const receipts = join(app.testDirectory, "receipts");
    await expect.poll(() => readdir(receipts), { timeout: 60_000 }).toHaveLength(6);
    const progress = dialog.getByRole("progressbar", { name: "Reviews settled" });
    const admitted = await readdir(receipts);
    for (const [index, receipt] of admitted.entries()) {
      await expect(progress).toHaveAttribute("value", String(index), { timeout: 15_000 });
      await writeFile(join(app.testDirectory, "releases", receipt), "");
    }
    await expect(dialog.getByRole("button", { name: "Review again" })).toBeFocused({ timeout: 30_000 });
    expect(await dialog.getByText(/\d+ of 6 finished/u).textContent()).toBe("6 of 6 finished");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await open();
    await expect(dialog.getByText("6 of 6 finished")).toBeVisible();
    await expect(dialog.getByText("Found by 3")).toHaveCount(2);
    const selected = dialog.getByRole("checkbox", { name: finding });
    await expect(selected).not.toBeChecked();
    const draft = dialog.getByRole("button", { name: "Draft fixes for this chat" });
    await expect(draft).toBeDisabled();
    await selected.check();
    await expect(draft).toBeEnabled();
    await page.mouse.move(8, 400);
    await page.screenshot({ path: testInfo.outputPath("review-team-findings.png"), animations: "disabled" });
    await app.resizeWindow(1040, 780);
    await app.expectNoViewportOverflow();
    expect(await dialog.evaluate((node) => {
      const bounds = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2));
    })).toBe(true);
    await draft.click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(composer).toHaveValue(/Preserve the public API\.[\s\S]*Empty expressions throw/u);
    expect(await composer.inputValue()).not.toContain(other);
    const calls = await Promise.all((await readdir(receipts)).map(async (name) =>
      JSON.parse(await readFile(join(receipts, name), "utf8")) as { model: string; diff: string }));
    expect(calls.map(({ model }) => model).sort()).toEqual(["atlas", "atlas", "atlas", "comet", "comet", "comet"]);
    expect(new Set(calls.map(({ diff }) => diff)).size).toBe(1);
    expect(calls[0]?.diff).toContain("+export const first");
    for (const call of calls) expect(call).toMatchObject({
      effort: "high", sandbox: "read-only", policy: { type: "readOnly", networkAccess: false }, tools: [],
    });
    expect(app.rendererErrors).toEqual([]);
  } catch (error) {
    await attachRuntimeLifecycleFailureDiagnostic(testInfo, async () => (await app.runtimeSnapshot()).websocketUrl);
    throw error;
  } finally {
    await app.close();
  }
});
