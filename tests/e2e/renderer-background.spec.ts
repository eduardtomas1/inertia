// @inertia-e2e-resource primary-display
import { expect, test, type ElectronApplication, type Page, type TestInfo } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RuntimeStore } from "../../src/server/database";
import { providerNativeMetadataScope } from "../../src/server/provider/metadata";
import type { ServerEvent } from "../../src/shared/contracts";
import { createAppFixture } from "./support/app-fixture";
import { seedBackgroundHistoryProfile } from "../helpers/renderer-background-history";
import { loadSeededConversationTurns } from "./support/conversation-history";
import { elapseObservationWindow } from "./support/stable-sample";
import { ensureWorkspaceTools, selectWorkspaceTool } from "./support/workspace-tools";

declare global {
  interface Window {
    __backgroundCounters: { reactCommits: number; rafCallbacks: number; intervalCallbacks: number; rendererInjected: boolean; lastActivityAt: number };
  }
}

// These are synthetic renderer projections, installed after runtime recovery.
// No provider is launched or claimed to be owned by this fixture. Runtime
// ownership/recovery has its own deterministic integration coverage.
function seedLiveSubagents(testDirectory: string, workspaceDirectory: string, conversationId: string): void {
  const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, {
    recoverInterruptedRuns: false,
  });
  try {
    const turn = store.conversationDetail(conversationId)!.agentTurns.at(-1)!;
    for (let index = 0; index < 6; index++) store.upsertSubagentTrace({
      conversationId, turnId: turn.id, runId: turn.runId, providerId: "codex",
      providerTaskId: `task-${index}`, providerAgentId: `agent-${index}`,
      parentProviderAgentId: null, parentProviderToolUseId: null,
      providerToolUseId: `tool-${index}`, providerRole: "researcher",
      providerName: `Synthetic worker ${index}`, providerStatus: "running",
      status: "running", isLive: true, description: "Synthetic timer projection",
      progress: null, result: null, sequence: index + 1,
      updatedAt: new Date().toISOString(),
    });
  } finally { store.close(); }
}

async function processMetrics(page: Page, electronApp: ElectronApplication) {
  const window = await electronApp.browserWindow(page);
  const rendererPid = await window.evaluate((browserWindow) => browserWindow.webContents.getOSProcessId());
  const metrics = await electronApp.evaluate(({ app }, pid) =>
    app.getAppMetrics().filter((metric) => metric.pid === pid || metric.type === "GPU")
      .map((metric) => ({
        role: metric.pid === pid ? "renderer" : "gpu", pid: metric.pid,
        cpuPercent: metric.cpu.percentCPUUsage, cpuSeconds: metric.cpu.cumulativeCPUUsage ?? null,
        workingSetKb: metric.memory.workingSetSize, privateKb: metric.memory.privateBytes ?? null,
      })), rendererPid);
  return Promise.all(metrics.map(async (metric) => {
    let rssKb: number | null = null, pssKb: number | null = null;
    if (process.platform === "linux") {
      const memory = await readFile(`/proc/${metric.pid}/smaps_rollup`, "utf8");
      rssKb = Number(/^Rss:\s+(\d+)/mu.exec(memory)?.[1] ?? 0);
      pssKb = Number(/^Pss:\s+(\d+)/mu.exec(memory)?.[1] ?? 0);
    }
    return { ...metric, rssKb, pssKb };
  }));
}

async function sample(page: Page, electronApp: ElectronApplication, name: string, testInfo: TestInfo) {
  // Initial runtime replies can arrive after the shell becomes visible. Start
  // the idle measurement only after those commits and focus effects settle;
  // retain the full five-second zero-work assertion after this bounded wait.
  const settlingStartedAt = await page.evaluate(() => performance.now());
  await expect.poll(() => page.evaluate((startedAt) =>
    performance.now() - Math.max(startedAt, window.__backgroundCounters.lastActivityAt),
  settlingStartedAt), { timeout: 15_000 }).toBeGreaterThan(2_000);
  const idleSettleObservedMs = await page.evaluate((startedAt) => performance.now() - startedAt, settlingStartedAt);
  const session = await page.context().newCDPSession(page);
  const heapBefore = await session.send("Runtime.getHeapUsage");
  const trace: { name: string; dur?: number; ph: string }[] = [];
  session.on("Tracing.dataCollected", ({ value }) => {
    const events = value as unknown as typeof trace;
    if (trace.length < 50_000) trace.push(...events.slice(0, 50_000 - trace.length));
  });
  await session.send("Tracing.start", {
    categories: "devtools.timeline,v8,disabled-by-default-devtools.timeline",
    transferMode: "ReportEvents",
  });
  const processesBefore = await processMetrics(page, electronApp);
  const sampledAt = performance.now();
  const start = await page.evaluate(() => ({
    focus: document.hasFocus(), visibility: document.visibilityState, counters: { ...window.__backgroundCounters },
    elapsedLabels: [...document.querySelectorAll(".subagent-elapsed")].map((node) => node.textContent),
    animations: document.getAnimations().map((animation) => ({
      state: animation.playState, time: animation.currentTime,
      name: animation instanceof CSSAnimation ? animation.animationName : "web-animation",
    })),
  }));
  await elapseObservationWindow(page, 5_000);
  const processes = await processMetrics(page, electronApp);
  const elapsedMs = performance.now() - sampledAt;
  const heap = await session.send("Runtime.getHeapUsage");
  const end = await page.evaluate(() => ({
    focus: document.hasFocus(), visibility: document.visibilityState, counters: { ...window.__backgroundCounters },
    elapsedLabels: [...document.querySelectorAll(".subagent-elapsed")].map((node) => node.textContent),
    animations: document.getAnimations().map((animation) => ({
      state: animation.playState, time: animation.currentTime,
      name: animation instanceof CSSAnimation ? animation.animationName : "web-animation",
    })),
    mountedRows: document.querySelectorAll(".response-virtual-item, .response-static-item").length,
    domNodes: document.querySelectorAll("*").length,
  }));
  const completed = new Promise<void>((resolve) => session.once("Tracing.tracingComplete", () => resolve()));
  await session.send("Tracing.end");
  await completed;
  await session.detach();
  const traceDirectory = join("performance-results", "renderer-background", testInfo.testId.replace(/[^a-zA-Z0-9_-]/gu, "_"));
  await mkdir(traceDirectory, { recursive: true });
  const tracePath = join(traceDirectory, `${name}-renderer-trace.json`);
  await writeFile(tracePath, JSON.stringify({ traceEvents: trace }));
  await testInfo.attach(`${name}-renderer-trace`, { path: tracePath, contentType: "application/json" });
  const eventTotals: Record<string, { count: number; durationMs: number }> = {};
  for (const event of trace) {
    if (!/^(FireAnimationFrame|FunctionCall|TimerFire|Layout|UpdateLayoutTree|Paint|PrePaint|RasterTask|CompositeLayers|Commit|Layerize|DrawFrame|MinorGC|MajorGC)$/u.test(event.name)) continue;
    const total = eventTotals[event.name] ??= { count: 0, durationMs: 0 };
    total.count++;
    total.durationMs += (event.dur ?? 0) / 1_000;
  }
  return { name, startedAtMs: sampledAt, durationMs: elapsedMs, idleSettleObservedMs, start, end, processesBefore, processes: processes.map((metric) => {
    const before = processesBefore.find((candidate) => candidate.pid === metric.pid);
    return { ...metric, oneCoreCpuPercent: metric.cpuSeconds !== null && before?.cpuSeconds != null
      ? (metric.cpuSeconds - before.cpuSeconds) / (elapsedMs / 1_000) * 100 : null };
  }), heapBefore, heap, eventTotals, traceEvents: trace.length };
}

for (const { turns, mature } of [{ turns: 2, mature: false }, { turns: 128, mature: true }]) {
test(`keeps visible motion live while unfocused for ${turns} turns${mature ? " in a mature profile with live subagents" : ""}`, async ({ browserName: _browserName }, testInfo) => {
  test.setTimeout(mature ? 300_000 : 180_000);
  let conversationId = "";
  let seedDurationMs = 0;
  const fixture = await createAppFixture({
    name: `renderer-background-${turns}`, initialState: "conversation", windowDisplay: "primary",
    additionalEnvironment: { INERTIA_TEST_DATABASE_INITIAL_BACKUP_DELAY_MS: "1000" },
    beforeLaunch: async ({ testDirectory, workspaceDirectory }) => {
      const startedAt = performance.now();
      const metadataStore = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, { recoverInterruptedRuns: false });
      const cachedAt = new Date().toISOString();
      try {
        metadataStore.saveProviderMetadata({
          scope: providerNativeMetadataScope("codex"),
          models: [{
            id: "background-model", label: "Background model", description: "Renderer motion fixture",
            isDefault: true, inputModalities: ["text"],
            reasoningOptions: [
              { value: "high", label: "High", description: "High reasoning" },
              { value: "ultra", label: "Maximum", description: "Maximum reasoning" },
            ],
            defaultReasoningEffort: "high",
          }],
          modelsUpdatedAt: cachedAt, modelsLastAttemptedAt: cachedAt,
          modelsProvenance: "provider", modelsStale: false,
          rateLimits: [], rateLimitsUpdatedAt: null, rateLimitsLastAttemptedAt: null,
          rateLimitsProvenance: null, rateLimitsStale: false,
        });
      } finally { metadataStore.close(); }
      const seeded = await test.step("Seed the complete background history profile", () =>
        seedBackgroundHistoryProfile(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, turns, mature));
      seedDurationMs = performance.now() - startedAt;
      conversationId = seeded.conversationId;
      expect(seeded).toMatchObject({
        conversations: mature ? 41 : 1,
        turns: turns + (mature ? 40 * 22 : 0),
        activities: turns * 74 + (mature ? 40 * 22 * 66 : 0),
        messages: (turns + (mature ? 40 * 22 : 0)) * 8,
      });
      await testInfo.attach("background-history-seed", {
        body: Buffer.from(JSON.stringify({ ...seeded, seedDurationMs })), contentType: "application/json",
      });
    },
  });
  const { page, electronApp } = fixture;
  const mainWindow = await electronApp.browserWindow(page);
  const mainWindowId = await mainWindow.evaluate((window) => window.id);
  const runtimeEvents: { type: string; receivedAtMs: number }[] = [];
  let initialBackupReady = false;
  page.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => {
    const message = JSON.parse(String(payload)) as ServerEvent;
    const event = message.type === "runtime.event" ? message.event : message;
    if ((event.type === "server.welcome" || event.type === "snapshot.updated")
      && event.snapshot.databaseBackup?.lastValidatedAt) initialBackupReady = true;
    if (runtimeEvents.length < 100) runtimeEvents.push({
      type: event.type, receivedAtMs: performance.now(),
    });
  }));
  try {
    if (mature) seedLiveSubagents(fixture.testDirectory, fixture.workspaceDirectory, conversationId);
    await page.addInitScript(() => {
      const counters = { reactCommits: 0, rafCallbacks: 0, intervalCallbacks: 0, rendererInjected: false, lastActivityAt: performance.now() };
      window.__backgroundCounters = counters;
      Object.assign(window, { __REACT_DEVTOOLS_GLOBAL_HOOK__: {
        supportsFiber: true,
        inject() { counters.rendererInjected = true; return 1; },
        onCommitFiberRoot() { counters.reactCommits++; counters.lastActivityAt = performance.now(); },
        onCommitFiberUnmount() {},
      } });
      const requestFrame = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) => requestFrame((time) => {
        counters.rafCallbacks++;
        counters.lastActivityAt = performance.now();
        callback(time);
      });
      const interval = window.setInterval.bind(window);
      Object.assign(window, { setInterval: (callback: TimerHandler, delay?: number, ...args: unknown[]) => interval(() => {
        counters.intervalCallbacks++;
        if (typeof callback === "function") callback(...args);
        else throw new Error("The background fixture expects function interval callbacks.");
      }, delay) });
    });
    // The persisted metadata fixture supplies the catalog while providers remain
    // disabled. Keep the native runtime socket and its history replies unchanged.
    await page.reload();
    const focusSession = await page.context().newCDPSession(page);
    await focusSession.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    await expect(page.getByRole("heading", { name: "Background history fixture", level: 1 })).toBeVisible();
    if (turns === 128) {
      await loadSeededConversationTurns(page, turns);
      await expect(page.getByRole("feed", { name: `${turns} conversation turns` })).toBeVisible();
      await expect.poll(() => page.locator(".response-virtual-item").count()).toBeLessThan(24);
    } else {
      await expect(page.locator(".response-static-item")).toHaveCount(turns);
    }
    // The scheduled initial backup publishes a real snapshot after its quiet
    // grace. Measure idle motion after that one-time startup work completes.
    await expect.poll(() => initialBackupReady, { timeout: 60_000 }).toBe(true);
    if (mature) {
      const jump = page.getByRole("button", { name: "Jump to latest", exact: true });
      if (await jump.isVisible()) await jump.click();
      await expect(jump).toBeHidden();
      await expect(page.getByRole("button", { name: "6 subagents, 6 working" })).toBeVisible();
      await selectWorkspaceTool(await ensureWorkspaceTools(page), "Background tasks");
      await expect(page.getByRole("region", { name: "Background tasks" }).locator(".subagent-elapsed")).toHaveCount(6);
    }
    await expect(page.locator(".composer")).toHaveAttribute("data-maximum-reasoning", "true");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(page.locator(".sidebar-aurora")).toHaveAttribute("data-activity", mature ? "working" : "idle");
    await mainWindow.evaluate((window) => { window.focus(); window.webContents.focus(); });
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
    const foreground = await sample(page, electronApp, "foreground", testInfo);
    await electronApp.evaluate(async ({ BrowserWindow }) => {
      const other = new BrowserWindow({ width: 180, height: 120, x: 0, y: 0, show: true });
      await other.loadURL("data:text/html,<title>Focus fixture</title>");
      for (const window of BrowserWindow.getAllWindows()) if (window !== other) window.blur();
      other.focus();
      other.webContents.focus();
    });
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
    expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
    await expect(page.locator("html")).toHaveAttribute("data-document-active", "false");
    await expect(page.locator("html")).toHaveAttribute("data-document-visible", "true");
    const background = await sample(page, electronApp, "mapped-unfocused", testInfo);
    // Startup GC can overlap the first idle trace even after React/RAF settle.
    // Keep the native state unchanged for an independent consecutive sample.
    const backgroundContinuation = mature
      ? await sample(page, electronApp, "mapped-unfocused-continuation", testInfo)
      : null;
    // Playwright's own CDP session forces document visibility even after native
    // hide. renderer-background-content.spec.ts proves the actual hidden/idle
    // boundary with native Electron and public CDP noDefaults instead.
    await electronApp.evaluate(({ BrowserWindow }, id) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.id !== id) window.destroy();
        else { window.focus(); window.webContents.focus(); }
      }
    }, mainWindowId);
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
    const resumed = await sample(page, electronApp, "resumed", testInfo);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => page.evaluate(() => document.getAnimations().some(
      (animation) => animation instanceof CSSAnimation && animation.animationName === "ultra-reasoning-comet",
    ))).toBe(false);
    const profileTurns = turns + (mature ? 40 * 22 : 0);
    const report = JSON.stringify({ turns, mature, seedDurationMs, generatedProfileTurns: profileTurns, generatedProfileConversations: mature ? 41 : 1,
      generatedActivities: turns * 74 + (mature ? 40 * 22 * 66 : 0), generatedMessages: profileTurns * 8,
      syntheticLiveSubagents: mature ? 6 : 0,
      runtimeEvents, foreground, background, backgroundContinuation, resumed }, null, 2);
    await mkdir("performance-results", { recursive: true });
    await writeFile(`performance-results/renderer-background-${process.platform}-${process.arch}-${turns}${mature ? "-mature" : ""}.json`, report);
    await testInfo.attach("renderer-background-profile", {
      body: Buffer.from(report),
      contentType: "application/json",
    });
    expect(background.start.counters.rendererInjected).toBe(true);
    for (const measurement of [background, ...(backgroundContinuation ? [backgroundContinuation] : [])]) {
      expect(measurement.start.focus).toBe(false);
      expect(measurement.end.focus).toBe(false);
      expect(measurement.end.counters.reactCommits).toBe(measurement.start.counters.reactCommits);
      expect(measurement.end.counters.rafCallbacks).toBe(measurement.start.counters.rafCallbacks);
    }
    const auroraTimes = (animations: { name: string; time: unknown }[], pattern = /^sidebar-(?:aurora|sky)-/u) => animations
      .filter(({ name }) => pattern.test(name)).map(({ time }) => Number(time));
    const starTimes = (animations: { name: string; time: unknown }[]) => auroraTimes(animations, /^sidebar-star-breathe-/u);
    for (const measurement of [foreground, resumed]) {
      expect(auroraTimes(measurement.start.animations)).toHaveLength(5);
      if (!mature) {
        expect(starTimes(measurement.start.animations)).toHaveLength(0);
        expect(auroraTimes(measurement.end.animations)).toEqual(auroraTimes(measurement.start.animations));
        continue;
      }
      expect(starTimes(measurement.start.animations).length).toBeGreaterThan(0);
      for (const times of [auroraTimes, starTimes]) {
        const start = times(measurement.start.animations);
        const end = times(measurement.end.animations);
        expect(end).toHaveLength(start.length);
        end.forEach((time, index) => expect(time - start[index]!).toBeGreaterThan(4_000));
      }
    }
    for (const measurement of [background, ...(backgroundContinuation ? [backgroundContinuation] : [])]) {
      expect(auroraTimes(measurement.start.animations)).toHaveLength(5);
      expect(starTimes(measurement.start.animations).length).toBe(mature ? starTimes(foreground.start.animations).length : 0);
      for (const times of [auroraTimes, starTimes]) {
        expect(times(measurement.end.animations)).toEqual(times(measurement.start.animations));
      }
    }
    for (const measurement of [foreground, background, ...(backgroundContinuation ? [backgroundContinuation] : []), resumed]) {
      expect(measurement.start.visibility).toBe("visible");
      expect(measurement.end.visibility).toBe("visible");
      expect(measurement.end.mountedRows).toBeLessThan(24);
      const start = measurement.start.animations.find((animation) => animation.name === "ultra-reasoning-comet");
      const end = measurement.end.animations.find((animation) => animation.name === "ultra-reasoning-comet");
      expect(start?.state).toBe("running");
      expect(end?.state).toBe("running");
      expect(Number(end?.time) - Number(start?.time)).toBeGreaterThan(4_000);
      if (mature) {
        expect(measurement.end.counters.intervalCallbacks - measurement.start.counters.intervalCallbacks).toBeGreaterThanOrEqual(4);
        expect(measurement.end.elapsedLabels).not.toEqual(measurement.start.elapsedLabels);
      }
    }
    expect(fixture.rendererErrors).toEqual([]);
  } finally { await fixture.close(); }
});
}
