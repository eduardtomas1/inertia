import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";

import { COMPOSER_LABEL_STEPS } from "../../../src/renderer/src/components/composer/useComposerLabelRoom";
import { RuntimeStore } from "../../../src/server/database";
import { providerNativeMetadataScope } from "../../../src/server/provider/metadata";
import { providerNativeModelSelection } from "../../../src/shared/model-routing";
import type { AppFixture } from "./app-fixture";

const execFileAsync = promisify(execFile);

export async function expectHoverBackground(page: Page, button: Locator): Promise<string> {
  await page.mouse.move(0, 0);
  await expect.poll(() => button.evaluate((element) => element.matches(":hover"))).toBe(false);
  const idleBackground = await button.evaluate((element) => getComputedStyle(element).backgroundColor);
  await expect.poll(async () => {
    await page.mouse.move(0, 0);
    await button.hover();
    return button.evaluate((element, idle) =>
      element.matches(":hover") && getComputedStyle(element).backgroundColor !== idle,
    idleBackground);
  }).toBe(true);
  return idleBackground;
}

async function paintedSurface(layer: Locator): Promise<{ filter: string; paint: number[]; raised: number[] }> {
  return await layer.evaluate((element) => {
    const style = getComputedStyle(element);
    const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const paint = (color: string): number[] => {
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = color;
      probe.fillRect(0, 0, 1, 1);
      return [...probe.getImageData(0, 0, 1, 1).data];
    };
    return {
      filter: style.backdropFilter,
      paint: paint(style.backgroundColor),
      raised: paint(style.getPropertyValue("--surface-raised").trim()),
    };
  });
}

export async function expectGlassLayer(layer: Locator, alpha: number, filter: string): Promise<void> {
  const page = layer.page();
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-transparency", value: "no-preference" }],
  });
  let sample: Awaited<ReturnType<typeof paintedSurface>>;
  try {
    sample = await paintedSurface(layer);
  } finally {
    await session.detach();
  }
  expect(sample.filter).toBe(filter);
  sample.paint.slice(0, 3).forEach((channel, index) => {
    expect(Math.abs(channel - sample.raised[index]!)).toBeLessThanOrEqual(2);
  });
  expect(Math.abs(sample.paint[3]! - Math.round(alpha * 255))).toBeLessThanOrEqual(2);
}

export async function expectSolidRow(row: Locator): Promise<void> {
  const alpha = await row.evaluate((element) => {
    const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    probe.fillStyle = getComputedStyle(element).backgroundColor;
    probe.fillRect(0, 0, 1, 1);
    return probe.getImageData(0, 0, 1, 1).data[3];
  });
  expect(alpha).toBe(255);
}

export async function expectSolidComposerSurface(dock: Locator): Promise<void> {
  const sample = await paintedSurface(dock.locator(".composer-surface"));
  expect(sample.filter).toBe("none");
  expect(sample.paint).toEqual(sample.raised);
  expect(sample.paint[3]).toBe(255);
}

export async function expectRoundSendHover(page: Page, send: Locator): Promise<void> {
  const face = () => send.evaluate((button: HTMLElement) => {
    const paint = (token: string): string => {
      const probe = document.createElement("span");
      probe.style.backgroundColor = `var(${token})`;
      button.append(probe);
      const value = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return value;
    };
    const style = getComputedStyle(button);
    return {
      width: button.offsetWidth,
      height: button.offsetHeight,
      radius: style.borderTopLeftRadius,
      transform: style.transform,
      field: getComputedStyle(button, "::before").transform,
      icon: Math.round(button.querySelector("svg")!.getBoundingClientRect().width),
      accent: style.backgroundColor === paint("--send-core"),
    };
  });
  await page.mouse.move(4, 4);
  expect(await face()).toEqual({ width: 32, height: 32, radius: "50%", transform: "none", field: "none", icon: 16, accent: true });
  await send.hover();
  await expect.poll(async () => (await face()).transform).toBe("matrix(1, 0, 0, 1, 0, -1)");
  expect((await face()).accent).toBe(true);
  await page.mouse.move(4, 4);
  await expect.poll(async () => (await face()).transform).toBe("none");
  await expect.poll(async () => (await face()).field).toBe("none");
}

export async function expectSettingChips(settingFamily: Locator): Promise<void> {
  const settingGeometry = await settingFamily.evaluate((element) => {
    const mutedInk = (): string => {
      const probe = document.createElement("span");
      probe.style.color = "var(--text-muted)";
      element.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const style = getComputedStyle(element);
    const controls = [...element.querySelectorAll<HTMLButtonElement>(
      "button[data-composer-setting]",
    )];
    const muted = mutedInk();
    return {
      borderLeft: style.borderLeftWidth,
      borderRight: style.borderRightWidth,
      gap: style.columnGap,
      settings: controls.map((control) => control.dataset.composerSetting),
      anatomy: controls.map((control) => [...control.children].map((child) =>
        child.classList.contains("composer-setting-icon")
          ? `icon ${Math.round(child.getBoundingClientRect().width)}`
          : child.tagName.toLowerCase() === "svg" ? "other icon" : "label").join(" + ")),
      fontWeights: controls.map((control) => getComputedStyle(control).fontWeight),
      mutedInk: controls.map((control) => getComputedStyle(control).color === muted),
      separators: [...element.querySelectorAll(".composer-setting-control")].map((control) =>
        getComputedStyle(control, "::before").content),
      heights: controls.map((control) =>
        control.getBoundingClientRect().height),
      footerHeight: Number.parseFloat(style.getPropertyValue("--composer-footer-height")),
      borders: controls.map((control) =>
        getComputedStyle(control).borderTopWidth),
      fontSizes: controls.map((control) =>
        getComputedStyle(control).fontSize),
    };
  });
  expect(settingGeometry.borderLeft).toBe("0px");
  expect(settingGeometry.borderRight).toBe("0px");
  expect(new Set(settingGeometry.heights)).toEqual(new Set([settingGeometry.footerHeight]));
  expect(new Set(settingGeometry.borders)).toEqual(new Set(["0px"]));
  expect(new Set(settingGeometry.fontSizes).size).toBe(1);
  expect(settingGeometry.gap).toBe("4px");
  expect(settingGeometry.anatomy).toEqual(settingGeometry.settings.map(() => "icon 14 + label"));
  expect(new Set(settingGeometry.fontWeights)).toEqual(new Set(["400"]));
  expect(new Set(settingGeometry.mutedInk)).toEqual(new Set([true]));
  expect(new Set(settingGeometry.separators)).toEqual(new Set(["none"]));
}

export async function fixtureCheckoutLabel(
  workspaceDirectory: string,
): Promise<string> {
  const { stdout } = await execFileAsync(
    "git",
    ["rev-parse", "--abbrev-ref", "HEAD"],
    { cwd: workspaceDirectory },
  );
  const branch = stdout.trim();
  if (!branch) throw new Error("Composer fixture checkout is unavailable.");
  return branch === "HEAD" ? "Detached HEAD" : branch;
}

export function loadComposerResponsiveFixture(
  databasePath: string,
  workspaceDirectory: string,
): {
  originalProject: ReturnType<RuntimeStore["shellSnapshot"]>["projects"][number];
  restore: () => void;
} {
  const store = new RuntimeStore(databasePath, workspaceDirectory, {
    recoverInterruptedRuns: false,
  });
  const snapshot = store.shellSnapshot();
  const originalProject = snapshot.projects.find(
    ({ id }) => id === snapshot.activeProjectId,
  );
  store.close();
  if (!originalProject) throw new Error("Composer project fixture is unavailable.");
  return {
    originalProject,
    restore: () => {
      const cleanup = new RuntimeStore(databasePath, workspaceDirectory, {
        recoverInterruptedRuns: false,
      });
      cleanup.updateSettings({
        theme: snapshot.settings.theme,
        interfaceScale: snapshot.settings.interfaceScale,
        responseDensity: snapshot.settings.responseDensity,
      });
      cleanup.updateProject(originalProject.id, { name: originalProject.name });
      cleanup.close();
    },
  };
}

interface ComposerResponsiveHelpersInput {
  databasePath: string;
  workspaceDirectory: string;
  projectId: string;
  page: Page;
  testInfo: TestInfo;
}

export function createComposerResponsiveHelpers({
  databasePath,
  workspaceDirectory,
  projectId,
  page,
  testInfo,
}: ComposerResponsiveHelpersInput): {
  updateAppearance: (
    theme: "light" | "dark",
    interfaceScale: "compact" | "default" | "large",
    responseDensity: "compact" | "comfortable",
  ) => void;
  updateProjectName: (name: string) => void;
  setWorkspaceTools: (open: boolean) => Promise<void>;
  capture: (label: string) => Promise<void>;
} {
  return {
    updateAppearance: (theme, interfaceScale, responseDensity) => {
      const store = new RuntimeStore(databasePath, workspaceDirectory, {
        recoverInterruptedRuns: false,
      });
      store.updateSettings({ theme, interfaceScale, responseDensity });
      store.close();
    },
    updateProjectName: (name) => {
      const store = new RuntimeStore(databasePath, workspaceDirectory, {
        recoverInterruptedRuns: false,
      });
      store.updateProject(projectId, { name });
      store.close();
    },
    setWorkspaceTools: async (open) => {
      const visiblePanel = page.locator(".workspace-panel:visible").first();
      const panelIsVisible = await visiblePanel.count() > 0;
      if (panelIsVisible === open) return;
      await page.locator(
        "[data-panel-layout-controls] [data-right-panel-toggle]",
      ).click();
      if (open) {
        await page.locator(".workspace-panel:visible").first()
          .waitFor({ state: "visible" });
        return;
      }
      await page.locator(".workspace-panel:visible")
        .waitFor({ state: "hidden" });
    },
    capture: async (label) => {
      const screenshot = testInfo.outputPath(`${label}.png`);
      await page.screenshot({
        animations: "disabled",
        path: screenshot,
        scale: "device",
      });
      await testInfo.attach(label, {
        path: screenshot,
        contentType: "image/png",
      });
    },
  };
}

export async function exerciseComposerQueue({
  databasePath,
  workspaceDirectory,
  page,
  capture,
}: {
  databasePath: string;
  workspaceDirectory: string;
  page: Page;
  capture: (label: string) => Promise<void>;
}): Promise<void> {
  const store = new RuntimeStore(databasePath, workspaceDirectory, {
    recoverInterruptedRuns: false,
  });
  const conversationId = store.shellSnapshot().activeConversationId;
  if (!conversationId) {
    store.close();
    throw new Error("Composer queue fixture has no active conversation.");
  }
  const itemId = randomUUID();
  const originalStatus = store.conversation(conversationId).status;
  try {
    store.updateConversation(conversationId, { status: "running" });
    store.orchestration.queue.enqueue({
      conversationId,
      itemId,
      content: "After this pass, update the release notes and run the full gate",
    });
  } finally {
    store.close();
  }
  await page.reload();
  try {
    const dock = page.getByRole("region", { name: "Message composer" });
    const queueList = page.getByRole("list", { name: "Queued messages" });
    await expect(queueList).toBeVisible();
    await queueList.scrollIntoViewIfNeeded();
    await expect(dock.getByRole("button", { name: "Stop agent" })).toBeVisible();
    expect(await dock.evaluate((element) => {
      const dockBounds = element.getBoundingClientRect();
      const queueBounds = (element.querySelector<HTMLElement>(".composer-queue")
        ?? document.querySelector<HTMLElement>(".timeline-queue-slot .composer-queue [role='list']"))
        ?.getBoundingClientRect();
      return {
        queueAboveDock: Boolean(queueBounds && queueBounds.bottom <= dockBounds.top),
        queueFitsDock: Boolean(queueBounds
          && queueBounds.left >= dockBounds.left - 1
          && queueBounds.right <= dockBounds.right + 1),
        dockFits: element.scrollWidth <= element.clientWidth + 1,
      };
    })).toEqual({ queueAboveDock: true, queueFitsDock: true, dockFits: true });
    await capture("composer-queue-light-default-1440x920");
  } finally {
    const cleanup = new RuntimeStore(databasePath, workspaceDirectory, {
      recoverInterruptedRuns: false,
    });
    try {
      try {
        cleanup.orchestration.queue.cancel({
          conversationId,
          itemId,
          reason: "user",
        });
      } catch {}
      cleanup.updateConversation(conversationId, { status: originalStatus });
    } finally {
      cleanup.close();
    }
    await page.reload();
  }
  await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
}

export async function inspectLongComposerHeading(
  heading: Locator,
): Promise<{
  contained: boolean;
  fits: boolean;
  fontSize: number;
  wraps: boolean;
  projectDecoration: string;
  projectDecorationStyle: string;
}> {
  return await heading.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const transcript = element.closest<HTMLElement>(".message-scroll")
      ?.getBoundingClientRect();
    const projectName = element.querySelector<HTMLElement>(
      ".empty-thread-project",
    );
    const headingStyle = getComputedStyle(element);
    const projectStyle = projectName ? getComputedStyle(projectName) : null;
    return {
      contained: Boolean(
        transcript
        && bounds.left >= transcript.left - 1
        && bounds.right <= transcript.right + 1
      ),
      fits: element.scrollWidth <= element.clientWidth + 1,
      fontSize: Number.parseFloat(headingStyle.fontSize),
      wraps: bounds.height > Number.parseFloat(headingStyle.lineHeight) * 1.5,
      projectDecoration: projectStyle?.textDecorationLine ?? "",
      projectDecorationStyle: projectStyle?.textDecorationStyle ?? "",
    };
  });
}

export function seedLongestComposerLabels(databasePath: string, workspaceDirectory: string): () => void {
  const store = new RuntimeStore(databasePath, workspaceDirectory, { recoverInterruptedRuns: false });
  const cachedAt = new Date().toISOString();
  try {
    const conversationId = store.shellSnapshot().activeConversationId;
    if (!conversationId) throw new Error("Composer conversation fixture is unavailable.");
    const original = store.conversation(conversationId);
    store.saveProviderMetadata({
      scope: providerNativeMetadataScope("codex"),
      models: [{
        id: "gpt-5.6-sol",
        label: "Sol",
        description: "Model with the longest composer chip labels.",
        isDefault: true,
        inputModalities: ["text"],
        reasoningOptions: [
          { value: "high", label: "High", description: "Thorough reasoning." },
          { value: "xhigh", label: "Extra high", description: "Maximum reasoning." },
        ],
        defaultReasoningEffort: "high",
        fastMode: { providerValue: "priority", label: "Fast", description: "Faster replies.", isDefault: false },
      }],
      modelsUpdatedAt: cachedAt,
      modelsLastAttemptedAt: cachedAt,
      modelsProvenance: "provider",
      modelsStale: false,
      rateLimits: [],
      rateLimitsUpdatedAt: null,
      rateLimitsLastAttemptedAt: null,
      rateLimitsProvenance: null,
      rateLimitsStale: false,
    });
    store.updateConversation(conversationId, {
      providerId: "codex",
      modelSelection: providerNativeModelSelection({ providerId: "codex", modelId: "gpt-5.6-sol", alias: "Sol", reasoningEffort: "xhigh" }),
      accessMode: "auto-edit",
    });
    return () => {
      const cleanup = new RuntimeStore(databasePath, workspaceDirectory, { recoverInterruptedRuns: false });
      cleanup.updateConversation(conversationId, {
        providerId: original.providerId,
        modelSelection: original.modelSelection,
        accessMode: original.accessMode,
      });
      cleanup.close();
    };
  } finally {
    store.close();
  }
}

export async function recycleRuntimeAndWait(app: AppFixture): Promise<void> {
  const before = await app.runtimeSnapshot();
  await app.recycleRuntime();
  await expect.poll(async () => {
    const current = await app.runtimeSnapshot();
    return current.phase === "ready" && current.generation > before.generation;
  }, { timeout: 10_000 }).toBe(true);
  await expect(app.page.locator(".app-shell")).toHaveAttribute("data-connection-status", "online", { timeout: 10_000 });
}

async function resizeToComposerWidth(
  page: Page,
  resizeWindow: AppFixture["resizeWindow"],
  dock: Locator,
  target: number,
): Promise<number> {
  const width = async (): Promise<number> => Math.round(await dock.evaluate((element) => element.getBoundingClientRect().width));
  let low = 900;
  let high = 1600;
  let measured = 0;
  while (low <= high) {
    const windowWidth = Math.floor((low + high) / 2);
    await resizeWindow(windowWidth, 820);
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
    measured = await width();
    if (measured === target) return measured;
    if (measured < target) low = windowWidth + 1;
    else high = windowWidth - 1;
  }
  return measured;
}

const FOOTER_CONTROLS = [
  /^(?:Branch|Checkout context differs|Detached HEAD)/u,
  /^Choose work mode/u,
  /^Choose model/u,
  /^Choose project access/u,
] as const;

export async function expectEveryComposerControl(dock: Locator, { reasoningLevels }: { reasoningLevels: boolean }): Promise<void> {
  const footer = dock.getByRole("group", { name: "Composer controls" });
  await expect(footer.getByRole("button", { name: /^Choose reasoning level/u }).filter({ visible: true })).toHaveCount(reasoningLevels ? 1 : 0);
  for (const name of FOOTER_CONTROLS) await expect(footer.getByRole("button", { name })).toBeVisible();
  await expect(footer.locator(".usage-popover-trigger")).toBeVisible();
  await expect(footer.getByRole("button", { name: "More tools", exact: true })).toBeVisible();
  const row = await inspectComposerFooter(dock);
  expect(row.steps).toEqual(COMPOSER_LABEL_STEPS.slice(0, row.steps.length));
  expect(row, `footer with ${row.steps.join(", ") || "every label"}`).toMatchObject({ outside: [], overlapping: [], wrapped: [], lowerRowIsTools: true });
}

interface ComposerFooterRow {
  steps: string[];
  rows: number;
  labels: string[];
  outside: string[];
  overlapping: string[];
  wrapped: string[];
  lowerRowIsTools: boolean;
}

async function inspectComposerFooter(dock: Locator): Promise<ComposerFooterRow> {
  return await dock.evaluate((element) => {
    const footer = element.querySelector<HTMLElement>(".composer-toolbar")!;
    const bounds = footer.getBoundingClientRect();
    const shown = (node: Element): boolean => node.getClientRects().length > 0;
    const describe = (node: HTMLElement): string => node.getAttribute("aria-label") ?? node.className;
    const controls = [...footer.querySelectorAll<HTMLElement>("button")]
      .filter((node) => shown(node) && !node.closest(".composer-popover, .usage-popover, [role='menu'], [role='dialog']"));
    const boxes = controls.map((control) => ({ name: describe(control), box: control.getBoundingClientRect() }));
    const rows = new Set(boxes.map(({ box }) => Math.round((box.top + box.bottom) / 2)));
    const lowest = Math.max(...rows);
    const inTools = (control: HTMLElement): boolean => control.closest(".composer-tools-rail") !== null;
    return {
      steps: (footer.dataset.compact ?? "").split(" ").filter(Boolean),
      rows: rows.size,
      lowerRowIsTools: rows.size === 1 || controls.every((control, index) => {
        const { box } = boxes[index]!;
        return inTools(control) === (Math.round((box.top + box.bottom) / 2) === lowest);
      }),
      labels: [...footer.querySelectorAll<HTMLElement>(".composer-setting-value, .selected-model-chip-label")]
        .filter((label) => shown(label) && label.getBoundingClientRect().width > 1)
        .map((label) => label.textContent ?? ""),
      outside: boxes.filter(({ box }) => box.left < bounds.left - 1 || box.right > bounds.right + 1 || box.bottom > bounds.bottom + 1)
        .map(({ name }) => name),
      overlapping: boxes.filter(({ box }, index) => boxes.some(({ box: other }, position) => position > index
        && Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1
        && Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 1))
        .map(({ name }) => name),
      wrapped: controls.filter((control) => [...control.querySelectorAll("span, code")].some((label) => label.getClientRects().length > 1))
        .map(describe),
    };
  });
}

async function inspectComposerAnatomy(dock: Locator): Promise<{
  rows: string[];
  entry: string[];
  entryPadding: string;
  entryCentersAligned: boolean;
  footerHeight: number;
  footer: string[];
  controls: string[];
  overflowSize: number;
  footerCentersAligned: boolean;
  attachSize: number;
  sendSize: number;
  insideOneBox: boolean;
  edgeOffsets: number[];
  sendAtRest: { ariaDisabled: string | null; disabled: boolean; emptyFill: boolean; mutedArrow: boolean };
}> {
  return await dock.evaluate((element) => {
    const shown = (node: Element | null): node is HTMLElement => node instanceof HTMLElement
      && getComputedStyle(node).display !== "none" && node.getBoundingClientRect().width > 0;
    const paint = (property: "color" | "background-color", token: string): string => {
      const probe = document.createElement("span");
      probe.style.setProperty(property, `var(${token})`);
      element.append(probe);
      const value = getComputedStyle(probe).getPropertyValue(property);
      probe.remove();
      return value;
    };
    const centre = (node: Element): number => {
      const bounds = node.getBoundingClientRect();
      return bounds.top + bounds.height / 2;
    };
    const aligned = (nodes: Element[]): boolean => {
      const centres = nodes.map(centre);
      return Math.max(...centres) - Math.min(...centres) <= 1;
    };
    const entry = element.querySelector<HTMLElement>(":scope > .composer-entry")!;
    const toolbar = element.querySelector<HTMLElement>(":scope > .composer-toolbar")!;
    const rail = toolbar.querySelector<HTMLElement>(".composer-primary-rail")!;
    const attach = entry.querySelector<HTMLElement>(".composer-attach-actions .icon-button")!;
    const send = entry.querySelector<HTMLButtonElement>(".composer-input-actions .send-button")!;
    const textarea = entry.querySelector<HTMLTextAreaElement>("textarea")!;
    const tools = toolbar.querySelector<HTMLElement>(".composer-tools-rail > .composer-tools-toggle")!;
    const surface = element.querySelector(":scope > .composer-surface")!.getBoundingClientRect();
    const textStart = textarea.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(textarea).paddingLeft);
    const branch = toolbar.querySelector<HTMLElement>(".composer-branch-control button")!;
    const ink = (icon: Element): { left: number; right: number } => {
      const parts = [...icon.querySelectorAll("path, line, circle")].map((part) => part.getBoundingClientRect());
      return { left: Math.min(...parts.map(({ left }) => left)), right: Math.max(...parts.map(({ right }) => right)) };
    };
    const branchLabel = document.createRange();
    branchLabel.selectNodeContents(branch.querySelector(":scope > :is(span, code):last-child")!);
    const sendStyle = getComputedStyle(send);
    return {
      rows: [...element.children]
        .filter((child) => shown(child) && child.getBoundingClientRect().height > 0 && !child.matches(".composer-surface, .composer-ultra-glow"))
        .map((child) => child.matches(".composer-entry") ? "entry" : child.matches(".composer-toolbar") ? "footer" : child.className),
      entry: [...entry.children].filter(shown).map((child) => child.matches(".composer-attach-actions")
        ? "attach"
        : child.matches(".composer-input-zone") ? "input" : child.matches(".composer-input-actions") ? "actions" : child.className),
      entryPadding: getComputedStyle(entry).padding,
      entryCentersAligned: aligned([attach, textarea, send]),
      footerHeight: toolbar.getBoundingClientRect().height,
      footer: [...toolbar.children].filter(shown).map((child) => child.matches(".composer-context-rail")
        ? "context"
        : child.matches(".composer-primary-rail") ? "controls" : child === tools.parentElement ? "tools" : child.className),
      controls: [...rail.children].filter(shown).map((child) => child.matches(".composer-options")
        ? "options"
        : child.matches(".composer-actions") ? "usage" : child.className),
      overflowSize: Math.round(tools.getBoundingClientRect().width),
      footerCentersAligned: aligned([...toolbar.querySelectorAll<HTMLElement>("button")].filter(shown)),
      attachSize: attach.offsetWidth,
      sendSize: send.offsetWidth,
      insideOneBox: [entry, toolbar].every((row) => {
        const bounds = row.getBoundingClientRect();
        return bounds.left >= surface.left && bounds.right <= surface.right && bounds.top >= surface.top && bounds.bottom <= surface.bottom;
      }),
      edgeOffsets: [
        ink(attach.querySelector("svg")!).left - ink(branch.querySelector(".composer-setting-icon")!).left,
        textStart - branchLabel.getBoundingClientRect().left,
        send.getBoundingClientRect().right - ink(tools.querySelector("svg")!).right,
      ],
      sendAtRest: {
        ariaDisabled: send.getAttribute("aria-disabled"),
        disabled: send.disabled,
        emptyFill: sendStyle.backgroundColor === paint("background-color", "--send-empty"),
        mutedArrow: sendStyle.color === paint("color", "--send-empty-glyph"),
      },
    };
  });
}

async function expectBranchChip(dock: Locator, branch: string): Promise<void> {
  const checkout = dock.getByRole("group", { name: "Chat checkout context" });
  const chip = checkout.getByRole("button", { name: `Branch ${branch}`, exact: true });
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute("title", branch);
  expect(await chip.evaluate((button) => {
    const context = button.closest(".composer-checkout-context")!;
    const footer = context.closest(".composer-toolbar")!;
    const chips = [...footer.querySelectorAll<HTMLElement>("button.composer-chip")]
      .filter((node) => getComputedStyle(node).display !== "none" && node.getBoundingClientRect().width > 0);
    const icon = button.querySelector(".composer-setting-icon")!.getBoundingClientRect();
    return {
      first: footer.firstElementChild === context.parentElement && context.previousElementSibling === null,
      leftOfControls: button.getBoundingClientRect().right <= footer.querySelector(".composer-primary-rail")!.getBoundingClientRect().left + 1,
      icon: Math.round(icon.width),
      chevrons: button.querySelectorAll("svg").length - 1,
      weight: getComputedStyle(button).fontWeight,
      heights: new Set(chips.map((node) => Math.round(node.getBoundingClientRect().height))).size,
    };
  })).toEqual({ first: true, leftOfControls: true, icon: 14, chevrons: 0, weight: "400", heights: 1 });
  await chip.click();
  await expect(dock.page().getByRole("menu", { name: "Branches" })).toBeVisible();
  await dock.page().keyboard.press("Escape");
  await expect(dock.page().getByRole("menu", { name: "Branches" })).toBeHidden();
}

export async function expectRestingComposerAnatomy(dock: Locator, branch: string): Promise<void> {
  await expect(dock.getByRole("button", { name: `Branch ${branch}`, exact: true })).toBeVisible();
  const { edgeOffsets, ...anatomy } = await inspectComposerAnatomy(dock);
  expect(Math.max(...edgeOffsets.map(Math.abs)), `edge offsets ${edgeOffsets.join(", ")}`).toBeLessThanOrEqual(1);
  expect(anatomy).toEqual({
    rows: ["entry", "footer"],
    entry: ["attach", "input", "actions"],
    entryPadding: "8px 14px",
    entryCentersAligned: true,
    footerHeight: 35,
    footer: ["context", "controls", "tools"],
    controls: ["options", "usage"],
    overflowSize: 26,
    footerCentersAligned: true,
    attachSize: 28,
    sendSize: 32,
    insideOneBox: true,
    sendAtRest: { ariaDisabled: "true", disabled: false, emptyFill: true, mutedArrow: true },
  });
  await expectBranchChip(dock, branch);
  const page = dock.page();
  const send = dock.getByRole("button", { name: "Send message" });
  const textbox = dock.getByRole("textbox", { name: "Message" });
  await send.hover({ force: true });
  expect(await send.evaluate((button) => getComputedStyle(button).transform)).toBe("none");
  await textbox.blur();
  await send.focus();
  await page.keyboard.press("Enter");
  await expect(textbox).toBeFocused();
  await expect(textbox).toHaveValue("");
}

export async function expectLongestLabelsShortenAtLarge(
  page: Page,
  resizeWindow: AppFixture["resizeWindow"],
  { setWorkspaceTools, capture }: Pick<ReturnType<typeof createComposerResponsiveHelpers>, "setWorkspaceTools" | "capture">,
): Promise<void> {
  await resizeWindow(1440, 920);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-interface-scale", "large");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await setWorkspaceTools(false);
  const dock = page.getByRole("region", { name: "Message composer" });
  await expectSolidComposerSurface(dock);
  const fullComposerWidth = await dock.evaluate((element) => element.getBoundingClientRect().width);
  expect(fullComposerWidth).toBeGreaterThanOrEqual(736);
  expect(fullComposerWidth).toBeLessThanOrEqual(742);
  const labelOf: Readonly<Record<string, readonly string[]>> = {
    mode: ["Build"],
    access: ["Auto-accept edits"],
    effort: ["Extra high", "Standard"],
  };
  const inspectLabels = async (width: number): Promise<number> => {
    await expectEveryComposerControl(dock, { reasoningLevels: true });
    await expect(dock.getByRole("button", { name: /^Choose response speed/u })).toBeVisible();
    const row = await inspectComposerFooter(dock);
    expect(row.rows, `composer at ${width}px keeps one footer row`).toBe(1);
    for (const [step, labels] of Object.entries(labelOf)) {
      for (const label of labels) expect(row.labels.includes(label), `${label} at ${width}px`).toBe(!row.steps.includes(step));
    }
    return row.steps.length;
  };
  const fullSteps = await inspectLabels(fullComposerWidth);
  await capture("composer-longest-labels-dark-large-1440x920");
  let widerSteps = fullSteps;
  for (const target of [720, 680, 640]) {
    const width = await resizeToComposerWidth(page, resizeWindow, dock, target);
    expect(Math.abs(width - target), `composer width for ${target}`).toBeLessThanOrEqual(4);
    const steps = await inspectLabels(width);
    expect(steps, `composer at ${width}px gives up at least as many labels as wider`).toBeGreaterThanOrEqual(widerSteps);
    widerSteps = steps;
  }
  expect(widerSteps).toBeGreaterThan(0);
  await capture("composer-longest-labels-shortened-dark-large");
}
