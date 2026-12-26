import type { NativeTheme } from "electron";

import {
  readWindowThemePreference,
  resolveWindowTheme,
  writeWindowThemePreference,
  type ResolvedWindowTheme,
  type WindowThemePreference,
} from "./window-appearance.js";

interface WindowThemeControllerOptions {
  nativeTheme: Pick<NativeTheme, "themeSource" | "shouldUseDarkColors">;
  preferencePath(): string;
  apply(theme: ResolvedWindowTheme): void;
}

export class WindowThemeController {
  private preference: WindowThemePreference = "system";

  constructor(private readonly options: WindowThemeControllerOptions) {}

  restore(): ResolvedWindowTheme {
    this.preference = readWindowThemePreference(this.options.preferencePath());
    this.options.nativeTheme.themeSource = this.preference;
    return this.resolved();
  }

  set(preference: WindowThemePreference): void {
    this.preference = preference;
    this.options.nativeTheme.themeSource = preference;
    this.options.apply(this.resolved());
    try {
      writeWindowThemePreference(this.options.preferencePath(), preference);
    } catch {
      // Appearance persistence is best effort; the renderer still applies the
      // active preference immediately and will retry on the next snapshot.
    }
  }

  systemThemeChanged(): void {
    if (this.preference !== "system") return;
    this.options.apply(this.resolved());
  }

  private resolved(): ResolvedWindowTheme {
    return resolveWindowTheme(this.preference, this.options.nativeTheme.shouldUseDarkColors);
  }
}
