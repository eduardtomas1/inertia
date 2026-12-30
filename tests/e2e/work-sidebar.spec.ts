// @inertia-e2e-resource isolated
import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { createAppFixture } from "./support/app-fixture";
import { updateSettingsInPlace } from "./support/appearance";

const ALIKE_TITLE = "Compare provider answers";
const ALIKE = [
  ["codex", "codex/provider-answers"],
  ["claude", "claude/provider-answers"],
  ["cursor", "cursor/provider-icon"],
  ["kimi", "kimi/acp-bridge"],
  ["opencode", "opencode/offline-assets"],
  ["antigravity", "antigravity/headless-provider"],
  ["grok", "grok/acp-provider"],
  ["pi", "pi/native-provider"],
] as const;

test("keeps two-line Work sidebar geometry", async ({
  browserName: _browserName,
}, testInfo) => {
  const app = await createAppFixture({
    name: "work-sidebar-visual",
    initialState: "conversation",
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const databasePath = join(testDirectory, "data", "inertia.sqlite");
      const store = new RuntimeStore(databasePath, workspaceDirectory, {
        recoverInterruptedRuns: false,
      });
      const seededSnapshot = store.shellSnapshot();
      const project = seededSnapshot.projects[0]!;
      const recent = store.updateConversation(seededSnapshot.conversations[0]!.id, {
        title: "Polish compact Work rows",
        branch: "codex/compact-work-tab",
      });
      const yesterday = store.createConversation(
        project.id,
        "Review provider metadata",
        { providerId: "claude", branch: "main", activate: false },
      );
      for (const [providerId, branch] of ALIKE) {
        store.createConversation(project.id, ALIKE_TITLE, { providerId, branch, activate: false });
      }
      const earlier = store.createConversation(
        project.id,
        "Investigate keyboard focus behavior across the sidebar, the composer and every open workspace panel",
        { branch: "fix/sidebar-focus", activate: false },
      );
      const done = store.createConversation(
        project.id,
        "Remove redundant status filters",
        { branch: "codex/filter-cleanup", activate: false },
      );
      store.settleConversation(done.id, true);
      store.updateSettings({
        providerIdentityLabels: {
          codex: "OpenAI",
          claude: "Anthropic",
          cursor: "Cursor",
          kimi: "Kimi Code",
          opencode: "OpenCode",
          antigravity: "Google",
          grok: "Grok",
        },
      });
      store.selectConversation(recent.id);
      store.close();

      const database = new Database(databasePath);
      const yesterdayAt = new Date();
      yesterdayAt.setDate(yesterdayAt.getDate() - 1);
      const earlierAt = new Date();
      earlierAt.setDate(earlierAt.getDate() - 5);
      database.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?")
        .run(yesterdayAt.toISOString(), yesterday.id);
      database.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?")
        .run(earlierAt.toISOString(), earlier.id);
      database.close();
    },
  });

  try {
    await app.resizeWindow(1100, 760);
    const sidebar = app.page.getByRole("complementary", {
      name: "Project navigation",
      exact: true,
    });
    await expect(sidebar.getByRole("list", { name: "Work", exact: true })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "Projects", exact: true })).toHaveCount(0);
    const row = sidebar.getByRole("button", { name: /^Polish compact Work rows,/u });
    await expect(row).toBeVisible();
    const rowHeight = async (): Promise<number> => (await row.boundingBox())?.height ?? 0;
    const lineHeights = async (): Promise<number[]> => row.evaluate((element) => [
      ".activity-thread-topline",
      ".activity-thread-context",
    ].map((selector) => element.querySelector(selector)?.getBoundingClientRect().height ?? 0));
    const newChat = sidebar.getByRole("button", { name: "New chat", exact: true });
    const addProject = sidebar.getByRole("button", { name: "Add project", exact: true });
    const expectWholeNewChatLabel = async (): Promise<void> => {
      const originalScale = await app.page.evaluate(() => document.documentElement.dataset.interfaceScale ?? "default");
      for (const scale of ["compact", "default", "comfortable", "large", originalScale]) {
        await app.page.evaluate((value) => { document.documentElement.dataset.interfaceScale = value; }, scale);
        await expect.poll(() => newChat.evaluate((element) => {
          const settled = element.getAnimations({ subtree: true }).length === 0;
          const bounds = element.getBoundingClientRect();
          const label = document.createRange();
          label.selectNodeContents(element.querySelector("span")!);
          const text = label.getBoundingClientRect();
          return settled && text.width > 0 && text.left >= bounds.left && text.right <= bounds.right
            && text.top >= bounds.top && text.bottom <= bounds.bottom;
        }), { message: `New chat reads in full at ${scale} scale` }).toBe(true);
      }
    };
    await expect(app.page.getByRole("separator", { name: "Resize project navigation" })).toHaveAttribute("aria-valuenow", "256");
    await expectWholeNewChatLabel();
    await expect(addProject).toBeVisible();
    expect(await rowHeight()).toBeCloseTo(52, 0);
    expect(await lineHeights()).toEqual([20, 16]);
    await expect(row.locator(".activity-thread-time")).toBeVisible();
    await expect(row.locator(".activity-thread-time svg")).toHaveCount(0);
    await expect(row.locator(".activity-thread-context-text")).toBeVisible();
    await expect(row.locator(".activity-thread-branch")).toHaveCount(0);
    const provider = row.locator('.activity-thread-provider [data-provider-id="codex"]');
    await expect(provider).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport({ ratio: 1 });
    const providerBox = await provider.boundingBox();
    const timeBox = await row.locator(".activity-thread-time").boundingBox();
    expect(providerBox!.x + providerBox!.width).toBeCloseTo(timeBox!.x + timeBox!.width, 0);
    await row.hover();
    const actions = row.locator("..").locator(".thread-inline-actions");
    await expect(actions).toBeVisible();
    const actionsBox = await actions.boundingBox();
    const rowBox = await row.boundingBox();
    expect(actionsBox!.x).toBeGreaterThan(rowBox!.x + rowBox!.width / 2);
    await expect(actions.locator(".thread-inline-settle > span")).toBeHidden();
    expect(actionsBox!.x + actionsBox!.width).toBeLessThan(providerBox!.x);
    expect(actionsBox!.y + actionsBox!.height / 2).toBeCloseTo(providerBox!.y + providerBox!.height / 2, 0);
    expect(await provider.boundingBox()).toEqual(providerBox);
    await newChat.hover();
    await expect(sidebar.getByRole("heading", { name: `Idle ${ALIKE.length + 3}`, exact: true })).toBeVisible();
    const alike = sidebar.locator(".activity-thread").filter({ hasText: ALIKE_TITLE });
    await expect(alike).toHaveCount(ALIKE.length);
    for (const [providerId, branch] of ALIKE) {
      const mark = `.activity-thread-provider .provider-brand-icon[data-provider-id="${providerId}"][data-provider-icon-kind="official"]`;
      const alikeRow = alike.filter({ has: app.page.locator(mark) });
      const icon = alikeRow.locator(mark);
      await expect(icon).toBeVisible();
      await expect(alikeRow.locator(".activity-thread-branch")).toHaveText(branch);
      const box = await icon.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeCloseTo(12, 3);
      expect(box!.height).toBeCloseTo(12, 3);
      const imageSize = await icon.locator("img").first().evaluate((image) => ({
        naturalWidth: (image as HTMLImageElement).naturalWidth,
        naturalHeight: (image as HTMLImageElement).naturalHeight,
      }));
      expect(imageSize.naturalWidth).toBeGreaterThan(0);
      expect(imageSize.naturalHeight).toBeGreaterThan(0);
      expect(await icon.locator("img").first().getAttribute("src"))
        .not.toMatch(/^https?:/u);
    }
    await expect(sidebar.locator(
      '.provider-brand-icon[data-provider-id="claude"]',
    ).first()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

    const defaultLightScreenshot = testInfo.outputPath(
      "chat-index-default-light-1100x760.png",
    );
    await app.page.screenshot({
      animations: "disabled",
      path: defaultLightScreenshot,
    });
    await testInfo.attach("chat-index-default-light-1100x760", {
      path: defaultLightScreenshot,
      contentType: "image/png",
    });

    const sidebarHandle = app.page.getByRole("separator", {
      name: "Resize project navigation",
    });
    await sidebarHandle.focus();
    await sidebarHandle.press("Home");
    await expect(sidebarHandle).toHaveAttribute("aria-valuenow", "220");
    expect(await row.evaluate((element) => (
      element.closest(".sidebar")?.getBoundingClientRect().width
    ))).toBe(220);
    await expectWholeNewChatLabel();
    await expect(addProject).toBeVisible();
    expect(await rowHeight()).toBeCloseTo(52, 0);
    expect(await lineHeights()).toEqual([20, 16]);
    expect(await row.locator(".activity-thread-context-text").evaluate((element) => (
      element.scrollWidth <= element.clientWidth
    ))).toBe(true);
    expect(await sidebar.locator(".activity-thread-select").evaluateAll((rows) => rows.every((element) => {
      const bounds = element.getBoundingClientRect();
      const inside = (selector: string): boolean => [...element.querySelectorAll(selector)].every((part) => {
        const box = part.getBoundingClientRect();
        return box.width > 0 && box.left >= bounds.left && box.right <= bounds.right;
      });
      return element.scrollWidth <= element.clientWidth
        && inside(".activity-thread-dot") && inside(".activity-thread-time") && inside(".activity-thread-mark")
        && inside(".activity-thread-provider") && element.querySelectorAll(".activity-thread-provider").length === 1;
    }))).toBe(true);
    await expect(row.locator(".activity-thread-time")).toBeVisible();
    expect(await sidebar.locator(".project-list").evaluate((element) => (
      element.scrollWidth <= element.clientWidth
    ))).toBe(true);
    const narrowLightScreenshot = testInfo.outputPath(
      "chat-index-narrow-light-220px.png",
    );
    await app.page.screenshot({
      animations: "disabled",
      path: narrowLightScreenshot,
    });
    await testInfo.attach("chat-index-narrow-light-220px", {
      path: narrowLightScreenshot,
      contentType: "image/png",
    });

    await app.resizeWindow(1440, 900);
    await sidebarHandle.press("End");
    await expect(sidebarHandle).toHaveAttribute("aria-valuenow", "420");
    expect(await rowHeight()).toBeCloseTo(52, 0);
    await expect(alike.first().locator(".activity-thread-branch")).toBeVisible();
    await row.hover();
    await expect(actions.locator(".thread-inline-settle > span")).toBeVisible();
    await newChat.hover();

    await app.page.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
      document.documentElement.style.colorScheme = "dark";
    });
    await expect(sidebar.locator(
      '.provider-brand-icon[data-provider-id="codex"] .provider-brand-icon-source',
    ).first()).toHaveCSS("filter", "invert(1)");
    await expect(sidebar.locator(
      '.provider-brand-icon[data-provider-id="claude"]',
    ).first()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    for (const providerId of ["cursor", "kimi", "opencode"]) {
      const icon = sidebar.locator(
        `.provider-brand-icon[data-provider-id="${providerId}"]`,
      ).first();
      await expect(icon.locator(".provider-brand-icon-source.is-light"))
        .toBeHidden();
      await expect(icon.locator(".provider-brand-icon-source.is-dark"))
        .toBeVisible();
    }
    const wideDarkScreenshot = testInfo.outputPath(
      "chat-index-wide-dark-420px.png",
    );
    await app.page.screenshot({
      animations: "disabled",
      path: wideDarkScreenshot,
    });
    await testInfo.attach("chat-index-wide-dark-420px", {
      path: wideDarkScreenshot,
      contentType: "image/png",
    });
    await app.page.emulateMedia({ forcedColors: "active" });
    await expect(provider).toHaveCSS("background-color", "rgb(0, 0, 0)");
    await app.page.emulateMedia({ forcedColors: "none" });
    await expect(sidebar.getByRole("group", { name: "Filter conversations" }))
      .toHaveCount(0);
    await expect(sidebar.getByRole("button", { name: "Settled 1" }))
      .toHaveAttribute("aria-expanded", "false");
    expect(await sidebar.locator(".project-list").evaluate((element) => (
      element.scrollWidth <= element.clientWidth
    ))).toBe(true);
    await sidebarHandle.press("Enter");
    await expect(sidebarHandle).toHaveAttribute("aria-valuenow", "256");
    await updateSettingsInPlace(app, { compactSidebar: true });
    await expect(sidebar).toHaveClass(/is-compact/u);
    await sidebarHandle.press("Home");
    await expect(sidebarHandle).toHaveAttribute("aria-valuenow", "220");
    expect(await rowHeight()).toBeCloseTo(38, 0);
    await row.hover({ position: { x: 12, y: 10 } });
    await expect(actions).toBeVisible();
    expect(await row.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
    expect(app.rendererErrors).toEqual([]);
  } finally {
    await app.close();
  }
});
