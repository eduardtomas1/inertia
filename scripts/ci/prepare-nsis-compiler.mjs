import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const RETRY_DELAYS_MS = Object.freeze([15_000, 45_000, 90_000]);
const ATTEMPT_TIMEOUT_MS = 5 * 60_000;
const CHILD_SCRIPT = [
  "const { createRequire } = require('node:module');",
  "const { getMakeNsisPath } = createRequire(process.argv[1])('app-builder-lib/out/toolsets/windows');",
  "Promise.resolve()",
  "  .then(() => getMakeNsisPath(undefined))",
  "  .then((nsisPath) => { console.log(nsisPath); }, (error) => { console.error(error); process.exitCode = 1; });",
].join("\n");

function formatFailureReason(result) {
  if (result.error) {
    if (result.error.code === "ETIMEDOUT") {
      return `timed out after ${ATTEMPT_TIMEOUT_MS / 1_000} s`;
    }
    return result.error instanceof Error ? result.error.message : String(result.error);
  }
  if (result.signal) return `terminated by signal ${result.signal}`;
  return `exited with status ${result.status ?? "unknown"}`;
}

// Run each attempt in a fresh child process so a hung download is terminated
// on timeout and app-builder-lib's module-level download memoization resets.
for (let attempt = 0; ; attempt += 1) {
  const result = spawnSync(process.execPath, ["-e", CHILD_SCRIPT, import.meta.url], {
    stdio: "inherit",
    timeout: ATTEMPT_TIMEOUT_MS,
  });
  if (result.status === 0 && !result.error && !result.signal) {
    console.log("NSIS test compiler ready");
    break;
  }
  const reason = formatFailureReason(result);
  if (attempt >= RETRY_DELAYS_MS.length) {
    console.error(`NSIS test compiler preparation failed (${reason}); no retries left.`);
    process.exitCode = result.status && result.status > 0 ? result.status : 1;
    break;
  }
  console.warn(`NSIS test compiler preparation failed (${reason}); retrying in ${RETRY_DELAYS_MS[attempt] / 1_000} s.`);
  await delay(RETRY_DELAYS_MS[attempt]);
}
