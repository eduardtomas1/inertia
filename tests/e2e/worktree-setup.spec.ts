import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { RuntimeStore } from "../../src/server/database";
import { defaultProjectPreferences } from "../../src/shared/project-preference-defaults";
import { writeNodeFlagExecutable } from "../helpers/portable-provider-fixture";
import { createAppFixture } from "./support/app-fixture";
import { openSettingsCategory } from "./support/settings-navigation";

const provider = `
const fs = require("node:fs");
const path = require("node:path");
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
if (process.argv.includes("--version")) { console.log("codex-cli 0.124.0"); process.exit(0); }
if (process.argv.includes("--help")) { console.log("Usage: codex app-server [OPTIONS] - Run the app server"); process.exit(0); }
if (process.argv.includes("login")) { console.log("Logged in using ChatGPT"); process.exit(0); }
const threadId = "setup-thread";
let requestedCwd;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  if (method === "initialize") return reply({ userAgent: "worktree-setup" });
  if (method === "config/read") return reply({ config: {} });
  if (method === "model/list") return reply({ data: [], nextCursor: null });
  if (method === "account/rateLimits/read") return reply({ rateLimits: null, rateLimitsByLimitId: null });
  if (method === "thread/goal/get") return reply({ goal: null });
  if (method === "thread/start" || method === "thread/resume") {
    requestedCwd = params.cwd;
    return reply({ thread: { id: threadId }, cwd: requestedCwd, model: "fixture", serviceTier: params.serviceTier ?? null });
  }
  if (method === "turn/start") {
    const turn = { id: "setup-turn", status: "inProgress", items: [], error: null };
    reply({ turn });
    send({ method: "turn/started", params: { threadId, turn } });
    const sameCheckout = typeof requestedCwd === "string" && fs.existsSync(requestedCwd)
      && path.relative(fs.realpathSync.native(process.cwd()), fs.realpathSync.native(requestedCwd)) === "";
    const linked = fs.existsSync(".git") && fs.statSync(".git").isFile();
    const marker = linked && fs.existsSync(".workspace-prepared") ? fs.readFileSync(".workspace-prepared", "utf8") : "";
    const receipt = !sameCheckout ? "Thread and process folders differ" : !linked ? "Expected a linked worktree"
      : marker !== "11" ? "Setup marker missing or incomplete" : "Workspace receipt " + marker;
    if (marker === "11") fs.writeFileSync(".workspace-provider-proof", JSON.stringify({ sameCheckout, linked }));
    send({ method: "item/agentMessage/delta", params: {
      threadId, turnId: turn.id, itemId: "setup-answer", delta: receipt,
    } });
    return send({ method: "turn/completed", params: { threadId, turn: { ...turn, status: "completed" } } });
  }
  if (id !== undefined) send({ id, error: { code: -32601, message: "Method not found" } });
});
`;

test("trusts a saved action and retries a failed setup without losing the worktree or prompt", async ({ browserName: _browserName }, testInfo) => {
  const marker = ".workspace-prepared";
  const script = "const fs = require('node:fs'); fs.appendFileSync('.workspace-prepared', '1'); if (fs.statSync('.workspace-prepared').size === 1) process.exit(1)";
  const action = { id: randomUUID(), name: "Prepare workspace", executable: process.execPath, args: ["-e", script] };
  const environment: Record<string, string> = { OPENAI_API_KEY: "", CODEX_API_KEY: "", CODEX_ACCESS_TOKEN: "" };
  const app = await createAppFixture({
    name: "worktree-setup", initialState: "conversation", additionalEnvironment: environment,
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const binary = writeNodeFlagExecutable(join(testDirectory, "provider-bin"), "codex", provider);
      environment.INERTIA_PACKAGE_SMOKE_CODEX_EXPECTED = binary;
      const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory);
      try {
        store.updateSettings({ codexBinaryPath: binary });
        const { projects, conversations } = store.shellSnapshot();
        const project = projects.find(({ name }) => name === "Inertia")!;
        store.updateProject(project.id, { preferences: { ...defaultProjectPreferences(), workspace: "worktree", actions: [action] } });
        store.updateConversation(conversations.find((chat) => chat.projectId === project.id)!.id, { title: "Plan the release" });
      } finally {
        store.close();
      }
    },
  });
  const { page, testDirectory, workspaceDirectory } = app;
  const receipts = () => {
    const db = new Database(join(testDirectory, "data", "inertia.sqlite"), { readonly: true });
    try {
      return db.prepare(`
        SELECT c.worktree_path AS path, o.setup_state AS state, o.setup_attempt AS attempt,
          (SELECT count(*) FROM agent_turns WHERE conversation_id = c.id) AS turns,
          (SELECT status FROM agent_turns WHERE conversation_id = c.id ORDER BY requested_at DESC LIMIT 1) AS turnStatus
        FROM conversations c JOIN conversation_worktree_ownership o ON o.conversation_id = c.id
        WHERE o.owns_worktree = 1
      `).all() as { path: string; state: string; attempt: number; turns: number; turnStatus: string | null }[];
    } finally {
      db.close();
    }
  };
  try {
    await app.resizeWindow(1280, 900);
    const sidebar = page.getByRole("complementary", { name: "Project navigation" });
    await sidebar.getByRole("button", { name: "Settings", exact: true }).click();
    await openSettingsCategory(page, "Projects");
    if (!await page.getByRole("textbox", { name: "Name", exact: true }).isVisible()) {
      await page.getByRole("button", { name: "Choose project", exact: true }).click();
      await page.getByRole("option", { name: "Inertia", exact: true }).click();
    }
    const chooser = page.getByRole("combobox", { name: "Set up new worktrees" });
    await expect(chooser).toHaveValue("");
    await chooser.selectOption({ label: action.name });
    const review = page.getByRole("group", { name: "Review worktree setup" });
    await expect(review.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expect(review.getByText(JSON.stringify(script), { exact: true })).toBeVisible();
    await expect(review.getByRole("checkbox")).not.toBeChecked();
    expect(receipts()).toEqual([]);
    const setting = page.locator('[data-setting-id="project-worktree-setup"]');
    const executable = review.locator(".worktree-setup-command > div").first().locator("dd");
    await expect(executable).toBeVisible();
    await setting.screenshot({ path: testInfo.outputPath("worktree-setup-trust.png"), animations: "disabled",
      mask: [executable], maskColor: "#d9dce1" });
    await review.getByRole("button", { name: "Trust and use" }).click();
    await expect(review).toHaveCount(0);
    await expect(chooser).toHaveValue(action.id);
    await expect(setting.getByRole("button", { name: "Review worktree setup", exact: true })).toBeVisible();
    await expect(page.getByText(/Agent-created worktrees are excluded/)).toBeVisible();
    const newChats = page.getByRole("region", { name: "New chats", exact: true });
    await newChats.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("worktree-setup-project.png"), animations: "disabled",
      clip: (await newChats.boundingBox())! });
    await page.getByRole("button", { name: "Close settings", exact: true }).click();
    await sidebar.getByRole("button", { name: "Filter work by project" }).click();
    await page.getByRole("dialog", { name: "Choose project filter" })
      .getByRole("button", { name: "Project actions for Inertia", exact: true }).click();
    await sidebar.getByRole("menuitem", { name: "New chat in Inertia", exact: true }).click();
    await expect(page.getByRole("heading", { name: "New chat", exact: true })).toBeVisible();
    const editor = page.getByRole("textbox", { name: "Message" });
    const send = page.getByRole("button", { name: "Send message", exact: true });
    const prompt = "Check that the workspace is ready for the release.";
    await editor.fill(prompt);
    await send.click();
    const paused = page.getByRole("group", { name: "Worktree setup paused · Prepare workspace" });
    await expect(paused).toBeVisible({ timeout: 45_000 });
    await expect(editor).toHaveValue(prompt);
    const saved = receipts();
    expect(saved).toEqual([{ path: expect.any(String), state: "failed", attempt: 1, turns: 0, turnStatus: null }]);
    const path = saved[0]!.path;
    expect(path).not.toBe(workspaceDirectory);
    expect(existsSync(join(workspaceDirectory, marker))).toBe(false);
    expect(readFileSync(join(path, marker), "utf8")).toBe("1");
    const composer = page.locator(".composer-region").filter({ has: paused });
    const maskedCommand = composer.locator(".worktree-setup-command > div:first-child dd:visible");
    const capture = (name: string) => composer.screenshot({ path: testInfo.outputPath(name), animations: "disabled",
      mask: [maskedCommand], maskColor: "#d9dce1" });
    await capture("worktree-setup-retry.png");
    await app.resizeWindow(760, 800);
    const proceed = paused.getByRole("button", { name: "Continue without setup", exact: true });
    await proceed.click();
    const cancel = paused.getByRole("button", { name: "Cancel", exact: true });
    const skip = paused.getByRole("button", { name: "Use this worktree", exact: true });
    await expect(cancel).toBeFocused();
    await expect(skip).toBeInViewport();
    await expect(paused.getByText("Use this worktree as it is? Some setup steps may be incomplete.")).toBeVisible();
    await app.expectNoViewportOverflow();
    await capture("worktree-setup-continue-narrow.png");
    await cancel.press("Escape");
    await expect(skip).toHaveCount(0);
    await expect(proceed).toBeFocused();
    await expect(editor).toHaveValue(prompt);
    expect(receipts()).toEqual(saved);
    expect(readFileSync(join(path, marker), "utf8")).toBe("1");
    await app.resizeWindow(1280, 900);
    await paused.getByRole("button", { name: "Retry", exact: true }).click();
    await expect.poll(receipts, { timeout: 45_000 }).toEqual([{ path, state: "succeeded", attempt: 2, turns: 0, turnStatus: null }]);
    await expect(editor).toHaveValue(prompt);
    const proof = join(path, ".workspace-provider-proof");
    expect(existsSync(proof)).toBe(false);
    await send.click();
    await expect(page.getByLabel("Thread transcript").getByText(prompt, { exact: true })).toBeVisible();
    await expect.poll(receipts, { timeout: 30_000 }).toEqual([{ path, state: "succeeded", attempt: 2, turns: 1, turnStatus: "completed" }]);
    await expect(page.getByLabel("Thread transcript").getByText("Workspace receipt 11", { exact: true })).toBeVisible({ timeout: 30_000 });
    expect(JSON.parse(readFileSync(proof, "utf8"))).toEqual({ sameCheckout: true, linked: true });
    expect(existsSync(join(workspaceDirectory, ".workspace-provider-proof"))).toBe(false);
    expect(readFileSync(join(path, marker), "utf8")).toBe("11");
    expect(app.rendererErrors).toEqual([]);
  } finally {
    await app.close();
  }
});
