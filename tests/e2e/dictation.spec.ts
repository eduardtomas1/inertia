import { expect, test } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { DICTATION_MODELS } from "../../src/shared/dictation";
import { createAppFixture } from "./support/app-fixture";
import { focusAppWindow } from "./support/window-focus";

const unsupported = process.platform === "win32" && process.arch === "arm64";
const shortcut = process.platform === "darwin" ? "Meta+Shift+d" : "Control+Shift+d";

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
    await electronApp.evaluate(() => {
      const original = globalThis.fetch;
      let first = true;
      globalThis.fetch = async (target, options) => {
        if (!String(target).startsWith("https://huggingface.co/handy-computer/")) return original(target, options);
        if (!first) return new Response("short model");
        first = false;
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
        });
      };
    });
    await input.press(shortcut);
    await expect(page.getByRole("progressbar", { name: "Model download" })).toBeVisible();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "Cancel download", exact: true }).click();
    await mic.click();
    await expect(dialog.getByRole("alert")).toContainText("verification");
    await expect(dialog.getByRole("button", { name: "Download 85 MB" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Close dictation settings" }).click();
    await expect(input).toHaveValue("Keep these changes.");
    const directory = await electronApp.evaluate(({ app }) => app.getPath("userData"));
    expect(await readdir(join(directory, "dictation"))).toEqual([]);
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
      const capture = async (name: string): Promise<void> => {
        const path = testInfo.outputPath(name + ".png");
        await app.page.screenshot({ path });
        await testInfo.attach(name, { path, contentType: "image/png" });
      };
      const mic = () => app.page.getByRole("button", { name: "Start dictation" });
      const dialog = () => app.page.getByRole("dialog", { name: "Local dictation" });
      const input = () => app.page.getByRole("textbox", { name: "Message", exact: true });
      const start = () => app.page.getByRole("button", { name: "Stop and transcribe" });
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
      await capture("download");
      if (model.id === "base") {
        await expect(app.page.getByText(/Voice input is ready/)).toBeVisible({ timeout: 180_000 });
        await mic().click({ button: "right" });
      }
      await expect(dialog().getByRole("button", { name: "Start dictation" })).toBeVisible({ timeout: 180_000 });
      console.log("download and verification ms", Date.now() - downloadStarted);
      await expect(start()).toBeHidden();
      await expect(dialog().getByRole("radio", { name: new RegExp(model.name) })).toBeChecked();
      await capture("installed");
      await app.page.keyboard.press("Escape");
      await focusAppWindow(app.electronApp, app.page);
      await mic().click();
      await expect(start()).toBeVisible();
      await input().press("Escape");
      await expect(mic()).toBeVisible();
      await expect(input()).toHaveValue("");
      await app.restart();
      await app.electronApp.evaluate(() => {
        globalThis.fetch = async () => { throw new Error("Offline"); };
      });
      await input().fill("Review:");
      await input().press("End");
      await focusAppWindow(app.electronApp, app.page);
      await input().press(shortcut);
      await expect(start()).toBeVisible();
      await expect(app.page.locator(".dictation-time")).toHaveText("0:04");
      await capture("recording");
      await expect(app.page.locator(".dictation-time")).toHaveText("0:06");
      const started = Date.now();
      await start().click();
      await expect(input()).toHaveValue(/^Review: .{12,}/u, { timeout: 60_000 });
      console.log("stop to draft ms", Date.now() - started);
      if (process.env.INERTIA_DICTATION_EXPECTED) {
        expect((await input().inputValue()).toLowerCase()).toContain(process.env.INERTIA_DICTATION_EXPECTED.toLowerCase());
      }
      await capture("transcribed");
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
