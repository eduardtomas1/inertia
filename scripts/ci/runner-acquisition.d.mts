type GitHubCall = (parameters: Record<string, unknown>) => Promise<unknown>;

export interface AcquisitionJob {
  id?: number;
  name?: string;
  conclusion?: string | null;
  runner_id?: number | null;
  runner_name?: string | null;
  steps?: Array<{ name?: string; conclusion?: string | null }>;
}

export interface AcquisitionGitHub {
  paginate(method: GitHubCall, parameters: Record<string, unknown>): Promise<unknown[]>;
  rest: {
    actions: { listJobsForWorkflowRun: GitHubCall; reRunWorkflowFailedJobs: GitHubCall };
    checks: { listAnnotations: GitHubCall };
    repos: { getCommit: GitHubCall; listPullRequestsAssociatedWithCommit: GitHubCall };
  };
}

export interface AcquisitionContext {
  repo: { owner: string; repo: string };
  payload: {
    workflow_run: {
      id: number;
      name: string;
      event: string;
      conclusion: string | null;
      head_branch: string;
      head_sha: string;
      run_attempt: number;
    };
  };
}

export type AcquisitionOutcome =
  | "nothing-to-recover"
  | "attempts-exhausted"
  | "real-result"
  | "superseded"
  | "rerun";

export const FAILED_CONCLUSIONS: readonly string[];
export const MERGE_READY_JOB: string;
export function jobNeverGotRunner(job: AcquisitionJob | null | undefined): boolean;
export function rerunUnacquiredJobs(options: {
  github: AcquisitionGitHub;
  context: AcquisitionContext;
  core: { notice(message: string): void };
}): Promise<AcquisitionOutcome>;
