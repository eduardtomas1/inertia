import ffi, { type DataType } from "ffi-rs";
import type { SnapshotRect } from "../../shared/snapshots.js";

const { DataType: D, load, open } = ffi;
const user = "inertia-desktop-user";
const gdi = "inertia-desktop-gdi";
const shell = "inertia-desktop-scaling";
const kernel = "inertia-desktop-processes";
const dwm = "inertia-desktop-compositor";
let userReady = false;
let graphicsReady = false;
let listReady = false;

function call<T extends DataType>(library: string, funcName: string, retType: T, paramsType: DataType[], paramsValue: unknown[]) {
  return load({ library, funcName, retType, paramsType, paramsValue } as never) as T extends DataType.BigInt ? bigint : number;
}

function ensureUser(): void {
  if (userReady) return;
  open({ library: user, path: "user32.dll" });
  userReady = true;
}

function packedPoint(x: number, y: number): bigint {
  return BigInt.asUintN(32, BigInt(x)) | (BigInt(y) << 32n);
}

export function physicalDisplay(frame: SnapshotRect): SnapshotRect {
  ensureUser();
  const center = packedPoint(frame.x + Math.floor(frame.width / 2), frame.y + Math.floor(frame.height / 2));
  const handle = call(user, "MonitorFromPoint", D.BigInt, [D.BigInt, D.U32], [center, 0]);
  const info = Buffer.alloc(40);
  info.writeUInt32LE(info.length);
  if (!handle || !call(user, "GetMonitorInfoW", D.I32, [D.BigInt, D.U8Array], [handle, info])) throw new Error("display");
  const x = info.readInt32LE(4), y = info.readInt32LE(8);
  const width = info.readInt32LE(12) - x, height = info.readInt32LE(16) - y;
  if (width <= 0 || height <= 0 || width * height > 64_000_000 || Math.abs(frame.x - x) > 4 || Math.abs(frame.y - y) > 4
    || Math.abs(frame.width - width) > 4 || Math.abs(frame.height - height) > 4) throw new Error("display");
  return { x, y, width, height };
}

export function allowWorkerActivation(workerPid: number): void {
  if (!Number.isSafeInteger(workerPid) || workerPid <= 0 || workerPid >= 0xffffffff) throw new Error("Invalid worker.");
  ensureUser();
  call(user, "AllowSetForegroundWindow", D.I32, [D.U32], [workerPid]);
}

function foregroundHandle(): bigint {
  ensureUser();
  return call(user, "GetForegroundWindow", D.BigInt, [], []);
}

function processName(pid: number): string {
  const handle = call(kernel, "OpenProcess", D.BigInt, [D.U32, D.I32, D.U32], [0x1000, 0, pid]);
  if (!handle) return "";
  try {
    const bytes = Buffer.alloc(4096);
    const length = Buffer.alloc(4);
    length.writeUInt32LE(bytes.length / 2);
    if (!call(kernel, "QueryFullProcessImageNameW", D.I32, [D.BigInt, D.U32, D.U8Array, D.U8Array], [handle, 0, bytes, length])) return "";
    const path = bytes.toString("utf16le", 0, length.readUInt32LE() * 2);
    return path.slice(path.lastIndexOf("\\") + 1).replace(/\.exe$/iu, "");
  } finally { call(kernel, "CloseHandle", D.I32, [D.BigInt], [handle]); }
}

export function listWindows() {
  const foreground = foregroundHandle();
  if (!listReady) {
    open({ library: kernel, path: "kernel32.dll" });
    open({ library: dwm, path: "dwmapi.dll" });
    listReady = true;
  }
  const result = [];
  const names = new Map<number, string>();
  const visited = new Set<bigint>();
  let handle = call(user, "GetTopWindow", D.BigInt, [D.BigInt], [0n]);
  const rect = Buffer.alloc(16), owner = Buffer.alloc(4), cloaked = Buffer.alloc(4), title = Buffer.alloc(4096);
  while (handle) {
    const current = handle;
    if (visited.has(current) || visited.size >= 4096) throw new Error("Unstable window order.");
    visited.add(current);
    handle = call(user, "GetWindow", D.BigInt, [D.BigInt, D.U32], [current, 2]);
    if (!handle && !call(user, "IsWindow", D.I32, [D.BigInt], [current])) throw new Error("unstable");
    if (!call(user, "IsWindowVisible", D.I32, [D.BigInt], [current])
      || !call(user, "GetWindowThreadProcessId", D.U32, [D.BigInt, D.U8Array], [current, owner])) continue;
    if (call(dwm, "DwmGetWindowAttribute", D.I32, [D.BigInt, D.U32, D.U8Array, D.U32], [current, 9, rect, 16])
      && !call(user, "GetWindowRect", D.I32, [D.BigInt, D.U8Array], [current, rect])) continue;
    const x = rect.readInt32LE(0), y = rect.readInt32LE(4);
    const width = rect.readInt32LE(8) - x, height = rect.readInt32LE(12) - y;
    if (width <= 0 || height <= 0 || (!call(dwm, "DwmGetWindowAttribute", D.I32,
      [D.BigInt, D.U32, D.U8Array, D.U32], [current, 14, cloaked, 4]) && cloaked.readUInt32LE())) continue;
    const pid = owner.readUInt32LE();
    if (!names.has(pid)) names.set(pid, processName(pid));
    const length = call(user, "GetWindowTextW", D.I32, [D.BigInt, D.U8Array, D.I32], [current, title, title.length / 2]);
    const style = call(user, "GetWindowLongW", D.I32, [D.BigInt, D.I32], [current, -20]);
    const layered = (style & 0x80000) !== 0;
    result.push({
      pid, id: Number(BigInt.asUintN(32, current)), app: names.get(pid)!, title: title.toString("utf16le", 0, length * 2),
      active: current === foreground, minimized: !!call(user, "IsIconic", D.I32, [D.BigInt], [current]),
      ...(layered ? { translucent: true, clickThrough: !!(style & 0x20) } : {}),
      bounds: { x, y, width, height },
    });
  }
  return result;
}

export function nativeWindowId(handle: unknown): number | null {
  if (typeof handle !== "string" && typeof handle !== "number" && typeof handle !== "bigint") return null;
  try { return Number(BigInt.asUintN(32, BigInt(handle))) || null; } catch { return null; }
}

export function windowAt({ x, y }: { x: number; y: number }): number | null {
  ensureUser();
  const point = packedPoint(x, y);
  const child = call(user, "WindowFromPoint", D.BigInt, [D.BigInt], [point]);
  return child ? nativeWindowId(call(user, "GetAncestor", D.BigInt, [D.BigInt, D.U32], [child, 2])) : null;
}

export function inputHeld(): boolean {
  ensureUser();
  return [1, 2, 4, 16, 17, 18, 91, 92].some((key) => (call(user, "GetAsyncKeyState", D.I32, [D.I32], [key]) & 0x8000) !== 0);
}

export function activeWindow(pid: number, handle: unknown): number | null {
  const id = foregroundHandle();
  if (!id || nativeWindowId(id) !== nativeWindowId(handle) || call(user, "IsIconic", D.I32, [D.BigInt], [id])
    || !call(user, "IsWindowVisible", D.I32, [D.BigInt], [id])) return null;
  const owner = Buffer.alloc(4);
  return call(user, "GetWindowThreadProcessId", D.U32, [D.BigInt, D.U8Array], [id, owner])
    && owner.readUInt32LE() === pid ? Number(BigInt.asUintN(32, id)) : null;
}

export function windowsFrame(pid: number, handle: unknown, bounds: SnapshotRect): number | null {
  const id = activeWindow(pid, handle);
  const rect = Buffer.alloc(16);
  if (!id || !call(user, "GetWindowRect", D.I32, [D.BigInt, D.U8Array], [BigInt.asIntN(32, BigInt(id)), rect])) return null;
  const x = rect.readInt32LE(0), y = rect.readInt32LE(4);
  return x === bounds.x && y === bounds.y && rect.readInt32LE(8) - x === bounds.width
    && rect.readInt32LE(12) - y === bounds.height ? id : null;
}

function matchesDisplayScale(handle: bigint): boolean {
  const dpi = call(user, "GetDpiForWindow", D.U32, [D.BigInt], [handle]);
  const monitor = call(user, "MonitorFromWindow", D.BigInt, [D.BigInt, D.U32], [handle, 0]);
  const scale = Buffer.alloc(4);
  return !!dpi && !!monitor && call(shell, "GetScaleFactorForMonitor", D.I32, [D.BigInt, D.U8Array], [monitor, scale]) === 0
    && Math.round(96 * scale.readUInt32LE() / 100) === dpi;
}

export function captureWindowPixels(id: number, { width, height }: SnapshotRect) {
  const handle = foregroundHandle();
  if (Number(BigInt.asUintN(32, handle)) !== id || !id || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || width * height > 16_000_000) throw new Error("Invalid window.");
  if (!graphicsReady) {
    open({ library: gdi, path: "gdi32.dll" });
    open({ library: shell, path: "shcore.dll" });
    graphicsReady = true;
  }
  if (!matchesDisplayScale(handle)) return null;
  const screen = call(user, "GetDC", D.BigInt, [D.BigInt], [0n]);
  if (!screen) throw new Error("Display unavailable.");
  let dc = 0n, bitmap = 0n, previous = 0n;
  try {
    dc = call(gdi, "CreateCompatibleDC", D.BigInt, [D.BigInt], [screen]);
    bitmap = call(gdi, "CreateCompatibleBitmap", D.BigInt, [D.BigInt, D.I32, D.I32], [screen, width, height]);
    if (!dc || !bitmap) throw new Error("Surface unavailable.");
    previous = call(gdi, "SelectObject", D.BigInt, [D.BigInt, D.BigInt], [dc, bitmap]);
    if (!previous || !call(user, "PrintWindow", D.I32, [D.BigInt, D.BigInt, D.U32], [handle, dc, 2])) throw new Error("Capture failed.");
    if (!call(gdi, "SelectObject", D.BigInt, [D.BigInt, D.BigInt], [dc, previous])) throw new Error("Surface still selected.");
    previous = 0n;
    const header = Buffer.alloc(44);
    header.writeUInt32LE(40);
    header.writeInt32LE(width, 4);
    header.writeInt32LE(-height, 8);
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(32, 14);
    const pixels = Buffer.alloc(width * height * 4);
    const rows = call(gdi, "GetDIBits", D.I32, [D.BigInt, D.BigInt, D.U32, D.U32, D.U8Array, D.U8Array, D.U32],
      [dc, bitmap, 0, height, pixels, header, 0]);
    if (rows !== height) throw new Error("Incomplete image.");
    for (let i = 0; i < pixels.length; i += 4) {
      const blue = pixels[i]!;
      pixels[i] = pixels[i + 2]!;
      pixels[i + 2] = blue;
      pixels[i + 3] = 255;
    }
    return { width, height, pixels };
  } finally {
    if (previous) call(gdi, "SelectObject", D.BigInt, [D.BigInt, D.BigInt], [dc, previous]);
    if (bitmap) call(gdi, "DeleteObject", D.I32, [D.BigInt], [bitmap]);
    if (dc) call(gdi, "DeleteDC", D.I32, [D.BigInt], [dc]);
    call(user, "ReleaseDC", D.I32, [D.BigInt, D.BigInt], [0n, screen]);
  }
}
