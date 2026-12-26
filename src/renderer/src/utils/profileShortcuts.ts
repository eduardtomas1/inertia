export type ProfileShortcut =
  | { kind: "step"; step: 1 | -1 }
  | { kind: "index"; index: number };

type ProfileShortcutEvent = Pick<
  KeyboardEvent,
  "altKey" | "code" | "ctrlKey" | "isComposing" | "key" | "metaKey" | "shiftKey"
> & Partial<Pick<KeyboardEvent, "getModifierState">>;

type ProfileShortcutHandler = (shortcut: ProfileShortcut) => boolean;

export const PROFILE_SHORTCUT_SLOTS = 9;

let shortcutHandler: ProfileShortcutHandler | null = null;

export function provideProfileShortcutHandler(run: ProfileShortcutHandler): () => void {
  shortcutHandler = run;
  return () => {
    if (shortcutHandler === run) shortcutHandler = null;
  };
}

export function profileShortcutHandler(): ProfileShortcutHandler | null {
  return shortcutHandler;
}

export function matchProfileShortcut(event: ProfileShortcutEvent, platform: string): ProfileShortcut | null {
  if (event.shiftKey || event.isComposing || event.getModifierState?.("AltGraph")) return null;
  const mac = platform === "darwin";
  const digit = /^Digit([1-9])$/u.exec(event.code ?? "");
  if (digit) {
    const held = mac
      ? event.ctrlKey && !event.metaKey && !event.altKey
      : event.altKey && !event.ctrlKey && !event.metaKey;
    return held ? { kind: "index", index: Number(digit[1]) - 1 } : null;
  }
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return null;
  const held = event.altKey && (
    mac ? event.metaKey && !event.ctrlKey
      : platform === "win32" ? event.ctrlKey && !event.metaKey
        : !event.ctrlKey && !event.metaKey
  );
  return held ? { kind: "step", step: event.key === "ArrowRight" ? 1 : -1 } : null;
}

export function profileShortcutLabel(platform: string, shortcut: ProfileShortcut): string | undefined {
  const mac = platform === "darwin";
  if (shortcut.kind === "step") {
    const arrow = shortcut.step > 0 ? "→" : "←";
    return mac ? `⌘⌥${arrow}` : platform === "win32" ? `Ctrl+Alt+${arrow}` : `Alt+${arrow}`;
  }
  if (shortcut.index >= PROFILE_SHORTCUT_SLOTS) return undefined;
  return `${mac ? "⌃" : "Alt+"}${shortcut.index + 1}`;
}
