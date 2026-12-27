import type { AppShortcutAction, AppKeybindings } from "@shared/keybindings";

export type AppShortcutLabels = (action: AppShortcutAction | "settings") => string;

export function formatAppShortcutLabel(
  platform: string,
  key: string,
): string {
  return `${platform === "darwin" ? "⌘" : "Ctrl+"}${key.toUpperCase()}`;
}

export function appShortcutLabels(platform: string, keybindings: AppKeybindings): AppShortcutLabels {
  return (action) => formatAppShortcutLabel(platform, action === "settings" ? "," : keybindings[action]);
}
