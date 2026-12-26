import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultSettings, type ServerEvent } from "../../src/shared/contracts";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import type { InertiaConnection } from "../../src/renderer/src/hooks/useInertiaConnection";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";

const harness = vi.hoisted(() => ({ connection: null as unknown }));

vi.mock("../../src/renderer/src/hooks/useInertiaConnection", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/renderer/src/hooks/useInertiaConnection")>(),
  useInertiaConnection: () => harness.connection,
}));

const projectId = "61616161-6161-4161-8161-616161616161";
const now = "2026-09-28T10:00:00.000Z";
const preloadProjectId = "71717171-7171-4171-8171-717171717171";

function legacyWelcome(): ServerEvent {
  const { completionSound: _completionSound, ...settings } = defaultSettings;
  return parseServerEvent({
    type: "server.welcome",
    protocolVersion: 1,
    snapshot: {
      projects: [{
        id: projectId,
        name: "Legacy project",
        path: "/workspace/legacy",
        normalizedPath: "/workspace/legacy",
        repositoryIdentity: null,
        repositoryRoot: null,
        repositoryRelativePath: "",
        groupingMode: null,
        gitRepositoryLimit: 64,
        color: "#6366f1",
        status: "ready",
        createdAt: now,
        updatedAt: now,
      }],
      conversations: [],
      runs: [],
      providers: [],
      settings,
      activeProjectId: projectId,
      activeConversationId: null,
    },
  });
}

function preloadWelcome(): ServerEvent {
  return parseServerEvent({
    type: "server.welcome",
    protocolVersion: 1,
    snapshot: {
      projects: [{
        id: preloadProjectId,
        name: "Preload project",
        path: "/workspace/preload",
        normalizedPath: "/workspace/preload",
        repositoryIdentity: null,
        repositoryRoot: null,
        repositoryRelativePath: "",
        groupingMode: null,
        gitRepositoryLimit: 64,
        color: "#6366f1",
        status: "ready",
        createdAt: now,
        updatedAt: now,
      }],
      conversations: [],
      runs: [],
      providers: [],
      settings: defaultSettings,
      activeProjectId: preloadProjectId,
      activeConversationId: null,
    },
  });
}

beforeEach(() => {
  const welcome = legacyWelcome();
  if (welcome.type !== "server.welcome") throw new Error(welcome.type);
  harness.connection = {
    snapshot: welcome.snapshot,
    runtimeGeneration: null,
    status: "online",
    error: null,
    runtimeStopped: null,
    restartRuntime: async () => undefined,
    databaseRecoveryNotice: null,
    dismissDatabaseRecoveryNotice: () => undefined,
    clearError: () => undefined,
    sendCommand: async () => await new Promise<ServerEvent>(() => undefined),
    subscribe: () => () => undefined,
    pendingInteractions: new PendingInteractionStore(),
  } satisfies InertiaConnection;
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: new Proxy({}, {
      get: (_target, key) => {
        if (key === "getPlatform") return () => "darwin";
        if (key === "getDetachedChatWindows") return async () => [];
        if (key === "getPendingDetachedChatDrafts") return async () => [];
        if (typeof key === "string" && key.startsWith("on")) return () => () => undefined;
        return () => new Promise(() => undefined);
      },
    }),
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "inertia");
});

describe("a snapshot from a runtime that predates completion sounds", () => {
  it("renders the workbench with the sound off", async () => {
    const { default: App } = await import("../../src/renderer/src/App");
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent): void => { errors.push(event.error); };
    window.addEventListener("error", onError);
    try {
      render(<App />);
      await act(async () => { await vi.dynamicImportSettled(); });
      expect(await screen.findAllByText("Legacy project")).not.toHaveLength(0);
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(errors).toEqual([]);
  });
});

async function renderPreloadedWorkbench(): Promise<HTMLElement> {
  vi.resetModules();
  const { default: App } = await import("../../src/renderer/src/App");
  const { WindowErrorBoundary } = await import("../../src/renderer/src/components/WindowErrorBoundary");
  const { prefetchFrequentSurfaces } = await import("../../src/renderer/src/components/lazySurfaceLoaders");
  const view = render(<WindowErrorBoundary><App /></WindowErrorBoundary>);
  await act(async () => { await vi.dynamicImportSettled(); });
  await waitFor(() => expect(view.container.querySelector(".sidebar-footer")).not.toBeNull());
  await act(async () => {
    void prefetchFrequentSurfaces();
    await vi.dynamicImportSettled();
  });
  return view.container;
}

function footerButton(container: HTMLElement, name: string): HTMLElement {
  const footer = container.querySelector<HTMLElement>(".sidebar-footer");
  if (!footer) throw new Error("The sidebar footer is missing.");
  const button = [...footer.querySelectorAll<HTMLElement>("button")]
    .find((candidate) => candidate.getAttribute("aria-label") === name || candidate.textContent?.trim() === name);
  if (!button) throw new Error(`The ${name} button is missing.`);
  return button;
}

describe("screens preloaded at idle", () => {
  beforeEach(() => {
    const event = preloadWelcome();
    if (event.type !== "server.welcome") throw new Error(event.type);
    harness.connection = { ...harness.connection as InertiaConnection, snapshot: event.snapshot };
  });

  afterEach(() => {
    vi.doUnmock("../../src/renderer/src/components/TasksView");
  });

  it("opens the Usage popup on its Limits tab on the first commit", async () => {
    const container = await renderPreloadedWorkbench();
    window.localStorage.removeItem("inertia:usage-popup-preferences:v1");

    act(() => { fireEvent.click(footerButton(container, "Usage")); });

    const popup = screen.getByRole("dialog", { name: "Usage" });
    expect(popup.querySelector(".usage-limits-panel")).not.toBeNull();
    expect(screen.queryByLabelText("Loading limits")).toBeNull();
    expect(container.querySelector("#workspace-content")).not.toHaveAttribute("data-view", "usage");
  });

  it("opens Tasks on the first commit", async () => {
    const container = await renderPreloadedWorkbench();
    const tasks = container.querySelector<HTMLElement>(".sidebar-destination-tasks");
    if (!tasks) throw new Error("The Tasks button is missing.");

    act(() => { fireEvent.click(tasks); });

    expect(container.querySelector(".tasks-view")).not.toBeNull();
    expect(container.querySelector(".tasks-view-loading")).toBeNull();
  });

  it("opens Daily work on the first commit", async () => {
    const container = await renderPreloadedWorkbench();

    act(() => { fireEvent.click(footerButton(container, "Daily work")); });

    expect(document.querySelector(".daily-work-dialog")).not.toBeNull();
  });

  it("reports a screen whose code cannot load in its own place", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      vi.doMock("../../src/renderer/src/components/TasksView", () => {
        throw new Error("missing chunk");
      });
      const container = await renderPreloadedWorkbench();
      const tasks = container.querySelector<HTMLElement>(".sidebar-destination-tasks");
      if (!tasks) throw new Error("The Tasks button is missing.");

      await act(async () => {
        fireEvent.click(tasks);
        await vi.dynamicImportSettled();
      });

      expect(await screen.findByRole("alert")).toHaveTextContent("Tasks could not be loaded.");
      expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Reload window" })).toBeNull();
      expect(tasks).toBeInTheDocument();
    } finally {
      error.mockRestore();
    }
  });
});
