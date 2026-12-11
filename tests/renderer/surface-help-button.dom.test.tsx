import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsView } from "../../src/renderer/src/components/SettingsView";
import { SurfaceHelpButton } from "../../src/renderer/src/components/SurfaceHelpButton";
import { settingsEscapeAction } from "../../src/renderer/src/hooks/useSettingsMode";
import { setSurfaceHelpShown, SURFACE_HELP_STORAGE_KEY } from "../../src/renderer/src/utils/surfaceHelp";
import { settingsViewProps } from "./settings-view-fixtures";

beforeEach(() => {
  window.localStorage.removeItem(SURFACE_HELP_STORAGE_KEY);
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: { getPlatform: () => "darwin", getAppHealth: vi.fn(async () => null) },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.removeItem(SURFACE_HELP_STORAGE_KEY);
  Reflect.deleteProperty(window, "inertia");
});

function Surface({ onKeyDown = vi.fn(), onPointerDown = vi.fn() }: {
  onKeyDown?: (event: React.KeyboardEvent) => void;
  onPointerDown?: (event: React.PointerEvent) => void;
}): React.JSX.Element {
  return (
    <div onKeyDown={onKeyDown} onPointerDown={onPointerDown}>
      <SurfaceHelpButton surface="diagnostics" />
      <button type="button">Elsewhere</button>
    </div>
  );
}

describe("SurfaceHelpButton", () => {
  it("opens a labelled help dialog with the shared demo and Help entries", async () => {
    render(<Surface />);
    const trigger = screen.getByRole("button", { name: "Diagnostics help" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Diagnostics" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", dialog.id);
    expect(dialog).toHaveFocus();

    expect(await within(dialog).findByText("What exports leave out")).toBeInTheDocument();
    expect(within(dialog).getByText(/stay on this device unless you export them/)).toBeInTheDocument();
    expect(dialog.querySelector(".welcome-demo.is-surface")).toHaveAttribute("aria-hidden", "true");
    expect(dialog.querySelector(".welcome-demo .d-stage.is-diagnostics")).not.toBeNull();
  });

  it("closes on Escape before the surface or Settings sees it, and returns focus to the button", async () => {
    const onKeyDown = vi.fn();
    // Settings leaves on an Escape that reaches window unhandled.
    const settingsActions: Array<ReturnType<typeof settingsEscapeAction>> = [];
    const settingsEscape = (event: KeyboardEvent): void => { settingsActions.push(settingsEscapeAction(event)); };
    window.addEventListener("keydown", settingsEscape);
    try {
      render(<Surface onKeyDown={onKeyDown} />);
      const trigger = screen.getByRole("button", { name: "Diagnostics help" });
      fireEvent.click(trigger);
      const dialog = screen.getByRole("dialog", { name: "Diagnostics" });
      await within(dialog).findByText("What exports leave out");

      const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => { within(dialog).getByRole("button", { name: "Close Diagnostics help" }).dispatchEvent(escape); });

      expect(escape.defaultPrevented).toBe(true);
      expect(onKeyDown).not.toHaveBeenCalled();
      expect(settingsActions).toEqual([]);
      expect(screen.queryByRole("dialog", { name: "Diagnostics" })).toBeNull();
      expect(trigger).toHaveFocus();
      expect(trigger).toHaveAttribute("aria-expanded", "false");

      // Escape from the trigger itself, with the help open, still closes only the help.
      fireEvent.click(trigger);
      expect(screen.getByRole("dialog", { name: "Diagnostics" })).toBeInTheDocument();
      trigger.focus();
      fireEvent.keyDown(trigger, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Diagnostics" })).toBeNull();
      expect(onKeyDown).not.toHaveBeenCalled();
      expect(settingsActions).toEqual([]);

      // With the help closed, Escape belongs to the surface and Settings again.
      fireEvent.keyDown(trigger, { key: "Escape" });
      expect(onKeyDown).toHaveBeenCalledTimes(1);
      expect(settingsActions).toEqual(["leave"]);
    } finally {
      window.removeEventListener("keydown", settingsEscape);
    }
  });

  it("follows its button when the page scrolls, and closes if the button is hidden", () => {
    render(<Surface />);
    const trigger = screen.getByRole("button", { name: "Diagnostics help" });
    let top = 100;
    vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(() => DOMRect.fromRect({ x: 300, y: top, width: 28, height: 28 }));
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Diagnostics" });
    expect(dialog.style.top).toBe("136px");

    top = 40;
    fireEvent.scroll(document.body);
    expect(dialog.style.top).toBe("76px");

    vi.spyOn(trigger, "getClientRects").mockImplementation(() => [] as unknown as DOMRectList);
    fireEvent(window, new Event("resize"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes from its Close button and when the pointer goes down elsewhere", async () => {
    render(<Surface />);
    const trigger = screen.getByRole("button", { name: "Diagnostics help" });

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Close Diagnostics help" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Diagnostics" })).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(trigger);
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes when focus leaves it, and keeps presses inside away from the surface", () => {
    const onPointerDown = vi.fn();
    render(<Surface onPointerDown={onPointerDown} />);
    fireEvent.click(screen.getByRole("button", { name: "Diagnostics help" }));
    const dialog = screen.getByRole("dialog", { name: "Diagnostics" });

    fireEvent.pointerDown(dialog);
    expect(onPointerDown).not.toHaveBeenCalled();
    expect(dialog).toBeInTheDocument();

    fireEvent.blur(dialog, { relatedTarget: screen.getByRole("button", { name: "Elsewhere" }) });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("follows the stored choice, including one made in another window", () => {
    render(<><SurfaceHelpButton surface="duo" /><SurfaceHelpButton surface="ship" /></>);
    expect(screen.queryByRole("button", { name: "Duo help" })).toBeNull();
    expect(screen.getByRole("button", { name: "Review and ship help" })).toBeInTheDocument();

    act(() => setSurfaceHelpShown("ship", false));
    expect(screen.queryByRole("button", { name: "Review and ship help" })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(SURFACE_HELP_STORAGE_KEY)!)).toEqual({ ship: false });

    act(() => {
      window.localStorage.setItem(SURFACE_HELP_STORAGE_KEY, JSON.stringify({ duo: true }));
      window.dispatchEvent(new StorageEvent("storage", { key: SURFACE_HELP_STORAGE_KEY }));
    });
    expect(screen.getByRole("button", { name: "Duo help" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review and ship help" })).toBeInTheDocument();
  });

  it("lets Escape through again once its open help is turned off from another window", async () => {
    const onKeyDown = vi.fn();
    render(<Surface onKeyDown={onKeyDown} />);
    fireEvent.click(screen.getByRole("button", { name: "Diagnostics help" }));
    await within(screen.getByRole("dialog", { name: "Diagnostics" })).findByText("What exports leave out");

    act(() => {
      window.localStorage.setItem(SURFACE_HELP_STORAGE_KEY, JSON.stringify({ diagnostics: false }));
      window.dispatchEvent(new StorageEvent("storage", { key: SURFACE_HELP_STORAGE_KEY }));
    });
    expect(screen.queryByRole("button", { name: "Diagnostics help" })).toBeNull();

    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { elsewhere.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(false);
    expect(onKeyDown).toHaveBeenCalledTimes(1);

    // Turned back on, it starts closed.
    act(() => {
      window.localStorage.setItem(SURFACE_HELP_STORAGE_KEY, JSON.stringify({ diagnostics: true }));
      window.dispatchEvent(new StorageEvent("storage", { key: SURFACE_HELP_STORAGE_KEY }));
    });
    expect(screen.getByRole("button", { name: "Diagnostics help" })).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps choices this version does not know when it writes its own", () => {
    window.localStorage.setItem(SURFACE_HELP_STORAGE_KEY, JSON.stringify({ terminal: true, ship: true, duo: "yes" }));
    act(() => setSurfaceHelpShown("split", true));
    expect(JSON.parse(window.localStorage.getItem(SURFACE_HELP_STORAGE_KEY)!))
      .toEqual({ terminal: true, ship: true, duo: "yes", split: true });
  });

  it("keeps a choice for this session when storage refuses it", () => {
    render(<SurfaceHelpButton surface="split" />);
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage is full.");
    });
    try {
      act(() => setSurfaceHelpShown("split", true));
      expect(screen.getByRole("button", { name: "Split view help" })).toBeInTheDocument();
    } finally {
      setItem.mockRestore();
    }
    act(() => setSurfaceHelpShown("split", false));
    expect(screen.queryByRole("button", { name: "Split view help" })).toBeNull();
  });
});

describe("Settings → Help → Help buttons", () => {
  it("lists every surface with its default and hides a button once turned off", async () => {
    render(<SettingsView {...settingsViewProps({ target: { section: "help" } })} />);
    const group = await screen.findByRole("region", { name: "Help buttons" });
    const switches = within(group).getAllByRole("switch");
    expect(switches.map((control) => [control.getAttribute("aria-label") ?? control.textContent, control.getAttribute("aria-checked")]))
      .toEqual([
        ["Review and ship", "true"],
        ["Report an issue", "true"],
        ["Projects", "true"],
        ["Diagnostics", "true"],
        ["Duo", "false"],
        ["Split view", "false"],
      ]);

    expect(screen.getByRole("button", { name: "Diagnostics help" })).toBeInTheDocument();
    fireEvent.click(within(group).getByRole("switch", { name: "Diagnostics" }));
    expect(within(group).getByRole("switch", { name: "Diagnostics" })).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("button", { name: "Diagnostics help" })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(SURFACE_HELP_STORAGE_KEY)!)).toEqual({ diagnostics: false });

    fireEvent.click(within(group).getByRole("switch", { name: "Duo" }));
    expect(within(group).getByRole("switch", { name: "Duo" })).toHaveAttribute("aria-checked", "true");
    expect(JSON.parse(window.localStorage.getItem(SURFACE_HELP_STORAGE_KEY)!)).toEqual({ diagnostics: false, duo: true });
  });

  it("offers Projects help beside the Projects heading", async () => {
    render(<SettingsView {...settingsViewProps({ target: { section: "projects" } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Projects help" }));
    expect(screen.getByRole("dialog", { name: "Projects" })).toHaveFocus();
  });
});
