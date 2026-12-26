// Secret-free drift checks for the providers whose CLIs are not npm packages
// the canary already installs: Antigravity (Google's release manifest), Grok
// Build (x.ai's public unified feed) and Pi (npm, driven over its RPC mode).
// Each CLI comes only from the channel Inertia itself trusts or documents, is
// verified against its published digest, and runs with the canary's isolated,
// credential-free environment. Nothing here signs in or sends a prompt.
//
// The product parsers that need no runtime wiring are imported directly (Node
// strips their types); the few that live inside discovery are mirrored, and
// tests/scripts/provider-drift-native-clis.test.ts keeps both in step.
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

import {
  antigravityManifestUrl,
  parseAntigravityCliRelease,
} from "../src/server/provider/antigravity-cli-release.ts";
import { cursorVersionIsGrokAgentHost } from "../src/server/provider/cursor-command.ts";
import {
  PROVIDER_VERSION_FLOORS,
  providerVersionBelowFloor,
} from "../src/server/provider/provider-version-floors.ts";

const MANIFEST_MAX_BYTES = 64 * 1024;
const DIGEST_FILE_MAX_BYTES = 4 * 1024;
// Antigravity's managed install allows 512 MiB; Grok's installer caps the
// decoded binary at 1 GiB to stop a decompression bomb.
const ANTIGRAVITY_MAX_BYTES = 512 * 1024 * 1024;
const GROK_MAX_BYTES = 1024 * 1024 * 1024;
const METADATA_TIMEOUT_MS = 20_000;
// Bounded so the three downloads plus OpenCode's discover run fit well inside
// the probe step's own timeout (see provider-contract-drift.yml).
const DOWNLOAD_TIMEOUT_MS = 4 * 60 * 1_000;
const SEMVER = /^\d+\.\d+\.\d+$/u;

// The public feed and its fallback, as https://x.ai/cli/unified/install.sh reads them.
export const GROK_UNIFIED_FEEDS = Object.freeze([
  "https://x.ai/cli/unified",
  "https://storage.googleapis.com/grok-build-public-artifacts/cli/unified",
]);

export const PI_PACKAGE = "@earendil-works/pi-coding-agent";

// Every final (post-redirect) origin a canary download may come from: x.ai's
// feed, its Google Cloud Storage fallback (which also hosts Antigravity's
// releases), and Antigravity's release-manifest service. A redirect anywhere
// else is refused, so a feed cannot hand the canary a binary and a matching
// digest from an unrelated host.
export const OFFICIAL_DOWNLOAD_ORIGINS = Object.freeze([
  "https://x.ai",
  "https://storage.googleapis.com",
  "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app",
]);

// storage.googleapis.com serves every public bucket, so only these vendors'
// buckets count as official there.
const OFFICIAL_STORAGE_BUCKETS = Object.freeze(["/grok-build-public-artifacts/", "/antigravity-public/"]);

export function isOfficialDownloadUrl(value) {
  try {
    const url = new URL(value);
    if (!OFFICIAL_DOWNLOAD_ORIGINS.includes(url.origin)) return false;
    return url.origin !== "https://storage.googleapis.com"
      || OFFICIAL_STORAGE_BUCKETS.some((bucket) => url.pathname.startsWith(bucket));
  } catch {
    return false;
  }
}

function refusedResponse(url, response) {
  if (!response.ok) return new Error(`${url} answered ${response.status}.`);
  return isOfficialDownloadUrl(response.url)
    ? new Error(`${url} answered ${response.status} without a body.`)
    : new Error(`${url} redirected outside the official download hosts.`);
}

// Mirrors of src/server/provider/discovery.ts, guarded by the test file.
const ANTIGRAVITY_VERSION_LINE =
  /^(?:(?:agy|antigravity)\s+)?(v?\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)(?:\s.*)?$/mu;
const ANTIGRAVITY_ACP_HELP = /(?:agent client protocol|\bacp\b)/iu;
const GROK_USAGE_LINE = /^Usage:\s+grok\b/imu;
const GROK_AGENT_COMMAND_LINE = /^[ \t]+agent[ \t]{2,}\S/mu;

// Flags Inertia passes to `agy acp` (antigravity-acp-harness.ts and the
// Connect dialog's `agy acp --login`). A Go flag set refuses an unknown flag,
// so a removed flag would stop every run.
export const ANTIGRAVITY_ACP_FLAGS = Object.freeze([
  "--stdio",
  "--process-per-session",
  "--dangerously-skip-permissions",
  "--login",
]);
// Options Inertia passes to `grok` (grok-acp-harness.ts): the global
// `--permission-mode` before `agent`, and `agent --always-approve stdio`.
export const GROK_GLOBAL_OPTIONS = Object.freeze(["--permission-mode"]);
export const GROK_AGENT_OPTIONS = Object.freeze(["--always-approve"]);

// pi-discovery.ts runs exactly these arguments for its secret-free probe.
export const PI_DISCOVERY_ARGUMENTS = Object.freeze([
  "--mode", "rpc", "--no-session", "--no-extensions", "--no-context-files",
  "--no-skills", "--no-prompt-templates", "--no-tools", "--offline",
]);

function firstLine(text) {
  return String(text ?? "").replace(/\r/gu, "").split("\n").find((line) => line.trim()) ?? "";
}

function hasOption(help, option) {
  const escaped = option.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?:^|[\\s,\\[])${escaped}(?=[\\s,=\\]]|$)`, "mu").test(help);
}

// ---------------------------------------------------------------- Antigravity

/** The version line Inertia's discovery reads from `agy --version`. */
export function antigravityVersionFromOutput(output) {
  return ANTIGRAVITY_VERSION_LINE.exec(String(output ?? "").replace(/\r/gu, ""))?.[1];
}

/**
 * What Inertia's discovery and managed install require of an Antigravity
 * executable: the published version, at or above the security floor, an
 * `acp` command, and every flag Inertia launches it with.
 */
export function requireAntigravityCliSurface({ versionOutput, acpHelp, expectedVersion }) {
  const version = antigravityVersionFromOutput(versionOutput);
  if (!version || version.replace(/^v/u, "") !== expectedVersion) {
    throw new Error(`Antigravity reported version ${version ?? "none"}, not the published ${expectedVersion}.`);
  }
  const floor = PROVIDER_VERSION_FLOORS.antigravity.minimumVersion;
  if (providerVersionBelowFloor(version, floor)) {
    throw new Error(`The latest Antigravity release ${version} is below Inertia's floor ${floor}.`);
  }
  if (!ANTIGRAVITY_ACP_HELP.test(acpHelp)) {
    throw new Error("Antigravity `acp --help` no longer identifies the ACP server.");
  }
  const missing = ANTIGRAVITY_ACP_FLAGS.filter((flag) => !hasOption(acpHelp, flag));
  if (missing.length > 0) {
    throw new Error(`Antigravity \`acp --help\` no longer lists ${missing.join(", ")}.`);
  }
  return version;
}

/**
 * The managed install accepts only an archive holding exactly one regular
 * file named after the executable (antigravity-managed-install.ts).
 */
export function requireAntigravityArchiveListing({ names, details, executableName }) {
  const entries = String(names).split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  const detailLines = String(details).split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (
    entries.length !== 1
    || detailLines.length !== 1
    || entries[0] !== executableName
    || !detailLines[0].startsWith("-")
  ) {
    throw new Error(`The Antigravity archive no longer contains exactly one regular ${executableName}.`);
  }
}

// ----------------------------------------------------------------------- Grok

/** The unified feed's platform name for this machine, as install.sh derives it. */
export function grokUnifiedPlatform(platform, arch) {
  const os = platform === "linux" ? "linux" : platform === "darwin" ? "macos" : null;
  const cpu = arch === "x64" ? "x86_64" : arch === "arm64" ? "aarch64" : null;
  return os && cpu ? `${os}-${cpu}` : null;
}

/** The feed's `latest` object: one exact X.Y.Z version. */
export function parseGrokLatestVersion(text) {
  const version = firstLine(text).trim();
  if (!SEMVER.test(version)) throw new Error("The Grok unified feed did not name an X.Y.Z latest version.");
  return version;
}

/** A `<sha256>  <object>` digest file; the name, when present, must be the object's. */
export function parseSha256File(text, objectName) {
  const match = /^([0-9a-fA-F]{64})(?:\s+\*?(\S+))?\s*$/u.exec(firstLine(text).trim());
  if (!match || (match[2] !== undefined && match[2] !== objectName)) {
    throw new Error(`${objectName}.sha256 is not a SHA-256 digest for ${objectName}.`);
  }
  return match[1].toLowerCase();
}

/**
 * What Inertia needs from `grok --version`, `grok --help` and
 * `grok agent --help`: the published version (install.sh's own check), the
 * unified agent-host identity Cursor discovery recognises, discovery's usage
 * and `agent` command lines, `agent stdio`, and every option Inertia passes.
 */
export function requireGrokCliSurface({ versionOutput, help, agentHelp, expectedVersion }) {
  const reported = /^grok\s+v?(\d+\.\d+\.\d+)\b/u.exec(firstLine(versionOutput))?.[1];
  if (reported !== expectedVersion) {
    throw new Error(`Grok reported version ${reported ?? "none"}, not the published ${expectedVersion}.`);
  }
  if (!cursorVersionIsGrokAgentHost(versionOutput)) {
    throw new Error("Grok's version output no longer identifies the unified agent host.");
  }
  if (!GROK_USAGE_LINE.test(help) || !GROK_AGENT_COMMAND_LINE.test(help)) {
    throw new Error("`grok --help` no longer shows Grok's usage line and its `agent` command.");
  }
  const missingGlobal = GROK_GLOBAL_OPTIONS.filter((option) => !hasOption(help, option));
  if (missingGlobal.length > 0) {
    throw new Error(`\`grok --help\` no longer lists ${missingGlobal.join(", ")}.`);
  }
  if (!/^[ \t]+stdio[ \t]{2,}\S/mu.test(agentHelp)) {
    throw new Error("`grok agent --help` no longer lists the `stdio` command.");
  }
  const missingAgent = GROK_AGENT_OPTIONS.filter((option) => !hasOption(agentHelp, option));
  if (missingAgent.length > 0) {
    throw new Error(`\`grok agent --help\` no longer lists ${missingAgent.join(", ")}.`);
  }
  return reported;
}

export const OPENCODE2_PACKAGE = "@opencode/cli";
export const OPENCODE2_SERVE_OPTIONS = Object.freeze(["--hostname", "--port"]);

export function requireOpenCode2CliSurface({ versionOutput, serveHelp, expectedVersion }) {
  const reported = /^opencode\s+v?(\d+\.\d+\.\d+)\b/u.exec(firstLine(versionOutput))?.[1];
  if (reported !== expectedVersion) {
    throw new Error(`OpenCode reported version ${reported ?? "none"}, not the published ${expectedVersion}.`);
  }
  if (!reported.startsWith("2.")) {
    throw new Error(`OpenCode reported version ${reported}; Inertia's owned server speaks to OpenCode 2.`);
  }
  const missing = OPENCODE2_SERVE_OPTIONS.filter((option) => !hasOption(serveHelp, option));
  if (missing.length > 0) {
    throw new Error(`\`opencode serve --help\` no longer lists ${missing.join(", ")}.`);
  }
  return reported;
}

// ------------------------------------------------------------------------- Pi

/** Discovery reads the first version and accepts only Pi 1.x. */
export function requirePiVersion(output) {
  const version = String(output ?? "").match(/\bv?\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?\b/u)?.[0];
  if (!version || !version.startsWith("1.")) {
    throw new Error(`Pi reported version ${version ?? "none"}; Inertia supports Pi 1.x.`);
  }
  return version;
}

/** Arguments pi-launch.ts builds for a fresh, extension-free session in `sessionDirectory`. */
export function piSessionArguments(sessionDirectory) {
  return [
    "--mode", "rpc", "--no-extensions", "--no-context-files",
    "--session-dir", sessionDirectory, "--no-tools",
  ];
}

/** JSONL requests in Pi's RPC shape, one per line. */
export function piRpcInput(requests) {
  return requests.map(({ id, type }) => `${JSON.stringify({ id, type })}\n`).join("");
}

/**
 * Correlates Pi's RPC output the way pi-rpc.ts does: every line is a JSON
 * object with a string `type`; every response names a requested id and its
 * command and succeeds. Returns each request's `data` by id.
 */
export function parsePiRpcResponses(stdout, requests) {
  const expected = new Map(requests.map(({ id, type }) => [id, type]));
  const responses = new Map();
  for (const line of String(stdout).split("\n")) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      throw new Error("Pi returned malformed JSON on its RPC output.");
    }
    if (!record || typeof record !== "object" || Array.isArray(record) || typeof record.type !== "string") {
      throw new Error("Pi returned a malformed RPC record.");
    }
    if (record.type !== "response") continue;
    if (!expected.has(record.id) || record.command !== expected.get(record.id)
      || typeof record.success !== "boolean" || responses.has(record.id)) {
      throw new Error("Pi returned an uncorrelated RPC response.");
    }
    if (!record.success) throw new Error(`Pi rejected ${record.command}.`);
    responses.set(record.id, record.data);
  }
  const missing = [...expected.keys()].filter((id) => !responses.has(id));
  if (missing.length > 0) {
    throw new Error(`Pi did not answer ${missing.map((id) => expected.get(id)).join(", ")}.`);
  }
  return responses;
}

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}

/** pi-discovery.ts's readiness test, plus the catalog shapes discovery reads next. */
export function requirePiDiscoverySurface({ state, levels, models, commands }) {
  if (record(state)?.isStreaming !== false || record(state)?.isCompacting !== false
    || !Array.isArray(record(levels)?.levels)) {
    throw new Error("Pi's get_state / get_available_thinking_levels no longer pass discovery.");
  }
  const catalog = record(models)?.models;
  if (!Array.isArray(catalog) || catalog.length > 2_000) {
    throw new Error("Pi's get_available_models no longer returns a model list.");
  }
  if (!Array.isArray(record(commands)?.commands)) {
    throw new Error("Pi's get_commands no longer returns a command list.");
  }
}

/**
 * pi-session.ts's piSessionState attestation for a fresh session, and the
 * entry and usage shapes the harness reads after every turn.
 */
export function requirePiSessionSurface({ state, entries, stats, root }) {
  const value = record(state);
  const sessionId = value?.sessionId;
  if (
    typeof sessionId !== "string"
    || !/^[a-z0-9](?:[a-z0-9._-]{0,126}[a-z0-9])?$/iu.test(sessionId)
    || typeof value.sessionFile !== "string"
    || !isAbsolute(value.sessionFile)
    || dirname(value.sessionFile) !== root
    || !basename(value.sessionFile).endsWith(`_${sessionId}.jsonl`)
    || typeof value.isStreaming !== "boolean"
    || typeof value.isCompacting !== "boolean"
    || !Number.isSafeInteger(value.pendingMessageCount)
    || value.pendingMessageCount < 0
  ) {
    throw new Error("Pi's get_state no longer attests an owned session file in the session directory.");
  }
  const tree = record(entries);
  if (!Array.isArray(tree?.entries) || !(tree.leafId === null || typeof tree.leafId === "string")) {
    throw new Error("Pi's get_entries no longer returns an entry tree.");
  }
  if (!record(record(stats)?.tokens)) {
    throw new Error("Pi's get_session_stats no longer reports token usage.");
  }
  return sessionId;
}

// -------------------------------------------------------------------- Network

async function boundedText(url, maxBytes) {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(METADATA_TIMEOUT_MS) });
  if (!response.ok || !isOfficialDownloadUrl(response.url)) {
    throw refusedResponse(url, response);
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`${url} exceeded its size limit.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) throw new Error(`${url} exceeded its size limit.`);
  return bytes.toString("utf8");
}

/**
 * Streams `url` to `destination` (gunzipped first when asked), refusing more
 * than `maxBytes` before or after decoding, and requires the decoded bytes to
 * match `expectedDigest` under `algorithm`.
 */
export async function downloadVerified({ url, destination, algorithm, expectedDigest, maxBytes, gunzip = false }) {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok || !response.body || !isOfficialDownloadUrl(response.url)) {
    throw refusedResponse(url, response);
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`${url} exceeded its size limit.`);
  const hash = createHash(algorithm);
  let size = 0;
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > maxBytes) {
        callback(new Error(`${url} exceeded its size limit.`));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await mkdir(dirname(destination), { recursive: true });
  try {
    await pipeline(
      Readable.fromWeb(response.body),
      ...(gunzip ? [createGunzip()] : []),
      meter,
      createWriteStream(destination, { mode: 0o600 }),
    );
    if (size === 0 || hash.digest("hex") !== expectedDigest.toLowerCase()) {
      throw new Error(`${basename(destination)} does not match its published ${algorithm} digest.`);
    }
  } catch (error) {
    await rm(destination, { force: true });
    throw error;
  }
}

/**
 * Downloads the latest Antigravity release the way Settings → Agents does:
 * Google's per-target manifest, parsed by the product parser, then the
 * archive from Google's GCS prefix with its SHA-512. Returns the archive and
 * the release the product parser accepted.
 */
export async function downloadLatestAntigravity(root, platform = process.platform, arch = process.arch) {
  const manifestUrl = antigravityManifestUrl(platform, arch, false);
  if (!manifestUrl) throw new Error(`Antigravity publishes no CLI for ${platform}-${arch}.`);
  let manifest;
  try {
    manifest = JSON.parse(await boundedText(manifestUrl, MANIFEST_MAX_BYTES));
  } catch (error) {
    throw new Error(`The Antigravity release manifest could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const release = parseAntigravityCliRelease(manifest, platform, arch, false);
  if (!release) {
    throw new Error("Inertia's managed install no longer accepts the Antigravity release manifest.");
  }
  if (release.format !== "tar.gz") throw new Error("The canary expects a tar.gz Antigravity release here.");
  const archive = join(root, "antigravity.tar.gz");
  await downloadVerified({
    url: release.url, destination: archive, algorithm: "sha512",
    expectedDigest: release.sha512, maxBytes: ANTIGRAVITY_MAX_BYTES,
  });
  return { archive, release };
}

/**
 * Downloads the latest Grok Build unified binary as install.sh does: the
 * feed's `latest`, the object's `.sha256`, and the gzip copy whose decoded
 * bytes must match it. Links `grok` to it the way the installer does, because
 * the binary answers to the name it was started under.
 */
export async function downloadLatestGrok(root, platform = process.platform, arch = process.arch) {
  const target = grokUnifiedPlatform(platform, arch);
  if (!target) throw new Error(`Grok publishes no unified build for ${platform}-${arch}.`);
  let feed;
  let version;
  const failures = [];
  for (const candidate of GROK_UNIFIED_FEEDS) {
    try {
      version = parseGrokLatestVersion(await boundedText(`${candidate}/latest`, DIGEST_FILE_MAX_BYTES));
      feed = candidate;
      break;
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (!feed || !version) throw new Error(`No Grok unified feed named a latest version: ${failures.join("; ")}`);
  const object = `agent-host-${version}-${target}`;
  const expectedDigest = parseSha256File(
    await boundedText(`${feed}/${object}.sha256`, DIGEST_FILE_MAX_BYTES),
    object,
  );
  const downloads = join(root, "downloads");
  const binary = join(downloads, object);
  await downloadVerified({
    url: `${feed}/${object}.gz`, destination: binary, algorithm: "sha256",
    expectedDigest, maxBytes: GROK_MAX_BYTES, gunzip: true,
  });
  await chmod(binary, 0o755);
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  const grok = join(bin, "grok");
  await symlink(join("..", "downloads", object), grok);
  return { grok, version };
}

/** A fresh, canonical session directory for Pi under `parent`. */
export async function piSessionDirectory(parent) {
  await mkdir(parent, { recursive: true });
  return await realpath(await mkdtemp(join(parent, "pi-sessions-")));
}
