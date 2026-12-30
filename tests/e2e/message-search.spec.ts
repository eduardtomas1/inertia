// @inertia-e2e-resource primary-display
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page, type TestInfo, type WebSocketRoute } from "@playwright/test";
import { RuntimeStore } from "../../src/server/database";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { setAppearance } from "./support/appearance";

let app: AppFixture;
let page: Page;
let targetTurnId: string;
let followUpMessageId: string;
const legacyTitle = "Recovered history";
const legacyMatches: Array<{ query: string; messageId: string }> = [];
const targetTitle = "Investigate request failures";
const phrase = "retry budget";
const draft = "Keep this unsent draft while I look up an earlier decision.";

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "message-search", initialState: "conversation", seedSecondProject: true, windowDisplay: "primary",
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, { recoverInterruptedRuns: false });
      try {
        const shell = store.shellSnapshot();
        const chat = shell.conversations.find(({ title }) => title.endsWith("companion"))!;
        store.updateConversation(chat.id, { title: targetTitle });
        store.updateSettings({ theme: "dark", colorTheme: "ocean", showTimestamps: true, autoCollapseWorkLog: true });
        for (let index = 0; index < 80; index += 1) {
          const at = new Date(Date.UTC(2026, 8, 6, 9, index)).toISOString();
          const { turn } = store.beginAgentTurn({
            id: randomUUID(), conversationId: chat.id, runId: randomUUID(),
            content: index === 5 ? "Why does an intermittent request fail?" : `Review step ${index + 1} of the request handling changes.`,
            providerId: "codex", harnessId: "codex-app-server", backendProfileId: "native:codex:app-server",
            model: "test", reasoningEffort: "", interactionMode: "build", accessMode: "supervised",
            configurationRevision: 0, association: "authoritative", requestedAt: at,
          });
          const answer = store.createMessage(chat.id,
            index === 5 ? "### Request recovery\n\nSet the retry " : `### Review ${index + 1}\n\nThe request handler preserves the original context and reports failures clearly.\n\n${"Validation completed successfully. ".repeat(12)}`,
            "assistant", [], turn.id, at,
          );
          if (index === 5) {
            targetTurnId = turn.id;
            store.appendMessageContent(answer.id, "budget to three attempts. Use exponential backoff and stop when cancellation is requested.\n\nThe caller receives the final error if those attempts fail.");
            store.createMessage(chat.id, "Investigation observation.\n\n".repeat(120), "assistant", [], turn.id, "2026-09-06T09:05:01.000Z");
            followUpMessageId = store.createAcknowledgedFollowUpMessage(chat.id, turn.id, "Also bound the maximum recovery delay for this endpoint.", "2026-09-06T09:05:02.000Z").id;
          }
          store.updateAgentTurnLifecycle(turn.id, { status: "completed", terminalAssistantMessageId: answer.id, startedAt: at, completedAt: at, updatedAt: at, terminalReason: "provider-completed" });
          store.createTurnGitArtifact({ id: randomUUID(), turnId: turn.id, branch: "main", createdAt: at });
          store.completeTurnGitArtifact(turn.id, {
            files: [], insertions: 0, deletions: 0, status: "ready", completeness: "complete", patchState: "none",
            capturedAt: at, terminalAssistantMessageId: answer.id, updatedAt: at,
          });
        }
        const primary = shell.conversations.find(({ id }) => id === shell.activeConversationId)!;
        const planning = store.createConversation(primary.projectId, "Improve API resilience");
        store.createMessage(planning.id, "Can we make the retry budget configurable per endpoint? Keep cancellation immediate.", "user", [], null, "2026-09-05T09:00:00.000Z");
        const testing = store.createConversation(chat.projectId, "Integration test plan");
        store.createMessage(testing.id, "Cover the retry budget, transient failures, and successful recovery in the integration tests.", "user", [], null, "2026-09-04T09:00:00.000Z");
        const legacy = store.createConversation(chat.projectId, legacyTitle);
        legacyMatches.length = 0;
        for (let index = 0; index < 80; index += 1) {
          const at = new Date(Date.UTC(2026, 8, 3, 9, index)).toISOString();
          const user = store.createMessage(legacy.id, index === 5 ? `${"Review the earlier context before proceeding.\n".repeat(25)}Check the legacy request boundary.` : `Recovered request ${index}.`, "user", [], null, at);
          const turn = store.createAgentTurn({
            id: `legacy-search-${index}`, conversationId: legacy.id, runId: randomUUID(), userMessageId: user.id,
            providerId: "codex", harnessId: "codex-app-server", backendProfileId: "native:codex:app-server",
            model: "test", reasoningEffort: "", interactionMode: "build", accessMode: "supervised",
            configurationRevision: 0, association: "inferred", requestedAt: at,
          });
          const answer = store.createMessage(legacy.id, index === 5 ? "The legacy answer boundary is preserved." : `Recovered answer ${index}.`, "assistant", [], turn.id, at);
          store.updateAgentTurnLifecycle(turn.id, { status: "completed", terminalAssistantMessageId: answer.id, startedAt: at, completedAt: at, terminalReason: "provider-completed" });
          if (index === 5) {
            const followUp = store.createAcknowledgedFollowUpMessage(legacy.id, turn.id, "Also check the legacy follow-up boundary.", at);
            legacyMatches.push({ query: "legacy request boundary", messageId: user.id },
              { query: "legacy answer boundary", messageId: answer.id },
              { query: "legacy follow-up boundary", messageId: followUp.id });
          }
        }
        store.selectConversation(shell.activeConversationId!);
      } finally { store.close(); }
    },
  });
  page = app.page;
});
test.afterAll(async () => { await app?.close(); });

async function search(query = phrase, title = targetTitle) {
  await page.bringToFront();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+K" : "Control+K");
  const input = page.getByRole("combobox", { name: "Search commands, projects, chats, and messages" });
  await expect(input).toBeFocused();
  await input.fill(query);
  await expect(page.getByRole("option", { name: new RegExp(title) })).toBeVisible();
  await expect(page.locator(".palette-message-snippet mark").first()).toHaveText(query);
  return input;
}

async function evidence(current: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await current.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const nativeWindow = await app.electronApp.browserWindow(current);
  try {
    const png = await nativeWindow.evaluate(async (win) => (await win.webContents.capturePage()).toPNG().toString("base64"));
    expect(png).not.toBe("");
    await writeFile(path, Buffer.from(png, "base64"));
  } finally { await nativeWindow.dispose(); }
  await info.attach(name, { path, contentType: "image/png" });
}

function finalAnswer(current: Page) {
  return current.locator(`[data-turn-id="${targetTurnId}"] [data-turn-jump-target="final"]`);
}

test("finds chunked content in an unloaded chat, jumps to an old virtual row and preserves the draft", async ({ browserName: _browserName }, info) => {
  await app.resizeWindow(1440, 920);
  await page.getByRole("textbox", { name: "Message" }).fill(draft);
  const input = await search();
  await evidence(page, info, "palette-dark");
  await input.press("Enter");
  await expect(page.getByRole("heading", { name: targetTitle, level: 1 })).toBeVisible();
  await expect(finalAnswer(page)).toBeFocused();
  await expect(finalAnswer(page)).toBeInViewport();
  await expect(finalAnswer(page)).toContainText("retry budget to three attempts");
  await expect(page.locator(`[data-turn-id="${targetTurnId}"] .turn-run-details-toggle`)).toHaveAttribute("aria-expanded", "false");
  await app.expectNoViewportOverflow();
  await evidence(page, info, "matching-turn");

  await setAppearance(page, "light");
  await app.resizeWindow(1000, 740);
  await search();
  await app.expectNoViewportOverflow();
  await evidence(page, info, "palette-light");
  await page.keyboard.press("Escape");
  await app.resizeWindow(1440, 920);
  await page.locator(".activity-thread-select").filter({ hasText: "message-search fixture" }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(draft);
  expect(app.rendererErrors).toEqual([]);
});

test("reveals a match in an existing split pane and in its detached window", async ({ browserName: _browserName }, info) => {
  await page.locator(".activity-thread-select").filter({ hasText: targetTitle }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add this chat to split view" }).click();
  const input = await search();
  await input.press("Enter");
  await expect(page.getByRole("main", { name: "Split conversation workspace" })).toBeVisible();
  await expect(finalAnswer(page)).toBeFocused();
  await expect(finalAnswer(page)).toBeInViewport();

  const opened = app.electronApp.waitForEvent("window");
  await page.getByRole("button", { name: `Open ${targetTitle} in a new window` }).click();
  const popup = await opened;
  await popup.locator(".detached-chat-shell").waitFor();
  await popup.getByRole("textbox", { name: "Message" }).fill("Detached draft stays here.");
  const detachedSearch = await search();
  await detachedSearch.press("Enter");
  await expect(finalAnswer(popup)).toBeFocused();
  await expect(finalAnswer(popup)).toBeInViewport();
  await expect(popup.getByRole("textbox", { name: "Message" })).toHaveValue("Detached draft stays here.");
  await evidence(popup, info, "detached-match");
  // Return through the native window's existing explicit dock action.
  await popup.getByRole("button", { name: /Return.*main|Dock/u }).click();
  await page.bringToFront();
  expect(app.rendererErrors).toEqual([]);
});

test("returns to a search-preserved new-chat draft after restart and later navigation", async ({ browserName: _browserName }, info) => {
  await page.locator(".activity-thread-select").filter({ hasText: "message-search fixture" }).click();
  await expect(page.getByRole("heading", { name: /message-search fixture/u, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Start a new chat", exact: true }).click();
  const unsent = "Keep this new-chat draft while I look up the retry decision.";
  await page.getByRole("textbox", { name: "Message" }).fill(unsent);
  const input = await search();
  await input.press("Enter");
  await expect(finalAnswer(page)).toBeFocused();
  ({ page } = await app.restart());
  await expect(page.getByRole("heading", { name: targetTitle, level: 1 })).toBeVisible();
  const restored = await search();
  await restored.press("Enter");
  await expect(finalAnswer(page)).toBeFocused();
  await expect(finalAnswer(page)).toBeInViewport();
  await page.locator(".activity-thread-select").filter({ hasText: "message-search fixture" }).click();
  await page.getByRole("button", { name: "Start a new chat", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(unsent);
  await evidence(page, info, "restored-draft");
  expect(app.rendererErrors).toEqual([]);
});

test("opens requests, answers and follow-ups inside collapsed inferred history", async ({ browserName: _browserName }, info) => {
  expect(legacyMatches).toHaveLength(3);
  for (const match of legacyMatches) {
    const input = await search(match.query, legacyTitle);
    await input.press("Enter");
    const destination = page.locator(`[data-message-search-id="${match.messageId}"], [data-terminal-answer-id="${match.messageId}"], [data-follow-up-message-id="${match.messageId}"]`);
    await expect(destination).toBeFocused();
    await expect(destination).toBeInViewport();
    await expect(destination).toContainText(match.query);
    await expect(page.locator(".orphan-run-flow > details")).toHaveAttribute("open");
  }
  await evidence(page, info, "legacy-match");
  expect(app.rendererErrors).toEqual([]);
});

test("retains detached focus while the owning runtime client reconnects", async ({ browserName: _browserName }, info) => {
  const input = await search();
  await input.press("Enter");
  await expect(finalAnswer(page)).toBeFocused();
  await page.locator(".workspace-header").getByRole("button", { name: targetTitle, exact: true }).click();
  const opened = app.electronApp.waitForEvent("window");
  await page.getByRole("menuitem", { name: "Open chat in new window" }).click();
  const popup = await opened;
  await popup.getByRole("textbox", { name: "Message" }).waitFor();
  let acceptSocket!: (route: WebSocketRoute) => void;
  const pendingSocket = new Promise<WebSocketRoute>((resolve) => { acceptSocket = resolve; });
  await popup.routeWebSocket(/.*/u, (route) => acceptSocket(route));
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  let focusRequestId: string | null = null;
  let acknowledge!: () => void;
  const acknowledged = new Promise<void>((resolve) => { acknowledge = resolve; });
  session.on("Network.webSocketFrameSent", ({ response }) => {
    if (response.opcode !== 1) return;
    const command = JSON.parse(response.payloadData) as { type?: string; requestId?: string; payload?: { focusDetached?: boolean } };
    if (command.type === "conversation.message.reveal" && command.payload?.focusDetached) focusRequestId = command.requestId ?? null;
  });
  session.on("Network.webSocketFrameReceived", ({ response }) => {
    if (response.opcode !== 1) return;
    const event = JSON.parse(response.payloadData) as { type?: string; requestId?: string };
    if (event.type === "request.ok" && event.requestId === focusRequestId) acknowledge();
  });
  try {
    await popup.reload();
    const held = await pendingSocket;
    const reconnectSearch = await search();
    await reconnectSearch.press("Enter");
    // The server has acknowledged the focus intent while this client cannot
    // receive it. Releasing the socket now proves delivery after hydration.
    await acknowledged;
    const received: string[] = [];
    held.connectToServer().onMessage((data) => {
      received.push((JSON.parse(data.toString()) as { type: string }).type);
      held.send(data);
    });
    await expect.poll(() => received).toContain("conversation.message.focus");
    await expect(finalAnswer(popup)).toBeFocused();
    await expect(finalAnswer(popup)).toBeInViewport();
    await evidence(popup, info, "reconnected-match");
    await popup.getByRole("button", { name: /Return.*main|Dock/u }).click();
  } finally { await session.detach(); }
  expect(app.rendererErrors).toEqual([]);
});

test("reveals the exact follow-up in a long historical turn without expanding its run details", async ({ browserName: _browserName }, info) => {
  const input = await search("maximum recovery delay");
  await input.press("Enter");
  const turn = page.locator(`[data-turn-id="${targetTurnId}"]`);
  const followUp = turn.getByRole("list", { name: "Follow-up messages" }).locator(`[data-follow-up-message-id="${followUpMessageId}"]`);
  await expect(followUp).toBeFocused();
  await expect(followUp).toBeInViewport();
  await expect(followUp).toHaveText(/maximum recovery delay/u);
  await expect(turn.locator(".turn-run-details-toggle")).toHaveAttribute("aria-expanded", "false");
  await expect(turn.locator(".turn-run-details")).toBeHidden();
  await expect(page.locator(`[data-turn-id="${targetTurnId}"] [data-turn-jump-target="request"]`)).not.toBeInViewport();
  await evidence(page, info, "follow-up-match");
  expect(app.rendererErrors).toEqual([]);
});
