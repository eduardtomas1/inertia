import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  MAIN_WINDOW_DEFAULT_STATE,
  mainWindowStateSnapshot,
  readMainWindowState,
  restoreMainWindowState,
  writeMainWindowState,
} from "../../src/main/main-window-state";

const displays = [{
  workArea: { x: 0, y: 24, width: 1_440, height: 876 },
}];

describe("main window state", () => {
  it("saves the normal bounds of a fullscreen or maximized window", () => {
    const normal = { x: 120, y: 80, width: 1_200, height: 760 };
    expect(mainWindowStateSnapshot({
      isMaximized: () => false,
      getNormalBounds: () => normal,
    })).toEqual({ ...normal, maximized: false });
    expect(mainWindowStateSnapshot({
      isMaximized: () => true,
      getNormalBounds: () => normal,
    })).toEqual({ ...normal, maximized: true });
  });

  it("restores a reachable title bar in device-independent work-area bounds", () => {
    expect(restoreMainWindowState({
      x: -40,
      y: 8,
      width: 1_200,
      height: 760,
      maximized: true,
    }, displays)).toEqual({
      x: -40,
      y: 8,
      width: 1_200,
      height: 760,
      maximized: true,
    });
  });

  it("drops stale positions after monitor removal and rejects one-pixel intersections", () => {
    expect(restoreMainWindowState({
      x: 1_439,
      y: 100,
      width: 900,
      height: 700,
      maximized: false,
    }, displays)).toEqual({ width: 900, height: 700, maximized: false });
    expect(restoreMainWindowState({
      x: 200,
      y: 880,
      width: 900,
      height: 700,
      maximized: false,
    }, displays)).toEqual({ width: 900, height: 700, maximized: false });
    expect(restoreMainWindowState({
      x: 200,
      y: -680,
      width: 900,
      height: 900,
      maximized: false,
    }, displays)).toEqual({ width: 900, height: 900, maximized: false });
  });

  it("clamps usable sizes and defaults malformed state", () => {
    expect(restoreMainWindowState({
      x: 20,
      y: 30,
      width: 100,
      height: 9_000,
      maximized: false,
    }, displays)).toEqual({
      x: 20,
      y: 30,
      width: 760,
      height: 3_000,
      maximized: false,
    });
    expect(restoreMainWindowState({ width: "wide" }, displays)).toEqual(
      MAIN_WINDOW_DEFAULT_STATE,
    );
  });
});

describe("main window state file", () => {
  const directories: string[] = [];
  const window = {
    isMaximized: () => true,
    getNormalBounds: () => ({ x: 120, y: 80, width: 1_200, height: 760 }),
  };

  afterEach(() => {
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  });

  function directory(): string {
    const path = mkdtempSync(join(tmpdir(), "inertia-window-state-"));
    directories.push(path);
    return path;
  }

  it("reads back what it wrote", () => {
    const path = join(directory(), "window-state.json");

    writeMainWindowState(path, window);

    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      x: 120, y: 80, width: 1_200, height: 760, maximized: true,
    });
    expect(readMainWindowState(path, displays)).toEqual({
      x: 120, y: 80, width: 1_200, height: 760, maximized: true,
    });
  });

  it("falls back to the default state for a missing or corrupt file", () => {
    const path = join(directory(), "window-state.json");
    expect(readMainWindowState(path, displays)).toEqual(MAIN_WINDOW_DEFAULT_STATE);

    writeFileSync(path, "{not json");
    expect(readMainWindowState(path, displays)).toEqual(MAIN_WINDOW_DEFAULT_STATE);
  });

  it("never throws when the state cannot be saved", () => {
    expect(() => writeMainWindowState(join(directory(), "missing", "window-state.json"), window))
      .not.toThrow();
  });
});
