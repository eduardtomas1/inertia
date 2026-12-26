// @inertia-e2e-resource primary-display
import { expect, test, type Locator } from "@playwright/test";

import { RuntimeStore } from "../../src/server/database";
import { expectComposerBranch } from "./support/composer-tools";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { capturePageWebSockets, publishCapturedWebSocketEvent } from "./support/browser-websocket-fixture";
import { verifyAgentExecutionStateSequence } from "./support/agent-execution-states";
import { createQuietLedgerFixture } from "./support/quiet-ledger-fixture";
import { expectFailureSummary, verifyFailureDiagnostics } from "./support/failure-diagnostics";
import {
  revealVirtualizedTimelineTurn,
  expandCompletedTurnDetails,
  verifyDesktopMarkdownControls,
  verifyNarrowDesktopMarkdownControls,
} from "./support/markdown-controls";
import {
  closeWorkspaceTools,
  ensureWorkspaceTools,
  selectWorkspaceTool,
} from "./support/workspace-tools";
import { attachRuntimeLifecycleFailureDiagnostic } from "./support/runtime-lifecycle-diagnostics";
import { verifyMobileNavigationControls } from "./support/layout-assertions";
import { verifyQuietTurnFooter } from "./support/quiet-turn-footer";
import {
  approvalDecision,
  approvalStatus,
  statusAnnouncement,
  statusDetail,
  statusItem,
  statusSurface,
  statusTitle,
} from "./support/status-surface";

let app!: AppFixture;
let electronApp!: AppFixture["electronApp"];
let page!: AppFixture["page"];
let testDirectory!: AppFixture["testDirectory"];
let workspaceDirectory!: AppFixture["workspaceDirectory"];
let rendererErrors!: AppFixture["rendererErrors"];
let runtimeSnapshot!: AppFixture["runtimeSnapshot"];
let resizeWindow!: AppFixture["resizeWindow"];
let expectNoViewportOverflow!: AppFixture["expectNoViewportOverflow"];
test.beforeAll(async () => {
  app = await createAppFixture({
    name: "quiet-ledger",
    initialState: "conversation",
  });
  electronApp = app.electronApp;
  page = app.page;
  testDirectory = app.testDirectory;
  workspaceDirectory = app.workspaceDirectory;
  rendererErrors = app.rendererErrors;
  runtimeSnapshot = app.runtimeSnapshot;
  resizeWindow = app.resizeWindow;
  expectNoViewportOverflow = app.expectNoViewportOverflow;
});

test.afterAll(async () => {
  await app.close();
});
test("presents the Quiet Ledger states as one calm, responsive conversation", async ({ browserName: _browserName }, testInfo) => {
  test.setTimeout(120_000);
  await resizeWindow(1440, 920);
  const {
    active,
    activeAt,
    activeRunningActivities,
    approval,
    approvalRequest,
    cancelled,
    codexSelection,
    completed,
    conversation,
    databasePath,
    detailed,
    failed,
    fixturePrefix,
    kimi,
    originalSettings,
    previousConversationId,
    providerInputRequest,
    providerQuestion,
    warning,
  } = createQuietLedgerFixture({ testDirectory, workspaceDirectory });

  await capturePageWebSockets(page);
  const publishFixtureEvent = (event: object): Promise<void> =>
    publishCapturedWebSocketEvent(page, event);

  const captureScenario = async (name: string): Promise<void> => {
    const screenshotPath = testInfo.outputPath(`quiet-ledger-${name}.png`);
    await page.screenshot({ animations: "disabled", path: screenshotPath });
    await testInfo.attach(`quiet-ledger-${name}`, {
      path: screenshotPath,
      contentType: "image/png",
    });
  };
  const captureElementScenario = async (
    name: string,
    target: Locator,
  ): Promise<void> => {
    const screenshotPath = testInfo.outputPath(`quiet-ledger-${name}.png`);
    await target.screenshot({ animations: "disabled", path: screenshotPath });
    await testInfo.attach(`quiet-ledger-${name}`, {
      path: screenshotPath,
      contentType: "image/png",
    });
  };
  const revealTurn = (target: Locator, turnId: string): Promise<void> =>
    revealVirtualizedTimelineTurn({
      page,
      target,
      conversationId: conversation.id,
      turnId,
      testInfo,
    });

  try {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Quiet Ledger visual fixture", level: 1 })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    const navigation = page.getByRole("complementary", { name: "Project navigation", exact: true });
    if (!await navigation.isVisible()) {
      await page.getByRole("button", { name: "Toggle project navigation" }).click();
      await expect(navigation).toBeVisible();
    }
    const workspacePanel = page.locator(".workspace-panel");
    await closeWorkspaceTools(page);
    await expect(workspacePanel).toBeHidden();
    const activeTurn = page.locator(`[data-turn-id="${active.turn.id}"]`);
    await revealTurn(activeTurn, active.turn.id);
    await expect(activeTurn.locator(".turn-execution-rail.is-live")).toBeVisible();
    await expect(activeTurn.locator(".turn-commentary-row")).toHaveCount(2);
    await expect(activeTurn.locator(".turn-activity-group")).toHaveCount(2);
    await expect(activeTurn.getByRole("button", { name: "Ran 1 command and 1 other action" })).toHaveAttribute("aria-expanded", "false");
    await expect(activeTurn.locator('[data-activity-group-state="live"] [data-folded="false"]')).toHaveCount(2);
    const workingPill = statusItem(page, "working");
    await expect(statusTitle(workingPill)).toHaveText("Working");
    await expect(statusDetail(workingPill)).toHaveText(/\d/u);
    await expect(statusAnnouncement(page)).toHaveText("Working");
    await expect(activeTurn.locator(".turn-working-state")).toHaveCount(0);
    await expect(activeTurn.locator('[data-active-agent-phase="command"]')).toBeVisible();
    await expect(workingPill.locator(".agent-pixel-loader > span")).toHaveCount(9);
    await captureScenario("active-turn");
    const activePixel = workingPill.locator(".agent-pixel-loader > span").first();
    expect(await page.evaluate(() =>
      window.matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(false);
    expect(await activePixel.evaluate((element) =>
      getComputedStyle(element).animationName)).toBe("agent-pixel-shimmer");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await page.evaluate(() =>
      window.matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
    expect(await activePixel.evaluate((element) =>
      getComputedStyle(element).animationName)).toBe("none");
    expect(await activeTurn.locator(".agent-activity.is-running svg")
      .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).animationName)))
      .toEqual(["none", "none"]);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await verifyAgentExecutionStateSequence({
      activeTurn, conversationId: conversation.id,
      runId: active.turn.runId, turnId: active.turn.id,
      runningActivities: activeRunningActivities, activeAt,
      publish: publishFixtureEvent,
      capture: captureElementScenario,
    });
    await publishFixtureEvent({
      type: "agent.text",
      conversationId: conversation.id,
      runId: active.turn.runId,
      turnId: active.turn.id,
      text: "The live caret stays attached to this final paragraph.",
    });
    await expect(activeTurn.locator('[data-active-agent-phase="responding"]')).toBeVisible();
    const streamingMarkdown = activeTurn.locator(
      ".turn-commentary-row.is-streaming .response-markdown",
    );
    await expect(streamingMarkdown).toHaveCount(1);
    const paragraphCaret = await streamingMarkdown.evaluate((element) => {
      const last = element.lastElementChild;
      const caret = last ? getComputedStyle(last, "::after") : null;
      return {
        lastTag: last?.tagName ?? null,
        caretContent: caret?.content ?? null,
        duplicateCaret: element.parentElement?.querySelector(
          ":scope > .streaming-caret",
        ) !== null,
      };
    });
    expect(paragraphCaret).toEqual({
      lastTag: "DIV",
      caretContent: "none",
      duplicateCaret: false,
    });
    await publishFixtureEvent({
      type: "agent.activity",
      activity: {
        id: "activity-stream-boundary",
        conversationId: conversation.id,
        runId: active.turn.runId,
        turnId: active.turn.id,
        kind: "status",
        title: "Streaming paragraph captured",
        detail: null,
        status: "completed",
        createdAt: activeAt(16),
      },
    });
    await publishFixtureEvent({
      type: "agent.text",
      conversationId: conversation.id,
      runId: active.turn.runId,
      turnId: active.turn.id,
      text: "```ts\nconst verified = true;\n```",
    });
    const codeCaret = await streamingMarkdown.evaluate((element) => {
      const last = element.lastElementChild;
      const caret = last ? getComputedStyle(last, "::after") : null;
      return {
        lastTag: last?.tagName ?? null,
        literalText: last?.textContent ?? null,
        caretContent: caret?.content ?? null,
        duplicateCaret: element.parentElement?.querySelector(
          ":scope > .streaming-caret",
        ) !== null,
      };
    });
    expect(codeCaret).toEqual({
      lastTag: "DIV",
      literalText: "```ts\nconst verified = true;\n```",
      caretContent: "none",
      duplicateCaret: false,
    });
    await captureElementScenario("streaming-caret-code", activeTurn);

    const previewTools = await ensureWorkspaceTools(page);
    await selectWorkspaceTool(previewTools, "Browser");
    const hostilePreviewUrl = `${app.previewUrl}approval-overlay`;
    await previewTools.getByRole("textbox", {
      name: "Preview address",
    }).fill(hostilePreviewUrl);
    await previewTools.getByRole("textbox", {
      name: "Preview address",
    }).press("Enter");
    await expect.poll(
      () => app.nativePreviewIsVisible(hostilePreviewUrl),
    ).toBe(true);

    await publishFixtureEvent({
      type: "agent.approval.requested",
      request: approvalRequest,
    });
    await expect.poll(
      () => app.nativePreviewIsVisible(hostilePreviewUrl),
    ).toBe(false);
    await closeWorkspaceTools(page);
    await publishFixtureEvent({
      type: "agent.input.requested",
      request: providerInputRequest,
    });

    const approvalTurn = page.locator(
      `[data-turn-id="${approval.turn.id}"]`,
    );
    await revealTurn(approvalTurn, approval.turn.id);
    const approvalRow = approvalTurn.locator('[data-agent-request-state="approval-row"]');
    await expect(approvalRow.getByRole("button", { name: "Review below" })).toBeVisible();
    const approvalCard = approvalStatus(page, approvalRequest.id);
    await expect(approvalCard).toBeVisible();
    await expect(approvalCard).toHaveAttribute("data-status-form", "panel");
    await expect(statusSurface(page).getByRole("group", { name: "Pending items" })).toContainText("1/2");
    await expect(approvalCard).toContainText(
      "Approve the focused renderer verification",
    );
    await expect(approvalCard.getByLabel("Command awaiting approval"))
      .toBeVisible();
    await expect(approvalDecision(approvalCard, "deny")).toHaveText("Decline");
    const approveOnce = approvalDecision(approvalCard, "approve");
    await expect(approveOnce).toHaveText("Approve once");
    await approveOnce.focus();
    await expect(approveOnce).toBeFocused();
    await captureScenario("approval-dark-1440x920");
    await page.keyboard.press("Escape");
    await expect(approvalCard).toHaveAttribute("data-status-form", "pill");
    await expect(approvalCard.locator(".status-toggle")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(approvalCard).toHaveAttribute("data-status-form", "panel");
    await expect(approvalCard.locator('[data-agent-request-decision="deny"]')).toBeFocused();

    const providerQuestionTurn = page.locator(
      `[data-turn-id="${providerQuestion.turn.id}"]`,
    );
    await revealTurn(providerQuestionTurn, providerQuestion.turn.id);
    const providerQuestionRow = providerQuestionTurn.locator(
      '[data-agent-request-state="question-row"]',
    );
    await expect(providerQuestionRow).toContainText("Input requested");
    await providerQuestionRow.getByRole("button", { name: "Answer below" }).click();
    const providerQuestionCard = statusItem(page, "question");
    await expect(providerQuestionCard).toBeVisible();
    await expect(providerQuestionCard).toHaveAttribute("data-status-form", "panel");
    await expect(statusAnnouncement(page)).toContainText(
      "Claude needs your input",
    );
    await expect(providerQuestionCard.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(providerQuestionCard).toContainText(
      "Which provider presentation should this fixture preserve?",
    );
    const firstQuestionOption = providerQuestionCard.getByRole("radio", {
      name: /Quiet ledger/u,
    });
    await firstQuestionOption.focus();
    await expect(firstQuestionOption).toBeFocused();
    await captureScenario("provider-question-dark-1440x920");
    await page.keyboard.press("2");
    await expect(providerQuestionCard.getByRole("radio", { name: /Expanded work/u })).toBeChecked();
    await expect(providerQuestionCard.getByRole("radio", { checked: true })).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(providerQuestionCard).toHaveAttribute("data-status-form", "pill");
    await expect(providerQuestionCard.locator(".status-toggle")).toBeFocused();

    const completedTurn = page.locator(`[data-turn-id="${completed.turn.id}"]`);
    const detailedTurn = page.locator(`[data-turn-id="${detailed.turn.id}"]`);
    const kimiTurn = page.locator(`[data-turn-id="${kimi.turn.id}"]`);
    await revealTurn(completedTurn, completed.turn.id);
    for (const successfulFixture of [completed, detailed, kimi]) {
      const successfulTurn = page.locator(`[data-turn-id="${successfulFixture.turn.id}"]`);
      await expect(successfulTurn.locator(".turn-settled-summary")).toHaveCount(0);
      await expect(successfulTurn.locator(".turn-duration")).toHaveCount(0);
      await expect(successfulTurn.getByRole("button", { name: "Worked for 42s" }))
        .toHaveAttribute("aria-expanded", "false");
      await expect(successfulTurn.getByText("Worked for 42s", { exact: true })).toHaveCount(1);
      await expect(successfulTurn.locator(".turn-fold-row")).toHaveCSS("border-bottom-width", "0px");
    }
    const successfulGeometry = await Promise.all(
      [completedTurn, detailedTurn, kimiTurn].map((successfulTurn) =>
        successfulTurn.evaluate((element) => {
          const request = element.querySelector<HTMLElement>(
            '[data-turn-layer="user-request"]',
          )?.getBoundingClientRect();
          const execution = element.querySelector<HTMLElement>(
            '[data-turn-layer="agent-execution"]',
          )?.getBoundingClientRect();
          const answer = element.querySelector<HTMLElement>(
            '[data-turn-layer="final-answer"]',
          )?.getBoundingClientRect();
          const metadata = element.querySelector<HTMLElement>(".turn-meta")?.getBoundingClientRect();
          const answerEnd = Math.max(answer?.bottom ?? 0, element.querySelector<HTMLElement>(".turn-changed-files")?.getBoundingClientRect().bottom ?? 0);
          return request && execution && answer && metadata
            ? {
                requestToExecution: execution.top - request.bottom,
                executionToAnswer: answer.top - execution.bottom,
                answerToMetadata: metadata.top - answerEnd,
                metadataHeight: metadata.height,
              }
            : null;
        })),
    );
    for (const geometry of successfulGeometry) {
      expect(geometry).not.toBeNull();
      if (!geometry) continue;
      expect(geometry.requestToExecution).toBeGreaterThanOrEqual(36);
      expect(geometry.requestToExecution).toBeLessThanOrEqual(44);
      expect(geometry.executionToAnswer).toBeGreaterThanOrEqual(8);
      expect(geometry.executionToAnswer).toBeLessThanOrEqual(17);
      expect(geometry.answerToMetadata).toBeGreaterThanOrEqual(5);
      expect(geometry.answerToMetadata).toBeLessThanOrEqual(13);
      expect(geometry.metadataHeight).toBeCloseTo(32, 0);
    }
    const successfulTurnSeparation = await Promise.all([
      completedTurn.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return { top: bounds.top, bottom: bounds.bottom };
      }),
      detailedTurn.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return { top: bounds.top, bottom: bounds.bottom };
      }),
      kimiTurn.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return { top: bounds.top, bottom: bounds.bottom };
      }),
    ]);
    expect(successfulTurnSeparation[1]!.top - successfulTurnSeparation[0]!.bottom)
      .toBeGreaterThanOrEqual(28);
    expect(successfulTurnSeparation[2]!.top - successfulTurnSeparation[1]!.bottom)
      .toBeGreaterThanOrEqual(28);
    const completedLayers = await completedTurn.locator(":scope > [data-turn-layer]").evaluateAll(
      (elements) => elements.map((element) => element.getAttribute("data-turn-layer")),
    );
    expect(completedLayers).toEqual([
      "user-request",
      "user-request-meta",
      "agent-execution",
      "final-answer",
      "supporting-ledger",
    ]);
    await expect(completedTurn.locator('[data-turn-layer="agent-execution"] [data-turn-layer="final-answer"]')).toHaveCount(0);
    await expect(completedTurn.locator('[data-turn-layer="final-answer"]')).toContainText("The provider route now");
    await expect(completedTurn.locator('[data-final-answer-identity="historical-model-selection"]'))
      .toHaveCount(0);
    const { runDetails, runDetailsToggle } = await verifyQuietTurnFooter({
      page, turn: completedTurn, selection: codexSelection, capture: captureElementScenario,
    });
    const changedFiles = completedTurn.getByLabel("Changed by this turn");
    const changedFilesSummary = changedFiles.locator(".turn-changed-files-disclosure");
    await expect(changedFiles).toContainText("3 files changed");
    await expect(changedFiles).toContainText("+162 −29 · main");
    await expect(changedFilesSummary).toHaveAttribute("aria-expanded", "false");
    await expect(changedFiles.locator('[role="listitem"]').first()).toBeHidden();
    const supportingGeometry = await completedTurn.evaluate((element) => {
      const metadata = element.querySelector<HTMLElement>(".turn-meta")
        ?.getBoundingClientRect();
      const changedFiles = element.querySelector<HTMLElement>(
        ".turn-changed-files",
      )?.getBoundingClientRect();
      const runDetailsToggle = element.querySelector<HTMLElement>(
        ".turn-run-details-toggle",
      )?.getBoundingClientRect();
      const changedFilesSummary = element.querySelector<HTMLElement>(
        ".turn-changed-files-disclosure",
      )?.getBoundingClientRect();
      return metadata && changedFiles && runDetailsToggle && changedFilesSummary
        ? {
            artifactToMetadata: metadata.top - changedFiles.bottom,
            runDetailsTargetHeight: runDetailsToggle.height,
            changedFilesTargetHeight: changedFilesSummary.height,
          }
        : null;
    });
    expect(supportingGeometry).not.toBeNull();
    if (supportingGeometry) {
      expect(supportingGeometry.artifactToMetadata).toBeGreaterThanOrEqual(0);
      expect(supportingGeometry.artifactToMetadata).toBeLessThanOrEqual(8);
      expect(supportingGeometry.runDetailsTargetHeight).toBeGreaterThanOrEqual(26);
      expect(supportingGeometry.changedFilesTargetHeight).toBeGreaterThanOrEqual(26);
    }
    await changedFilesSummary.click();
    await expect(changedFilesSummary).toHaveAttribute("aria-expanded", "true");
    await expect(changedFiles.locator('[role="listitem"]')).toHaveCount(3);
    await expect(changedFiles.getByRole("button", { name: "Review" })).toBeDisabled();
    const unavailablePatch = changedFiles.locator('[role="listitem"] > button').first();
    await expect(unavailablePatch).toBeDisabled();
    await expect(unavailablePatch).toHaveAccessibleDescription("Diff not available for this turn");
    await unavailablePatch.hover();
    await expect(page.locator('[role="tooltip"]')).toHaveText("Diff not available for this turn");
    await page.mouse.move(1, 1);
    await expect(changedFiles).toContainText(
      "No diff was saved for this turn. The file list is still here.",
    );
    await expect(changedFiles.getByRole("button", {
      name: "Open src/renderer/src/components/ResponseTimeline.tsx",
    })).toBeEnabled();
    await captureElementScenario("completed-changed-files", changedFiles);
    await changedFilesSummary.click();
    await expect(changedFilesSummary).toHaveAttribute("aria-expanded", "false");
    await captureScenario("completed-answer");
    await captureElementScenario(
      "rich-markdown-dark",
      completedTurn.locator('[data-turn-layer="final-answer"]'),
    );
    await verifyDesktopMarkdownControls({
      page, electronApp, completedTurn, testInfo,
    });

    await revealTurn(detailedTurn, detailed.turn.id);
    await captureScenario("settled-history-dark-1440x920");
    await revealTurn(detailedTurn, detailed.turn.id);
    const detailsSummary = detailedTurn.getByRole("button", { name: "Worked for 42s" });
    await expect(detailsSummary).toHaveAttribute("aria-expanded", "false");
    await expect(detailsSummary).toBeInViewport({ ratio: 1 });
    const anchorRowId = await page.evaluate((sourceId) => {
      const viewport = document.querySelector<HTMLElement>('[aria-label="Thread transcript"]')!.getBoundingClientRect();
      const rows = [...document.querySelectorAll<HTMLElement>("[data-response-row-id]")];
      return rows.slice(rows.findIndex((row) => row.dataset.responseRowId === sourceId) + 1).find((row) => row.getBoundingClientRect().top >= viewport.top + 8
        && row.getBoundingClientRect().top < viewport.bottom - 8)?.dataset.responseRowId ?? sourceId;
    }, detailed.turn.id);
    const anchorRow = page.locator(`[data-response-row-id="${anchorRowId}"]`);
    const beforeAnchorTop = await anchorRow.evaluate((element) => element.getBoundingClientRect().top);
    await detailsSummary.click();
    await expect(detailsSummary).toHaveAttribute("aria-expanded", "true");
    await expect(detailedTurn.locator(".turn-fold-body")).toBeVisible();
    await expect(detailedTurn.locator(".turn-fold-body")
      .getByRole("list", { name: "Agent work transcript" })).toBeVisible();
    await expect.poll(() => anchorRow.evaluate((element, top) => Math.abs(element.getBoundingClientRect().top - top), beforeAnchorTop))
      .toBeLessThanOrEqual(2);
    await captureScenario("expanded-details");
    await detailsSummary.press("Enter");
    await expect(detailsSummary).toHaveAttribute("aria-expanded", "false");
    await expect(detailedTurn.locator(".turn-fold-body")).toBeHidden();

    await revealTurn(kimiTurn, kimi.turn.id);
    await expect(kimiTurn.locator('[data-final-answer-identity="historical-model-selection"]'))
      .toHaveText("Claude · Kimi · K3");
    await captureScenario("kimi-through-claude");

    const warningTurn = page.locator(`[data-turn-id="${warning.turn.id}"]`);
    await revealTurn(warningTurn, warning.turn.id);
    await expect(warningTurn.getByRole("button", { name: "Worked for 42s" })).toBeVisible();
    await expect(warningTurn.locator('[data-activity-severity="warning"]'))
      .toContainText("optional provider capability skipped");
    await expect(warningTurn.locator('[data-activity-severity="warning"]')).toBeVisible();

    const failedTurn = page.locator(`[data-turn-id="${failed.turn.id}"]`);
    await revealTurn(failedTurn, failed.turn.id);
    const failedSummary = failedTurn.locator(".turn-settled-summary");
    await expectFailureSummary(failedSummary, "Failed after 42s", "The provider connection closed before verification completed.");
    await expect(failedSummary).toContainText("Details");
    await expect(failedTurn.locator(".agent-activity.is-failed")).toHaveCount(0);
    await expect(failedTurn.locator("[data-turn-failure-diagnostics]")).toHaveCount(0);
    await failedSummary.click();
    await expect(failedSummary).toHaveAttribute("aria-expanded", "true");
    await expect(failedTurn.locator(".agent-activity.is-failed")).toContainText("Renderer verification failed");
    await expect(failedTurn.locator(".agent-activity.is-failed")).toBeVisible();
    const failureDiagnostics = failedTurn.locator("[data-turn-failure-diagnostics]");
    await verifyFailureDiagnostics(failureDiagnostics, captureElementScenario, {
      electronApp, turnId: failed.turn.id, runId: failed.turn.runId,
    });
    const exceptionalGeometry = await Promise.all(
      [warningTurn, failedTurn].map((exceptionalTurn) =>
        exceptionalTurn.evaluate((element) => {
          const request = element.querySelector<HTMLElement>(
            '[data-turn-layer="user-request"]',
          )?.getBoundingClientRect();
          const execution = element.querySelector<HTMLElement>(
            '[data-turn-layer="agent-execution"]',
          )?.getBoundingClientRect();
          const answer = element.querySelector<HTMLElement>(
            '[data-turn-layer="final-answer"]',
          )?.getBoundingClientRect();
          const metadata = element.querySelector<HTMLElement>(
            ".turn-meta",
          )?.getBoundingClientRect();
          return request && execution && answer && metadata
            ? {
                requestToExecution: execution.top - request.bottom,
                executionToAnswer: answer.top - execution.bottom,
                answerToMetadata: metadata.top - answer.bottom,
                metadataHeight: metadata.height,
              }
            : null;
        })),
    );
    for (const geometry of exceptionalGeometry) {
      expect(geometry).not.toBeNull();
      if (!geometry) continue;
      expect(geometry.requestToExecution).toBeGreaterThanOrEqual(36);
      expect(geometry.requestToExecution).toBeLessThanOrEqual(44);
      expect(geometry.executionToAnswer).toBeGreaterThanOrEqual(8);
      expect(geometry.executionToAnswer).toBeLessThanOrEqual(17);
      expect(geometry.answerToMetadata).toBeGreaterThanOrEqual(5);
      expect(geometry.answerToMetadata).toBeLessThanOrEqual(13);
      expect(geometry.metadataHeight).toBeCloseTo(32, 0);
    }
    await captureScenario("failed-tool");
    await captureScenario("exception-history-dark-1440x920");

    const cancelledTurn = page.locator(`[data-turn-id="${cancelled.turn.id}"]`);
    await revealTurn(cancelledTurn, cancelled.turn.id);
    await expect(cancelledTurn.getByRole("button", { name: "You stopped after 42s" })).toBeVisible();
    await expect(cancelledTurn.locator(".turn-meta [data-turn-status]")).toHaveCount(0);
    const lightSettings = new RuntimeStore(databasePath, workspaceDirectory, { recoverInterruptedRuns: false });
    lightSettings.updateSettings({ theme: "light" });
    lightSettings.close();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const lightActiveTurn = page.locator(`[data-turn-id="${active.turn.id}"]`);
    await revealTurn(lightActiveTurn, active.turn.id);
    await expect(lightActiveTurn.locator('[data-active-agent-phase="command"]')).toBeVisible();
    await captureElementScenario("active-command-light", lightActiveTurn);
    const lightCompletedTurn = page.locator(`[data-turn-id="${completed.turn.id}"]`);
    await revealTurn(lightCompletedTurn, completed.turn.id);
    await expect(lightCompletedTurn.locator(".turn-settled-summary")).toHaveCount(0);
    await expect(lightCompletedTurn.getByText("Worked for 42s", { exact: true })).toHaveCount(1);
    await captureElementScenario(
      "rich-markdown-light",
      lightCompletedTurn.locator('[data-turn-layer="final-answer"]'),
    );
    await revealTurn(page.locator(`[data-turn-id="${kimi.turn.id}"]`), kimi.turn.id);
    await captureScenario("settled-history-light-1440x920");
    await revealTurn(page.locator(`[data-turn-id="${failed.turn.id}"]`), failed.turn.id);
    await captureScenario("exception-history-light-1440x920");
    const darkSettings = new RuntimeStore(databasePath, workspaceDirectory, { recoverInterruptedRuns: false });
    darkSettings.updateSettings({ theme: "dark" });
    darkSettings.close();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator(`[data-turn-id="${completed.turn.id}"] .turn-settled-summary`))
      .toHaveCount(0);
    await resizeWindow(760, 680);
    await verifyMobileNavigationControls(page);
    await revealTurn(kimiTurn, kimi.turn.id);
    await captureScenario("settled-history-narrow-760x680");
    await revealTurn(activeTurn, active.turn.id);
    await expect(activeTurn.locator(".turn-execution-rail.is-live")).toBeVisible();
    await expect(activeTurn.locator('[data-active-agent-phase="command"]')).toBeVisible();
    await expect(statusItem(page)).toHaveCount(1);
    await expectNoViewportOverflow();
    const narrowGeometry = await activeTurn.evaluate((element) => {
      const turn = element.getBoundingClientRect();
      const request = element.querySelector<HTMLElement>(".turn-user-request")?.getBoundingClientRect();
      const execution = element.querySelector<HTMLElement>(".turn-execution-rail")?.getBoundingClientRect();
      return {
        turnWidth: turn.width,
        requestInside: request
          ? request.left >= turn.left - 1 && request.right <= turn.right + 1
          : false,
        executionInside: execution
          ? execution.left >= turn.left - 1 && execution.right <= turn.right + 1
          : false,
      };
    });
    expect(narrowGeometry.turnWidth).toBeGreaterThan(0);
    expect(narrowGeometry.requestInside).toBe(true);
    expect(narrowGeometry.executionInside).toBe(true);
    await captureElementScenario("active-command-narrow", activeTurn);
    await captureScenario("narrow-workspace");

    await revealTurn(completedTurn, completed.turn.id);
    await expandCompletedTurnDetails(completedTurn);
    await expect(runDetails).toBeVisible();
    await expect(changedFiles.locator('[role="listitem"]')).toHaveCount(3);
    const narrowCompletedGeometry = await completedTurn.evaluate((element) => {
      const turn = element.getBoundingClientRect();
      const contained = (selector: string) => {
        const target = element.querySelector<HTMLElement>(selector)
          ?.getBoundingClientRect();
        return Boolean(
          target
          && target.left >= turn.left - 1
          && target.right <= turn.right + 1,
        );
      };
      const code = element.querySelector<HTMLElement>(
        ".response-code-block pre",
      );
      const table = element.querySelector<HTMLElement>(
        ".response-table-scroll",
      );
      const changedRows = [
        ...element.querySelectorAll<HTMLElement>(
          ".turn-changed-files [role='listitem']",
        ),
      ];
      return {
        requestInside: contained(".turn-user-request"),
        executionInside: contained(".turn-execution-rail"),
        answerInside: contained(".turn-final-answer-document"),
        runDetailsInside: contained(".turn-run-details"),
        changedFilesInside: contained(".turn-changed-files"),
        codeShellInside: contained(".response-code-block"),
        tableShellInside: contained(".response-table-shell"),
        codeOverflowOwned: Boolean(
          code
          && code.scrollWidth > code.clientWidth + 1
          && getComputedStyle(code).overflowX === "auto",
        ),
        tableOverflowOwned: Boolean(
          table
          && getComputedStyle(table).overflowX === "auto",
        ),
        changedRowsInside: changedRows.every((row) => {
          const bounds = row.getBoundingClientRect();
          return bounds.left >= turn.left - 1 && bounds.right <= turn.right + 1;
        }),
      };
    });
    expect(narrowCompletedGeometry).toEqual({
      requestInside: true,
      executionInside: true,
      answerInside: true,
      runDetailsInside: true,
      changedFilesInside: true,
      codeShellInside: true,
      tableShellInside: true,
      codeOverflowOwned: true,
      tableOverflowOwned: true,
      changedRowsInside: true,
    });
    await verifyNarrowDesktopMarkdownControls({ electronApp, completedTurn });
    await captureScenario("narrow-completed-surfaces");
    await captureElementScenario(
      "narrow-rich-markdown",
      completedTurn.locator('[data-turn-layer="final-answer"]'),
    );
    await captureElementScenario(
      "narrow-changed-files",
      changedFiles,
    );
    await runDetailsToggle.click();
    await changedFilesSummary.click();

    const recentCompletion = new RuntimeStore(
      databasePath,
      workspaceDirectory,
      { recoverInterruptedRuns: false },
    );
    const recentCompletedAt = activeAt(52);
    const recentAnswer = recentCompletion.createMessage(
      conversation.id,
      "The active run has now settled into the same quiet historical presentation.",
      "assistant",
      [],
      active.turn.id,
      recentCompletedAt,
    );
    recentCompletion.updateAgentTurnLifecycle(active.turn.id, {
      status: "completed",
      completedAt: recentCompletedAt,
      updatedAt: recentCompletedAt,
      terminalAssistantMessageId: recentAnswer.id,
      terminalReason: "provider-completed",
    });
    recentCompletion.createTurnGitArtifact({
      id: `${fixturePrefix}-recent-pending-artifact`,
      turnId: active.turn.id,
      branch: "main",
      status: "pending",
      completeness: "partial",
      createdAt: recentCompletedAt,
    });
    recentCompletion.close();
    await page.reload();
    const recentlySettledTurn = page.locator(`[data-turn-id="${active.turn.id}"]`);
    await expect(recentlySettledTurn.locator(".turn-settled-summary")).toHaveCount(0);
    await expect(recentlySettledTurn.locator(".turn-duration")).toHaveCount(0);
    await expect(recentlySettledTurn.getByText("Worked for 52s", { exact: true })).toHaveCount(1);
    await expect(recentlySettledTurn.locator(".turn-changed-files.is-pending"))
      .toContainText("Capturing changes…");
    await expect(recentlySettledTurn.locator(".turn-execution-rail.is-live")).toHaveCount(0);
    await expect(recentlySettledTurn.locator("[data-active-work-region]")).toHaveCount(0);
    await expect(recentlySettledTurn.getByRole("button", { name: /^Stop /u })).toHaveCount(0);

    await page.reload();
    const reloadedPendingTurn = page.locator(`[data-turn-id="${active.turn.id}"]`);
    await expect(reloadedPendingTurn.locator(".turn-changed-files.is-pending"))
      .toContainText("Capturing changes…");
    await expect(reloadedPendingTurn.locator(".turn-execution-rail.is-live")).toHaveCount(0);
    await expect(reloadedPendingTurn.locator("[data-active-work-region]")).toHaveCount(0);
    await expect(reloadedPendingTurn.getByRole("button", { name: /^Stop /u })).toHaveCount(0);

    const finalizeRecentArtifact = new RuntimeStore(
      databasePath,
      workspaceDirectory,
      { recoverInterruptedRuns: false },
    );
    finalizeRecentArtifact.completeTurnGitArtifact(active.turn.id, {
      files: [{
        path: "src/renderer/src/components/ResponseTimeline.tsx",
        previousPath: null,
        status: "modified",
        insertions: 12,
        deletions: 3,
        untracked: false,
        staged: false,
        unstaged: true,
        indexStatus: " ",
        worktreeStatus: "M",
        binary: false,
      }],
      insertions: 12,
      deletions: 3,
      status: "ready",
      completeness: "complete",
      patchState: "none",
      capturedAt: activeAt(53),
      terminalAssistantMessageId: recentAnswer.id,
      updatedAt: activeAt(53),
    });
    finalizeRecentArtifact.close();
    await page.reload();
    const finalizedRecentTurn = page.locator(`[data-turn-id="${active.turn.id}"]`);
    await expect(finalizedRecentTurn.locator(".turn-changed-files.is-pending")).toHaveCount(0);
    await expect(finalizedRecentTurn.getByLabel("Changed by this turn"))
      .toContainText("1 file changed");
    await expect(finalizedRecentTurn.locator(".turn-execution-rail.is-live")).toHaveCount(0);
    await expect(finalizedRecentTurn.locator("[data-active-work-region]")).toHaveCount(0);
    await expect(finalizedRecentTurn.getByRole("button", { name: /^Stop /u })).toHaveCount(0);
    // Reload also starts the ordinary repository-status refresh. Wait for its
    // rendered branch result before asking the runtime to prove that every
    // owned process has stopped; recycling during that refresh would be a
    // lifecycle race rather than the reconnect behavior this scenario owns.
    await expectComposerBranch(page);

    const beforeReconnect = await runtimeSnapshot();
    const rendererGenerationBeforeReconnect = await page.locator(".app-shell")
      .getAttribute("data-runtime-generation");
    await app.recycleRuntime();
    await expect.poll(async () => {
      const current = await runtimeSnapshot();
      return current.phase === "ready" && current.generation > beforeReconnect.generation;
    }, { timeout: 10_000 }).toBe(true);
    await expect.poll(() => page.locator(".app-shell").getAttribute("data-runtime-generation"))
      .not.toBe(rendererGenerationBeforeReconnect);
    await expect(page.getByRole("heading", {
      name: "Quiet Ledger visual fixture",
      level: 1,
    })).toBeVisible();
    const reconnectedRecentTurn = page.locator(`[data-turn-id="${active.turn.id}"]`);
    await expect(reconnectedRecentTurn.locator(".turn-settled-summary")).toHaveCount(0);
    await expect(reconnectedRecentTurn.getByText("Worked for 52s", { exact: true })).toHaveCount(1);
    expect(rendererErrors).toEqual([]);
  } catch (error) {
    await attachRuntimeLifecycleFailureDiagnostic(testInfo, async () =>
      (await runtimeSnapshot()).websocketUrl).catch(() => undefined);
    throw error;
  } finally {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const cleanup = new RuntimeStore(databasePath, workspaceDirectory, { recoverInterruptedRuns: false });
    cleanup.updateSettings({
      theme: originalSettings.theme,
      interfaceScale: originalSettings.interfaceScale,
      responseDensity: originalSettings.responseDensity,
      defaultCodeWrap: originalSettings.defaultCodeWrap,
      autoCollapseWorkLog: originalSettings.autoCollapseWorkLog,
      showChangedFileSummaries: originalSettings.showChangedFileSummaries,
      showTimestamps: originalSettings.showTimestamps,
    });
    cleanup.selectConversation(previousConversationId);
    cleanup.deleteConversation(conversation.id);
    cleanup.close();
  }
});
