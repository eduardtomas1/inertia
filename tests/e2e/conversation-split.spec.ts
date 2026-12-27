// @inertia-e2e-resource primary-display
import { expect, test, type TestInfo } from "@playwright/test";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { openComposerTools } from "./support/composer-tools";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { captureAgentBrowserSnapshot, expectHoverRetargetingGuard, expectMicrotaskFocusTheftBlocked, expectSemanticClickBoundaries, typeAgentBrowserField } from "./support/agent-browser-security";
import { verifyBrowserEvidence } from "./support/browser-evidence";
import { expectPaneComposerClearOfTerminalHandle, openConversationPaneTool, openPaneTerminal, selectWorkspaceTool } from "./support/workspace-tools";
let app!: AppFixture;
let page!: AppFixture["page"];
let primaryConversationId = "";
const primaryTitle = "conversation-split fixture";
const secondaryTitle = "conversation-split companion";
type ScopedPanes = Awaited<ReturnType<typeof verifyScopedTools>>;
type ScopedBrowsers = Awaited<ReturnType<typeof verifyScopedBrowsers>>;
// These checkpoints continue one native session, including both projects,
// shells, drafts and browser ownership. A failure skips later checkpoints.
test.describe.configure({ mode: "serial" });
let scopedPanes: ScopedPanes;
let scopedBrowsers: ScopedBrowsers;

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "conversation-split",
    initialState: "conversation",
    windowDisplay: "primary",
    seedSecondProject: true,
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(
        join(testDirectory, "data", "inertia.sqlite"),
        workspaceDirectory,
        { recoverInterruptedRuns: false },
      );
      for (const conversation of store.snapshot().conversations) {
        const pane = conversation.title.endsWith("companion")
          ? "secondary"
          : "primary";
        if (pane === "primary") primaryConversationId = conversation.id;
        store.createMessage(
          conversation.id,
          `\`\`\`ts\nconst pane = "${pane}";\n\`\`\``,
          "assistant",
        );
        const timestamp = new Date().toISOString();
        store.upsertAgentGoal({
          conversationId: conversation.id,
          source: "inertia-local",
          providerSessionId: null,
          objective: pane === "primary"
            ? "Primary chat objective"
            : "Secondary chat objective",
          status: "active",
          tokenBudget: null,
          tokensUsed: null,
          timeUsedSeconds: null,
          createdAt: timestamp,
          updatedAt: timestamp,
          synchronizedAt: null,
        });
      }
      store.close();
    },
  });
  page = app.page;
});

test.afterAll(async () => {
  await app?.close();
});

async function verifyScopedTools(testInfo: TestInfo) {
  await app.resizeWindow(1440, 920);
  await page.keyboard.press("Escape");

  const sidebar = page.getByRole("complementary", {
    name: "Project navigation",
  });

  await sidebar.locator(".activity-thread-select").filter({ hasText: secondaryTitle }).click({ button: "right" });
  await page.getByRole("menuitem", {
    name: "Add this chat to split view",
  }).click();

  const split = page.getByRole("main", {
    name: "Split conversation workspace",
  });
  const primary = page.getByRole("region", {
    name: `Primary chat: Inertia · ${primaryTitle}`,
  });
  const secondary = page.getByRole("region", {
    name: `Second chat: Companion · ${secondaryTitle}`,
  });
  await expect(split).toBeVisible();
  await expect(primary).toBeVisible();
  await expect(secondary).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(1);
  const primaryCode = primary.locator(".response-code-block");
  const secondaryCode = secondary.locator(".response-code-block");
  await expect(primaryCode).toHaveCount(1);
  await expect(secondaryCode).toHaveCount(1);
  const primaryWrap = primaryCode.getByRole("button", { name: "Wrap" });
  await primaryWrap.click();
  await expect(primaryCode.locator("pre")).toHaveClass(/wraps/u);
  await expect(secondaryCode.locator("pre")).not.toHaveClass(/wraps/u);
  await app.electronApp.evaluate(({ clipboard }) =>
    clipboard.writeText("split-clipboard-sentinel"));
  await secondaryCode.getByRole("button", { name: "Copy", exact: true }).click();
  await expect.poll(() => app.electronApp.evaluate(({ clipboard }) =>
    clipboard.readText())).toBe('const pane = "secondary";');
  const duplicateIds = await page.locator("[id]").evaluateAll((elements) => {
    const counts = new Map<string, number>();
    for (const element of elements) {
      counts.set(element.id, (counts.get(element.id) ?? 0) + 1);
    }
    return [...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([id]) => id);
  });
  expect(duplicateIds).toEqual([]);

  const primaryMessage = primary.getByRole("textbox", { name: "Message" });
  const secondaryMessage = secondary.getByRole("textbox", { name: "Message" });
  await expect(primary.getByRole("button", {
    name: /Local objective/u,
  })).toHaveCount(0);
  await expect(secondary.getByRole("button", {
    name: /Local objective/u,
  })).toHaveCount(0);
  await expect(primary.getByRole("complementary", {
    name: "Workspace tools",
  })).not.toBeVisible();
  await expect(secondary.getByRole("complementary", {
    name: "Workspace tools",
  })).not.toBeVisible();

  await primaryMessage.fill("/goal");
  await primary.getByRole("option", { name: /^\/goal/u }).click();
  const primaryGoalSurface = primary.getByRole("region", {
    name: "Codex goal",
  });
  await expect(primaryGoalSurface).toContainText(
    "One separately tracked goal",
  );
  await expect(primaryGoalSurface).not.toContainText("Primary chat objective");
  await expect(secondary.getByRole("region", {
    name: "Codex goal",
  })).toHaveCount(0);
  await expect(primary.getByRole("complementary", {
    name: "Workspace tools",
  })).not.toBeVisible();
  const chatGoalScreenshot = testInfo.outputPath(
    "cross-project-split-chat-goal.png",
  );
  await page.screenshot({
    animations: "disabled",
    path: chatGoalScreenshot,
  });
  await testInfo.attach("cross-project-split-chat-goal", {
    path: chatGoalScreenshot,
    contentType: "image/png",
  });
  await expect(secondary.getByRole("region", {
    name: "Codex goal",
  })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(primaryGoalSurface).toHaveCount(0);
  await expect(primaryMessage).toBeFocused();

  await primaryMessage.fill("Draft owned by Inertia");
  await secondaryMessage.fill("Draft owned by Companion");
  await expect(primaryMessage).toHaveValue("Draft owned by Inertia");
  await expect(secondaryMessage).toHaveValue("Draft owned by Companion");

  await openComposerTools(page);
  await primary.getByRole("button", { name: "Scratch prompts" }).click();
  await primary.getByRole("menu", { name: "Scratch prompts" })
    .getByRole("menuitem", { name: /Save current prompt/u })
    .click();
  await expect(primaryMessage).toHaveValue("");
  const primaryStash = primary.getByRole("button", {
    name: "Scratch prompts, 1 saved",
  });
  await expect(primaryStash).toBeVisible();
  await expect(secondary.getByRole("button", {
    name: "Scratch prompts, 1 saved",
  })).toHaveCount(0);
  await secondary.getByRole("button", { name: "Scratch prompts", exact: true }).click();
  const secondaryStashMenu = secondary.getByRole("menu", { name: "Scratch prompts" });
  await expect(secondaryStashMenu).toContainText("No scratch prompts saved yet.");
  await expect(secondaryStashMenu.getByRole("menuitem", { name: /^Draft owned by Inertia/u })).toHaveCount(0);
  await expect(secondaryMessage).toHaveValue("Draft owned by Companion");
  await secondaryStashMenu.getByRole("menuitem", { name: /Save current prompt/u }).click();
  await expect(secondaryMessage).toHaveValue("");
  const secondaryStash = secondary.getByRole("button", {
    name: "Scratch prompts, 1 saved",
  });
  await expect(secondaryStash).toBeVisible();
  await secondaryStash.click();
  await expect(secondaryStashMenu.getByRole("menuitem", { name: /^Draft owned by Inertia/u })).toHaveCount(0);
  await secondaryStashMenu.getByRole("menuitem", { name: /^Draft owned by Companion/u }).click();
  await expect(secondaryMessage).toHaveValue("Draft owned by Companion");
  await expect(secondaryMessage).toBeFocused();
  await primaryStash.click();
  const primaryStashMenu = primary.getByRole("menu", { name: "Scratch prompts" });
  await expect(primaryStashMenu.getByRole("menuitem", { name: /^Draft owned by Companion/u })).toHaveCount(0);
  await primaryStashMenu.getByRole("menuitem", { name: /^Draft owned by Inertia/u }).click();
  await expect(primaryMessage).toBeFocused();

  await expect(primaryMessage).toHaveValue("Draft owned by Inertia");
  await expect(secondaryMessage).toHaveValue("Draft owned by Companion");
  await secondary.getByRole("button", { name: "Send message" }).click();
  await expect(split).toBeVisible();
  await expect(primary).toBeVisible();
  await expect(secondary).toBeVisible();
  await expect(primaryMessage).toHaveValue("Draft owned by Inertia");
  await expect(
    secondary.getByText("Draft owned by Companion", { exact: true }),
  ).toBeVisible();
  await secondaryMessage.fill("Draft owned by Companion");

  const primaryGoal = await openConversationPaneTool(primary, primaryTitle, "Goal");
  const secondaryGoal = await openConversationPaneTool(
    secondary,
    secondaryTitle,
    "Goal",
  );
  await expect(primaryGoal.getByRole("region", {
    name: "Goals and agent workflows",
  })).toBeVisible();
  await expect(secondaryGoal.getByRole("region", {
    name: "Goals and agent workflows",
  })).toBeVisible();
  await expect(primaryGoal.getByText("Inertia local", { exact: true }))
    .toBeVisible();
  await expect(secondaryGoal.getByText("Inertia local", { exact: true }))
    .toBeVisible();
  const goalDuplicateIds = await page.locator("[id]").evaluateAll(
    (elements) => {
      const counts = new Map<string, number>();
      for (const element of elements) {
        counts.set(element.id, (counts.get(element.id) ?? 0) + 1);
      }
      return [...counts.entries()]
        .filter(([, count]) => count > 1)
        .map(([id]) => id);
    },
  );
  expect(goalDuplicateIds).toEqual([]);
  const goalSplitScreenshot = testInfo.outputPath(
    "cross-project-split-goals.png",
  );
  await page.screenshot({
    animations: "disabled",
    path: goalSplitScreenshot,
  });
  await testInfo.attach("cross-project-split-goals", {
    path: goalSplitScreenshot,
    contentType: "image/png",
  });

  const primaryFiles = await openConversationPaneTool(primary, primaryTitle, "Files");
  await expect(
    primaryFiles.getByRole("treeitem", { name: "sample.ts", exact: true }),
  ).toBeVisible();
  await expect(
    primaryFiles.getByRole("treeitem", { name: "beta-only.ts", exact: true }),
  ).toHaveCount(0);

  const secondaryFiles = await openConversationPaneTool(
    secondary,
    secondaryTitle,
    "Files",
  );
  await expect(
    secondaryFiles.getByRole("treeitem", {
      name: "beta-only.ts",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    secondaryFiles.getByRole("treeitem", { name: "sample.ts", exact: true }),
  ).toHaveCount(0);

  const primaryChanges = await openConversationPaneTool(primary, primaryTitle, "Changes");
  const primaryChangedFiles = primaryChanges.getByRole("navigation", {
    name: "Git repositories and changed files",
  });
  await expect(primaryChangedFiles.getByText("sample.ts", { exact: true }))
    .toBeVisible();
  await expect(primaryChangedFiles.getByText("beta-only.ts", { exact: true }))
    .toHaveCount(0);

  const secondaryChanges = await openConversationPaneTool(
    secondary,
    secondaryTitle,
    "Changes",
  );
  const secondaryChangedFiles = secondaryChanges.getByRole("navigation", {
    name: "Git repositories and changed files",
  });
  await expect(secondaryChangedFiles.getByText("beta-only.ts", { exact: true }))
    .toBeVisible();
  await expect(secondaryChangedFiles.getByText("sample.ts", { exact: true }))
    .toHaveCount(0);

  const primaryTerminal = await openPaneTerminal(primary, primaryTitle);
  const secondaryTerminal = await openPaneTerminal(secondary, secondaryTitle);
  const primarySession = primaryTerminal.locator(
    ".terminal-panel[data-terminal-id]",
  );
  const secondarySession = secondaryTerminal.locator(
    ".terminal-panel[data-terminal-id]",
  );
  await expect(primarySession).toHaveAttribute("data-terminal-id", /.+/u);
  await expect(secondarySession).toHaveAttribute("data-terminal-id", /.+/u);
  const primaryTerminalId =
    await primarySession.getAttribute("data-terminal-id");
  const secondaryTerminalId =
    await secondarySession.getAttribute("data-terminal-id");
  expect(primaryTerminalId).not.toBe(secondaryTerminalId);
  await expect(primaryTerminal.getByRole("tab", { name: "Terminal 1" }))
    .toHaveAccessibleDescription("Terminal 1 · Inertia");
  await expect(secondaryTerminal.getByRole("tab", { name: "Terminal 1" }))
    .toHaveAccessibleDescription("Terminal 1 · Companion");
  const secondaryTerminalSurface = await openConversationPaneTool(secondary, secondaryTitle, "Terminal");
  await expect(secondaryTerminalSurface.locator(".terminal-panel[data-terminal-id]"))
    .toHaveAttribute("data-terminal-id", secondaryTerminalId!);
  await expect(secondaryTerminal).toBeHidden();
  await expect(primaryTerminal).toBeVisible();
  await expect(primarySession).toHaveAttribute("data-terminal-id", primaryTerminalId!);
  await selectWorkspaceTool(secondaryTerminalSurface, "Changes");
  await openPaneTerminal(secondary, secondaryTitle);
  await expect(secondarySession).toHaveAttribute("data-terminal-id", secondaryTerminalId!);
  const setUiScale = async (height: number, zoom: number, scale: string) => {
    await app.resizeWindow(1440, height);
    await page.evaluate((value) => { document.documentElement.dataset.interfaceScale = value; }, scale);
    await app.electronApp.evaluate(({ BrowserWindow }, factor) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.setZoomFactor(factor);
    }, zoom);
  };
  const originalScale = await page.evaluate(() => document.documentElement.dataset.interfaceScale ?? "default");
  try {
    for (const [height, zoom, scale] of [[600, 1.25, "large"], [600, 1, "default"], [760, 1.25, "large"]] as const) {
      await setUiScale(height, zoom, scale);
      for (const pane of [primary, secondary]) await expectPaneComposerClearOfTerminalHandle(pane);
    }
  } finally {
    // A failed geometry check must not leave zoom 1.25 for the rest of this test.
    await setUiScale(920, 1, originalScale);
  }

  const wideScreenshot = testInfo.outputPath(
    "cross-project-split-independent-tools.png",
  );
  await page.screenshot({
    animations: "disabled",
    path: wideScreenshot,
  });
  await testInfo.attach("cross-project-split-independent-tools", {
    path: wideScreenshot,
    contentType: "image/png",
  });

  return { sidebar, split, primary, secondary, primaryTerminalId, secondaryTerminalId };
}

async function verifyScopedBrowsers(testInfo: TestInfo, panes: ScopedPanes) {
  const { primary, secondary } = panes;
  const primaryPreview = await openConversationPaneTool(
    primary,
    primaryTitle,
    "Browser",
  );
  const secondaryPreview = await openConversationPaneTool(
    secondary,
    secondaryTitle,
    "Browser",
  );
  const primaryPreviewUrl = `${app.previewUrl}primary-project`;
  const secondaryPreviewUrl = `${app.previewUrl}companion-project`;
  await primaryPreview.getByRole("textbox", {
    name: "Preview address",
  }).fill(primaryPreviewUrl);
  await primaryPreview.getByRole("textbox", { name: "Preview address" }).press("Enter");
  await secondaryPreview.getByRole("textbox", {
    name: "Preview address",
  }).fill(secondaryPreviewUrl);
  await secondaryPreview.getByRole("textbox", {
    name: "Preview address",
  }).press("Enter");
  await expect(primaryPreview.getByRole("textbox", {
    name: "Preview address",
  })).toHaveValue(primaryPreviewUrl);
  await expect(secondaryPreview.getByRole("textbox", {
    name: "Preview address",
  })).toHaveValue(secondaryPreviewUrl);
  await expect.poll(() => app.electronApp.evaluate(
    ({ webContents }, urls) => urls.every((url) =>
      webContents.getAllWebContents().some((contents) =>
        contents.getURL() === url)),
    [primaryPreviewUrl, secondaryPreviewUrl],
  )).toBe(true);
  await expect.poll(() => app.electronApp.evaluate(
    ({ webContents }, urls) => urls.map((url) => webContents.getAllWebContents()
      .find((contents) => contents.getURL() === url)?.navigationHistory.canGoBack()),
    [primaryPreviewUrl, secondaryPreviewUrl],
  )).toEqual([false, false]);
  const previewStorageIsolation = await app.electronApp.evaluate(
    async ({ BrowserWindow }, urls) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (!window) return null;
      const previews = window.contentView.children
        .map((view) => Reflect.get(view, "webContents") as
          | {
            getURL: () => string;
            executeJavaScript: (code: string) => Promise<unknown>;
          }
          | undefined)
        .filter((contents): contents is NonNullable<typeof contents> =>
          Boolean(contents && urls.includes(contents.getURL())));
      const primaryContents = previews.find(
        (contents) => contents.getURL() === urls[0],
      );
      const secondaryContents = previews.find(
        (contents) => contents.getURL() === urls[1],
      );
      if (!primaryContents || !secondaryContents) return null;
      await primaryContents.executeJavaScript(`
        localStorage.setItem("inertia-preview-isolation", "primary");
        document.cookie = "inertia-preview-isolation=primary; path=/";
      `);
      return await secondaryContents.executeJavaScript(`({
        local: localStorage.getItem("inertia-preview-isolation"),
        cookie: document.cookie
      })`);
    },
    [primaryPreviewUrl, secondaryPreviewUrl],
  );
  expect(previewStorageIsolation).toEqual({
    local: null,
    cookie: "",
  });
  await primaryPreview.getByRole("button", { name: "Open browser page" }).click();
  const browserTabs = primaryPreview.locator(".preview-tabs").getByRole("tab");
  await expect(browserTabs).toHaveCount(2);
  const secondPrimaryPreviewUrl = `${app.previewUrl}agent-browser-page`;
  await primaryPreview.getByRole("textbox", {
    name: "Preview address",
  }).fill(secondPrimaryPreviewUrl);
  await primaryPreview.getByRole("textbox", { name: "Preview address" }).press("Enter");
  await expect.poll(() => app.electronApp.evaluate(
    ({ webContents }, url) => webContents.getAllWebContents().some(
      (contents) => contents.getURL() === url,
    ),
    secondPrimaryPreviewUrl,
  )).toBe(true);
  await expect(primaryPreview.locator(".preview-tab-shell.active"))
    .toContainText("Agent browser source");
  const semanticSnapshot = await captureAgentBrowserSnapshot(app, primaryConversationId);
  expect(semanticSnapshot.ok).toBe(true);
  const semanticElements = JSON.parse(semanticSnapshot.text ?? "{}") as {
    elements?: Array<{ ref?: string; name?: string }>;
  };
  const hoverRef = semanticElements.elements?.find((element) => element.name === "Hover-moving action")?.ref;
  expect(hoverRef).toMatch(/^e\d+$/u);
  await expectHoverRetargetingGuard(app, primaryConversationId, secondPrimaryPreviewUrl, hoverRef!);
  await expectSemanticClickBoundaries(app, primaryConversationId, secondPrimaryPreviewUrl);
  const navigationSnapshot = await captureAgentBrowserSnapshot(app, primaryConversationId);
  expect(navigationSnapshot.ok).toBe(true);
  const navigationElements = JSON.parse(navigationSnapshot.text ?? "{}") as {
    elements?: Array<{ ref?: string; name?: string }>;
  };
  const navigationRef = navigationElements.elements?.find(
    (element) => element.name === "Continue in Browser",
  )?.ref;
  expect(navigationRef).toMatch(/^e\d+$/u);
  const clickResult = await app.electronApp.evaluate(
    async (_electron, request) => {
      const runtime = Reflect.get(globalThis, "__inertiaTestRuntime") as {
        agentBrowser: (
          id: string,
          command: { action: "click"; ref: string },
        ) => Promise<{ ok: boolean }>;
      };
      return await runtime.agentBrowser(request.conversationId, {
        action: "click",
        ref: request.ref,
      });
    },
    { conversationId: primaryConversationId, ref: navigationRef! },
  );
  expect(clickResult.ok).toBe(true);
  const browserDestinationUrl = `${app.previewUrl}agent-browser-destination`;
  expect(await app.electronApp.evaluate(
    ({ webContents }, url) => webContents.getAllWebContents().some(
      (contents) => contents.getURL() === url,
    ),
    browserDestinationUrl,
  )).toBe(true);
  expect(await app.electronApp.evaluate(
    async ({ webContents }, url) => {
      const contents = webContents.getAllWebContents().find(
        (candidate) => candidate.getURL() === url,
      );
      return await contents?.executeJavaScript(`(() => {
        const input = document.querySelector("input[name='query']");
        if (!(input instanceof HTMLInputElement)) return false;
        input.value = "inertia";
        input.focus();
        return document.activeElement === input;
      })()`);
    },
    browserDestinationUrl,
  )).toBe(true);
  await expect(app.electronApp.evaluate(
    async (_electron, conversationId) => {
      const runtime = Reflect.get(globalThis, "__inertiaTestRuntime") as {
        agentBrowser: (
          id: string,
          command: { action: "press"; key: "Enter" },
        ) => Promise<{ ok: boolean }>;
      };
      return await runtime.agentBrowser(conversationId, {
        action: "press",
        key: "Enter",
      });
    },
    primaryConversationId,
  )).resolves.toMatchObject({ ok: true });
  const keyDestinationUrl = `${app.previewUrl}agent-browser-key-destination?query=inertia`;
  await expect(primaryPreview.getByRole("textbox", {
    name: "Preview address",
  })).toHaveValue(keyDestinationUrl);
  const typeResult = await typeAgentBrowserField(
    app,
    primaryConversationId,
    "Type destination",
    "inertia",
  );
  expect(typeResult).toMatchObject({ ok: true });
  const typeDestinationUrl = `${app.previewUrl}agent-browser-type-destination?query=inertia`;
  await expect.poll(() => app.electronApp.evaluate(
    ({ webContents }, url) => webContents.getAllWebContents().some(
      (contents) => contents.getURL() === url
        && contents.getTitle() === "Agent browser type destination",
    ),
    typeDestinationUrl,
  )).toBe(true);
  await expectMicrotaskFocusTheftBlocked(app, primaryConversationId, typeDestinationUrl);
  expect(await app.electronApp.evaluate(
    async ({ webContents }, url) => {
      const contents = webContents.getAllWebContents().find(
        (candidate) => candidate.getURL() === url,
      );
      return await contents?.executeJavaScript(`(() => {
        const input = document.querySelector("input[type='file']");
        if (!(input instanceof HTMLInputElement)) return false;
        input.focus();
        document.querySelector("button")?.scrollIntoView({ block: "nearest" });
        return document.activeElement === input;
      })()`);
    },
    typeDestinationUrl,
  )).toBe(true);
  await expect(app.electronApp.evaluate(
    async (_electron, conversationId) => {
      const runtime = Reflect.get(globalThis, "__inertiaTestRuntime") as {
        agentBrowser: (
          id: string,
          command: { action: "press"; key: "Enter" },
        ) => Promise<{ code?: string; ok: boolean }>;
      };
      return await runtime.agentBrowser(conversationId, {
        action: "press",
        key: "Enter",
      });
    },
    primaryConversationId,
  )).resolves.toMatchObject({ ok: false, code: "invalid" });
  await expect(app.electronApp.evaluate(
    async (_electron, conversationId) => {
      type Command =
        | { action: "snapshot" }
        | { action: "click"; ref: string };
      type Result = { ok: boolean; text?: string };
      const runtime = Reflect.get(globalThis, "__inertiaTestRuntime") as {
        agentBrowser: (id: string, command: Command) => Promise<Result>;
      };
      const snapshot = await runtime.agentBrowser(conversationId, { action: "snapshot" });
      if (!snapshot.ok || !snapshot.text) return { ok: false, stage: "snapshot" };
      const parsed = JSON.parse(snapshot.text) as {
        elements: Array<{ name: string; ref: string }>;
      };
      const ref = parsed.elements.find(
        (element) => element.name === "Choose through page handler",
      )?.ref;
      if (!ref) return { ok: false, stage: "ref" };
      return await runtime.agentBrowser(conversationId, { action: "click", ref });
    },
    primaryConversationId,
  )).resolves.toMatchObject({ ok: true });
  await expect.poll(() => app.electronApp.evaluate(
    async ({ webContents }, url) => {
      const contents = webContents.getAllWebContents().find(
        (candidate) => candidate.getURL() === url,
      );
      if (!contents) return null;
      return {
        attached: contents.debugger.isAttached(),
        invoked: await contents.executeJavaScript(
          "window.__delayedPickerInvoked === true",
        ),
        selectedFiles: await contents.executeJavaScript(
          "document.querySelector('input[type=file]')?.files?.length ?? -1",
        ),
      };
    },
    typeDestinationUrl,
  )).toEqual({ attached: true, invoked: true, selectedFiles: 0 });
  await verifyBrowserEvidence({
    app,
    page,
    testInfo,
    primary,
    primaryPreview,
    secondaryPreview,
    primaryConversationId,
    typeDestinationUrl,
  });
  await primaryPreview.locator(".preview-tab-shell.active .preview-tab-close").click();
  await expect(browserTabs).toHaveCount(0);
  await expect.poll(() => app.nativePreviewIsVisible(primaryPreviewUrl)).toBe(true);
  await app.electronApp.evaluate(({ dialog }, path) => {
    Reflect.set(dialog, "showOpenDialog", async () => ({
      canceled: false,
      filePaths: [path],
      bookmarks: [],
    }));
  }, app.attachmentImagePath);
  await primary.getByRole("button", {
    name: "Attach images, documents, or spreadsheets",
  }).click();
  await primary.getByRole("button", {
    name: "Preview attachment preview.png",
  }).click();
  const attachmentDialog = page.getByRole("dialog", { name: "preview.png" });
  await expect(attachmentDialog).toBeVisible();
  await expect.poll(() => app.electronApp.evaluate(
    ({ BrowserWindow }, urls) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (!window) return false;
      const previews = window.contentView.children
        .filter((view) => {
          const contents = Reflect.get(view, "webContents") as
            | { getURL: () => string }
            | undefined;
          return contents && urls.includes(contents.getURL());
        });
      return previews.length === 2 && previews.every((view) => !view.getVisible());
    },
    [primaryPreviewUrl, secondaryPreviewUrl],
  )).toBe(true);
  await attachmentDialog.getByRole("button", {
    name: "Close preview of preview.png",
  }).click();
  await expect.poll(() => app.electronApp.evaluate(
    ({ BrowserWindow }, urls) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (!window) return false;
      const previews = window.contentView.children
        .filter((view) => {
          const contents = Reflect.get(view, "webContents") as
            | { getURL: () => string }
            | undefined;
          return contents && urls.includes(contents.getURL());
        });
      return previews.length === 2 && previews.every((view) => {
          const bounds = view.getBounds();
          return view.getVisible() && bounds.width > 0 && bounds.height > 0;
        });
    },
    [primaryPreviewUrl, secondaryPreviewUrl],
  )).toBe(true);
  await primaryPreview.locator('[data-workspace-tab="changes"]').click();
  await secondaryPreview.locator('[data-workspace-tab="changes"]').click();

  return { ...panes, primaryPreviewUrl, secondaryPreviewUrl };
}

async function verifyPromotion(testInfo: TestInfo, browsers: ScopedBrowsers): Promise<void> {
  const { sidebar, split, primaryTerminalId, secondaryTerminalId, primaryPreviewUrl, secondaryPreviewUrl } = browsers;
  let { primary, secondary } = browsers;
  await sidebar.locator("button.activity-thread-select")
    .filter({ hasText: secondaryTitle })
    .click();
  primary = page.getByRole("region", {
    name: `Primary chat: Companion · ${secondaryTitle}`,
  });
  secondary = page.getByRole("region", {
    name: `Second chat: Inertia · ${primaryTitle}`,
  });
  await expect(primary).toBeVisible();
  await expect(secondary).toBeVisible();
  await expect(primary).toHaveAttribute(
    "id",
    "secondary-conversation-pane",
  );
  await expect(secondary).toHaveAttribute(
    "id",
    "primary-conversation-pane",
  );
  const promotedBounds = await primary.boundingBox();
  const demotedBounds = await secondary.boundingBox();
  expect(promotedBounds).not.toBeNull();
  expect(demotedBounds).not.toBeNull();
  expect(promotedBounds!.x).toBeLessThan(demotedBounds!.x);
  await expect(primary.getByRole("textbox", { name: "Message" }))
    .toHaveValue("Draft owned by Companion");
  await expect(secondary.getByRole("textbox", { name: "Message" }))
    .toHaveValue("Draft owned by Inertia");
  // Each pane keeps its own docked terminal, labelled with its project.
  await expect(primary.locator(".conversation-pane-chat > .terminal-dock")
    .getByRole("tab", { name: "Terminal 1" }))
    .toHaveAccessibleDescription("Terminal 1 · Companion");
  await expect(secondary.locator(".conversation-pane-chat > .terminal-dock")
    .getByRole("tab", { name: "Terminal 1" }))
    .toHaveAccessibleDescription("Terminal 1 · Inertia");
  await expect(
    primary.locator(".terminal-panel[data-terminal-id]"),
  ).toHaveAttribute(
    "data-terminal-id",
    secondaryTerminalId ?? "",
  );
  await expect(
    secondary.locator(".terminal-panel[data-terminal-id]"),
  ).toHaveAttribute(
    "data-terminal-id",
    primaryTerminalId ?? "",
  );
  await expect(secondary.getByRole("button", {
    name: "Preview attachment preview.png",
  })).toBeVisible();
  await expect.poll(() => app.electronApp.evaluate(
    ({ webContents }, urls) => urls.every((url) =>
      webContents.getAllWebContents().some((contents) =>
        contents.getURL() === url)),
    [primaryPreviewUrl, secondaryPreviewUrl],
  )).toBe(true);

  await app.resizeWindow(760, 820);
  await expect.poll(() => page.evaluate(() =>
    window.matchMedia("(max-width: 860px)").matches)).toBe(true);
  await expect(page.getByRole("separator", {
    name: "Resize split chats",
  })).toHaveAttribute("aria-orientation", "horizontal");
  await expect(primary.getByRole("button", { name: "Send message" }))
    .toBeVisible();
  await expect(secondary.getByRole("button", { name: "Send message" }))
    .toBeVisible();
  await app.expectNoViewportOverflow();
  const narrowScreenshot = testInfo.outputPath("cross-project-split-narrow.png");
  await page.screenshot({
    animations: "disabled",
    path: narrowScreenshot,
  });
  await testInfo.attach("cross-project-split-narrow", {
    path: narrowScreenshot,
    contentType: "image/png",
  });

  await primary.getByRole("button", {
    name: `Close split chat ${secondaryTitle}`,
  }).click();
  await expect(split).toHaveCount(0);
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("heading", {
    name: primaryTitle,
    level: 1,
  })).toBeVisible();
  expect(app.rendererErrors).toEqual([]);
}

test("keeps cross-project drafts, tools and live terminals independently scoped", async ({ browserName: _browserName }, testInfo) => {
  test.setTimeout(120_000);
  scopedPanes = await verifyScopedTools(testInfo);
});

test("keeps split browser actions, evidence and attachment previews scoped", async ({ browserName: _browserName }, testInfo) => {
  expect(scopedPanes, "the scoped-tools checkpoint must open the split first").toBeDefined();
  scopedBrowsers = await verifyScopedBrowsers(testInfo, scopedPanes);
});

test("preserves the same drafts, shells and browsers after pane promotion and narrowing", async ({ browserName: _browserName }, testInfo) => {
  expect(scopedBrowsers, "the scoped-browsers checkpoint must open both browsers first").toBeDefined();
  await verifyPromotion(testInfo, scopedBrowsers);
});
