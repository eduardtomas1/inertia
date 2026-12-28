import { randomUUID } from "node:crypto";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { join } from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { RuntimeStore } from "../../src/server/database";
import { createAppFixture } from "./support/app-fixture";
import { desktopApp } from "./support/desktop-app";
import { desktopAppServer } from "./support/desktop-provider";
import { openSettingsCategory } from "./support/settings-navigation";
import { approvalStatus, decideApproval, setStatusExpanded } from "./support/status-surface";

async function openForm(root: string, title: string, background = false): Promise<ElectronApplication> {
  const script = join(root, "workshop.cjs");
  const html = `<!doctype html><title>${title}</title><style>
    body{font:16px "Segoe UI",sans-serif;background:#f6f7fa;color:#17223c;padding:16px 40px}
    h2{margin-bottom:6px}label{display:block;font-weight:600;margin-top:16px;font-size:14px}
    input,button{padding:10px 14px;font:inherit;border:1px solid #d5d9e3;border-radius:7px}
    input{box-sizing:border-box;display:block;width:100%;margin-top:7px}button{background:#3248c4;color:white;border:0}
    p{margin:4px 0 18px;color:#516078}#status{margin-top:24px;color:#00724e;font-weight:600}
  </style><h2>Workshop registration</h2><p>Check your details before registering.</p>
  <label>Workshop code<input id="code" aria-label="Workshop code" value="QA"></label>
  <label>Display name<input id="name" aria-label="Display name"></label>
  <label>Access password<input type="password" value="fixture-private"></label>
  <p id="status">Enter your name</p>
  <button onclick="const next = this.textContent === 'Preview'; document.querySelector('#status').textContent =
    (next ? 'Ready for ' : 'Registered ') + document.querySelector('#name').value;
    document.title = document.title.split(' · ')[0] + (next ? ' · Preview' : ' · Registered');
    this.textContent = next ? 'Submit' : 'Done'">Preview</button>
  ${background ? '<div style="height:600px"></div><button>More events</button>' : ""}`;
  await writeFile(script, `
    const {app, BrowserWindow} = require("electron");
    app.commandLine.appendSwitch("force-renderer-accessibility");
    app.disableHardwareAcceleration();
    app.whenReady().then(async () => {
      app.setAccessibilitySupportEnabled(true);
      const window = new BrowserWindow({width:530,height:560,show:false,autoHideMenuBar:true,webPreferences:{sandbox:true}});
      await window.loadURL(${JSON.stringify("data:text/html;charset=utf-8," + encodeURIComponent(html))});
      window.${background ? "showInactive" : "show"}();
    });
  `);
  return electron.launch({ args: [script, "--user-data-dir=" + join(root, "workshop-profile")] });
}

async function evidence(page: Page | Locator, name: string): Promise<void> {
  const directory = process.env.INERTIA_CAPTURE_DIR;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, name + ".png"), animations: "disabled" });
}

async function focusFixture(app: ElectronApplication, page: Page): Promise<void> {
  const { activeWindow } = await import("../../src/main/desktop/windows");
  const window = await app.browserWindow(page);
  const { pid, handle } = await window.evaluate((target) => {
    target.focus();
    target.webContents.focus();
    return { pid: process.pid, handle: target.getNativeWindowHandle().readUInt32LE(0) };
  });
  await expect.poll(() => activeWindow(pid, handle), {
    message: "The test window must own the Windows foreground before computer use begins",
  }).toBe(handle);
}

async function desktopWindowScenario(mode: "supervised" | "Full Access" | "local Stop" | "focus loss"): Promise<void> {
  const full = mode === "Full Access";
  const app = await createAppFixture({
    name: "desktop-window", initialState: "conversation", codexAppServerSource: desktopAppServer,
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, { recoverInterruptedRuns: false });
      try {
        const { projects, conversations } = store.snapshot();
        store.updateSettings({ theme: full ? "light" : "dark" });
        store.updateProject(projects[0]!.id, { name: "Workshop" });
        store.updateConversation(conversations[0]!.id, { title: "Test workshop registration", accessMode: full ? "full" : "supervised" });
      } finally { store.close(); }
    },
  });
  let form: ElectronApplication | undefined;
  try {
    await app.resizeWindow(1352, 840);
    await app.electronApp.evaluate(({ nativeTheme }, light) => { nativeTheme.themeSource = light ? "light" : "dark"; }, full);
    const { page } = app;
    await page.getByRole("complementary", { name: "Project navigation" }).getByRole("button", { name: "Settings", exact: true }).click();
    await openSettingsCategory(page, "Projects");
    await page.getByRole("button", { name: "Choose project", exact: true }).click();
    await page.getByRole("option", { name: "Workshop", exact: true }).click();
    const computerUse = page.getByRole("combobox", { name: "Computer use", exact: true });
    await expect(computerUse).toHaveValue("false");
    await computerUse.selectOption("true");
    await expect(computerUse).toHaveValue("true");
    await computerUse.scrollIntoViewIfNeeded();
    if (mode === "supervised") await evidence(page, "settings");
    await page.getByRole("button", { name: "Workspace", exact: true }).click();
    const send = async (prompt: string) => {
      const composer = page.getByRole("region", { name: "Message composer" });
      await composer.getByRole("textbox", { name: "Message", exact: true }).fill(prompt);
      await composer.getByRole("button", { name: "Send message" }).click();
    };
    const ask = async (prompt: string) => {
      await send(prompt);
      const approval = approvalStatus(page);
      await expect(approval).toBeVisible();
      await setStatusExpanded(approval, true);
      await expect(approval).toContainText("Allow control of one app window?");
      return approval;
    };
    const title = "Workshop " + randomUUID().slice(0, 8);
    const prompt = "Use the workshop test window to preview and submit a registration for Ada.";
    let panel: Page;
    const closedReason = () => page.getByText(/^(Stopped with|Unexpected|Missing|Could not verify|No test window|Fixture already active)/u)
      .last().textContent({ timeout: 500 }).catch(() => "Closed");
    if (full) {
      form = await openForm(app.testDirectory, title, true);
      await expect(await form.firstWindow()).toHaveTitle(title);
      const pid = await form.evaluate(() => process.pid);
      await focusFixture(app.electronApp, page);
      await writeFile(join(app.workspaceDirectory, ".git", "selected-window.json"), JSON.stringify({ pid, title }));
      const opened = app.electronApp.waitForEvent("window");
      await send(prompt);
      panel = await opened;
      await expect.poll(async () => panel.isClosed() ? closedReason()
        : await panel.getByText(title).isVisible().catch(() => false)).toBe(true);
      await expect(panel.locator("header")).toContainText("Full access");
      await expect(approvalStatus(page)).toHaveCount(0);
      await evidence(panel, "full-access");
    } else {
      if (mode === "supervised") {
        await decideApproval(await ask("Test registration in the workshop app."), "deny");
        await expect(page.getByText("I left the window unshared.", { exact: true })).toBeVisible();
      }
      const approval = await ask(prompt);
      await expect(approval.getByRole("button", { name: "Allow for this turn", exact: true })).toBeVisible();
      await expect(approval).not.toContainText(app.workspaceDirectory);
      const opened = app.electronApp.waitForEvent("window");
      await decideApproval(approval, "approve");
      panel = await opened;
      await expect(panel.getByRole("link", { name: /Cancel/u })).toBeVisible();
      form = await openForm(app.testDirectory, title);
      const workshop = await form.firstWindow();
      await expect(workshop).toHaveTitle(title);
      await focusFixture(form, workshop);
      const choice = panel.locator("body").filter({ has: panel.getByText(title, { exact: true }) });
      const selection = choice.getByRole("link", { name: /Share window/u });
      await expect(selection).toBeVisible();
      if (mode === "supervised") await evidence(panel, "select-window");
      await selection.click();
      await expect.poll(async () => panel.isClosed() ? closedReason()
        : await panel.locator("h1").textContent().catch(() => null)).toBe("Allow Codex to activate this control?");
      await expect(panel.locator("p")).toHaveText("Submit");
      await expect(workshop.locator("#status")).toHaveText("Ready for Ada");
      await expect(panel.getByText(title + " · Preview", { exact: true })).toBeVisible();
      if (mode === "local Stop" || mode === "focus loss") {
        if (mode === "local Stop") await panel.getByRole("link", { name: /Stop sharing/u }).click();
        else await form.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.minimize());
        const code = mode === "local Stop" ? "desktop_stopped" : "desktop_changed";
        await expect(page.getByText("Stopped with " + code, { exact: true })).toBeVisible();
        await expect.poll(() => panel.isClosed()).toBe(true);
        await expect(workshop.locator("#status")).toHaveText("Ready for Ada");
        return;
      }
      await evidence(panel, "confirm");
      await panel.getByRole("link", { name: /Allow once/u }).click();
    }
    const workshop = await form.firstWindow();
    await expect(workshop.locator("#code")).toHaveValue("QA");
    await expect.poll(async () => {
      const status = await workshop.locator("#status").textContent();
      return status === "Registered Ada" || !panel.isClosed() ? status : closedReason();
    }).toBe("Registered Ada");
    await expect(workshop).toHaveTitle(title + " · Registered");
    if (full) await expect(workshop.getByRole("button", { name: "More events" })).toBeInViewport();
    await expect(page.getByText("Verified registration and released the window.", { exact: true })).toBeVisible();
    await expect.poll(() => panel.isClosed()).toBe(true);
    if (mode === "supervised") await evidence(workshop, "verified");
    const observed = join(app.workspaceDirectory, ".git", "observed.png");
    const image = await loadImage(observed);
    const context = createCanvas(image.width, image.height).getContext("2d");
    context.drawImage(image, 0, 0);
    const masks = Array.from({ length: image.height }, (_, y) => context.getImageData(Math.floor(image.width / 2), y, 1, 1).data)
      .map((pixel) => pixel.slice(0, 3).every((value) => value === 36) ? "x" : " ").join("");
    expect(masks.match(/x{15,}/gu)).toHaveLength(3);
    if (mode === "supervised" && process.env.INERTIA_CAPTURE_DIR) await copyFile(observed, join(process.env.INERTIA_CAPTURE_DIR, "observed.png"));
  } finally {
    await form?.close();
    await app.close();
  }
}

for (const mode of ["supervised", "Full Access", "local Stop", "focus loss"] as const) {
  test(`computer use on a Windows form with ${mode}`, async () => {
    test.setTimeout(90_000);
    test.skip(process.platform !== "win32", "Windows UI Automation and PrintWindow");
    await desktopWindowScenario(mode);
  });
}

for (const mode of ["full", "supervised"] as const) {
  test("whole desktop across Windows apps with " + mode + " access", async () => {
    test.setTimeout(120_000);
    test.skip(process.platform !== "win32", "Windows native desktop input");
    const app = await createAppFixture({
      name: "desktop-apps", initialState: "conversation", codexAppServerSource: desktopAppServer,
      beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
        const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, { recoverInterruptedRuns: false });
        try {
          const { projects, conversations } = store.snapshot();
          store.updateProject(projects[0]!.id, { name: "Workshop", preferences: { ...projects[0]!.preferences!, desktopAccess: true } });
          store.updateConversation(conversations[0]!.id, { title: "Review the workshop drawing", accessMode: mode });
        } finally { store.close(); }
      },
    });
    const fixtures: ElectronApplication[] = [];
    let cursor: { x: number; y: number } | undefined;
    try {
      const { page } = app;
      cursor = await app.electronApp.evaluate(({ screen }) => screen.dipToScreenPoint(screen.getCursorScreenPoint()));
      await app.resizeWindow(1352, 840);
      const notes = await desktopApp(app.testDirectory, "Notes");
      fixtures.push(notes.app);
      const board = await desktopApp(app.testDirectory, "Drawing board");
      fixtures.push(board.app);
      await writeFile(join(app.workspaceDirectory, ".git", "desktop.json"), JSON.stringify({ board: board.target, notes: notes.target }));
      await focusFixture(app.electronApp, page);
      const composer = page.getByRole("region", { name: "Message composer" });
      await composer.getByRole("textbox", { name: "Message", exact: true })
        .fill("Draw a line on the workshop board, review it and add a note in Notes.");
      const opened = app.electronApp.waitForEvent("window");
      await composer.getByRole("button", { name: "Send message" }).click();
      if (mode === "supervised") {
        const approval = approvalStatus(page);
        await expect(approval).toBeVisible();
        await setStatusExpanded(approval, true);
        await expect(approval).toContainText("Allow control of your desktop?");
        await expect(approval.getByRole("button", { name: "Allow for this turn", exact: true })).toBeEnabled();
        await expect(approval).not.toContainText(app.workspaceDirectory);
        await evidence(approval, "desktop-approval");
        await focusFixture(app.electronApp, page);
        await decideApproval(approval, "approve");
      }
      const panel = await opened;
      const failure = () => page.getByText(/^(Stopped with|Unexpected desktop|Missing desktop|Missing drawing)/u)
        .last().textContent({ timeout: 500 }).catch(() => "Closed");
      if (mode === "supervised") {
        await expect.poll(async () => panel.isClosed() ? failure() : panel.getByText("Allow once", { exact: false }).isVisible().catch(() => false),
          { timeout: 30_000 }).toBe(true);
        await expect(panel.locator("p")).toHaveText("Press Ctrl+a");
        await panel.getByRole("link", { name: /Allow once/u }).click();
        await expect(panel.locator("p")).toHaveText("Drag from the left to the center of the screen");
        await expect(board.page.locator("#name")).toHaveValue("Summer workshop");
        await evidence(panel, "desktop-confirm");
        await panel.getByRole("link", { name: /Stop sharing/u }).click();
        await expect(page.getByText("Stopped with desktop_stopped at line", { exact: true })).toBeVisible();
        await expect(board.page.locator("#events")).not.toContainText("Drew line");
        await expect(notes.page.locator("#name")).toHaveValue("");
      } else {
        await expect.poll(async () => panel.isClosed() ? failure() : panel.getByText("Drawing board", { exact: true }).isVisible().catch(() => false),
          { timeout: 30_000 }).toBe(true);
        await expect(panel.locator("header")).toContainText("Full access");
        await expect(approvalStatus(page)).toHaveCount(0);
        await evidence(panel, "desktop-active");
        const ready = page.getByText("Drew on the canvas, closed the dialog and updated Notes.", { exact: true });
        await expect.poll(async () => (await ready.isVisible()) || (panel.isClosed() ? failure() : "Working"), { timeout: 65_000 }).toBe(true);
        await expect(board.page.locator("#name")).toHaveValue("Summer workshop");
        await expect(board.page.locator("#events")).toHaveText("Hovered · Drew line · Scrolled · Right-clicked · Opened dialog");
        await expect(notes.page.locator("#name")).toHaveValue("Drawing reviewed");
        expect(board.app.windows()).toHaveLength(1);
        await evidence(board.page, "desktop-board");
        await evidence(notes.page, "desktop-notes");
      }
      await expect.poll(() => panel.isClosed()).toBe(true);
    } finally {
      try {
        if (cursor) {
          const { inputSim } = await import("@crowecawcaw/xa11y");
          await inputSim().moveTo([cursor.x, cursor.y]);
        }
      } finally {
        for (const fixture of fixtures.reverse()) await fixture.close();
        await app.close();
      }
    }
  });
}
