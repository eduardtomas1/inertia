import type { ReusedRun } from "./evidence-plan.mjs";

export interface CertifiedPullRequestResult {
  reused: ReusedRun | null;
  base?: string;
  reason: string;
}

export function boundedGit(args: string[], cwd?: string): string | null;
export function comparisonPaths(base: string, head: string, cwd?: string): string[] | null;
export function hasSynchronizedPackageVersions(
  ref: string,
  cwd?: string,
  git?: (args: string[], cwd?: string) => string | null,
): boolean;
export function isVersionOnlyPackageDiff(
  base: string,
  head: string,
  path: string,
  cwd?: string,
  git?: (args: string[], cwd?: string) => string | null,
): boolean;
export function resolveCertifiedPullRequest(options: {
  head: string;
  repository: string;
  runId: number;
  api?: (endpoint: string, timeoutMs?: number) => unknown;
  git?: (args: string[]) => string | null;
  now?: () => number;
}): Promise<CertifiedPullRequestResult>;

export function githubApi(endpoint: string, timeoutMs?: number): unknown;
export function lookupDeadline(now?: () => number): () => number;
export function lookupFailureReason(error: unknown): string;
export function fetchLatestRunJobs(
  api: (endpoint: string, timeoutMs?: number) => unknown,
  repository: string,
  runId: number,
  remaining: () => number,
): Array<Record<string, unknown>> | null;
export function certifiedPullRequestRun(options: {
  head: string;
  repository: string;
  runId: number;
  api: (endpoint: string, timeoutMs?: number) => unknown;
  git: (args: string[]) => string | null;
  remaining: () => number;
}): CertifiedPullRequestResult & {
  run?: { id: number; head_sha: string; [key: string]: unknown };
  jobs?: Array<Record<string, unknown>>;
};
