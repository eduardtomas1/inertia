// @inertia-e2e-resource primary-display
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { INTERFACE_SCALE_WILL_CHANGE_EVENT } from "../../src/renderer/src/utils/interfaceScale";
import {
  createAppFixture,
  type AppFixture,
} from "./support/app-fixture";
import { closeWorkspaceTools, ensureWorkspaceTools } from "./support/workspace-tools";
import { loadSeededConversationTurns } from "./support/conversation-history";
import { elapseObservationWindow, waitForTranscriptSettled } from "./support/stable-sample";

let app!: AppFixture;
let page!: AppFixture["page"];
let testDirectory!: AppFixture["testDirectory"];
let workspaceDirectory!: AppFixture["workspaceDirectory"];
let rendererErrors!: AppFixture["rendererErrors"];
let resizeWindow!: AppFixture["resizeWindow"];

test.beforeAll(async () => {
  app = await createAppFixture({ name: "transcript", initialState: "conversation", windowDisplay: "primary" });
  page = app.page;
  testDirectory = app.testDirectory;
  workspaceDirectory = app.workspaceDirectory;
  rendererErrors = app.rendererErrors;
  resizeWindow = app.resizeWindow;
});

test.afterAll(async () => {
  await app.close();
});

test("centres a two-turn index and steps back from the last visible request in a 22-turn chat", async () => {
  await resizeWindow(1440, 920);
  const open = () => new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, { recoverInterruptedRuns: false });
  const store = open();
  const { activeProjectId, activeConversationId, settings } = store.shellSnapshot();
  if (!activeProjectId || !activeConversationId) throw new Error("Missing chat");
  const short = store.createConversation(activeProjectId, "Short conversation");
  const review = store.createConversation(activeProjectId, "Review local voice input");
  for (const [conversation, count] of [[short, 2], [review, 22]] as const) {
    for (let i = 0; i < count; i++) {
      const time = Date.now() - (count - i) * 1_000;
      const requestedAt = new Date(time).toISOString();
      const completedAt = new Date(time + 500).toISOString();
      const { turn } = store.beginAgentTurn({
        id: randomUUID(), conversationId: conversation.id, runId: randomUUID(),
        content: i === 21 ? "Can I dictate without an internet connection?" : "Review section " + (i + 1),
        providerId: "codex", harnessId: "codex-app-server", backendProfileId: "native:codex:app-server",
        model: "gpt-5.6", reasoningEffort: "high", interactionMode: "build", accessMode: "supervised",
        configurationRevision: 1, association: "authoritative", requestedAt,
      });
      const text = i === 21 ? "Yes. Once the model is installed, speech is converted to text on your device. You can edit the draft before sending it."
        : i === 20 ? [
          ...Array.from({ length: 20 }, (_, n) => "Step " + (n + 1) + " is complete."),
          "### Testing the microphone",
          "Start with a short sentence. Check that the input meter moves while you speak and stops when you finish.",
          "### Editing a draft",
          "Place the cursor where you want the new text to go. Select a phrase first if you want to replace it.",
          "### Working offline",
          "Restart the app after the download. Disconnect from the network and try a second recording.",
        ].join("\n\n")
        : "Section " + (i + 1) + " is ready.";
      const answer = store.createMessage(conversation.id, text, "assistant", [], null, completedAt);
      store.updateAgentTurnLifecycle(turn.id, {
        status: "completed", startedAt: requestedAt, completedAt, updatedAt: completedAt,
        terminalAssistantMessageId: answer.id, terminalReason: "provider-completed",
      });
    }
  }
  store.selectConversation(short.id);
  store.close();
  const transcript = page.getByLabel("Thread transcript");
  const index = transcript.getByRole("navigation", { name: "Conversation minimap" });
  const strips = index.locator(".timeline-minimap-strip");
  try {
    await page.reload();
    await closeWorkspaceTools(page);
    await expect(strips).toHaveCount(2);
    await waitForTranscriptSettled(transcript);
    const shortLayout = await index.evaluate((rail) => {
      const scroll = rail.closest(".message-scroll")!;
      const viewport = scroll.getBoundingClientRect();
      const bounds = rail.getBoundingClientRect();
      return {
        overflow: scroll.scrollHeight - scroll.clientHeight,
        offset: bounds.top + bounds.height / 2 - viewport.top - viewport.height / 2,
      };
    });
    expect(shortLayout.overflow).toBeLessThanOrEqual(1);
    expect(Math.abs(shortLayout.offset)).toBeLessThanOrEqual(1);

    const next = open();
    next.updateSettings({ theme: "dark" });
    next.selectConversation(review.id);
    next.close();
    await page.reload();
    await loadSeededConversationTurns(page, 22);
    await closeWorkspaceTools(page);
    await expect(strips).toHaveCount(22);
    await waitForTranscriptSettled(transcript);
    const track = index.locator(".timeline-minimap-track");
    await expect(track).toHaveAccessibleName(/^Go to turn 22:/);
    await expect(strips.last()).toHaveAttribute("data-in-view", "true");
    await expect(index).toHaveCSS("height", "168px");
    await page.mouse.move(1, 1);
    await page.screenshot({ animations: "disabled", path: test.info().outputPath("index-22.png") });
    await track.hover({ position: { x: 4, y: 172 } });
    await expect(index.locator(".timeline-minimap-preview")).toHaveAttribute("data-turn", "22");
    await page.screenshot({ animations: "disabled", path: test.info().outputPath("index-22-hover.png") });
    await index.getByRole("button", { name: "Previous turn" }).click();
    await waitForTranscriptSettled(transcript);
    await expect(transcript.getByText("Review section 21", { exact: true })).toBeInViewport();
    await expect(track).toHaveAccessibleName(/^Go to turn 21:/);
    expect(rendererErrors).toEqual([]);
  } finally {
    const cleanup = open();
    cleanup.updateSettings({ theme: settings.theme });
    cleanup.selectConversation(activeConversationId);
    cleanup.deleteConversation(short.id);
    cleanup.deleteConversation(review.id);
    cleanup.close();
    await page.reload();
  }
});

test("keeps a long transcript bounded, anchored, and keyboard navigable", async () => {
  await resizeWindow(1440, 920);
  const databasePath = join(testDirectory, "data", "inertia.sqlite");
  const store = new RuntimeStore(databasePath, workspaceDirectory, { recoverInterruptedRuns: false });
  let snapshot = store.shellSnapshot();
  if (!snapshot.activeProjectId || !snapshot.activeConversationId) {
    const project = store.createProject("Inertia", workspaceDirectory);
    store.createConversation(project.id, "E2E base conversation");
    snapshot = store.shellSnapshot();
  }
  if (!snapshot.activeProjectId || !snapshot.activeConversationId) throw new Error("Long transcript fixture setup failed.");
  const previousConversationId = snapshot.activeConversationId;
  const originalTheme = snapshot.settings.theme;
  const conversation = store.createConversation(snapshot.activeProjectId, "Long transcript fixture");
  const weightedConversation = store.createConversation(
    snapshot.activeProjectId,
    "Weighted transcript fixture",
    { activate: false },
  );
  const fixturePrefix = `virtual-e2e-${randomUUID()}`;
  const baseTime = Date.now() - 180_000;
  for (let index = 0; index < 120; index += 1) {
    const requestedAt = new Date(baseTime + index * 1_000).toISOString();
    const startedAt = new Date(baseTime + index * 1_000 + 100).toISOString();
    const completedAt = new Date(baseTime + index * 1_000 + 500).toISOString();
    const id = `${fixturePrefix}-turn-${String(index).padStart(3, "0")}`;
    const { turn } = store.beginAgentTurn({
      id,
      conversationId: conversation.id,
      runId: `${fixturePrefix}-run-${index}`,
      content: `Virtualized request ${index}`,
      providerId: "codex",
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      model: "gpt-5.6",
      reasoningEffort: "high",
      interactionMode: "build",
      accessMode: "supervised",
      configurationRevision: 1,
      association: "authoritative",
      requestedAt,
    });
    store.addActivity({
      conversationId: conversation.id,
      runId: turn.runId,
      turnId: turn.id,
      kind: "tool",
      title: `Checked fixture ${index}`,
      detail: "A measured work-log row for scroll-anchor validation.",
      status: "completed",
    });
    const answer = store.createMessage(
      conversation.id,
      `Final answer ${index}`,
      "assistant",
      [],
      null,
      completedAt,
    );
    store.updateAgentTurnLifecycle(turn.id, {
      status: "completed",
      startedAt,
      completedAt,
      updatedAt: completedAt,
      terminalAssistantMessageId: answer.id,
      terminalReason: "provider-completed",
    });
    store.createTurnGitArtifact({
      id: `${fixturePrefix}-artifact-${index}`,
      turnId: turn.id,
      branch: "main",
      createdAt: completedAt,
    });
    store.completeTurnGitArtifact(turn.id, {
      files: [{
        path: `src/fixtures/turn-${index}.ts`,
        previousPath: null,
        status: "M",
        insertions: 4,
        deletions: 1,
        untracked: false,
        staged: false,
        unstaged: true,
        indexStatus: " ",
        worktreeStatus: "M",
        binary: false,
      }],
      insertions: 4,
      deletions: 1,
      status: "ready",
      completeness: "complete",
      patchState: "none",
      capturedAt: completedAt,
      terminalAssistantMessageId: answer.id,
      updatedAt: completedAt,
    });
  }
  const weightedDetail = `weighted-detail-${"x".repeat(2_762)}`;
  for (let index = 0; index < 36; index += 1) {
    const requestedAt = new Date(baseTime + index * 1_000).toISOString();
    const completedAt = new Date(baseTime + index * 1_000 + 500).toISOString();
    const id = `${fixturePrefix}-weighted-${String(index).padStart(2, "0")}`;
    const { turn } = store.beginAgentTurn({
      id,
      conversationId: weightedConversation.id,
      runId: `${fixturePrefix}-weighted-run-${index}`,
      content: `Weighted request ${index}`,
      providerId: "codex",
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      model: "gpt-5.6",
      reasoningEffort: "high",
      interactionMode: "build",
      accessMode: "supervised",
      configurationRevision: 1,
      association: "authoritative",
      requestedAt,
    });
    const commentaryCount = index < 29 ? 3 : 2;
    for (let commentary = 0; commentary < commentaryCount; commentary += 1) {
      store.createMessage(
        weightedConversation.id,
        `Commentary ${index}.${commentary}`,
        "assistant",
        [],
        turn.id,
        completedAt,
      );
    }
    for (let activity = 0; activity < 34; activity += 1) {
      store.addActivity({
        conversationId: weightedConversation.id,
        runId: turn.runId,
        turnId: turn.id,
        kind: "command",
        title: `Weighted command ${index}.${activity}`,
        detail: activity === 0 && index === 0
          ? `CLOSED_WEIGHTED_SENTINEL\n${weightedDetail}`
          : weightedDetail,
        status: "completed",
      });
    }
    const answer = store.createMessage(
      weightedConversation.id,
      `Weighted answer ${index}`,
      "assistant",
      [],
      null,
      completedAt,
    );
    store.updateAgentTurnLifecycle(turn.id, {
      status: "completed",
      startedAt: requestedAt,
      completedAt,
      updatedAt: completedAt,
      terminalAssistantMessageId: answer.id,
      terminalReason: "provider-completed",
    });
  }
  store.selectConversation(weightedConversation.id);
  store.close();

  try {
    await page.reload();
    await expect(page.getByRole("heading", {
      name: "Weighted transcript fixture",
      level: 1,
    })).toBeVisible();
    const weightedTranscript = page.getByLabel("Thread transcript");
    const weightedVirtualWindow = weightedTranscript.getByRole("feed", {
      name: "36 conversation turns",
    });
    await expect(weightedVirtualWindow).toBeVisible();
    await expect.poll(
      () => weightedVirtualWindow.locator(".response-virtual-item").count(),
    ).toBeLessThan(24);
    const weightedFeedSemantics = await weightedVirtualWindow.evaluate(
      (feed) => [...feed.children].map((child) => ({
        tagName: child.tagName,
        label: child.getAttribute("aria-label"),
        position: child.getAttribute("aria-posinset"),
        size: child.getAttribute("aria-setsize"),
      })),
    );
    expect(weightedFeedSemantics.length).toBeGreaterThan(0);
    expect(weightedFeedSemantics.every(({ tagName, label, position, size }) =>
      tagName === "ARTICLE"
      && /^Turn \d+: Weighted request \d+$/u.test(label ?? "")
      && Number(position) > 0
      && size === "36")).toBe(true);
    const weightedFeedAx = await weightedVirtualWindow.ariaSnapshot();
    expect(weightedFeedAx).toContain('- feed "36 conversation turns"');
    expect(weightedFeedAx).toMatch(
      /article "Turn \d+: Weighted request \d+"/u,
    );
    expect(await page.locator("body").textContent())
      .not.toContain("CLOSED_WEIGHTED_SENTINEL");

    const selectLong = new RuntimeStore(
      databasePath,
      workspaceDirectory,
      { recoverInterruptedRuns: false },
    );
    selectLong.selectConversation(conversation.id);
    selectLong.close();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Long transcript fixture", level: 1 })).toBeVisible();
    const navigation = page.getByRole("complementary", { name: "Project navigation", exact: true });
    if (await navigation.isVisible()) {
      await page.getByRole("button", { name: "Toggle project navigation" }).click();
      await expect(navigation).toHaveCount(0);
    }
    const workspacePanel = page.locator(".workspace-panel");
    await closeWorkspaceTools(page);
    await expect(workspacePanel).toBeHidden();

    const transcript = page.getByLabel("Thread transcript");
    await loadSeededConversationTurns(page, 120);
    const scrollToMiddle = async (): Promise<void> => {
      await transcript.hover();
      const delta = await transcript.evaluate((element) =>
        Math.floor((element.scrollHeight - element.clientHeight) / 2) - element.scrollTop);
      await page.mouse.wheel(0, delta);
    };
    const virtualWindow = transcript.getByRole("feed", { name: "120 conversation turns" });
    await expect(virtualWindow).toBeVisible();
    await expect.poll(() => virtualWindow.locator(".response-virtual-item").count()).toBeLessThan(24);
    const minimap = transcript.getByRole("navigation", { name: "Conversation minimap" });
    await expect(minimap).toBeVisible();
    const index = minimap.locator(".timeline-minimap-track");
    const strips = minimap.locator(".timeline-minimap-strip");
    const first = strips.first();
    await expect(minimap).toHaveAttribute("data-persistent", "true");
    const geometry = await minimap.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const scroll = element.closest(".message-scroll")!.getBoundingClientRect();
      return { fromLeft: box.left - scroll.left, width: box.width, height: box.height };
    });
    expect(geometry.fromLeft).toBeCloseTo(32, 0);
    expect(geometry.width).toBe(40);
    expect(await strips.count()).toBe(Math.min(120, Math.floor(geometry.height / 5) + 1));
    await expect(minimap.getByRole("button", { name: "Previous turn" })).toBeEnabled();
    await expect(minimap.getByRole("button", { name: "Next turn" })).toBeDisabled();
    await expect(strips.last()).toHaveAttribute("data-in-view", "true");
    await page.mouse.move(1, 1);
    await expect(index).toHaveCSS("opacity", "1");
    await expect(index).not.toHaveAttribute("title");
    await expect.poll(() => first.evaluate((element) => element.getBoundingClientRect().width)).toBeCloseTo(8, 1);
    const markerBoundsBeforeHover = await index.boundingBox();
    await index.hover({ position: { x: 4, y: 4 } });
    await expect(first).toHaveAttribute("data-emphasized", "true");
    await expect(index).toHaveAttribute("aria-label", "Go to turn 1: Virtualized request 0");
    const minimapPreview = minimap.locator(".timeline-minimap-preview");
    await expect(minimapPreview).toHaveCount(1);
    await expect(minimapPreview).toHaveAttribute("data-turn", "1");
    await expect(minimapPreview).toContainText("Virtualized request 0");
    await expect(minimapPreview).toHaveAttribute("aria-hidden", "true");
    await expect(index).not.toHaveAttribute("aria-describedby");
    await expect.poll(() => strips.evaluateAll((items) =>
      items.slice(0, 5).map((item) => Math.round(item.getBoundingClientRect().width)))).toEqual([24, 16, 10, 8, 8]);
    expect(await index.boundingBox()).toEqual(markerBoundsBeforeHover);
    const initialVisualTheme = await page.locator("html").evaluate((element) => ({
      colorScheme: element.style.colorScheme,
      theme: element.dataset.theme ?? null,
    }));
    for (const theme of ["light", "dark"] as const) {
      await page.locator("html").evaluate((element, nextTheme) => {
        element.dataset.theme = nextTheme;
        element.style.colorScheme = nextTheme;
      }, theme);
      const screenshotPath = test.info().outputPath(
        `prompt-index-${theme}-hover.png`,
      );
      await page.screenshot({ animations: "disabled", path: screenshotPath });
      await test.info().attach(`prompt-index-${theme}-hover`, {
        path: screenshotPath,
        contentType: "image/png",
      });
    }
    await page.locator("html").evaluate((element, previous) => {
      if (previous.theme === null) delete element.dataset.theme;
      else element.dataset.theme = previous.theme;
      element.style.colorScheme = previous.colorScheme;
    }, initialVisualTheme);
    await transcript.hover({ position: { x: 160, y: 160 } });
    await expect(minimapPreview).toHaveCount(0);
    await index.focus();
    await index.press("Home");
    await expect(minimapPreview).toHaveAttribute("data-turn", "1");
    await index.press("ArrowDown");
    await expect(minimapPreview).toHaveAttribute("data-turn", "2");
    await index.press("End");
    await expect(minimapPreview).toHaveAttribute("data-turn", "120");
    await index.press("Escape");
    await expect(minimapPreview).toHaveCount(0);
    const separation = await page.evaluate(() => {
      const minimapBounds = document.querySelector(".timeline-minimap")?.getBoundingClientRect();
      const visibleTurn = [...document.querySelectorAll<HTMLElement>(".response-turn")]
        .find((turn) => turn.getBoundingClientRect().bottom > 0)
        ?.getBoundingClientRect();
      return minimapBounds && visibleTurn
        ? { minimapRight: minimapBounds.right, turnLeft: visibleTurn.left }
        : null;
    });
    expect(separation).not.toBeNull();
    expect(separation?.minimapRight ?? 0).toBeLessThanOrEqual((separation?.turnLeft ?? 0) + 1);

    await index.press("Home");
    await index.press("Enter");
    await expect(minimapPreview).toHaveAttribute("data-turn", "1");
    const request = (number: number) => virtualWindow.getByText("Virtualized request " + number, { exact: true });
    await expect(request(0)).toBeInViewport();
    await expect(index).toBeFocused();
    await waitForTranscriptSettled(transcript);
    await expect(minimap.getByRole("button", { name: "Previous turn" })).toBeDisabled();
    const next = minimap.getByRole("button", { name: "Next turn" });
    await next.focus();
    await next.press("Enter");
    await waitForTranscriptSettled(transcript);
    await expect(index).toHaveAccessibleName(/^Go to turn 2:/);
    await expect(next).toBeFocused();
    await next.press("Enter");
    await expect(index).toHaveAccessibleName(/^Go to turn 3:/);
    await waitForTranscriptSettled(transcript);
    await expect(next).toBeFocused();
    await minimap.getByRole("button", { name: "Previous turn" }).click();
    await expect(index).toHaveAccessibleName(/^Go to turn 2:/);
    await waitForTranscriptSettled(transcript);
    const input = page.getByRole("textbox", { name: "Message", exact: true });
    await input.focus();
    await index.click({ position: { x: 4, y: 4 + geometry.height * 58 / 119 } });
    await expect(request(58)).toBeInViewport();
    await waitForTranscriptSettled(transcript);
    await expect(input).toBeFocused();
    await expect(minimapPreview).toHaveAttribute("data-turn", "59");
    const middle = await transcript.evaluate((element) => element.scrollTop);
    await index.press("End");
    await expect(minimapPreview).toHaveAttribute("data-turn", "120");
    await waitForTranscriptSettled(transcript);
    expect(await transcript.evaluate((element) => element.scrollTop)).toBe(middle);
    await index.press("Enter");
    await expect(request(119)).toBeInViewport();
    await waitForTranscriptSettled(transcript);
    await scrollToMiddle();
    await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    await expect.poll(() => virtualWindow.locator(".response-virtual-item").count()).toBeLessThan(24);
    await waitForTranscriptSettled(transcript);
    const expansionProbe = async (summarySelector: string): Promise<{
      anchorId: string;
      sourceId: string;
    } | null> => page.evaluate((selector) => {
      const transcriptElement = document.querySelector<HTMLElement>(".message-scroll");
      if (!transcriptElement) return null;
      const viewport = transcriptElement.getBoundingClientRect();
      const rows = [...document.querySelectorAll<HTMLElement>(".response-virtual-item")];
      const sourceIndex = rows.findIndex((row) => {
        const summary = row.querySelector<HTMLElement>(selector);
        if (!summary) return false;
        const bounds = summary.getBoundingClientRect();
        return bounds.top >= viewport.top + 8 && bounds.bottom <= viewport.bottom - 8;
      });
      const source = sourceIndex >= 0 ? rows[sourceIndex] : undefined;
      const anchor = sourceIndex >= 0 ? rows[sourceIndex + 1] : undefined;
      const anchorTurn = anchor?.querySelector<HTMLElement>("[data-turn-id]");
      const sourceTurn = source?.querySelector<HTMLElement>("[data-turn-id]");
      return anchorTurn?.dataset.turnId && sourceTurn?.dataset.turnId
        ? { anchorId: anchorTurn.dataset.turnId, sourceId: sourceTurn.dataset.turnId }
        : null;
    }, summarySelector);
    const expectButtonExpansionAnchored = async (
      selector: string,
      expectedExpandedContent?: string,
    ): Promise<void> => {
      await scrollToMiddle();
      await waitForTranscriptSettled(transcript);
      const probe = await expansionProbe(selector);
      expect(probe).not.toBeNull();
      if (!probe) return;
      const button = page.locator(`[data-turn-id="${probe.sourceId}"]`).locator(selector);
      await button.focus();
      const before = await page.locator(`[data-turn-id="${probe.anchorId}"]`).evaluate(
        (element) => element.getBoundingClientRect().top,
      );
      await button.press("Enter");
      await expect(button).toHaveAttribute("aria-expanded", "true");
      if (expectedExpandedContent) {
        await expect(
          page.locator(`[data-turn-id="${probe.sourceId}"]`)
            .getByText(expectedExpandedContent, { exact: true }),
        ).toBeVisible();
      }
      await expect.poll(() => page.locator(`[data-turn-id="${probe.anchorId}"]`).evaluate(
        (element, anchorTop) => Math.abs(element.getBoundingClientRect().top - anchorTop),
        before,
      )).toBeLessThanOrEqual(2);
      await button.press("Enter");
      await expect(button).toHaveAttribute("aria-expanded", "false");
    };
    await expectButtonExpansionAnchored(
      ".turn-run-details-toggle",
      "Diagnostics",
    );
    await expectButtonExpansionAnchored(".turn-changed-files-disclosure");

    await page.getByRole("button", { name: "Jump to latest" }).click();
    await expect.poll(() => transcript.evaluate((element) =>
      element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(120);
    await transcript.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(transcript).toBeFocused();
    expect(await transcript.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
    await page.keyboard.press("Alt+ArrowUp");
    await expect(page.locator(".response-turn:focus")).toHaveCount(1);
    expect(await page.locator(".response-turn:focus").evaluate((element) => ({
      visible: element.matches(":focus-visible"),
      width: getComputedStyle(element).outlineWidth,
      style: getComputedStyle(element).outlineStyle,
    }))).toEqual({ visible: true, width: "2px", style: "solid" });
    await page.keyboard.press("Alt+Home");
    await expect(page.locator('[data-turn-jump-target="request"]:focus')).toHaveCount(1);
    await page.keyboard.press("Alt+End");
    await expect(page.locator('[data-turn-jump-target="final"]:focus')).toHaveCount(1);
    await page.keyboard.press("Alt+g");
    await expect(page.locator('[data-turn-jump-target="artifact"]:focus')).toHaveCount(1);

    await scrollToMiddle();
    await waitForTranscriptSettled(transcript);
    const captureReaderAnchor = () => page.evaluate(() => {
      const viewport = document.querySelector<HTMLElement>(".message-scroll")?.getBoundingClientRect();
      if (!viewport) return null;
      const row = [...document.querySelectorAll<HTMLElement>("[data-response-row-id]")]
        .find((element) => element.getBoundingClientRect().bottom > viewport.top + 8);
      return row?.dataset.responseRowId
        ? {
            id: row.dataset.responseRowId,
            offset: row.getBoundingClientRect().top - viewport.top,
          }
        : null;
    });
    const captureReaderAnchorById = (rowId: string) => page.evaluate((id) => {
      const viewport = document.querySelector<HTMLElement>(".message-scroll")
        ?.getBoundingClientRect();
      const row = [...document.querySelectorAll<HTMLElement>("[data-response-row-id]")]
        .find((element) => element.dataset.responseRowId === id);
      return row && viewport
        ? {
            id,
            offset: row.getBoundingClientRect().top - viewport.top,
          }
        : null;
    }, rowId);
    let readerAnchor = await captureReaderAnchor();
    await expect.poll(async () => {
      readerAnchor = await captureReaderAnchor();
      return readerAnchor;
    }).not.toBeNull();
    await resizeWindow(1180, 820);
    await expect.poll(async () => {
      const current = readerAnchor
        ? await captureReaderAnchorById(readerAnchor.id)
        : null;
      return current && readerAnchor
        ? Math.abs(current.offset - readerAnchor.offset) <= 3
        : false;
    }).toBe(true);
    await page.locator("html").evaluate((element, eventName) => {
      window.dispatchEvent(new Event(eventName));
      element.dataset.interfaceScale = "large";
    }, INTERFACE_SCALE_WILL_CHANGE_EVENT);
    // Large type metrics land on slightly different fractional pixels across
    // Electron renderers. Keep the same row within a bounded half-em rhythm
    // derived from the active scale instead of relying on one platform's
    // subpixel rounding.
    const scaleAnchorTolerance = await page.locator("html").evaluate((element) => {
      const mainFontSize = Number.parseFloat(
        getComputedStyle(element).getPropertyValue("--text-base"),
      );
      return Math.ceil(mainFontSize / 2) + 1;
    });
    await expect.poll(async () => {
      const current = readerAnchor
        ? await captureReaderAnchorById(readerAnchor.id)
        : null;
      return current && readerAnchor
        ? Math.abs(current.offset - readerAnchor.offset)
        : Number.POSITIVE_INFINITY;
    }).toBeLessThanOrEqual(scaleAnchorTolerance);
    await page.locator("html").evaluate((element, eventName) => {
      window.dispatchEvent(new Event(eventName));
      element.dataset.interfaceScale = "default";
    }, INTERFACE_SCALE_WILL_CHANGE_EVENT);

    const visualScenarios = [
      { label: "dark-wide-expanded", theme: "dark" as const, colorScheme: "light" as const, width: 1440, height: 920, sidebar: true, tools: true },
      { label: "light-medium-mixed", theme: "light" as const, colorScheme: "dark" as const, width: 1100, height: 760, sidebar: true, tools: false },
      { label: "system-narrow-collapsed", theme: "system" as const, colorScheme: "dark" as const, width: 760, height: 600, sidebar: false, tools: false },
    ];
    for (const scenario of visualScenarios) {
      const settingsStore = new RuntimeStore(databasePath, workspaceDirectory, { recoverInterruptedRuns: false });
      settingsStore.updateSettings({ theme: scenario.theme });
      settingsStore.close();
      await page.emulateMedia({ colorScheme: scenario.colorScheme });
      await resizeWindow(scenario.width, scenario.height);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Long transcript fixture", level: 1 })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        scenario.theme === "system" ? scenario.colorScheme : scenario.theme,
      );

      const scenarioNavigation = page.getByRole("complementary", { name: "Project navigation", exact: true });
      if (await scenarioNavigation.isVisible() !== scenario.sidebar) {
        await page.getByRole("button", { name: "Toggle project navigation" }).click();
      }
      if (scenario.sidebar) await expect(scenarioNavigation).toBeVisible();
      else await expect(scenarioNavigation).toBeHidden();

      const scenarioTools = page.locator(".workspace-panel");
      if (scenario.tools) await ensureWorkspaceTools(page);
      else await closeWorkspaceTools(page);
      if (scenario.tools) await expect(scenarioTools).toBeVisible();
      else await expect(scenarioTools).toBeHidden();

      const scenarioTranscript = page.getByLabel("Thread transcript");
      await scrollToMiddle();
      await waitForTranscriptSettled(scenarioTranscript);
      if (scenario.width === 760) {
        await expect(minimap).toHaveAttribute("data-persistent", "false");
        await expect(minimap).toHaveCSS("opacity", "0");
        await expect.poll(() => index.evaluate((button) => {
          const box = button.getBoundingClientRect();
          return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === button;
        })).toBe(true);
        await index.hover();
        await expect(minimap).toHaveCSS("opacity", "1");
        await expect(minimapPreview).toBeVisible();
        await scenarioTranscript.hover({ position: { x: 180, y: 120 } });
        await expect(minimap).toHaveCSS("opacity", "0");
      }
      await expect.poll(() => scenarioTranscript.locator(".response-virtual-item").count()).toBeLessThan(24);
      await expect.poll(() => page.evaluate(() => {
        const transcriptElement = document.querySelector<HTMLElement>(".message-scroll");
        if (!transcriptElement) return false;
        const viewport = transcriptElement.getBoundingClientRect();
        const rows = [...document.querySelectorAll<HTMLElement>(".response-virtual-item")]
          .map((row) => row.getBoundingClientRect())
          .filter((bounds) => bounds.bottom > viewport.top && bounds.top < viewport.bottom)
          .sort((left, right) => left.top - right.top);
        return rows.length > 0 && rows.every((bounds, index) =>
          index === 0 || rows[index - 1]!.bottom <= bounds.top + 1);
      })).toBe(true);
      const geometry = await page.evaluate(() => {
        const transcriptElement = document.querySelector<HTMLElement>(".message-scroll");
        const composer = document.querySelector<HTMLElement>(".composer");
        const frame = document.querySelector<HTMLElement>(".workspace-frame");
        if (!transcriptElement || !composer || !frame) return null;
        const viewport = transcriptElement.getBoundingClientRect();
        const composerBounds = composer.getBoundingClientRect();
        const frameBounds = frame.getBoundingClientRect();
        const rows = [...document.querySelectorAll<HTMLElement>(".response-virtual-item")]
          .map((row) => row.getBoundingClientRect())
          .filter((bounds) => bounds.bottom > viewport.top && bounds.top < viewport.bottom)
          .sort((left, right) => left.top - right.top);
        const minimap = document.querySelector<HTMLElement>(".timeline-minimap")?.getBoundingClientRect() ?? null;
        const visibleTurn = [...document.querySelectorAll<HTMLElement>(".response-turn")]
          .map((turn) => turn.getBoundingClientRect())
          .find((bounds) => bounds.bottom > viewport.top && bounds.top < viewport.bottom) ?? null;
        return {
          documentWidth: document.documentElement.scrollWidth,
          documentHeight: document.documentElement.scrollHeight,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          frameInsideViewport: frameBounds.left >= -1
            && frameBounds.top >= -1
            && frameBounds.right <= window.innerWidth + 1
            && frameBounds.bottom <= window.innerHeight + 1,
          transcriptClearOfComposer: viewport.bottom <= composerBounds.top + 1,
          rowsInsideTranscript: rows.every((bounds) =>
            bounds.left >= viewport.left - 1
            && bounds.right <= viewport.right + 1),
          rowsDoNotOverlap: rows.every((bounds, index) =>
            index === 0 || rows[index - 1]!.bottom <= bounds.top + 1),
          minimapClearOfText: !minimap || !visibleTurn || minimap.right <= visibleTurn.left + 1,
          scrollTop: transcriptElement.scrollTop,
          firstRowTop: rows[0]?.top ?? null,
        };
      });
      expect(geometry).not.toBeNull();
      if (geometry) {
        expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.innerWidth + 1);
        expect(geometry.documentHeight).toBeLessThanOrEqual(geometry.innerHeight + 1);
        expect(geometry.frameInsideViewport).toBe(true);
        expect(geometry.transcriptClearOfComposer).toBe(true);
        expect(geometry.rowsInsideTranscript).toBe(true);
        expect(geometry.rowsDoNotOverlap).toBe(true);
        expect(geometry.minimapClearOfText).toBe(true);
        await elapseObservationWindow(page, 160);
        const stableGeometry = await page.evaluate(() => {
          const transcriptElement = document.querySelector<HTMLElement>(".message-scroll");
          const firstRow = [...document.querySelectorAll<HTMLElement>(".response-virtual-item")]
            .find((row) => {
              const bounds = row.getBoundingClientRect();
              const viewport = transcriptElement?.getBoundingClientRect();
              return viewport && bounds.bottom > viewport.top && bounds.top < viewport.bottom;
            });
          return {
            scrollTop: transcriptElement?.scrollTop ?? null,
            firstRowTop: firstRow?.getBoundingClientRect().top ?? null,
          };
        });
        expect(stableGeometry.scrollTop).not.toBeNull();
        expect(Math.abs((stableGeometry.scrollTop ?? 0) - geometry.scrollTop)).toBeLessThanOrEqual(1);
        if (geometry.firstRowTop !== null && stableGeometry.firstRowTop !== null) {
          expect(Math.abs(stableGeometry.firstRowTop - geometry.firstRowTop)).toBeLessThanOrEqual(1);
        }
      }
      const screenshotPath = test.info().outputPath(`long-thread-${scenario.label}.png`);
      await page.screenshot({ animations: "disabled", path: screenshotPath });
      await test.info().attach(`long-thread-${scenario.label}`, {
        path: screenshotPath,
        contentType: "image/png",
      });
    }
    expect(rendererErrors).toEqual([]);
  } finally {
    const cleanup = new RuntimeStore(databasePath, workspaceDirectory, { recoverInterruptedRuns: false });
    cleanup.updateSettings({ theme: originalTheme });
    cleanup.selectConversation(previousConversationId);
    cleanup.deleteConversation(conversation.id);
    cleanup.deleteConversation(weightedConversation.id);
    cleanup.close();
  }
});
