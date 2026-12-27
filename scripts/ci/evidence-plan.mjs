import { readFileSync } from "node:fs";
import { classifyChangedPaths } from "./change-classifier.mjs";

export const PLATFORMS = Object.freeze(JSON.parse(
  readFileSync(new URL("./platforms.json", import.meta.url), "utf8"),
).map((platform) => Object.freeze(platform)));

export const EVIDENCE_JOBS = Object.freeze({
  gate: "Quality gate",
  "node-22-minimum": "Node 22.13 minimum runtime",
  "cad-sketchup": "CAD SketchUp bridge",
  "cad-autocad": "CAD AutoCAD bridge",
  "pr-linux-core": "Linux core and portable conformance",
  "pr-linux-lifecycle": "Linux interaction and lifecycle",
  "pr-windows-lifecycle": "Windows x64 lifecycle sentinel",
  "pr-macos-lifecycle": "macOS arm64 lifecycle sentinel",
  test: "native matrix",
  electron: "native Electron matrix",
  "windows-unit": "Windows unit shards",
  "macos-x64-unit": "macOS x64 unit shards",
});

const PRIMARY_PLATFORM_ARTIFACTS = Object.freeze(["linux-x64", "windows-x64", "macos-arm64"]);
const SHA = /^[0-9a-f]{40}$/u;

function validReusedRun(reusedRun) {
  return Boolean(reusedRun)
    && Number.isSafeInteger(reusedRun.runId) && reusedRun.runId > 0
    && Number.isSafeInteger(reusedRun.pullRequest) && reusedRun.pullRequest > 0
    && SHA.test(reusedRun.sourceHead ?? "");
}

function isolatedShards(platform) {
  const count = platform.isolated_shards;
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error(`${platform.artifact} needs a positive isolated shard count.`);
  }
  return count === 1 ? [null] : Array.from({ length: count }, (_, index) => `${index + 1}/${count}`);
}

function runsRuntimeRecovery(phase, shard) {
  if (phase !== "isolated") return false;
  if (!shard) return true;
  const [index, count] = shard.split("/");
  return index === count;
}

function phaseEntry(platform, phase, shard = null) {
  const shardSlug = shard ? `-${shard.replace("/", "-of-")}` : "";
  return {
    ...platform,
    phase,
    ...(shard && { shard }),
    runtime_recovery: runsRuntimeRecovery(phase, shard),
    check: `${platform.label} Electron (${shard ? `${phase} ${shard}` : phase})`,
    evidence_artifact: `${platform.artifact}-${phase}${shardSlug}`,
  };
}

export function electronEntries(platform) {
  return [
    phaseEntry(platform, "display-sensitive"),
    ...isolatedShards(platform).map((shard) => phaseEntry(platform, "isolated", shard)),
  ];
}

export function createEvidencePlan({
  head,
  sourceHead = head,
  base = null,
  baselineReason = "comparison-base",
  event = "pull_request",
  draft = false,
  paths = [],
  versionOnlyPackageFiles = [],
  reusedRun = null,
}) {
  if (!SHA.test(head) || !SHA.test(sourceHead)) {
    throw new Error("CI requires the exact tested and source commit identities.");
  }
  if (!base || !SHA.test(base)) base = null;

  const changes = classifyChangedPaths(base ? paths : [], {
    versionOnlyPackageFiles: base ? versionOnlyPackageFiles : [],
  });

  const reused = event === "push" && base !== null && validReusedRun(reusedRun)
    ? { runId: reusedRun.runId, pullRequest: reusedRun.pullRequest, sourceHead: reusedRun.sourceHead }
    : null;

  const lane = event === "schedule"
    ? "nightly"
    : event === "push"
      ? (reused ? "main-reused" : "main")
      : event === "pull_request"
        ? (draft ? "draft" : "merge")
        : "unknown";

  const completeSiblings = lane === "nightly" || lane === "unknown";
  const tier = changes.tier;

  const selectedPlatforms = (lane === "draft" || lane === "main-reused"
    || (!completeSiblings && (tier === "docs" || tier === "gate_only")))
    ? []
    : (completeSiblings || tier === "native")
      ? [...PLATFORMS]
      : tier === "primary"
        ? PLATFORMS.filter(({ artifact }) => PRIMARY_PLATFORM_ARTIFACTS.includes(artifact))
        : tier === "os_packaging"
          ? PLATFORMS.filter(({ artifact }) => changes.osPackaging.some((os) => artifact.startsWith(`${os}-`)))
          : [];

  const platforms = selectedPlatforms.map(({ artifact }) => artifact);

  const matrixInclude = selectedPlatforms.map((platform) => ({
    ...platform,
    run_recovery_e2e: !completeSiblings && !PRIMARY_PLATFORM_ARTIFACTS.includes(platform.artifact),
  }));

  const electronTargetPlatforms = completeSiblings
    ? selectedPlatforms
    : selectedPlatforms.filter(({ artifact }) => PRIMARY_PLATFORM_ARTIFACTS.includes(artifact));

  const electronInclude = electronTargetPlatforms.flatMap(electronEntries);

  const code = lane !== "main-reused" && tier !== "docs" && tier !== "gate_only";

  const jobs = {
    gate: true,
    "node-22-minimum": lane !== "main-reused" && lane !== "draft"
      && (completeSiblings || tier === "native" || tier === "primary" || tier === "os_packaging"),
    "cad-sketchup": lane !== "main-reused" && (completeSiblings || changes.cad),
    "cad-autocad": lane !== "main-reused" && (completeSiblings || changes.cad),
    "pr-linux-core": code && !platforms.includes("linux-x64"),
    "pr-linux-lifecycle": code && !platforms.includes("linux-x64")
      && (changes.renderer || changes.provider || changes.cad || lane === "draft"),
    "pr-windows-lifecycle": code && !platforms.includes("windows-x64")
      && lane !== "draft" && (changes.provider || changes.cad),
    "pr-macos-lifecycle": code && !platforms.includes("macos-arm64")
      && lane !== "draft" && (changes.provider || changes.cad),
    test: selectedPlatforms.length > 0,
    electron: electronInclude.length > 0,
    "windows-unit": platforms.includes("windows-x64"),
    "macos-x64-unit": platforms.includes("macos-x64"),
  };

  const requiredJobs = Object.keys(jobs).filter((job) => jobs[job]);
  const renderer = jobs["pr-linux-lifecycle"] && changes.renderer;
  const platformBenchmarks = lane === "nightly";
  const desktopBenchmarks = platformBenchmarks || (lane === "merge" && changes.fullCertification);
  const performanceSmoke = code && lane !== "draft" && changes.performanceSmoke;
  const userDocs = lane !== "main-reused" && (changes.userDocs || completeSiblings);

  const fullCertification = lane !== "draft" && lane !== "main-reused"
    && (completeSiblings || changes.fullCertification);

  return {
    schemaVersion: 2,
    head,
    sourceHead,
    base,
    baselineReason,
    event,
    lane,
    tier,
    changedFileCount: paths.length,
    reusedRun: reused,
    paths: [...paths],
    reasons: [
      baselineReason,
      ...changes.reasons,
      lane === "main-reused"
        ? "certified-identical-tree-in-pull-request-run"
        : tier === "docs"
          ? "documentation-only"
          : tier === "gate_only"
            ? "gate-only"
            : fullCertification
              ? "full-native-contract"
              : "scoped-tier-evidence",
    ],
    fullCertification,
    requiredJobs,
    platforms,
    matrix: { include: matrixInclude },
    electronMatrix: { include: electronInclude },
    renderer,
    platformBenchmarks,
    desktopBenchmarks,
    performanceSmoke,
    userDocs,
  };
}

export function planForGate(plan) {
  return {
    schemaVersion: 2,
    head: plan.head,
    sourceHead: plan.sourceHead,
    base: plan.base,
    baselineReason: plan.baselineReason,
    event: plan.event,
    lane: plan.lane,
    tier: plan.tier,
    changedFileCount: plan.changedFileCount,
    requiredJobs: [...plan.requiredJobs],
    platforms: [...plan.platforms],
    reusedRun: plan.reusedRun,
  };
}

export function outputsForEvidencePlan(plan) {
  const outputs = {
    base_sha: plan.base ?? "",
    plan_json: JSON.stringify(planForGate(plan)),
    matrix_json: JSON.stringify(plan.matrix),
    electron_matrix_json: JSON.stringify(plan.electronMatrix),
    renderer: plan.renderer,
    platform_benchmarks: plan.platformBenchmarks,
    desktop_benchmarks: plan.desktopBenchmarks,
    performance_smoke: plan.performanceSmoke,
    user_docs: plan.userDocs,
  };
  for (const job of Object.keys(EVIDENCE_JOBS)) {
    if (job === "gate") continue;
    outputs[job.replaceAll("-", "_")] = plan.requiredJobs.includes(job);
  }
  return Object.entries(outputs).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
}

function isAllowedLaneForEvent(event, lane) {
  if (event === "pull_request") return lane === "merge";
  if (event === "push") return lane === "main" || lane === "main-reused";
  if (event === "schedule") return lane === "nightly";
  return lane === "unknown";
}

export function evaluateMergeEvidence(plan, {
  head,
  sourceHead,
  event,
  draft,
  needsResults,
}) {
  const failures = [];
  if (!plan || plan.schemaVersion !== 2 || plan.head !== head || plan.sourceHead !== sourceHead) {
    return ["Plan identity does not match the exact candidate."];
  }
  if (plan.event !== event || typeof draft !== "boolean") {
    failures.push("Plan event does not match the workflow context.");
  }
  if (event === "pull_request" && draft) {
    failures.push("Draft pull requests cannot merge; mark ready for review.");
  }
  if (event === "pull_request" && plan.lane === "draft") {
    failures.push("Draft pull requests cannot merge; mark ready for review.");
  } else if (!isAllowedLaneForEvent(event, plan.lane)) {
    failures.push(`Plan lane ${String(plan.lane)} is not valid for event ${event}.`);
  }
  if (plan.lane === "main-reused" && !validReusedRun(plan.reusedRun)) {
    failures.push("Reused main plan is missing a valid certified pull-request run.");
  }
  if (!needsResults || needsResults.classify !== "success") {
    failures.push("Classification did not succeed.");
  }
  if (!Array.isArray(plan.requiredJobs) || !plan.requiredJobs.includes("gate")) {
    failures.push("Plan is missing the mandatory gate job.");
    return failures;
  }

  const knownJobs = new Set(Object.keys(EVIDENCE_JOBS));
  const requiredSet = new Set(plan.requiredJobs);
  for (const job of plan.requiredJobs) {
    if (!knownJobs.has(job)) {
      failures.push(`Unknown required job ${String(job)}.`);
      continue;
    }
    if (needsResults?.[job] !== "success") {
      failures.push(`Required job ${job}: ${needsResults?.[job] ?? "missing"}.`);
    }
  }
  for (const job of knownJobs) {
    if (requiredSet.has(job)) continue;
    const result = needsResults?.[job];
    if (result !== undefined && result !== "skipped") {
      failures.push(`Unplanned job ${job} had unexpected result: ${result}.`);
    }
  }
  return failures;
}
