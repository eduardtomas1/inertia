// @inertia-e2e-resource primary-display
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import {
  serializeAssistantCitation,
  type AssistantCitation,
} from "../../src/shared/assistant-citations";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { setAppearanceInPlace } from "./support/appearance";
import { focusAppWindow } from "./support/window-focus";
import { FIXTURE_PROCESS_TOKEN_SOURCE } from "./support/fixture-process-token";

const TITLE = "Config cache plan";
const OTHER_TITLE = "Release notes";
const QUOTE = "Cache the parsed config per worktree.";
const ANSWER = `Recommendation: ${QUOTE} It avoids rereads on every command.\n\nKeep the migration step separate so a failed cache never blocks the release.`;
const COMMENT = "Does this hold for linked worktrees?";
const FOLLOW_UP = "Please cover the CLI as well.";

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
const capture = (entry) => fs.appendFileSync(path.join(process.cwd(), ".git", "cite-capture.jsonl"), JSON.stringify(entry) + "\\n");
let threadCounter = 0;
let turnCounter = 0;
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return send({ id: message.id, result: { userAgent: "assistant-citations-fixture" } });
  if (message.method === "initialized") return;
  if (message.method === "config/read") return send({ id: message.id, result: { config: {} } });
  if (message.method === "model/list") return send({ id: message.id, result: { data: [], nextCursor: null } });
  if (message.method === "account/rateLimits/read") {
    return send({ id: message.id, result: { rateLimits: null, rateLimitsByLimitId: null } });
  }
  if (message.method === "thread/goal/get") return send({ id: message.id, result: { goal: null } });
  if (message.method === "thread/start" || message.method === "thread/resume") {
    threadCounter += 1;
    const threadId = message.params.threadId || "cite-thread-" + FIXTURE_PROCESS_TOKEN + "-" + threadCounter;
    return send({ id: message.id, result: { thread: { id: threadId }, model: "fixture", cwd: process.cwd(), serviceTier: null } });
  }
  if (message.method === "turn/steer") {
    return send({ id: message.id, error: { code: -32600, message: "The fixture does not accept steering." } });
  }
  if (message.method === "turn/interrupt") return send({ id: message.id, result: {} });
  if (message.method === "turn/start") {
    const prompt = (message.params.input || []).filter((item) => item.type === "text").map((item) => item.text).join("\\n");
    capture({ kind: "prompt", prompt });
    turnCounter += 1;
    const turn = { id: "cite-turn-" + FIXTURE_PROCESS_TOKEN + "-" + turnCounter, threadId: message.params.threadId };
    const body = { id: turn.id, status: "inProgress", items: [], error: null };
    send({ id: message.id, result: { turn: body } });
    send({ method: "turn/started", params: { threadId: turn.threadId, turn: body } });
    const text = prompt.includes("[answer]") ? ${JSON.stringify(ANSWER)} : "Noted.";
    send({ method: "item/agentMessage/delta", params: { threadId: turn.threadId, turnId: turn.id, itemId: turn.id + "-answer", delta: text } });
    send({ method: "turn/completed", params: { threadId: turn.threadId, turn: { id: turn.id, status: "completed", items: [], error: null } } });
    return;
  }
  if (message.id !== undefined && message.method) send({ id: message.id, error: { code: -32601, message: "Method not found" } });
});
`;

let app!: AppFixture;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "assistant-citations",
    initialState: "conversation",
    windowDisplay: "primary",
    codexAppServerSource: appServer,
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, { recoverInterruptedRuns: false });
      try {
        const snapshot = store.shellSnapshot();
        if (!snapshot.activeConversationId || !snapshot.activeProjectId) {
          throw new Error("The citation fixture requires an active chat.");
        }
        store.updateConversation(snapshot.activeConversationId, { title: TITLE });
        store.createConversation(snapshot.activeProjectId, OTHER_TITLE);
      } finally {
        store.close();
      }
    },
  });
});

test.afterAll(async () => {
  await app?.close();
});

function prompts(): string[] {
  const path = join(app.workspaceDirectory, ".git", "cite-capture.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split("\n").filter(Boolean)
    .map((line) => (JSON.parse(line) as { prompt: string }).prompt);
}

async function capture(
  page: Page,
  info: TestInfo,
  name: string,
  stage: () => Promise<void>,
  options: { animations?: "allow" | "disabled" } = {},
): Promise<void> {
  for (const theme of ["dark", "light"] as const) {
    await setAppearanceInPlace(app, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await stage();
    const path = info.outputPath(`${name}-${theme}.png`);
    await page.screenshot({ path, animations: options.animations ?? "disabled" });
    await info.attach(`${name}-${theme}`, { path, contentType: "image/png" });
  }
}

function sidebar(page: Page): Locator {
  return page.getByRole("complementary", { name: "Project navigation", exact: true });
}

function chatColumn(page: Page): Locator {
  return page.locator(".workspace-chat-column");
}

function composer(page: Page): Locator {
  return chatColumn(page).getByRole("textbox", { name: "Message" });
}

async function openChat(page: Page, title: string): Promise<void> {
  await sidebar(page).getByText(title, { exact: true }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

function finalAnswer(page: Page): Locator {
  return chatColumn(page).locator("[data-terminal-answer-id]").filter({ hasText: QUOTE });
}

async function selectQuote(page: Page): Promise<void> {
  await page.keyboard.press("Shift");
  await page.evaluate((quote) => {
    const source = [...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]")]
      .find((element) => element.textContent?.includes(quote));
    if (!source) throw new Error("The cited answer is not rendered.");
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent?.indexOf(quote) ?? -1;
      if (index === -1) continue;
      window.getSelection()?.setBaseAndExtent(node, index, node, index + quote.length);
      return;
    }
    throw new Error("The quote is split across nodes.");
  }, QUOTE);
}

async function commentEditorPlacement(page: Page) {
  return await page.evaluate((quote) => {
    const popover = document.querySelector<HTMLElement>(".assistant-citation-comment-popover");
    const column = document.querySelector<HTMLElement>(".workspace-chat-column");
    const source = [...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]")]
      .find((element) => element.textContent?.includes(quote));
    if (!popover || !column || !source) throw new Error("The comment editor or its source is not rendered.");
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent?.indexOf(quote) ?? -1;
      if (index === -1) continue;
      range.setStart(node, index);
      range.setEnd(node, index + quote.length);
      break;
    }
    const box = popover.getBoundingClientRect();
    const text = range.getBoundingClientRect();
    const chat = column.getBoundingClientRect();
    return {
      position: getComputedStyle(popover).position,
      collapsed: popover.scrollHeight > popover.clientHeight + 1,
      insideChat: box.left >= chat.left && box.right <= chat.right,
      gapBelowQuote: box.top - text.bottom,
      overlapsQuote: box.left < text.right && box.right > text.left,
    };
  }, QUOTE);
}

function citeAction(page: Page): Locator {
  return page.getByRole("button", { name: "Cite selection in composer" });
}

async function citationHighlighted(page: Page): Promise<boolean> {
  return await page.evaluate(() => {
    const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const source = document.querySelector<HTMLElement>("[data-citation-highlighted='true']");
    return Boolean(source) && (registry ? registry.has("inertia-assistant-citation") : true);
  });
}

function sentCitation(): AssistantCitation {
  const prompt = prompts().find((entry) => entry.includes("<assistant_citations>"));
  if (!prompt) throw new Error("No cited prompt reached the provider.");
  const json = prompt.slice(prompt.indexOf("[\n"), prompt.lastIndexOf("\n</assistant_citations>"));
  return (JSON.parse(json) as { citation: AssistantCitation }[])[0]!.citation;
}

test("cites selected assistant text with a comment, sends it, and returns to the quoted passage", async ({ browserName: _browserName }, info) => {
  test.setTimeout(240_000);
  const { page } = app;
  await app.resizeWindow(1440, 960);
  await focusAppWindow(app.electronApp, page);
  await openChat(page, TITLE);

  await composer(page).fill("Plan the config cache. [answer]");
  await chatColumn(page).getByRole("button", { name: "Send message", exact: true }).click();
  await expect(finalAnswer(page)).toBeVisible();

  await selectQuote(page);
  await expect(citeAction(page)).toBeVisible();
  await capture(page, info, "cite-selection-action", async () => {
    if (!await citeAction(page).isVisible()) await selectQuote(page);
    await expect(citeAction(page)).toBeVisible();
    await expect(citeAction(page)).toHaveText("Cite");
  });

  await citeAction(page).click();
  const chip = chatColumn(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: `View cited assistant text: ${QUOTE}` }) });
  await expect(chip).toBeVisible();
  const editor = page.getByRole("dialog", { name: "Edit citation comment" });
  const commentBox = editor.getByRole("textbox", { name: "Comment on selected text" });
  await expect(commentBox).toBeVisible();
  await expect(citeAction(page)).toHaveCount(0);
  const placement = await commentEditorPlacement(page);
  expect(placement).toMatchObject({ position: "fixed", collapsed: false, insideChat: true, overlapsQuote: true });
  expect(placement.gapBelowQuote).toBeGreaterThanOrEqual(0);
  expect(placement.gapBelowQuote).toBeLessThanOrEqual(12);
  await capture(page, info, "cite-comment-editor", async () => {
    await expect(commentBox).toBeVisible();
    await expect(editor.getByRole("button", { name: "Save" })).toBeVisible();
  });

  await commentBox.fill(COMMENT);
  await commentBox.press("Enter");
  await expect(editor).toHaveCount(0);
  const commentedChip = chatColumn(page).getByRole("button", { name: `View cited assistant text: ${COMMENT}` });
  await expect(commentedChip).toBeVisible();
  await expect(chatColumn(page).getByRole("button", { name: "Edit citation comment" })).toBeVisible();
  await composer(page).fill(FOLLOW_UP);
  await expect(composer(page)).toHaveValue(FOLLOW_UP);
  await capture(page, info, "cite-composer-chip", async () => {
    await expect(commentedChip).toBeVisible();
    await expect(composer(page)).toHaveValue(FOLLOW_UP);
  });

  await chatColumn(page).getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(() => prompts().some((entry) => entry.includes("<assistant_citations>"))).toBe(true);
  const delivered = prompts().find((entry) => entry.includes("<assistant_citations>"))!;
  expect(delivered).toMatch(/^\[assistant-quote-1\]\n\nPlease cover the CLI as well\./u);
  expect(delivered).toContain("citation.comment is a user-authored request or comment");
  expect(delivered).not.toContain("inertia-citation://");
  expect(sentCitation()).toMatchObject({ text: QUOTE, comment: COMMENT, prefix: "Recommendation: " });

  const card = chatColumn(page).getByRole("button", { name: `Go to quoted response: ${QUOTE}` });
  await expect(card).toBeVisible();
  await expect(card.locator("mark")).toHaveText(QUOTE);
  await expect(chatColumn(page).getByText(COMMENT, { exact: true })).toBeVisible();
  await expect(chatColumn(page).getByText(FOLLOW_UP, { exact: true })).toBeVisible();
  await expect(composer(page)).toHaveValue("");
  await expect(chatColumn(page).getByRole("listitem").filter({ has: commentedChip })).toHaveCount(0);
  await capture(page, info, "cite-sent-card", async () => {
    await expect(card).toBeVisible();
  });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await capture(page, info, "cite-source-highlight", async () => {
    await card.click();
    await expect.poll(() => citationHighlighted(page)).toBe(true);
    await expect(finalAnswer(page)).toBeFocused();
  }, { animations: "allow" });
  await page.emulateMedia({ reducedMotion: null });
});

test("a citation sent from another chat opens its source chat, and a missing source explains itself", async ({ browserName: _browserName }, info) => {
  test.setTimeout(180_000);
  const { page } = app;
  const cited = sentCitation();
  await openChat(page, OTHER_TITLE);

  await composer(page).fill(`${serializeAssistantCitation(cited)}\n\nCompare this with the release plan.`);
  await expect(composer(page)).toHaveValue("Compare this with the release plan.");
  const chipSource = chatColumn(page).getByRole("button", { name: `View cited assistant text: ${COMMENT}` });
  await expect(chipSource).toBeVisible();
  await chatColumn(page).getByRole("button", { name: "Send message", exact: true }).click();
  const card = chatColumn(page).getByRole("button", { name: `Go to quoted response: ${QUOTE}` });
  await expect(card).toBeVisible();
  await expect.poll(() => prompts().filter((entry) => entry.includes("Compare this with the release plan.")).length).toBe(1);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await capture(page, info, "cite-cross-chat-source", async () => {
    await openChat(page, OTHER_TITLE);
    await card.click();
    await expect(page.getByRole("heading", { name: TITLE, level: 1 })).toBeVisible();
    await expect.poll(() => citationHighlighted(page)).toBe(true);
  }, { animations: "allow" });
  await page.emulateMedia({ reducedMotion: null });

  await openChat(page, OTHER_TITLE);
  const missing = { ...cited, conversationId: "00000000-0000-4000-8000-000000000000", comment: "Old answer" };
  await composer(page).fill(serializeAssistantCitation(missing));
  const missingChip = chatColumn(page).getByRole("button", { name: "View cited assistant text: Old answer" });
  await expect(missingChip).toBeVisible();
  const notice = page.getByRole("status").filter({ hasText: "The cited response is unavailable" });
  await capture(page, info, "cite-unavailable-notice", async () => {
    await missingChip.click();
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("It may have been removed. The selected text is still saved in your citation.");
  });
  await chatColumn(page).getByRole("button", { name: "Remove citation" }).click();
  await expect(missingChip).toHaveCount(0);
});
