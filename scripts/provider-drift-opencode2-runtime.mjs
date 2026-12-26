import { createRequire } from "node:module";

const [proofModule, executable, version] = process.argv.slice(2);
if (!proofModule || !executable || !version) {
  throw new Error("OpenCode 2 isolation probe requires the proof module, executable, and version.");
}

const { probeOpenCodePureIsolation, terminateProcessTreeAndWait } = createRequire(
  import.meta.url,
)(proofModule);
const proof = await probeOpenCodePureIsolation(
  executable,
  version,
  { env: process.env, pathEntries: [] },
  terminateProcessTreeAndWait,
);
if (proof.outcome !== "verified" || proof.cleanupConfirmed !== true) {
  throw new Error(
    `OpenCode 2 plugin isolation proof ended as ${proof.outcome}${proof.cleanupConfirmed ? "" : " without confirmed cleanup"}.`,
  );
}
console.log("OpenCode 2 plugin isolation proof passed.");
