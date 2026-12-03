import { spawn } from "node:child_process";
import { once } from "node:events";

import { describe, expect, it, vi } from "vitest";

import {
  forceKillRuntimeProcessTree,
} from "../../src/main/runtime-process-tree";
import { posixDescendantPids } from "../../src/node/posix-process-tree";
import { linuxProcessGroupCanExecute } from
  "../../src/node/runtime-owned-process-posix";
import { executableProcessExists } from "../helpers/executable-process";

function processError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

function processStat(pid: number, state = "S"): string {
  return `${pid} (inertia-test) ${state} 1 1 1`;
}

async function waitForProcessExit(pid: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (!executableProcessExists(pid)) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Process ${pid} did not exit.`);
}

describe("runtime process-tree termination", () => {
  it("classifies zombie-only Linux groups without accepting unknown state", () => {
    const processIds = () => ["2", "100", "101", "900"];
    const states = new Map([
      ["2", "2 (kthreadd) S 0 0 0"],
      ["100", "100 (root) Z 1 100 100"],
      ["101", "101 (child) x 1 100 100"],
      ["900", "900 (unrelated) S 1 900 900"],
    ]);
    const readStat = (pid: string) => states.get(pid)!;

    expect(linuxProcessGroupCanExecute(100, {
      processIds,
      readStat,
    })).toBe(false);
    states.set("101", "101 (child) R 1 100 100");
    expect(linuxProcessGroupCanExecute(100, {
      processIds,
      readStat,
    })).toBe(true);
    states.set("101", "malformed");
    expect(linuxProcessGroupCanExecute(100, {
      processIds,
      readStat,
    })).toBeNull();
  });

  it("orders nested descendants before their parents", () => {
    expect(posixDescendantPids(100, [
      "100 1",
      "101 100",
      "102 101",
      "103 100",
      "900 1",
    ].join("\n"))).toEqual([102, 101, 103]);
  });

  it("freezes and kills every discovered POSIX descendant", async () => {
    const kill = vi.fn((_pid: number, signal?: number | NodeJS.Signals): true => {
      if (signal === 0) throw processError("ESRCH");
      return true;
    });
    const spawnProcessSync = vi.fn(() => ({
      pid: 1,
      output: [],
      stdout: "100 1 T\n101 100 T\n102 101 T\n",
      stderr: "",
      status: 0,
      signal: null,
      error: undefined,
    }));
    await forceKillRuntimeProcessTree(100, {
      platform: "linux",
      kill,
      readFile: (path) => processStat(Number(path.split("/")[2])),
      spawnProcessSync: spawnProcessSync as never,
    });

    expect(spawnProcessSync).toHaveBeenCalledWith(
      "/bin/ps",
      ["-axo", "pid=,ppid=,stat="],
      expect.objectContaining({
        maxBuffer: 2 * 1024 * 1024,
        shell: false,
        timeout: 250,
      }),
    );
    expect(kill.mock.calls).toEqual([
      [100, "SIGSTOP"],
      [-101, "SIGSTOP"],
      [101, "SIGSTOP"],
      [-102, "SIGSTOP"],
      [102, "SIGSTOP"],
      [-102, "SIGKILL"],
      [102, "SIGKILL"],
      [-101, "SIGKILL"],
      [101, "SIGKILL"],
      [100, "SIGKILL"],
      [100, 0],
      [102, 0],
      [101, 0],
    ]);
  });

  it("freezes descendants discovered during the POSIX snapshot race", async () => {
    const kill = vi.fn((_pid: number, signal?: number | NodeJS.Signals): true => {
      if (signal === 0) throw processError("ESRCH");
      return true;
    });
    const tables = [
      "100 1 T\n101 100 T\n",
      "100 1 T\n101 100 T\n102 101 T\n",
      "100 1 T\n101 100 T\n102 101 T\n",
    ];
    const spawnProcessSync = vi.fn(() => ({
      stdout: tables.shift() ?? "",
      status: 0,
    }));

    await forceKillRuntimeProcessTree(100, {
      platform: "darwin",
      kill,
      spawnProcessSync: spawnProcessSync as never,
    });

    expect(spawnProcessSync).toHaveBeenCalledTimes(3);
    expect(kill.mock.calls).toContainEqual([-102, "SIGSTOP"]);
    expect(kill.mock.calls).toContainEqual([102, "SIGKILL"]);
    expect(kill.mock.calls).toContainEqual([102, 0]);
  });

  it("does not confirm a reparented tree when the root cannot be frozen", async () => {
    const kill = vi.fn((pid: number, signal?: number | NodeJS.Signals): true => {
      if (pid === 100 && signal === "SIGSTOP") throw new Error("ESRCH");
      return true;
    });
    const spawnProcessSync = vi.fn(() => ({
      stdout: "101 1 S\n",
      status: 0,
    }));

    await expect(forceKillRuntimeProcessTree(100, {
      platform: "linux",
      kill,
      spawnProcessSync: spawnProcessSync as never,
    })).resolves.toBe(false);

    expect(kill).toHaveBeenCalledWith(100, "SIGSTOP");
    expect(spawnProcessSync).toHaveBeenCalledOnce();
    expect(kill).not.toHaveBeenCalledWith(101, "SIGKILL");
  });

  it("does not confirm a zombie root as live cleanup authority", async () => {
    const kill = vi.fn(() => true as const);
    const spawnProcessSync = vi.fn(() => ({
      stdout: "100 1 Z\n",
      status: 0,
    }));

    await expect(forceKillRuntimeProcessTree(100, {
      platform: "darwin",
      kill,
      spawnProcessSync: spawnProcessSync as never,
    })).resolves.toBe(false);
  });

  it.each([
    { platform: "linux", state: "R" },
    { platform: "darwin", state: "D" },
  ] as const)(
    "does not confirm a $platform tree whose root stayed $state before the kill",
    async ({ platform, state }) => {
      const kill = vi.fn((_pid: number, signal?: number | NodeJS.Signals): true => {
        if (signal === 0) throw processError("ESRCH");
        return true;
      });
      const spawnProcessSync = vi.fn(() => ({
        stdout: `100 1 ${state}\n`,
        status: 0,
      }));

      let clock = 0;
      const pause = vi.fn((ms: number) => { clock += ms; });
      await expect(forceKillRuntimeProcessTree(100, {
        platform,
        kill,
        readFile: () => processStat(100, "Z"),
        spawnProcessSync: spawnProcessSync as never,
        deadlineAt: 2_000,
        now: () => clock,
        pause,
      })).resolves.toBe(false);

      expect(spawnProcessSync).toHaveBeenCalledTimes(15);
      expect(kill).toHaveBeenCalledWith(100, "SIGKILL");
    },
  );

  it.each(["Z", "X", "x"])(
    "confirms a post-kill Linux %s state without waiting for external reaping",
    async (state) => {
      const kill = vi.fn(() => true as const);
      const spawnProcessSync = vi.fn(() => ({
        stdout: "100 1 T\n",
        status: 0,
      }));

      await expect(forceKillRuntimeProcessTree(100, {
        platform: "linux",
        kill,
        readFile: () => processStat(100, state),
        spawnProcessSync: spawnProcessSync as never,
      })).resolves.toBe(true);

      expect(kill).not.toHaveBeenCalledWith(100, 0);
    },
  );

  it("keeps non-ESRCH Linux exit probes unconfirmed", async () => {
    vi.useFakeTimers();
    try {
      const kill = vi.fn((
        _pid: number,
        signal?: number | NodeJS.Signals,
      ): true => {
        if (signal === 0) throw processError("EPERM");
        return true;
      });
      const deadlineAt = Date.now() + 20;
      const termination = forceKillRuntimeProcessTree(100, {
        platform: "linux",
        kill,
        readFile: () => { throw processError("EPERM"); },
        spawnProcessSync: vi.fn(() => ({
          stdout: "100 1 T\n",
          status: 0,
        })) as never,
        deadlineAt,
      });

      await vi.advanceTimersByTimeAsync(20);
      await expect(termination).resolves.toBe(false);
      expect(kill).toHaveBeenCalledWith(100, 0);
      expect(Date.now()).toBe(deadlineAt);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an unknown Linux process state unconfirmed", async () => {
    vi.useFakeTimers();
    try {
      const kill = vi.fn(() => true as const);
      const deadlineAt = Date.now() + 20;
      const termination = forceKillRuntimeProcessTree(100, {
        platform: "linux",
        kill,
        readFile: () => processStat(100, "?"),
        spawnProcessSync: vi.fn(() => ({
          stdout: "100 1 T\n",
          status: 0,
        })) as never,
        deadlineAt,
      });

      await vi.advanceTimersByTimeAsync(20);
      await expect(termination).resolves.toBe(false);
      expect(kill).toHaveBeenCalledWith(100, 0);
      expect(Date.now()).toBe(deadlineAt);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the event loop responsive while a surviving descendant remains unconfirmed", async () => {
    vi.useFakeTimers();
    try {
      const kill = vi.fn((
        pid: number,
        signal?: number | NodeJS.Signals,
      ): true => {
        if (signal === 0 && pid !== 101) {
          throw processError("ESRCH");
        }
        return true;
      });
      const spawnProcessSync = vi.fn(() => ({
        stdout: "100 1 T\n101 100 T\n",
        status: 0,
      }));
      let eventLoopProgressed = false;
      let settled = false;
      const deadlineAt = Date.now() + 25;
      const termination = forceKillRuntimeProcessTree(100, {
        platform: "linux",
        kill,
        readFile: (path) => processStat(Number(path.split("/")[2])),
        spawnProcessSync: spawnProcessSync as never,
        deadlineAt,
      }).then((confirmed) => {
        settled = true;
        return confirmed;
      });
      setTimeout(() => {
        eventLoopProgressed = true;
      }, 5);

      await vi.advanceTimersByTimeAsync(5);
      expect(eventLoopProgressed).toBe(true);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(20);
      await expect(termination).resolves.toBe(false);
      expect(kill).toHaveBeenCalledWith(101, 0);
      expect(Date.now()).toBe(deadlineAt);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits boundedly for Windows tree termination", async () => {
    const spawnProcessSync = vi.fn((..._args: unknown[]) => ({
      status: 0,
      error: undefined,
    }));
    const kill = vi.fn();
    const environment = {
      SystemRoot: "C:\\Windows",
      PATH: "",
    };

    const confirmed = await forceKillRuntimeProcessTree(100, {
      platform: "win32",
      environment,
      kill,
      spawnProcessSync: spawnProcessSync as never,
    });

    expect(spawnProcessSync).toHaveBeenCalledWith(
      "C:\\Windows\\System32\\taskkill.exe",
      ["/pid", "100", "/t", "/f"],
      {
        env: environment,
        timeout: expect.any(Number),
        shell: false,
        windowsHide: true,
        stdio: "ignore",
      },
    );
    const taskkillOptions = spawnProcessSync.mock.calls[0]?.[2] as
      | { timeout?: number }
      | undefined;
    expect(taskkillOptions?.timeout).toBeGreaterThan(0);
    expect(taskkillOptions?.timeout).toBeLessThanOrEqual(2_000);
    expect(confirmed).toBe(true);
    expect(kill).not.toHaveBeenCalled();
  });

  it("reports Windows tree cleanup as unconfirmed when taskkill fails", async () => {
    const kill = vi.fn();

    const confirmed = await forceKillRuntimeProcessTree(100, {
      platform: "win32",
      environment: { SystemRoot: "C:\\Windows" },
      kill,
      spawnProcessSync: vi.fn(() => ({
        status: 1,
        error: new Error("taskkill failed"),
      })) as never,
    });

    expect(confirmed).toBe(false);
    expect(kill).toHaveBeenCalledWith(100, "SIGKILL");
  });

  it("does not search PATH when the trusted Windows system root is unavailable", async () => {
    const kill = vi.fn();
    const spawnProcessSync = vi.fn();

    const confirmed = await forceKillRuntimeProcessTree(100, {
      platform: "win32",
      environment: { PATH: "C:\\untrusted" },
      kill,
      spawnProcessSync: spawnProcessSync as never,
    });

    expect(confirmed).toBe(false);
    expect(spawnProcessSync).not.toHaveBeenCalled();
    expect(kill).toHaveBeenCalledWith(100, "SIGKILL");
  });

  it.skipIf(process.platform !== "win32")(
    "force-stops a real Windows utility process and its provider descendant with PATH scrubbed",
    async () => {
      const parent = spawn(
        process.execPath,
        [
          "-e",
          [
            "const { spawn } = require('node:child_process');",
            "const child = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'],",
            "  { stdio: 'ignore', windowsHide: true });",
            "process.stdout.write(String(child.pid) + '\\n');",
            "setInterval(() => undefined, 1000);",
          ].join("\n"),
        ],
        {
          stdio: ["ignore", "pipe", "ignore"],
          windowsHide: true,
        },
      );
      const chunks: Buffer[] = [];
      parent.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      while (!Buffer.concat(chunks).toString("utf8").includes("\n")) {
        await Promise.race([
          once(parent.stdout, "data"),
          new Promise((_, reject) => setTimeout(
            () => reject(new Error("Descendant PID was not reported.")),
            5_000,
          )),
        ]);
      }
      const descendantPid = Number(
        Buffer.concat(chunks).toString("utf8").trim(),
      );
      expect(descendantPid).toBeGreaterThan(1);
      try {
        const confirmed = await forceKillRuntimeProcessTree(parent.pid!, {
          environment: {
            ...process.env,
            PATH: "",
          },
        });
        expect(confirmed).toBe(true);
        await Promise.all([
          waitForProcessExit(parent.pid!),
          waitForProcessExit(descendantPid),
        ]);
      } finally {
        try { process.kill(parent.pid!, "SIGKILL"); } catch { /* Gone. */ }
        try { process.kill(descendantPid, "SIGKILL"); } catch { /* Gone. */ }
      }
    },
    10_000,
  );

  it.skipIf(process.platform === "win32")(
    "force-stops a real utility-shaped process and its detached provider descendant",
    async () => {
      const parent = spawn(
        process.execPath,
        [
          "-e",
          [
            "const { spawn } = require('node:child_process');",
            "const child = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'],",
            "  { detached: true, stdio: 'ignore' });",
            "process.stdout.write(String(child.pid) + '\\n');",
            "setInterval(() => undefined, 1000);",
          ].join("\n"),
        ],
        {
          stdio: ["ignore", "pipe", "ignore"],
        },
      );
      const chunks: Buffer[] = [];
      parent.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      while (!Buffer.concat(chunks).toString("utf8").includes("\n")) {
        await Promise.race([
          once(parent.stdout, "data"),
          new Promise((_, reject) => setTimeout(
            () => reject(new Error("Detached child PID was not reported.")),
            5_000,
          )),
        ]);
      }
      const descendantPid = Number(
        Buffer.concat(chunks).toString("utf8").trim(),
      );
      expect(descendantPid).toBeGreaterThan(1);
      try {
        await forceKillRuntimeProcessTree(parent.pid!);
        await Promise.all([
          waitForProcessExit(parent.pid!),
          waitForProcessExit(descendantPid),
        ]);
      } finally {
        try { process.kill(parent.pid!, "SIGKILL"); } catch { /* Gone. */ }
        try { process.kill(descendantPid, "SIGKILL"); } catch { /* Gone. */ }
      }
    },
    10_000,
  );
});
