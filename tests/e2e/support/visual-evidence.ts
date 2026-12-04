import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { join, resolve } from "node:path";

import type { ColorThemeId } from "../../../src/shared/contracts";
import { createAppFixture, type AppFixture } from "./app-fixture";
import { updateSettingsInPlace } from "./appearance";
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
  type VisualChat,
  type VisualSeed,
} from "./visual-evidence-fixture";

export const evidenceDirectory = process.env.INERTIA_VISUAL_EVIDENCE_DIR
  ? resolve(process.env.INERTIA_VISUAL_EVIDENCE_DIR)
  : null;

export const selectedSurfaces = new Set((process.env.INERTIA_VISUAL_EVIDENCE_SURFACES ?? "")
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

export function surfacesSelected(names: readonly string[]): boolean {
  return selectedSurfaces.size === 0 || names.some((name) => selectedSurfaces.has(name));
}

export interface VisualEvidence {
  app: AppFixture;
  page: Page;
  seed: VisualSeed;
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
  if (!active) throw new Error("The visual evidence app is not running.");
  return active.page;
}

export async function launchVisualEvidence(options: {
  name: string;
  additionalEnvironment?: Record<string, string>;
  seedHistory?: (input: SeedInput) => void;
  seedLive?: (input: SeedInput) => void;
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
  const seedInput = {
    testDirectory: app.testDirectory,
    workspaceDirectory: app.workspaceDirectory,
    conversations: history.conversations,
  };
  const live = seedVisualLiveTurns(seedInput);
  options.seedLive?.(seedInput);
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
  await app.page.emulateMedia({ reducedMotion: "reduce" });
  await app.page.clock.setFixedTime(VISUAL_FIXED_NOW);
  await app.page.reload();
  await expect(composerInput()).toBeVisible();
  await expect(heading(VISUAL_TITLES.finished)).toBeVisible();
  await publishLiveRequests();
  await closeWorkspaceTools(app.page);
  if (colors.startsWith("#")) {
    const [color, muted] = colors.split(":");
    await updateSettingsInPlace(app, { lightCustomColor: color, darkCustomColor: color, mutedCustomColors: muted === "muted" });
  } else if (colors) {
    const family = colors as ColorThemeId;
    await updateSettingsInPlace(app, { lightColorTheme: family, darkColorTheme: family });
  }
  return active;
}

export async function closeVisualEvidence(): Promise<void> {
  const app = launchedApp;
  launchedApp = null;
  active = null;
  await app?.close();
}

export async function attachVisualFailure(testInfo: TestInfo, name = "visual-evidence-failure"): Promise<void> {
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

export async function settle(): Promise<void> {
  await page().evaluate(() => document.fonts.ready.then(() => undefined));
  await settledSample();
  await page().waitForTimeout(300);
  await settledSample();
}

async function settledSample(): Promise<void> {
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
    accept: ({ text, moving, rawModelChip }) => moving === "" && !rawModelChip && !TRANSIENT_TEXT.test(text),
    timeout: 30_000,
  });
}

export interface CaptureOptions {
  keepFocus?: boolean;
  pointer?: { x: number; y: number };
  quick?: boolean;
  ready?: () => Promise<boolean>;
}

export async function capture(surface: string, theme: Theme, size: Size, options: CaptureOptions = {}): Promise<boolean> {
  if (!evidenceDirectory) throw new Error("Set INERTIA_VISUAL_EVIDENCE_DIR to capture the visual evidence set.");
  const name = `${surface}-${theme}-${size.width}x${size.height}`;
  if (captured.has(name)) throw new Error(`${name} was captured twice.`);
  const pointer = options.pointer ?? { x: Math.min(size.width, WINDOW.width) - 1, y: 0 };
  await page().mouse.move(pointer.x, pointer.y);
  if (options.quick) {
    if (!options.keepFocus) await page().evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await settledSample();
  } else {
    await settle();
    for (let attempt = 0; attempt < 5 && await keepPinnedEdge(); attempt += 1) await settle();
    if (!options.keepFocus) {
      await expect.poll(() => page().evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        return document.activeElement === document.body;
      })).toBe(true);
      await settle();
      await page().evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await settledSample();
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

export async function expandWorkingShelf(): Promise<void> {
  const toggle = page().locator(".sidebar-working-shelf").getByRole("button", { name: /^Working \d+$/u });
  if (await toggle.count() && await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
}

export async function openConversation(title: string): Promise<void> {
  if (!await heading(title).isVisible().catch(() => false)) {
    await expandWorkingShelf();
    await sidebarRowTitled(title).click();
    await expect(heading(title)).toBeVisible();
  }
  await expect(composerInput()).toBeVisible();
}

export async function openChat(chat: VisualChat): Promise<void> {
  await openConversation(VISUAL_TITLES[chat]);
}

export function releaseTranscriptEdge(): void {
  pinnedEdge = null;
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

export async function publishLiveRequests(): Promise<void> {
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

export async function settingsSettled(): Promise<void> {
  const content = page().locator(".settings-content");
  await expect(content).toBeVisible();
  await expect(content.locator("[aria-busy='true']")).toHaveCount(0);
  await expect(content).not.toContainText(/Loading .*…/u);
  await content.evaluate((element) => { element.scrollTop = 0; });
}
