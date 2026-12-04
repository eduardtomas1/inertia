import { appendFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { PLATFORMS, electronEntries } from "./evidence-plan.mjs";
import {
  boundedGit,
  certifiedPullRequestRun,
  fetchLatestRunJobs,
  githubApi,
  lookupDeadline,
  lookupFailureReason,
} from "./validation-baseline.mjs";

const SHA = /^[0-9a-f]{40}$/u;
const MAX_DIRECT_RUNS = 20;
export const MAX_EVIDENCE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const EVIDENCE_CONTRACT_PATHS = Object.freeze([
  ".github/workflows/ci.yml",
  ".github/workflows/release-platforms.yml",
  ".github/actions",
  "scripts/ci/release-evidence.mjs",
  "scripts/ci/evidence-plan.mjs",
  "scripts/ci/platforms.json",
]);

function platform(artifact) {
  const found = PLATFORMS.find((candidate) => candidate.artifact === artifact);
  if (!found) throw new Error(`Unknown release platform ${artifact}.`);
  return found;
}

function shards(count) {
  return Array.from({ length: count }, (_, index) => `${index + 1}/${count}`);
}

function unitCheck(artifact, { label, command, timeoutMinutes, ciJobs, shard = null }) {
  const target = platform(artifact);
  return Object.freeze({
    label: shard ? `${label} (${shard})` : label,
    runner: target.runner,
    platform: artifact,
    arch: target.arch,
    evidence: shard ? `${artifact}-${shard.replace("/", "-of-")}` : artifact,
    unit_command: command,
    timeout_minutes: timeoutMinutes,
    ci_jobs: Object.freeze([...ciJobs]),
  });
}

export const RELEASE_UNIT_CHECKS = Object.freeze([
  ...shards(6).map((shard) => unitCheck("windows-arm64", {
    label: "Windows ARM64",
    shard,
    command: `npm run test:windows:shard -- --shard=${shard}`,
    timeoutMinutes: 45,
    ciJobs: [],
  })),
  ...shards(4).map((shard) => unitCheck("windows-x64", {
    label: "Windows x64",
    shard,
    command: `npm run test:windows:shard -- --shard=${shard}`,
    timeoutMinutes: 40,
    ciJobs: [`Windows unit tests (${shard})`],
  })),
  ...shards(2).map((shard) => unitCheck("macos-x64", {
    label: "macOS x64",
    shard,
    command: `npm test -- --maxWorkers=2 --shard=${shard}`,
    timeoutMinutes: 60,
    ciJobs: [`macOS x64 unit tests (${shard})`],
  })),
  ...shards(2).map((shard) => unitCheck("macos-arm64", {
    label: "macOS arm64",
    shard,
    command: `npm test -- --maxWorkers=2 --shard=${shard}`,
    timeoutMinutes: 45,
    ciJobs: [`macOS arm64 unit tests (${shard})`],
  })),
  unitCheck("linux-x64", { label: "Linux x64", command: "npm test", timeoutMinutes: 40, ciJobs: ["Linux x64"] }),
  unitCheck("linux-arm64", { label: "Linux ARM64", command: "npm test", timeoutMinutes: 40, ciJobs: ["Linux ARM64"] }),
]);

export const RELEASE_ELECTRON_CHECKS = Object.freeze(PLATFORMS.flatMap((target) => electronEntries(target)
  .map((entry) => Object.freeze({
    check: `${target.label} (${entry.shard ? `${entry.phase} ${entry.shard}` : entry.phase})`,
    runner: target.runner,
    platform: target.artifact,
    arch: target.arch,
    phase: entry.phase,
    ...(entry.shard && { shard: entry.shard }),
    isolated_workers: target.isolated_workers,
    runtime_recovery: entry.runtime_recovery,
    evidence: entry.evidence_artifact,
    timeout_minutes: target.electron_timeout_minutes,
    ci_jobs: Object.freeze([entry.check]),
  }))));

function successfulJob(source, name) {
  const named = source.jobs.filter((job) => job?.name === name);
  if (named.length !== 1) return null;
  const [job] = named;
  if (
    job.run_id !== source.run.id
    || job.head_sha !== source.run.head_sha
    || job.status !== "completed"
    || job.conclusion !== "success"
  ) {
    return null;
  }
  return { name, runId: source.run.id, url: typeof job.html_url === "string" ? job.html_url : null, source: source.label };
}

function proofFor(sources, name) {
  for (const source of sources) {
    const proof = successfulJob(source, name);
    if (proof) return proof;
  }
  return null;
}

function matrixEntry({ ci_jobs: _ciJobs, ...entry }) {
  return entry;
}

export function planReleaseChecks(sources, {
  unitChecks = RELEASE_UNIT_CHECKS,
  electronChecks = RELEASE_ELECTRON_CHECKS,
} = {}) {
  const reused = [];
  const split = (kind, checks, nameOf) => checks.filter((check) => {
    const proofs = check.ci_jobs.map((name) => proofFor(sources, name));
    if (check.ci_jobs.length === 0 || proofs.some((proof) => proof === null)) return true;
    reused.push({ kind, check: nameOf(check), proofs });
    return false;
  }).map(matrixEntry);
  const unit = split("unit", unitChecks, (check) => check.label);
  const electron = split("electron", electronChecks, (check) => check.check);
  return { unit: { include: unit }, electron: { include: electron }, reused };
}

function freshRun(run, now) {
  const createdAtMs = Date.parse(run?.created_at ?? "");
  return Number.isFinite(createdAtMs) && now() - createdAtMs <= MAX_EVIDENCE_AGE_MS;
}

export function collectEvidence({
  releaseSha,
  repository,
  runId,
  api = githubApi,
  git = boundedGit,
  now = Date.now,
}) {
  const notes = [];
  const sources = [];
  const remaining = lookupDeadline(now);
  try {
    if (!SHA.test(releaseSha ?? "") || !Number.isSafeInteger(runId) || runId < 1) {
      return { sources, notes: ["release-identity-invalid"] };
    }
    const certified = certifiedPullRequestRun({ head: releaseSha, repository, runId, api, git, remaining });
    if (!certified.reused) {
      notes.push(`pull-request:${certified.reason}`);
    } else if (!freshRun(certified.run, now)) {
      notes.push(`pull-request:stale-run:${certified.run.id}`);
    } else {
      sources.push({
        run: certified.run,
        jobs: certified.jobs,
        label: `pull request #${certified.reused.pullRequest}`,
      });
    }

    const listing = api(
      `repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${releaseSha}&status=completed&per_page=${MAX_DIRECT_RUNS}`,
      remaining(),
    );
    if (!Array.isArray(listing?.workflow_runs)) {
      notes.push("main:run-list-invalid");
      return { sources, notes };
    }
    const direct = listing.workflow_runs
      .filter(
        (run) => run
          && Number.isSafeInteger(run.id)
          && run.id > 0
          && run.id < runId
          && ["push", "schedule"].includes(run.event)
          && run.head_branch === "main"
          && run.head_sha === releaseSha
          && run.path === ".github/workflows/ci.yml"
          && run.status === "completed"
          && run.repository?.full_name === repository
          && run.head_repository?.full_name === repository
          && freshRun(run, now),
      )
      .sort((left, right) => right.id - left.id)
      .slice(0, MAX_DIRECT_RUNS);
    for (const run of direct) {
      const jobs = fetchLatestRunJobs(api, repository, run.id, remaining);
      if (jobs === null) {
        notes.push(`main:run-jobs-invalid:${run.id}`);
        continue;
      }
      sources.push({ run, jobs, label: run.event === "schedule" ? `nightly run ${run.id}` : `main push run ${run.id}` });
    }
  } catch (error) {
    notes.push(`lookup:${lookupFailureReason(error)}`);
  }
  return { sources, notes };
}

export function evidenceContractDifferences({ releaseSha, plannerRef = "HEAD", git = boundedGit }) {
  return EVIDENCE_CONTRACT_PATHS.filter((path) => {
    const planner = git(["rev-parse", "--verify", "--quiet", `${plannerRef}:${path}`])?.trim();
    const released = git(["rev-parse", "--verify", "--quiet", `${releaseSha}:${path}`])?.trim();
    return !SHA.test(planner ?? "") || planner !== released;
  });
}

export function releaseEvidenceOutputs(plan) {
  return [
    `unit_matrix=${JSON.stringify(plan.unit)}`,
    `unit_count=${plan.unit.include.length}`,
    `electron_matrix=${JSON.stringify(plan.electron)}`,
    `electron_count=${plan.electron.include.length}`,
  ].join("\n") + "\n";
}

export function releaseEvidenceSummary(plan, notes) {
  const lines = [
    "## Release test evidence",
    "",
    `${plan.unit.include.length} unit and ${plan.electron.include.length} Electron checks run in this release.`,
    `${plan.reused.length} checks reuse a passing CI job on this exact source tree.`,
    "",
  ];
  if (plan.reused.length > 0) {
    lines.push("| Release check | Passing CI job |", "| --- | --- |");
    for (const { kind, check, proofs } of plan.reused) {
      const jobs = proofs
        .map((proof) => (proof.url ? `[${proof.name}](${proof.url})` : proof.name) + ` (${proof.source})`)
        .join("<br>");
      lines.push(`| ${kind} ${check} | ${jobs} |`);
    }
    lines.push("");
  }
  if (notes.length > 0) {
    lines.push(`Lookup notes: ${notes.map((note) => `\`${note}\``).join(", ")}`, "");
  }
  return lines.join("\n");
}

async function main() {
  const releaseSha = process.env.RELEASE_SHA ?? "";
  if (!SHA.test(releaseSha) || boundedGit(["rev-parse", "--verify", `${releaseSha}^{commit}`])?.trim() !== releaseSha) {
    throw new Error("The frozen release commit is not available in this checkout.");
  }
  const differences = evidenceContractDifferences({ releaseSha });
  const { sources, notes } = process.env.RELEASE_RUN_ALL_CHECKS === "true"
    ? { sources: [], notes: ["reuse-disabled-by-dispatch-input"] }
    : differences.length > 0
      ? { sources: [], notes: differences.map((path) => `evidence-contract-differs:${path}`) }
      : collectEvidence({
        releaseSha,
        repository: process.env.GITHUB_REPOSITORY,
        runId: Number(process.env.GITHUB_RUN_ID),
      });
  const plan = planReleaseChecks(sources);
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, releaseEvidenceOutputs(plan), "utf8");
  }
  const summary = releaseEvidenceSummary(plan, notes);
  process.stdout.write(`${summary}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`, "utf8");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
