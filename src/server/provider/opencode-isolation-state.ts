import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readdir, realpath, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

// Inertia-owned state for OpenCode's isolation proof, kept under the data
// directory next to other provider state.
const ISOLATION_STATE_PATH = ["providers", "opencode-isolation"] as const;
const NPM_CACHE_DIRECTORY = "npm-cache";
const activeNpmCaches = new Map<string, number>();

async function privateChildDirectory(parent: string, name: string): Promise<string> {
  const path = join(parent, name);
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "EEXIST")) {
      throw error;
    }
  }
  const metadata = await lstat(path, { bigint: true });
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new Error("OpenCode isolation state is not a private directory.");
  }
  if (process.platform !== "win32") {
    if (typeof process.getuid === "function" && metadata.uid !== BigInt(process.getuid())) {
      throw new Error("OpenCode isolation state belongs to another user.");
    }
    if ((metadata.mode & 0o077n) !== 0n) await chmod(path, 0o700);
  }
  if (await realpath(path) !== path) {
    throw new Error("OpenCode isolation state escaped its data directory.");
  }
  return path;
}

/**
 * One owner-only npm cache per OpenCode version under Inertia's data
 * directory. OpenCode installs @opencode-ai/plugin through it on the
 * plugin-allowed control run; reusing it turns a 62-97 s cold install into a
 * few seconds. Caches for versions no longer being proven are removed so the
 * directory does not grow with every OpenCode release.
 */
export async function acquirePersistentNpmCache(
  dataDirectory: string,
  version: string,
): Promise<{ path: string; release: () => void }> {
  if (!isAbsolute(dataDirectory)) {
    throw new Error("Inertia's data directory must be absolute.");
  }
  let parent = await realpath(dataDirectory);
  for (const segment of [...ISOLATION_STATE_PATH, NPM_CACHE_DIRECTORY]) {
    parent = await privateChildDirectory(parent, segment);
  }
  const name = createHash("sha256").update(version, "utf8").digest("hex").slice(0, 16);
  const path = await privateChildDirectory(parent, name);
  activeNpmCaches.set(path, (activeNpmCaches.get(path) ?? 0) + 1);
  for (const entry of await readdir(parent).catch(() => [])) {
    const sibling = join(parent, entry);
    if (sibling === path || activeNpmCaches.has(sibling)) continue;
    await rm(sibling, { recursive: true, force: true }).catch(() => undefined);
  }
  let released = false;
  return {
    path,
    release: () => {
      if (released) return;
      released = true;
      const users = (activeNpmCaches.get(path) ?? 1) - 1;
      if (users > 0) activeNpmCaches.set(path, users);
      else activeNpmCaches.delete(path);
    },
  };
}
