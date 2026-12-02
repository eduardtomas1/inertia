import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import {
  discoverPortableTests,
  verifyExplicitPortableTestsExist,
} from "./portable-test-manifest.mjs";

const repositoryRoot = process.cwd();
const forwardedArguments = process.argv.slice(2);

await verifyExplicitPortableTestsExist(repositoryRoot);
const manifest = await discoverPortableTests(repositoryRoot);
const vitest = resolve(repositoryRoot, "node_modules/vitest/vitest.mjs");
const result = spawnSync(
  process.execPath,
  [vitest, "run", "--maxWorkers=1", ...forwardedArguments, ...manifest.files],
  { cwd: repositoryRoot, stdio: "inherit" },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
