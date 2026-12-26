// @inertia-e2e-resource primary-display
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { sendRuntimeCommandInPlace, setAppearanceInPlace } from "./support/appearance";
import { focusAppWindow } from "./support/window-focus";
import { FIXTURE_PROCESS_TOKEN_SOURCE } from "./support/fixture-process-token";
import { approvalDecision, approvalStatus, decideApproval } from "./support/status-surface";

const TITLE = "Release coordination";
const COMPANION_TITLE = "Release notes draft";
const TASKS = {
  a: { title: "Audit changelog", task: "Audit the changelog entries for the 2.4 release. [child-a]",
    result: "The changelog lists 14 entries; two are missing issue links." },
  b: { title: "Review dependencies", task: "Review the dependency updates in the lockfile. [child-b]",
    result: "Three minor updates; none change a public API." },
} as const;
const PARENT_PROMPTS = {
  a: "Delegate the changelog audit. [parent-a]",
  b: "Delegate the dependency review. [parent-b]",
} as const;
const CHILD_FOLLOW_UP = "Also check that every entry links its issue. [child-follow]";
const CHILD_FOLLOW_UP_ANSWER = "Every entry now links its issue.";
const WAKE_ANSWER = "Read the delegated results.";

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
const capture = (entry) => fs.appendFileSync(path.join(root, "agents-capture.jsonl"), JSON.stringify(entry) + "\\n");
const gate = (name, then) => {
  if (fs.existsSync(path.join(root, "agents-gate-" + name))) return then();
  setTimeout(() => gate(name, then), 50);
};
const TASKS = ${JSON.stringify(TASKS)};
let threadCounter = 0;
let turnCounter = 0;
const live = new Map();
const pending = new Map();
const say = (turn, text) => {
  send({ method: "item/agentMessage/delta", params: { threadId: turn.threadId, turnId: turn.id, itemId: turn.id + "-answer", delta: text } });
};
const complete = (turn, status) => {
  if (turn.settled) return;
  turn.settled = true;
  live.delete(turn.id);
  send({ method: "turn/completed", params: { threadId: turn.threadId, turn: { id: turn.id, status, items: [], error: null } } });
};
const finish = (turn, text) => {
  if (turn.settled) return;
  say(turn, text);
  complete(turn, "completed");
};
const delegate = (turn, key) => {
  const id = "delegate-" + turn.id;
  pending.set(id, (result) => {
    capture({ kind: "tool-result", key, success: result.success });
    finish(turn, "Delegated " + TASKS[key].title.toLowerCase() + ".");
  });
  send({ id, method: "item/tool/call", params: { threadId: turn.threadId, turnId: turn.id, callId: "call-" + turn.id,
    tool: "inertia_delegate_task", arguments: { task: TASKS[key].task, title: TASKS[key].title, mode: "async", wake: "always" } } });
};
const approve = (turn) => {
  const id = "approval-" + turn.id;
  pending.set(id, (result) => {
    capture({ kind: "approval", threadId: turn.threadId, decision: result && result.decision });
    finish(turn, ${JSON.stringify(CHILD_FOLLOW_UP_ANSWER)});
  });
  send({ id, method: "item/commandExecution/requestApproval", params: {
    threadId: turn.threadId, turnId: turn.id, itemId: "issue-link-check", startedAtMs: Date.now(),
    command: "check-issue-links CHANGELOG.md", cwd: process.cwd(), reason: "Check every changelog entry links its issue",
    availableDecisions: ["accept", "decline", "cancel"],
  } });
};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return send({ id: message.id, result: { userAgent: "previous-agents-fixture" } });
  if (message.method === "initialized") return;
  if (message.method === "config/read") return send({ id: message.id, result: { config: {} } });
  if (message.method === "model/list") return send({ id: message.id, result: { data: [], nextCursor: null } });
  if (message.method === "account/rateLimits/read") {
    return send({ id: message.id, result: { rateLimits: null, rateLimitsByLimitId: null } });
  }
  if (message.method === "thread/goal/get") return send({ id: message.id, result: { goal: null } });
  if (message.method === "thread/start" || message.method === "thread/resume") {
    threadCounter += 1;
    const threadId = message.params.threadId || "agents-thread-" + FIXTURE_PROCESS_TOKEN + "-" + threadCounter;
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
    const turn = { id: "agents-turn-" + FIXTURE_PROCESS_TOKEN + "-" + turnCounter, threadId: message.params.threadId, settled: false };
    live.set(turn.id, turn);
    const body = { id: turn.id, status: "inProgress", items: [], error: null };
    send({ id: message.id, result: { turn: body } });
    send({ method: "turn/started", params: { threadId: turn.threadId, turn: body } });
    const child = /\\[child-([ab])\\]/u.exec(prompt);
    const parent = /\\[parent-([ab])\\]/u.exec(prompt);
    if (/delegated tasks? |Delegated task "/u.test(prompt)) return finish(turn, ${JSON.stringify(WAKE_ANSWER)});
    if (prompt.includes("[child-follow]")) {
      capture({ kind: "child-follow", threadId: turn.threadId });
      return approve(turn);
    }
    if (child) {
      capture({ kind: "child", key: child[1], threadId: turn.threadId });
      return gate("child-" + child[1], () => finish(turn, TASKS[child[1]].result));
    }
    if (parent) {
      capture({ kind: "parent", key: parent[1], threadId: turn.threadId });
      return delegate(turn, parent[1]);
    }
    return finish(turn, "Fixture answer.");
  }
  if (message.id !== undefined && pending.has(message.id) && (message.result || message.error)) {
    const resume = pending.get(message.id);
    pending.delete(message.id);
    return resume(message.result || { success: false });
  }
  if (message.id !== undefined && message.method) send({ id: message.id, error: { code: -32601, message: "Method not found" } });
});
`;

interface CaptureEntry {
  kind: string;
  key?: string;
  threadId?: string;
  success?: boolean;
  decision?: string;
}

let app!: AppFixture;
const childIds: Partial<Record<keyof typeof TASKS, string>> = {};

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "previous-agents",
    initialState: "conversation",
    windowDisplay: "primary",
    codexAppServerSource: appServer,
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, { recoverInterruptedRuns: false });
      try {
        const conversationId = store.shellSnapshot().activeConversationId;
        if (!conversationId) throw new Error("The previous agents fixture requires an active chat.");
        store.updateConversation(conversationId, { title: TITLE });
        store.createConversation(store.conversation(conversationId).projectId, COMPANION_TITLE, { activate: false });
      } finally {
        store.close();
      }
    },
  });
});

test.afterAll(async () => {
  await app?.close();
});

function captured(): CaptureEntry[] {
  const path = join(app.workspaceDirectory, ".git", "agents-capture.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as CaptureEntry);
}

async function openGate(name: string): Promise<void> {
  await writeFile(join(app.workspaceDirectory, ".git", `agents-gate-${name}`), "open", { flag: "wx" });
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

function sidebar(page: Page): Locator {
  return page.getByRole("complementary", { name: "Project navigation", exact: true });
}

function parentRow(page: Page): Locator {
  return sidebar(page).locator(".activity-thread").filter({ has: page.locator(".activity-thread-title").getByText(TITLE, { exact: true }) });
}

function parentHeading(page: Page): Locator {
  return page.getByRole("heading", { name: TITLE, level: 1 });
}

function panel(page: Page): Locator {
  return page.getByRole("complementary", { name: "Workspace tools" });
}

function agentTab(page: Page, key: keyof typeof TASKS): Locator {
  return panel(page).getByRole("tab", { name: new RegExp(`^${TASKS[key].title}`, "u") });
}

function agentPane(page: Page, key: keyof typeof TASKS): Locator {
  const childId = childIds[key];
  if (!childId) throw new Error(`Child ${key} has not been opened yet.`);
  return page.locator(`[data-delegated-agent-pane="${childId}"]`);
}

async function sendParentPrompt(page: Page, text: string): Promise<void> {
  const composer = page.locator(".workspace-chat-column").getByRole("textbox", { name: "Message" });
  await composer.fill(text);
  await page.locator(".workspace-chat-column").getByRole("button", { name: "Send message", exact: true }).click();
}

async function delegate(page: Page, key: keyof typeof TASKS): Promise<void> {
  await sendParentPrompt(page, PARENT_PROMPTS[key]);
  await page.getByRole("group", { name: `Delegate “${TASKS[key].title}”` }).getByRole("button", { name: "Review below" }).click();
  const approval = approvalStatus(page.locator(".workspace-chat-column")).filter({ hasText: `Delegate “${TASKS[key].title}”` });
  await expect(approval).toBeVisible();
  await decideApproval(approval, "approve");
  await expect.poll(() => captured().find(({ kind, key: entry }) => kind === "tool-result" && entry === key)?.success).toBe(true);
  await expect.poll(() => captured().some(({ kind, key: entry }) => kind === "child" && entry === key)).toBe(true);
}

async function openDetails(page: Page): Promise<Locator> {
  const toggle = page.getByRole("button", { name: "Toggle chat details" });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  return page.getByLabel("Chat details");
}

function agentRow(card: Locator, key: keyof typeof TASKS): Locator {
  return card.locator("button[data-child-conversation-id]").filter({ hasText: TASKS[key].title });
}

async function expandPreviousAgents(card: Locator): Promise<void> {
  await expect(card.getByRole("region", { name: /^Lineage/u })).toBeVisible();
  const previous = card.getByRole("button", { name: /^Previous agents/u });
  if (await previous.count() > 0 && await previous.getAttribute("aria-expanded") === "false") await previous.click();
}

async function closeAgentTab(page: Page, key: keyof typeof TASKS): Promise<void> {
  await panel(page).locator(`[data-tab-key="agent:${childIds[key]}"]`).hover();
  await panel(page).getByRole("button", { name: `Close ${TASKS[key].title}` }).click();
  await expect(agentTab(page, key)).toHaveCount(0);
}

async function openChildFromCard(page: Page, key: keyof typeof TASKS): Promise<void> {
  const card = await openDetails(page);
  await expandPreviousAgents(card);
  const row = agentRow(card, key);
  await expect(row).toHaveCount(1);
  childIds[key] = await row.getAttribute("data-child-conversation-id") ?? undefined;
  expect(childIds[key]).toMatch(/^[0-9a-f-]{36}$/u);
  await row.click();
  await expect(agentTab(page, key)).toHaveAttribute("aria-selected", "true");
  await expect(agentPane(page, key)).toBeVisible();
}

test("a delegated child stays out of the sidebar and opens beside its parent with its own composer", async ({ browserName: _browserName }, info) => {
  test.setTimeout(180_000);
  const { page } = app;
  await app.resizeWindow(1440, 960);
  await focusAppWindow(app.electronApp, page);
  await expect(parentHeading(page)).toBeVisible();

  await delegate(page, "a");
  await expect(sidebar(page).getByText(TITLE, { exact: true })).toBeVisible();
  await expect(sidebar(page).getByText(TASKS.a.title, { exact: true })).toHaveCount(0);
  const chat = page.locator(".workspace-chat-column").first();
  const nowLine = chat.locator('[data-subagent-now-line="work"]');
  const subagentBadge = parentRow(page).getByRole("img", { name: "1 subagent running" });
  await expect(nowLine).toContainText(`Waiting · ${TASKS.a.title}`);
  await expect(nowLine.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
  await expect(chat.getByRole("button", { name: `Open agent for ${TASKS.a.title}, Running`, exact: true })).toBeVisible();
  await expect(chat.getByRole("button", { name: /^1 subagent, /u })).toHaveCount(0);
  await expect(subagentBadge).toHaveText("1");
  await capture(page, info, "previous-agents-running-now-line", async () => {
    await expect(nowLine).toContainText(`Waiting · ${TASKS.a.title}`);
    await expect(subagentBadge).toBeVisible();
  });
  await nowLine.getByRole("button", { name: "Details", exact: true }).click();
  const backgroundWork = page.getByRole("dialog", { name: "Background work" });
  await expect(backgroundWork.getByRole("region", { name: TASKS.a.title })).toContainText("Running");
  await capture(page, info, "previous-agents-background-work", async () => {
    await expect(backgroundWork.getByRole("button", { name: "Open subagent" })).toBeVisible();
  });
  await page.keyboard.press("Escape");
  await expect(backgroundWork).toHaveCount(0);

  await openChildFromCard(page, "a");
  await expect(agentTab(page, "a")).toHaveAccessibleName(`${TASKS.a.title}, running`);
  await expect(parentHeading(page)).toBeVisible();
  await expect(agentPane(page, "a").getByRole("textbox", { name: "Message" })).toBeFocused();
  await expect(agentPane(page, "a").getByRole("banner")).toHaveCount(0);
  await capture(page, info, "previous-agents-one-tab-running", async () => {
    await expect(agentTab(page, "a")).toHaveAccessibleName(`${TASKS.a.title}, running`);
    await expect(agentPane(page, "a").getByRole("textbox", { name: "Message" })).toBeVisible();
  });

  await openGate("child-a");
  await expect(agentPane(page, "a").getByText(TASKS.a.result, { exact: true })).toBeVisible();
  await expect(agentTab(page, "a")).toHaveAccessibleName(TASKS.a.title);
  const wake = chat.getByRole("article", { name: "Sent by Inertia", exact: true });
  await expect(wake).toHaveCount(1);
  await expect(wake).toContainText(TASKS.a.result);
  await expect(chat.locator(".delegated-wake-sender")).toHaveText(["Sent by Inertia"]);
  await expect(chat.getByText(WAKE_ANSWER, { exact: true })).toBeVisible();
  await expect(nowLine).toHaveCount(0);
  await expect(subagentBadge).toHaveCount(0);
  await capture(page, info, "previous-agents-wake-sent-by-inertia", async () => {
    await wake.scrollIntoViewIfNeeded();
    await expect(wake).toBeVisible();
  });

  const childComposer = agentPane(page, "a").getByRole("textbox", { name: "Message" });
  await childComposer.fill(CHILD_FOLLOW_UP);
  await agentPane(page, "a").getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(() => captured().filter(({ kind }) => kind === "child-follow").length).toBe(1);
  const parentThread = captured().find(({ kind, key }) => kind === "parent" && key === "a")?.threadId;
  const childThread = captured().find(({ kind, key }) => kind === "child" && key === "a")?.threadId;
  expect(childThread).toBeTruthy();
  expect(childThread).not.toBe(parentThread);
  expect(captured().find(({ kind }) => kind === "child-follow")?.threadId).toBe(childThread);
  await expect(parentHeading(page)).toBeVisible();
  await expect(page.locator(".workspace-chat-column").getByRole("textbox", { name: "Message" })).toHaveValue("");

  const approve = approvalDecision(approvalStatus(agentPane(page, "a")), "approve");
  const rootApproval = parentRow(page).locator('[data-work-status="approval"]');
  await expect(approve).toBeVisible();
  await expect(agentTab(page, "a")).toHaveAccessibleName(`${TASKS.a.title}, needs approval`);
  await expect(sidebar(page).getByText(TASKS.a.title, { exact: true })).toHaveCount(0);
  await expect(parentRow(page)).toHaveCount(1);
  await expect(parentRow(page)).toHaveClass(/\bstatus-approval\b/u);
  await expect(rootApproval).toBeVisible();
  await expect(parentRow(page).locator(".activity-thread-select")).toHaveAccessibleName(/, Approval(?:,|$)/u);
  await capture(page, info, "previous-agents-approval-in-place", async () => {
    await expect(approve).toBeVisible();
    await expect(rootApproval).toBeVisible();
    await expect(sidebar(page).getByText(TASKS.a.title, { exact: true })).toHaveCount(0);
  });
  await approve.click();
  await expect.poll(() => captured().filter(({ kind }) => kind === "approval").map(({ decision }) => decision)).toEqual(["accept"]);
  await expect(agentPane(page, "a").getByText(CHILD_FOLLOW_UP_ANSWER, { exact: true })).toBeVisible();
  await expect(sidebar(page).getByText(TASKS.a.title, { exact: true })).toHaveCount(0);
  await expect(rootApproval).toHaveCount(0);
  await expect(parentRow(page)).not.toHaveClass(/\bstatus-approval\b/u);
  await expect(parentRow(page).locator(".activity-thread-select")).not.toHaveAccessibleName(/, Approval(?:,|$)/u);
  await capture(page, info, "previous-agents-root-approval-cleared", async () => {
    await expect(agentPane(page, "a").getByText(CHILD_FOLLOW_UP_ANSWER, { exact: true })).toBeVisible();
    await expect(parentRow(page)).toBeVisible();
    await expect(rootApproval).toHaveCount(0);
  });
});

test("several children open as tabs that close onto their neighbour, maximize and fall back to a sheet", async ({ browserName: _browserName }, info) => {
  test.setTimeout(180_000);
  const { page } = app;
  await delegate(page, "b");
  await openChildFromCard(page, "b");
  await openChildFromCard(page, "a");
  await expect(panel(page).getByRole("tab", { name: new RegExp(`^(${TASKS.a.title}|${TASKS.b.title})`, "u") })).toHaveCount(2);
  await capture(page, info, "previous-agents-several-tabs", async () => {
    await expect(agentTab(page, "a")).toHaveAttribute("aria-selected", "true");
    await expect(agentTab(page, "b")).toBeVisible();
  });

  const tabB = panel(page).locator(`[data-tab-key="agent:${childIds.b}"]`);
  await tabB.hover();
  const closeB = tabB.getByRole("button", { name: `Close ${TASKS.b.title}` });
  await expect(closeB).toBeVisible();
  await capture(page, info, "previous-agents-hover-close", async () => {
    await tabB.hover();
    await expect(closeB).toBeVisible();
  });

  await tabB.locator('[role="tab"]').click({ button: "right" });
  const tabMenu = panel(page).getByRole("menu", { name: `${TASKS.b.title} tab` });
  await expect(tabMenu.getByRole("menuitem")).toHaveText([
    "Open in main view", "Close", "Close others", "Close to the right", "Close all",
  ]);
  await capture(page, info, "previous-agents-tab-menu", async () => {
    await expect(tabMenu).toBeVisible();
  });
  await page.keyboard.press("Escape");
  await expect(tabMenu).toHaveCount(0);

  const maximize = panel(page).getByRole("button", { name: "Maximize panel" });
  await maximize.click();
  await expect(panel(page)).toHaveClass(/is-maximized/u);
  await expect(page.locator(".workspace-chat-column")).toHaveAttribute("inert", "");
  await expect(parentHeading(page)).toBeHidden();
  await capture(page, info, "previous-agents-maximized", async () => {
    await expect(panel(page).getByRole("button", { name: "Restore panel size" })).toBeVisible();
  });
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Alt+KeyE" : "Control+Alt+KeyE");
  await expect(panel(page)).not.toHaveClass(/is-maximized/u);
  await expect(parentHeading(page)).toBeVisible();

  await app.resizeWindow(860, 900);
  await expect(panel(page)).toHaveClass(/is-sheet/u);
  await expect(agentPane(page, "a")).toBeVisible();
  await capture(page, info, "previous-agents-sheet", async () => {
    await expect(agentPane(page, "a").getByRole("textbox", { name: "Message" })).toBeVisible();
  });
  await app.resizeWindow(1440, 960);
  await expect(panel(page)).toHaveClass(/is-inline/u);

  await agentTab(page, "a").click();
  await closeAgentTab(page, "a");
  await expect(agentTab(page, "b")).toHaveAttribute("aria-selected", "true");
  await agentTab(page, "b").click({ button: "middle" });
  await expect(panel(page)).toBeHidden();
  await expect(parentHeading(page)).toBeVisible();
});

test("an archived child turns read-only in place, stays under Previous agents and reopens read-only after a restart", async ({ browserName: _browserName }, info) => {
  test.setTimeout(180_000);
  const live = app.page;
  await openChildFromCard(live, "a");
  await expect(agentPane(live, "a").getByRole("textbox", { name: "Message" })).toBeVisible();
  await sendRuntimeCommandInPlace(app, { type: "conversation.archive", payload: { conversationId: childIds.a } });
  const liveNotice = agentPane(live, "a").getByRole("status").filter({ hasText: "This agent's chat is archived." });
  await expect(liveNotice).toBeVisible();
  await expect(agentTab(live, "a")).toHaveAttribute("aria-selected", "true");
  await expect(agentPane(live, "a").getByRole("textbox", { name: "Message" })).toHaveCount(0);
  await expect(agentPane(live, "a").getByText(TASKS.a.result, { exact: true })).toBeVisible();
  await capture(live, info, "previous-agents-archived-live", async () => {
    await expect(liveNotice).toBeVisible();
  });

  await closeAgentTab(live, "a");
  const card = await openDetails(live);
  await expandPreviousAgents(card);
  const archivedRow = agentRow(card, "a");
  await expect(archivedRow).toBeVisible();
  await capture(live, info, "previous-agents-archived-in-card", async () => {
    await expect(archivedRow).toBeVisible();
  });
  await archivedRow.click({ button: "right" });
  const rowMenu = live.getByRole("menu", { name: `Actions for ${TASKS.a.title}` });
  const archivedMain = rowMenu.getByRole("menuitem", { name: /Open in main view/u });
  await expect(archivedMain).toHaveAttribute("aria-disabled", "true");
  await expect(archivedMain).toHaveAccessibleDescription("Archived chats open read-only in the side panel.");
  await live.keyboard.press("Escape");
  await expect(rowMenu).toHaveCount(0);
  await archivedRow.click();
  await expect(agentTab(live, "a")).toHaveAttribute("aria-selected", "true");
  await expect(liveNotice).toBeVisible();

  const restarted = await app.restart();
  const page = restarted.page;
  await focusAppWindow(restarted.electronApp, page);
  await expect(parentHeading(page)).toBeVisible();
  await expect(agentTab(page, "a")).toHaveAttribute("aria-selected", "true");
  const notice = agentPane(page, "a").getByRole("status").filter({ hasText: "This agent's chat is archived." });
  await expect(notice).toBeVisible();
  await expect(agentPane(page, "a").getByRole("textbox", { name: "Message" })).toHaveCount(0);
  await expect(agentPane(page, "a").getByText(TASKS.a.result, { exact: true })).toBeVisible();
  await capture(page, info, "previous-agents-archived-read-only", async () => {
    await expect(notice).toBeVisible();
  });
  await notice.getByRole("button", { name: "Restore chat" }).click();
  await expect(agentPane(page, "a").getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect(sidebar(page).getByText(TASKS.a.title, { exact: true })).toHaveCount(0);
});

test("a detached parent window lists its agents but leaves side-panel opening to the main window", async ({ browserName: _browserName }, info) => {
  test.setTimeout(150_000);
  const { page } = app;
  await focusAppWindow(app.electronApp, page);
  await expect(parentHeading(page)).toBeVisible();
  await page.locator(".workspace-header").getByRole("button", { name: TITLE, exact: true }).click();
  const opened = app.electronApp.waitForEvent("window");
  await page.getByRole("menuitem", { name: "Open chat in new window" }).click();
  const popup = await opened;
  await popup.locator(".detached-chat-shell").waitFor();
  const toggle = popup.getByRole("button", { name: "Toggle chat details" });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const card = popup.getByLabel("Chat details");
  await expandPreviousAgents(card);
  const row = agentRow(card, "a");
  await expect(row).toHaveAttribute("aria-disabled", "true");
  await expect(row).toHaveAccessibleDescription("Open this chat in the main window to open its agents in the side panel.");
  const hoverRow = async (): Promise<void> => {
    await expect(async () => {
      await popup.mouse.move(1, 1);
      await row.hover();
      await expect(popup.getByRole("tooltip")).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  };
  await hoverRow();
  await expect(popup.getByRole("tooltip")).toContainText("Open this chat in the main window to open its agents in the side panel.");
  await capture(popup, info, "previous-agents-detached-disabled", hoverRow);
  await row.dispatchEvent("click");
  await expect(popup.locator("[data-delegated-agent-pane]")).toHaveCount(0);
  await expect(parentHeading(page)).toBeVisible();
  await row.focus();
  await popup.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  await expect(page.getByRole("heading", { name: TASKS.a.title, level: 1 })).toBeVisible();
  await popup.close();
});

test("in split view the Chat details popover closes when an agent opens in the stacked side panel and stays above the primary composer", async ({ browserName: _browserName }, info) => {
  test.setTimeout(150_000);
  const { page } = app;
  await focusAppWindow(app.electronApp, page);
  await app.resizeWindow(1440, 960);
  await sidebar(page).locator(".activity-thread-select").filter({ hasText: TITLE }).click();
  await expect(parentHeading(page)).toBeVisible();

  await sidebar(page).locator(".activity-thread-select").filter({ hasText: COMPANION_TITLE }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add this chat to split view" }).click();
  const split = page.getByRole("main", { name: "Split conversation workspace" });
  await expect(split).toBeVisible();
  const primary = page.locator("#primary-conversation-pane");
  await expect(primary).toHaveAccessibleName(new RegExp(`^Primary chat: .* · ${TITLE}$`, "u"));
  await expect(page.locator("#secondary-conversation-pane")).toHaveAccessibleName(new RegExp(`^Second chat: .* · ${COMPANION_TITLE}$`, "u"));
  await expect(parentHeading(page)).toBeVisible();

  const toggle = page.getByRole("button", { name: "Toggle chat details" });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const popover = page.getByRole("dialog", { name: "Chat details" });
  await expect(popover).toHaveAttribute("data-chat-details-placement", "popover");
  const composer = primary.locator(".composer-region").first();
  await expect(composer).toBeVisible();
  await expect.poll(async () => {
    const card = await popover.boundingBox();
    const region = await composer.boundingBox();
    return card && region ? card.y + card.height <= region.y : false;
  }).toBe(true);
  await expandPreviousAgents(popover);
  const row = agentRow(popover, "b");
  await expect(row).toHaveCount(1);
  childIds.b = await row.getAttribute("data-child-conversation-id") ?? undefined;
  await row.click();

  await expect(popover).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const stacked = primary.getByRole("complementary", { name: "Workspace tools" });
  await expect(stacked.getByRole("tab", { name: new RegExp(`^${TASKS.b.title}`, "u") })).toHaveAttribute("aria-selected", "true");
  await expect(primary.locator(`[data-delegated-agent-pane="${childIds.b}"]`)).toBeVisible();
  await capture(page, info, "previous-agents-split-popover-closed", async () => {
    await expect(popover).toHaveCount(0);
    await expect(primary.locator(`[data-delegated-agent-pane="${childIds.b}"]`)).toBeVisible();
  });
});
