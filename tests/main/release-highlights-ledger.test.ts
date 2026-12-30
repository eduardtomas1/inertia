import { lstat, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  RELEASE_HIGHLIGHTS_FILE_NAME,
  openReleaseHighlightsLedger,
} from "../../src/main/release-highlights-ledger";
import { RELEASE_HIGHLIGHT_VERSIONS } from "../../src/shared/release-highlights";

const NEWEST = RELEASE_HIGHLIGHT_VERSIONS.at(-1)!;
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function profile(options: { earlierSessions?: boolean; state?: string } = {}): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "inertia-release-highlights-"));
  directories.push(path);
  if (options.earlierSessions) await writeFile(join(path, "window-state.json"), "{}");
  if (options.state !== undefined) await writeFile(join(path, RELEASE_HIGHLIGHTS_FILE_NAME), options.state, { mode: 0o600 });
  return path;
}

function launch(directory: string, currentVersion: string = NEWEST) {
  const deferred: Array<() => void> = [];
  const onPersistFailure = vi.fn();
  const ledger = openReleaseHighlightsLedger({
    directory,
    earlierSessionMarker: join(directory, "window-state.json"),
    currentVersion,
    defer: (task) => { deferred.push(task); },
    onPersistFailure,
  });
  return {
    ledger,
    onPersistFailure,
    deferredCount: () => deferred.length,
    settle: () => { for (const task of deferred.splice(0)) task(); },
  };
}

async function stored(directory: string): Promise<unknown> {
  return JSON.parse(await readFile(join(directory, RELEASE_HIGHLIGHTS_FILE_NAME), "utf8"));
}

describe("release highlights ledger", () => {
  it("records a fresh install as up to date without showing anything", async () => {
    const directory = await profile();
    const first = launch(directory);

    expect(first.ledger.pendingVersion()).toBeNull();
    expect(await readdir(directory)).toEqual([]);
    first.settle();
    expect(await stored(directory)).toEqual({ acknowledgedVersion: NEWEST });
    if (process.platform !== "win32") {
      expect((await lstat(join(directory, RELEASE_HIGHLIGHTS_FILE_NAME))).mode & 0o777).toBe(0o600);
    }

    const second = launch(directory);
    expect(second.ledger.pendingVersion()).toBeNull();
    expect(second.deferredCount()).toBe(0);
  });

  it("shows the release to a profile that ran before the ledger existed, until it is dismissed", async () => {
    const directory = await profile({ earlierSessions: true });
    const first = launch(directory);
    expect(first.ledger.pendingVersion()).toBe(NEWEST);
    first.settle();
    expect(await stored(directory)).toEqual({ acknowledgedVersion: null });

    const second = launch(directory);
    expect(second.ledger.pendingVersion()).toBe(NEWEST);
    expect(second.deferredCount()).toBe(0);

    second.ledger.acknowledge();
    expect(second.ledger.pendingVersion()).toBeNull();
    expect(await stored(directory)).toEqual({ acknowledgedVersion: NEWEST });
    expect((await readdir(directory)).sort()).toEqual([RELEASE_HIGHLIGHTS_FILE_NAME, "window-state.json"]);

    expect(launch(directory).ledger.pendingVersion()).toBeNull();
  });

  it("saves a dismissal at once, before the deferred first write has run", async () => {
    const directory = await profile({ earlierSessions: true });
    const session = launch(directory);

    session.ledger.acknowledge();
    expect(await stored(directory)).toEqual({ acknowledgedVersion: NEWEST });
    session.settle();
    expect(await stored(directory)).toEqual({ acknowledgedVersion: NEWEST });
    expect(launch(directory).ledger.pendingVersion()).toBeNull();
  });

  it("offers the combined tour once after the previous tour was dismissed", async () => {
    const directory = await profile({ earlierSessions: true });
    const previous = launch(directory, "0.0.97");
    previous.ledger.acknowledge();
    previous.settle();
    expect(await stored(directory)).toEqual({ acknowledgedVersion: "0.0.97" });
    const updated = launch(directory, "0.0.98");
    expect(updated.ledger.pendingVersion()).toBe("0.0.98");
    updated.ledger.acknowledge();
    expect(launch(directory, "0.0.97").ledger.pendingVersion()).toBeNull();
    expect(launch(directory, "0.0.98").ledger.pendingVersion()).toBeNull();
  });

  it("shows a release after an update and keeps it dismissed across a downgrade", async () => {
    const directory = await profile({ state: JSON.stringify({ acknowledgedVersion: "0.0.1" }) });
    const updated = launch(directory, "9.0.0");
    expect(updated.ledger.pendingVersion()).toBe(NEWEST);
    updated.ledger.acknowledge();
    expect(await stored(directory)).toEqual({ acknowledgedVersion: "9.0.0" });

    const downgraded = launch(directory, NEWEST);
    expect(downgraded.ledger.pendingVersion()).toBeNull();
    downgraded.ledger.acknowledge();
    expect(await stored(directory)).toEqual({ acknowledgedVersion: "9.0.0" });
  });

  it("does not rewrite the file when there is nothing new to record", async () => {
    const directory = await profile({ state: JSON.stringify({ acknowledgedVersion: NEWEST }) });
    const before = await lstat(join(directory, RELEASE_HIGHLIGHTS_FILE_NAME));
    const session = launch(directory);

    session.ledger.acknowledge();
    session.settle();
    const after = await lstat(join(directory, RELEASE_HIGHLIGHTS_FILE_NAME));
    expect(after.ino).toBe(before.ino);
    expect(after.mtimeMs).toBe(before.mtimeMs);
  });

  it.each([
    ["not JSON", "{"],
    ["a list", "[]"],
    ["an unknown version format", JSON.stringify({ acknowledgedVersion: "newest" })],
    ["extra fields", JSON.stringify({ acknowledgedVersion: "0.0.1", shown: true })],
    ["a missing field", "{}"],
    ["an oversized file", JSON.stringify({ acknowledgedVersion: `0.0.1${" ".repeat(400)}` })],
  ])("treats %s as damaged: stays quiet and repairs the file", async (_label, state) => {
    const directory = await profile({ earlierSessions: true, state });
    const session = launch(directory);

    expect(session.ledger.pendingVersion()).toBeNull();
    session.settle();
    expect(session.onPersistFailure).not.toHaveBeenCalled();
    expect(await stored(directory)).toEqual({ acknowledgedVersion: NEWEST });
  });

  it.skipIf(process.platform === "win32")("does not follow a state symlink and reports the failed save", async () => {
    const directory = await profile({ earlierSessions: true });
    const outside = join(directory, "outside.json");
    await writeFile(outside, "untouched");
    await symlink(outside, join(directory, RELEASE_HIGHLIGHTS_FILE_NAME));
    const session = launch(directory);

    expect(session.ledger.pendingVersion()).toBeNull();
    session.settle();
    expect(session.onPersistFailure).toHaveBeenCalledOnce();
    expect(await readFile(outside, "utf8")).toBe("untouched");
  });

  it("does nothing at all when the running build has no usable version", async () => {
    const directory = await profile({ earlierSessions: true });
    const session = launch(directory, "0.0.0-dev");

    expect(session.ledger.pendingVersion()).toBeNull();
    session.ledger.acknowledge();
    session.settle();
    expect(await readdir(directory)).toEqual(["window-state.json"]);
  });
});
