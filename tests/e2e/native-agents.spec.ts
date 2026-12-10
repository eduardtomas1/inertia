// @inertia-e2e-resource primary-display
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { setAppearanceInPlace } from "./support/appearance";
import { focusAppWindow } from "./support/window-focus";
import { FIXTURE_PROCESS_TOKEN_SOURCE } from "./support/fixture-process-token";

const TITLE = "Greeting helpers";
const NATIVE_PROMPT = "Spawn a helper agent on low to say hi. [native]";
const NATIVE_TASK = "Say hi to the team from the helper agent.";
const NATIVE_MODEL = "gpt-5.5-codex";
const NATIVE_STEP = "cat README.md";
const NATIVE_RESULT = "Hi team, the helper agent says hello.";
const PARENT_ANSWER = "The helper agent said hi.";

const appServer = `
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
${FIXTURE_PROCESS_TOKEN_SOURCE}
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
if (process.argv[2] === "--help") {
  process.stdout.write("Usage: codex app-server [OPTIONS] - Run the app server\\n");
  process.exit(0);
}
const root = path.join(process.cwd(), ".git");
const capture = (entry) => fs.appendFileSync(path.join(root, "native-capture.jsonl"), JSON.stringify(entry) + "\\n");
const gate = (name, then) => {
  if (fs.existsSync(path.join(root, "native-gate-" + name))) return then();
  setTimeout(() => gate(name, then), 50);
};
let threadCounter = 0;
let turnCounter = 0;
const live = new Map();
const complete = (turn, status) => {
  if (turn.settled) return;
  turn.settled = true;
  live.delete(turn.id);
  send({ method: "turn/completed", params: { threadId: turn.threadId, turn: { id: turn.id, status, items: [], error: null } } });
};
const finish = (turn, text) => {
  if (turn.settled) return;
  send({ method: "item/agentMessage/delta", params: { threadId: turn.threadId, turnId: turn.id, itemId: turn.id + "-answer", delta: text } });
  complete(turn, "completed");
};
const native = (turn) => {
  const child = "native-greeting-helper";
  const childTurn = child + "-turn";
  const call = (status) => ({ type: "collabAgentToolCall", id: "spawn-" + turn.id, tool: "spawnAgent", senderThreadId: turn.threadId,
    receiverThreadIds: [child], prompt: ${JSON.stringify(NATIVE_TASK)}, model: ${JSON.stringify(NATIVE_MODEL)},
    agentsStates: { [child]: { status } } });
  send({ method: "item/started", params: { threadId: turn.threadId, turnId: turn.id, item: call("running") } });
  send({ method: "turn/started", params: { threadId: child, turn: { id: childTurn, status: "inProgress", items: [], error: null } } });
  const step = { id: child + "-read", type: "commandExecution", command: ${JSON.stringify(NATIVE_STEP)}, cwd: process.cwd() };
  send({ method: "item/started", params: { threadId: child, turnId: childTurn, item: { ...step, status: "inProgress" } } });
  send({ method: "item/completed", params: { threadId: child, turnId: childTurn, item: { ...step, status: "completed", exitCode: 0 } } });
  capture({ kind: "spawned", threadId: turn.threadId });
  gate("done", () => {
    send({ method: "item/completed", params: { threadId: child, turnId: childTurn,
      item: { id: child + "-answer", type: "agentMessage", text: ${JSON.stringify(NATIVE_RESULT)} } } });
    send({ method: "turn/completed", params: { threadId: child, turn: { id: childTurn, status: "completed", items: [], error: null } } });
    send({ method: "item/completed", params: { threadId: turn.threadId, turnId: turn.id, item: call("completed") } });
    capture({ kind: "done" });
    finish(turn, ${JSON.stringify(PARENT_ANSWER)});
  });
};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return send({ id: message.id, result: { userAgent: "native-agents-fixture" } });
  if (message.method === "initialized") return;
  if (message.method === "config/read") return send({ id: message.id, result: { config: {} } });
  if (message.method === "model/list") return send({ id: message.id, result: { data: [], nextCursor: null } });
  if (message.method === "account/rateLimits/read") {
    return send({ id: message.id, result: { rateLimits: null, rateLimitsByLimitId: null } });
  }
  if (message.method === "thread/goal/get") return send({ id: message.id, result: { goal: null } });
  if (message.method === "thread/start" || message.method === "thread/resume") {
    threadCounter += 1;
    const threadId = message.params.threadId || "native-thread-" + FIXTURE_PROCESS_TOKEN + "-" + threadCounter;
    return send({ id: message.id, result: { thread: { id: threadId }, model: "fixture", cwd: process.cwd(), serviceTier: null } });
  }
  if (message.method === "turn/steer") {
    return send({ id: message.id, error: { code: -32600, message: "The fixture does not accept steering." } });
  }
  if (message.method === "turn/interrupt") {
    send({ id: message.id, result: {} });
    const turn = live.get(message.params.turnId);
    if (turn) complete(turn, "interrupted");
    return;
  }
  if (message.method === "turn/start") {
    const prompt = (message.params.input || []).filter((item) => item.type === "text").map((item) => item.text).join("\\n");
    turnCounter += 1;
    const turn = { id: "native-turn-" + FIXTURE_PROCESS_TOKEN + "-" + turnCounter, threadId: message.params.threadId, settled: false };
    live.set(turn.id, turn);
    const body = { id: turn.id, status: "inProgress", items: [], error: null };
    send({ id: message.id, result: { turn: body } });
    send({ method: "turn/started", params: { threadId: turn.threadId, turn: body } });
    if (prompt.includes("[native]")) return native(turn);
    return finish(turn, "Fixture answer.");
  }
  if (message.id !== undefined && message.method) send({ id: message.id, error: { code: -32601, message: "Method not found" } });
});
`;

let app!: AppFixture;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "native-agents",
    initialState: "conversation",
    windowDisplay: "primary",
    codexAppServerSource: appServer,
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, { recoverInterruptedRuns: false });
      try {
        const conversationId = store.shellSnapshot().activeConversationId;
        if (!conversationId) throw new Error("The native agents fixture requires an active chat.");
        store.updateConversation(conversationId, { title: TITLE });
      } finally {
        store.close();
      }
    },
  });
});

test.afterAll(async () => {
  await app?.close();
});

function captured(): { kind: string }[] {
  const path = join(app.workspaceDirectory, ".git", "native-capture.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as { kind: string });
}

async function openGate(name: string): Promise<void> {
  await writeFile(join(app.workspaceDirectory, ".git", `native-gate-${name}`), "open", { flag: "wx" });
}

async function capture(page: Page, info: TestInfo, name: string, assertStage: () => Promise<void>): Promise<void> {
  for (const theme of ["dark", "light"] as const) {
    await setAppearanceInPlace(app, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await assertStage();
    const path = info.outputPath(`${name}-${theme}.png`);
    await page.screenshot({ path, animations: "disabled" });
    await info.attach(`${name}-${theme}`, { path, contentType: "image/png" });
  }
}

function parentHeading(page: Page): Locator {
  return page.getByRole("heading", { name: TITLE, level: 1 });
}

function panel(page: Page): Locator {
  return page.getByRole("complementary", { name: "Workspace tools" });
}

function nativeTab(page: Page): Locator {
  return panel(page).getByRole("tab", { name: new RegExp(`^${NATIVE_TASK.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u") });
}

function nativePane(page: Page): Locator {
  return page.locator("[data-native-agent-pane]");
}

function nativeBar(page: Page): Locator {
  return nativePane(page).locator("[data-native-agent-bar]");
}

async function openDetails(page: Page): Promise<Locator> {
  const toggle = page.getByRole("button", { name: "Toggle chat details" });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  return page.getByLabel("Chat details");
}

function nativeRow(card: Locator): Locator {
  return card.locator("button[data-native-agent-id]").filter({ hasText: NATIVE_TASK });
}

async function sendPrompt(page: Page, text: string): Promise<void> {
  const composer = page.locator(".workspace-chat-column").getByRole("textbox", { name: "Message" });
  await composer.fill(text);
  await page.locator(".workspace-chat-column").getByRole("button", { name: "Send message", exact: true }).click();
}

test("a provider-native subagent is listed under its chat and opens read-only in the side panel", async ({ browserName: _browserName }, info) => {
  test.setTimeout(180_000);
  const { page } = app;
  await app.resizeWindow(1440, 960);
  await focusAppWindow(app.electronApp, page);
  await expect(parentHeading(page)).toBeVisible();

  await sendPrompt(page, NATIVE_PROMPT);
  await expect.poll(() => captured().some(({ kind }) => kind === "spawned")).toBe(true);

  const card = await openDetails(page);
  const lineage = card.getByRole("region", { name: "Lineage · 1 running" });
  await expect(lineage).toBeVisible();
  const row = nativeRow(card);
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute("data-agent-status", "running");
  await expect(page.getByRole("complementary", { name: "Project navigation", exact: true }).getByText(NATIVE_TASK)).toHaveCount(0);
  await capture(page, info, "native-agents-card-running", async () => {
    await expect(nativeRow(card)).toHaveAttribute("data-agent-status", "running");
  });

  await row.hover();
  const hoverCard = page.getByRole("tooltip");
  await expect(hoverCard).toContainText(NATIVE_TASK);
  await expect(hoverCard).toContainText(NATIVE_MODEL);
  await capture(page, info, "native-agents-hover-card", async () => {
    await nativeRow(card).hover();
    await expect(page.getByRole("tooltip")).toContainText(NATIVE_MODEL);
  });

  await row.click({ button: "right" });
  const rowMenu = page.getByRole("menu", { name: `Actions for ${NATIVE_TASK}` });
  await expect(rowMenu.getByRole("menuitem", { name: /Open in side panel/u })).toBeEnabled();
  await expect(rowMenu.getByRole("menuitem", { name: /Open in main view/u })).toHaveAttribute("aria-disabled", "true");
  await expect(rowMenu.getByRole("menuitem", { name: /Stop/u })).toHaveCount(0);
  await capture(page, info, "native-agents-row-menu", async () => {
    if (await rowMenu.count() === 0) await nativeRow(card).click({ button: "right" });
    await expect(rowMenu).toBeVisible();
  });
  await page.keyboard.press("Escape");
  await expect(rowMenu).toHaveCount(0);

  await nativeRow(card).click();
  await expect(nativeTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(nativeTab(page)).toHaveAccessibleName(`${NATIVE_TASK}, running`);
  await expect(nativePane(page)).toBeVisible();
  await expect(nativePane(page).getByRole("listitem", { name: "Task" })).toHaveText(NATIVE_TASK);
  await expect(nativePane(page).getByRole("list", { name: "Steps" })).toContainText(NATIVE_STEP);
  await expect(nativeBar(page)).toContainText(NATIVE_MODEL);
  await expect(nativeBar(page)).toContainText("Runs on its own");
  await expect(nativeBar(page).locator(".native-agent-bar-status")).toHaveText(/^Working \d/u);
  await expect(nativePane(page).getByRole("textbox")).toHaveCount(0);
  await expect(nativeBar(page).getByRole("button", { name: /Open parent/u })).toHaveCount(0);
  await expect(parentHeading(page)).toBeVisible();
  await capture(page, info, "native-agents-tab-running", async () => {
    await expect(nativeBar(page).locator(".native-agent-bar-status")).toHaveText(/^Working \d/u);
  });

  await openGate("done");
  await expect(page.getByText(PARENT_ANSWER, { exact: true })).toBeVisible();
  await expect(nativePane(page).locator(".native-agent-answer")).toHaveText(NATIVE_RESULT);
  await expect(nativeTab(page)).toHaveAccessibleName(NATIVE_TASK);
  await expect(nativeBar(page).locator(".native-agent-bar-status")).toHaveText(/^Completed in \d/u);
  await capture(page, info, "native-agents-tab-completed", async () => {
    await expect(nativePane(page).locator(".native-agent-answer")).toHaveText(NATIVE_RESULT);
  });

  const settledCard = await openDetails(page);
  await expect(settledCard.getByRole("region", { name: "Lineage" })).toBeVisible();
  const previous = settledCard.getByRole("button", { name: /^Previous agents/u });
  if (await previous.getAttribute("aria-expanded") === "false") await previous.click();
  await expect(nativeRow(settledCard)).toHaveAttribute("data-agent-status", "completed");
  await capture(page, info, "native-agents-card-previous", async () => {
    await expect(nativeRow(settledCard)).toHaveAttribute("data-agent-status", "completed");
  });

  const maximize = panel(page).getByRole("button", { name: "Maximize panel" });
  await maximize.click();
  await expect(panel(page)).toHaveClass(/is-maximized/u);
  await expect(parentHeading(page)).toBeHidden();
  await capture(page, info, "native-agents-tab-maximized", async () => {
    await expect(panel(page).getByRole("button", { name: "Restore panel size" })).toBeVisible();
    await expect(nativePane(page)).toBeVisible();
  });
  await panel(page).getByRole("button", { name: "Restore panel size" }).click();
  await expect(parentHeading(page)).toBeVisible();

  const tab = panel(page).locator('[data-tab-key^="subagent:"]');
  await tab.hover();
  await panel(page).getByRole("button", { name: `Close ${NATIVE_TASK}` }).click();
  await expect(nativeTab(page)).toHaveCount(0);
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+KeyT" : "Control+Shift+KeyT");
  await expect(nativeTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(nativePane(page).locator(".native-agent-answer")).toHaveText(NATIVE_RESULT);
  await nativeTab(page).click({ button: "middle" });
  await expect(nativeTab(page)).toHaveCount(0);

  const turn = page.locator("[data-turn-id]").filter({ has: page.getByText(PARENT_ANSWER, { exact: true }) }).last();
  const fold = turn.locator(".turn-fold-toggle");
  if (await fold.count() > 0 && await fold.getAttribute("aria-expanded") === "false") await fold.click();
  await expect(turn.getByRole("button", { name: /^1 subagent, /u })).toHaveCount(0);
  const transcriptRow = turn.getByRole("button", { name: /^Open .* in side panel, Completed$/u });
  await expect(transcriptRow).toBeVisible();
  await expect(transcriptRow.locator("xpath=..")).toHaveClass(/\bis-single\b/u);
  await capture(page, info, "native-agents-transcript-group", async () => {
    await expect(transcriptRow).toBeVisible();
  });
  await transcriptRow.click();
  await expect(nativeTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(nativePane(page).locator(".native-agent-answer")).toHaveText(NATIVE_RESULT);
  expect(app.rendererErrors).toEqual([]);
});
