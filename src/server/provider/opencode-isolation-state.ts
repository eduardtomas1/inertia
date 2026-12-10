import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join } from "node:path";

import { FILE_OPEN_NO_FOLLOW } from "../../node/platform-file-open-flags";
import { INERTIA_VERSION } from "../../shared/version";

// Inertia-owned state for OpenCode's isolation proof, kept under the data
// directory next to other provider state.
const ISOLATION_STATE_PATH = ["providers", "opencode-isolation"] as const;
const NPM_CACHE_DIRECTORY = "npm-cache";
const activeNpmCaches = new Map<string, number>();
const VERIFIED_PROOFS_FILE = "verified-proofs.json";
const MAX_VERIFIED_PROOFS = 16;
const MAX_VERIFIED_PROOFS_BYTES = 4 * 1024;
// Bump whenever the record format changes. Each key is also bound to the
// Inertia version, so a release that changes the proof never trusts a result
// an earlier build recorded, even if nobody bumps this revision.
const ISOLATION_PROOF_REVISION = 1;
let verifiedProofWrites: Promise<void> = Promise.resolve();

async function isolationStateDirectory(dataDirectory: string): Promise<string> {
  if (!isAbsolute(dataDirectory)) {
    throw new Error("Inertia's data directory must be absolute.");
  }
  let directory = await realpath(dataDirectory);
  for (const segment of ISOLATION_STATE_PATH) {
    directory = await privateChildDirectory(directory, segment);
  }
  return directory;
}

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
  const parent = await privateChildDirectory(
    await isolationStateDirectory(dataDirectory),
    NPM_CACHE_DIRECTORY,
  );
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

function verifiedProofKey(executableIdentity: string): string {
  return createHash("sha256")
    .update(`${ISOLATION_PROOF_REVISION}\0${INERTIA_VERSION}\0${executableIdentity}`, "utf8")
    .digest("hex");
}

async function readVerifiedProofKeys(directory: string): Promise<string[]> {
  const path = join(directory, VERIFIED_PROOFS_FILE);
  let named;
  try {
    named = await lstat(path, { bigint: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
  if (!named.isFile() || named.isSymbolicLink() || named.size > BigInt(MAX_VERIFIED_PROOFS_BYTES)) {
    return [];
  }
  const handle = await open(path, constants.O_RDONLY | FILE_OPEN_NO_FOLLOW);
  try {
    const metadata = await handle.stat({ bigint: true });
    if (
      !metadata.isFile()
      || metadata.dev !== named.dev
      || metadata.ino !== named.ino
      || (process.platform !== "win32" && (
        (metadata.mode & 0o077n) !== 0n
        || (typeof process.getuid === "function" && metadata.uid !== BigInt(process.getuid()))
      ))
    ) return [];
    const buffer = Buffer.alloc(MAX_VERIFIED_PROOFS_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_VERIFIED_PROOFS_BYTES) return [];
    const record: unknown = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
    if (
      !record || typeof record !== "object"
      || !("revision" in record) || record.revision !== ISOLATION_PROOF_REVISION
      || !("proofs" in record) || !Array.isArray(record.proofs)
    ) return [];
    return record.proofs
      .filter((key): key is string => typeof key === "string" && /^[0-9a-f]{64}$/u.test(key))
      .slice(-MAX_VERIFIED_PROOFS);
  } finally {
    await handle.close();
  }
}

/**
 * True when this exact executable identity (canonical path, reported version,
 * device, inode, size and modification time) passed the current isolation
 * proof in an earlier runtime. Any unreadable or unexpected state reads as
 * "not proven", so the proof simply runs again.
 */
export async function hasPersistedIsolationProof(
  dataDirectory: string,
  executableIdentity: string,
): Promise<boolean> {
  try {
    const keys = await readVerifiedProofKeys(await isolationStateDirectory(dataDirectory));
    return keys.includes(verifiedProofKey(executableIdentity));
  } catch {
    return false;
  }
}

/** Best effort: failing to remember a proof only means proving it again. */
export async function persistIsolationProof(
  dataDirectory: string,
  executableIdentity: string,
): Promise<void> {
  const write = verifiedProofWrites.then(async () => {
    const directory = await isolationStateDirectory(dataDirectory);
    const key = verifiedProofKey(executableIdentity);
    const keys = (await readVerifiedProofKeys(directory).catch(() => []))
      .filter((existing) => existing !== key);
    const proofs = [...keys, key].slice(-MAX_VERIFIED_PROOFS);
    const temporary = join(directory, `${VERIFIED_PROOFS_FILE}.${randomUUID()}.tmp`);
    try {
      await writeFile(
        temporary,
        `${JSON.stringify({ revision: ISOLATION_PROOF_REVISION, proofs })}\n`,
        { encoding: "utf8", flag: "wx", mode: 0o600 },
      );
      await rename(temporary, join(directory, VERIFIED_PROOFS_FILE));
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  });
  verifiedProofWrites = write.catch(() => undefined);
  await write.catch(() => undefined);
}
