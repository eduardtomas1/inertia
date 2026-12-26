import type { NativeImage, Rectangle } from "electron";

import {
  agentBrowserPathMatches,
  type AgentBrowserActivity,
  type AgentBrowserCommand,
  type AgentBrowserResult,
  type AgentBrowserRunIdentity,
  type AgentBrowserState,
} from "../shared/agent-browser.js";
import { previewNavigationTarget } from "../shared/preview-url.js";
import type { PreviewAgentDialogAnswer } from "../shared/preview-agent-dialogs.js";
import type { BrowserEvidenceCapture } from "./browser-evidence-capture.js";
import { AgentBrowserRefusal, changedGeometry, providerVisiblePageUrl, stopForAbort } from "./preview-agent-action.js";
import type { BrowserApprovalGuard } from "./preview-agent-approvals.js";
import {
  agentPageActivationFailureMessage, agentPageBoundaryGaps, agentPageKeyInput, agentPageModifiers, beginAgentFileChooserBlock, beginAgentPageInputRefusalCapture, capturedAgentPageInputRefusal, deliverAgentPageActivation, endAgentPageInputRefusalCapture, ensureAgentFileChooserBlock, hoverAgentPageRef, releaseAgentFileChooserBlock, resetAgentFileChooserBlock, setAgentPageFrozen, settleAgentPageDebuggerBootstrap, settleAgentPageInput,
} from "./preview-agent-input.js";
import {
  agentPageEvidencePrivacy, agentPageInnerSize, agentPageInputRefusal, agentPageRefHasFocus,
  installAgentPagePrivacyGuard,
  locateAgentPageRef, semanticPageSnapshot, setAgentPageInputGuard, showAgentPageCursor, waitForAgentPagePresentedFrame,
  type AgentPageEvidencePrivacy, type PreviewAgentTarget,
} from "./preview-agent-page.js";
import type { AgentPageNotInspected } from "./preview-agent-snapshot-serialization.js";
import { sendAgentPageInput } from "./preview-agent-control.js";
import { agentDialogDetail, armAgentPageDialogs, takeAgentPageDialogs, takeAgentPageUnloadPrompts } from "./preview-agent-dialogs.js";
import { navigationFailureMessage, withheldEvidenceMessage } from "./preview-agent-messages.js";
import { previewAgentPhaseTimeoutMessage, type PreviewAgentOperationFailure, type PreviewAgentOperationPhase } from "./preview-agent-phase.js";
import { boundedAgentStateText, failedAgentBrowserResult as failure, successfulAgentBrowserResult } from "./preview-agent-result.js";
import { agentHistoryNavigation, agentHistoryRefusal, withLoopbackScheme, type AgentHistoryDirection } from "./preview-agent-history.js";
import { agentPageScreenshotPrivacy, captureAgentPageScreenshot, capturedAgentScreenshotResult, type AgentPageCapture } from "./preview-agent-screenshot.js";
import {
  agentPageRefOutsideViewport, agentPageRefRendered, describeAgentPageRef, retainAgentPageRef, scrollAgentPageRefIntoView,
} from "./preview-agent-scroll.js";
import { AgentBrowserTimeout, agentOperationDelay, type AgentOperationScope } from "./preview-agent-scope.js";
import type { PreviewTab } from "./preview-tab.js";
import {
  agentPagePointMap, agentPageViewPoint, agentViewportActivityLabel, agentViewportLayout, agentViewportState, nextAgentViewport,
  restoreAgentPageEmulation, type AgentPagePointMap, type AgentViewportSetting, type AgentViewportSize,
} from "./preview-agent-viewport.js";

const PREVIEW_RENDERER_OPERATION_TIMEOUT_MS = 15_000;
const NAVIGATION_REPORT_RESERVE_MS = 3_000;
const WAIT_POLL_MS = 400;

const BLANK_TAB_NEXT_STEP = "This tab is blank. Open a page with the navigate tool and a local development URL such as http://localhost:3000, then take a snapshot.";
const STILL_LOADING_NOTE = "The page is still loading. Wait for it with the wait tool, or take a snapshot to read what has rendered so far.";
const FAILED_LOAD_MESSAGE = "This tab is showing a browser error page because its last navigation failed. Check that the development server is running, then navigate again.";
const CANCELLED_NAVIGATION_MESSAGE = "The navigation was cancelled before a page loaded, usually because it redirected to an address outside this machine or started a download. The tab still shows its previous page.";
export const OUTSIDE_VIEWPORT_MESSAGE = "That control is outside the visible part of the page. Scroll it into view with inertia_browser_scroll and its ref, then try again.";
const CRASHED_PAGE_MESSAGE = "This tab's page crashed. Navigate to the page again to reload it.";
const NAVIGATION_REPLACED_NOTE = "The page replaced this navigation before it finished. Take a snapshot to see which page is showing.";
const VIEWPORT_CHANGED_NOTE = "The page layout may have changed, so earlier refs may be stale. Take a new inertia_browser_snapshot before using them.";
const WIDER_LAYOUT_NOTE = "The page laid out wider than the viewport, as pages without a viewport meta tag do.";

type PreviewContents = PreviewTab["view"]["webContents"];

type PageReading =
  | { ok: true; text: string; state: AgentBrowserState }
  | { ok: false; result: AgentBrowserResult };

type ClickCommand = Extract<AgentBrowserCommand, { action: "click" }>;
type PressCommand = Extract<AgentBrowserCommand, { action: "press" }>;
type ScrollTarget = { deltaX?: number; deltaY?: number } | { ref: string };

/** What the input guard matches trusted mouse presses against during one action. */
interface AgentInputExpectation {
  /** The ref every press must land on. */
  pressRef?: string;
  /** A drag: the press is matched; a pointer release goes where the page moved the pointer. */
  drag?: boolean;
  /** During a drag, the ref a native drop must land on. */
  dropRef?: string;
}

const CLICK_VERBS = ["Click", "Double-click", "Triple-click"] as const;
const CLICK_LABELS = ["clicked", "double-clicked", "triple-clicked"] as const;

function scrollDirections(deltaX: number, deltaY: number): string {
  return [
    ...(deltaY === 0 ? [] : [deltaY > 0 ? "down" : "up"]),
    ...(deltaX === 0 ? [] : [deltaX > 0 ? "right" : "left"]),
  ].join(" and ");
}

export interface AgentOperationSession {
  contextId: string;
  tabs: Map<string, PreviewTab>;
  activeTabId: string;
  bounds: Rectangle | null;
  displayed: boolean;
  boundsGeneration: number;
  viewport: AgentViewportSize | null;
  colorScheme: AgentViewportSetting["colorScheme"];
  viewportScale: number;
  activity: AgentBrowserActivity | null;
  activeIdentity: AgentBrowserRunIdentity | null;
  evidence: BrowserEvidenceCapture;
}

interface AgentOperationHost<Session extends AgentOperationSession> {
  captureLocked: WeakSet<PreviewContents>;
  active(session: Session): PreviewTab;
  agentState(session: Session): AgentBrowserState;
  record(
    session: Session,
    action: AgentBrowserActivity["action"],
    label: string,
    point?: { x: number; y: number },
  ): void;
  publish(session: Session): void;
  openTab(session: Session): PreviewTab;
  activateTab(session: Session, tabId: string): void;
  closeTab(session: Session, tabId: string): void;
  setViewport(session: Session, setting: AgentViewportSetting): Promise<void>;
  recordScreenshot(session: Session, tab: PreviewTab, url: string, image: NativeImage): AgentBrowserActivity | null;
  recordOperationFailure?(failure: PreviewAgentOperationFailure): void;
}

function blankTab(contents: PreviewContents): boolean {
  const url = contents.getURL();
  return !url || url === "about:blank";
}

export function blankTabRefusal(
  contents: PreviewContents,
  command: AgentBrowserCommand,
): AgentBrowserResult | null {
  return ["click", "type", "press", "scroll", "history", "hover", "select", "drag"].includes(command.action) && blankTab(contents)
    ? failure("not-found", BLANK_TAB_NEXT_STEP)
    : null;
}

function snapshotIsErrorPage(snapshot: string): boolean {
  try {
    const parsed = JSON.parse(snapshot) as unknown;
    return typeof parsed === "object" && parsed !== null
      && (parsed as { errorPage?: unknown }).errorPage === true;
  } catch {
    return false;
  }
}

function snapshotContains(snapshot: string, needle: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(snapshot) as unknown;
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null) return false;
  const page = parsed as { text?: unknown; elements?: unknown };
  const matches = (value: unknown): boolean => typeof value === "string"
    && value.replace(/\s+/gu, " ").toLowerCase().includes(needle);
  if (matches(page.text)) return true;
  if (!Array.isArray(page.elements)) return false;
  return page.elements.some((element) => {
    if (typeof element !== "object" || element === null) return false;
    const candidate = element as { name?: unknown; value?: unknown };
    return matches(candidate.name) || matches(candidate.value);
  });
}

export class PreviewAgentOperations<Session extends AgentOperationSession> {
  constructor(private readonly host: AgentOperationHost<Session>) {}

  async rendererOperation<Result>(
    contents: PreviewContents,
    operation: () => Promise<Result>,
    options: {
      phase: PreviewAgentOperationPhase;
      scope?: AgentOperationScope;
      signal?: AbortSignal;
      cancel?: () => void;
      lateSuccess?: (value: Result) => void;
    },
  ): Promise<Result> {
    const signal = options.scope?.signal ?? options.signal;
    stopForAbort(signal);
    if (contents.isDestroyed()) {
      throw new Error("The active Browser tab was closed before the operation started.");
    }
    const timeoutMs = PREVIEW_RENDERER_OPERATION_TIMEOUT_MS;
    return await new Promise<Result>((resolve, reject) => {
      let settled = false;
      const cleanup = (): void => {
        clearTimeout(timeout);
        contents.removeListener("destroyed", onDestroyed);
        signal?.removeEventListener("abort", onAbort);
      };
      const succeed = (value: Result): void => {
        if (settled) { options.lateSuccess?.(value); return; }
        settled = true;
        cleanup();
        resolve(value);
      };
      const fail = (error: Error, cancel = false): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (cancel) {
          try {
            options.cancel?.();
          } catch {
            // Cancellation is best-effort; the bounded queue release is authoritative.
          }
        }
        reject(error);
      };
      const onAbort = (): void => {
        if (options.scope?.timedOut) {
          this.host.recordOperationFailure?.({ phase: options.phase, category: "timeout" });
        }
        fail(new Error("browser-action-cancelled"), true);
      };
      const onDestroyed = (): void => fail(
        new Error("The active Browser tab was closed during the operation."),
      );
      const timeout = setTimeout(() => {
        this.host.recordOperationFailure?.({ phase: options.phase, category: "timeout" });
        fail(
          new AgentBrowserTimeout(previewAgentPhaseTimeoutMessage(options.phase, timeoutMs)),
          true,
        );
      }, timeoutMs);
      timeout.unref();
      contents.once("destroyed", onDestroyed);
      signal?.addEventListener("abort", onAbort, { once: true });
      Promise.resolve().then(operation).then(succeed, (error: unknown) => {
        if (!settled
          && !(error instanceof AgentBrowserRefusal)
          && !(error instanceof Error && error.message === "browser-action-cancelled")) {
          this.host.recordOperationFailure?.({ phase: options.phase, category: "failed" });
        }
        fail(error instanceof Error ? error : new Error("The Browser renderer operation failed."));
      });
    });
  }

  async loadURL(
    contents: PreviewContents,
    url: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.#ensureSecurityDebugger(contents, undefined, signal);
    await this.rendererOperation(
      contents,
      async () => { await contents.loadURL(url); settleAgentPageDebuggerBootstrap(contents); },
      { signal, phase: "page-load", cancel: () => contents.stop() },
    );
  }

  async locate(tab: PreviewTab, ref: string, signal?: AbortSignal) {
    const contents = tab.view.webContents;
    if (blankTab(contents)) throw new AgentBrowserRefusal(failure("not-found", BLANK_TAB_NEXT_STEP));
    await this.#ensureSecurityDebugger(contents, undefined, signal);
    await this.rendererOperation(contents, () => installAgentPagePrivacyGuard(contents), { signal, phase: "privacy-guard" });
    const located = await this.rendererOperation(contents, () => locateAgentPageRef(contents, ref), { signal, phase: "element-lookup" });
    if (!located.found && await this.rendererOperation(
      contents,
      () => agentPageRefOutsideViewport(contents, ref),
      { signal, phase: "page-scroll" },
    )) throw new AgentBrowserRefusal(failure("not-found", OUTSIDE_VIEWPORT_MESSAGE));
    return located;
  }

  async describe(tab: PreviewTab, ref: string, signal?: AbortSignal): Promise<PreviewAgentTarget> {
    const contents = tab.view.webContents;
    if (blankTab(contents)) throw new AgentBrowserRefusal(failure("not-found", BLANK_TAB_NEXT_STEP));
    await this.#ensureSecurityDebugger(contents, undefined, signal);
    await this.rendererOperation(contents, () => installAgentPagePrivacyGuard(contents), { signal, phase: "privacy-guard" });
    return await this.rendererOperation(contents, () => describeAgentPageRef(contents, ref), { signal, phase: "element-lookup" });
  }

  async sensitiveDocument(contents: PreviewContents): Promise<boolean> {
    return (await this.rendererOperation(
      contents,
      () => agentPageEvidencePrivacy(contents),
      { phase: "privacy-check" },
    )).withheld !== null;
  }

  async snapshot(session: Session, scope: AgentOperationScope): Promise<AgentBrowserResult> {
    const tab = this.host.active(session);
    const contents = tab.view.webContents;
    if (blankTab(contents)) {
      return successfulAgentBrowserResult(
        JSON.stringify({ blank: true, nextStep: BLANK_TAB_NEXT_STEP }),
        this.host.agentState(session),
      );
    }
    const page = await this.#readPage(session, tab, scope, true);
    if (!page.ok) return page.result;
    stopForAbort(scope.signal);
    if (session.tabs.get(tab.id) !== tab || contents.isDestroyed()) {
      return failure("not-found", "The Browser tab was closed before its snapshot completed. List the tabs, then take a new snapshot.");
    }
    return successfulAgentBrowserResult(page.text, page.state);
  }

  async wait(
    session: Session,
    command: Extract<AgentBrowserCommand, { action: "wait" }>,
    scope: AgentOperationScope,
  ): Promise<AgentBrowserResult> {
    const startedAt = Date.now();
    const needle = command.text?.replace(/\s+/gu, " ").toLowerCase();
    const expected = command.state === "present";
    const report = (matched: boolean, nextStep?: string): AgentBrowserResult => successfulAgentBrowserResult(
      boundedAgentStateText(this.host.agentState(session), {
        matched,
        waitedMs: Date.now() - startedAt,
        ...(nextStep ? { nextStep } : {}),
      }),
      this.host.agentState(session),
    );
    for (;;) {
      stopForAbort(scope.signal);
      const tab = this.host.active(session);
      const contents = tab.view.webContents;
      if (blankTab(contents)) return report(false, BLANK_TAB_NEXT_STEP);
      if (needle === undefined && command.path === undefined && command.ref === undefined) {
        if (!contents.isLoading()) return report(true);
      } else {
        // Each condition must reach the requested state; an unreadable poll decides nothing.
        let reached = command.path === undefined
          || agentBrowserPathMatches(contents.getURL(), command.path) === expected;
        if (reached && (needle !== undefined || command.ref !== undefined)) {
          if (command.ref !== undefined) await this.#retainRef(contents, command.ref, scope);
          const page = await this.#pollPage(session, tab, scope);
          if (page && !page.ok) return page.result;
          reached = page !== null
            && (needle === undefined || snapshotContains(page.text, needle) === expected)
            && (command.ref === undefined || await this.#pollRef(contents, command.ref, scope) === expected);
        }
        if (reached) return report(true);
      }
      if (Date.now() - startedAt + WAIT_POLL_MS >= command.timeoutMs) {
        return report(false, "The condition was not reached in time. Take a snapshot to see what the page shows now.");
      }
      await agentOperationDelay(WAIT_POLL_MS, scope.signal);
    }
  }

  async screenshot(session: Session, scope: AgentOperationScope): Promise<AgentBrowserResult> {
    const tab = this.host.active(session);
    const tabId = tab.id;
    const documentSequence = tab.documentSequence;
    const contents = tab.view.webContents;
    if (blankTab(contents)) return failure("not-found", BLANK_TAB_NEXT_STEP);
    await this.#prepareAgentPage(contents, scope);
    this.host.captureLocked.add(contents);
    let shot: AgentPageCapture | null = null;
    let capturedUrl = "";
    let capturedState: AgentBrowserState | null = null;
    let unreadable = false;
    try {
      await this.rendererOperation(contents, () => setAgentPageFrozen(contents, true), { scope, phase: "page-freeze" });
      const privacy = await this.rendererOperation(contents, () => agentPageEvidencePrivacy(contents), { scope, phase: "privacy-check" });
      if (privacy.withheld) return failure("sensitive", withheldEvidenceMessage(privacy.withheld, "Screenshots are"));
      const before = await this.rendererOperation(contents, () => agentPageScreenshotPrivacy(contents), { scope, phase: "privacy-check" });
      if (before === "sensitive") {
        return failure("sensitive", "Screenshots are unavailable because the visible page shows a secret, or is too large for Inertia to check for one.");
      }
      shot = await this.rendererOperation(contents, () => captureAgentPageScreenshot(contents), { scope, phase: "screenshot-capture" });
      const after = await this.rendererOperation(contents, () => agentPageScreenshotPrivacy(contents), { scope, phase: "privacy-check" });
      if (after === "sensitive") {
        return failure("sensitive", "Screenshots are unavailable because the visible page shows a secret, or is too large for Inertia to check for one.");
      }
      unreadable = before === "unreadable" || after === "unreadable";
      capturedUrl = contents.getURL();
      capturedState = this.host.agentState(session);
    } finally {
      try {
        await this.#resumeAgentPage(session, tab);
      } finally {
        this.host.captureLocked.delete(contents);
      }
    }
    stopForAbort(scope.signal);
    if (!capturedState) {
      return failure("unavailable", "The Browser screenshot state could not be captured.");
    }
    if (
      session.tabs.get(tabId) !== tab
      || contents.isDestroyed()
      || tab.documentSequence !== documentSequence
    ) {
      return failure("not-found", "The captured Browser tab was closed before its screenshot completed.");
    }
    const result = capturedAgentScreenshotResult(
      shot, tabId, providerVisiblePageUrl(capturedUrl), capturedState, unreadable,
    );
    if (!result.ok || shot === null || typeof shot === "string") return result;
    session.activity = this.host.recordScreenshot(session, tab, capturedUrl, shot.image);
    this.host.publish(session);
    return { ...result, state: { ...result.state, activity: session.activity } };
  }

  async resize(
    session: Session,
    command: Extract<AgentBrowserCommand, { action: "resize" }>,
    scope: AgentOperationScope,
    validate?: BrowserApprovalGuard,
  ): Promise<AgentBrowserResult> {
    stopForAbort(scope.signal);
    validate?.();
    scope.inputSent = true;
    const contents = this.host.active(session).view.webContents;
    await this.rendererOperation(
      contents,
      () => this.host.setViewport(session, nextAgentViewport(session, command)),
      { scope, phase: "page-viewport", cancel: () => resetAgentFileChooserBlock(contents) },
    );
    const page = blankTab(contents)
      ? null
      : await this.rendererOperation(contents, () => agentPageInnerSize(contents), { scope, phase: "page-viewport" });
    stopForAbort(scope.signal);
    const viewport = agentViewportState(session);
    this.host.record(session, "resize", agentViewportActivityLabel(command, viewport));
    const wider = page !== null && viewport.mobile && page.width > viewport.width;
    return this.#stateResult(session, {
      ...(page ? { page } : {}),
      note: wider ? `${VIEWPORT_CHANGED_NOTE} ${WIDER_LAYOUT_NOTE}` : VIEWPORT_CHANGED_NOTE,
    });
  }

  async navigate(
    session: Session,
    url: string,
    scope: AgentOperationScope,
    validate?: BrowserApprovalGuard,
  ): Promise<AgentBrowserResult> {
    const target = this.#localTarget(url);
    if (!target) return this.#remoteAddressFailure();
    const contents = this.host.active(session).view.webContents;
    const loaded = await this.#agentLoad(contents, target, scope, validate);
    stopForAbort(scope.signal);
    this.host.record(session, "navigate", "Agent navigated the page");
    return this.#navigationResult(session, contents, loaded);
  }

  async history(
    session: Session,
    direction: AgentHistoryDirection,
    scope: AgentOperationScope,
    validate?: BrowserApprovalGuard,
  ): Promise<AgentBrowserResult> {
    const contents = this.host.active(session).view.webContents;
    await this.#ensureSecurityDebugger(contents, scope);
    stopForAbort(scope.signal);
    validate?.();
    const refusal = agentHistoryRefusal(contents, direction);
    if (refusal) return refusal;
    const loaded = direction === "reload"
      ? await this.#agentReload(contents, scope)
      : await agentHistoryNavigation(
        contents,
        direction,
        scope,
        Math.max(1_000, scope.remaining() - NAVIGATION_REPORT_RESERVE_MS),
      );
    stopForAbort(scope.signal);
    const label = direction === "back" ? "Agent went back a page"
      : direction === "forward" ? "Agent went forward a page" : "Agent reloaded the page";
    this.host.record(session, "navigate", label);
    return this.#navigationResult(session, contents, loaded);
  }

  async #agentReload(contents: PreviewContents, scope: AgentOperationScope): Promise<boolean> {
    const current = this.#localTarget(contents.getURL());
    if (!current) throw new AgentBrowserRefusal(this.#remoteAddressFailure());
    const target = new URL(current);
    if (!target.hash) return await this.#agentLoad(contents, current, scope);
    target.hash = "";
    const document = this.#localTarget(target.toString());
    if (!document) throw new AgentBrowserRefusal(this.#remoteAddressFailure());
    if (!await this.#agentLoad(contents, document, scope)) return false;
    stopForAbort(scope.signal);
    return await this.#agentLoad(contents, current, scope);
  }

  async openTab(
    session: Session,
    url: string | undefined,
    scope: AgentOperationScope,
    maximumTabs: number,
  ): Promise<AgentBrowserResult> {
    if (session.tabs.size >= maximumTabs) {
      return failure("too-large", "Inertia Browser allows at most eight tabs per chat. Close a tab you no longer need, then open another.");
    }
    const target = url === undefined ? undefined : this.#localTarget(url);
    if (target === null) return this.#remoteAddressFailure();
    stopForAbort(scope.signal);
    const tab = this.host.openTab(session);
    this.host.activateTab(session, tab.id);
    scope.keepAwake(tab.view.webContents);
    let loaded = true;
    if (target) {
      try {
        loaded = await this.#agentLoad(tab.view.webContents, target, scope);
      } catch (error) {
        this.host.closeTab(session, tab.id);
        throw error;
      }
    }
    stopForAbort(scope.signal);
    this.host.record(session, "tab-open", "Agent opened a new page");
    return this.#stateResult(session, this.#loadNote(tab.view.webContents, loaded));
  }

  async click(
    session: Session,
    command: ClickCommand,
    scope: AgentOperationScope,
    validate?: BrowserApprovalGuard,
  ): Promise<AgentBrowserResult> {
    const { ref, dialog } = command;
    const clicks = command.clickCount ?? 1;
    const modifiers = agentPageModifiers(command.modifiers);
    const held = modifiers.length > 0 ? { modifiers } : {};
    const contents = this.host.active(session).view.webContents;
    if (blankTab(contents)) return failure("not-found", BLANK_TAB_NEXT_STEP);
    await this.#prepareAgentPage(contents, scope);
    const boundsGeneration = session.boundsGeneration;
    const located = await this.#locateInView(contents, ref, scope);
    if (session.boundsGeneration !== boundsGeneration) return changedGeometry();
    let x = located.x;
    let y = located.y;
    if (!located.found || x === undefined || y === undefined) {
      return failure("not-found", "That page element is stale. Take a new inertia_browser_snapshot for current refs.");
    }
    if (located.blocked) return failure("invalid", "That page element cannot be controlled by the Browser agent.");
    if (located.disabled) return failure("invalid", "That page element is disabled.");
    const cursorX = x;
    const cursorY = y;
    stopForAbort(scope.signal);
    await this.rendererOperation(
      contents,
      () => showAgentPageCursor(contents, cursorX, cursorY, `Agent ${CLICK_VERBS[clicks - 1]!.toLowerCase()}`),
      { scope, phase: "page-cursor" },
    );
    if (session.boundsGeneration !== boundsGeneration) return changedGeometry();
    const revalidated = await this.rendererOperation(
      contents,
      () => locateAgentPageRef(contents, ref),
      { scope, phase: "element-lookup" },
    );
    if (session.boundsGeneration !== boundsGeneration) return changedGeometry();
    x = revalidated.x;
    y = revalidated.y;
    if (!revalidated.found || x === undefined || y === undefined) {
      return failure("not-found", "That page element changed before the click. Take a new inertia_browser_snapshot for current refs.");
    }
    if (revalidated.blocked) return failure("invalid", "That page element cannot be controlled by the Browser agent.");
    if (revalidated.disabled) return failure("invalid", "That page element is disabled.");
    validate?.(revalidated);
    stopForAbort(scope.signal);
    const map = await this.#pointMap(session, contents, scope);
    if (session.boundsGeneration !== boundsGeneration) return changedGeometry();
    if (!agentPageViewPoint(map, x, y)) return failure("not-found", OUTSIDE_VIEWPORT_MESSAGE);
    const deliveryRefusal = await this.#sendInputAndWait(contents, async () => {
      scope.inputSent = true;
      const finalTarget = await this.rendererOperation(
        contents,
        () => hoverAgentPageRef(contents, ref, x!, y!, scope.signal, map),
        { scope, phase: "page-hover" },
      );
      if (session.boundsGeneration !== boundsGeneration) {
        throw new AgentBrowserRefusal(changedGeometry());
      }
      x = finalTarget.x;
      y = finalTarget.y;
      if (!finalTarget.found || x === undefined || y === undefined) {
        throw new AgentBrowserRefusal(failure(
          "not-found",
          "That page element changed before the click. Take a new inertia_browser_snapshot for current refs.",
        ));
      }
      if (finalTarget.blocked) throw new AgentBrowserRefusal(failure(
        "invalid", "That page element cannot be controlled by the Browser agent.",
      ));
      if (finalTarget.disabled) throw new AgentBrowserRefusal(failure(
        "invalid", "That page element is disabled.",
      ));
      validate?.(finalTarget);
      if (!agentPageViewPoint(map, x, y)) throw new AgentBrowserRefusal(failure("not-found", OUTSIDE_VIEWPORT_MESSAGE));
      if (dialog === "accept") await this.#armDialogs(contents, scope);
      // A double or triple click is the same press repeated with a rising
      // count, as a real mouse reports it; every press is matched to the ref.
      for (let clickCount = 1; clickCount <= clicks; clickCount += 1) {
        sendAgentPageInput(contents, { type: "mouseDown", x, y, button: "left", clickCount, ...held }, map);
        sendAgentPageInput(contents, { type: "mouseUp", x, y, button: "left", clickCount, ...held }, map);
      }
    }, scope, { pressRef: ref }, dialog);
    if (deliveryRefusal === "retargeted") return failure("not-found", "That page element changed during the click. Take a new inertia_browser_snapshot for current refs.");
    if (deliveryRefusal) return failure("invalid", deliveryRefusal === "file"
      ? "File inputs cannot be activated by the Browser agent."
      : deliveryRefusal === "disabled" ? "That page element became disabled during the click."
        : "The click could not be delivered because the page reported a target Inertia cannot inspect. Take a new snapshot and click a listed control.");
    this.host.record(session, "click", `Agent ${CLICK_LABELS[clicks - 1]} a page element`, { x, y });
    return this.#stateResult(session, {
      clicked: ref,
      ...(clicks > 1 ? { clickCount: clicks } : {}),
      ...(command.modifiers ? { modifiers: command.modifiers } : {}),
      ...await this.#dialogDetail(contents, scope),
    });
  }

  async type(
    session: Session,
    ref: string,
    text: string,
    replace: boolean,
    scope: AgentOperationScope,
    validate?: BrowserApprovalGuard,
  ): Promise<AgentBrowserResult> {
    const contents = this.host.active(session).view.webContents;
    if (blankTab(contents)) return failure("not-found", BLANK_TAB_NEXT_STEP);
    await this.#prepareAgentPage(contents, scope);
    const boundsGeneration = session.boundsGeneration;
    const located = await this.#locateInView(contents, ref, scope);
    if (session.boundsGeneration !== boundsGeneration) return changedGeometry();
    let x = located.x;
    let y = located.y;
    if (!located.found || x === undefined || y === undefined) {
      return failure("not-found", "That page element is stale. Take a new inertia_browser_snapshot for current refs.");
    }
    if (located.blocked) return failure("invalid", "That page element cannot be controlled by the Browser agent.");
    if (located.disabled) return failure("invalid", "That page element is disabled.");
    if (!located.editable) return failure("invalid", "That page element does not accept text input.");
    const cursorX = x;
    const cursorY = y;
    stopForAbort(scope.signal);
    await this.rendererOperation(
      contents,
      () => showAgentPageCursor(contents, cursorX, cursorY, "Agent typing"),
      { scope, phase: "page-cursor" },
    );
    if (session.boundsGeneration !== boundsGeneration) return changedGeometry();
    const revalidated = await this.rendererOperation(
      contents,
      () => locateAgentPageRef(contents, ref),
      { scope, phase: "element-lookup" },
    );
    if (session.boundsGeneration !== boundsGeneration) return changedGeometry();
    x = revalidated.x;
    y = revalidated.y;
    if (!revalidated.found || x === undefined || y === undefined) {
      return failure("not-found", "That page element lost focus before typing. Take a new inertia_browser_snapshot for current refs.");
    }
    if (revalidated.blocked) return failure("invalid", "That page element cannot be controlled by the Browser agent.");
    if (revalidated.disabled) return failure("invalid", "That page element is disabled.");
    if (!revalidated.editable) return failure("invalid", "That page element does not accept text input.");
    validate?.(revalidated);
    stopForAbort(scope.signal);
    await this.#sendInputAndWait(contents, async () => {
      scope.inputSent = true;
      const finalTarget = await this.rendererOperation(
        contents,
        () => locateAgentPageRef(contents, ref, true, replace),
        { scope, phase: "element-lookup" },
      );
      if (session.boundsGeneration !== boundsGeneration) {
        throw new AgentBrowserRefusal(changedGeometry());
      }
      x = finalTarget.x;
      y = finalTarget.y;
      if (!finalTarget.found || x === undefined || y === undefined) {
        throw new AgentBrowserRefusal(failure(
          "not-found",
          "That page element lost focus before typing. Take a new inertia_browser_snapshot for current refs.",
        ));
      }
      if (finalTarget.blocked) throw new AgentBrowserRefusal(failure(
        "invalid", "That page element cannot be controlled by the Browser agent.",
      ));
      if (finalTarget.disabled) throw new AgentBrowserRefusal(failure(
        "invalid", "That page element is disabled.",
      ));
      if (!finalTarget.editable) throw new AgentBrowserRefusal(failure(
        "invalid", "That page element does not accept text input.",
      ));
      const stillFocused = await this.rendererOperation(
        contents,
        () => agentPageRefHasFocus(contents, ref),
        { scope, phase: "element-lookup" },
      );
      if (!stillFocused) throw new AgentBrowserRefusal(failure(
        "not-found",
        "That page element lost focus before typing. Take a new inertia_browser_snapshot for current refs.",
      ));
      if (validate) validate(await this.rendererOperation(contents, () => locateAgentPageRef(contents, ref), { scope, phase: "element-lookup" }));
      await contents.insertText(text);
    }, scope);
    stopForAbort(scope.signal);
    this.host.record(session, "type", "Agent typed in a page element", { x, y });
    return this.#stateResult(session, {
      typed: ref,
      characters: text.length,
      ...await this.#dialogDetail(contents, scope),
    });
  }

  async press(
    session: Session,
    command: PressCommand,
    scope: AgentOperationScope,
    validate?: BrowserApprovalGuard,
  ): Promise<AgentBrowserResult> {
    const { dialog } = command;
    stopForAbort(scope.signal);
    const contents = this.host.active(session).view.webContents;
    if (blankTab(contents)) return failure("not-found", BLANK_TAB_NEXT_STEP);
    await this.#prepareAgentPage(contents, scope);
    let activationBlocked: "disabled" | "file" | "nested" | "retargeted" | null = null;
    const { keyCode, modifiers, label } = agentPageKeyInput(command.key, command.modifiers);
    const deliveryRefusal = await this.#sendInputAndWait(contents, async () => {
      scope.inputSent = true;
      if (dialog === "accept") await this.#armDialogs(contents, scope);
      if (keyCode === "Enter" || keyCode === "Space") {
        activationBlocked = await deliverAgentPageActivation(
          contents,
          keyCode,
          async (operation) => {
            const result = await this.rendererOperation(contents, operation, { scope, phase: "key-activation" });
            validate?.();
            return result;
          },
          scope.signal,
          modifiers,
        );
        if (activationBlocked) return;
      } else {
        validate?.();
        const keyModifiers = modifiers.length > 0 ? { modifiers } : {};
        sendAgentPageInput(contents, { type: "keyDown", keyCode, ...keyModifiers });
        sendAgentPageInput(contents, { type: "keyUp", keyCode, ...keyModifiers });
      }
    }, scope, {}, dialog);
    const refusal = activationBlocked || deliveryRefusal;
    if (refusal) return failure("invalid", agentPageActivationFailureMessage(refusal));
    this.host.record(session, "press", `Agent pressed ${label}`);
    return this.#stateResult(session, { pressed: label, ...await this.#dialogDetail(contents, scope) });
  }

  async scroll(
    session: Session,
    target: ScrollTarget,
    scope: AgentOperationScope,
    validate?: BrowserApprovalGuard,
  ): Promise<AgentBrowserResult> {
    stopForAbort(scope.signal);
    const contents = this.host.active(session).view.webContents;
    if (blankTab(contents)) return failure("not-found", BLANK_TAB_NEXT_STEP);
    await this.#prepareAgentPage(contents, scope);
    if ("ref" in target) {
      validate?.();
      scope.inputSent = true;
      const scrolled = await this.rendererOperation(
        contents,
        () => scrollAgentPageRefIntoView(contents, target.ref),
        { scope, phase: "page-scroll" },
      );
      if (!scrolled.found) {
        return failure("not-found", "That page element is stale. Take a new inertia_browser_snapshot for current refs.");
      }
      this.host.record(session, "scroll", "Agent scrolled to a page element");
      return this.#stateResult(session, { scrolled: target.ref, viewport: scrolled.viewport });
    }
    const deltaX = target.deltaX ?? 0;
    const deltaY = target.deltaY ?? 0;
    const view = agentViewportLayout(session.bounds, session.viewport).bounds;
    await this.rendererOperation(contents, () => waitForAgentPagePresentedFrame(contents), { scope, phase: "page-paint" });
    await this.#sendInputAndWait(contents, () => {
      validate?.();
      scope.inputSent = true;
      // Chromium wheel deltas count towards the top and left, the opposite of
      // the tool's contract and of DOM WheelEvent deltas, so both are negated.
      sendAgentPageInput(contents, {
        type: "mouseWheel",
        x: Math.max(0, Math.floor(view.width / 2)),
        y: Math.max(0, Math.floor(view.height / 2)),
        deltaX: deltaX === 0 ? 0 : -deltaX,
        deltaY: deltaY === 0 ? 0 : -deltaY,
      });
    }, scope);
    this.host.record(session, "scroll", `Agent scrolled ${scrollDirections(deltaX, deltaY)}`);
    // A vertical scroll keeps its original numeric result.
    return this.#stateResult(session, {
      scrolled: target.deltaX === undefined ? deltaY : { deltaX, ...(target.deltaY === undefined ? {} : { deltaY }) },
    });
  }

  async #locateInView(contents: PreviewContents, ref: string, scope: AgentOperationScope): Promise<PreviewAgentTarget> {
    const located = await this.rendererOperation(contents, () => locateAgentPageRef(contents, ref), { scope, phase: "element-lookup" });
    if (located.found) return located;
    const outside = await this.rendererOperation(contents, () => agentPageRefOutsideViewport(contents, ref), { scope, phase: "page-scroll" });
    if (!outside) return located;
    await this.rendererOperation(contents, () => scrollAgentPageRefIntoView(contents, ref), { scope, phase: "page-scroll" });
    return await this.rendererOperation(contents, () => locateAgentPageRef(contents, ref), { scope, phase: "element-lookup" });
  }

  async #pointMap(session: Session, contents: PreviewContents, scope: AgentOperationScope): Promise<AgentPagePointMap> {
    const layout = agentViewportLayout(session.bounds, session.viewport);
    return await this.rendererOperation(contents, () => agentPagePointMap(contents, layout), { scope, phase: "page-viewport" });
  }

  async #armDialogs(contents: PreviewContents, scope: AgentOperationScope): Promise<void> {
    await this.rendererOperation(contents, () => armAgentPageDialogs(contents, "accept"), { scope, phase: "page-dialogs" });
  }

  async #dialogDetail(
    contents: PreviewContents,
    scope: AgentOperationScope,
    scanned?: AgentPageEvidencePrivacy,
  ): Promise<Record<string, unknown>> {
    const privacy = scanned ?? await this.rendererOperation(
      contents,
      () => agentPageEvidencePrivacy(contents, "semantic"),
      { scope, phase: "privacy-check" },
    );
    return agentDialogDetail(await this.rendererOperation(
      contents,
      () => takeAgentPageDialogs(contents, privacy.withheld !== null),
      { scope, phase: "page-dialogs" },
    ));
  }

  #stateResult(session: Session, detail?: Record<string, unknown>): AgentBrowserResult {
    const state = this.host.agentState(session);
    return successfulAgentBrowserResult(boundedAgentStateText(state, detail), state);
  }

  #navigationResult(session: Session, contents: PreviewContents, loaded: boolean): AgentBrowserResult {
    const detail = { ...this.#loadNote(contents, loaded), ...agentDialogDetail(takeAgentPageUnloadPrompts(contents)) };
    return this.#stateResult(session, Object.keys(detail).length > 0 ? detail : undefined);
  }

  #loadNote(contents: PreviewContents, loaded: boolean): Record<string, unknown> | undefined {
    if (loaded) return undefined;
    return { note: contents.isLoading() ? STILL_LOADING_NOTE : NAVIGATION_REPLACED_NOTE };
  }

  #localTarget(url: string): string | null {
    try {
      const target = previewNavigationTarget(withLoopbackScheme(url));
      return target.kind === "embed" ? target.url.toString() : null;
    } catch {
      return null;
    }
  }

  #remoteAddressFailure(): AgentBrowserResult {
    return failure(
      "invalid",
      "Inertia Browser only opens local development addresses: http or https on localhost, 127.0.0.1 or [::1], with a port if needed. Remote sites are not available to this tool.",
    );
  }

  async #pollRef(contents: PreviewContents, ref: string, scope: AgentOperationScope): Promise<boolean | null> {
    try {
      return await this.rendererOperation(contents, () => agentPageRefRendered(contents, ref), { scope, phase: "element-lookup" });
    } catch (error) {
      if (scope.signal.aborted || error instanceof AgentBrowserRefusal) throw error;
      return null;
    }
  }

  async #retainRef(contents: PreviewContents, ref: string, scope: AgentOperationScope): Promise<void> {
    try {
      await this.rendererOperation(contents, () => retainAgentPageRef(contents, ref), { scope, phase: "element-lookup" });
    } catch (error) {
      if (scope.signal.aborted || error instanceof AgentBrowserRefusal) throw error;
    }
  }

  async #pollPage(
    session: Session,
    tab: PreviewTab,
    scope: AgentOperationScope,
  ): Promise<PageReading | null> {
    try {
      return await this.#readPage(session, tab, scope, false);
    } catch (error) {
      if (scope.signal.aborted || error instanceof AgentBrowserRefusal) throw error;
      return null;
    }
  }

  async #readPage(
    session: Session,
    tab: PreviewTab,
    scope: AgentOperationScope,
    capture: boolean,
  ): Promise<PageReading> {
    const contents = tab.view.webContents;
    await this.#prepareAgentPage(contents, scope);
    if (capture) this.host.captureLocked.add(contents);
    try {
      if (capture) {
        await this.rendererOperation(contents, () => setAgentPageFrozen(contents, true), { scope, phase: "page-freeze" });
      }
      const before = await this.rendererOperation(contents, () => agentPageEvidencePrivacy(contents, "semantic"), { scope, phase: "privacy-check" });
      if (before.withheld) {
        return { ok: false, result: failure("sensitive", withheldEvidenceMessage(before.withheld, "Page content is")) };
      }
      const gaps = agentPageBoundaryGaps(contents);
      const observed: AgentPageNotInspected[] = [
        ...(gaps.frames ? ["frames" as const] : []),
        ...(gaps.shadowRoots ? ["shadow-roots" as const] : []),
      ];
      const dialogs = capture ? await this.#dialogDetail(contents, scope, before) : {};
      const text = await this.rendererOperation(contents, () => (Object.keys(dialogs).length > 0
        ? semanticPageSnapshot(contents, observed, dialogs)
        : semanticPageSnapshot(contents, observed)), {
        scope,
        phase: "page-snapshot",
      });
      const after = await this.rendererOperation(contents, () => agentPageEvidencePrivacy(contents, "semantic"), { scope, phase: "privacy-check" });
      if (after.withheld) {
        return { ok: false, result: failure("sensitive", withheldEvidenceMessage(after.withheld, "Page content is")) };
      }
      if (snapshotIsErrorPage(text)) {
        return { ok: false, result: failure("unavailable", FAILED_LOAD_MESSAGE) };
      }
      stopForAbort(scope.signal);
      if (capture) this.host.record(session, "snapshot", "Agent inspected this page");
      return { ok: true, text, state: this.host.agentState(session) };
    } finally {
      if (capture) {
        try {
          await this.#resumeAgentPage(session, tab);
        } finally {
          this.host.captureLocked.delete(contents);
        }
      }
    }
  }

  async #agentLoad(
    contents: PreviewContents,
    url: string,
    scope: AgentOperationScope,
    validate?: BrowserApprovalGuard,
  ): Promise<boolean> {
    await this.#ensureSecurityDebugger(contents, scope);
    stopForAbort(scope.signal);
    validate?.();
    const waitMs = Math.max(1_000, scope.remaining() - NAVIGATION_REPORT_RESERVE_MS);
    const previousUrl = contents.getURL();
    scope.inputSent = true;
    return await new Promise<boolean>((resolve, reject) => {
      let settled = false;
      let committed = false;
      const finish = (action: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        contents.removeListener("destroyed", onDestroyed);
        contents.removeListener("did-stop-loading", onStopped);
        contents.removeListener("did-navigate", onCommitted);
        scope.signal.removeEventListener("abort", onAbort);
        action();
      };
      const onStopped = (): void => finish(() => resolve(true));
      const onCommitted = (): void => { committed = true; };
      const onAbort = (): void => finish(() => {
        if (!contents.isDestroyed() && !(scope.interrupted && committed)) contents.stop();
        reject(new Error("browser-action-cancelled"));
      });
      const onDestroyed = (): void => finish(() => reject(
        new Error("The active Browser tab was closed during navigation."),
      ));
      const timer = setTimeout(() => finish(() => resolve(false)), waitMs);
      timer.unref();
      contents.once("destroyed", onDestroyed);
      contents.on("did-navigate", onCommitted);
      scope.signal.addEventListener("abort", onAbort, { once: true });
      contents.loadURL(url).then(() => {
        if (contents.isDestroyed()) return;
        committed = true;
        settleAgentPageDebuggerBootstrap(contents);
        if (!contents.isLoading()) finish(() => resolve(true));
        else if (!settled) contents.once("did-stop-loading", onStopped);
      }, (error: unknown) => {
        if (error instanceof Error && /\bERR_ABORTED\b/u.test(error.message)) {
          finish(() => {
            if (contents.isDestroyed() || contents.isLoading() || contents.getURL() !== previousUrl) {
              resolve(false);
            } else {
              reject(new AgentBrowserRefusal(failure("unavailable", CANCELLED_NAVIGATION_MESSAGE)));
            }
          });
          return;
        }
        if (!settled) this.host.recordOperationFailure?.({ phase: "page-load", category: "failed" });
        finish(() => reject(new AgentBrowserRefusal(
          failure("unavailable", navigationFailureMessage(error)),
        )));
      });
    });
  }

  async #ensureSecurityDebugger(
    contents: PreviewContents,
    scope?: AgentOperationScope,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.rendererOperation(
      contents,
      () => ensureAgentFileChooserBlock(contents),
      { scope, signal, phase: "security-setup", cancel: () => resetAgentFileChooserBlock(contents) },
    );
  }

  async #prepareAgentPage(
    contents: PreviewContents,
    scope: AgentOperationScope,
  ): Promise<void> {
    if (contents.isCrashed()) {
      throw new AgentBrowserRefusal(failure("unavailable", CRASHED_PAGE_MESSAGE));
    }
    await this.#ensureSecurityDebugger(contents, scope);
    await this.rendererOperation(
      contents,
      () => restoreAgentPageEmulation(contents),
      { scope, phase: "page-viewport", cancel: () => resetAgentFileChooserBlock(contents) },
    );
    await this.rendererOperation(
      contents,
      () => installAgentPagePrivacyGuard(contents),
      { scope, phase: "privacy-guard" },
    );
  }

  async #resumeAgentPage(session: Session, tab: PreviewTab): Promise<void> {
    const contents = tab.view.webContents;
    if (contents.isDestroyed()) return;
    await this.rendererOperation(
      contents,
      () => setAgentPageFrozen(contents, false),
      { phase: "page-resume" },
    );
    const bounds = session.bounds;
    if (
      contents.isDestroyed()
      || session.tabs.get(tab.id) !== tab
      || session.activeTabId !== tab.id
      || !session.displayed
      || !bounds
      || bounds.width <= 0
      || bounds.height <= 0
      || !tab.view.getVisible()
    ) return;
    tab.view.setVisible(false);
    tab.view.setVisible(true);
  }

  async #sendInputAndWait(
    contents: PreviewContents,
    dispatch: () => void | Promise<void>,
    scope: AgentOperationScope,
    expected: AgentInputExpectation = {},
    dialog?: PreviewAgentDialogAnswer,
  ): Promise<Awaited<ReturnType<typeof agentPageInputRefusal>>> {
    stopForAbort(scope.signal);
    const chooserGeneration = await this.rendererOperation(
      contents,
      () => beginAgentFileChooserBlock(contents),
      { scope, phase: "input-guard", lateSuccess: (generation) => { void releaseAgentFileChooserBlock(contents, generation).catch(() => undefined); } },
    );
    try {
      await this.rendererOperation(
        contents,
        () => setAgentPageInputGuard(contents, true, expected.pressRef, expected.drag === true, expected.dropRef),
        { scope, phase: "input-guard" },
      );
      beginAgentPageInputRefusalCapture(contents);
      await settleAgentPageInput(contents, dispatch, scope.signal);
      const isolated = await this.rendererOperation(contents, () => agentPageInputRefusal(contents), { scope, phase: "input-guard" });
      return capturedAgentPageInputRefusal(contents) ?? isolated;
    } finally {
      if (!contents.isDestroyed()) {
        if (dialog === "accept") {
          await this.rendererOperation(contents, () => armAgentPageDialogs(contents, "dismiss"), { phase: "page-dialogs" })
            .catch(() => undefined);
        }
        await this.rendererOperation(
          contents,
          () => setAgentPageInputGuard(contents, false),
          { phase: "input-guard" },
        ).catch(() => undefined);
        void releaseAgentFileChooserBlock(contents, chooserGeneration).catch(() => undefined);
      }
      endAgentPageInputRefusalCapture(contents);
    }
  }

  async ensureSecurityDebugger(contents: PreviewContents, scope: AgentOperationScope): Promise<void> {
    await this.#ensureSecurityDebugger(contents, scope);
  }

  activeTab(session: Session): PreviewTab {
    return this.host.active(session);
  }

  agentState(session: Session): AgentBrowserState {
    return this.host.agentState(session);
  }

  recordActivity(session: Session, action: AgentBrowserActivity["action"], label: string, point: { x: number; y: number }): void {
    this.host.record(session, action, label, point);
  }

  async prepareInput(contents: PreviewContents, scope: AgentOperationScope): Promise<void> {
    await this.#prepareAgentPage(contents, scope);
  }

  async locateInView(contents: PreviewContents, ref: string, scope: AgentOperationScope): Promise<PreviewAgentTarget> {
    return await this.#locateInView(contents, ref, scope);
  }

  async pointMap(session: Session, contents: PreviewContents, scope: AgentOperationScope): Promise<AgentPagePointMap> {
    return await this.#pointMap(session, contents, scope);
  }

  async deliverInput(
    contents: PreviewContents,
    dispatch: () => Promise<void>,
    scope: AgentOperationScope,
    expected?: AgentInputExpectation,
  ): Promise<Awaited<ReturnType<typeof agentPageInputRefusal>>> {
    return await this.#sendInputAndWait(contents, dispatch, scope, expected);
  }
}
