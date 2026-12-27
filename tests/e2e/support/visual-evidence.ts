import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { ColorThemeId } from "../../../src/shared/contracts";
import { createAppFixture, type AppFixture } from "./app-fixture";
import { setAppearanceInPlace, updateSettingsInPlace } from "./appearance";
import { capturePageWebSockets, publishCapturedWebSocketEvent } from "./browser-websocket-fixture";
import { waitForStableSample } from "./stable-sample";
import { closeWorkspaceTools, ensureWorkspaceTools, selectWorkspaceTool } from "./workspace-tools";
import {
  prepareVisualWorkspaces,
  seedVisualHistory,
  seedVisualLiveTurns,
  VISUAL_FIXED_NOW,
  VISUAL_TITLES,
  visualClaudeAuthSource,
  visualCodexAppServerSource,
  type LiveSeed,
  type VisualChat,
  type VisualSeed,
} from "./visual-evidence-fixture";

const evidenceDirectory = process.env.INERTIA_VISUAL_EVIDENCE_DIR
  ? resolve(process.env.INERTIA_VISUAL_EVIDENCE_DIR)
  : null;
const recordingsDirectory = process.env.INERTIA_VISUAL_EVIDENCE_RECORDINGS_DIR
  ? resolve(process.env.INERTIA_VISUAL_EVIDENCE_RECORDINGS_DIR)
  : null;
const baseline = process.env.INERTIA_VISUAL_EVIDENCE_BASELINE === "1";
const buildVersion = (JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version: string }).version;

const selectedSurfaces = new Set((process.env.INERTIA_VISUAL_EVIDENCE_SURFACES ?? "")
  .split(",").map((name) => name.trim()).filter(Boolean));
export const WINDOW = { width: 1440, height: 860 } as const;
const ALL_THEMES = ["light", "dark"] as const;
export type Theme = (typeof ALL_THEMES)[number];
const selectedThemes = new Set((process.env.INERTIA_VISUAL_EVIDENCE_APPEARANCES ?? "")
  .split(",").map((name) => name.trim()).filter(Boolean));
export const THEMES = ALL_THEMES.filter((theme) => selectedThemes.size === 0 || selectedThemes.has(theme));
const colors = process.env.INERTIA_VISUAL_EVIDENCE_COLORS ?? "";
export interface Size { width: number; height: number }
export const WIDE: Size = { width: 1440, height: 920 };
export const EXTRA_SIZES: readonly Size[] = [{ width: 760, height: 600 }, { width: 1920, height: 1200 }];

const ABSENT_ANNOTATION = "visual-evidence-absent";
const SURFACE_TIMEOUT_MS = 180_000;
const ACTION_TIMEOUT_MS = 15_000;
const FLOW_TIMEOUT_MS = 120_000;
const FLOW_BEAT_MS = 900;
const FLOW_ACTION_MS = 700;
const FLOW_GLIDE_MS = 16;

export interface VisualEvidence {
  app: AppFixture;
  page: Page;
  seed: VisualSeed;
}

export interface Surface {
  name: string;
  sizes?: "wide" | "all";
  since?: string;
  breaksTheApp?: boolean;
  run: (theme: Theme, size: Size) => Promise<void>;
}

export interface Flow {
  name: string;
  since?: string;
  themes: readonly Theme[];
  prepare?: () => Promise<void>;
  run: () => Promise<void>;
}

interface EvidenceApp {
  launch: () => Promise<VisualEvidence>;
  close?: () => Promise<void>;
}

function compareVersions(left: string, right: string): number {
  const parts = (version: string): number[] => version.split(".").map(Number);
  const [leftParts, rightParts] = [parts(left), parts(right)];
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

export function buildHas(since: string): boolean {
  return !baseline || compareVersions(buildVersion, since) >= 0;
}

function captureName(surface: string, theme: Theme, size: Size): string {
  return `${surface}-${theme}-${size.width}x${size.height}`;
}

function declare(name: string, since: string | undefined, body: () => Promise<void>): void {
  if (since && !buildHas(since)) test.skip(name, { annotation: { type: ABSENT_ANNOTATION, description: since } }, body);
  else test(name, body);
}

function freshAppPerTest(app: EvidenceApp): void {
  test.beforeEach(async () => {
    await app.launch();
  });
  test.afterEach(async () => {
    const info = test.info();
    if (info.status !== info.expectedStatus) await attachVisualFailure(info);
    await closeVisualEvidence();
    await app.close?.();
  });
}

function running(): VisualEvidence {
  if (!active) throw new Error("The visual evidence app is not running.");
  return active;
}

export function captureSurfaces(options: EvidenceApp & { title: string; surfaces: readonly Surface[] }): void {
  if (!evidenceDirectory) {
    test(options.title, () => {
      test.skip(true, "Set INERTIA_VISUAL_EVIDENCE_DIR to capture the visual evidence set.");
    });
    return;
  }
  const directory = evidenceDirectory;
  test.describe.configure({ mode: "parallel", timeout: SURFACE_TIMEOUT_MS });
  freshAppPerTest(options);
  for (const theme of THEMES) {
    for (const surface of options.surfaces.filter(({ name }) => selectedSurfaces.size === 0 || selectedSurfaces.has(name))) {
      for (const size of surface.sizes === "all" ? [WIDE, ...EXTRA_SIZES] : [WIDE]) {
        const name = captureName(surface.name, theme, size);
        declare(name, surface.since, async () => {
          const { app } = running();
          await mkdir(directory, { recursive: true });
          await setAppearanceInPlace(app, theme);
          await setViewport(size);
          await keepWaitingRows();
          await surface.run(theme, size);
          expect(captured.has(name), `${surface.name} wrote no capture named ${name}.`).toBe(true);
          if (!surface.breaksTheApp) expect(app.rendererErrors).toEqual([]);
        });
      }
    }
  }
}

export function recordFlows(options: EvidenceApp & { title: string; flows: readonly Flow[] }): void {
  if (!recordingsDirectory) {
    test(options.title, () => {
      test.skip(true, "Set INERTIA_VISUAL_EVIDENCE_RECORDINGS_DIR to record the visual evidence flows.");
    });
    return;
  }
  const directory = recordingsDirectory;
  test.describe.configure({ timeout: FLOW_TIMEOUT_MS });
  freshAppPerTest(options);
  for (const flow of options.flows) {
    for (const theme of flow.themes.filter((candidate) => THEMES.includes(candidate))) {
      const name = `${flow.name}-${theme}`;
      declare(name, flow.since, async () => {
        const { app, page: flowPage } = running();
        await mkdir(directory, { recursive: true });
        await setAppearanceInPlace(app, theme);
        await setViewport(WINDOW);
        await flow.prepare?.();
        await flowPage.mouse.move(WINDOW.width / 2, WINDOW.height / 2);
        await showPointerActions(FLOW_ACTION_MS);
        await flowPage.screencast.start({ path: join(directory, `${name}.webm`), size: WINDOW });
        try {
          await beat();
          await flow.run();
          await beat();
        } finally {
          await flowPage.screencast.stop();
        }
        expect(app.rendererErrors).toEqual([]);
      });
    }
  }
}

async function showPointerActions(duration: number): Promise<void> {
  await page().screencast.showActions({ duration, style: { title: "display: none" } });
}

export async function beat(): Promise<void> {
  await page().waitForTimeout(FLOW_BEAT_MS);
}

export async function glide<Result>(steps: () => Promise<Result>): Promise<Result> {
  await showPointerActions(FLOW_GLIDE_MS);
  try {
    return await steps();
  } finally {
    await showPointerActions(FLOW_ACTION_MS);
  }
}

interface SeedInput {
  testDirectory: string;
  workspaceDirectory: string;
  conversations: Record<VisualChat, string>;
}

let launchedApp: AppFixture | null = null;
let active: VisualEvidence | null = null;
const captured = new Set<string>();
let pinnedEdge: "top" | "bottom" | null = null;

function page(): Page {
  return running().page;
}

export async function launchVisualEvidence(options: {
  name: string;
  motion?: boolean;
  additionalEnvironment?: Record<string, string>;
  seedHistory?: (input: SeedInput) => void;
  seedLive?: (live: LiveSeed) => void;
}): Promise<VisualEvidence> {
  let history!: ReturnType<typeof seedVisualHistory>;
  const app = await createAppFixture({
    name: options.name,
    initialState: "conversation",
    codexAppServerSource: visualCodexAppServerSource,
    claudeAuthSource: visualClaudeAuthSource,
    additionalEnvironment: { PROMPT: "$$$S", ...options.additionalEnvironment },
    beforeLaunch: async ({ testDirectory, workspaceDirectory }) => {
      const directories = await prepareVisualWorkspaces({ testDirectory, workspaceDirectory });
      history = seedVisualHistory({ testDirectory, workspaceDirectory, ...directories });
      options.seedHistory?.({ testDirectory, workspaceDirectory, conversations: history.conversations });
    },
  });
  launchedApp = app;
  app.page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  const live = seedVisualLiveTurns({
    testDirectory: app.testDirectory,
    workspaceDirectory: app.workspaceDirectory,
    conversations: history.conversations,
  }, options.seedLive);
  active = {
    app,
    page: app.page,
    seed: {
      conversations: history.conversations,
      turns: { ...live.turns, finished: history.turns.finished },
      approvalRequest: live.approvalRequest,
      inputRequest: live.inputRequest,
    },
  };
  await app.resizeWindow(WINDOW.width, WINDOW.height);
  await capturePageWebSockets(app.page);
  if (options.motion) {
    await app.page.clock.setSystemTime(VISUAL_FIXED_NOW);
  } else {
    await app.page.emulateMedia({ reducedMotion: "reduce" });
    await app.page.clock.setFixedTime(VISUAL_FIXED_NOW);
  }
  await app.page.reload();
  await expect(composerInput()).toBeVisible();
  await expect(heading(VISUAL_TITLES.finished)).toBeVisible();
  await expect(app.page.getByRole("group", { name: "Git actions" }).getByRole("button", { name: "Commit", exact: true })).toBeVisible();
  await publishLiveRequests();
  await closeWorkspaceTools(app.page);
  if (colors.startsWith("#")) {
    const [color, muted] = colors.split(":");
    await updateSettingsInPlace(app, { lightCustomColor: color, darkCustomColor: color, mutedCustomColors: muted === "muted" });
  } else if (colors) {
    const family = colors as ColorThemeId;
    await updateSettingsInPlace(app, { lightColorTheme: family, darkColorTheme: family });
  }
  if (!options.motion) await settledSample();
  return active;
}

async function closeVisualEvidence(): Promise<void> {
  const app = launchedApp;
  launchedApp = null;
  active = null;
  pinnedEdge = null;
  await app?.close();
}

async function attachVisualFailure(testInfo: TestInfo, name = "visual-evidence-failure"): Promise<void> {
  if (!active || active.page.isClosed()) return;
  const path = testInfo.outputPath(`${name}.png`);
  await active.page.screenshot({ path }).catch(() => undefined);
  await testInfo.attach(name, { path, contentType: "image/png" }).catch(() => undefined);
  const snapshot = await active.page.locator("body").ariaSnapshot().catch(() => null);
  if (snapshot) await testInfo.attach(`${name}-aria`, { body: snapshot, contentType: "text/yaml" });
}

export async function setViewport(size: Size): Promise<void> {
  await page().setViewportSize(size);
  await expect.poll(() => page().evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio,
  }))).toEqual({ ...size, scale: 1 });
}

const TRANSIENT_TEXT = /Checking installation and connection|Saved model availability is not current|Checking Git changes…|Loading diff…|Loading…|Starting a local terminal|Detached HEAD|Searching messages…|Preparing review…|Preparing the complete diff/u;

export async function settle(lasting?: RegExp): Promise<void> {
  await page().evaluate(() => document.fonts.ready.then(() => undefined));
  await settledSample(lasting);
  await page().waitForTimeout(300);
  await settledSample(lasting);
}

async function settledSample(lasting?: RegExp): Promise<void> {
  await waitForStableSample(() => page().evaluate(() => new Promise<{
    text: string;
    layout: string;
    moving: string;
    rawModelChip: boolean;
  }>((resolveFrame) => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const layout = [...document.querySelectorAll<HTMLElement>("body, body *")]
        .filter((element) => element.scrollHeight > element.clientHeight + 1)
        .map((element) => `${element.scrollHeight}:${Math.round(element.scrollTop)}`)
        .concat([...document.querySelectorAll<HTMLElement>("[role='dialog'], [role='menu'], [role='listbox'], [role='alert'], [aria-expanded='true']")]
          .map((element) => {
            const box = element.getBoundingClientRect();
            return `${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.width)},${Math.round(box.height)}`;
          }))
        .join("|");
      const moving = document.getAnimations()
        .filter((animation) => animation.playState === "running"
          && animation.timeline === document.timeline
          && animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => (animation as CSSAnimation).animationName
          ?? (animation as CSSTransition).transitionProperty ?? "animation")
        .join(", ");
      const rawModelChip = [...document.querySelectorAll<HTMLElement>(".selected-model-chip")]
        .some((chip) => /^[a-z0-9][a-z0-9.-]*$/u.test((chip.textContent ?? "").trim()));
      resolveFrame({ text: document.body.innerText, layout, moving, rawModelChip });
    }));
  })), {
    accept: ({ text, moving, rawModelChip }) => moving === "" && !rawModelChip
      && !TRANSIENT_TEXT.test(lasting ? text.replace(lasting, "") : text),
    timeout: 30_000,
  });
}

export interface CaptureOptions {
  keepFocus?: boolean;
  lasting?: RegExp;
  pointer?: { x: number; y: number };
  quick?: boolean;
  ready?: () => Promise<boolean>;
}

export async function capture(surface: string, theme: Theme, size: Size, options: CaptureOptions = {}): Promise<boolean> {
  if (!evidenceDirectory) throw new Error("Set INERTIA_VISUAL_EVIDENCE_DIR to capture the visual evidence set.");
  const name = captureName(surface, theme, size);
  if (captured.has(name)) throw new Error(`${name} was captured twice.`);
  const pointer = options.pointer ?? { x: Math.min(size.width, WINDOW.width) - 1, y: 0 };
  await page().mouse.move(pointer.x, pointer.y);
  if (options.quick) {
    if (!options.keepFocus) await page().evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await settledSample(options.lasting);
  } else {
    await settle(options.lasting);
    for (let attempt = 0; attempt < 5 && await keepPinnedEdge(); attempt += 1) await settle(options.lasting);
    if (!options.keepFocus) {
      await expect.poll(() => page().evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        return document.activeElement === document.body;
      })).toBe(true);
      await settle(options.lasting);
      await page().evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await settledSample(options.lasting);
    }
  }
  if (options.ready && !await options.ready()) return false;
  await page().screenshot({
    path: join(evidenceDirectory, `${name}.png`),
    animations: "disabled",
    caret: "hide",
  });
  captured.add(name);
  return true;
}

export function heading(title: string): Locator {
  return page().getByRole("heading", { name: title, level: 1 });
}

export function transcript(): Locator {
  return page().getByLabel("Thread transcript", { exact: true });
}

export function composerInput(): Locator {
  return page().getByRole("textbox", { name: "Message" });
}

export function sidebar(): Locator {
  return page().getByRole("complementary", { name: "Project navigation", exact: true });
}

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function sidebarRowTitled(title: string): Locator {
  return sidebar()
    .getByRole("list", { name: /^Work(?:ing)?$/u })
    .getByRole("button", { name: new RegExp(`^${escapePattern(title)}, `, "u") });
}

export function sidebarRow(chat: VisualChat): Locator {
  return sidebarRowTitled(VISUAL_TITLES[chat]);
}

export const SIDEBAR_SINCE = "0.0.97";

export type SidebarSection = "needs-you" | "idle" | "working" | "snoozed" | "done";

export function sidebarSectionRows(section: SidebarSection): Locator {
  return sidebar().locator(`.activity-thread[data-work-section="${section}"]`);
}

export function workingRows(): Locator {
  return buildHas(SIDEBAR_SINCE) ? sidebarSectionRows("working") : page().locator(".sidebar-working-shelf .activity-thread");
}

function sidebarFold(name: "Working" | "Earlier" | "Snoozed" | "Settled"): Locator {
  return sidebar().getByRole("button", { name: new RegExp(`^${name}\\s*\\d+$`, "u") });
}

export async function setDisclosure(toggle: Locator, expanded: boolean): Promise<void> {
  if (await toggle.getAttribute("aria-expanded") !== String(expanded)) await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", String(expanded));
}

export interface SidebarFolds {
  working?: boolean;
  snoozed?: boolean;
  settled?: boolean;
}

export async function arrangeSidebar({ working = false, snoozed = false, settled = false }: SidebarFolds = {}): Promise<void> {
  for (const [name, expanded] of [["Working", working], ["Earlier", true], ["Snoozed", snoozed], ["Settled", settled]] as const) {
    const fold = sidebarFold(name);
    if (await fold.count()) await setDisclosure(fold, expanded);
  }
  await sidebar().locator(".project-list").evaluate((list) => { list.scrollTop = 0; });
}

async function keepWaitingRows(): Promise<void> {
  if (!buildHas(SIDEBAR_SINCE)) return;
  const silent = sidebar()
    .locator(".activity-thread:is(.status-approval, .status-input):not(:has([data-waiting-on]))")
    .filter({ hasText: new RegExp(`${escapePattern(VISUAL_TITLES.approval)}|${escapePattern(VISUAL_TITLES.question)}`, "u") });
  if (await silent.count() === 0) return;
  await publishLiveRequests();
  await expect(silent).toHaveCount(0);
}

export async function openConversation(title: string): Promise<void> {
  if (!await heading(title).isVisible().catch(() => false)) {
    const viewport = page().viewportSize();
    const narrow = viewport !== null && !await sidebar().isVisible();
    if (narrow) await setViewport(WIDE);
    const shelf = sidebarFold("Working");
    const folded = await shelf.count() > 0 && await shelf.getAttribute("aria-expanded") === "false";
    if (folded) await setDisclosure(shelf, true);
    await sidebarRowTitled(title).click();
    await expect(heading(title)).toBeVisible();
    if (folded) await setDisclosure(shelf, false);
    if (narrow) await setViewport(viewport);
  }
  await expect(composerInput()).toBeVisible();
  await scrollTranscript("bottom");
}

export async function openChat(chat: VisualChat): Promise<void> {
  await openConversation(VISUAL_TITLES[chat]);
}

export async function scrollTranscript(edge: "top" | "bottom"): Promise<void> {
  pinnedEdge = edge;
  await transcript().evaluate((element, target) => {
    element.scrollTop = target === "top" ? 0 : element.scrollHeight;
  }, edge);
  await page().waitForTimeout(200);
  await transcript().evaluate((element, target) => {
    element.scrollTop = target === "top" ? 0 : element.scrollHeight;
  }, edge);
}

async function keepPinnedEdge(): Promise<boolean> {
  if (!pinnedEdge || await transcript().count() === 0) return false;
  const offEdge = await transcript().evaluate((element, target) => (target === "top"
    ? element.scrollTop
    : element.scrollHeight - element.clientHeight - element.scrollTop) > 1, pinnedEdge);
  if (offEdge) await scrollTranscript(pinnedEdge);
  return offEdge;
}

export async function scrollIntoTranscriptView(target: Locator, block: "start" | "center" | "end" = "center"): Promise<void> {
  pinnedEdge = null;
  await target.evaluate((element, position) => element.scrollIntoView({ block: position }), block);
  await page().waitForTimeout(200);
  await target.evaluate((element, position) => element.scrollIntoView({ block: position }), block);
}

async function publishLiveRequests(): Promise<void> {
  if (!active) throw new Error("The visual evidence app is not running.");
  await publishCapturedWebSocketEvent(page(), { type: "agent.approval.requested", request: active.seed.approvalRequest });
  await publishCapturedWebSocketEvent(page(), { type: "agent.input.requested", request: active.seed.inputRequest });
}

export async function ensureLiveRequest(kind: "approval" | "question"): Promise<void> {
  if (!active) throw new Error("The visual evidence app is not running.");
  const { seed } = active;
  const card = page().locator(`[data-agent-request-state="${kind}"]`);
  await expect(async () => {
    if (await card.count() === 0) {
      await publishCapturedWebSocketEvent(page(), kind === "approval"
        ? { type: "agent.approval.requested", request: seed.approvalRequest }
        : { type: "agent.input.requested", request: seed.inputRequest });
    }
    await expect(card).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

export async function openPanel(name: string): Promise<Locator> {
  const panel = await ensureWorkspaceTools(page());
  await selectWorkspaceTool(panel, name);
  return panel;
}

export async function resetTerminalPrompt(scope: Locator): Promise<void> {
  const rows = scope.locator(".xterm-rows");
  await expect(rows).toContainText(/\S/u, { timeout: 30_000 });
  await expect(rows).not.toContainText("Starting a local terminal", { timeout: 30_000 });
  await scope.locator(".xterm").click();
  const reset = process.platform === "win32" ? ["prompt $$$S", "cls"] : ["PS1='$ '", "clear"];
  for (const command of reset) {
    await page().keyboard.type(command);
    await page().keyboard.press("Enter");
  }
  await expect.poll(() => rows.evaluate((element) => (element.textContent ?? "").trim())).toBe("$");
}

/**
 * Composer popovers record the horizontal placement they chose. Main can
 * leave the model chooser at its unanchored CSS position for one measuring
 * pass; a viewport resize makes the app measure again until the popover sits
 * where its own recorded placement says, reopening the popover when a
 * resize alone does not move it.
 */
export async function waitForDeclaredPlacement(popover: Locator, trigger: Locator, size: Size): Promise<void> {
  await settle();
  const consistent = async (): Promise<boolean> => {
    const placement = await popover.getAttribute("data-popover-horizontal");
    const box = await popover.boundingBox();
    const anchor = await trigger.boundingBox();
    if (!box || !anchor) return false;
    if (placement === "start") return Math.abs(box.x - anchor.x) <= 1;
    if (placement === "end") return Math.abs(box.x + box.width - anchor.x - anchor.width) <= 1;
    return true;
  };
  for (let attempt = 0; attempt < 8 && !await consistent(); attempt += 1) {
    if (attempt % 2 === 0) {
      await setViewport({ width: size.width, height: size.height - 1 });
      await setViewport(size);
    } else {
      await trigger.click();
      await expect(popover).toHaveCount(0);
      await trigger.click();
      await expect(popover).toBeVisible();
    }
    await settle();
  }
  if (!await consistent()) throw new Error("The popover did not settle where its recorded placement says.");
}

function settingsView(): Locator {
  return page().getByRole("main", { name: "Settings" });
}

export async function openSettings(): Promise<void> {
  if (!await settingsView().isVisible().catch(() => false)) {
    await page().getByRole("button", { name: "Settings", exact: true }).click();
  }
  await expect(settingsView()).toBeVisible();
}

export async function openCommandPalette(): Promise<Locator> {
  await expect(page().locator('[role="dialog"][aria-modal="true"]')).toHaveCount(0);
  await page().keyboard.press(process.platform === "darwin" ? "Meta+K" : "Control+K");
  const search = page().getByRole("combobox", { name: "Search commands, projects, chats, and messages" });
  await expect(search).toBeFocused();
  return search;
}

export async function settingsSettled(): Promise<void> {
  const content = page().locator(".settings-content");
  await expect(content).toBeVisible();
  await expect(content.locator("[aria-busy='true']")).toHaveCount(0);
  await expect(content).not.toContainText(/Loading .*…/u);
  await content.evaluate((element) => { element.scrollTop = 0; });
}
