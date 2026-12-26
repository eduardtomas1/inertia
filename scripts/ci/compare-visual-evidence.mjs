import { existsSync } from "node:fs";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { createCanvas, loadImage } from "@napi-rs/canvas";

import { compareCaptures, differingPixels, evidenceSummary, parseBundleMeasurements } from "./visual-evidence-report.mjs";

const { values } = parseArgs({
  options: {
    before: { type: "string" },
    after: { type: "string" },
    recordings: { type: "string" },
    "before-commit": { type: "string" },
    "after-commit": { type: "string" },
    out: { type: "string" },
  },
});
for (const name of ["before", "after", "before-commit", "after-commit", "out"]) {
  if (!values[name]) throw new Error(`--${name} is required.`);
}
const beforeDirectory = resolve(values.before);
const afterDirectory = resolve(values.after);

async function manifest(directory) {
  const path = join(directory, "manifest.json");
  if (!existsSync(path)) throw new Error(`${path} is missing, so that capture run did not finish.`);
  return JSON.parse(await readFile(path, "utf8")).captures;
}

async function measurements(directory) {
  const path = join(directory, "renderer-bundle.txt");
  return existsSync(path) ? parseBundleMeasurements(await readFile(path, "utf8")) : {};
}

async function pixels(bytes) {
  const image = await loadImage(bytes);
  const context = createCanvas(image.width, image.height).getContext("2d");
  context.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
}

async function difference(name) {
  const [earlier, later] = await Promise.all([beforeDirectory, afterDirectory].map((directory) => readFile(join(directory, `${name}.png`))));
  if (earlier.equals(later)) return { differing: 0, total: 1 };
  const [before, after] = await Promise.all([pixels(earlier), pixels(later)]);
  if (before.width !== after.width || before.height !== after.height) return { differing: 1, total: 1, resized: true };
  return { differing: differingPixels(before.data, after.data), total: after.width * after.height };
}

const comparison = await compareCaptures({
  before: await manifest(beforeDirectory),
  after: await manifest(afterDirectory),
  difference,
});
const recordingsManifest = values.recordings ? join(resolve(values.recordings), "manifest.json") : null;
const summary = evidenceSummary({
  beforeCommit: values["before-commit"],
  afterCommit: values["after-commit"],
  comparison,
  recordings: recordingsManifest && existsSync(recordingsManifest) ? JSON.parse(await readFile(recordingsManifest, "utf8")).captures : [],
  bundle: { before: await measurements(beforeDirectory), after: await measurements(afterDirectory) },
});

await writeFile(resolve(values.out), summary, "utf8");
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary, "utf8");
process.stdout.write(summary);
