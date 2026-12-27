import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { captureManifest } from "./ci/visual-evidence-report.mjs";

const repositoryRoot = resolve(import.meta.dirname, "..");
const stillSpecs = [
  "tests/e2e/visual-evidence.spec.ts",
  "tests/e2e/visual-evidence-structure.spec.ts",
  "tests/e2e/visual-evidence-groups.spec.ts",
  "tests/e2e/visual-evidence-profiles.spec.ts",
  "tests/e2e/visual-evidence-status.spec.ts",
  "tests/e2e/visual-evidence-connection.spec.ts",
];
const recordingSpecs = ["tests/e2e/visual-evidence-recordings.spec.ts"];
const harnessFiles = [
  ...stillSpecs,
  ...recordingSpecs,
  "tests/e2e/support/visual-evidence.ts",
  "tests/e2e/support/visual-evidence-fixture.ts",
  "tests/e2e/support/visual-evidence-groups.ts",
  "tests/e2e/support/visual-evidence-profiles.ts",
  "tests/e2e/support/visual-evidence-status.ts",
  "tests/e2e/support/visual-evidence-structure-fixture.ts",
  "tests/e2e/support/visual-evidence-whats-new.ts",
  "tests/e2e/support/settings-navigation.ts",
  "tests/e2e/support/status-surface.ts",
  "scripts/visual-evidence.mjs",
  "scripts/ci/visual-evidence-report.mjs",
];
const largeCaptureBytes = 400 * 1024;

function usage(message) {
  if (message) process.stderr.write(`${message}\n\n`);
  process.stderr.write([
    "Usage:",
    "  node scripts/visual-evidence.mjs --out <dir> [--baseline] [--replace] [--shard <n/total>] [--surfaces <a,b>] [--appearances <light,dark>] [--colors <family|#hex|#hex:muted>]",
    "  node scripts/visual-evidence.mjs --recordings <dir> [--baseline] [--replace]",
    "  node scripts/visual-evidence.mjs --install <checkout>",
    "",
    "Captures the visual evidence set from this worktree's built bundle (run `npm run build:bundle` first).",
    "  --out <dir>         Capture the screenshots into this folder; created when missing.",
    "  --recordings <dir>  Record the scripted flows as WebM files into this folder instead.",
    "  --install <dir>     Copy the harness into another checkout, so an older build is captured by the same harness.",
    "  --baseline          The build is older than the harness: surfaces it does not have yet are recorded as absent.",
    "  --replace           Delete the files this run would write before capturing.",
    "  --shard <n/total>   Capture only this share of the set, into a folder of its own (join them with scripts/ci/join-visual-evidence.mjs).",
    "  --surfaces <a,b>    Capture only these surfaces (names as in the README).",
    "  --appearances <a>   Capture only these appearances (light, dark).",
    "  --colors <c>        Color family (inertia, grove, ...) or custom colour (#0d9488, #0d9488:muted) for both appearances.",
    "",
  ].join("\n"));
  process.exit(2);
}

function shardOf(value) {
  const [index, total] = /^(\d+)\/(\d+)$/u.exec(value ?? "")?.slice(1).map(Number) ?? [];
  if (!index || index > total) usage("--shard needs a share such as 2/4.");
  return { index, total };
}

function parseArguments(argv) {
  const options = { out: null, recordings: null, install: null, baseline: false, replace: false, shard: null, surfaces: null, appearances: null, colors: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--out") options.out = argv[++index] ?? usage("--out needs a folder.");
    else if (argument === "--recordings") options.recordings = argv[++index] ?? usage("--recordings needs a folder.");
    else if (argument === "--install") options.install = argv[++index] ?? usage("--install needs a checkout.");
    else if (argument === "--baseline") options.baseline = true;
    else if (argument === "--replace") options.replace = true;
    else if (argument === "--shard") options.shard = shardOf(argv[++index]);
    else if (argument === "--surfaces") options.surfaces = argv[++index] ?? usage("--surfaces needs a list.");
    else if (argument === "--appearances") options.appearances = argv[++index] ?? usage("--appearances needs a list.");
    else if (argument === "--colors") options.colors = argv[++index] ?? usage("--colors needs a family or colour.");
    else if (argument === "--help" || argument === "-h") usage();
    else usage(`Unknown argument: ${argument}`);
  }
  if ([options.out, options.recordings, options.install].filter(Boolean).length !== 1) usage("Pass one of --out, --recordings and --install.");
  if (options.shard && (!options.out || options.surfaces || options.appearances)) usage("--shard goes with --out and the whole set.");
  if (!options.out && (options.surfaces || options.appearances || options.colors)) usage("--surfaces, --appearances and --colors go with --out.");
  return options;
}

const options = parseArguments(process.argv.slice(2));

if (options.install) {
  const checkout = resolve(process.cwd(), options.install);
  if (checkout === repositoryRoot) usage("--install takes another checkout, not this one.");
  if (!existsSync(join(checkout, "package.json"))) usage(`${checkout} is not a checkout of this repository.`);
  for (const file of harnessFiles) {
    await mkdir(dirname(join(checkout, file)), { recursive: true });
    await cp(join(repositoryRoot, file), join(checkout, file));
  }
  process.stdout.write(`Copied ${harnessFiles.length} harness files into ${checkout}:\n${harnessFiles.map((file) => `  ${file}`).join("\n")}\n`);
  process.exit(0);
}

for (const built of ["out/main/index.js", "out/preload", "out/renderer/index.html"]) {
  if (!existsSync(join(repositoryRoot, built))) {
    process.stderr.write(`The built bundle is missing (${built}). Run \`npm run build:bundle\` in ${repositoryRoot} first.\n`);
    process.exit(1);
  }
}

const recording = Boolean(options.recordings);
const extension = recording ? ".webm" : ".png";
const outDirectory = resolve(process.cwd(), options.recordings ?? options.out);
await mkdir(outDirectory, { recursive: true });
const selected = options.surfaces?.split(",").map((name) => name.trim()).filter(Boolean) ?? [];
const appearances = options.appearances?.split(",").map((name) => name.trim()).filter(Boolean) ?? [];
if (appearances.some((name) => name !== "light" && name !== "dark")) usage("--appearances takes light and dark.");
if (options.colors && !/^(?:[a-z]+|#[0-9a-f]{6}(?::muted)?)$/iu.test(options.colors)) usage("--colors takes a family name or a six-digit hex colour.");
const captureName = /^(?<surface>.+)-(?<appearance>light|dark)-\d+x\d+$/u;
const owned = (name) => {
  if (!name.endsWith(extension)) return false;
  const parts = captureName.exec(name.slice(0, -extension.length))?.groups;
  return (selected.length === 0 || selected.includes(parts?.surface ?? ""))
    && (appearances.length === 0 || appearances.includes(parts?.appearance ?? ""));
};
const existing = (await readdir(outDirectory)).filter(owned);
if (existing.length > 0) {
  if (!options.replace) {
    process.stderr.write(`${outDirectory} already holds ${existing.length} ${extension} files this run would write. Pass --replace to delete them first.\n`);
    process.exit(1);
  }
  await Promise.all(existing.map((name) => rm(join(outDirectory, name))));
}

const require = createRequire(join(repositoryRoot, "package.json"));
const playwrightCli = join(dirname(require.resolve("@playwright/test/package.json")), "cli.js");
const reportDirectory = await mkdtemp(join(tmpdir(), "inertia-visual-evidence-"));
const reportPath = join(reportDirectory, "report.json");
const reporters = process.env.GITHUB_ACTIONS === "true" ? "line,github,json" : "line,json";

const playwrightExit = await new Promise((resolveExit, rejectExit) => {
  const child = spawn(process.execPath, [
    playwrightCli, "test", ...(recording ? recordingSpecs : stillSpecs),
    ...(options.shard ? ["--shard", `${options.shard.index}/${options.shard.total}`] : []),
    "--reporter", reporters,
    "--output", join("test-results", recording ? "visual-evidence-recordings" : "visual-evidence"),
  ], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      INERTIA_E2E_WORKERS: "1",
      PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath,
      INERTIA_VISUAL_EVIDENCE_DIR: recording ? "" : outDirectory,
      INERTIA_VISUAL_EVIDENCE_RECORDINGS_DIR: recording ? outDirectory : "",
      INERTIA_VISUAL_EVIDENCE_BASELINE: options.baseline ? "1" : "",
      INERTIA_VISUAL_EVIDENCE_SURFACES: selected.join(","),
      INERTIA_VISUAL_EVIDENCE_APPEARANCES: appearances.join(","),
      INERTIA_VISUAL_EVIDENCE_COLORS: options.colors ?? "",
    },
    shell: false,
    stdio: "inherit",
    windowsHide: true,
  });
  child.once("error", rejectExit);
  child.once("exit", (code, signal) => resolveExit(signal ? 1 : code ?? 1));
});

const problems = [];
const captures = existsSync(reportPath) ? captureManifest(JSON.parse(await readFile(reportPath, "utf8"))) : [];
await rm(reportDirectory, { recursive: true, force: true });
const surfaces = new Set(captures.map(({ name }) => captureName.exec(name)?.groups?.surface ?? name));
for (const name of selected) {
  if (!surfaces.has(name)) problems.push(`No surface is named ${name}.`);
}
for (const { name, status } of captures) {
  if (status === "captured" && !existsSync(join(outDirectory, `${name}${extension}`))) problems.push(`${name} passed without writing ${name}${extension}.`);
}
const { version } = JSON.parse(await readFile(join(repositoryRoot, "package.json"), "utf8"));
const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repositoryRoot, encoding: "utf8" }).trim();
await writeFile(join(outDirectory, "manifest.json"), `${JSON.stringify({ version, commit, baseline: options.baseline, ...(options.shard ? { shard: options.shard } : {}), captures }, null, 2)}\n`, "utf8");

let totalBytes = 0;
const large = [];
for (const name of (await readdir(outDirectory)).filter((file) => file.endsWith(extension)).sort()) {
  const { size } = await stat(join(outDirectory, name));
  totalBytes += size;
  if (!recording && size > largeCaptureBytes) large.push(`${name} (${Math.round(size / 1024)} KB)`);
}
const count = (status) => captures.filter((capture) => capture.status === status).length;
process.stdout.write(`\n${count("captured")} captured, ${count("absent")} absent from this build, ${count("failed")} failed; ${(totalBytes / 1024 / 1024).toFixed(1)} MB in ${outDirectory}\n`);
if (large.length > 0) process.stdout.write(`Over 400 KB: ${large.join(", ")}\n`);
if (problems.length > 0) process.stderr.write(`${problems.join("\n")}\n`);
process.exit(problems.length > 0 && playwrightExit === 0 ? 1 : playwrightExit);
