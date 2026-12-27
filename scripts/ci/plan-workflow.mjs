import { appendFile } from "node:fs/promises";
import { createEvidencePlan, outputsForEvidencePlan, planForGate } from "./evidence-plan.mjs";
import {
  boundedGit,
  comparisonPaths,
  hasSynchronizedPackageVersions,
  isVersionOnlyPackageDiff,
  resolveCertifiedPullRequest,
} from "./validation-baseline.mjs";

const MAX_REPORTED_PATHS = 50;
const VERSION_ONLY_CANDIDATES = ["package.json", "package-lock.json"];

const head = process.env.GITHUB_SHA;
if (boundedGit(["rev-parse", "HEAD"])?.trim() !== head) {
  throw new Error("The checked-out source is not the workflow candidate.");
}

const event = process.env.GITHUB_EVENT_NAME;
let base = /^[0-9a-f]{40}$/u.test(process.env.BASE_SHA ?? "") ? process.env.BASE_SHA : null;
let baselineReason = "event-comparison-base";
let reusedRun = null;

if (event === "push") {
  const certified = await resolveCertifiedPullRequest({
    head,
    repository: process.env.GITHUB_REPOSITORY,
    runId: Number(process.env.GITHUB_RUN_ID),
  });
  base = certified.reused ? certified.base : null;
  reusedRun = certified.reused;
  baselineReason = certified.reason;
} else if (base) {
  // A PR diff is against its merge base, while the tested candidate is the
  // actual GitHub merge commit. Never describe PR-head-only tests as this SHA.
  base = boundedGit(["merge-base", base, head])?.trim() || null;
}

const paths = base ? comparisonPaths(base, head) : null;
if (paths === null) {
  base = null;
  reusedRun = null;
  baselineReason = `${baselineReason}:comparison-unavailable`;
}

const versionOnlyPackageFiles = base && paths && hasSynchronizedPackageVersions(head)
  ? VERSION_ONLY_CANDIDATES.filter(
      (file) => paths.includes(file) && isVersionOnlyPackageDiff(base, head, file),
    )
  : [];

const plan = createEvidencePlan({
  head,
  sourceHead: process.env.SOURCE_HEAD || head,
  base,
  baselineReason,
  event,
  draft: process.env.PR_DRAFT === "true",
  paths: paths ?? [],
  versionOnlyPackageFiles,
  reusedRun,
});

if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, outputsForEvidencePlan(plan), "utf8");
}

const diagnostic = {
  ...planForGate(plan),
  reasons: plan.reasons,
  renderer: plan.renderer,
  platformBenchmarks: plan.platformBenchmarks,
  desktopBenchmarks: plan.desktopBenchmarks,
  performanceSmoke: plan.performanceSmoke,
  userDocs: plan.userDocs,
  samplePaths: plan.paths.slice(0, MAX_REPORTED_PATHS),
  ...(plan.paths.length > MAX_REPORTED_PATHS && {
    omittedPathCount: plan.paths.length - MAX_REPORTED_PATHS,
  }),
};

const report = JSON.stringify(diagnostic, null, 2);
process.stdout.write(`${report}\n`);
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(
    process.env.GITHUB_STEP_SUMMARY,
    `## ${plan.lane} evidence plan (${plan.tier})\n\n\`\`\`json\n${report}\n\`\`\`\n`,
  );
}
