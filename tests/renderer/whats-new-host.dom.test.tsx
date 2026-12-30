import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WhatsNewHost } from "../../src/renderer/src/components/WhatsNewHost";
import { RELEASE_SHOWCASES } from "../../src/renderer/src/components/whats-new/releases";
import {
  nativePreviewSuspended,
  NATIVE_PREVIEW_SUSPENSION_CHANGED,
  setNativePreviewSuspension,
} from "../../src/renderer/src/utils/nativePreviewOverlay";
import { installGlobalShortcuts } from "../../src/renderer/src/utils/globalShortcuts";
import { closeWelcomeGuide, openWelcomeGuide } from "../../src/renderer/src/utils/welcomeGuide";
import {
  closeWhatsNew,
  openWhatsNew,
  whatsNewIsOpen,
  whatsNewShouldOpen,
} from "../../src/renderer/src/utils/whatsNew";
import type { AppUpdateStatus } from "../../src/shared/desktop";
import { DEFAULT_APP_KEYBINDINGS } from "../../src/shared/keybindings";
import type { ReleaseHighlightsStatus, ReleaseHighlightVersion } from "../../src/shared/release-highlights";

const chunk = vi.hoisted(() => ({
  loaded: null as unknown,
  pending: [] as Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }>,
}));

vi.mock("../../src/renderer/src/components/whatsNewLoader", () => ({
  loadWhatsNew: Object.assign(
    () => {
      if (chunk.loaded) return Promise.resolve(chunk.loaded);
      const request = new Promise((resolve, reject) => {
        chunk.pending.push({ resolve, reject });
      });
      void request.catch(() => undefined);
      return request;
    },
    { peek: () => chunk.loaded },
  ),
}));

const QUIET_MS = 1_500;
const release = RELEASE_SHOWCASES[0]!;
const version = release.version as ReleaseHighlightVersion;
const releasePage = `https://example.test/releases/${version}`;
let visibility: DocumentVisibilityState = "visible";

function highlights(pendingVersion: ReleaseHighlightVersion | null): ReleaseHighlightsStatus {
  return {
    channel: "stable",
    currentVersion: version,
    pendingVersion,
    releasePages: [{ version, url: releasePage }],
  };
}

function bridge(pendingVersion: ReleaseHighlightVersion | null = version) {
  const api = {
    getReleaseHighlights: vi.fn(async () => highlights(pendingVersion)),
    acknowledgeReleaseHighlights: vi.fn(async () => highlights(null)),
    openExternal: vi.fn(async () => undefined),
  };
  Object.defineProperty(window, "inertia", { configurable: true, value: api });
  return api;
}

function hostProps(overrides: Partial<React.ComponentProps<typeof WhatsNewHost>> = {}) {
  return {
    workspaceReady: true,
    snapshot: null,
    appUpdateStatus: null,
    onOpenSettings: vi.fn(),
    onLoadError: vi.fn(),
    ...overrides,
  };
}

function tree(props: React.ComponentProps<typeof WhatsNewHost>): React.JSX.Element {
  return (
    <>
      <button type="button">Composer</button>
      <textarea aria-label="Message" />
      <WhatsNewHost {...props} />
    </>
  );
}

async function renderHost(props = hostProps()) {
  const view = render(tree(props));
  await act(async () => { await Promise.resolve(); });
  return { ...view, props };
}

async function wait(milliseconds: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
}

function dialog(): HTMLElement | null {
  return screen.queryByRole("dialog");
}

function updateStatus(state: AppUpdateStatus["state"]): AppUpdateStatus {
  return { state, channel: "stable" } as AppUpdateStatus;
}

beforeEach(async () => {
  visibility = "visible";
  chunk.loaded = await import("../../src/renderer/src/components/whats-new/WhatsNew");
  chunk.pending.length = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});

afterEach(() => {
  act(() => {
    closeWhatsNew();
    closeWelcomeGuide();
    setNativePreviewSuspension("test-overlay", false);
  });
  Reflect.deleteProperty(window, "inertia");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("What’s new host", () => {
  it("opens once after the workspace has been quiet, and records the dismissal", async () => {
    const api = bridge();
    await renderHost();

    await wait(QUIET_MS - 1);
    expect(dialog()).toBeNull();
    await wait(1);
    expect(dialog()).toHaveAccessibleName(release.headline);
    expect(nativePreviewSuspended()).toBe(true);
    expect(api.acknowledgeReleaseHighlights).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    await wait(0);

    expect(dialog()).toBeNull();
    expect(whatsNewIsOpen()).toBe(false);
    expect(nativePreviewSuspended()).toBe(false);
    expect(api.acknowledgeReleaseHighlights).toHaveBeenCalledOnce();
    await wait(QUIET_MS * 4);
    expect(dialog()).toBeNull();
    expect(api.getReleaseHighlights).toHaveBeenCalledOnce();
  });

  it("returns focus to the empty message box the person was in", async () => {
    bridge();
    await renderHost();
    const message = screen.getByRole("textbox", { name: "Message" });
    message.focus();

    await wait(QUIET_MS);
    expect(screen.getByRole("button", { name: "Take a look" })).toHaveFocus();
    fireEvent.keyDown(dialog()!, { key: "Escape" });
    await wait(0);

    expect(message).toHaveFocus();
  });

  it("waits again whenever the person types or clicks", async () => {
    bridge();
    await renderHost();

    await wait(QUIET_MS - 200);
    fireEvent.keyDown(window, { key: "a" });
    await wait(QUIET_MS - 200);
    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    await wait(QUIET_MS - 1);
    expect(dialog()).toBeNull();
    await wait(1);
    expect(dialog()).not.toBeNull();
  });

  it("waits while dictation is active even when the message is empty", async () => {
    bridge();
    await renderHost();
    const message = screen.getByRole("textbox", { name: "Message" });
    message.focus();
    message.setAttribute("data-dictating", "");
    await wait(QUIET_MS * 3);
    expect(dialog()).toBeNull();
    expect(message).toHaveFocus();
    message.removeAttribute("data-dictating");
    await wait(QUIET_MS);
    expect(dialog()).not.toBeNull();
  });

  it("never opens over a draft the person has in front of them", async () => {
    bridge();
    await renderHost();
    const message = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    message.focus();
    fireEvent.keyDown(message, { key: "h" });
    message.value = "half a thought";

    await wait(QUIET_MS * 6);
    expect(dialog()).toBeNull();
    expect(message).toHaveFocus();

    message.value = "";
    await wait(QUIET_MS);
    expect(dialog()).not.toBeNull();
  });

  it("opens once the person has left a draft for something else", async () => {
    bridge();
    await renderHost();
    const message = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    message.focus();
    message.value = "half a thought";
    await wait(QUIET_MS * 2);
    expect(dialog()).toBeNull();

    screen.getByRole("button", { name: "Composer" }).focus();
    await wait(QUIET_MS);
    expect(dialog()).not.toBeNull();
  });

  it("never opens while the pointer is held down", async () => {
    bridge();
    await renderHost();

    fireEvent.pointerDown(document.body);
    await wait(QUIET_MS * 6);
    expect(dialog()).toBeNull();

    fireEvent.pointerUp(document.body);
    await wait(QUIET_MS - 1);
    expect(dialog()).toBeNull();
    await wait(1);
    expect(dialog()).not.toBeNull();
  });

  it("never opens in the middle of a drag", async () => {
    bridge();
    await renderHost();

    fireEvent.pointerDown(document.body);
    fireEvent.dragStart(document.body);
    fireEvent.pointerCancel(document.body);
    await wait(QUIET_MS * 6);
    expect(dialog()).toBeNull();

    fireEvent.dragEnd(document.body);
    await wait(QUIET_MS);
    expect(dialog()).not.toBeNull();
  });

  it("does not open when nothing is pending", async () => {
    const api = bridge(null);
    await renderHost();

    await wait(QUIET_MS * 4);
    expect(dialog()).toBeNull();
    expect(api.acknowledgeReleaseHighlights).not.toHaveBeenCalled();
  });

  it.each([[null, 0], [version, 1]] as const)("follows other overlays only while a release waits (%s)", async (pendingVersion, listeners) => {
    bridge(pendingVersion);
    const listen = vi.spyOn(window, "addEventListener");
    const forget = vi.spyOn(window, "removeEventListener");
    const count = (spy: typeof listen | typeof forget): number =>
      spy.mock.calls.filter(([type]) => type === NATIVE_PREVIEW_SUSPENSION_CHANGED).length;
    await renderHost();
    expect(count(listen) - count(forget)).toBe(listeners);
    listen.mockRestore();
    forget.mockRestore();
  });

  it("waits for the workspace to load", async () => {
    bridge();
    const { rerender, props } = await renderHost(hostProps({ workspaceReady: false }));

    await wait(QUIET_MS * 4);
    expect(dialog()).toBeNull();

    rerender(tree({ ...props, workspaceReady: true }));
    await wait(QUIET_MS);
    expect(dialog()).not.toBeNull();
  });

  it.each(["downloading", "downloaded", "installing"] as const)("stays out of the way while an update is %s", async (state) => {
    bridge();
    const { rerender, props } = await renderHost(hostProps({ appUpdateStatus: updateStatus(state) }));

    await wait(QUIET_MS * 4);
    expect(dialog()).toBeNull();

    rerender(tree({ ...props, appUpdateStatus: updateStatus("failed") }));
    await wait(QUIET_MS);
    expect(dialog()).not.toBeNull();
  });

  it("waits for another dialog to close, then for quiet again", async () => {
    bridge();
    await renderHost();
    await wait(QUIET_MS - 100);
    act(() => { setNativePreviewSuspension("test-overlay", true); });

    await wait(QUIET_MS * 4);
    expect(dialog()).toBeNull();

    act(() => { setNativePreviewSuspension("test-overlay", false); });
    await wait(QUIET_MS - 1);
    expect(dialog()).toBeNull();
    await wait(1);
    expect(dialog()).not.toBeNull();
  });

  it("waits behind a modal dialog that the overlay registry does not know about", async () => {
    bridge();
    const modal = document.createElement("div");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    document.body.append(modal);
    await renderHost();

    await wait(QUIET_MS * 4);
    expect(whatsNewIsOpen()).toBe(false);

    modal.remove();
    await wait(QUIET_MS);
    expect(dialog()).toHaveAccessibleName(release.headline);
  });

  it("waits until the window is visible", async () => {
    bridge();
    visibility = "hidden";
    await renderHost();

    await wait(QUIET_MS * 4);
    expect(dialog()).toBeNull();

    visibility = "visible";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await wait(QUIET_MS);
    expect(dialog()).not.toBeNull();
  });

  it("leaves the session to the welcome guide once it has appeared, and keeps the release pending", async () => {
    const api = bridge();
    await renderHost();
    act(() => { openWelcomeGuide(); });
    await wait(QUIET_MS * 4);
    expect(dialog()).toBeNull();

    act(() => { closeWelcomeGuide(); });
    await wait(QUIET_MS * 4);

    expect(dialog()).toBeNull();
    expect(api.acknowledgeReleaseHighlights).not.toHaveBeenCalled();
  });

  it("opens on request with nothing pending and records nothing", async () => {
    const api = bridge(null);
    await renderHost();

    act(() => { openWhatsNew(); });
    expect(dialog()).toHaveAccessibleName(release.headline);
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    await wait(0);

    expect(dialog()).toBeNull();
    expect(api.acknowledgeReleaseHighlights).not.toHaveBeenCalled();
  });

  it("records the dismissal when a pending release is opened on request before its turn", async () => {
    const api = bridge();
    await renderHost();

    act(() => { openWhatsNew(); });
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    await wait(QUIET_MS * 4);

    expect(api.acknowledgeReleaseHighlights).toHaveBeenCalledOnce();
    expect(dialog()).toBeNull();
  });

  it("starts from the first panel each time it is opened", async () => {
    bridge(null);
    await renderHost();

    act(() => { openWhatsNew(); });
    fireEvent.click(screen.getByRole("button", { name: "Take a look" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    await wait(0);
    act(() => { openWhatsNew(); });

    expect(dialog()).toHaveAccessibleName(release.headline);
  });

  it("runs Open Settings from its panel after closing", async () => {
    const api = bridge();
    const { props } = await renderHost();
    await wait(QUIET_MS);
    const settings = release.highlights.find(({ action }) => action === "open-settings")!;

    fireEvent.click(within(screen.getByRole("list", { name: "In this release" })).getByRole("button", { name: settings.title }));
    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
    await wait(0);

    expect(props.onOpenSettings).toHaveBeenCalledExactlyOnceWith();
    expect(dialog()).toBeNull();
    expect(api.acknowledgeReleaseHighlights).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Composer" })).not.toHaveFocus();
  });

  it("opens the full release notes in the browser and says so when that fails", async () => {
    const api = bridge();
    const { props } = await renderHost();
    await wait(QUIET_MS);
    fireEvent.click(within(screen.getByRole("navigation", { name: "Panels" })).getAllByRole("button").at(-1)!);

    fireEvent.click(screen.getByRole("button", { name: "Read the full release notes" }));
    await wait(0);
    expect(api.openExternal).toHaveBeenCalledExactlyOnceWith(releasePage);
    expect(props.onLoadError).not.toHaveBeenCalled();

    api.openExternal.mockRejectedValueOnce(new Error("no browser"));
    fireEvent.click(screen.getByRole("button", { name: "Read the full release notes" }));
    await wait(0);
    expect(props.onLoadError).toHaveBeenCalledExactlyOnceWith(
      "The release page could not be opened. Try again or check your default browser.",
    );
    expect(dialog()).not.toBeNull();
  });

  it("still opens on request when the release state cannot be read", async () => {
    const api = bridge(null);
    api.getReleaseHighlights.mockRejectedValueOnce(new Error("unavailable"));
    await renderHost();

    act(() => { openWhatsNew(); });
    expect(dialog()).toHaveAccessibleName(release.headline);
    fireEvent.click(within(screen.getByRole("navigation", { name: "Panels" })).getAllByRole("button").at(-1)!);
    expect(screen.queryByRole("button", { name: "Read the full release notes" })).toBeNull();
  });

  it("loads the dialog only when it is needed and appears when the chunk arrives", async () => {
    bridge(null);
    chunk.loaded = null;
    await renderHost();
    expect(chunk.pending).toHaveLength(0);

    act(() => { openWhatsNew(); });
    expect(chunk.pending).toHaveLength(1);
    expect(dialog()).toBeNull();
    expect(nativePreviewSuspended()).toBe(true);

    const module = await import("../../src/renderer/src/components/whats-new/WhatsNew");
    chunk.loaded = module;
    await act(async () => { for (const request of chunk.pending.splice(0)) request.resolve(module); });
    expect(dialog()).toHaveAccessibleName(release.headline);
  });

  it("stays closed and silent when it cannot be loaded for its own opening, leaving the release for the next launch", async () => {
    const api = bridge();
    chunk.loaded = null;
    const { props } = await renderHost();
    expect(chunk.pending).toHaveLength(1);

    await act(async () => { for (const request of chunk.pending.splice(0)) request.reject(new Error("chunk unavailable")); });
    await wait(QUIET_MS * 4);

    expect(whatsNewIsOpen()).toBe(false);
    expect(chunk.pending).toHaveLength(0);
    expect(props.onLoadError).not.toHaveBeenCalled();
    expect(api.acknowledgeReleaseHighlights).not.toHaveBeenCalled();
  });

  it("closes and reports once when the dialog cannot be loaded on request", async () => {
    const api = bridge(null);
    chunk.loaded = null;
    const { props } = await renderHost();

    act(() => { openWhatsNew(); });
    await act(async () => { for (const request of chunk.pending.splice(0)) request.reject(new Error("chunk unavailable")); });
    await wait(0);

    expect(whatsNewIsOpen()).toBe(false);
    expect(nativePreviewSuspended()).toBe(false);
    expect(props.onLoadError).toHaveBeenCalledExactlyOnceWith("What’s new could not be loaded. Try again.");
    expect(api.acknowledgeReleaseHighlights).not.toHaveBeenCalled();
  });
});

describe("leaving What’s new", () => {
  const palette = { key: DEFAULT_APP_KEYBINDINGS.search, ctrlKey: true };
  const lastPage = release.highlights.length + 1;
  const settingsPage = release.highlights.findIndex(({ action }) => action === "open-settings") + 1;
  const pages = [["the first page", 0], ["a middle page", settingsPage], ["the last page", lastPage]] as const;
  const exits = [
    ["Escape", () => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); }],
    ["Skip or Close", () => { fireEvent.click(screen.getByRole("button", { name: /^(?:Skip|Close)$/u })); }],
    ["Done", () => { fireEvent.click(screen.getByRole("button", { name: "Done" })); }],
    ["Open Settings", () => { fireEvent.click(screen.getByRole("button", { name: "Open Settings" })); }],
  ] as const;
  let setPaletteOpen = vi.fn();
  let uninstall = (): void => undefined;

  async function openOn(page: number, reducedMotion: boolean): Promise<void> {
    bridge(null);
    vi.stubGlobal("matchMedia", vi.fn(() => ({
      matches: reducedMotion,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
    await renderHost();
    screen.getByRole("textbox", { name: "Message" }).focus();
    act(() => { openWhatsNew(); });
    for (let step = 0; step < page; step += 1) {
      fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
      await wait(400);
    }
    expect(screen.getByRole("status")).toHaveTextContent(`${page + 1} of ${lastPage + 1}`);
  }

  beforeEach(() => {
    setPaletteOpen = vi.fn();
    uninstall = installGlobalShortcuts(window, {
      current: {
        keybindings: DEFAULT_APP_KEYBINDINGS,
        createConversation: vi.fn(),
        mobileNavigation: false,
        suspended: false,
        toggleTerminal: vi.fn(),
        openSurfaceChooser: vi.fn(),
        setPaletteOpen,
        setSidebarCollapsed: vi.fn(),
        setSidebarOpen: vi.fn(),
        toggleSettings: vi.fn(),
        openTasks: vi.fn(),
      },
    });
  });

  afterEach(() => {
    uninstall();
  });

  for (const reducedMotion of [true, false]) {
    for (const [pageName, page] of pages) {
      for (const [exitName, leave] of exits) {
        if (exitName === "Done" && page !== lastPage) continue;
        if (exitName === "Open Settings" && page !== settingsPage) continue;
        it(`by ${exitName} from ${pageName}, ${reducedMotion ? "without" : "with"} motion, hands the keyboard straight back`, async () => {
          await openOn(page, reducedMotion);
          fireEvent.keyDown(document.activeElement!, palette);
          fireEvent.keyUp(document.activeElement!, palette);
          expect(setPaletteOpen).not.toHaveBeenCalled();

          leave();

          expect(document.querySelectorAll(".dialog-presence.is-closing")).toHaveLength(reducedMotion ? 0 : 1);
          if (exitName !== "Open Settings") expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
          fireEvent.keyDown(document.activeElement!, palette);
          expect(setPaletteOpen).toHaveBeenCalledExactlyOnceWith(true);
          await wait(120);
          expect(document.querySelector('[role="dialog"], [aria-modal], [inert], .dialog-presence')).toBeNull();
          expect(nativePreviewSuspended()).toBe(false);
        });
      }
    }
  }

  it("stays open when the person clicks outside it", async () => {
    await openOn(settingsPage, true);
    const backdrop = document.querySelector(".whats-new-backdrop")!;

    fireEvent.pointerDown(backdrop);
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);

    expect(dialog()).not.toBeNull();
    expect(whatsNewIsOpen()).toBe(true);
  });
});

describe("whether What’s new may open by itself", () => {
  const clear = {
    pendingVersion: "0.0.97",
    workspaceReady: true,
    updateInProgress: false,
    overlayOpen: false,
    windowVisible: true,
    deferred: false,
  };

  it("opens when a release is pending and nothing is in the way", () => {
    expect(whatsNewShouldOpen(clear)).toBe(true);
  });

  it.each([
    ["nothing is pending", { pendingVersion: null }],
    ["the workspace is still loading", { workspaceReady: false }],
    ["an update is in progress", { updateInProgress: true }],
    ["another dialog is open", { overlayOpen: true }],
    ["the window is hidden", { windowVisible: false }],
    ["it was put off until the next launch", { deferred: true }],
  ])("holds back when %s", (_label, change) => {
    expect(whatsNewShouldOpen({ ...clear, ...change })).toBe(false);
  });
});
