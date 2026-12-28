import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  activeWindow, allowWorkerActivation, captureWindowPixels, inputHeld, listWindows, nativeWindowId, physicalDisplay, windowAt, windowsFrame,
} from "../../src/main/desktop/windows";

interface Invocation {
  funcName: string;
  paramsValue: Array<Buffer | number | bigint>;
}

const ffi = vi.hoisted(() => ({ load: vi.fn(), open: vi.fn() }));
vi.mock("ffi-rs", () => ({ default: { ...ffi, DataType: { BigInt: 16, I32: 1, U32: 2, U8Array: 3 } } }));

const frame = { x: -120, y: 30, width: 2, height: 1 };
const id = 0x80000007;
const native = BigInt.asIntN(32, BigInt(id));
const dc = 0xffff_ffff_8123_4567n;

function respond({ funcName, paramsValue: args }: Invocation): number | bigint {
  switch (funcName) {
    case "GetForegroundWindow": return native;
    case "IsIconic": return 0;
    case "GetWindowThreadProcessId":
      (args[1] as Buffer).writeUInt32LE(99);
      return 1;
    case "GetWindowRect":
      [-120, 30, -118, 31].forEach((value, i) => (args[1] as Buffer).writeInt32LE(value, i * 4));
      return 1;
    case "GetDpiForWindow": return 144;
    case "MonitorFromWindow": return 1n;
    case "GetScaleFactorForMonitor":
      (args[1] as Buffer).writeUInt32LE(150);
      return 0;
    case "GetDC": return dc;
    case "CreateCompatibleDC": return dc + 1n;
    case "CreateCompatibleBitmap": return dc + 2n;
    case "SelectObject": return dc + 3n;
    case "GetDIBits":
      (args[4] as Buffer).set([0, 25, 255, 0, 1, 2, 3, 0]);
      return 1;
    default: return 1;
  }
}

beforeEach(() => {
  ffi.load.mockReset().mockImplementation(respond);
});

function calls(name: string) {
  return ffi.load.mock.calls.filter(([call]) => call.funcName === name).map(([call]) => call.paramsValue);
}

describe("Windows window capture", () => {
  it("uses the monitor's exact pixel bounds for fractional scaling and rejects a different display", () => {
    ffi.load.mockImplementation(({ funcName, paramsValue: args }: Invocation) => {
      if (funcName === "MonitorFromPoint") return dc;
      if (funcName !== "GetMonitorInfoW") throw new Error(funcName);
      const info = args[1] as Buffer;
      expect(info.readUInt32LE()).toBe(40);
      [-1920, -180, 0, 900].forEach((value, i) => info.writeInt32LE(value, 4 + i * 4));
      return 1;
    });
    const monitor = { x: -1920, y: -180, width: 1920, height: 1080 };
    expect(physicalDisplay({ ...monitor, width: 1921, height: 1079 })).toEqual(monitor);
    expect(calls("MonitorFromPoint")).toEqual([[(359n << 32n) | 0xfffffc40n, 0]]);
    expect(() => physicalDisplay({ ...monitor, x: 0 })).toThrow("display");
    ffi.load.mockReturnValueOnce(0n);
    expect(() => physicalDisplay(monitor)).toThrow("display");
  });

  it("uses signed coordinates and preserves native handle bits during hit testing", () => {
    ffi.load.mockImplementation(({ funcName }: Invocation) => funcName === "WindowFromPoint" ? dc : native);
    expect(windowAt({ x: -160, y: -8 })).toBe(id);
    expect(calls("WindowFromPoint")).toEqual([[(-8n << 32n) | 0xffffff60n]]);
    expect(calls("GetAncestor")).toEqual([[dc, 2]]);
    expect(nativeWindowId("0xffffffff80000007")).toBe(id);
    expect(nativeWindowId("invalid")).toBeNull();
    expect(nativeWindowId(0)).toBeNull();
  });

  it("distinguishes held buttons or modifiers from released keys with a recent press", () => {
    ffi.load.mockReturnValue(1);
    expect(inputHeld()).toBe(false);
    ffi.load.mockImplementation(({ paramsValue }: Invocation) => paramsValue[0] === 17 ? 0x8001 : 0);
    expect(inputHeld()).toBe(true);
  });

  it("bounds native window enumeration, resolves process names once, and closes process handles", () => {
    ffi.load.mockImplementation((args: Invocation) => {
      const { funcName, paramsValue } = args;
      if (funcName === "GetTopWindow") return native;
      if (funcName === "GetWindow") return paramsValue[0] === native ? 7n : 0n;
      if (funcName === "OpenProcess") return dc;
      if (funcName === "QueryFullProcessImageNameW") {
        const path = "C:\\Apps\\Editor.exe";
        (paramsValue[2] as Buffer).write(path, "utf16le");
        (paramsValue[3] as Buffer).writeUInt32LE(path.length);
        return 1;
      }
      if (funcName === "GetWindowTextW") {
        (paramsValue[1] as Buffer).write("Test", "utf16le");
        return 4;
      }
      if (funcName === "DwmGetWindowAttribute") {
        if (paramsValue[1] === 9) {
          if (paramsValue[0] !== native) return -1;
          [-120, 30, -118, 31].forEach((value, i) => (paramsValue[2] as Buffer).writeInt32LE(value, i * 4));
        }
        return 0;
      }
      return respond(args);
    });
    expect(listWindows()).toEqual([id, 7].map((handle) => ({
      id: handle, title: "Test", app: "Editor", pid: 99, active: handle === id, bounds: frame, minimized: false,
    })));
    expect(calls("CloseHandle")).toEqual([[dc]]);
    expect(calls("GetWindowRect")).toHaveLength(1);
    ffi.load.mockImplementation((call: Invocation) => ["GetTopWindow", "GetWindow"].includes(call.funcName) ? native
      : call.funcName === "IsWindowVisible" ? 0 : respond(call));
    expect(() => listWindows()).toThrow("Unstable window order");
  });

  it("only passes foreground permission to a specific process", () => {
    for (const pid of [0, -1, 0xffff_ffff, 12.5]) expect(() => allowWorkerActivation(pid)).toThrow();
    allowWorkerActivation(73);
    expect(calls("AllowSetForegroundWindow")).toEqual([[73]]);
  });

  it("matches the signed or unsigned representation of a native handle to both the pid and the frame", () => {
    expect(windowsFrame(99, "0xffffffff80000007", frame)).toBe(id);
    expect(calls("GetWindowRect")[0]?.[0]).toBe(native);
    expect(windowsFrame(99, "0x80000007", frame)).toBe(id);
    expect(windowsFrame(99, id, { ...frame, x: -121 })).toBeNull();
    expect(activeWindow(88, id)).toBeNull();
    expect(activeWindow(99, "invalid")).toBeNull();
    expect(activeWindow(99, id + 1)).toBeNull();
  });

  it.each([["IsIconic", 1], ["IsWindowVisible", 0]] as const)("refuses an unavailable window via %s", (key, value) => {
    ffi.load.mockImplementation((call: Invocation) => call.funcName === key ? value : respond(call));
    expect(activeWindow(99, id)).toBeNull();
  });

  it("keeps all handle bits, converts BGRA to opaque RGBA and releases the surface", () => {
    const shot = captureWindowPixels(id, frame);
    expect(shot?.pixels).toEqual(Buffer.from([255, 25, 0, 255, 3, 2, 1, 255]));
    expect(calls("PrintWindow")).toEqual([[native, dc + 1n, 2]]);
    expect(calls("DeleteObject")).toEqual([[dc + 2n]]);
    expect(calls("DeleteDC")).toEqual([[dc + 1n]]);
    expect(calls("ReleaseDC")).toEqual([[0n, dc]]);
  });

  it.each(["PrintWindow", "GetDIBits"])("releases every GDI resource when %s fails", (key) => {
    ffi.load.mockImplementation((call: Invocation) => call.funcName === key ? 0 : respond(call));
    expect(() => captureWindowPixels(id, frame)).toThrow();
    expect(calls("SelectObject")).toHaveLength(2);
    expect(calls("DeleteObject")).toHaveLength(1);
    expect(calls("DeleteDC")).toHaveLength(1);
    expect(calls("ReleaseDC")).toHaveLength(1);
  });

  it("skips pixels when app and display DPI disagree and refuses oversized allocations", () => {
    ffi.load.mockImplementation((call: Invocation) => call.funcName === "GetDpiForWindow" ? 96 : respond(call));
    expect(captureWindowPixels(id, frame)).toBeNull();
    expect(() => captureWindowPixels(id, { ...frame, width: 16_000_001 })).toThrow();
    expect(calls("GetDC")).toHaveLength(0);
  });
});
