// @inertia-e2e-resource isolated
import { expect, test } from "@playwright/test";
import { appendFile, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import WebSocket from "ws";

import type { ProviderInfo, ServerEvent } from "../../src/shared/contracts";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import { chatDetailsToggle } from "./support/chat-details";
import { closeWorkspaceTools, ensureWorkspaceTools, selectWorkspaceTool } from "./support/workspace-tools";

const usageCodexAppServer = `
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const readline = require("node:readline");
appendFileSync(join(__dirname, "codex-calls.log"), process.argv.slice(2).join(" ") + "\\n");
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
if (process.argv[2] === "--help") {
  process.stdout.write("Usage: codex app-server [OPTIONS] - Run the app server\\n");
  process.exit(0);
}
const quotaMode = () => {
  try { return readFileSync(join(__dirname, "quota-mode"), "utf8").trim(); } catch { return "fail"; }
};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === "initialize") {
    send({ id: message.id, result: { userAgent: "usage-refresh-fixture" } });
    return;
  }
  if (message.method === "model/list") {
    send({ id: message.id, result: { data: [{ id: "fixture", model: "fixture", displayName: "Fixture", isDefault: true }], nextCursor: null } });
    return;
  }
  if (message.method === "account/rateLimits/read") {
    const mode = quotaMode();
    const respond = () => {
      if (mode.startsWith("ok")) {
        send({ id: message.id, result: { rateLimits: {
          limitId: "codex",
          primary: { usedPercent: 38, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 7200 },
          secondary: { usedPercent: 11, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 400000 },
        }, rateLimitsByLimitId: null } });
      } else {
        send({ id: message.id, error: { code: -32000, message: "usage unavailable" } });
      }
    };
    if (!mode.endsWith("slow")) {
      respond();
      return;
    }
    const gate = setInterval(() => {
      if (!existsSync(join(__dirname, "quota-release"))) return;
      clearInterval(gate);
      respond();
    }, 25);
    return;
  }
  send({ id: message.id, result: {} });
});
`;

let app!: AppFixture;

test.beforeAll(async () => {
  app = await createAppFixture({
    name: "usage-refresh",
    initialState: "conversation",
    codexAppServerSource: usageCodexAppServer,
    beforeLaunch: async ({ workspaceDirectory }) => {
      await writeFile(join(workspaceDirectory, "quota-mode"), "fail", "utf8");
      await appendFile(
        join(workspaceDirectory, ".git", "info", "exclude"),
        "quota-mode\nquota-release\ncodex-calls.log\n",
        "utf8",
      );
    },
  });
});

test.afterAll(async () => {
  await app.close();
});

async function detectionProbes(): Promise<number> {
  const calls = await readFile(join(app.workspaceDirectory, "codex-calls.log"), "utf8").catch(() => "");
  return calls.split("\n").filter((call) => call === "--help").length;
}

async function waitForCodexDiscovery(): Promise<void> {
  const { websocketUrl } = await app.runtimeSnapshot();
  if (!websocketUrl) throw new Error("Fixture runtime is unavailable.");
  const socket = new WebSocket(websocketUrl, { origin: "inertia://bundle", maxPayload: 4 * 1024 * 1024 });
  let codex: ProviderInfo | undefined;
  let socketError: Error | undefined;
  socket.on("error", (error) => { socketError = error; });
  socket.on("message", (data) => {
    const frame = JSON.parse(data.toString()) as ServerEvent;
    const event = frame.type === "runtime.event" ? frame.event : frame;
    if (event.type === "server.welcome" || event.type === "snapshot.updated") {
      codex = event.snapshot.providers.find(({ id }) => id === "codex");
    }
  });
  try {
    await expect.poll(() => {
      if (socketError) throw socketError;
      const quota = codex?.metadataState.rateLimits;
      return codex?.canRun === true && Boolean(quota?.lastAttemptedAt) && quota?.refreshing === false;
    }, { timeout: 30_000 }).toBe(true);
  } finally {
    socket.terminate();
  }
}

test("Refresh usage shows its progress, reports a failed read and reads only quota", async () => {
  const { page } = app;
  const panel = await ensureWorkspaceTools(page);
  await selectWorkspaceTool(panel, "Usage");
  const usage = page.getByRole("region", { name: "Usage", exact: true });
  const refresh = usage.getByRole("button", { name: "Refresh usage" });
  await expect(refresh).toBeEnabled({ timeout: 30_000 });
  await waitForCodexDiscovery();
  const probesBefore = await detectionProbes();

  await writeFile(join(app.workspaceDirectory, "quota-mode"), "fail-slow", "utf8");
  await refresh.click();
  const pending = usage.getByRole("button", { name: "Refreshing…" });
  await expect(pending).toBeDisabled();
  await expect(usage.locator(".workspace-surface-heading small")).toHaveText("Refreshing");
  await writeFile(join(app.workspaceDirectory, "quota-release"), "", "utf8");
  await expect(usage.getByRole("status")).toHaveText("Could not refresh. Showing cached usage.");
  await expect(refresh).toBeEnabled();

  await writeFile(join(app.workspaceDirectory, "quota-mode"), "ok-slow", "utf8");
  await rm(join(app.workspaceDirectory, "quota-release"));
  await refresh.click();
  await expect(pending).toBeDisabled();
  await writeFile(join(app.workspaceDirectory, "quota-release"), "", "utf8");
  await expect(usage.getByRole("status")).toHaveCount(0);
  await expect(usage.getByText("62% left")).toBeVisible();
  await expect(usage.getByText("89% left")).toBeVisible();
  await expect(usage.locator(".workspace-surface-heading small")).toHaveText("Current");
  await expect(usage.getByRole("button", { name: /Refresh/u })).toHaveCount(0);
  expect(await detectionProbes()).toBe(probesBefore);
  expect(app.rendererErrors).toEqual([]);
});

test("Chat details lists the route's limits under dense rows and opens Usage from them", async () => {
  const { page } = app;
  await closeWorkspaceTools(page);
  const toggle = chatDetailsToggle(page);
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const card = page.locator(".chat-details-card");
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: /^Branch /u })).toBeVisible();
  const session = card.getByRole("button", { name: "Session: 62% left", exact: true });
  await expect(session).toBeVisible();
  await expect(card.getByRole("button", { name: "Weekly: 89% left", exact: true })).toBeVisible();
  await expect(card.locator('[data-chat-details-meter="limit"]')).toHaveCount(2);
  await expect(card.getByRole("button", { name: "Add action", exact: true })).toBeVisible();
  await expect(card.getByText("Uncommitted")).toHaveCount(0);

  const geometry = await card.evaluate((element) => {
    const box = (selector: string): DOMRect => {
      const target = element.querySelector<HTMLElement>(selector);
      if (!target) throw new Error(`Missing ${selector}`);
      return target.getBoundingClientRect();
    };
    const within = (inner: DOMRect, outer: DOMRect): boolean =>
      inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5
      && inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5;
    const header = box(".chat-details-header .chat-details-row");
    const branchRow = box(".chat-details-row-group");
    return {
      header: Math.round(header.height),
      branch: Math.round(branchRow.height),
      addAction: Math.round(box(".chat-details-row.is-muted").height),
      meters: [...element.querySelectorAll<HTMLElement>('[data-chat-details-meter="limit"]')]
        .map((meter) => Math.round(meter.getBoundingClientRect().height)),
      openFolderInHeader: within(box('.chat-details-header [aria-label="Open folder"]'), header),
      gitMenuInBranchRow: within(box('[aria-label="More Git actions"]'), branchRow),
    };
  });
  expect(geometry).toEqual({
    header: 28,
    branch: 28,
    addAction: 28,
    meters: [32, 32],
    openFolderInHeader: true,
    gitMenuInBranchRow: true,
  });

  await session.click();
  await expect(page.getByRole("region", { name: "Usage", exact: true })).toBeVisible();
  expect(app.rendererErrors).toEqual([]);
});
