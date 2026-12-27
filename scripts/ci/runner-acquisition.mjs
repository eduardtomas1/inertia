export const FAILED_CONCLUSIONS = Object.freeze(["failure", "cancelled", "timed_out", "action_required"]);
export const MERGE_READY_JOB = "merge-ready";

const LOOKUP_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 4;
const MISSING_REF_STATUSES = Object.freeze([404, 422]);
const RECOVERABLE_WORKFLOWS = Object.freeze(["CI", "Release"]);
const NOT_ACQUIRED = /\bnot acquired by Runner of type hosted\b/u;

export function jobNeverGotRunner(job) {
  return job?.conclusion === "cancelled"
    && Array.isArray(job.steps) && job.steps.length === 0
    && !job.runner_id
    && (job.runner_name === null || job.runner_name === undefined || job.runner_name === "");
}

function timeout() {
  return { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) };
}

async function githubDeclaredUnacquired(github, repo, job) {
  const { data } = await github.rest.checks.listAnnotations({
    ...repo,
    check_run_id: job.id,
    per_page: 100,
    request: timeout(),
  });
  return data.some(({ message }) => typeof message === "string" && NOT_ACQUIRED.test(message));
}

async function stillCurrent(github, repo, run) {
  if (run.event === "pull_request") {
    const { data } = await github.rest.repos.listPullRequestsAssociatedWithCommit({
      ...repo,
      commit_sha: run.head_sha,
      per_page: 100,
      request: timeout(),
    });
    return data.some(({ state, head }) => state === "open" && head.sha === run.head_sha);
  }
  if (run.event !== "push") return false;
  const namespace = run.name === "Release" ? "tags" : "heads";
  try {
    const { data } = await github.rest.repos.getCommit({
      ...repo,
      ref: `refs/${namespace}/${run.head_branch}`,
      request: timeout(),
    });
    return data.sha === run.head_sha;
  } catch (error) {
    if (MISSING_REF_STATUSES.includes(error?.status)) return false;
    throw error;
  }
}

export async function rerunUnacquiredJobs({ github, context, core }) {
  const run = context.payload.workflow_run;
  const { repo } = context;
  if (!RECOVERABLE_WORKFLOWS.includes(run.name) || !FAILED_CONCLUSIONS.includes(run.conclusion)) {
    return "nothing-to-recover";
  }
  if (run.run_attempt >= MAX_ATTEMPTS) return "attempts-exhausted";

  const jobs = await github.paginate(
    github.rest.actions.listJobsForWorkflowRun,
    { ...repo, run_id: run.id, filter: "latest", per_page: 100 },
  );
  const unfinished = jobs.filter(({ conclusion }) => FAILED_CONCLUSIONS.includes(conclusion));
  const failed = unfinished.length === 1
    ? unfinished
    : unfinished.filter(({ name }) => name !== MERGE_READY_JOB);
  if (failed.length === 0 || !failed.every(jobNeverGotRunner)) return "real-result";

  const declared = await Promise.all(failed.map((job) => githubDeclaredUnacquired(github, repo, job)));
  if (!declared.every(Boolean)) return "real-result";
  if (!await stillCurrent(github, repo, run)) return "superseded";

  await github.rest.actions.reRunWorkflowFailedJobs({ ...repo, run_id: run.id });
  core.notice(
    `Requested machines again for ${failed.length} job(s) GitHub never started: ${failed.map(({ name }) => name).join(", ")}.`,
  );
  return "rerun";
}
