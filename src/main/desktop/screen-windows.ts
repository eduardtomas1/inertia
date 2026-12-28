import { setTimeout as delay } from "node:timers/promises";
import xa11y, { type Element } from "@crowecawcaw/xa11y";
import type { SnapshotRect } from "../../shared/snapshots.js";
import { listMacWindows, matchMacWindow } from "../snapshot-macos-window.js";
import { contains } from "./controls.js";
import { displayName, permittedApp, type DesktopTarget } from "./target.js";
import { listWindows, nativeWindowId } from "./windows.js";

export interface ScreenWindow {
  pid: number;
  id: number;
  app: string;
  title: string;
  bounds: SnapshotRect;
  active: boolean;
  minimized: boolean;
  blocked: boolean;
  translucent?: boolean;
  clickThrough?: boolean;
}

export async function screenWindows(inertiaPid: number): Promise<ScreenWindow[]> {
  const windows = process.platform === "win32" ? listWindows() : await macWindows();
  return windows.map((window) => ({
    ...window, blocked: window.pid === inertiaPid || !permittedApp(window.app, window.title, true),
  }));
}

async function macWindows() {
  const pid = (await xa11y.App.foreground({ timeout: 0 }).catch(noMatch))?.pid;
  const windows = listMacWindows();
  const active = windows.find((window) => window.pid === pid && window.layer >= 0 && window.layer < 20);
  return windows.map((window) => ({
    pid: window.pid, id: window.id, app: window.app ?? "", title: window.title ?? "", bounds: window.bounds,
    active: active === window, minimized: false, translucent: window.translucent,
  }));
}

export function displaysFor(displays: SnapshotRect[]) {
  return displays.map(({ width, height }, index) => ({ display: index + 1, primary: !index, width, height }));
}

function intersection(a: SnapshotRect, b: SnapshotRect): SnapshotRect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x, height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

export function displayOf(displays: SnapshotRect[], bounds: SnapshotRect): number | undefined {
  let index: number | undefined;
  let area = 0;
  displays.forEach((frame, i) => {
    const rect = intersection(bounds, frame);
    if (rect && rect.width * rect.height > area) {
      area = rect.width * rect.height;
      index = i + 1;
    }
  });
  return index;
}

export function windowList(windows: ScreenWindow[], displays: SnapshotRect[], pid?: number): string {
  const visible = windows.filter((w) => !w.blocked && (!pid || w.pid === pid));
  if (pid) {
    return JSON.stringify({
      displays: displaysFor(displays), pid, truncated: visible.length > 32,
      untrustedWindows: visible.slice(0, 32).map(({ title, active, minimized, bounds }) => ({
        title: displayName(title).slice(0, 200), active, minimized, display: minimized ? undefined : displayOf(displays, bounds),
      })),
    });
  }
  const apps = new Map<number, { pid: number; app: string; active: boolean }>();
  for (const window of visible) {
    if (!apps.has(window.pid) || window.active) {
      apps.set(window.pid, { pid: window.pid, app: displayName(window.app).slice(0, 100), active: window.active });
    }
  }
  return JSON.stringify({ displays: displaysFor(displays), truncated: apps.size > 60, untrustedApps: [...apps.values()].slice(0, 60) });
}

export function sameSurface(a: ScreenWindow | undefined, b: ScreenWindow | undefined, checkTitle = true): boolean {
  if (!a || !b) return a === b;
  return a.pid === b.pid && a.id === b.id && (!checkTitle || a.title === b.title) && a.app === b.app && a.blocked === b.blocked
    && a.minimized === b.minimized && a.translucent === b.translucent && a.clickThrough === b.clickThrough
    && a.bounds.x === b.bounds.x && a.bounds.y === b.bounds.y && a.bounds.width === b.bounds.width && a.bounds.height === b.bounds.height;
}

export function surfaceAt(windows: ScreenWindow[], point: { x: number; y: number }) {
  return windows.find((w) => !w.minimized && !w.clickThrough && contains(w.bounds, point));
}

export function displayLayout(windows: ScreenWindow[], frame: SnapshotRect) {
  let uncovered = [frame];
  const masks: SnapshotRect[] = [];
  const visible: ScreenWindow[] = [];
  for (const window of windows) {
    const { bounds, minimized, blocked } = window;
    if (minimized) continue;
    const remaining = [];
    for (const rect of uncovered) {
      const covered = intersection(rect, bounds);
      if (!covered) { remaining.push(rect); continue; }
      if (visible.at(-1) !== window) visible.push(window);
      if (blocked) masks.push(covered);
      if (window.translucent || window.clickThrough) { remaining.push(rect); continue; }
      const { x, y, width, height } = covered;
      if (y > rect.y) remaining.push({ ...rect, height: y - rect.y });
      if (x > rect.x) remaining.push({ x: rect.x, y, width: x - rect.x, height });
      const bottom = rect.y + rect.height - y - height, right = rect.x + rect.width - x - width;
      if (bottom > 0) remaining.push({ ...rect, y: y + height, height: bottom });
      if (right > 0) remaining.push({ x: x + width, y, width: right, height });
    }
    if (!remaining.length) break;
    if (remaining.length + masks.length > 512) throw new Error("Unstable layout.");
    uncovered = remaining;
  }
  return { masks, visible };
}

function matches(window: ScreenWindow, element: Element): boolean {
  if (element.pid !== window.pid) return false;
  if (process.platform === "win32") {
    return nativeWindowId(element.raw.native_window_handle) === window.id;
  }
  return !!element.bounds && !!matchMacWindow([{ ...window, layer: 0 }], {
    pid: window.pid, title: element.name, bounds: element.bounds,
  });
}

function noMatch(error: unknown): null {
  if (error instanceof Error && error.name === "SelectorNotMatchedError") return null;
  throw error;
}

export async function accessibleTarget(window: ScreenWindow): Promise<DesktopTarget | null> {
  if (window.blocked) return null;
  const app = await xa11y.App.byPid(window.pid, { timeout: 0 }).catch(noMatch);
  if (!app) return null;
  if (app.pid !== window.pid || !permittedApp(app.name, "", true)) throw new Error("protected");
  const candidates = (await app.windows()).filter((item) => matches(window, item));
  if (candidates.length !== 1) return null;
  const element = candidates[0]!;
  if (!permittedApp(app.name, element.name ?? "", true)) throw new Error("protected");
  return { element, frame: window.bounds, id: window.id, pid: window.pid, app: window.app, title: window.title };
}

export async function activateWindow(
  window: ScreenWindow, list: () => Promise<ScreenWindow[]>, stopped: () => boolean,
): Promise<ScreenWindow[] | null> {
  const target = await accessibleTarget(window);
  if (!target || !(await list()).some((w) => sameSurface(w, window)) || stopped()) return null;
  if (window.minimized) {
    await target.element.restore();
    if (stopped()) return null;
  }
  await target.element.activate();
  for (let i = 0; i < 10 && !stopped(); i++) {
    await delay(80);
    const windows = await list();
    if (windows.some((w) => w.active && !w.blocked && !w.minimized && w.pid === window.pid && w.id === window.id)) return windows;
  }
  return null;
}
