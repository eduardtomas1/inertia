import { spawnSync } from "node:child_process";

const SHA = /^[0-9a-f]{40}$/u;
const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?$/u;
const MAX_GIT_BYTES = 4 * 1024 * 1024;
const MAX_CANDIDATE_RUNS = 20;
const MAX_JOB_PAGES = 3;
const JOBS_PER_PAGE = 100;
const LOOKUP_DEADLINE_MS = 120_000;
const VERSION_ONLY_PACKAGE_FILES = new Set(["package.json", "package-lock.json"]);

function metadataError(code) {
  return Object.assign(new Error("Trusted Actions metadata is unavailable."), { code });
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function boundedGit(args, cwd = process.cwd()) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: MAX_GIT_BYTES,
    timeout: 15_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
  return result.status === 0 && !result.error ? result.stdout : null;
}

export function comparisonPaths(base, head, cwd = process.cwd()) {
  if (!SHA.test(base) || !SHA.test(head)) return null;
  // --no-renames deliberately represents a rename as deletion + addition;
  // both owners are classified, including moves into documentation paths.
  const result = boundedGit(["diff", "--no-renames", "--name-only", "-z", base, head], cwd);
  return result === null ? null : result.split("\0").filter(Boolean);
}

function parsePackageVersion(raw, path) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  if (typeof parsed.version !== "string" || !SEMVER.test(parsed.version)) return null;
  if (path === "package-lock.json") {
    if (!isPlainObject(parsed.packages) || !isPlainObject(parsed.packages[""])) return null;
    if (parsed.packages[""].version !== parsed.version) return null;
  }
  return { parsed, version: parsed.version };
}

function normalizeVersionOnlyJson(raw, path) {
  const checked = parsePackageVersion(raw, path);
  if (!checked) return null;
  const clone = { ...checked.parsed };
  delete clone.version;
  if (path === "package-lock.json") {
    const rootPackage = { ...clone.packages[""] };
    delete rootPackage.version;
    clone.packages = { ...clone.packages, "": rootPackage };
  }
  return clone;
}

export function hasSynchronizedPackageVersions(ref, cwd = process.cwd(), git = boundedGit) {
  if (!SHA.test(ref ?? "")) return false;
  const packageRaw = git(["show", `${ref}:package.json`], cwd);
  const lockRaw = git(["show", `${ref}:package-lock.json`], cwd);
  if (typeof packageRaw !== "string" || typeof lockRaw !== "string") return false;
  const pkg = parsePackageVersion(packageRaw, "package.json");
  const lock = parsePackageVersion(lockRaw, "package-lock.json");
  return pkg !== null && lock !== null && pkg.version === lock.version;
}

export function isVersionOnlyPackageDiff(base, head, path, cwd = process.cwd(), git = boundedGit) {
  if (!VERSION_ONLY_PACKAGE_FILES.has(path)) return false;
  if (!SHA.test(base ?? "") || !SHA.test(head ?? "")) return false;
  const baseRaw = git(["show", `${base}:${path}`], cwd);
  const headRaw = git(["show", `${head}:${path}`], cwd);
  if (typeof baseRaw !== "string" || typeof headRaw !== "string") return false;
  const normalizedBase = normalizeVersionOnlyJson(baseRaw, path);
  const normalizedHead = normalizeVersionOnlyJson(headRaw, path);
  if (normalizedBase === null || normalizedHead === null) return false;
  return JSON.stringify(normalizedBase) === JSON.stringify(normalizedHead);
}

export function githubApi(endpoint, timeoutMs = 30_000) {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) throw metadataError("metadata-deadline");
  const result = spawnSync("gh", ["api", endpoint], {
    encoding: "utf8",
    maxBuffer: MAX_GIT_BYTES,
    timeout: Math.min(30_000, Math.floor(timeoutMs)),
  });
  if (result.status !== 0 || result.error) {
    throw metadataError(result.error?.code === "ETIMEDOUT" ? "api-timeout" : "api-command-failed");
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw metadataError("api-json-invalid");
  }
}

function reuseFailure(reason) {
  return { reused: null, reason };
}

function runMatchesPullRequest(run, pull, mergedAtMs) {
  const createdAtMs = Date.parse(run.created_at ?? "");
  if (!Number.isFinite(createdAtMs) || createdAtMs > mergedAtMs) return false;
  if (typeof pull.head?.ref !== "string" || pull.head.ref.length === 0) return false;
  if (run.head_branch !== pull.head.ref) return false;
  // GitHub strips workflow_runs[].pull_requests to [] after a PR is merged.
  // When entries are still present, require an exact PR + main base match.
  if (Array.isArray(run.pull_requests) && run.pull_requests.length > 0) {
    return run.pull_requests.some(
      (pr) => pr?.number === pull.number && (pr.base?.ref === undefined || pr.base.ref === "main"),
    );
  }
  return true;
}

export function fetchLatestRunJobs(api, repository, runId, remaining) {
  const jobs = [];
  let total;
  for (let page = 1; page <= MAX_JOB_PAGES; page += 1) {
    const response = api(
      `repos/${repository}/actions/runs/${runId}/jobs?filter=latest&per_page=${JOBS_PER_PAGE}&page=${page}`,
      remaining(),
    );
    if (
      !Array.isArray(response?.jobs)
      || !Number.isSafeInteger(response.total_count)
      || response.total_count < 0
      || response.total_count > MAX_JOB_PAGES * JOBS_PER_PAGE
      || (total !== undefined && total !== response.total_count)
    ) return null;
    total = response.total_count;
    jobs.push(...response.jobs);
    if (jobs.length === total) return jobs;
    if (jobs.length > total || response.jobs.length !== JOBS_PER_PAGE) return null;
  }
  return null;
}

function hasUniqueSuccessfulMergeReadyJob(jobs, run, sourceHead) {
  const mergeReady = jobs.filter((job) => job?.name === "merge-ready");
  if (mergeReady.length !== 1) return false;
  const [job] = mergeReady;
  return job.run_id === run.id
    && job.head_sha === sourceHead
    && job.status === "completed"
    && job.conclusion === "success";
}

export function lookupDeadline(now = Date.now) {
  const deadlineAt = now() + LOOKUP_DEADLINE_MS;
  return () => {
    const milliseconds = deadlineAt - now();
    if (milliseconds <= 0) throw metadataError("metadata-deadline");
    return milliseconds;
  };
}

export function lookupFailureReason(error) {
  return ["metadata-deadline", "api-timeout", "api-command-failed", "api-json-invalid"].includes(error?.code)
    ? error.code
    : "metadata-or-history-unavailable";
}

export async function resolveCertifiedPullRequest({
  head,
  repository,
  runId,
  api = githubApi,
  git = boundedGit,
  now = Date.now,
}) {
  const remaining = lookupDeadline(now);
  try {
    if (!SHA.test(head) || !Number.isSafeInteger(runId) || runId < 1) {
      return reuseFailure("reuse-metadata-invalid");
    }
    const current = api(`repos/${repository}/actions/runs/${runId}`, remaining());
    if (
      current?.id !== runId
      || current.head_sha !== head
      || current.event !== "push"
      || current.head_branch !== "main"
      || current.repository?.full_name !== repository
    ) {
      return reuseFailure("current-run-identity");
    }
    const { run: _run, jobs: _jobs, ...certified } = certifiedPullRequestRun({ head, repository, runId, api, git, remaining });
    return certified;
  } catch (error) {
    return reuseFailure(lookupFailureReason(error));
  }
}

export function certifiedPullRequestRun({ head, repository, runId, api, git, remaining }) {
  if (!SHA.test(head) || !Number.isSafeInteger(runId) || runId < 1) {
    return reuseFailure("reuse-metadata-invalid");
  }
  const parents = git(["rev-list", "--parents", "-n", "1", head])?.trim().split(" ") ?? [];
  const headTree = git(["rev-parse", `${head}^{tree}`])?.trim();
  if (
    parents.length < 2
    || parents.length > 3
    || parents[0] !== head
    || !SHA.test(parents[1])
    || (parents.length === 3 && !SHA.test(parents[2]))
    || !SHA.test(headTree ?? "")
  ) {
    return reuseFailure("main-commit-history-unavailable");
  }
  const parent = parents[1];

  const pulls = api(`repos/${repository}/commits/${head}/pulls`, remaining());
  if (!Array.isArray(pulls)) return reuseFailure("pull-request-list-invalid");
  const merged = pulls.filter(
    (pull) => pull?.merged_at
      && pull.merge_commit_sha === head
      && pull.base?.ref === "main"
      && pull.base?.repo?.full_name === repository
      && pull.head?.repo?.full_name === repository,
  );
  if (merged.length !== 1) return reuseFailure("pull-request-not-unique");
  const pull = merged[0];
  const sourceHead = pull.head.sha;
  const mergedAtMs = Date.parse(pull.merged_at ?? "");
  if (
    !Number.isSafeInteger(pull.number)
    || pull.number < 1
    || !SHA.test(sourceHead ?? "")
    || typeof pull.head?.ref !== "string"
    || pull.head.ref.length === 0
    || !Number.isFinite(mergedAtMs)
  ) {
    return reuseFailure("pull-request-identity-invalid");
  }

  const sourcePulls = api(`repos/${repository}/commits/${sourceHead}/pulls`, remaining());
  if (!Array.isArray(sourcePulls)) return reuseFailure("source-pull-request-list-invalid");
  const matchingSourcePulls = sourcePulls.filter((candidate) => candidate?.head?.sha === sourceHead);
  if (
    !matchingSourcePulls.some((candidate) => candidate?.number === pull.number)
    || matchingSourcePulls.some(
      (candidate) => candidate?.base?.ref !== "main" || candidate?.base?.repo?.full_name !== repository,
    )
  ) {
    return reuseFailure("source-head-non-main-pull-request");
  }

  const sourceCommit = api(`repos/${repository}/git/commits/${sourceHead}`, remaining());
  if (sourceCommit?.sha !== sourceHead || sourceCommit.tree?.sha !== headTree) {
    return reuseFailure("tree-mismatch");
  }

  const comparison = api(`repos/${repository}/compare/${parent}...${sourceHead}`, remaining());
  if (
    !["ahead", "identical"].includes(comparison?.status)
    || comparison.merge_base_commit?.sha !== parent
  ) {
    return reuseFailure("parent-not-ancestor");
  }

  const listing = api(
    `repos/${repository}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${sourceHead}&status=completed&per_page=${MAX_CANDIDATE_RUNS}`,
    remaining(),
  );
  if (!Array.isArray(listing?.workflow_runs)) return reuseFailure("run-list-invalid");

  const candidates = listing.workflow_runs
    .filter(
      (run) => run
        && Number.isSafeInteger(run.id)
        && run.id > 0
        && run.id < runId
        && run.event === "pull_request"
        && run.head_sha === sourceHead
        && run.path === ".github/workflows/ci.yml"
        && run.status === "completed"
        && run.conclusion === "success"
        && run.repository?.full_name === repository
        && run.head_repository?.full_name === repository
        && runMatchesPullRequest(run, pull, mergedAtMs),
    )
    .sort((left, right) => right.id - left.id)
    .slice(0, MAX_CANDIDATE_RUNS);

  if (candidates.length === 0) return reuseFailure("no-successful-merge-ready");

  for (const run of candidates) {
    const jobs = fetchLatestRunJobs(api, repository, run.id, remaining);
    if (jobs === null) return reuseFailure("run-jobs-invalid");
    if (hasUniqueSuccessfulMergeReadyJob(jobs, run, sourceHead)) {
      return {
        reused: { runId: run.id, pullRequest: pull.number, sourceHead },
        base: parent,
        reason: `certified-pull-request-run:${run.id}`,
        run,
        jobs,
      };
    }
  }
  return reuseFailure("no-successful-merge-ready");
}
