import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WindowThemeController } from "../../src/main/window-theme-controller";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function controller(options: { systemDark?: boolean; saved?: string; unwritable?: boolean } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "inertia-window-theme-"));
  directories.push(directory);
  const path = options.unwritable
    ? join(directory, "missing", "window-appearance.json")
    : join(directory, "window-appearance.json");
  if (options.saved) writeFileSync(path, JSON.stringify({ theme: options.saved }));
  const nativeTheme = {
    themeSource: "system" as "system" | "light" | "dark",
    shouldUseDarkColors: options.systemDark ?? false,
  };
  const apply = vi.fn();
  return {
    path,
    nativeTheme,
    apply,
    theme: new WindowThemeController({ nativeTheme, preferencePath: () => path, apply }),
  };
}

describe("window theme controller", () => {
  it("restores the saved preference into the native theme without repainting windows", () => {
    const saved = controller({ saved: "dark" });

    expect(saved.theme.restore()).toBe("dark");
    expect(saved.nativeTheme.themeSource).toBe("dark");
    expect(saved.apply).not.toHaveBeenCalled();
  });

  it("follows the system appearance when nothing was saved", () => {
    const fresh = controller({ systemDark: true });

    expect(fresh.theme.restore()).toBe("dark");
    expect(fresh.nativeTheme.themeSource).toBe("system");
  });

  it("applies and persists a new preference", () => {
    const light = controller({ systemDark: true });

    light.theme.set("light");

    expect(light.nativeTheme.themeSource).toBe("light");
    expect(light.apply).toHaveBeenCalledWith("light");
    expect(JSON.parse(readFileSync(light.path, "utf8"))).toEqual({ theme: "light" });
  });

  it("still applies a preference that cannot be saved", () => {
    const unwritable = controller({ unwritable: true });

    expect(() => unwritable.theme.set("dark")).not.toThrow();
    expect(unwritable.apply).toHaveBeenCalledWith("dark");
  });

  it("repaints on a system change only while following the system", () => {
    const following = controller({ systemDark: false });
    following.theme.restore();
    following.nativeTheme.shouldUseDarkColors = true;
    following.theme.systemThemeChanged();
    expect(following.apply).toHaveBeenCalledWith("dark");

    const pinned = controller({ saved: "light" });
    pinned.theme.restore();
    pinned.nativeTheme.shouldUseDarkColors = true;
    pinned.theme.systemThemeChanged();
    expect(pinned.apply).not.toHaveBeenCalled();
  });
});
