type GitHubCall = (parameters: Record<string, unknown>) => Promise<unknown>;
export interface NightlyReportGitHub {
  paginate(method: GitHubCall, parameters: Record<string, unknown>): Promise<unknown[]>;
  rest: {
    actions: { listJobsForWorkflowRun: GitHubCall; listWorkflowRuns: GitHubCall };
    checks: { listAnnotations: GitHubCall };
    issues: {
      listForRepo: GitHubCall;
      listComments: GitHubCall;
      create: GitHubCall;
      createComment: GitHubCall;
      update: GitHubCall;
    };
  };
}
export interface NightlyReportContext {
  repo: { owner: string; repo: string };
  runId: number;
  runNumber: number;
  sha: string;
  serverUrl: string;
}
export type NightlyReportAction =
  | "none"
  | "created"
  | "reopened"
  | "commented"
  | "closed"
  | "ignored-cancelled"
  | "runner-starved-commented"
  | "runner-starved-ignored"
  | "runner-starved-created"
  | "runner-starved-reopened";
export interface NightlyReportCore {
  warning(message: string): void;
}
export interface NightlyJob {
  id?: number;
  name?: string;
  conclusion?: string | null;
  runner_id?: number | null;
  runner_name?: string | null;
  steps?: Array<{ name?: string; conclusion?: string | null }>;
}
export interface NightlyJobClassification {
  verdict: "runner-starved" | "failed";
  failureEvidence: string[];
  starvedJobs: string[];
}
export function jobNeverGotRunner(job: NightlyJob | null | undefined): boolean;
export function parseMergeReadyFailures(value: unknown): string[] | null;
export function failingTestFiles(annotations: unknown): string[];
export function classifyNightlyJobs(options: {
  jobs: unknown;
  mergeReadyResult: string | undefined;
  mergeReadyFailures: string[] | null;
}): NightlyJobClassification;
export function previousNightlyConclusion(options: {
  github: NightlyReportGitHub;
  context: NightlyReportContext;
  workflowId: string;
  timeoutMs?: number;
}): Promise<string | null>;
export function reportNightly(options: {
  github: NightlyReportGitHub;
  context: NightlyReportContext;
  core?: NightlyReportCore;
  mergeReadyResult: string | undefined;
  mergeReadyFailures?: string | undefined;
  workflowId: string;
  timeoutMs?: number;
}): Promise<NightlyReportAction>;
