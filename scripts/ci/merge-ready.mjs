import { appendFile } from "node:fs/promises";
import { EVIDENCE_JOBS, evaluateMergeEvidence } from "./evidence-plan.mjs";
import { boundedGit } from "./validation-baseline.mjs";

const head = process.env.GITHUB_SHA;
if (boundedGit(["rev-parse", "HEAD"])?.trim() !== head) {
  throw new Error("Gate checkout identity mismatch.");
}

const event = process.env.GITHUB_EVENT_NAME;
if (
  event === "pull_request"
  && (!["true", "false"].includes(process.env.PR_DRAFT) || !process.env.SOURCE_HEAD)
) {
  throw new Error("The actual pull-request identity/draft context is missing.");
}

const plan = JSON.parse(process.env.PLAN_JSON || "null");
const sourceHead = process.env.SOURCE_HEAD || head;

const needsResults = {
  classify: process.env.RESULT_CLASSIFY,
};
for (const job of Object.keys(EVIDENCE_JOBS)) {
  const envKey = `RESULT_${job.toUpperCase().replaceAll("-", "_")}`;
  needsResults[job] = process.env[envKey];
}

const failures = evaluateMergeEvidence(plan, {
  head,
  sourceHead,
  event,
  draft: process.env.PR_DRAFT === "true",
  needsResults,
});

const report = failures.length
  ? failures.join("\n")
  : `All required evidence succeeded for ${head}; lane=${plan.lane}, tier=${plan.tier}.`;

process.stdout.write(`${report}\n`);
// The nightly reporter reads these lines to tell runner starvation from a
// failed invariant. They never change this gate's verdict.
if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, `failures=${JSON.stringify(failures)}\n`);
}
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
}
if (failures.length) {
  process.exitCode = 1;
}
