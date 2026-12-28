import type {
  GitHubRequiredChecks,
  GitPreMergeArea,
  GitPreMergeCheck,
  GitPreMergeConfidence,
  GitPreMergeEvidenceState,
  GitPreMergeFile,
  GitPreMergePlatformCoverage,
  GitPreMergeReviewThread,
} from "../../shared/contracts";
import { RestrictedCliError, runRestrictedCli } from "../restricted-cli-runner";
import { checkState, safeGitHubUrl } from "./github-check";
import { classifyGitHubCliFailure } from "./github-issue-report";
import { readGitHubRequiredChecks, sameCheckResults, unknownRequiredChecks } from "./github-required-checks";
import {
  githubRepositorySlug,
  resolveGitHubCli,
  verifiedGitHubPullRequestUrl,
  type GitHubPullRequestDependencies,
} from "./github-pull-request";
import { inspectGitRemoteRouting } from "./remote-routing";
import { runGitInspection, settleGitInspections } from "./runner";
import { getRepositoryStatus } from "./status";
import { GitError, isGitProcessTreeTerminationFailure, type GitRepositoryStatus } from "./types";
import { plainObject } from "../../shared/plain-object";

const MAX_GITHUB_OUTPUT_BYTES = 1024 * 1024;
const MAX_LOCAL_FILES = 100;
const MAX_REMOTE_FILES = 200;
const MAX_CHECKS = 100;
const MAX_REVIEW_THREADS = 100;
const MAX_ASSOCIATED_PULL_REQUESTS = 100;
const MAX_REVIEW_BODY_CHARS = 2_000;
const MAX_AUTHOR_CLAIM_CHARS = 6_000;
const ASSOCIATED_PULL_REQUEST_STATES = new Set(["OPEN", "CLOSED"]);
const REVIEW_DECISIONS = new Set(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"]);

interface GitHubPreMergeDependencies extends GitHubPullRequestDependencies { now?: () => Date; runCli?: typeof runRestrictedCli; runGitInspection?: typeof runGitInspection }

interface PullRequestDetails {
  number: number;
  url: string;
  title: string;
  state: string;
  draft: boolean;
  headBranch: string;
  headRepository: string;
  head: string;
  baseBranch: string;
  mergeState: string;
  reviewDecision: string | null;
  updatedAt: string;
  body: string;
  changedFiles: number;
  checks: GitPreMergeCheck[];
  checksTruncated: boolean;
  files: GitPreMergeFile[];
  filesTruncated: boolean;
}

interface PullRequestDiscovery {
  number: number;
  repositorySlug: string;
  repositoryBaseUrl: string;
  head: string;
  baseBranch: string;
}

interface ReviewThreadResult {
  repository: string;
  headRepository: string;
  headBranch: string;
  baseBranch: string;
  head: string;
  updatedAt: string;
  threads: GitPreMergeReviewThread[];
  truncated: boolean;
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function parseReviewDecision(value: unknown): PullRequestDetails["reviewDecision"] | undefined {
  return value === null || value === "" ? null : typeof value === "string" && REVIEW_DECISIONS.has(value) ? value : undefined;
}

function integer(value: unknown, fallback = 0): number {
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : fallback;
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function boundedText(value: string, maxCharacters: number): {
  value: string;
  truncated: boolean;
} {
  if (value.length <= maxCharacters) return { value, truncated: false };
  return {
    value: `${value.slice(0, Math.max(0, maxCharacters - 1)).trimEnd()}…`,
    truncated: true,
  };
}

function safePath(value: unknown): string | null {
  if (
    typeof value !== "string"
    || value.length === 0
    || value.length > 4_096
    || /[\0\r\n]/u.test(value)
  ) {
    return null;
  }
  return value;
}

function affectedArea(path: string): string {
  if (path.startsWith("src/renderer/")) return "Renderer";
  if (path.startsWith("src/main/")) return "Electron main";
  if (path.startsWith("src/preload/")) return "Preload bridge";
  if (path.startsWith("src/server/")) return "Local runtime";
  if (path.startsWith("src/node/")) return "Node contracts";
  if (path.startsWith("src/shared/")) return "Shared contracts";
  if (path.startsWith("tests/")) return "Tests";
  if (path.startsWith(".github/")) return "CI and release";
  if (path.startsWith("scripts/") || path.startsWith("electron-builder")) {
    return "Build and packaging";
  }
  if (path.startsWith("docs/") || path === "README.md") return "Documentation";
  if (path === "package.json" || path === "package-lock.json") {
    return "Dependencies";
  }
  const root = path.split("/", 1)[0];
  return root ? root : "Repository root";
}

export function parseGitHubCheck(value: unknown, repositoryBaseUrl: string): GitPreMergeCheck | null {
  if (!plainObject(value)) return null;
  const name = text(value.name || value.context).trim();
  if (!name) return null;
  const state = checkState(value);
  if (!state) return null;
  return {
    name: boundedText(name, 240).value,
    workflow: text(value.workflowName).trim()
      ? boundedText(text(value.workflowName).trim(), 240).value
      : null,
    state,
    detailsUrl: safeGitHubUrl(
      value.detailsUrl || value.targetUrl,
      repositoryBaseUrl,
    ),
    startedAt: text(value.startedAt).trim()
      ? boundedText(text(value.startedAt).trim(), 64).value
      : null,
    completedAt: text(value.completedAt).trim()
      ? boundedText(text(value.completedAt).trim(), 64).value
      : null,
  };
}

function parseFile(value: unknown): GitPreMergeFile | null {
  if (!plainObject(value)) return null;
  const path = safePath(value.path);
  if (
    !path
    || !isNonNegativeInteger(value.additions)
    || !isNonNegativeInteger(value.deletions)
  ) return null;
  return {
    path,
    area: affectedArea(path),
    insertions: value.additions,
    deletions: value.deletions,
  };
}

function parsePullRequest(
  value: unknown,
  repositoryBaseUrl: string,
): PullRequestDetails | null {
  if (!plainObject(value)) return null;
  const number = integer(value.number);
  const url = verifiedGitHubPullRequestUrl(text(value.url), repositoryBaseUrl, number);
  const head = text(value.headRefOid).toLowerCase();
  const headBranch = text(value.headRefName);
  const owner = plainObject(value.headRepositoryOwner) ? text(value.headRepositoryOwner.login) : "";
  const headRepository = plainObject(value.headRepository)
    ? text(value.headRepository.nameWithOwner) || `${owner}/${text(value.headRepository.name)}`
    : "";
  const baseBranch = text(value.baseRefName);
  const updatedAt = text(value.updatedAt).trim();
  const reviewDecision = parseReviewDecision(value.reviewDecision);
  if (
    number < 1
    || !url || url !== value.url
    || !headBranch || headBranch.trim() !== headBranch || headBranch.length > 255
    || !baseBranch || baseBranch.trim() !== baseBranch || baseBranch.length > 255
    || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(headRepository)
    || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(head)
    || !Number.isFinite(Date.parse(updatedAt))
    || typeof value.isDraft !== "boolean"
    || reviewDecision === undefined
  ) {
    return null;
  }
  if (!Array.isArray(value.files) || !isNonNegativeInteger(value.changedFiles)) {
    throw new GitError(
      "operation-failed",
      "GitHub returned incomplete changed-file evidence.",
    );
  }
  const rawChecks = Array.isArray(value.statusCheckRollup)
    ? value.statusCheckRollup
    : [];
  const checks = rawChecks
    .map((entry) => parseGitHubCheck(entry, repositoryBaseUrl))
    .filter((entry): entry is GitPreMergeCheck => entry !== null)
    .slice(0, MAX_CHECKS);
  const rawFiles = value.files;
  const files = rawFiles
    .map(parseFile)
    .filter((entry): entry is GitPreMergeFile => entry !== null)
    .slice(0, MAX_REMOTE_FILES);
  const uniqueFilePaths = new Set(files.map(({ path }) => path));
  return {
    number,
    url,
    title: boundedText(text(value.title, `Pull request #${number}`), 512).value,
    state: boundedText(text(value.state, "UNKNOWN"), 32).value.toUpperCase(),
    draft: value.isDraft === true,
    headBranch,
    headRepository,
    head,
    baseBranch,
    mergeState: boundedText(
      text(value.mergeStateStatus, "UNKNOWN"),
      64,
    ).value.toUpperCase(),
    reviewDecision,
    updatedAt: boundedText(updatedAt, 64).value,
    body: text(value.body),
    changedFiles: value.changedFiles,
    checks,
    checksTruncated: !Array.isArray(value.statusCheckRollup)
      || rawChecks.length >= MAX_CHECKS || rawChecks.length > checks.length,
    files,
    filesTruncated: rawFiles.length >= MAX_REMOTE_FILES
      || rawFiles.length !== files.length
      || files.length !== value.changedFiles
      || uniqueFilePaths.size !== files.length,
  };
}

function parsePullRequestObject(
  source: string,
  repositoryBaseUrl: string,
  expectedNumber: number,
): PullRequestDetails {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new GitError("operation-failed", "GitHub returned malformed pull request evidence.");
  }
  const details = parsePullRequest(parsed, repositoryBaseUrl);
  if (!details || details.number !== expectedNumber) {
    throw new GitError(
      "operation-failed",
      "GitHub returned evidence for a different pull request.",
    );
  }
  return details;
}

export function parseAssociatedPullRequests(
  source: string,
  sourceRepositorySlug: string,
  branch: string,
): PullRequestDiscovery | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new GitError("operation-failed", "GitHub returned malformed pull request discovery evidence.");
  }
  if (!Array.isArray(parsed)) {
    throw new GitError("operation-failed", "GitHub returned malformed pull request discovery evidence.");
  }
  if (parsed.length >= MAX_ASSOCIATED_PULL_REQUESTS) {
    throw new GitError("operation-failed", "GitHub pull request discovery evidence is truncated.");
  }

  const matches: PullRequestDiscovery[] = [];
  for (const value of parsed) {
    if (!plainObject(value) || !plainObject(value.head) || !plainObject(value.base)) {
      throw new GitError("operation-failed", "GitHub returned incomplete pull request discovery evidence.");
    }
    const headRepository = plainObject(value.head.repo) ? value.head.repo : null;
    const baseRepository = plainObject(value.base.repo) ? value.base.repo : null;
    if (!headRepository || !baseRepository) {
      throw new GitError("operation-failed", "GitHub returned incomplete pull request discovery evidence.");
    }
    const discoveredHead = text(value.head.sha).toLowerCase();
    const discoveredBranch = text(value.head.ref);
    const discoveredSourceSlug = text(headRepository.full_name);
    const state = text(value.state).toUpperCase();
    if (
      !/^[0-9a-f]{40,64}$/u.test(discoveredHead)
      || !discoveredBranch
      || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(discoveredSourceSlug)
      || !ASSOCIATED_PULL_REQUEST_STATES.has(state)
    ) {
      throw new GitError("operation-failed", "GitHub returned incomplete pull request discovery evidence.");
    }
    if (
      state !== "OPEN"
      || discoveredBranch !== branch
      || discoveredSourceSlug.toLowerCase() !== sourceRepositorySlug.toLowerCase()
    ) continue;

    const number = integer(value.number);
    const baseBranch = text(value.base.ref);
    const repositoryBaseUrl = text(baseRepository.html_url).replace(/\/+$/u, "");
    const reportedSlug = text(baseRepository.full_name);
    let repositorySlug: string;
    try {
      repositorySlug = githubRepositorySlug(repositoryBaseUrl);
    } catch {
      throw new GitError("operation-failed", "GitHub returned incomplete pull request discovery evidence.");
    }
    if (
      number < 1
      || !baseBranch
      || repositoryBaseUrl !== `https://github.com/${repositorySlug}`
      || repositorySlug.toLowerCase() !== reportedSlug.toLowerCase()
    ) {
      throw new GitError("operation-failed", "GitHub returned incomplete pull request discovery evidence.");
    }
    matches.push({ number, repositorySlug, repositoryBaseUrl, head: discoveredHead, baseBranch });
  }
  if (matches.length > 1) {
    throw new GitError(
      "operation-failed",
      "GitHub returned multiple open pull requests for this exact head.",
    );
  }
  return matches[0] ?? null;
}

function parseReviewThreads(
  source: string,
  repositoryBaseUrl: string,
  expectedNumber: number,
): ReviewThreadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new GitError("operation-failed", "GitHub returned malformed review evidence.");
  }
  if (!plainObject(parsed)
    || (parsed.errors !== undefined && (!Array.isArray(parsed.errors) || parsed.errors.length > 0))
    || !plainObject(parsed.data) || !plainObject(parsed.data.repository)
  ) {
    throw new GitError("operation-failed", "GitHub returned malformed review evidence.");
  }
  const pullRequest = parsed.data.repository.pullRequest;
  if (!plainObject(pullRequest) || integer(pullRequest.number) !== expectedNumber) {
    throw new GitError("operation-failed", "GitHub returned review evidence for a different pull request.");
  }
  const head = text(pullRequest.headRefOid).toLowerCase();
  if (!/^[0-9a-f]{40,64}$/u.test(head) || !plainObject(pullRequest.reviewThreads)) {
    throw new GitError("operation-failed", "GitHub returned incomplete review evidence.");
  }
  const pageInfo = pullRequest.reviewThreads.pageInfo;
  if (
    !Array.isArray(pullRequest.reviewThreads.nodes)
    || !plainObject(pageInfo)
    || typeof pageInfo.hasNextPage !== "boolean"
  ) {
    throw new GitError("operation-failed", "GitHub returned incomplete review evidence.");
  }
  const nodes = pullRequest.reviewThreads.nodes;
  const updatedAt = text(pullRequest.updatedAt).trim();
  if (!Number.isFinite(Date.parse(updatedAt))) {
    throw new GitError("operation-failed", "GitHub returned incomplete review evidence.");
  }
  const threads: GitPreMergeReviewThread[] = [];
  let incomplete = false;
  for (const node of nodes) {
    if (threads.length >= MAX_REVIEW_THREADS) {
      incomplete = true;
      continue;
    }
    if (
      !plainObject(node)
      || typeof node.isResolved !== "boolean"
      || typeof node.isOutdated !== "boolean"
    ) {
      incomplete = true;
      continue;
    }
    if (node.isResolved) continue;
    const path = safePath(node.path);
    const comments = plainObject(node.comments) && Array.isArray(node.comments.nodes)
      ? node.comments.nodes.filter(plainObject)
      : [];
    const first = comments[0];
    if (!path || !first) {
      incomplete = true;
      continue;
    }
    const codexComment = comments.find((comment) => {
      const author = plainObject(comment.author) ? text(comment.author.login) : "";
      return author.toLowerCase().includes("codex");
    });
    const source = codexComment ?? first;
    const author = plainObject(source.author)
      ? text(source.author.login, "Unknown reviewer")
      : "Unknown reviewer";
    const body = boundedText(text(source.body).trim(), MAX_REVIEW_BODY_CHARS).value;
    if (!body) {
      incomplete = true;
      continue;
    }
    threads.push({
      id: boundedText(text(node.id, `thread-${threads.length + 1}`), 256).value,
      path,
      line: Number.isSafeInteger(node.line) && Number(node.line) >= 1
        ? Number(node.line)
        : null,
      author: boundedText(author, 128).value,
      body,
      url: safeGitHubUrl(source.url, repositoryBaseUrl, expectedNumber),
      codex: Boolean(codexComment),
      outdated: node.isOutdated,
    });
  }
  threads.sort((left, right) => Number(right.codex) - Number(left.codex));
  return {
    repository: text(parsed.data.repository.nameWithOwner),
    headRepository: plainObject(pullRequest.headRepository) ? text(pullRequest.headRepository.nameWithOwner) : "",
    headBranch: text(pullRequest.headRefName),
    baseBranch: text(pullRequest.baseRefName),
    head,
    updatedAt,
    threads,
    truncated: incomplete
      || pageInfo.hasNextPage
      || nodes.length > MAX_REVIEW_THREADS,
  };
}

async function currentHead(
  root: string,
  signal?: AbortSignal,
  runner: typeof runGitInspection = runGitInspection,
): Promise<string | null> {
  try {
    const result = await runner(root, ["rev-parse", "--verify", "HEAD"], {
      signal,
      maxOutputBytes: 256,
      failureMessage: "Unable to inspect the current commit.",
    });
    const head = result.stdout.toString("utf8").trim().toLowerCase();
    if (!/^[0-9a-f]{40,64}$/u.test(head)) {
      throw new GitError("operation-failed", "Git returned an invalid current commit.");
    }
    return head;
  } catch (error) {
    if (isGitProcessTreeTerminationFailure(error)) throw error;
    if (error instanceof GitError && error.code === "operation-failed") return null;
    throw error;
  }
}

function localEvidence(status: GitRepositoryStatus, head: string | null) {
  return {
    branch: status.branch,
    head,
    dirty: !status.clean || status.truncated,
    files: status.files.slice(0, MAX_LOCAL_FILES).map(({ path }) => path),
    filesTruncated: status.truncated || status.files.length > MAX_LOCAL_FILES,
  };
}

function emptyConfidence(
  now: Date,
  status: GitRepositoryStatus,
  head: string | null,
  state: "no-pull-request" | "unavailable",
  reason: string,
): GitPreMergeConfidence {
  return {
    generatedAt: now.toISOString(),
    state,
    unavailableReason: state === "unavailable" ? reason : null,
    local: localEvidence(status, head),
    github: null,
    identity: {
      state: "unavailable",
      detail: reason,
    },
    requiredChecks: unknownRequiredChecks(reason),
    checks: [],
    checksTruncated: false,
    platforms: ["Linux", "Windows", "macOS"].map((platform) => ({
      platform: platform as GitPreMergePlatformCoverage["platform"],
      state: "missing",
      checks: [],
    })),
    reviewThreads: [],
    reviewThreadsTruncated: false,
    files: [],
    totalFiles: 0,
    filesTruncated: false,
    areas: [],
    changedTestFiles: [],
    focusedTestChecks: [],
    bundle: {
      state: "not-published",
      summary: "No authoritative bundle delta is available for this head.",
    },
    authorClaim: null,
    mergeReadiness: { state: "unknown", blockers: [reason] },
    releaseReadiness: {
      state: "not-proven",
      detail: "Release readiness requires the exact version-tag release workflow; pull-request evidence cannot prove it.",
    },
  };
}

function aggregateEvidenceState(
  states: readonly GitPreMergeEvidenceState[],
): GitPreMergeEvidenceState {
  if (states.length === 0) return "missing";
  if (states.some((state) => state === "failed")) return "failed";
  if (states.some((state) => state === "cancelled")) return "cancelled";
  if (states.some((state) => state === "pending")) return "pending";
  if (states.some((state) => state === "skipped")) return "skipped";
  if (states.some((state) => state === "neutral")) return "neutral";
  if (states.some((state) => state === "unknown")) return "unknown";
  return states.every((state) => state === "passed") ? "passed" : "unknown";
}

function platformCoverage(checks: readonly GitPreMergeCheck[]): GitPreMergePlatformCoverage[] {
  const patterns = [
    { platform: "Linux" as const, pattern: /\b(?:linux|ubuntu)\b/iu },
    { platform: "Windows" as const, pattern: /\bwindows\b/iu },
    { platform: "macOS" as const, pattern: /\b(?:macos|mac os)\b/iu },
  ];
  return patterns.map(({ platform, pattern }) => {
    const matches = checks.filter((check) => pattern.test(
      `${check.workflow ?? ""} ${check.name}`,
    ));
    return {
      platform,
      state: aggregateEvidenceState(matches.map(({ state }) => state)),
      checks: matches.map(({ name, state }) => ({ name, state })),
    };
  });
}

function affectedAreas(files: readonly GitPreMergeFile[]): GitPreMergeArea[] {
  const totals = new Map<string, number>();
  for (const file of files) totals.set(file.area, (totals.get(file.area) ?? 0) + 1);
  return [...totals]
    .map(([name, count]) => ({ name, files: count }))
    .sort((left, right) => right.files - left.files || left.name.localeCompare(right.name, "en"));
}

function isTestFile(path: string): boolean {
  return path.startsWith("tests/")
    || /(?:^|\/)__tests__(?:\/|$)/u.test(path)
    || /\.(?:test|spec)\.[^/]+$/u.test(path);
}

function isFocusedTestCheck(check: GitPreMergeCheck): boolean {
  return /\b(?:test|unit|e2e|coverage|portable)\b/iu.test(
    `${check.workflow ?? ""} ${check.name}`,
  );
}

function readiness(
  identityState: GitPreMergeConfidence["identity"]["state"],
  status: GitRepositoryStatus,
  details: PullRequestDetails,
  checks: readonly GitPreMergeCheck[],
  platforms: readonly GitPreMergePlatformCoverage[],
  threads: readonly GitPreMergeReviewThread[],
  required: GitHubRequiredChecks,
  completeEvidence: boolean,
): GitPreMergeConfidence["mergeReadiness"] {
  const blockers: string[] = [];
  let pending = 0;
  if (!completeEvidence) blockers.push("GitHub evidence is incomplete or truncated.");
  if (identityState !== "exact") blockers.push("The local and GitHub heads are not an exact stable match.");
  if (!status.clean || status.truncated) blockers.push("The local repository has changes that are not represented by the PR head.");
  if (details.draft) blockers.push("The pull request is still a draft.");
  if (details.state !== "OPEN") blockers.push("The pull request is not open.");
  if (checks.length === 0) blockers.push("GitHub reported no checks for this head.");
  if (required.state === "missing") blockers.push("A required check has not reported from the expected source.");
  for (const state of ["failed", "cancelled", "pending", "skipped", "neutral", "unknown", "missing"] as const) {
    const count = checks.filter((check) => check.state === state).length;
    if (!count) continue;
    if (state === "pending") pending++;
    const verb = state === "failed" ? "" : count === 1 ? " is" : " are";
    blockers.push(`${count} ${count === 1 ? "check" : "checks"}${verb} ${state}.`);
  }
  for (const platform of platforms) {
    if (platform.state !== "passed" && !platform.checks.some(({ state }) => state === "passed")) {
      if (platform.state === "pending") pending++;
      blockers.push(`${platform.platform} coverage is ${platform.state}.`);
    }
  }
  if (threads.length > 0) {
    blockers.push(`${threads.length} actionable review ${threads.length === 1 ? "thread remains" : "threads remain"}.`);
  }
  if (details.reviewDecision === "CHANGES_REQUESTED") {
    blockers.push("GitHub records changes requested.");
  } else if (details.reviewDecision === "REVIEW_REQUIRED") {
    blockers.push("GitHub still requires review.");
  }
  if (details.mergeState === "UNKNOWN") {
    blockers.push("GitHub is still calculating mergeability.");
    pending++;
  } else if (details.mergeState !== "CLEAN") {
    if ((details.mergeState === "UNSTABLE" && checks.some((check) => check.state === "pending"))
      || (details.mergeState === "BLOCKED" && required.state === "pending")) pending++;
    blockers.push(`GitHub merge state is ${details.mergeState.toLocaleLowerCase("en-US")}.`);
  }
  if (blockers.length === 0) return { state: required.state === "unknown" ? "unknown" : "ready", blockers };
  return { state: pending === blockers.length ? "pending" : "blocked", blockers };
}

function githubUnavailableReason(error: unknown): string {
  if (error instanceof GitError) return error.message;
  if (error instanceof RestrictedCliError) {
    if (error.code === "cleanup") throw error;
    if (error.code === "unavailable") return "GitHub CLI is not installed or could not be started.";
    if (error.code === "output-limit") return "GitHub returned too much data to verify the result.";
    if (error.code === "timeout") return "GitHub did not respond in time.";
    if (error.reason === "signed-out") return "Sign in to GitHub CLI to read this pull request.";
    if (error.reason === "repository") return "GitHub CLI does not have access to all the requested evidence.";
    if (error.reason === "offline") return "GitHub could not be reached.";
    if (error.reason === "rate-limited") return "GitHub’s rate limit was reached. Try again later.";
  }
  return "GitHub evidence could not be loaded. Confirm that GitHub CLI is signed in and can read this repository.";
}

export async function inspectGitHubPreMergeConfidence(
  repositoryPath: string,
  options: { signal?: AbortSignal; recordTriggeringFailure?: (reason: unknown) => void } = {},
  dependencies: GitHubPreMergeDependencies = {},
): Promise<GitPreMergeConfidence> {
  const now = dependencies.now ?? (() => new Date());
  const initialStatus = await getRepositoryStatus(repositoryPath, {
    signal: options.signal,
  });
  const initialHead = await currentHead(repositoryPath, options.signal, dependencies.runGitInspection);
  if (!initialStatus.branch || !initialHead) {
    return emptyConfidence(
      now(),
      initialStatus,
      initialHead,
      "unavailable",
      "Check out a branch with a commit before loading pre-merge evidence.",
    );
  }
  const routing = await inspectGitRemoteRouting(repositoryPath, initialStatus.branch, { signal: options.signal });
  if (!routing.target || routing.target.forge !== "github") {
    return emptyConfidence(
      now(),
      initialStatus,
      initialHead,
      "unavailable",
      "Authoritative pre-merge evidence is currently available for GitHub repositories.",
    );
  }
  const sourceRepositorySlug = githubRepositorySlug(routing.target.baseUrl);
  const settleFinalGit = () => settleGitInspections(options.signal ?? new AbortController().signal,
    (signal) => getRepositoryStatus(repositoryPath, { signal }),
    (signal) => currentHead(repositoryPath, signal, dependencies.runGitInspection),
    (signal) => inspectGitRemoteRouting(repositoryPath, initialStatus.branch, { signal }), options.recordTriggeringFailure);
  const runCli = dependencies.runCli ?? runRestrictedCli;
  let gh: Awaited<ReturnType<typeof resolveGitHubCli>>;
  try {
    gh = await resolveGitHubCli(dependencies, { signal: options.signal });
  } catch (error) {
    return emptyConfidence(
      now(),
      initialStatus,
      initialHead,
      "unavailable",
      githubUnavailableReason(error),
    );
  }
  const read = async (args: string[], input?: string): Promise<string> => {
    options.signal?.throwIfAborted();
    const pinned = args[0] === "api" ? [...args, "--hostname", "github.com"] : args;
    return (await runCli(gh.executable, pinned, {
      cwd: repositoryPath,
      environment: gh.environment,
      input,
      signal: options.signal,
      timeoutMs: 20_000,
      maxOutputBytes: MAX_GITHUB_OUTPUT_BYTES,
      failureMessage: "GitHub could not load pull request evidence.",
      classifyFailure: classifyGitHubCliFailure,
    }, dependencies)).stdout;
  };
  let discovery: PullRequestDiscovery | null;
  try {
    const associated = await read([
      "api", "--method", "GET",
      `repos/${sourceRepositorySlug}/commits/${initialHead}/pulls?per_page=${MAX_ASSOCIATED_PULL_REQUESTS}`,
    ]);
    discovery = parseAssociatedPullRequests(associated, sourceRepositorySlug, initialStatus.branch);
  } catch (error) {
    return emptyConfidence(now(), initialStatus, initialHead, "unavailable", githubUnavailableReason(error));
  }
  if (!discovery) {
    const [finalStatus, finalHead, finalRouting] = await settleFinalGit();
    const finalSourceRepositorySlug = finalRouting.target?.forge === "github" ? githubRepositorySlug(finalRouting.target.baseUrl) : null;
    const changed = initialHead !== finalHead
      || initialStatus.branch !== finalStatus.branch
      || finalSourceRepositorySlug?.toLocaleLowerCase("en-US")
        !== sourceRepositorySlug.toLocaleLowerCase("en-US");
    const confidence = emptyConfidence(
      now(),
      finalStatus,
      finalHead,
      changed ? "unavailable" : "no-pull-request",
      changed
        ? "The local identity or selected GitHub repository changed while GitHub was checked. Refresh before relying on this result."
        : `GitHub has no open pull request for ${initialStatus.branch} at ${initialHead.slice(0, 8)}.`,
    );
    if (changed) confidence.identity.state = "changed";
    return confidence;
  }

  const { repositorySlug, repositoryBaseUrl, number } = discovery;
  const readDetails = async (): Promise<PullRequestDetails> => parsePullRequestObject(
    await read(["pr", "view", String(number), "--repo", `github.com/${repositorySlug}`, "--json", [
      "number", "url", "title", "state", "isDraft", "headRefName", "headRepository",
      "headRepositoryOwner", "headRefOid", "baseRefName", "mergeStateStatus", "reviewDecision",
      "updatedAt", "statusCheckRollup", "files", "changedFiles", "body",
    ].join(",")]),
    repositoryBaseUrl,
    number,
  );
  let initialDetails: PullRequestDetails;
  try {
    initialDetails = await readDetails();
  } catch (error) {
    return emptyConfidence(now(), initialStatus, initialHead, "unavailable", githubUnavailableReason(error));
  }

  const [owner, name] = repositorySlug.split("/");
  const query = [
    "query($owner:String!,$name:String!,$number:Int!){",
    "repository(owner:$owner,name:$name,followRenames:false){nameWithOwner pullRequest(number:$number){",
    "number headRefOid headRefName headRepository{nameWithOwner} baseRefName updatedAt reviewThreads(first:100){",
    "nodes{id isResolved isOutdated path line comments(first:1){nodes{author{login} body url}}}",
    "pageInfo{hasNextPage}}}}}",
  ].join("");
  const [reviews, requirements] = await Promise.allSettled([
    read(["api", "graphql", "--input", "-"], JSON.stringify({
      query, variables: { owner, name, number },
    })).then((source) => parseReviewThreads(source, repositoryBaseUrl, number)),
    initialDetails.checksTruncated ? null : readGitHubRequiredChecks({
      repository: repositorySlug,
      number,
      headRepository: sourceRepositorySlug,
      headBranch: initialStatus.branch,
      head: initialDetails.head,
      baseBranch: initialDetails.baseBranch,
      checks: initialDetails.checks,
    }, read),
  ]);
  const reviewEvidence = reviews.status === "fulfilled" ? reviews.value : null;
  const reviewEvidenceReason = reviews.status === "rejected" ? githubUnavailableReason(reviews.reason) : null;
  const requiredIdentityChanged = requirements.status === "fulfilled" && requirements.value?.identityChanged === true;
  let requiredChecks = requirements.status === "rejected"
    ? unknownRequiredChecks(githubUnavailableReason(requirements.reason))
    : requirements.value ?? unknownRequiredChecks("GitHub check evidence is truncated.");
  options.signal?.throwIfAborted();
  let details: PullRequestDetails | null = null;
  let revalidationFailure: string | null = null;
  try {
    details = await readDetails();
  } catch (error) {
    revalidationFailure = githubUnavailableReason(error);
  }
  const [finalStatus, finalHead, finalRouting] = await settleFinalGit();
  const finalSource = finalRouting.target?.forge === "github" ? githubRepositorySlug(finalRouting.target.baseUrl) : null;
  const localChanged = initialHead !== finalHead
    || initialStatus.branch !== finalStatus.branch
    || finalSource?.toLowerCase() !== sourceRepositorySlug.toLowerCase();
  const remoteChanged = requiredIdentityChanged
    || discovery.head !== initialDetails.head
    || discovery.baseBranch !== initialDetails.baseBranch
    || initialDetails.headRepository.toLowerCase() !== sourceRepositorySlug.toLowerCase()
    || initialDetails.headBranch !== initialStatus.branch
    || (details !== null && (details.head !== initialDetails.head
      || details.headRepository.toLowerCase() !== sourceRepositorySlug.toLowerCase()
      || details.headBranch !== initialStatus.branch
      || details.baseBranch !== initialDetails.baseBranch
      || details.state !== initialDetails.state
      || details.updatedAt !== initialDetails.updatedAt))
    || (reviewEvidence !== null && (reviewEvidence.head !== initialDetails.head
      || reviewEvidence.repository.toLowerCase() !== repositorySlug.toLowerCase()
      || reviewEvidence.headRepository.toLowerCase() !== sourceRepositorySlug.toLowerCase()
      || reviewEvidence.headBranch !== initialStatus.branch
      || reviewEvidence.baseBranch !== initialDetails.baseBranch
      || Date.parse(reviewEvidence.updatedAt) !== Date.parse(initialDetails.updatedAt)));
  if (localChanged || remoteChanged) {
    const changed = emptyConfidence(now(), finalStatus, finalHead, "unavailable",
      "The branch, repository or pull request changed during the refresh. Check again for current results.");
    changed.identity.state = "changed";
    changed.mergeReadiness = { state: "blocked", blockers: ["The local and GitHub heads are not an exact stable match."] };
    return changed;
  }
  if (!details) {
    return emptyConfidence(now(), finalStatus, finalHead, "unavailable",
      revalidationFailure ?? "GitHub could not revalidate the pull request.");
  }
  const identityState = finalHead === details.head ? "exact" : "mismatch";
  const identityDetail = identityState === "exact"
    ? `Local ${finalHead?.slice(0, 8)} exactly matches GitHub PR #${details.number}.`
    : `Local ${finalHead?.slice(0, 8) ?? "head unavailable"} does not match GitHub ${details.head.slice(0, 8)}.`;
  const checks = details.checks;
  const platforms = platformCoverage(checks);
  const threads = reviewEvidence?.threads ?? [];
  const areas = affectedAreas(details.files);
  const authorClaim = details.body.trim()
    ? boundedText(details.body.trim(), MAX_AUTHOR_CLAIM_CHARS)
    : null;
  const checkIssue = initialDetails.checksTruncated || details.checksTruncated
    ? "GitHub check evidence is truncated."
    : !sameCheckResults(initialDetails.checks, details.checks)
      ? "GitHub checks changed during the refresh. Refresh for current results."
      : null;
  if (checkIssue) requiredChecks = unknownRequiredChecks(checkIssue);
  const incompleteReason = reviewEvidenceReason
    ?? (reviewEvidence?.truncated ? "GitHub review-thread evidence is truncated." : null)
    ?? checkIssue
    ?? (details.filesTruncated ? "GitHub changed-file evidence is truncated." : null);
  const mergeReadiness = readiness(
    identityState,
    finalStatus,
    details,
    checks,
    platforms,
    threads,
    requiredChecks,
    !incompleteReason,
  );
  return {
    generatedAt: now().toISOString(),
    state: incompleteReason || requiredChecks.state === "unknown" ? "unavailable" : "ready",
    unavailableReason: incompleteReason ?? (requiredChecks.state === "unknown" ? requiredChecks.detail : null),
    local: localEvidence(finalStatus, finalHead),
    github: {
      repository: repositorySlug,
      number: details.number,
      url: details.url,
      title: details.title,
      state: details.state,
      draft: details.draft,
      headBranch: details.headBranch,
      head: details.head,
      baseBranch: details.baseBranch,
      mergeState: details.mergeState,
      reviewDecision: details.reviewDecision,
      updatedAt: details.updatedAt,
    },
    identity: { state: identityState, detail: identityDetail },
    requiredChecks,
    checks,
    checksTruncated: details.checksTruncated,
    platforms,
    reviewThreads: threads,
    reviewThreadsTruncated: reviewEvidence?.truncated ?? true,
    files: details.files,
    totalFiles: details.changedFiles,
    filesTruncated: details.filesTruncated,
    areas,
    changedTestFiles: details.files.filter(({ path }) => isTestFile(path))
      .map(({ path }) => path),
    focusedTestChecks: checks.filter(isFocusedTestCheck).map(({ name }) => name),
    bundle: {
      state: "not-published",
      summary: "No authoritative bundle delta was published for this exact head. Passing CI may enforce bundle ceilings, but it is not a measured delta.",
    },
    authorClaim: authorClaim ? {
      source: "pull-request-body",
      body: authorClaim.value,
      truncated: authorClaim.truncated,
    } : null,
    mergeReadiness,
    releaseReadiness: {
      state: "not-proven",
      detail: "Inertia releases are proven only by the exact vMAJOR.MINOR.PATCH tag workflow across Linux, Windows, and macOS. This PR view does not claim release readiness.",
    },
  };
}

export const gitHubPreMergeTestSupport = {
  affectedArea,
  parseAssociatedPullRequests,
  parsePullRequestObject,
  parseReviewThreads,
  platformCoverage,
};
