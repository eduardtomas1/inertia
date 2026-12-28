import ffi, { type DataType } from "ffi-rs";
import type { SnapshotRect } from "../../shared/snapshots.js";

const { DataType: D, load, open } = ffi;
const user = "inertia-desktop-user";
const gdi = "inertia-desktop-gdi";
const shell = "inertia-desktop-scaling";
let userReady = false;
let graphicsReady = false;

function call<T extends DataType>(library: string, funcName: string, retType: T, paramsType: DataType[], paramsValue: unknown[]) {
  return load({ library, funcName, retType, paramsType, paramsValue } as never) as T extends DataType.BigInt ? bigint : number;
}

function ensureUser(): void {
  if (userReady) return;
  open({ library: user, path: "user32.dll" });
  userReady = true;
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

export function activeWindow(pid: number, handle: unknown): number | null {
  const id = foregroundHandle();
  if (typeof handle !== "string" && typeof handle !== "number" && typeof handle !== "bigint") return null;
  let expected: bigint;
  try { expected = BigInt(handle); } catch { return null; }
  if (!id || BigInt.asUintN(32, id) !== BigInt.asUintN(32, expected) || call(user, "IsIconic", D.I32, [D.BigInt], [id])
    || !call(user, "IsWindowVisible", D.I32, [D.BigInt], [id])) return null;
  const owner = Buffer.alloc(4);
  return call(user, "GetWindowThreadProcessId", D.U32, [D.BigInt, D.U8Array], [id, owner])
    && owner.readUInt32LE() === pid ? Number(BigInt.asUintN(32, id)) : null;
}

export function windowsFrame(pid: number, handle: unknown, bounds: SnapshotRect): number | null {
  const id = activeWindow(pid, handle);
  const rect = Buffer.alloc(16);
  if (!id || !call(user, "GetWindowRect", D.I32, [D.BigInt, D.U8Array], [BigInt(id), rect])) return null;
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
