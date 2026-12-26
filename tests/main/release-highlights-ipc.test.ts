import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IpcMainInvokeEvent } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";

import { registerReleaseHighlightsIpc } from "../../src/main/release-highlights-ipc";
import { RELEASE_HIGHLIGHTS_FILE_NAME } from "../../src/main/release-highlights-ledger";
import { DESKTOP_IPC } from "../../src/shared/desktop-ipc";
import { RELEASE_HIGHLIGHT_VERSIONS } from "../../src/shared/release-highlights";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const NEWEST = RELEASE_HIGHLIGHT_VERSIONS.at(-1)!;
const event = {} as IpcMainInvokeEvent;
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function register(channel: "stable" | "canary", options: { earlierSessions: boolean }) {
  const directory = await mkdtemp(join(tmpdir(), "inertia-release-highlights-ipc-"));
  directories.push(directory);
  const earlierSessionMarker = join(directory, "window-state.json");
  if (options.earlierSessions) await writeFile(earlierSessionMarker, "{}");
  const handlers = new Map<string, Handler>();
  const assertTrusted = vi.fn();
  const deferred: Array<() => void> = [];
  registerReleaseHighlightsIpc({
    ipcMain: { handle: (name: string, handler: Handler) => { handlers.set(name, handler); } },
    assertTrusted,
    channel,
    currentVersion: NEWEST,
    directory,
    earlierSessionMarker,
    defer: (task) => { deferred.push(task); },
  });
  return {
    directory,
    assertTrusted,
    deferred,
    read: handlers.get(DESKTOP_IPC.getReleaseHighlights)!,
    acknowledge: handlers.get(DESKTOP_IPC.acknowledgeReleaseHighlights)!,
  };
}

describe("release highlights IPC", () => {
  it("reports the pending release with the stable release pages, without touching disk first", async () => {
    const ipc = await register("stable", { earlierSessions: true });

    expect(ipc.read(event)).toEqual({
      channel: "stable",
      currentVersion: NEWEST,
      pendingVersion: NEWEST,
      releasePages: RELEASE_HIGHLIGHT_VERSIONS.map((version) => ({
        version,
        url: `https://github.com/eduardtomas1/inertia/releases/tag/v${version}`,
      })),
    });
    expect(ipc.deferred).toHaveLength(1);
    await expect(readFile(join(ipc.directory, RELEASE_HIGHLIGHTS_FILE_NAME), "utf8")).rejects.toThrow();
  });

  it("links Canary builds to Canary release pages", async () => {
    const ipc = await register("canary", { earlierSessions: true });

    expect(ipc.read(event)).toMatchObject({
      channel: "canary",
      releasePages: RELEASE_HIGHLIGHT_VERSIONS.map((version) => ({
        version,
        url: `https://github.com/eduardtomas1/inertia/releases/tag/canary-v${version}`,
      })),
    });
  });

  it("records the dismissal and reports nothing pending afterwards", async () => {
    const ipc = await register("stable", { earlierSessions: true });

    expect(ipc.acknowledge(event)).toMatchObject({ pendingVersion: null });
    expect(ipc.read(event)).toMatchObject({ pendingVersion: null });
    expect(JSON.parse(await readFile(join(ipc.directory, RELEASE_HIGHLIGHTS_FILE_NAME), "utf8")))
      .toEqual({ acknowledgedVersion: NEWEST });
  });

  it("reports nothing pending on a fresh install", async () => {
    const ipc = await register("stable", { earlierSessions: false });

    expect(ipc.read(event)).toMatchObject({ pendingVersion: null });
  });

  it("checks the sender and rejects arguments before answering or recording anything", async () => {
    const ipc = await register("stable", { earlierSessions: true });
    ipc.assertTrusted.mockImplementation((_event: IpcMainInvokeEvent, count: number) => {
      if (count !== 0) throw new Error("Rejected untrusted renderer request");
    });

    expect(() => ipc.read(event, "extra")).toThrow("Rejected");
    expect(() => ipc.acknowledge(event, { version: "9.9.9" })).toThrow("Rejected");
    expect(ipc.assertTrusted.mock.calls).toEqual([[event, 1], [event, 1]]);
    expect(ipc.read(event)).toMatchObject({ pendingVersion: NEWEST });
    await expect(readFile(join(ipc.directory, RELEASE_HIGHLIGHTS_FILE_NAME), "utf8")).rejects.toThrow();
  });
});
