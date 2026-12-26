// @inertia-e2e-resource primary-display
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { setAppearanceInPlace } from "./support/appearance";
import { closeChatDetails, expectDockedLaneClearsCard } from "./support/chat-details";
import { expectComposerEndsAtDock } from "./support/layout-assertions";
import { FIXTURE_PROCESS_TOKEN_SOURCE } from "./support/fixture-process-token";
import {
  approvalDecision,
  approvalStatus,
  decideApproval,
  statusPanel,
  statusSurface,
  statusTitle,
} from "./support/status-surface";

const TITLE = "Release checks";
const TASKS = {
  a: { title: "Run the unit tests", task: "Run the unit tests before the release. [child-a]",
    command: "npm test -- --run", answer: "All 412 unit tests pass." },
  b: { title: "Publish the preview build", task: "Publish the preview build to the staging bucket. [child-b]",
    command: "npm run publish:preview -- --bucket staging", answer: "Skipped the preview publish as asked." },
} as const;
const PARENT_PROMPTS = {
  a: "Delegate the unit test run. [parent-a]",
  b: "Delegate the preview publish. [parent-b]",
} as const;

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
const capture = (entry) => fs.appendFileSync(path.join(root, "child-approvals-capture.jsonl"), JSON.stringify(entry) + "\\n");
const TASKS = ${JSON.stringify(TASKS)};
let threadCounter = 0;
let turnCounter = 0;
const live = new Map();
const pending = new Map();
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
const delegate = (turn, key) => {
  const id = "delegate-" + turn.id;
  pending.set(id, (result) => {
    capture({ kind: "tool-result", key, success: result.success });
    finish(turn, "Delegated " + TASKS[key].title.toLowerCase() + ".");
  });
  send({ id, method: "item/tool/call", params: { threadId: turn.threadId, turnId: turn.id, callId: "call-" + turn.id,
    tool: "inertia_delegate_task", arguments: { task: TASKS[key].task, title: TASKS[key].title, mode: "async", wake: "always" } } });
};
const ask = (turn, key) => {
  const id = "approval-" + turn.id;
  pending.set(id, (result) => {
    capture({ kind: "approval", key, decision: result && result.decision });
    finish(turn, TASKS[key].answer);
  });
  send({ id, method: "item/commandExecution/requestApproval", params: {
    threadId: turn.threadId, turnId: turn.id, itemId: "command-" + key, startedAtMs: Date.now(),
    command: TASKS[key].command, cwd: process.cwd(), reason: "The supervised command needs your approval before it runs.",
    availableDecisions: ["accept", "decline", "cancel"],
  } });
};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return send({ id: message.id, result: { userAgent: "child-approvals-fixture" } });
  if (message.method === "initialized") return;
  if (message.method === "config/read") return send({ id: message.id, result: { config: {} } });
  if (message.method === "model/list") return send({ id: message.id, result: { data: [], nextCursor: null } });
  if (message.method === "account/rateLimits/read") {
    return send({ id: message.id, result: { rateLimits: null, rateLimitsByLimitId: null } });
  }
  if (message.method === "thread/goal/get") return send({ id: message.id, result: { goal: null } });
  if (message.method === "thread/start" || message.method === "thread/resume") {
    threadCounter += 1;
    const threadId = message.params.threadId || "child-approvals-thread-" + FIXTURE_PROCESS_TOKEN + "-" + threadCounter;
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
    const turn = { id: "child-approvals-turn-" + FIXTURE_PROCESS_TOKEN + "-" + turnCounter, threadId: message.params.threadId, settled: false };
    live.set(turn.id, turn);
    const body = { id: turn.id, status: "inProgress", items: [], error: null };
    send({ id: message.id, result: { turn: body } });
    send({ method: "turn/started", params: { threadId: turn.threadId, turn: body } });
    const child = /\\[child-([ab])\\]/u.exec(prompt);
    const parent = /\\[parent-([ab])\\]/u.exec(prompt);
    if (/delegated tasks? |Delegated task "/u.test(prompt)) return finish(turn, "Read the delegated results.");
    if (child) return ask(turn, child[1]);
    if (parent) return delegate(turn, parent[1]);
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
  success?: boolean;
  decision?: string;
}

let app!: AppFixture;

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "child-agent-approvals",
    initialState: "conversation",
    windowDisplay: "primary",
    codexAppServerSource: appServer,
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, { recoverInterruptedRuns: false });
      try {
        const conversationId = store.shellSnapshot().activeConversationId;
        if (!conversationId) throw new Error("The child approvals fixture requires an active chat.");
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

function captured(): CaptureEntry[] {
  const path = join(app.workspaceDirectory, ".git", "child-approvals-capture.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as CaptureEntry);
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

function chatColumn(page: Page): Locator {
  return page.locator(".workspace-chat-column");
}

function approval(page: Page): Locator {
  return approvalStatus(chatColumn(page));
}

function pendingItems(page: Page): Locator {
  return statusSurface(chatColumn(page)).getByRole("group", { name: "Pending items" });
}

async function expectApprovalFrom(page: Page, key: keyof typeof TASKS): Promise<void> {
  await expect(statusTitle(approval(page))).toHaveText("Subagent approval needed");
  await expect(approval(page)).toHaveAttribute("data-status-form", "panel");
  await expect(statusPanel(approval(page))).toContainText(`from ${TASKS[key].title}`);
  await expect(approval(page).getByLabel("Command awaiting approval")).toHaveText(TASKS[key].command);
}

async function expectSurfaceAboveComposer(page: Page): Promise<void> {
  await expect.poll(async () => await page.evaluate(() => {
    const item = document.querySelector<HTMLElement>(".workspace-chat-column [data-status-surface] .status-item");
    const composer = document.querySelector<HTMLElement>(".workspace-chat-column .composer-shell > .composer");
    if (!item || !composer) return "missing";
    const a = item.getBoundingClientRect();
    const b = composer.getBoundingClientRect();
    if (a.left < b.left - 1 || a.right > b.right + 1) return `wider than the composer by ${Math.round(b.left - a.left)},${Math.round(a.right - b.right)}`;
    const offCentre = Math.round(Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2));
    if (offCentre > 1) return `off centre by ${offCentre}`;
    return a.bottom <= b.top + 1 ? "above composer" : `overlaps composer by ${Math.round(a.bottom - b.top)}`;
  })).toBe("above composer");
}

async function delegate(page: Page, key: keyof typeof TASKS): Promise<void> {
  await chatColumn(page).getByRole("textbox", { name: "Message" }).fill(PARENT_PROMPTS[key]);
  await chatColumn(page).getByRole("button", { name: "Send message", exact: true }).click();
  await page.getByRole("group", { name: `Delegate “${TASKS[key].title}”` }).getByRole("button", { name: "Review below" }).click();
  const delegation = approval(page).filter({ hasText: `Delegate “${TASKS[key].title}”` });
  await expect(delegation).toBeVisible();
  await decideApproval(delegation, "approve");
  await expect.poll(() => captured().find(({ kind, key: entry }) => kind === "tool-result" && entry === key)?.success).toBe(true);
}

test("answers each subagent's approval from the parent chat, one at a time in the status surface", async ({ browserName: _browserName }, info) => {
  test.setTimeout(180_000);
  const { page } = app;
  await app.resizeWindow(1440, 920);
  await expect(page.getByRole("heading", { name: TITLE, level: 1 })).toBeVisible();

  await delegate(page, "a");
  await expectApprovalFrom(page, "a");
  await delegate(page, "b");
  await expect(pendingItems(page)).toContainText("1/2");

  await expectApprovalFrom(page, "a");
  await expect(approvalDecision(approval(page), "deny")).toHaveText("Decline");
  await expect(approvalDecision(approval(page), "approve")).toHaveText("Approve once");
  await approval(page).getByRole("button", { name: "Show approval details" }).click();
  await expect(approvalDecision(approval(page), "cancel")).toHaveText("Cancel turn");
  await approval(page).getByRole("button", { name: "Hide approval details" }).click();
  await pendingItems(page).getByRole("button", { name: "Next pending item" }).click();
  await expect(pendingItems(page)).toContainText("2/2");
  await expectApprovalFrom(page, "b");
  await pendingItems(page).getByRole("button", { name: "Previous pending item" }).click();
  await expectApprovalFrom(page, "a");
  await expectDockedLaneClearsCard(page);
  await expectSurfaceAboveComposer(page);
  expect(captured().filter(({ kind }) => kind === "approval")).toEqual([]);
  await capture(page, info, "child-agent-approvals-stack", async () => {
    await expectApprovalFrom(page, "a");
    await expect(pendingItems(page)).toContainText("1/2");
  });
  await closeChatDetails(page);
  await expectSurfaceAboveComposer(page);
  await capture(page, info, "child-agent-approvals-stack-undocked", async () => {
    await expectApprovalFrom(page, "a");
    await expect(pendingItems(page)).toContainText("1/2");
  });
  await expectDockedLaneClearsCard(page);

  await decideApproval(approval(page), "approve");
  await expect.poll(() => captured().filter(({ kind }) => kind === "approval").map(({ key, decision }) => `${key}:${decision}`))
    .toEqual(["a:accept"]);
  await expectApprovalFrom(page, "b");
  await expect(pendingItems(page)).toHaveCount(0);
  await capture(page, info, "child-agent-approvals-one-left", async () => {
    await expectApprovalFrom(page, "b");
    await expect(pendingItems(page)).toHaveCount(0);
  });

  await decideApproval(approval(page), "deny");
  await expect.poll(() => captured().filter(({ kind }) => kind === "approval").map(({ key, decision }) => `${key}:${decision}`))
    .toEqual(["a:accept", "b:decline"]);
  await expect(approval(page)).toHaveCount(0);
  await expectComposerEndsAtDock(chatColumn(page).getByRole("region", { name: "Message composer" }));
  await expect(chatColumn(page).getByRole("textbox", { name: "Message" })).toBeFocused();
  expect(app.rendererErrors).toEqual([]);
});
