import { constants, existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { joinManifests } from "./visual-evidence-report.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
if (!values.out || positionals.length === 0) throw new Error("Usage: join-visual-evidence.mjs --out <dir> <shard dir>...");

const shards = positionals.map((directory) => resolve(directory)).filter((directory) => existsSync(join(directory, "manifest.json")));
const manifest = joinManifests(await Promise.all(shards.map(async (directory) => JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")))));

const out = resolve(values.out);
await mkdir(out, { recursive: true });
for (const directory of shards) {
  for (const name of (await readdir(directory)).filter((file) => file !== "manifest.json")) {
    await copyFile(join(directory, name), join(out, name), constants.COPYFILE_EXCL);
  }
}
await writeFile(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
process.stdout.write(`Joined ${shards.length} shards with ${manifest.captures.length} captures into ${out}\n`);
