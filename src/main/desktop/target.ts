import xa11y, { type Element } from "@crowecawcaw/xa11y";
import type { SnapshotRect } from "../../shared/snapshots.js";
import { listMacWindows, macWindowPixels, matchMacWindow } from "../snapshot-macos-window.js";
import { windowImage } from "../snapshot-image.js";
import { captureWindowPixels, windowsFrame } from "./windows.js";

export interface DesktopTarget {
  element: Element;
  frame: SnapshotRect;
  id: number;
  pid: number;
  app: string;
  title: string;
}

const excluded = /^(?:inertia|1password|bitwarden|dashlane|keepass(?:xc)?|lastpass|passwords|keychain access|system (?:preferences|settings)|securityagent|authorizationhost|loginwindow|logonui|consent|credentialuibroker|securityhealthsystray|taskmgr|systemsettings|windows security|terminal|windowsterminal|iterm2?|powershell|pwsh|cmd|conhost)(?:[.\s-]|$)/iu;

export function permittedApp(app: string, title: string): boolean {
  return !!app.trim() && !excluded.test(app.trim()) && !excluded.test(title.trim())
    && !/password manager|windows security|user account control|keychain access/iu.test(title);
}

function eligibleWindow(app: string, window: Element): boolean {
  const bounds = window.bounds;
  return window.role === "window" && !window.modal && window.visible && !!bounds && permittedApp(app, window.name ?? "")
    && Object.values(bounds).every(Number.isFinite) && bounds.width > 0 && bounds.height > 0
    && bounds.width * bounds.height <= 16_000_000;
}

async function appWindows(inertiaPid: number, pid: number) {
  if (pid === inertiaPid) return [];
  const app = await xa11y.App.byPid(pid, { timeout: 0 });
  if (app.pid !== pid || !permittedApp(app.name, "")) return [];
  return (await app.windows()).filter((window) => window.pid === pid && eligibleWindow(app.name, window));
}

export async function desktopWindows(inertiaPid: number, pid?: number): Promise<string> {
  if (pid) {
    const windows = await appWindows(inertiaPid, pid);
    return JSON.stringify({
      pid, truncated: windows.length > 32,
      untrustedWindows: windows.slice(0, 32).map(({ name, active }) => ({ title: name?.slice(0, 200) ?? "", active })),
    });
  }
  const apps = (await xa11y.App.list()).filter((app) => app.pid && app.pid !== inertiaPid && permittedApp(app.name, ""));
  return JSON.stringify({
    truncated: apps.length > 60,
    untrustedApps: apps.slice(0, 60).map((app) => ({ app: app.name.slice(0, 100), pid: app.pid, active: app.isForeground })),
  });
}

export async function selectTarget(
  inertiaPid: number, control: boolean, { pid, title }: { pid?: number; title?: string },
): Promise<DesktopTarget | null> {
  if (!pid) return foregroundTarget(inertiaPid);
  const matches = (await appWindows(inertiaPid, pid)).filter((window) => title === undefined || window.name === title);
  if (matches.length !== 1) return null;
  const chosen = matches[0]!;
  if (!chosen.active) {
    if (!control) return null;
    await chosen.activate();
  }
  const current = await foregroundTarget(inertiaPid);
  return current?.pid === pid && current.title === (chosen.name ?? "") && await chosen.sameAs(current.element) ? current : null;
}

export async function foregroundTarget(inertiaPid: number): Promise<DesktopTarget | null> {
  const app = await xa11y.App.foreground({ timeout: 0 });
  if (!app.pid || app.pid === inertiaPid || !permittedApp(app.name, "")) return null;
  const windows = (await app.windows()).filter((child) => child.active);
  if (windows.length !== 1) return null;
  const element = windows[0]!;
  if (element.pid !== app.pid || !eligibleWindow(app.name, element)) return null;
  const bounds = element.bounds!;
  const title = element.name ?? "";
  const win = process.platform === "win32" ? windowsFrame(app.pid, element.raw.native_window_handle, bounds) : null;
  const target = { pid: app.pid, bounds, title };
  const located = process.platform === "darwin" ? matchMacWindow(listMacWindows(target), target) : null;
  const id = win ?? located?.id;
  if (!id) return null;
  return { element, frame: located?.bounds ?? bounds, id, pid: app.pid, app: app.name, title };
}

export async function sameTarget(target: DesktopTarget, next: DesktopTarget | null): Promise<boolean> {
  return !!next && target.id === next.id && target.pid === next.pid && target.title === next.title
    && target.app === next.app && target.frame.x === next.frame.x && target.frame.y === next.frame.y
    && target.frame.width === next.frame.width && target.frame.height === next.frame.height
    && await target.element.sameAs(next.element);
}

export async function targetPixels(target: DesktopTarget, directory: string) {
  if (process.platform === "darwin") return windowImage(await macWindowPixels(directory).capture(target.id));
  return captureWindowPixels(target.id, target.frame);
}
