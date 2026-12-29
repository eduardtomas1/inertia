import { expect, test, type Page } from "@playwright/test";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DICTATION_MODELS } from "../../src/shared/dictation";
import { createAppFixture } from "./support/app-fixture";
import { settingsCategoryTitle } from "./support/settings-navigation";
import { focusAppWindow } from "./support/window-focus";

const unsupported = process.platform === "win32" && process.arch === "arm64";
const shortcut = process.platform === "darwin" ? "Meta+Shift+d" : "Control+Shift+d";

async function expectNarrowControls(page: Page): Promise<void> {
  const overflow = await page.locator(".dictation-strip").evaluate((strip) => {
    const composer = strip.closest<HTMLElement>(".composer")!;
    const previous = composer.style.maxWidth;
    composer.style.maxWidth = "220px";
    const extra = strip.scrollWidth - strip.clientWidth;
    composer.style.maxWidth = previous;
    return extra;
  });
  expect(overflow).toBe(0);
}

test("dictation setup preserves the draft and rejects an invalid or interrupted model download", async () => {
  const app = await createAppFixture({ name: "dictation-setup", initialState: "conversation" });
  try {
    const { page, electronApp } = app;
    const input = page.getByRole("textbox", { name: "Message", exact: true });
    await input.fill("Keep these changes.");
    const mic = page.getByRole("button", { name: "Start dictation" });
    if (unsupported) {
      await mic.click();
      await expect(page.getByRole("alert")).toContainText("x64 build");
      return;
    }
    await mic.click({ button: "right" });
    const dialog = page.getByRole("dialog", { name: "Local dictation" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("radio", { name: /Whisper Base/ })).toBeChecked();
    await dialog.getByRole("radio", { name: /Whisper Small/ }).check();
    await expect(dialog.getByRole("button", { name: "Download 270 MB" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(input).toHaveValue("Keep these changes.");
    await electronApp.evaluate(({ session }) => {
      const downloads = session.fromPartition("inertia-model-downloads", { cache: false });
      let first = true;
      downloads.fetch = async () => {
        if (!first) return new Response("short model");
        first = false;
        return new Response(new ReadableStream({
          start(stream) { stream.enqueue(new Uint8Array([0])); },
        }));
      };
    });
    await input.press(shortcut);
    const progress = page.getByRole("progressbar", { name: "Model download" });
    await expect(progress).toBeVisible();
    await expect(progress).toHaveAttribute("value", "1");
    await expectNarrowControls(page);
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "Cancel download", exact: true }).click();
    await mic.click();
    await expect(dialog.getByRole("alert")).toContainText("verification");
    await expect(dialog.getByRole("button", { name: "Download 85 MB" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Close dictation settings" }).click();
    await expect(input).toHaveValue("Keep these changes.");
    const directory = await electronApp.evaluate(({ app }) => app.getPath("userData"));
    expect(await readdir(join(directory, "dictation"))).toEqual([]);
    await page.getByRole("complementary", { name: "Project navigation" })
      .getByRole("button", { name: "Settings", exact: true }).click();
    const search = page.getByRole("combobox", { name: "Search settings" });
    await search.fill("microphone");
    await page.getByRole("option", { name: "Local dictation" }).click();
    await expect(settingsCategoryTitle(page, "Devices & integrations")).toBeVisible();
    const manage = page.getByRole("button", { name: "Manage speech models" });
    await manage.click();
    await expect(dialog.getByRole("button", { name: "Download 85 MB" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(manage).toBeFocused();
    expect(app.rendererErrors).toEqual([]);
  } finally {
    await app.close();
  }
});

const wav = process.env.INERTIA_DICTATION_WAV;
if (wav && !unsupported) {
  test("real local dictation installs once, works offline after restart and removes its model", async ({ browserName: _browserName }, testInfo) => {
    test.setTimeout(300_000);
    const audio = await readFile(wav);
    expect(audio.toString("ascii", 0, 4)).toBe("RIFF");
    const model = DICTATION_MODELS.find((item) => item.id === (process.env.INERTIA_DICTATION_MODEL ?? "base"));
    if (!model) throw new Error("Unknown dictation fixture model");
    const downloadLabel = "Download " + Math.round(model.bytes / 1_000_000) + " MB";
    const app = await createAppFixture({ name: "dictation-real", initialState: "conversation", microphoneFixture: wav });
    try {
      let detached: Page | undefined;
      const active = () => detached ?? app.page;
      const capture = async (name: string): Promise<void> => {
        const path = testInfo.outputPath(name + ".png");
        await active().screenshot({ path });
        await testInfo.attach(name, { path, contentType: "image/png" });
      };
      const mic = () => active().getByRole("button", { name: "Start dictation" });
      const dialog = () => active().getByRole("dialog", { name: "Local dictation" });
      const input = () => active().getByRole("textbox", { name: "Message", exact: true });
      const start = () => active().getByRole("button", { name: "Stop and transcribe" });
      const requestWithoutGrant = () => active().evaluate(async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((track) => track.stop());
          return "allowed";
        } catch (error) {
          return error instanceof DOMException ? error.name : "unexpected";
        }
      });
      const begin = async (keyboard = false): Promise<void> => {
        const unfocused = active().getByRole("alert").filter({ hasText: "Focus this chat" });
        const window = await app.electronApp.browserWindow(active());
        await focusAppWindow(app.electronApp, active());
        await expect.poll(() => window.evaluate((chat) => {
          if (!chat.isFocused()) chat.focus();
          return chat.isFocused();
        })).toBe(true);
        if (keyboard) await input().press(shortcut);
        else await mic().click();
        await expect(start().or(unfocused)).toBeVisible();
        if (await unfocused.isVisible()) {
          await focusAppWindow(app.electronApp, active());
          await expect.poll(() => window.evaluate((chat) => chat.isFocused())).toBe(true);
          if (keyboard) await input().press(shortcut);
          else await mic().click();
        }
        await expect(start()).toBeVisible();
      };
      await mic().click({ button: "right" });
      await expect(dialog()).toBeVisible();
      await dialog().getByRole("radio", { name: new RegExp(model.name) }).check();
      await capture("first-use");
      const downloadStarted = Date.now();
      if (model.id === "base") {
        await app.page.keyboard.press("Escape");
        await mic().click();
      } else {
        await dialog().getByRole("button", { name: downloadLabel }).click();
      }
      const progress = app.page.getByRole("progressbar", { name: "Model download" });
      await expect(progress).toBeVisible();
      await expect(progress).not.toHaveAttribute("value", "0");
      await app.page.waitForFunction(() => {
        const bar = document.querySelector<HTMLProgressElement>("progress[aria-label='Model download']");
        return !bar || bar.position >= 0.25;
      }, undefined, { timeout: 90_000 });
      await capture("download");
      if (model.id === "base") {
        await expect(app.page.getByText(/Voice input is ready/)).toBeVisible({ timeout: 180_000 });
        await mic().click({ button: "right" });
      }
      await expect(dialog().getByRole("button", { name: "Start dictation" })).toBeVisible({ timeout: 180_000 });
      const installMs = Date.now() - downloadStarted;
      await expect(start()).toBeHidden();
      await expect(dialog().getByRole("radio", { name: new RegExp(model.name) })).toBeChecked();
      await capture("installed");
      await app.page.keyboard.press("Escape");
      expect(await requestWithoutGrant()).toBe("NotAllowedError");
      await begin();
      await input().blur();
      await app.page.keyboard.press("Escape");
      await expect(mic()).toBeVisible();
      await expect(input()).toHaveValue("");
      expect(await requestWithoutGrant()).toBe("NotAllowedError");
      await app.restart();
      await app.electronApp.evaluate(({ session }) => {
        const downloads = session.fromPartition("inertia-model-downloads", { cache: false });
        downloads.fetch = async () => { throw new Error("Offline"); };
      });
      await input().fill("Review:");
      await input().press("End");
      await begin(true);
      await expect(app.page.locator(".dictation-time")).toHaveText(/^0:0[4-9]$/u);
      await capture("recording");
      await expectNarrowControls(app.page);
      await expect(app.page.locator(".dictation-time")).toHaveText(/^0:0[6-9]$/u);
      const started = Date.now();
      await start().click();
      await expect(input()).toHaveValue(/^Review: .{12,}/u, { timeout: 120_000 });
      const timing = testInfo.outputPath("timing.json");
      await writeFile(timing, JSON.stringify({ model: model.id, installMs, stopToDraftMs: Date.now() - started }));
      await testInfo.attach("timing", { path: timing, contentType: "application/json" });
      if (process.env.INERTIA_DICTATION_EXPECTED) {
        expect((await input().inputValue()).toLowerCase()).toContain(process.env.INERTIA_DICTATION_EXPECTED.toLowerCase());
      }
      await capture("transcribed");
      if (model.id === "base") {
        const original = await input().inputValue();
        await app.page.locator(".workspace-header .header-title-button").click();
        const opened = app.electronApp.waitForEvent("window");
        await app.page.getByRole("menuitem", { name: "Open chat in new window" }).click();
        detached = await opened;
        await expect(input()).toHaveValue(original);
        await focusAppWindow(app.electronApp, detached);
        await input().press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
        await expect.poll(() => input().evaluate((field: HTMLTextAreaElement) => field.selectionStart)).toBe(original.length);
        await begin();
        await expect(detached.locator(".dictation-time")).toHaveText(/^0:0[6-9]$/u);
        await detached.getByRole("button", { name: "Finish" }).click();
        await expect.poll(async () => (await input().inputValue()).length, { timeout: 60_000 }).toBeGreaterThan(original.length + 12);
        expect((await input().inputValue()).slice(0, original.length)).toBe(original);
        await capture("detached");
      }
      await mic().click({ button: "right" });
      await dialog().getByRole("button", { name: "Remove " + model.name }).click();
      await dialog().getByRole("button", { name: "Remove model" }).click();
      await expect(dialog().getByRole("button", { name: "Download 85 MB" })).toBeVisible();
      const directory = await app.electronApp.evaluate(({ app }) => app.getPath("userData"));
      expect((await readdir(join(directory, "dictation"))).filter((file) => file !== "settings")).toEqual([]);
      expect(app.rendererErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
}
