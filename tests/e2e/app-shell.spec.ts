// @inertia-e2e-resource isolated
import { openLocalProjectFromDialog } from "./support/add-project";
import { expect, test, type TestInfo } from "@playwright/test";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import Database from "better-sqlite3";

import { RuntimeStore } from "../../src/server/database";
import { clientCommandSchema } from "../../src/shared/contracts";
import { expectComposerEndsAtDock } from "./support/layout-assertions";
import { statusItem } from "./support/status-surface";
import {
  createAppFixture,
  type AppFixture,
} from "./support/app-fixture";
import { seedViewedConversationContext } from "./support/viewed-conversation-context";
import {
  closeWorkspaceTools,
  ensureWorkspaceTools,
  openTerminalDock,
  rightPanelToggle,
  selectWorkspaceTool,
} from "./support/workspace-tools";
import { attachImageSendFailureDiagnostics } from "./support/image-send-failure-diagnostics";
import { captureBoundedFailureDiagnostic } from "../helpers/bounded-failure-diagnostic";
import { capturePageWebSockets, holdMessageSendAcknowledgement } from "./support/browser-websocket-fixture";

const execFileAsync = promisify(execFile);

let app!: AppFixture;
let electronApp!: AppFixture["electronApp"];
let page!: AppFixture["page"];
let testDirectory!: AppFixture["testDirectory"];
let workspaceDirectory!: AppFixture["workspaceDirectory"];
let rendererErrors!: AppFixture["rendererErrors"];
let resizeWindow!: AppFixture["resizeWindow"];
let expectNoViewportOverflow!: AppFixture["expectNoViewportOverflow"];
let browserTraceStarted = false;

// Keep the submission lifecycle assertion independent from host/provider
// latency. The real app-server boundary is exercised, but its terminal event
// is intentionally delivered after the short-lived Send state has been
// observed on every supported desktop runner.
const appShellCodexAppServer = `
const readline = require("node:readline");
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
if (process.argv[2] === "--help") {
  process.stdout.write("Usage: codex app-server [OPTIONS] - Run the app server\\n");
  process.exit(0);
}
let threadId = "app-shell-thread";
let turnSequence = 0;
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({ id: message.id, result: { userAgent: "app-shell-fixture" } });
    return;
  }
  if (message.method === "initialized") return;
  if (message.method === "config/read") return send({ id: message.id, result: { config: {} } });
  if (message.method === "model/list") {
    send({ id: message.id, result: { data: [], nextCursor: null } });
    return;
  }
  if (message.method === "account/rateLimits/read") {
    send({ id: message.id, result: { rateLimits: null, rateLimitsByLimitId: null } });
    return;
  }
  if (message.method === "thread/goal/get") {
    send({ id: message.id, result: { goal: null } });
    return;
  }
  if (message.method === "thread/start" || message.method === "thread/resume") {
    threadId = message.params.threadId || threadId;
    send({ id: message.id, result: { thread: { id: threadId }, model: "fixture" } });
    return;
  }
  if (message.method !== "turn/start") return;
  const turn = {
    id: "app-shell-turn-" + (++turnSequence),
    status: "inProgress",
    items: [],
    error: null,
  };
  send({ id: message.id, result: { turn } });
  send({ method: "turn/started", params: { threadId, turn } });
  setTimeout(() => {
    send({ method: "item/agentMessage/delta", params: {
      threadId,
      turnId: turn.id,
      itemId: "app-shell-answer",
      delta: "Delayed app shell fixture response.",
    } });
    send({ method: "turn/completed", params: {
      threadId,
      turn: { ...turn, status: "completed" },
    } });
  }, 700);
});
`;

async function finishBrowserTrace(testInfo?: TestInfo): Promise<void> {
  if (!browserTraceStarted) return;
  browserTraceStarted = false;
  await captureBoundedFailureDiagnostic(async () => {
    const path = testInfo?.outputPath("app-shell-browser-trace.zip");
    await electronApp.context().tracing.stop(path ? { path } : undefined);
    if (testInfo && path) await testInfo.attach("app-shell-browser-trace", {
      path, contentType: "application/zip",
    });
  }, 2_000);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "app-shell",
    initialState: "empty",
    codexAppServerSource: appShellCodexAppServer,
  });
  electronApp = app.electronApp;
  page = app.page;
  testDirectory = app.testDirectory;
  workspaceDirectory = app.workspaceDirectory;
  rendererErrors = app.rendererErrors;
  resizeWindow = app.resizeWindow;
  expectNoViewportOverflow = app.expectNoViewportOverflow;
  await electronApp.context().tracing.start({ screenshots: true, snapshots: true, sources: true });
  browserTraceStarted = true;
});

test.afterEach(async ({ browserName: _browserName }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !app) return;
  try { await attachImageSendFailureDiagnostics(testInfo, app); }
  finally { await finishBrowserTrace(testInfo); }
});

test.afterAll(async () => {
  try { await finishBrowserTrace(); }
  finally { await app.close(); }
});

test("starts without a demo and adds the first real project", async () => {
  await resizeWindow(1440, 920);
  await expect(page.getByText("Local service ready", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Local", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Bring a project into focus." })).toBeVisible();
  await expect(page.getByText("Getting Started", { exact: true })).toHaveCount(0);
  const sidebar = page.getByRole("complementary", { name: "Project navigation", exact: true });
  await expect(sidebar.getByRole("button", { name: "New chat", exact: true })).toBeEnabled();
  await expect(sidebar.getByRole("button", { name: /^No project /u })).toHaveCount(0);
  await expect(sidebar.getByText("No projects yet", { exact: true })).toHaveCount(1);
  await expect(sidebar.getByText("No work yet", { exact: true })).toHaveCount(0);

  await electronApp.evaluate(({ dialog }, directory) => {
    Reflect.set(dialog, "showOpenDialog", async () => ({
      canceled: false,
      filePaths: [directory],
      bookmarks: [],
    }));
  }, workspaceDirectory);
  await page.getByRole("button", { name: "Add your first project" }).click();
  await openLocalProjectFromDialog(page);
  await expect(page.getByRole("heading", {
    name: /^What should we build in .+\?$/u,
    level: 3,
  })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect(rightPanelToggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".workspace-panel")).toBeHidden();
  await expect(page.getByLabel("Terminal panel")).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "New chat", exact: true })).toHaveCount(1);

  const databasePath = join(testDirectory, "data", "inertia.sqlite");
  const conversationCount = (): number => {
    const database = new Database(databasePath);
    const row = database.prepare("SELECT COUNT(*) AS count FROM conversations")
      .get() as { count: number };
    database.close();
    return row.count;
  };
  expect(conversationCount()).toBe(0);

  await openTerminalDock(page);
  await expect(page.getByLabel("Terminal panel").first()).toBeVisible();
  expect(conversationCount()).toBe(0);
  await closeWorkspaceTools(page);

  await sidebar.getByRole("button", { name: "New chat", exact: true }).click();
  await expect.poll(conversationCount).toBe(1);
  await expect(page.getByLabel("Terminal panel")).toHaveCount(0);
  await expect(rightPanelToggle(page)).toHaveAttribute("aria-pressed", "false");
  await openTerminalDock(page);
  await expect(page.locator(
    '.terminal-panel[data-terminal-id][data-terminal-state="ready"]',
  ).first()).toBeVisible();
  await expect.poll(async () => (await app.runtimeSnapshot()).phase).toBe("ready");
  const currentBranch = (await execFileAsync(
    "git",
    ["branch", "--show-current"],
    { cwd: workspaceDirectory },
  )).stdout.trim();
  await selectWorkspaceTool(await ensureWorkspaceTools(page), "Changes");
  const changesPanel = page.getByRole("tabpanel", { name: "Changes" });
  await expect(changesPanel.locator(".workspace-repository-scope-branch"))
    .toHaveText(currentBranch);
  await expect(page.getByRole("alert").filter({
    hasText: "The request could not be completed.",
  })).toHaveCount(0);
  const database = new Database(databasePath);
  const firstConversation = database.prepare(`
    SELECT provider_session_id, worktree_path
    FROM conversations
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  `).get() as { provider_session_id: string | null; worktree_path: string | null };
  database.close();
  expect(firstConversation).toEqual({ provider_session_id: null, worktree_path: null });
  await expectNoViewportOverflow();
  expect(rendererErrors).toEqual([]);
});

test("keeps Send and Stop clear across submission, cancellation, theme, and scale states", async ({ browserName: _browserName }, testInfo) => {
  const scenarioStartedAt = Date.now();
  const databasePath = join(testDirectory, "data", "inertia.sqlite");
  const initialStore = new RuntimeStore(databasePath, workspaceDirectory, {
    recoverInterruptedRuns: false,
  });
  const initialSnapshot = initialStore.shellSnapshot();
  const conversationId = initialSnapshot.activeConversationId;
  const projectId = initialSnapshot.activeProjectId;
  const originalSettings = initialSnapshot.settings;
  if (!conversationId || !projectId) {
    throw new Error("The Send and Stop test needs an active project and conversation.");
  }
  const originalStatus = initialStore.conversation(conversationId).status;
  initialStore.updateSettings({ theme: "light", interfaceScale: "compact" });
  initialStore.updateConversation(conversationId, { status: "idle" });
  initialStore.close();

  const stopFrames: string[] = [];
  const acknowledgements: string[] = [];
  let stopConversationId: string | null = null;
  let collectStopFrames = true;
  page.on("websocket", (socket) => {
    socket.on("framesent", (frame) => {
      if (!collectStopFrames) return;
      const payload = typeof frame.payload === "string"
        ? frame.payload
        : frame.payload.toString();
      if (payload.includes('"agent.stop"')) stopFrames.push(payload);
    });
    socket.on("framereceived", (frame) => {
      if (!collectStopFrames) return;
      const payload = typeof frame.payload === "string"
        ? frame.payload
        : frame.payload.toString();
      if (payload.includes('"request.ok"')) acknowledgements.push(payload);
    });
  });

  const capture = async (label: string): Promise<void> => {
    const path = testInfo.outputPath(`${label}.png`);
    await page.screenshot({ animations: "disabled", path });
    await testInfo.attach(label, { path, contentType: "image/png" });
  };
  let submissionGate: Awaited<ReturnType<typeof holdMessageSendAcknowledgement>> | undefined;

  try {
    await resizeWindow(1440, 920);
    await capturePageWebSockets(page);
    await page.reload();
    const composer = page.getByRole("region", { name: "Message composer" });
    const textbox = composer.getByRole("textbox", { name: "Message" });
    const disabledSend = composer.getByRole("button", { name: "Send message" });
    await expect(textbox).toBeVisible();
    await expectComposerEndsAtDock(composer);
    await expect(disabledSend).toBeDisabled();
    await expect(disabledSend).toHaveAttribute(
      "data-composer-action-state",
      "send-disabled",
    );
    await expect(disabledSend).toHaveAttribute("data-motion-state", "send");
    await expect(disabledSend).toHaveAttribute("aria-disabled", "true");
    const crownPaint = async (token: string): Promise<string> => await composer.evaluate((element, name) => {
      const probe = document.createElement("span");
      probe.style.backgroundColor = `var(${name})`;
      element.append(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    }, token);
    const disabledStyle = await disabledSend.evaluate((button) => {
      const style = getComputedStyle(button);
      return {
        background: style.backgroundColor,
        glyph: style.color,
        boxShadow: style.boxShadow,
        filter: style.filter,
        opacity: style.opacity,
        fieldOpacity: getComputedStyle(button, "::before").opacity,
      };
    });
    expect(disabledStyle.background).toBe(await crownPaint("--send-empty"));
    expect(disabledStyle.glyph).toBe(await crownPaint("--send-empty-glyph"));
    expect(disabledStyle.boxShadow).toContain("inset");
    expect(disabledStyle.filter).toBe("none");
    expect(disabledStyle.opacity).toBe("1");
    expect(disabledStyle.fieldOpacity).toBe("0");

    await textbox.fill("First line");
    await textbox.press("Shift+Enter");
    await textbox.type("Second line");
    await expect(textbox).toHaveValue("First line\nSecond line");
    const readySend = composer.getByRole("button", { name: "Send message" });
    await expect(readySend).toBeEnabled();
    await expect(readySend).toHaveAttribute(
      "data-composer-action-state",
      "send-ready",
    );
    const readyGeometry = await readySend.evaluate((button) => {
      const bounds = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return {
        width: bounds.width,
        height: bounds.height,
        borderRadius: style.borderRadius,
        background: style.backgroundColor,
        glyph: style.color,
        filter: style.filter,
        field: getComputedStyle(button, "::before").backgroundImage,
      };
    });
    expect(readyGeometry.width).toBeCloseTo(32, 3);
    expect(readyGeometry.height).toBeCloseTo(32, 3);
    expect(readyGeometry.borderRadius).toBe("50%");
    await expect(readySend).not.toHaveAttribute("aria-disabled", "true");
    expect(readyGeometry.background).toBe(await crownPaint("--send-core"));
    expect(readyGeometry.glyph).toBe(await crownPaint("--send-glyph"));
    expect(readyGeometry.field).toContain("conic-gradient");
    expect(readyGeometry.filter).toBe("none");
    await expect(textbox).toBeFocused();
    await capture("composer-send-ready-light-compact-1440x920");

    submissionGate = await holdMessageSendAcknowledgement(page, conversationId,
      Math.max(1, testInfo.timeout - (Date.now() - scenarioStartedAt)));
    await textbox.press("Enter");
    await submissionGate.waitUntilHeld();
    const submitting = composer.getByRole("button", {
      name: "Sending message",
    });
    await expect(submitting).toBeVisible();
    await expect(submitting).toBeDisabled();
    await expect(submitting).toHaveAttribute(
      "data-composer-action-state",
      "submitting",
    );
    await expect(composer).toHaveAttribute("aria-busy", "true");
    await expect(textbox).toBeFocused();
    expect(await textbox.evaluate((element) =>
      (element as HTMLTextAreaElement).readOnly)).toBe(true);
    await expect(submitting.locator('[data-icon-state="sending"]')).toHaveCount(1);
    await expectComposerEndsAtDock(composer);
    expect(await composer.locator(".usage-context-ring").evaluateAll((rings) =>
      rings.reduce((count, ring) =>
        count + ring.getAnimations({ subtree: true }).length, 0))).toBe(0);
    await expect(submitting).toBeVisible();
    await expect(composer.getByRole("button", { name: "Send message" }))
      .toHaveCount(0);
    await expect(
      page.getByLabel("Thread transcript").getByText(/First line\s+Second line/u),
    ).toBeVisible();
    await capture("composer-send-submitting-light-compact-1440x920");
    await submissionGate.waitUntilHeld();
    await submissionGate.release();
    await expect(composer.getByRole("button", { name: "Send message" }))
      .toBeVisible({ timeout: 5_000 });
    const submitted = new Database(databasePath, { readonly: true });
    try {
      expect(submitted.prepare(`
        SELECT COUNT(*) AS count FROM messages
        WHERE conversation_id = ? AND role = 'user' AND content = ?
      `).get(conversationId, "First line\nSecond line")).toEqual({ count: 1 });
    } finally { submitted.close(); }

    const darkIdleStore = new RuntimeStore(databasePath, workspaceDirectory, {
      recoverInterruptedRuns: false,
    });
    darkIdleStore.updateSettings({ theme: "dark", interfaceScale: "large" });
    darkIdleStore.updateConversation(conversationId, { status: "idle" });
    darkIdleStore.close();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveAttribute(
      "data-interface-scale",
      "large",
    );
    const darkComposer = page.getByRole("region", { name: "Message composer" });
    const darkSend = darkComposer.getByRole("button", { name: "Send message" });
    await expect(darkSend).toBeVisible();
    await expect(darkSend).toHaveAttribute("data-motion-state", "send");
    const darkSendGeometry = await darkSend.evaluate((button) => {
      const bounds = button.getBoundingClientRect();
      return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    });
    await capture("composer-send-disabled-dark-large-1440x920");

    const runningStore = new RuntimeStore(databasePath, workspaceDirectory, {
      recoverInterruptedRuns: false,
    });
    const stopConversation = runningStore.createConversation(
      projectId,
      "Synthetic running conversation",
    );
    stopConversationId = stopConversation.id;
    runningStore.updateConversation(stopConversation.id, { status: "running" });
    runningStore.selectConversation(stopConversation.id);
    runningStore.close();
    await resizeWindow(1180, 720);
    await page.reload();
    const runningComposer = page.getByRole("region", {
      name: "Message composer",
    });
    const stop = runningComposer.getByRole("button", { name: "Stop agent" });
    await expect(stop).toBeVisible();
    await expectComposerEndsAtDock(runningComposer);
    await expect(stop).toHaveAttribute(
      "data-composer-action-state",
      "stop-ready",
    );
    await expect(runningComposer.getByRole("button", { name: "Send message" }))
      .toHaveCount(0);
    await expect(runningComposer.locator(".loading-mark")).toHaveCount(0);
    await expect(stop.locator('[data-icon-state="stop"]')).toHaveCount(1);
    const stopGeometry = await stop.evaluate((button) => {
      const bounds = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return {
        width: bounds.width,
        height: bounds.height,
        borderRadius: style.borderRadius,
        color: style.color,
        background: style.backgroundColor,
        boxShadow: style.boxShadow,
        field: getComputedStyle(button, "::before").display,
      };
    });
    const stopPaint = await runningComposer.evaluate((element) => {
      const probe = document.createElement("span");
      probe.style.backgroundColor = "var(--send-stop)";
      probe.style.color = "var(--send-stop-glyph)";
      element.append(probe);
      const style = getComputedStyle(probe);
      const paint = { background: style.backgroundColor, color: style.color };
      probe.remove();
      return paint;
    });
    // Fractional layout coordinates can differ by floating-point roundoff.
    expect(stopGeometry.width).toBeCloseTo(darkSendGeometry.width, 3);
    expect(stopGeometry.height).toBeCloseTo(darkSendGeometry.height, 3);
    expect(stopGeometry.width).toBeCloseTo(stopGeometry.height, 3);
    expect(stopGeometry.width).toBeCloseTo(32, 3);
    expect(stopGeometry.borderRadius).toBe("50%");
    expect([stopGeometry.background, stopGeometry.color]).toEqual([stopPaint.background, stopPaint.color]);
    expect(stopGeometry.boxShadow).toContain("inset");
    expect(stopGeometry.field).toBe("none");
    await expectNoViewportOverflow();
    await capture("composer-stop-dark-large-split-1180x720");

    await resizeWindow(560, 700);
    await expect(stop).toBeVisible();
    await expectComposerEndsAtDock(runningComposer);
    expect(await runningComposer.evaluate((element) =>
      element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expectNoViewportOverflow();
    await capture("composer-stop-dark-large-narrow-560x700");

    await stop.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect.poll(() => stopFrames.length).toBe(1);
    const stopCommand = clientCommandSchema.parse(JSON.parse(stopFrames[0]!));
    if (stopCommand.type !== "agent.stop") {
      throw new Error("The captured command is not an agent stop request.");
    }
    expect(stopCommand.payload.conversationId).toBe(stopConversationId);
    await expect.poll(() => acknowledgements.some((payload) =>
      payload.includes(`"requestId":"${stopCommand.requestId}"`))).toBe(true);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(statusItem(page, "error")).toHaveCount(0);
    await expect(stop).toBeEnabled();
    await expect(stop).toHaveAttribute(
      "data-composer-action-state",
      "stop-ready",
    );
    expect(stopFrames).toHaveLength(1);
  } finally {
    await submissionGate?.release().catch(() => undefined);
    collectStopFrames = false;
    const cleanup = new RuntimeStore(databasePath, workspaceDirectory, {
      recoverInterruptedRuns: false,
    });
    cleanup.updateSettings({
      theme: originalSettings.theme,
      interfaceScale: originalSettings.interfaceScale,
    });
    cleanup.selectConversation(conversationId);
    if (stopConversationId) cleanup.deleteConversation(stopConversationId);
    cleanup.updateConversation(conversationId, { status: originalStatus });
    cleanup.close();
    await resizeWindow(1440, 920);
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible({
      timeout: 10_000,
    });
  }
  expect(rendererErrors).toEqual([]);
});

test("opens a settled chat directly and does not redirect when Work filters hide it", async () => {
  await resizeWindow(1440, 920);
  const databasePath = join(testDirectory, "data", "inertia.sqlite");
  const database = new Database(databasePath);
  const active = database.prepare(
    "SELECT active_conversation_id FROM app_state WHERE id = 1",
  ).get() as { active_conversation_id: string };
  expect(active.active_conversation_id, "the first scenario creates the active chat").toBeTruthy();
  const settledAt = new Date().toISOString();
  database.prepare(`
    UPDATE conversations
    SET title = 'Settled direct-open', settled_at = ?, updated_at = ?
    WHERE id = ?
  `).run(settledAt, settledAt, active.active_conversation_id);
  database.close();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Settled direct-open", level: 1 })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect(page.getByText("Start with a clear chat.")).toHaveCount(0);

  const sidebar = page.getByRole("complementary", { name: "Project navigation", exact: true });
  await expect(sidebar.getByRole("list", { name: "Work", exact: true })).toBeVisible();

  const restored = new Database(databasePath);
  restored.prepare(`
    UPDATE conversations
    SET title = 'New chat', settled_at = NULL, updated_at = ?
    WHERE id = ?
  `).run(new Date().toISOString(), active.active_conversation_id);
  restored.close();
  await page.reload();
  await expect(page.getByRole("heading", { name: "New chat", level: 1 })).toBeVisible();
  expect(rendererErrors).toEqual([]);
});

test("keeps every ordinary New chat entry point isolated from the viewed chat", async ({ browserName: _browserName }, testInfo) => {
  test.setTimeout(75_000);
  type ConversationRow = {
    id: string;
    provider_id: string;
    model: string;
    reasoning_effort: string;
    interaction_mode: string;
    access_mode: string;
    branch: string | null;
    worktree_path: string | null;
    provider_session_id: string | null;
  };

  const expectIsolatedConversation = async (previousCount: number): Promise<void> => {
    await expect.poll(() => {
      const database = new Database(join(testDirectory, "data", "inertia.sqlite"));
      const count = (database.prepare("SELECT COUNT(*) AS count FROM conversations").get() as { count: number }).count;
      database.close();
      return count;
    }).toBe(previousCount + 1);

    const database = new Database(join(testDirectory, "data", "inertia.sqlite"));
    const defaults = database.prepare(`
      SELECT
        default_provider,
        default_model,
        default_reasoning_effort,
        default_interaction_mode,
        default_access_mode
      FROM app_state
      WHERE id = 1
    `).get() as {
      default_provider: string;
      default_model: string;
      default_reasoning_effort: string;
      default_interaction_mode: string;
      default_access_mode: string;
    };
    const conversation = database.prepare(`
      SELECT
        conversations.id, provider_id, model, reasoning_effort, interaction_mode, access_mode,
        branch, worktree_path, provider_session_id
      FROM conversations
      JOIN app_state ON app_state.active_conversation_id = conversations.id
      WHERE app_state.id = 1
    `).get() as ConversationRow;
    const messageCount = (database.prepare("SELECT COUNT(*) AS count FROM messages WHERE conversation_id = ?").get(conversation.id) as { count: number }).count;
    const turnTable = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agent_turns'").get();
    const turnCount = turnTable
      ? (database.prepare("SELECT COUNT(*) AS count FROM agent_turns WHERE conversation_id = ?").get(conversation.id) as { count: number }).count
      : 0;
    database.close();

    expect(conversation).toMatchObject({
      provider_id: defaults.default_provider,
      model: defaults.default_model,
      reasoning_effort: defaults.default_reasoning_effort,
      interaction_mode: defaults.default_interaction_mode,
      access_mode: defaults.default_access_mode,
      worktree_path: null,
      provider_session_id: null,
    });
    expect(conversation.branch).not.toBe("viewed/branch");
    expect(messageCount).toBe(0);
    expect(turnCount).toBe(0);
    await expect(page.getByRole("heading", { name: "New chat", level: 1 }))
      .toBeVisible();
    await expect(page.getByLabel("Message", { exact: true })).toBeFocused();
  };

  await resizeWindow(1440, 920);
  let count = await seedViewedConversationContext(
    page,
    testDirectory,
    workspaceDirectory,
  );
  await ensureWorkspaceTools(page);
  const narrowContextTrigger = page.getByRole("group", { name: "Composer controls" })
    .getByRole("button", { name: /^Checkout context differs/u });
  await expect(narrowContextTrigger).toBeVisible();
  await expect(narrowContextTrigger).toHaveAttribute("data-attention", "true");
  await expect(page.getByRole("button", { name: /^More composer options, /u })).toHaveCount(0);
  await closeWorkspaceTools(page);
  const contextTrigger = page.getByRole("button", { name: /^Checkout context differs/u });
  await expect(contextTrigger).toBeVisible();
  await expect(contextTrigger).toHaveAttribute("data-attention", "true");
  await contextTrigger.click();
  const branchMenu = page.getByRole("menu", { name: "Branches" });
  await expect(branchMenu.getByRole("status").getByText("Chat and checkout differ")).toBeVisible();
  await expect(branchMenu.getByText("This chat was saved on")).toBeVisible();
  await expect(branchMenu.getByRole("menuitem", { name: "New chat in this worktree" })).toBeVisible();
  await expect(branchMenu.getByRole("menuitem", { name: "New chat in new isolated worktree" })).toBeVisible();
  await contextTrigger.click();

  const sidebar = page.getByRole("complementary", { name: "Project navigation", exact: true });
  await sidebar.getByRole("button", { name: "New chat", exact: true }).click();
  await expectIsolatedConversation(count);
  const currentBranch = (await execFileAsync("git", ["branch", "--show-current"], { cwd: workspaceDirectory })).stdout.trim();
  const checkoutContext = page.getByRole("group", { name: "Chat checkout context" });
  await expect(checkoutContext.getByRole("button", {
    name: /Checkout context differs/u,
  })).toHaveCount(0);
  const currentBranchTrigger = checkoutContext.getByRole("button", {
    name: `Branch ${currentBranch}`,
    exact: true,
  });
  await currentBranchTrigger.click();
  await expect(page.getByRole("menu", { name: "Branches" }).getByRole("menuitem", { name: `New chat on ${currentBranch}` })).toBeVisible();
  await currentBranchTrigger.click();

  count = await seedViewedConversationContext(
    page,
    testDirectory,
    workspaceDirectory,
  );
  await sidebar.getByRole("button", { name: "Filter work by project" }).click();
  await page.getByRole("dialog", { name: "Choose project filter" }).getByRole("button", { name: "Project actions for Inertia", exact: true }).click();
  const projectQuickChat = sidebar.getByRole("menuitem", { name: "New chat in Inertia", exact: true });
  await projectQuickChat.focus();
  await expect(projectQuickChat).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("project-quick-chat.png") });
  await projectQuickChat.click();
  await expectIsolatedConversation(count);
  await expect(sidebar.getByRole("list", { name: "Work", exact: true })).toBeVisible();
  await expect(sidebar.getByRole("menu", { name: "Project actions for Inertia" })).toHaveCount(0);

  count = await seedViewedConversationContext(
    page,
    testDirectory,
    workspaceDirectory,
  );
  await page.keyboard.press(process.platform === "darwin" ? "Meta+K" : "Control+K");
  const palette = page.getByRole("dialog", { name: "Search Inertia" });
  await palette.locator('[id="palette-action:new-thread"]').click();
  await expectIsolatedConversation(count);

  count = await seedViewedConversationContext(
    page,
    testDirectory,
    workspaceDirectory,
  );
  await page.keyboard.press(process.platform === "darwin" ? "Meta+N" : "Control+N");
  await expectIsolatedConversation(count);
  expect(rendererErrors).toEqual([]);
});
