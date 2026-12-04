import {
  expect,
  type ElectronApplication,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import { waitForTranscriptSettled } from "./stable-sample";

const TARGET_REVEAL_RETRY_INTERVAL_MS = 50;
const CODE_COPY_NAME = /^(?:Copy|Copying|Copied|Copy failed)$/u;

type TargetRevealEvidence = {
  mounted: boolean;
  visible: boolean;
  intersectsTranscript: boolean;
  focused: boolean;
};

function targetIsRevealed(evidence: TargetRevealEvidence): boolean {
  return evidence.mounted
    && evidence.visible
    && evidence.intersectsTranscript;
}

async function inspectFreshTarget(
  target: Locator,
): Promise<TargetRevealEvidence> {
  return target.evaluateAll((elements) => {
    const element = elements.length === 1 ? elements[0] : undefined;
    if (!(element instanceof HTMLElement) || !element.isConnected) {
      return {
        mounted: false,
        visible: false,
        intersectsTranscript: false,
        focused: false,
      };
    }
    const transcript = element.closest<HTMLElement>(".message-scroll");
    if (!transcript?.isConnected) {
      return {
        mounted: true,
        visible: false,
        intersectsTranscript: false,
        focused: document.activeElement === element,
      };
    }
    const bounds = element.getBoundingClientRect();
    const transcriptBounds = transcript.getBoundingClientRect();
    const styles = getComputedStyle(element);
    return {
      mounted: true,
      visible: element.getClientRects().length > 0
        && bounds.width > 0
        && bounds.height > 0
        && styles.display !== "none"
        && styles.visibility !== "hidden",
      intersectsTranscript: Math.min(bounds.right, transcriptBounds.right)
          > Math.max(bounds.left, transcriptBounds.left)
        && Math.min(bounds.bottom, transcriptBounds.bottom)
          > Math.max(bounds.top, transcriptBounds.top),
      focused: document.activeElement === element,
    };
  });
}

async function collectTimelineRevealDiagnostics(input: {
  page: Page;
  target: Locator;
}): Promise<Record<string, unknown>> {
  const { page, target } = input;
  const virtualRows = page.locator(".response-virtual-item");
  const transcript = page.locator(".message-scroll");
  const minimap = page.getByRole("navigation", {
    name: "Conversation minimap",
  });
  return {
    target: await inspectFreshTarget(target),
    mountedIndices: await virtualRows.evaluateAll((items) => items.map((item) =>
      Number((item as HTMLElement).dataset.index)).filter(Number.isFinite)),
    transcript: await transcript.evaluate((element) => ({
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    })),
    minimapMarkers: await minimap.getByRole("button").count(),
  };
}

export async function revealVirtualizedTimelineTurn(input: {
  page: Page;
  target: Locator;
  conversationId: string;
  turnId: string;
  testInfo: TestInfo;
}): Promise<void> {
  const { page, target, conversationId, turnId, testInfo } = input;
  const virtualRows = page.locator(".response-virtual-item");
  await expect.poll(() => virtualRows.count()).toBeGreaterThan(0);
  await page.evaluate((detail) => {
    // This helper dispatches navigation without a real activating control.
    // Clear fixture auto-focus so the production focus guard sees the same
    // neutral document state that follows an intentional navigation action.
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement) activeElement.blur();
    window.dispatchEvent(new CustomEvent("inertia:timeline-focus", {
      detail,
    }));
  }, { conversationId, turnId });
  let consecutiveRevealedSamples = 0;
  try {
    await expect.poll(async () => {
      const evidence = await inspectFreshTarget(target);
      const revealed = targetIsRevealed(evidence);
      consecutiveRevealedSamples = revealed
        ? consecutiveRevealedSamples + 1
        : 0;
      if (consecutiveRevealedSamples >= 2) return true;
      return false;
    }, {
      intervals: [TARGET_REVEAL_RETRY_INTERVAL_MS],
    }).toBe(true);
  } catch (error) {
    const diagnostics = await collectTimelineRevealDiagnostics({ page, target })
      .catch((diagnosticError: unknown) => ({
        collectionError: diagnosticError instanceof Error
          ? diagnosticError.message
          : String(diagnosticError),
      }));
    await testInfo.attach("timeline-reveal-diagnostics", {
      body: Buffer.from(JSON.stringify(diagnostics, null, 2)),
      contentType: "application/json",
    });
    throw error;
  }
}

export async function revealTranscriptRowTop(page: Page, row: Locator): Promise<void> {
  const transcript = page.getByLabel("Thread transcript", { exact: true });
  const rowInset = (): Promise<{ fromTop: number; fromBottom: number }> => row.evaluate((element) => {
    const viewport = element.closest<HTMLElement>('[aria-label="Thread transcript"]')?.getBoundingClientRect();
    const top = element.getBoundingClientRect().top;
    return { fromTop: top - (viewport?.top ?? top), fromBottom: (viewport?.bottom ?? top) - top };
  });
  const { fromBottom } = await rowInset();
  await transcript.evaluate((element, distance) => {
    element.scrollTop += distance;
  }, Math.max(0, 48 - fromBottom));
  await waitForTranscriptSettled(transcript);
  const settled = await rowInset();
  expect(settled.fromTop).toBeGreaterThanOrEqual(8);
  expect(settled.fromBottom).toBeGreaterThanOrEqual(24);
}

export async function verifyDesktopMarkdownControls(input: {
  page: Page;
  electronApp: ElectronApplication;
  completedTurn: Locator;
  testInfo: TestInfo;
}): Promise<void> {
  const { page, electronApp, completedTurn, testInfo } = input;
  const codeBlocks = completedTurn.locator(".response-code-block");
  await expect(codeBlocks).toHaveCount(2);
  const firstWrap = codeBlocks.nth(0).getByRole("button", { name: "Wrap" });
  const firstCopy = codeBlocks.nth(0).getByRole("button", { name: CODE_COPY_NAME });
  const secondCopy = codeBlocks.nth(1).getByRole("button", { name: CODE_COPY_NAME });
  await firstWrap.evaluate((button) => {
    button.scrollIntoView({ block: "center", inline: "nearest" });
  });
  const wrapHitTest = await firstWrap.evaluate((button) => {
    const bounds = button.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    const target = document.elementFromPoint(x, y);
    const styles = getComputedStyle(button);
    const virtualRow = button.closest<HTMLElement>(".response-virtual-item");
    const overlappingRows = [...document.querySelectorAll<HTMLElement>(
      ".response-virtual-item",
    )].filter((row) => {
      const rowBounds = row.getBoundingClientRect();
      return x >= rowBounds.left && x <= rowBounds.right
        && y >= rowBounds.top && y <= rowBounds.bottom;
    });
    button.dataset.e2eControlOwner = "desktop-wrap-owner";
    for (const eventName of ["pointerdown", "focus", "click"]) {
      button.addEventListener(eventName, () => {
        button.dataset.e2eControlEvents = [
          button.dataset.e2eControlEvents ?? "",
          eventName,
        ].filter(Boolean).join(",");
      }, { once: true });
    }
    return {
      ownsTarget: Boolean(target && button.contains(target)),
      targetTag: target?.tagName ?? null,
      targetClass: target instanceof HTMLElement ? target.className : null,
      stack: document.elementsFromPoint(x, y).map((element) => ({
        tag: element.tagName,
        className: element instanceof HTMLElement ? element.className : null,
      })),
      bounds: {
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height,
      },
      inertAncestor: button.closest("[inert]")?.tagName ?? null,
      pointerEvents: styles.pointerEvents,
      visibility: styles.visibility,
      display: styles.display,
      opacity: styles.opacity,
      appRegion: styles.getPropertyValue("-webkit-app-region"),
      virtualRow: virtualRow
        ? {
            index: virtualRow.dataset.index ?? null,
            bounds: virtualRow.getBoundingClientRect().toJSON(),
          }
        : null,
      overlappingVirtualRows: overlappingRows.map((row) =>
        row.dataset.index ?? null),
    };
  });
  await testInfo.attach("markdown-control-hit-test", {
    body: JSON.stringify(wrapHitTest, null, 2),
    contentType: "application/json",
  });
  expect(wrapHitTest.ownsTarget).toBe(true);
  expect(wrapHitTest.pointerEvents).toBe("auto");
  expect(wrapHitTest.inertAncestor).toBeNull();
  expect(wrapHitTest.virtualRow).not.toBeNull();
  expect(wrapHitTest.overlappingVirtualRows).toHaveLength(1);
  const firstPre = codeBlocks.nth(0).locator("pre");
  const beforeWrap = await firstPre.evaluate((element) => {
    const code = element.querySelector("code");
    const bounds = element.getBoundingClientRect();
    return {
      top: bounds.top,
      height: bounds.height,
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      whiteSpace: code ? getComputedStyle(code).whiteSpace : null,
    };
  });
  expect(beforeWrap.whiteSpace).toBe("pre");
  expect(beforeWrap.scrollWidth).toBeGreaterThan(beforeWrap.clientWidth);
  await firstWrap.click();
  await expect(firstWrap).toBeFocused();
  await expect(firstWrap).toHaveAttribute(
    "data-e2e-control-events",
    "pointerdown,focus,click",
  );
  await expect(firstWrap).toHaveAttribute(
    "data-e2e-control-owner",
    "desktop-wrap-owner",
  );
  await expect(firstPre).toHaveClass(/wraps/u);
  await expect(codeBlocks.nth(1).locator("pre")).not.toHaveClass(/wraps/u);
  const afterWrap = await firstPre.evaluate((element) => {
    const code = element.querySelector("code");
    const bounds = element.getBoundingClientRect();
    return {
      top: bounds.top,
      height: bounds.height,
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      whiteSpace: code ? getComputedStyle(code).whiteSpace : null,
    };
  });
  expect(afterWrap.whiteSpace).toBe("pre-wrap");
  expect(afterWrap.scrollWidth).toBeLessThan(beforeWrap.scrollWidth);
  expect(afterWrap.height).toBeGreaterThan(beforeWrap.height);
  expect(Math.abs(afterWrap.top - beforeWrap.top)).toBeLessThanOrEqual(2);
  await firstWrap.press("Space");
  await expect(firstWrap).toHaveAttribute("aria-pressed", "false");
  await firstWrap.press("Enter");
  await expect(firstWrap).toHaveAttribute("aria-pressed", "true");
  const clipboardBridgeProbe = await page.evaluate(async () => {
    try {
      return {
        bridgeType: typeof window.inertia.copyText,
        result: await window.inertia.copyText("direct-clipboard-probe"),
        error: null,
      };
    } catch (error) {
      return {
        bridgeType: typeof window.inertia.copyText,
        result: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
  await testInfo.attach("clipboard-bridge-probe", {
    body: JSON.stringify(clipboardBridgeProbe, null, 2),
    contentType: "application/json",
  });
  expect({
    ...clipboardBridgeProbe,
    clipboard: await electronApp.evaluate(({ clipboard }) =>
      clipboard.readText()),
  }).toEqual({
    bridgeType: "function",
    result: true,
    error: null,
    clipboard: "direct-clipboard-probe",
  });
  await electronApp.evaluate(({ clipboard }) =>
    clipboard.writeText("clipboard-sentinel"));
  await secondCopy.click();
  await expect(secondCopy).toHaveText("Copied");
  await expect(firstCopy).toHaveText("Copy");
  await expect.poll(() => electronApp.evaluate(({ clipboard }) =>
    clipboard.readText())).toBe('{"route":"secondary","verified":true}');
  await completedTurn.locator('[data-turn-layer="final-answer"]').evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  });
  await electronApp.evaluate(({ clipboard }) => clipboard.writeText("Selection copy pending"));
  await electronApp.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows()
    .find((window) => window.webContents.getURL() === url)!.webContents.copy(), page.url());
  await expect.poll(() => electronApp.evaluate(({ clipboard }) => clipboard.readText()))
    .toContain("Historical attribution comes from the persisted route");
  const selectionCopy = await electronApp.evaluate(async ({ clipboard }) => {
    const [item] = await clipboard.read();
    return {
      html: await (await item!.getType("text/html")).text(),
      text: await clipboard.readText(),
    };
  });
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  const copiedQuoteBorder = await page.evaluate((html) => new DOMParser()
    .parseFromString(html, "text/html")
    .querySelector("blockquote")?.style.borderLeftWidth ?? null, selectionCopy.html);
  expect(["", "0px"]).toContain(copiedQuoteBorder);
  expect(selectionCopy.html).not.toContain('node="');
  for (const label of ["Codex · OpenAI", "Markdown", "CSV", "Wrap", "Copy"]) {
    expect(selectionCopy.text).not.toContain(label);
  }
}

/** Opening details in a tall narrow turn must retain its next disclosure. */
export async function expandCompletedTurnDetails(turn: Locator): Promise<void> {
  const toggle = turn.getByRole("button", { name: "Run details" });
  // Keep the following turn visible too: anchoring it must not evict the tall
  // source turn whose disclosure the user is opening.
  await toggle.evaluate((element) => element.scrollIntoView({ block: "start", inline: "nearest" }));
  const before = await toggle.evaluate((element) => {
    const scroll = element.closest<HTMLElement>(".message-scroll")!;
    const viewport = scroll.getBoundingClientRect();
    const rows = [...scroll.querySelectorAll<HTMLElement>("[data-response-row-id]")];
    const index = rows.findIndex((row) => row.contains(element));
    const source = rows[index]?.getBoundingClientRect();
    const following = rows[index + 1]?.getBoundingClientRect();
    return {
      tallSource: Boolean(source && source.height > viewport.height),
      followingVisible: Boolean(following && following.top < viewport.bottom - 8 && following.bottom > viewport.top + 8),
    };
  });
  expect(before).toEqual({ tallSource: true, followingVisible: true });
  await toggle.click();
  await expect(toggle).toBeInViewport();
  await expect(turn.page().getByRole("button", { name: "Jump to latest" })).toBeVisible();
  await turn.getByLabel("Changed by this turn").locator(".turn-changed-files-disclosure").click();
}

export async function verifyNarrowDesktopMarkdownControls(input: {
  electronApp: ElectronApplication;
  completedTurn: Locator;
}): Promise<void> {
  const { electronApp, completedTurn } = input;
  const codeBlocks = completedTurn.locator(".response-code-block");
  const narrowWrap = codeBlocks.nth(0).getByRole("button", { name: "Wrap" });
  const narrowWrapBefore = await narrowWrap.getAttribute("aria-pressed");
  await narrowWrap.click();
  await expect(narrowWrap).toHaveAttribute(
    "aria-pressed",
    narrowWrapBefore === "true" ? "false" : "true",
  );
  await electronApp.evaluate(({ clipboard }) =>
    clipboard.writeText("narrow-sentinel"));
  await codeBlocks.nth(1).getByRole("button", { name: CODE_COPY_NAME }).click();
  await expect.poll(() => electronApp.evaluate(({ clipboard }) =>
    clipboard.readText())).toBe('{"route":"secondary","verified":true}');
  const tableToolbar = completedTurn.locator(".response-table-toolbar").first();
  const markdownCopy = tableToolbar.locator("button").nth(0);
  const csvCopy = tableToolbar.locator("button").nth(1);
  await markdownCopy.click();
  await expect(markdownCopy).toHaveText("Copied Markdown");
  await expect(csvCopy).toHaveText("CSV");
  await expect.poll(() => electronApp.evaluate(({ clipboard }) =>
    clipboard.readText())).toContain("| Surface | Presentation |");
  await csvCopy.click();
  await expect(csvCopy).toHaveText("Copied CSV");
  await expect.poll(() => electronApp.evaluate(({ clipboard }) =>
    clipboard.readText())).toContain("Surface,Presentation,");
}
