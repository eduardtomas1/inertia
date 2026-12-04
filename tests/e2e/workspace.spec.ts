// @inertia-e2e-resource primary-display
import { expect, test } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { capturePageWebSockets, refreshCapturedRuntimeSnapshot } from "./support/browser-websocket-fixture";

import {
  MAC_BRAND_MIN_CLEAR_GAP,
  MAC_BRAND_SAFE_INSET,
  MAC_TRAFFIC_LIGHT_CLUSTER_WIDTH,
  MAC_TRAFFIC_LIGHT_POSITION,
} from "../../src/shared/window-chrome";
import {
  createAppFixture,
  type AppFixture,
} from "./support/app-fixture";

const execFileAsync = promisify(execFile);

let app!: AppFixture;
let page!: AppFixture["page"];
let rendererErrors!: AppFixture["rendererErrors"];
let resizeWindow!: AppFixture["resizeWindow"];

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "workspace-shell",
    initialState: "conversation",
    windowDisplay: "primary",
  });
  page = app.page;
  await capturePageWebSockets(page);
  await page.reload();
  await page.locator('.app-shell[data-connection-status="online"]').waitFor();
  await page.getByRole("textbox", { name: "Message" }).first().waitFor();
  rendererErrors = app.rendererErrors;
  resizeWindow = app.resizeWindow;
});

test.afterAll(async () => {
  await app.close();
});

test("filters Work by project and manages chat history", async () => {
  await resizeWindow(1440, 920);
  await page.getByRole("button", { name: "New chat", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "New chat", level: 1 })).toBeVisible();

  const sidebar = page.getByRole("complementary", { name: "Project navigation", exact: true });
  await sidebar.getByRole("button", { name: "Filter work by project" }).click();
  await page.getByRole("dialog", { name: "Choose project filter" }).getByRole("button", { name: "Project actions for Inertia" }).first().click();
  const projectMenu = sidebar.getByRole("menu", { name: "Project actions for Inertia" });
  await expect(projectMenu.getByRole("menuitem", { name: "Open folder" })).toBeVisible();
  await expect(projectMenu.getByRole("menuitem", { name: "New chat in Inertia" })).toBeVisible();
  await expect(projectMenu.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(projectMenu.getByRole("group", { name: "Grouping behavior" })).toBeVisible();
  await sidebar.getByRole("searchbox", {
    name: "Search projects and conversations",
  }).click();
  await expect(projectMenu).toHaveCount(0);
  await sidebar.getByRole("button", { name: "Filter work by project" }).click();
  await page.getByRole("dialog", { name: "Choose project filter" }).getByRole("button", { name: "Project actions for Inertia" }).first().click();
  await projectMenu.getByRole("menuitemradio", { name: "Keep separate", exact: true }).click();

  const branchName = (await execFileAsync("git", ["branch", "--show-current"], {
    cwd: app.workspaceDirectory,
  })).stdout.trim();
  if (!branchName) {
    throw new Error("Current Git branch is unavailable");
  }
  const newChatAccessibleName = `New chat, Codex, Inertia, Branch ${branchName}, Idle`;

  await expect(sidebar).toHaveClass(/sidebar-mode-activity/u);
  await expect(sidebar.getByRole("list", { name: "Work", exact: true })).toBeVisible();
  const activityCard = sidebar.locator(".activity-thread.is-active");
  const threadCard = activityCard.getByRole("button", {
    name: newChatAccessibleName,
  });
  await expect(threadCard).toBeVisible();
  const trailing = activityCard.locator(".activity-thread-trailing");
  await expect(trailing.locator("time")).toBeVisible();
  const trailingBox = await trailing.boundingBox();
  await activityCard.hover();
  await expect(trailing).toHaveCSS("opacity", "0");
  expect(await trailing.boundingBox()).toEqual(trailingBox);
  await expect(activityCard.getByRole("button", { name: "Thread actions for New chat" })).toHaveCount(0);
  const inlineActions = activityCard.locator(".thread-inline-actions");
  await expect(inlineActions).toBeVisible();
  await expect(inlineActions.getByRole("button", { name: "Settle New chat" })).toHaveText("Settle");
  await expect(inlineActions.getByRole("button", { name: "Snooze New chat" })).toBeVisible();

  const firstNavigationItem = sidebar.locator("[data-sidebar-nav]").first();
  await firstNavigationItem.focus();
  await firstNavigationItem.press("ArrowDown");
  expect(await firstNavigationItem.evaluate((item) => document.activeElement !== item)).toBe(true);

  await threadCard.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Settle thread" }).click();
  const doneToggle = sidebar.getByRole("button", { name: "Settled 1" });
  await expect(doneToggle).toHaveAttribute("aria-expanded", "false");
  await doneToggle.click();
  const doneCard = sidebar.locator('.activity-thread[data-work-section="done"].is-active');
  await expect(doneCard.getByRole("button", {
    name: newChatAccessibleName,
  })).toBeVisible();
  await doneCard.getByRole("button", { name: newChatAccessibleName }).press("Shift+F10");
  await page.getByRole("menuitem", { name: "Reopen thread" }).click();
  await expect(sidebar.locator('.activity-thread[data-work-section="recent"].is-active').getByRole("button", {
    name: newChatAccessibleName,
  })).toBeVisible();

  await expect(sidebar.getByRole("button", { name: "Projects", exact: true })).toHaveCount(0);
  expect(rendererErrors).toEqual([]);
});

test("collapses composer settings without displacing send and right-aligns user turns", async () => {
  await resizeWindow(900, 600);
  const composer = page.locator(".composer");
  const more = page.getByRole("button", { name: "More composer options" });
  const send = page.getByRole("button", { name: "Send message" });
  const modelTrigger = page.getByRole("button", { name: /^Choose model\./u });
  await expect(send).toBeVisible();
  await expect(modelTrigger).toBeVisible();

  const bounds = await composer.boundingBox();
  const sendBounds = await send.boundingBox();
  expect(bounds).not.toBeNull();
  expect(sendBounds).not.toBeNull();
  expect((sendBounds?.x ?? 0) + (sendBounds?.width ?? 0)).toBeLessThanOrEqual((bounds?.x ?? 0) + (bounds?.width ?? 0));

  await modelTrigger.click();
  const modelChooser = page.getByRole("dialog", { name: "Choose model" });
  await expect(modelChooser).toBeVisible();
  const chooserBounds = await modelChooser.boundingBox();
  expect(chooserBounds).not.toBeNull();
  expect(chooserBounds?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((chooserBounds?.x ?? 0) + (chooserBounds?.width ?? 0))
    .toBeLessThanOrEqual(900);
  await page.keyboard.press("Escape");

  await composer.evaluate((element) => {
    element.style.maxWidth = "340px";
  });
  await expect(page.locator('.composer-primary-rail [data-composer-fold="reasoning"]')).toHaveAttribute("data-folded", "true");
  const strip = page.getByRole("group", { name: "Run context" });
  await expect(strip.getByRole("button", { name: /^Choose work mode\./u })).toBeVisible();
  await expect(strip.getByRole("button", { name: /^Choose project access\./u })).toBeVisible();
  await expect.poll(() => strip.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await expect(more).toBeVisible();
  const narrowSendBounds = await send.boundingBox();
  const narrowBounds = await composer.boundingBox();
  expect((narrowSendBounds?.x ?? 0) + (narrowSendBounds?.width ?? 0))
    .toBeLessThanOrEqual((narrowBounds?.x ?? 0) + (narrowBounds?.width ?? 0));
  await more.click();
  const compactOptions = page.getByRole("menu", { name: "More composer options" });
  await expect(compactOptions.getByRole("menuitem", { name: /^Backend\b/ })).toHaveCount(0);
  await expect(compactOptions.getByRole("menuitem", { name: /^Model\b/ })).toHaveCount(0);
  await expect(compactOptions.getByRole("menuitem", { name: /^(Mode|Access)\b/u })).toHaveCount(0);
  const reasoningItem = compactOptions.getByRole("menuitem", { name: /^Reasoning\b/ });
  await expect(reasoningItem).toBeVisible();
  await reasoningItem.hover();
  const reasoningOptions = page.getByRole("menu", { name: "Reasoning options" });
  await expect(reasoningOptions).toHaveCount(0);
  await reasoningItem.click();
  await expect(reasoningOptions).toBeVisible();
  await expect(reasoningOptions.getByRole("menuitemradio").first()).toBeFocused();
  await reasoningOptions.getByRole("button", { name: "Back to composer options" }).click();
  await expect(compactOptions).toBeVisible();
  await expect(reasoningItem).toBeFocused();
  await page.keyboard.press("Escape");
  await composer.evaluate((element) => {
    element.style.removeProperty("max-width");
  });

  const userAlignmentGap = await page.evaluate(() => {
    const timeline = document.querySelector(".response-timeline");
    if (!timeline) throw new Error("Response timeline is unavailable");
    const turn = document.createElement("section");
    turn.className = "response-turn";
    const message = document.createElement("article");
    message.className = "message is-user";
    message.innerHTML = '<div class="message-meta"><span>You</span></div><div class="message-body">Alignment probe</div>';
    turn.append(message);
    timeline.append(turn);
    const turnBounds = turn.getBoundingClientRect();
    const messageBounds = message.getBoundingClientRect();
    turn.remove();
    return Math.abs(turnBounds.right - messageBounds.right);
  });
  expect(userAlignmentGap).toBeLessThanOrEqual(1);
  await resizeWindow(1440, 920);
  expect(rendererErrors).toEqual([]);
});

test("contains commit dialog focus and restores its trigger", async () => {
  await resizeWindow(1440, 920);
  const trigger = page.getByRole("button", { name: "Commit", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Commit changes" });
  const message = dialog.getByRole("textbox", { name: "Commit message" });
  await expect(message).toBeFocused();

  const close = dialog.getByRole("button", { name: "Close commit dialog" });
  await close.focus();
  await close.press("Shift+Tab");
  await expect(message).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(rendererErrors).toEqual([]);
});

test("keeps the macOS brand in the native titlebar row and starts a new chat", async ({ browserName: _browserName }, testInfo) => {
  await resizeWindow(1440, 920);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const shell = page.locator(".app-shell");
  const brand = page.getByRole("button", { name: "Start a new chat" });
  await expect(shell).toHaveClass(new RegExp(`platform-${process.platform}`));

  const aurora = page.locator(".sidebar-aurora");
  await expect(aurora).toHaveAttribute("aria-hidden", "true");
  expect(await page.evaluate(() => {
    const sidebar = document.querySelector("aside.sidebar")!.getBoundingClientRect();
    const layer = document.querySelector(".sidebar-aurora")!;
    const bounds = layer.getBoundingClientRect();
    const lockup = document.querySelector(".brand-lockup")!.getBoundingClientRect();
    const hit = document.elementFromPoint(lockup.left + lockup.width / 2, lockup.top + lockup.height / 2);
    return {
      left: bounds.left - sidebar.left, top: bounds.top - sidebar.top, width: bounds.width - sidebar.width,
      pointerEvents: getComputedStyle(layer).pointerEvents, brandOnTop: Boolean(hit?.closest(".brand-lockup")),
    };
  })).toEqual({ left: 0, top: 0, width: 0, pointerEvents: "none", brandOnTop: true });
  const auroraTimes = () => aurora.evaluate((element) =>
    element.getAnimations({ subtree: true })
      .filter((animation) => animation instanceof CSSAnimation && /^sidebar-(?:aurora|sky|star)-/u.test(animation.animationName))
      .map((animation) => Number(animation.currentTime)));
  const visibleStars = await aurora.evaluate((element) =>
    [...element.querySelectorAll(".sidebar-star")].filter((star) => getComputedStyle(star).display !== "none").length);
  expect(visibleStars).toBeGreaterThan(0);
  const initialAuroraTimes = await auroraTimes();
  expect(initialAuroraTimes).toHaveLength(5 + visibleStars);
  await expect.poll(async () => Math.min(...(await auroraTimes()).map((time, index) => time - initialAuroraTimes[index]!)))
    .toBeGreaterThan(500);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(async () => (await auroraTimes()).length).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });

  if (process.platform === "darwin") {
    const geometry = await page.evaluate(() => {
      const row = document.querySelector(".sidebar-brand")?.getBoundingClientRect();
      const shell = document.querySelector(".app-shell");
      const lockup = document.querySelector(".brand-lockup");
      const logo = document.querySelector(".brand-logo");
      const markStyles = logo ? getComputedStyle(logo) : null;
      const lockupStyles = lockup ? getComputedStyle(lockup) : null;
      const logoStyles = logo ? getComputedStyle(logo) : null;
      const lockupBounds = lockup?.getBoundingClientRect();
      return row && shell && lockupBounds && markStyles && lockupStyles && logoStyles ? {
        row: { top: row.top, height: row.height },
        markLeft: lockupBounds.left + Number.parseFloat(lockupStyles.paddingLeft),
        safeInset: Number.parseFloat(getComputedStyle(shell).getPropertyValue(
          "--mac-titlebar-brand-safe-inset",
        )),
        mark: { width: markStyles.width, height: markStyles.height, maskImage: markStyles.maskImage },
        logoDisplay: logoStyles.display,
      } : null;
    });
    expect(geometry).not.toBeNull();
    expect(geometry?.row.top).toBeCloseTo(12, 0);
    expect(geometry?.row.height).toBeLessThanOrEqual(30);
    expect(geometry?.mark.width).toBe("26px");
    expect(geometry?.mark.height).toBe("26px");
    expect(geometry?.mark.maskImage).toContain("inertia-logo.svg");
    expect(geometry?.logoDisplay).toBe("block");
    expect(geometry?.safeInset).toBe(MAC_BRAND_SAFE_INSET);
    expect(geometry?.markLeft).toBeGreaterThanOrEqual(MAC_BRAND_SAFE_INSET);
    const trafficLightClusterRight = MAC_TRAFFIC_LIGHT_POSITION.x + MAC_TRAFFIC_LIGHT_CLUSTER_WIDTH;
    expect((geometry?.markLeft ?? 0) - trafficLightClusterRight).toBeGreaterThanOrEqual(MAC_BRAND_MIN_CLEAR_GAP);
    await page.screenshot({ path: testInfo.outputPath("v004-brand-wide.png") });

    try {
      await resizeWindow(760, 640);
      await page.getByRole("button", { name: "Toggle project navigation" }).click();
      await expect(page.getByRole("complementary", { name: "Project navigation", exact: true })).toBeVisible();
      await expect.poll(async () => {
        const compactMarkLeft = await page.locator(".brand-lockup").evaluate((lockup) => {
          const bounds = lockup.getBoundingClientRect();
          return bounds.left + Number.parseFloat(getComputedStyle(lockup).paddingLeft);
        });
        return compactMarkLeft - trafficLightClusterRight;
      }).toBeGreaterThanOrEqual(MAC_BRAND_MIN_CLEAR_GAP);
      await page.screenshot({ path: testInfo.outputPath("v004-brand-compact.png") });
    } finally {
      const closeNavigation = page.getByRole("button", { name: "Close navigation" }).last();
      if (await closeNavigation.isVisible().catch(() => false)) await closeNavigation.click();
      await resizeWindow(1440, 920);
    }
  }

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("button", { name: "Appearance", exact: true }))
    .toHaveAttribute("aria-current", "page");
  await brand.click();
  await expect(page.getByRole("heading", {
    name: /^What should we build in .+\?$/u,
  })).toBeVisible();
  // A background snapshot refresh must not dismiss the newly opened draft.
  await refreshCapturedRuntimeSnapshot(page);
  const composer = page.getByLabel("Message composer");
  await expect(composer.getByRole("button", { name: "Project", exact: true })).toHaveCount(0);
  const projectPicker = page.getByRole("heading", { name: /^What should we build in .+\?$/u })
    .getByRole("button", { name: /^Switch project, /u });
  await projectPicker.click();
  const projectSearch = page.getByRole("dialog", { name: "Choose project" });
  await expect(projectSearch.getByRole("combobox", { name: "Search projects" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(projectPicker).toBeFocused();
  await expect(composer.getByRole("textbox", { name: "Message" })).toBeVisible();
  expect(rendererErrors).toEqual([]);
});
