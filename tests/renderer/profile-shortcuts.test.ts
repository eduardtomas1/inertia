import { describe, expect, it, vi } from "vitest";

import {
  installGlobalShortcuts,
  type GlobalShortcutActions,
} from "../../src/renderer/src/utils/globalShortcuts";
import {
  matchProfileShortcut,
  profileShortcutLabel,
  provideProfileShortcutHandler,
  type ProfileShortcut,
} from "../../src/renderer/src/utils/profileShortcuts";
import { DEFAULT_APP_KEYBINDINGS } from "../../src/shared/keybindings";

interface Chord {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  altGraph?: boolean;
}

class ChordEvent extends Event {
  readonly key: string;
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
  readonly isComposing: boolean;
  private readonly altGraph: boolean;

  constructor(type: "keydown" | "keyup", chord: Chord) {
    super(type, { cancelable: true });
    this.key = chord.key;
    this.code = chord.code ?? "";
    this.metaKey = chord.metaKey ?? false;
    this.ctrlKey = chord.ctrlKey ?? false;
    this.altKey = chord.altKey ?? false;
    this.shiftKey = chord.shiftKey ?? false;
    this.repeat = chord.repeat ?? false;
    this.isComposing = chord.isComposing ?? false;
    this.altGraph = chord.altGraph ?? false;
  }

  getModifierState(key: string): boolean {
    return key === "AltGraph" && this.altGraph;
  }
}

function match(chord: Chord, platform: string): ProfileShortcut | null {
  return matchProfileShortcut(new ChordEvent("keydown", chord) as unknown as KeyboardEvent, platform);
}

const digit = (value: number, modifiers: Omit<Chord, "key" | "code">): Chord => ({
  key: String(value),
  code: `Digit${value}`,
  ...modifiers,
});

describe("profile shortcut chords", () => {
  it("steps with Command-Option-Arrow on macOS, Control-Alt-Arrow on Windows and Alt-Arrow on Linux", () => {
    expect(match({ key: "ArrowRight", metaKey: true, altKey: true }, "darwin")).toEqual({ kind: "step", step: 1 });
    expect(match({ key: "ArrowLeft", metaKey: true, altKey: true }, "darwin")).toEqual({ kind: "step", step: -1 });
    expect(match({ key: "ArrowRight", ctrlKey: true, altKey: true }, "win32")).toEqual({ kind: "step", step: 1 });
    expect(match({ key: "ArrowLeft", ctrlKey: true, altKey: true }, "win32")).toEqual({ kind: "step", step: -1 });
    expect(match({ key: "ArrowRight", altKey: true }, "linux")).toEqual({ kind: "step", step: 1 });
    expect(match({ key: "ArrowLeft", altKey: true }, "linux")).toEqual({ kind: "step", step: -1 });
  });

  it("leaves the workspace-switching chord to the Linux desktop", () => {
    expect(match({ key: "ArrowRight", ctrlKey: true, altKey: true }, "linux")).toBeNull();
    expect(match({ key: "ArrowLeft", ctrlKey: true, altKey: true }, "linux")).toBeNull();
    expect(match({ key: "ArrowLeft", metaKey: true, altKey: true }, "linux")).toBeNull();
    expect(match({ key: "ArrowLeft", altKey: true, shiftKey: true }, "linux")).toBeNull();
  });

  it("jumps with Control-digit on macOS and Alt-digit elsewhere", () => {
    expect(match(digit(1, { ctrlKey: true }), "darwin")).toEqual({ kind: "index", index: 0 });
    expect(match(digit(9, { ctrlKey: true }), "darwin")).toEqual({ kind: "index", index: 8 });
    expect(match(digit(3, { altKey: true }), "win32")).toEqual({ kind: "index", index: 2 });
    expect(match({ key: "¡", code: "Digit1", altKey: true }, "linux")).toEqual({ kind: "index", index: 0 });
  });

  it("leaves other platforms' chords, extra modifiers and typed characters alone", () => {
    for (const [chord, platform] of [
      [{ key: "ArrowRight", ctrlKey: true, altKey: true }, "darwin"],
      [{ key: "ArrowRight", metaKey: true, altKey: true }, "win32"],
      [{ key: "ArrowRight", metaKey: true }, "darwin"],
      [{ key: "ArrowRight", altKey: true }, "win32"],
      [{ key: "ArrowRight", metaKey: true, altKey: true, shiftKey: true }, "darwin"],
      [{ key: "ArrowRight", ctrlKey: true, altKey: true, altGraph: true }, "win32"],
      [{ key: "ArrowUp", metaKey: true, altKey: true }, "darwin"],
      [digit(1, { metaKey: true }), "darwin"],
      [digit(1, { ctrlKey: true }), "win32"],
      [digit(1, { ctrlKey: true, altKey: true }), "win32"],
      [digit(1, { altKey: true }), "darwin"],
      [digit(1, { ctrlKey: true, shiftKey: true }), "darwin"],
      [digit(1, { ctrlKey: true, isComposing: true }), "darwin"],
      [{ key: "0", code: "Digit0", ctrlKey: true }, "darwin"],
      [{ key: "1", code: "Numpad1", altKey: true }, "win32"],
    ] as const) {
      expect(match(chord, platform), JSON.stringify([chord, platform])).toBeNull();
    }
  });

  it("labels each chord for its platform", () => {
    expect(profileShortcutLabel("darwin", { kind: "step", step: 1 })).toBe("⌘⌥→");
    expect(profileShortcutLabel("darwin", { kind: "step", step: -1 })).toBe("⌘⌥←");
    expect(profileShortcutLabel("win32", { kind: "step", step: 1 })).toBe("Ctrl+Alt+→");
    expect(profileShortcutLabel("win32", { kind: "step", step: -1 })).toBe("Ctrl+Alt+←");
    expect(profileShortcutLabel("linux", { kind: "step", step: 1 })).toBe("Alt+→");
    expect(profileShortcutLabel("linux", { kind: "step", step: -1 })).toBe("Alt+←");
    expect(profileShortcutLabel("darwin", { kind: "index", index: 0 })).toBe("⌃1");
    expect(profileShortcutLabel("win32", { kind: "index", index: 8 })).toBe("Alt+9");
    expect(profileShortcutLabel("win32", { kind: "index", index: 9 })).toBeUndefined();
  });
});

describe("profile shortcuts in the app window", () => {
  function install(platform: string, overrides: Partial<GlobalShortcutActions> = {}, provided = true) {
    const target = new EventTarget();
    const selectProfile = vi.fn<(shortcut: ProfileShortcut) => boolean>(() => true);
    const withdraw = provided ? provideProfileShortcutHandler(selectProfile) : () => undefined;
    const current: { current: GlobalShortcutActions } = {
      current: {
        keybindings: DEFAULT_APP_KEYBINDINGS,
        createConversation: vi.fn(),
        mobileNavigation: false,
        suspended: false,
        toggleTerminal: vi.fn(),
        openSurfaceChooser: vi.fn(),
        setPaletteOpen: vi.fn(),
        setSidebarCollapsed: vi.fn(),
        setSidebarOpen: vi.fn(),
        toggleSettings: vi.fn(),
        openTasks: vi.fn(),
        ...overrides,
      },
    };
    const uninstall = installGlobalShortcuts(target as unknown as Parameters<typeof installGlobalShortcuts>[0], current, platform);
    const dispose = (): void => {
      uninstall();
      withdraw();
    };
    const press = (chord: Chord, type: "keydown" | "keyup" = "keydown"): ChordEvent => {
      const event = new ChordEvent(type, chord);
      target.dispatchEvent(event);
      return event;
    };
    return { current, dispose, press, selectProfile };
  }

  it("switches once per press and owns the chord, its repeats and its release", () => {
    const { dispose, press, selectProfile } = install("darwin");
    const down = press({ key: "ArrowRight", metaKey: true, altKey: true });
    const held = press({ key: "ArrowRight", metaKey: true, altKey: true, repeat: true });
    const up = press({ key: "ArrowRight" }, "keyup");
    expect(selectProfile).toHaveBeenCalledExactlyOnceWith({ kind: "step", step: 1 });
    expect([down, held, up].every((event) => event.defaultPrevented && event.cancelBubble)).toBe(true);
    dispose();
  });

  it("leaves a held key alone when its press was let through", () => {
    const { dispose, press, selectProfile } = install("darwin");
    selectProfile.mockReturnValue(false);
    press(digit(7, { ctrlKey: true }));
    expect(press(digit(7, { ctrlKey: true, repeat: true })).defaultPrevented).toBe(false);
    expect(selectProfile).toHaveBeenCalledOnce();
    dispose();
  });

  it("steps on Linux with Alt and an arrow, and leaves the terminal its own Alt keys", () => {
    const { dispose, press, selectProfile } = install("linux");
    expect(press({ key: "ArrowRight", altKey: true }).defaultPrevented).toBe(true);
    expect(selectProfile).toHaveBeenCalledExactlyOnceWith({ kind: "step", step: 1 });
    expect(press({ key: "ArrowRight", ctrlKey: true, altKey: true }).defaultPrevented).toBe(false);
    expect(selectProfile).toHaveBeenCalledOnce();
    dispose();
  });

  it("jumps to a chip by number", () => {
    const { dispose, press, selectProfile } = install("win32");
    expect(press(digit(2, { altKey: true })).defaultPrevented).toBe(true);
    expect(selectProfile).toHaveBeenCalledExactlyOnceWith({ kind: "index", index: 1 });
    dispose();
  });

  it("lets the key through when there is nothing to switch to", () => {
    const { dispose, press, selectProfile } = install("darwin");
    selectProfile.mockReturnValue(false);
    const event = press(digit(7, { ctrlKey: true }));
    expect(selectProfile).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(false);
    expect(press({ key: "7" }, "keyup").defaultPrevented).toBe(false);
    dispose();
  });

  it("stays out of the way while the window is suspended or has no profile handler", () => {
    const suspended = install("darwin", { suspended: true });
    expect(suspended.press({ key: "ArrowLeft", metaKey: true, altKey: true }).defaultPrevented).toBe(false);
    expect(suspended.selectProfile).not.toHaveBeenCalled();
    suspended.dispose();
    const detached = install("darwin", {}, false);
    expect(detached.press(digit(1, { ctrlKey: true })).defaultPrevented).toBe(false);
    detached.dispose();
  });

  it("stops switching once the handler is withdrawn, unless a newer one took its place", () => {
    const first = vi.fn(() => true);
    const second = vi.fn(() => true);
    const withdrawFirst = provideProfileShortcutHandler(first);
    const withdrawSecond = provideProfileShortcutHandler(second);
    const { dispose, press } = install("darwin", {}, false);
    withdrawFirst();
    expect(press(digit(1, { ctrlKey: true })).defaultPrevented).toBe(true);
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    press({ key: "1" }, "keyup");
    withdrawSecond();
    expect(press(digit(1, { ctrlKey: true })).defaultPrevented).toBe(false);
    dispose();
  });

  it("keeps the other app shortcuts working", () => {
    const { current, dispose, press } = install("darwin");
    press({ key: "k", metaKey: true });
    expect(current.current.setPaletteOpen).toHaveBeenCalledWith(true);
    dispose();
  });
});
