import ffi, { type DataType } from "ffi-rs";
import type { SnapshotRect } from "../../shared/snapshots.js";

const { DataType: D, load, open } = ffi;
const user = "inertia-desktop-user";
const gdi = "inertia-desktop-gdi";
let ready = false;

function call(library: string, funcName: string, retType: DataType, paramsType: DataType[], paramsValue: unknown[]): number {
  return load({ library, funcName, retType, paramsType, paramsValue } as never) as number;
}

function foregroundHandle(): number {
  if (!ready) {
    open({ library: user, path: "user32.dll" });
    open({ library: gdi, path: "gdi32.dll" });
    ready = true;
  }
  return call(user, "GetForegroundWindow", D.U64, [], []);
}

export function windowsFrame(pid: number, handle: unknown, bounds: SnapshotRect): number | null {
  const id = foregroundHandle();
  if (!id || id !== Number(handle) || call(user, "IsIconic", D.I32, [D.U64], [id])
    || !call(user, "IsWindowVisible", D.I32, [D.U64], [id])) return null;
  const owner = Buffer.alloc(4);
  const rect = Buffer.alloc(16);
  if (!call(user, "GetWindowThreadProcessId", D.U32, [D.U64, D.U8Array], [id, owner])
    || owner.readUInt32LE() !== pid || !call(user, "GetWindowRect", D.I32, [D.U64, D.U8Array], [id, rect])) return null;
  const x = rect.readInt32LE(0), y = rect.readInt32LE(4);
  return x === bounds.x && y === bounds.y && rect.readInt32LE(8) - x === bounds.width
    && rect.readInt32LE(12) - y === bounds.height ? id : null;
}

export function captureWindowPixels(id: number, { width, height }: SnapshotRect) {
  if (foregroundHandle() !== id || !id || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || width * height > 16_000_000) throw new Error("Invalid window.");
  const screen = call(user, "GetDC", D.U64, [D.U64], [0]);
  if (!screen) throw new Error("Display unavailable.");
  let dc = 0, bitmap = 0, previous = 0;
  try {
    dc = call(gdi, "CreateCompatibleDC", D.U64, [D.U64], [screen]);
    bitmap = call(gdi, "CreateCompatibleBitmap", D.U64, [D.U64, D.I32, D.I32], [screen, width, height]);
    if (!dc || !bitmap) throw new Error("Surface unavailable.");
    previous = call(gdi, "SelectObject", D.U64, [D.U64, D.U64], [dc, bitmap]);
    if (!previous || !call(user, "PrintWindow", D.I32, [D.U64, D.U64, D.U32], [id, dc, 2])) throw new Error("Capture failed.");
    call(gdi, "SelectObject", D.U64, [D.U64, D.U64], [dc, previous]);
    previous = 0;
    const header = Buffer.alloc(44);
    header.writeUInt32LE(40);
    header.writeInt32LE(width, 4);
    header.writeInt32LE(-height, 8);
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(32, 14);
    const pixels = Buffer.alloc(width * height * 4);
    const rows = call(gdi, "GetDIBits", D.I32, [D.U64, D.U64, D.U32, D.U32, D.U8Array, D.U8Array, D.U32],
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
    if (previous) call(gdi, "SelectObject", D.U64, [D.U64, D.U64], [dc, previous]);
    if (bitmap) call(gdi, "DeleteObject", D.I32, [D.U64], [bitmap]);
    if (dc) call(gdi, "DeleteDC", D.I32, [D.U64], [dc]);
    call(user, "ReleaseDC", D.I32, [D.U64, D.U64], [0, screen]);
  }
}
