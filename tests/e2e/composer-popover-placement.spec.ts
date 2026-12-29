// @inertia-e2e-resource isolated
import { expect, test, type Locator, type TestInfo } from "@playwright/test";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import type { ServerEvent } from "../../src/shared/contracts";
import {
  continuationIdentityForSelection,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import {
  PROMPT_STASH_CHANGED_EVENT,
  promptStashStorageKey,
} from "../../src/renderer/src/utils/promptStash";
import { expectComposerMenusInsideChat } from "./support/composer-menus";
import { openComposerTools } from "./support/composer-tools";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { addContextUsage } from "./support/context-usage";

const codexAppServerSource = `
const readline = require("node:readline");
const args = process.argv.slice(2);
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
if (args[0] === "--help") {
  process.stdout.write("Usage: codex app-server [OPTIONS] - Run the app server\\n");
  process.exit(0);
}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({ id: message.id, result: { userAgent: "composer-popover-fixture" } });
    return;
  }
  if (message.method === "initialized") return;
  if (message.method === "model/list") {
    send({ id: message.id, result: { data: [{
      id: "model-a",
      model: "model-a",
      displayName: "Model A",
      description: "Popover placement fixture",
      hidden: false,
      supportedReasoningEfforts: [
        { reasoningEffort: "low", description: "Quick" },
        { reasoningEffort: "high", description: "Careful" },
      ],
      defaultReasoningEffort: "high",
      inputModalities: ["text"],
      serviceTiers: [{
        id: "priority",
        name: "Fast",
        description: "Faster responses",
      }],
      defaultServiceTier: null,
      isDefault: true,
    }], nextCursor: null } });
    return;
  }
  if (message.method === "account/rateLimits/read") {
    send({ id: message.id, result: {
      rateLimits: null,
      rateLimitsByLimitId: null,
    } });
  }
});
`;

let app!: AppFixture;
let page!: AppFixture["page"];

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "composer-popover-placement",
    initialState: "conversation",
    seedSecondProject: true,
    codexAppServerSource,
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(
        join(testDirectory, "data", "inertia.sqlite"),
        workspaceDirectory,
        { recoverInterruptedRuns: false },
      );
      const selection = providerNativeModelSelection({
        providerId: "codex",
        modelId: "model-a",
        reasoningEffort: "high",
      });
      const continuationIdentity = continuationIdentityForSelection(
        selection,
        null,
        false,
      );
      for (const conversation of store.shellSnapshot().conversations) {
        store.updateConversation(conversation.id, {
          modelSelection: selection,
          continuationIdentity,
        });
        addContextUsage(store, conversation.id);
      }
      store.close();
    },
  });
  page = app.page;
});

test.afterAll(async () => {
  await app.close();
});

test.setTimeout(90_000);

async function expectContained(popover: Locator): Promise<{
  internallyScrollable: boolean;
  vertical: string | undefined;
  horizontal: string | undefined;
}> {
  const inspect = () => popover.evaluateAll((elements) => {
    const element = elements.length === 1 ? elements[0] : undefined;
    if (!(element instanceof HTMLElement)) return null;
    const bounds = element.getBoundingClientRect();
    const workspace = element.closest<HTMLElement>(".chat-workspace")
      ?.getBoundingClientRect();
    const pane = element.closest<HTMLElement>(".conversation-split-pane")
      ?.getBoundingClientRect();
    const positioned = element.closest<HTMLElement>(
      '[data-composer-popover-positioned="true"]',
    );
    return {
      bounds: {
        top: bounds.top,
        right: bounds.right,
        bottom: bounds.bottom,
        left: bounds.left,
      },
      workspace: workspace ? {
        top: workspace.top,
        right: workspace.right,
        bottom: workspace.bottom,
        left: workspace.left,
      } : null,
      pane: pane ? {
        top: pane.top,
        right: pane.right,
        bottom: pane.bottom,
        left: pane.left,
      } : null,
      insideWorkspace: Boolean(
        workspace
        && bounds.top >= workspace.top + 7
        && bounds.right <= workspace.right - 7
        && bounds.bottom <= workspace.bottom - 7
        && bounds.left >= workspace.left + 7
      ),
      insidePane: Boolean(
        pane
        && bounds.top >= pane.top
        && bounds.right <= pane.right
        && bounds.bottom <= pane.bottom
        && bounds.left >= pane.left
      ),
      insideViewport:
        bounds.top >= 0
        && bounds.right <= window.innerWidth
        && bounds.bottom <= window.innerHeight
        && bounds.left >= 0,
      internallyScrollable:
        getComputedStyle(element).overflowY === "auto"
        && element.scrollHeight > element.clientHeight + 1,
      vertical: positioned?.dataset.popoverVertical,
      horizontal: positioned?.dataset.popoverHorizontal,
    };
  });
  await popover.evaluate(async (element) => {
    await Promise.all(element.getAnimations()
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      .map((animation) => animation.finished.catch(() => undefined)));
    // Textarea autosizing runs in ResizeObserver; popover placement follows
    // in rAF. Animation completion alone does not settle that layout work.
    await new Promise<void>((resolve) => requestAnimationFrame(() =>
      requestAnimationFrame(() => resolve())));
  });
  let geometry: Awaited<ReturnType<typeof inspect>> = null;
  try {
    await expect.poll(async () => {
      geometry = await inspect();
      return geometry;
    }, { timeout: 3_000 }).toMatchObject({
      insideWorkspace: true,
      insidePane: true,
      insideViewport: true,
    });
  } catch {
    geometry = await inspect();
    expect(geometry, JSON.stringify(geometry)).toMatchObject({
      insideWorkspace: true,
      insidePane: true,
      insideViewport: true,
    });
  }
  // Return the same geometry that passed, rather than a later unpolled read.
  if (!geometry) throw new Error("The composer popover was not attached.");
  return geometry;
}

async function capture(testInfo: TestInfo, name: string): Promise<void> {
  const output = testInfo.outputPath(`${name}.png`);
  await page.screenshot({
    animations: "disabled",
    path: output,
    scale: "device",
  });
  await testInfo.attach(name, { path: output, contentType: "image/png" });
  if (process.env.INERTIA_CAPTURE_PR_ASSETS === "1") {
    await page.screenshot({
      animations: "disabled",
      path: join(process.cwd(), "docs", "screenshots", `${name}.png`),
      scale: "device",
    });
  }
}

test("keeps every composer utility popover inside both split panes", async (
  { browserName: _browserName },
  testInfo,
) => {
  await app.resizeWindow(1_180, 640);
  await page.evaluate(() => window.localStorage.setItem(
    "inertia:layout:conversation-split-percent:v1",
    "50",
  ));
  const conversationIds = await page.locator(".activity-thread-select").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-work-focus-id")!.slice("thread:".length)));
  await page.evaluate(({ storageKeys, changedEvent }) => {
    for (const storageKey of storageKeys) window.localStorage.setItem(storageKey, JSON.stringify({
      version: 1,
      entries: Array.from({ length: 12 }, (_, index) => ({
        id: `popover-fixture-${index}`,
        content: `Saved scratch prompt ${index + 1}: verify the active pane boundary`,
        createdAt: new Date(Date.UTC(2026, 7, 1, 10, index)).toISOString(),
        route: {
          harnessId: "codex-app-server",
          backendProfileId: "builtin:openai",
          modelId: "model-a",
          reasoningEffort: "high",
          fastMode: false,
        },
      })),
    }));
    window.dispatchEvent(new Event(changedEvent));
  }, {
    storageKeys: conversationIds.map(promptStashStorageKey),
    changedEvent: PROMPT_STASH_CHANGED_EVENT,
  });
  const secondaryTitle = "composer-popover-placement companion";
  const sidebar = page.getByRole("complementary", {
    name: "Project navigation",
  });
  await sidebar.locator(".activity-thread-select").filter({ hasText: secondaryTitle }).click({ button: "right" });
  await page.getByRole("menuitem", {
    name: "Add this chat to split view",
  }).click();

  const primary = page.getByRole("region", {
    name: "Primary chat: Inertia · composer-popover-placement fixture",
  });
  const secondary = page.getByRole("region", {
    name: `Second chat: Companion · ${secondaryTitle}`,
  });
  const separator = page.getByRole("separator", {
    name: "Resize split chats",
  });
  const refreshModels = primary.getByRole("button", {
    name: "Refresh",
    exact: true,
  });
  if (await refreshModels.isVisible()) await refreshModels.click();
  await expect(primary.getByText(
    "Saved model availability is not current",
    { exact: true },
  )).toHaveCount(0, { timeout: 20_000 });

  await page.evaluate(() => {
    const root = document.documentElement;
    root.dataset.composerUnpositionedVisible = "false";
    const inspect = (): void => {
      for (const element of document.querySelectorAll<HTMLElement>(
        ".composer .popover-anchor > .composer-popover, "
          + ".composer .composer-more-layer",
      )) {
        if (
          element.dataset.composerPopoverPositioned !== "true"
          && getComputedStyle(element).visibility !== "hidden"
        ) {
          root.dataset.composerUnpositionedVisible = "true";
        }
      }
    };
    new MutationObserver(inspect).observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
    });
  });
  await openComposerTools(page);
  await primary.getByRole("button", {
    name: /^Scratch prompts/u,
  }).click();
  const menu = primary.getByRole("menu", { name: "Scratch prompts" });
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute(
    "data-composer-popover-positioned",
    "true",
  );
  await expect(page.locator("html")).toHaveAttribute(
    "data-composer-unpositioned-visible",
    "false",
  );
  await separator.focus();
  await separator.press("Home");
  await expect(separator).toHaveAttribute("aria-valuenow", "30");
  const bottomLeft = await expectContained(menu);
  expect(bottomLeft.internallyScrollable).toBe(true);
  // Exercise a late textarea resize with the menu already open and placed.
  // Its observer schedules placement in a later frame, just as pane resizing
  // can autosize the draft after an earlier containment sample has passed.
  const textarea = primary.locator(".composer textarea");
  const previousHeight = await textarea.evaluate((element) => {
    const height = element.style.height;
    element.style.height = "49px";
    return height;
  });
  expect((await expectContained(menu)).internallyScrollable).toBe(true);
  await textarea.evaluate((element, height) => { element.style.height = height; }, previousHeight);
  await expectContained(menu);
  await capture(testInfo, "pr-221-popover-bottom-left-scratch");
  await page.keyboard.press("Escape");

  await app.resizeWindow(1_880, 720);
  await separator.focus();
  await separator.press("Home");
  await expect(separator).toHaveAttribute("aria-valuenow", "30");

  const squeezeComposers = async (maxWidth: string | null): Promise<void> => {
    for (const pane of [primary, secondary]) {
      await pane.locator(".composer").evaluate((element, width) => {
        if (width) element.style.maxWidth = width;
        else element.style.removeProperty("max-width");
      }, maxWidth);
    }
  };
  const toolsToggle = primary.getByRole("button", { name: "More tools", exact: true });
  await expect(toolsToggle).toHaveAttribute("aria-expanded", "true");
  await toolsToggle.click();
  await expect(toolsToggle).toHaveAttribute("aria-expanded", "false");
  const reasoningFolded = () => Promise.all([primary, secondary].map((pane) => pane.locator('[data-composer-fold="reasoning"]')
    .evaluate((element) => element.dataset.folded === "true")));
  for (const width of [300, 280, 260, 240, 220]) {
    await squeezeComposers(`${width}px`);
    if (await expect.poll(reasoningFolded, { timeout: 2_000 }).toEqual([true, true]).then(() => true, () => false)) break;
  }
  for (const pane of [primary, secondary]) {
    await expect(pane.locator('[data-composer-fold="reasoning"]')).toHaveAttribute("data-folded", "true");
  }
  const primaryMore = primary.getByRole("button", {
    name: "More composer options",
  });
  await primaryMore.focus();
  await primaryMore.press("ArrowDown");
  const primaryRoot = primary.getByRole("menu", {
    name: "More composer options",
  });
  const primaryRootSurface = primary.locator(".composer-more-popover");
  await expect(primaryRoot).toBeVisible();
  await expectContained(primaryRoot);
  await expect(primaryRoot.getByRole("menuitem", { name: /^(Access|Mode|Branch)\b/u })).toHaveCount(0);
  const primaryReasoningItem = primaryRoot.getByRole("menuitem", {
    name: /^Reasoning\b/u,
  });
  await expect(primaryReasoningItem).toBeEnabled();
  await primaryReasoningItem.focus();
  await primaryReasoningItem.press("ArrowRight");
  const primaryReasoningMenu = primary.getByRole("menu", {
    name: "Reasoning options",
    exact: true,
  });
  await expect(primaryReasoningMenu).toBeVisible();
  await expect(primaryReasoningMenu.getByRole("menuitemradio").first()).toBeFocused();
  await expectContained(primaryRootSurface);
  await expectContained(primaryReasoningMenu);
  await capture(testInfo, "pr-221-popover-left-reasoning");
  await page.keyboard.press("Escape");
  await expect(primaryMore).toBeFocused();
  await separator.focus();
  await separator.press("End");
  await expect(separator).toHaveAttribute("aria-valuenow", "70");

  const secondaryMore = secondary.getByRole("button", {
    name: "More composer options",
  });
  await secondaryMore.focus();
  await secondaryMore.press("ArrowDown");
  const secondaryRoot = secondary.getByRole("menu", {
    name: "More composer options",
  });
  const secondaryRootSurface = secondary.locator(".composer-more-popover");
  const reasoningItem = secondaryRoot.getByRole("menuitem", {
    name: /^Reasoning\b/u,
  });
  await expect(reasoningItem).toBeVisible();
  await reasoningItem.focus();
  await reasoningItem.press("ArrowRight");
  const reasoningMenu = secondary.getByRole("menu", {
    name: "Reasoning options",
    exact: true,
  });
  await expect(reasoningMenu).toBeVisible();
  await expect(reasoningMenu.getByRole("menuitemradio").first()).toBeFocused();
  await expectContained(secondaryRootSurface);
  await expectContained(reasoningMenu);
  await app.resizeWindow(1_840, 680);
  await expectContained(secondaryRootSurface);
  await expectContained(reasoningMenu);
  await capture(testInfo, "pr-221-popover-right-reasoning");
  await page.keyboard.press("Escape");
  await expect(secondaryMore).toBeFocused();
  await squeezeComposers("220px");
  for (const pane of [primary, secondary]) {
    for (const name of [/^Choose model/u, /^More composer options$/u, /^Start dictation$/u]) {
      const control = pane.getByRole("button", { name });
      await expect.poll(
        () => control.evaluate((button) => button.getBoundingClientRect().width),
        { message: `Keep ${name.source} clickable in a narrow split` },
      ).toBeGreaterThanOrEqual(24);
      await control.click({ trial: true });
    }
  }
  await squeezeComposers(null);
  await openComposerTools(page);

  await app.resizeWindow(1_180, 720);
  for (const reducedMotion of ["reduce", "no-preference"] as const) {
    await page.emulateMedia({ reducedMotion });
    for (const [pane, key] of [[primary, "Home"], [secondary, "End"]] as const) {
      await separator.focus();
      await separator.press(key);
      await expect(separator).toHaveAttribute("aria-valuenow", key === "Home" ? "30" : "70");
      await expectComposerMenusInsideChat(pane);
    }
  }
  await page.emulateMedia({ reducedMotion: null });

  await app.resizeWindow(1_180, 640);
  await separator.focus();
  await separator.press("Enter");
  await secondary.getByRole("button", {
    name: /^Scratch prompts/u,
  }).click();
  const secondaryScratch = secondary.getByRole("menu", {
    name: "Scratch prompts",
  });
  await expect(secondaryScratch).toBeVisible();
  await separator.focus();
  await separator.press("End");
  await expect(separator).toHaveAttribute("aria-valuenow", "70");
  const bottomRight = await expectContained(secondaryScratch);
  expect(bottomRight.internallyScrollable).toBe(true);
  await capture(testInfo, "pr-221-popover-bottom-right-scratch");
  await page.keyboard.press("Escape");

  await expect(page.locator("html")).toHaveAttribute(
    "data-composer-unpositioned-visible",
    "false",
  );
  expect(app.rendererErrors).toEqual([]);
});

test("anchors dollar suggestions to the editor without a Skills toolbar button", async () => {
  await app.resizeWindow(900, 800);
  await page.routeWebSocket(/ws:\/\/127\.0\.0\.1:/u, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      const frame = JSON.parse(String(message)) as ServerEvent;
      const event = frame.type === "runtime.event" ? frame.event : frame;
      const workflow = event.type === "request.result" && event.result.kind === "agent.workflow" ? event.result.workflow : null;
      if (workflow) {
        workflow.skillsCapability = { kind: "codex-native", available: true, label: "Codex skills" };
        workflow.skills = [{
          id: "geometry-review", conversationId: workflow.conversationId,
          name: "review", description: "Review this project", shortDescription: null,
          scope: "repo", enabled: true, source: "codex-native",
        }];
      }
      socket.send(JSON.stringify(frame));
    });
  });
  await page.reload();
  const editor = page.getByLabel("Message", { exact: true }).first();
  await expect(editor).toBeEnabled();
  await expect(page.locator(".composer-skills-trigger")).toHaveCount(0);
  await editor.fill("Use $rev for this change");
  for (let index = 0; index < " for this change".length; index += 1) {
    await editor.press("ArrowLeft");
  }
  const suggestions = page.getByRole("listbox", { name: "Skill suggestions" });
  await expect(suggestions.getByRole("option", { name: /\$review/u })).toBeVisible();
  const popup = page.locator(".composer-skills-popover");
  await expect.poll(async () => {
    const bounds = await popup.boundingBox();
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    return Boolean(bounds && viewport && bounds.x >= 0 && bounds.y >= 0
      && bounds.x + bounds.width <= viewport.width && bounds.y + bounds.height <= viewport.height);
  }).toBe(true);
  await editor.press("Tab");
  await expect(editor).toHaveValue("Use $review for this change");
  await expect(editor).toBeFocused();
  await expect(suggestions).toHaveCount(0);
  expect(app.rendererErrors).toEqual([]);
});
