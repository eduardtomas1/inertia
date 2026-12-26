import { useEffect } from "react";
import type { AppSettings, AppSnapshot } from "@shared/contracts";
import type { AppShortcutKey } from "@shared/keybindings";

import { applyInterfaceScale } from "../utils/interfaceScale";
import { layoutStorage } from "../utils/layoutStorage";
import { cacheColorTheme, cacheThemePreference } from "../utils/theme";
import { useTheme } from "./useTheme";

export function useAppearanceSync(snapshot: AppSnapshot | null, settings: AppSettings): void {
  const saved = snapshot?.settings;
  useTheme(settings);
  useEffect(() => {
    const preference = saved?.theme;
    if (!preference) return;
    cacheThemePreference(layoutStorage, preference);
    void window.inertia.syncThemePreference(preference).catch(() => undefined);
  }, [saved?.theme]);
  const boundShortcutKeys = saved
    ? Object.values(saved.keybindings).join("")
    : null;
  useEffect(() => {
    if (boundShortcutKeys === null) return;
    const keys = [...boundShortcutKeys] as AppShortcutKey[];
    void window.inertia.syncAppShortcutKeys(keys).catch(() => undefined);
  }, [boundShortcutKeys]);
  useEffect(() => {
    const colorTheme = saved?.colorTheme;
    if (!colorTheme) return;
    cacheColorTheme(layoutStorage, colorTheme);
    cacheColorTheme(layoutStorage, saved?.lightColorTheme ?? colorTheme, "light");
    cacheColorTheme(layoutStorage, saved?.darkColorTheme ?? colorTheme, "dark");
  }, [saved?.colorTheme, saved?.lightColorTheme, saved?.darkColorTheme]);
  useEffect(() => {
    applyInterfaceScale(settings.interfaceScale);
  }, [settings.interfaceScale]);
}
