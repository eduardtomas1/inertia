// @inertia-e2e-resource isolated
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import WebSocket from "ws";

import type { ServerEvent } from "../../src/shared/contracts";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { openSettingsCategory } from "./support/settings-navigation";

const codexAppServerSource = `
if (process.argv[2] === "--help") {
  process.stdout.write("Usage: codex app-server [OPTIONS] - Run the app server\\n");
  process.exit(0);
}
const readline = require("node:readline");
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({ id: message.id, result: { userAgent: "provider-settings-visual-fixture" } });
    return;
  }
  if (message.method === "initialized") return;
  if (message.method === "model/list") {
    send({ id: message.id, result: { data: [
      {
        model: "gpt-5.3-codex",
        displayName: "GPT-5.3 Codex",
        description: "Latest agentic coding model for complex engineering work.",
        isDefault: true,
        inputModalities: ["text", "image"],
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [
          { reasoningEffort: "low", description: "Fast responses" },
          { reasoningEffort: "medium", description: "Balanced reasoning" },
          { reasoningEffort: "high", description: "Deep reasoning" }
        ]
      },
      {
        model: "gpt-5.2-codex-mini",
        displayName: "GPT-5.2 Codex Mini",
        description: "Fast, efficient coding model for everyday tasks.",
        inputModalities: ["text"],
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [
          { reasoningEffort: "medium", description: "Balanced reasoning" }
        ]
      }
    ], nextCursor: null } });
    return;
  }
  if (message.method === "account/rateLimits/read") {
    send({ id: message.id, result: { rateLimits: null, rateLimitsByLimitId: null } });
  }
});
`;

let app!: AppFixture;
let page!: Page;

async function capture(testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ animations: "disabled", path });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

async function captureAddProviderMenu(testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.getByRole("dialog", { name: "Add provider" }).screenshot({ animations: "disabled", path });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

async function waitForCodexModels(): Promise<void> {
  const { websocketUrl } = await app.runtimeSnapshot();
  if (!websocketUrl) throw new Error("Fixture runtime is unavailable.");
  const socket = new WebSocket(websocketUrl, {
    origin: "inertia://bundle", maxPayload: 2 * 1024 * 1024,
  });
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error): void => {
      clearTimeout(timer);
      socket.terminate();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error("Codex discovery did not publish two models.")), 30_000);
    socket.on("error", (error) => finish(error));
    socket.on("close", () => finish(new Error("Runtime socket closed before Codex discovery finished.")));
    socket.on("message", (data) => {
      const frame = JSON.parse(data.toString()) as ServerEvent;
      const event = frame.type === "runtime.event" ? frame.event : frame;
      if (event.type !== "server.welcome" && event.type !== "snapshot.updated") return;
      const codex = event.snapshot.providers.find(({ id }) => id === "codex");
      if (codex?.canRun && codex.models.length === 2) finish();
    });
  });
}

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "provider-settings-visual",
    initialState: "conversation",
    codexAppServerSource,
    claudeAuthSource: `
if (process.argv[2] === "status") {
  process.stdout.write(JSON.stringify({ loggedIn: false }) + "\\n");
  process.exit(1);
}
`,
  });
  page = app.page;
  await waitForCodexModels();
});

test.afterAll(async () => {
  await app.close();
});

const NEW_CHAT_SELECTS = [
  "Model",
  "Reasoning",
  "Work mode",
  "Access",
  "Where new chats run",
] as const;

async function distanceFromRail(row: Locator): Promise<number> {
  return row.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d")!;
    const fill = (color: string): number[] => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
    };
    const rail = fill(getComputedStyle(element.parentElement!).backgroundColor);
    const row = fill(getComputedStyle(element).backgroundColor);
    return Math.hypot(...row.map((channel, index) => channel - rail[index]!));
  });
}

async function expectHoverQuieterThanSelection(rail: Locator): Promise<void> {
  const selected = rail.locator(".provider-settings-list-row.is-selected");
  const other = rail.locator(".provider-settings-list-row:not(.is-selected)").first();
  let hovered = 0;
  await expect(async () => {
    await other.hover();
    expect(await other.evaluate((element) => element.matches(":hover"))).toBe(true);
    hovered = await distanceFromRail(other);
    expect(hovered).toBeGreaterThan(0);
  }).toPass();
  expect(hovered).toBeLessThan(await distanceFromRail(selected));
  await page.mouse.move(0, 0);
}

async function expectNoHairlineOnFrameBottom(frame: Locator, rows: Locator): Promise<void> {
  const [frameBox, lastBox] = await Promise.all([frame.boundingBox(), rows.last().boundingBox()]);
  const innerBottom = frameBox!.y + frameBox!.height - 1;
  expect(Math.abs(lastBox!.y + lastBox!.height - innerBottom)).toBeGreaterThan(0.5);
}

async function expectBackendRowsMatchProviderRows(): Promise<void> {
  const heights = async (selector: string): Promise<number[]> =>
    page.locator(selector).evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  const providerRows = await heights(".provider-settings-list-row");
  const backendRows = await heights(".backend-key-row");
  expect(backendRows.length).toBeGreaterThan(0);
  expect(Math.min(...backendRows)).toBeGreaterThanOrEqual(Math.min(...providerRows));
}

async function expectProviderListAboveEditor(rail: Locator, editor: Locator): Promise<void> {
  const [railBox, editorBox] = await Promise.all([rail.boundingBox(), editor.boundingBox()]);
  expect(Math.abs(railBox!.x - editorBox!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(railBox!.width - editorBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(railBox!.y + railBox!.height - editorBox!.y)).toBeLessThanOrEqual(1);
}

async function selectedLabel(control: Locator): Promise<string> {
  return control.evaluate((element) => (element as HTMLSelectElement).selectedOptions[0]?.textContent ?? "");
}

test("keeps provider settings coherent across details, themes, and widths", async ({ browserName: _browserName }, testInfo) => {
  await app.resizeWindow(1440, 920);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await openSettingsCategory(page, "Appearance");
  await page.getByRole("radio", { name: "Light" }).click();
  await openSettingsCategory(page, "Agents");

  const shell = page.locator(".provider-settings-shell");
  const rail = page.locator(".provider-settings-rail");
  const editor = page.locator(".provider-settings-editor");
  await expect(shell).toBeVisible();
  await expect(page.getByRole("button", { name: "Configure Codex" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("tab", { name: /Models 2/u })).toBeVisible();
  await expect(page.getByRole("button", { name: "Advanced", exact: true })).toHaveCount(0);
  await expectProviderListAboveEditor(rail, editor);
  await app.expectNoViewportOverflow();
  await expectHoverQuieterThanSelection(rail);
  await capture(testInfo, "provider-settings-configuration-light-wide");

  await page.getByRole("button", { name: "Add provider", exact: true }).first().click();
  const addProvider = page.getByRole("dialog", { name: "Add provider" });
  await expect(addProvider.getByRole("radio", { name: /^Codex,/ })).toHaveAttribute("aria-checked", "true");
  await expect(addProvider.getByRole("button", { name: "Configure manually", exact: true })).toBeVisible();
  await captureAddProviderMenu(testInfo, "add-provider-menu-light");
  await addProvider.getByRole("button", { name: "Show more", exact: true }).click();
  await expect(addProvider.getByText("Sign-in")).toBeVisible();
  await captureAddProviderMenu(testInfo, "add-provider-menu-details-light");
  await addProvider.getByRole("button", { name: "Configure manually", exact: true }).click();
  await expect(addProvider.getByRole("textbox", { name: "Account name" })).toBeFocused();
  await captureAddProviderMenu(testInfo, "add-provider-identity-light");
  await addProvider.getByRole("button", { name: "Next", exact: true }).click();
  await expect(addProvider.getByRole("radiogroup", { name: "Connect with" })).toBeVisible();
  await captureAddProviderMenu(testInfo, "add-provider-config-light");
  await addProvider.getByText("Executable", { exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(addProvider).toHaveCount(0);

  await page.getByRole("tab", { name: /Models 2/u }).click();
  await expect(page.getByText("GPT-5.3 Codex", { exact: true })).toBeVisible();
  await expect(page.getByText("GPT-5.2 Codex Mini", { exact: true })).toBeVisible();
  await capture(testInfo, "provider-settings-models-light-wide");
  await expectNoHairlineOnFrameBottom(shell, rail.locator(".provider-settings-list-row"));
  await expectBackendRowsMatchProviderRows();
  await page.getByRole("tab", { name: "Configuration" }).click();

  await openSettingsCategory(page, "Chats");
  await app.resizeWindow(1440, 1180);
  for (const name of NEW_CHAT_SELECTS) {
    const control = page.getByRole("combobox", { name, exact: true });
    await expect(control).toBeEnabled();
    if (await control.getAttribute("aria-disabled") === "true") {
      expect(name).toBe("Reasoning");
      await expect(control.getByRole("option")).toHaveCount(1);
      continue;
    }
    await control.click();
    await expect(control).toHaveCSS("appearance", "base-select");
    await expect.poll(() => control.evaluate((element) => element.matches(":open"))).toBe(true);
    const option = control.getByRole("option").last();
    await expect(option).toBeVisible();
    const bounds = await option.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.width).toBeGreaterThan(0);
    if (name === "Model") await capture(testInfo, "new-chat-default-model-picker-light");
    await page.keyboard.press("Escape");
    await expect(control).toBeFocused();
  }
  await capture(testInfo, "new-chat-defaults-light-wide");

  await openSettingsCategory(page, "Appearance");
  await page.getByRole("radio", { name: "Dark" }).click();
  await openSettingsCategory(page, "Agents");
  await expectHoverQuieterThanSelection(rail);
  await page.getByRole("button", { name: "Add provider", exact: true }).last().click();
  const addProviderDark = page.getByRole("dialog", { name: "Add provider" });
  await expect(addProviderDark).toBeVisible();
  await addProviderDark.getByRole("radio", { name: /^Claude,/ }).click();
  await captureAddProviderMenu(testInfo, "add-provider-menu-dark");
  await addProviderDark.getByRole("button", { name: "Next", exact: true }).click();
  await addProviderDark.getByRole("button", { name: "Next", exact: true }).click();
  await expect(addProviderDark.getByRole("radiogroup", { name: "Billing" })).toBeVisible();
  await captureAddProviderMenu(testInfo, "add-provider-config-dark");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Add provider" })).toHaveCount(0);
  await app.resizeWindow(1100, 1100);
  await expectProviderListAboveEditor(rail, editor);
  await app.expectNoViewportOverflow();
  await app.resizeWindow(760, 1100);
  await expectProviderListAboveEditor(rail, editor);
  await app.expectNoViewportOverflow();
  await expectNoHairlineOnFrameBottom(shell, rail.locator(".provider-settings-list-row"));
  await expectBackendRowsMatchProviderRows();
  await capture(testInfo, "provider-settings-configuration-dark-narrow");
  await openSettingsCategory(page, "Chats");
  const access = page.getByRole("combobox", { name: "Access", exact: true });
  await access.click();
  const fullAccess = access.getByRole("option", { name: "Full access", exact: true });
  await expect(fullAccess).toBeVisible();
  const bounds = await fullAccess.boundingBox();
  expect(bounds).not.toBeNull();
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
  await capture(testInfo, "new-chat-default-access-picker-dark-narrow");
  await page.keyboard.press("Escape");

  await app.resizeWindow(1440, 920);
  expect(app.rendererErrors).toEqual([]);
});

test("selects new-chat defaults with pointer and keyboard and preserves them after restart", async () => {
  if (!await page.getByRole("main", { name: "Settings", exact: true }).isVisible()) {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
  }
  await openSettingsCategory(page, "Chats");
  const select = (name: string) => page.getByRole("combobox", { name, exact: true });
  const choose = async (name: string, option: string | RegExp): Promise<void> => {
    const control = select(name);
    await control.click();
    const choice = control.getByRole("option", { name: option, exact: true });
    await expect(choice).toHaveCount(1);
    await choice.click();
    await expect.poll(() => selectedLabel(control)).toMatch(option);
    await expect(control).toBeFocused();
  };
  const reasoning = select("Reasoning");

  await choose("Model", "GPT-5.2 Codex Mini");
  await expect(reasoning).toHaveValue("");
  await expect(reasoning.getByRole("option", { name: "High", exact: true })).toHaveCount(0);
  await choose("Model", "GPT-5.3 Codex");
  await choose("Reasoning", "High");
  await expect(reasoning).toHaveValue("high");
  await choose("Work mode", "Plan");
  await choose("Access", "Full access");

  const location = select("Where new chats run");
  await location.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(location).toHaveValue("worktree");
  await expect(location).toBeFocused();

  ({ page } = await app.restart());
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await openSettingsCategory(page, "Chats");
  await expect.poll(() => selectedLabel(select("Model"))).toBe("GPT-5.3 Codex");
  await expect(select("Reasoning")).toHaveValue("high");
  await expect(select("Work mode")).toHaveValue("plan");
  await expect(select("Access")).toHaveValue("full");
  await expect(select("Where new chats run")).toHaveValue("worktree");
  expect(app.rendererErrors).toEqual([]);
});

test("shows the explicit Cursor SDK account entry", async ({ browserName: _browserName }, testInfo) => {
  await app.resizeWindow(1440, 920);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await openSettingsCategory(page, "Agents");
  await page.getByRole("button", { name: "Configure Cursor", exact: true }).click();
  const entry = page.getByRole("region", { name: "Cursor SDK account" });
  await entry.getByRole("button", { name: "Cursor SDK", exact: true }).click();
  await expect(entry.getByText("Check availability before signing in.")).toBeVisible();
  await expect(entry.getByRole("button", { name: "Sign in with Cursor SDK" })).toBeDisabled();
  await capture(testInfo, "cursor-sdk-account-entry");
  await entry.getByRole("button", { name: "Close SDK settings" }).click();
  await expect(entry.getByRole("button", { name: "Cursor SDK", exact: true })).toBeFocused();
});
