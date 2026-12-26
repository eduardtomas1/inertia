const LOOKUP_TIMEOUT_MS = 15_000;
const TITLE = "Nightly certification failed";
const MARKER = "<!-- inertia-nightly-lifecycle-certification -->";
const RUNNER_CAPACITY_MARKER = "<!-- inertia-nightly-runner-capacity -->";
const CONCLUSION = /^[a-z_]{1,32}$/u;
const FAILED_CONCLUSIONS = ["failure", "cancelled", "timed_out", "action_required"];
const ANNOTATED_CONCLUSIONS = ["failure", "timed_out"];
const MERGE_READY_JOB = "merge-ready";
const MAX_MERGE_READY_FAILURES = 64;
const MAX_ANNOTATED_JOBS = 20;
const MAX_TEST_FILES_PER_JOB = 10;
const TEST_FILE = /\btests\/[A-Za-z0-9_./-]{1,200}?\.(?:test|spec)\.tsx?\b/u;
// merge-ready's line for a required job whose `needs.<job>.result` was not
// success. GitHub reports a job that no runner ever acquired as `abandoned`.
const RUNNER_ATTRIBUTABLE_MERGE_READY_FAILURE =
  /^Required job [a-z0-9][a-z0-9-]{0,63}: (?:abandoned|cancelled)\.$/u;

/**
 * A job GitHub cancelled before any runner acquired it ("The job was not
 * acquired by Runner of type hosted even after multiple attempts"). It ran no
 * step, so it produced no evidence either way. Every condition must hold; a
 * job with a runner or a step is a real result.
 */
export function jobNeverGotRunner(job) {
  return job?.conclusion === "cancelled"
    && Array.isArray(job.steps) && job.steps.length === 0
    && !job.runner_id
    && (job.runner_name === null || job.runner_name === undefined || job.runner_name === "");
}

/**
 * merge-ready's failure lines, as its step output records them. Anything
 * missing or malformed is null, which never counts as runner starvation.
 */
export function parseMergeReadyFailures(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 16 * 1024) return null;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  return Array.isArray(parsed)
    && parsed.length <= MAX_MERGE_READY_FAILURES
    && parsed.every((line) => typeof line === "string" && line.length <= 512)
    ? parsed
    : null;
}

/**
 * Splits a failed nightly into genuine failure evidence and jobs that never
 * got a runner. The night is runner-starved only when every failed job but
 * merge-ready never got a runner and merge-ready failed for nothing but
 * required jobs that ended abandoned or cancelled. Otherwise it is a failure,
 * reported exactly as before, with the starved jobs listed apart.
 */
export function classifyNightlyJobs({ jobs, mergeReadyResult, mergeReadyFailures }) {
  const failed = (Array.isArray(jobs) ? jobs : []).filter((job) => FAILED_CONCLUSIONS.includes(job?.conclusion));
  const starved = failed.filter((job) => job.name !== MERGE_READY_JOB && jobNeverGotRunner(job));
  const genuine = failed.filter((job) => !starved.includes(job));
  const failureEvidence = genuine.flatMap((job) => {
    const steps = (Array.isArray(job.steps) ? job.steps : [])
      .filter((step) => ["failure", "cancelled", "timed_out"].includes(step?.conclusion))
      .map((step) => `${job.name}: ${step.name}`);
    return steps.length > 0 ? steps : [`${job.name}: ${job.conclusion}`];
  });
  const starvedJobs = starved.map((job) => String(job.name));
  const mergeReadyFailedOnStarvedJobs = mergeReadyResult === "failure"
    && Array.isArray(mergeReadyFailures)
    && mergeReadyFailures.length > 0
    && mergeReadyFailures.every((line) => RUNNER_ATTRIBUTABLE_MERGE_READY_FAILURE.test(line));
  const runnerStarved = starved.length > 0
    && genuine.every((job) => job.name === MERGE_READY_JOB)
    && mergeReadyFailedOnStarvedJobs;
  return { verdict: runnerStarved ? "runner-starved" : "failed", failureEvidence, starvedJobs };
}

export function failingTestFiles(annotations) {
  const files = new Set();
  for (const annotation of Array.isArray(annotations) ? annotations : []) {
    if (annotation?.annotation_level !== "failure") continue;
    const file = [annotation.title, annotation.path]
      .map((value) => (typeof value === "string" ? TEST_FILE.exec(value.replaceAll("\\", "/"))?.[0] : undefined))
      .find((named) => named !== undefined);
    if (file) files.add(file);
  }
  return [...files].sort().slice(0, MAX_TEST_FILES_PER_JOB);
}

async function bounded(request, timeoutMs, timeoutMessage) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      request(controller.signal),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function failingTestLines({ github, context, jobs, timeoutMs }) {
  const failed = jobs
    .filter((job) => ANNOTATED_CONCLUSIONS.includes(job?.conclusion) && job.name !== MERGE_READY_JOB
      && Number.isSafeInteger(job.id))
    .slice(0, MAX_ANNOTATED_JOBS);
  const lines = await Promise.all(failed.map(async (job) => {
    try {
      const response = await bounded(
        (signal) => github.rest.checks.listAnnotations({
          ...context.repo,
          check_run_id: job.id,
          per_page: 100,
          request: { signal },
        }),
        timeoutMs,
        "The job annotation lookup timed out.",
      );
      return failingTestFiles(response?.data).map((file) => `${job.name}: ${file}`);
    } catch {
      return [];
    }
  }));
  return lines.flat();
}

function starvedJobSection(starvedJobs) {
  return [
    "### Jobs that never got a GitHub runner",
    "GitHub cancelled these jobs before any hosted runner acquired them, so they ran",
    "no step and produced no evidence. They are not counted as failed invariants.",
    ...starvedJobs.map((name) => `- ${name}`),
  ];
}

function runUrl(context) {
  return `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`;
}

async function trackedIssue(github, context) {
  const issues = await github.paginate(github.rest.issues.listForRepo, {
    ...context.repo,
    creator: "github-actions[bot]",
    state: "all",
    per_page: 100,
  });
  return issues.find((issue) =>
    !issue.pull_request && issue.user?.login === "github-actions[bot]" && issue.body?.includes(MARKER)
  );
}

export async function previousNightlyConclusion({
  github, context, workflowId, timeoutMs = LOOKUP_TIMEOUT_MS,
}) {
  try {
    const response = await bounded(
      (signal) => github.rest.actions.listWorkflowRuns({
        ...context.repo,
        workflow_id: workflowId,
        event: "schedule",
        status: "completed",
        per_page: 20,
        request: { signal },
      }),
      timeoutMs,
      "The previous nightly lookup timed out.",
    );
    const runs = Array.isArray(response?.data?.workflow_runs) ? response.data.workflow_runs : [];
    const previous = runs
      .filter((run) => Number.isSafeInteger(run?.run_number)
        && run.run_number < context.runNumber && run.id !== context.runId)
      .reduce((latest, run) => (latest === null || run.run_number > latest.run_number ? run : latest), null);
    return typeof previous?.conclusion === "string" && CONCLUSION.test(previous.conclusion)
      ? previous.conclusion
      : null;
  } catch {
    return null;
  }
}

async function reportGreenNightly({ github, context, workflowId, timeoutMs }) {
  const existing = await trackedIssue(github, context);
  if (existing?.state !== "open") return "none";
  const previous = await previousNightlyConclusion({ github, context, workflowId, timeoutMs });
  const close = previous === "success";
  await github.rest.issues.createComment({
    ...context.repo,
    issue_number: existing.number,
    body: [
      "The scheduled six-target nightly certification passed.",
      "",
      `- Exact SHA: \`${context.sha}\``,
      `- [Runner logs and retained artifacts](${runUrl(context)})`,
      "",
      close
        ? "The previous scheduled nightly also passed, so this issue is closed."
        : previous === null
          ? "The previous scheduled nightly could not be read, so this issue stays open."
          : `The previous scheduled nightly concluded \`${previous}\`, so this issue stays open until two consecutive nightlies pass.`,
    ].join("\n"),
  });
  if (!close) return "commented";
  await github.rest.issues.update({
    ...context.repo,
    issue_number: existing.number,
    state: "closed",
    state_reason: "completed",
  });
  return "closed";
}

function runnerCapacityBody(context, starvedJobs, footer) {
  return [
    RUNNER_CAPACITY_MARKER,
    "The scheduled nightly produced no certification verdict because GitHub did not",
    "provide hosted runners for some jobs. Every job that ran passed; merge-ready",
    "failed only because the jobs below have no result.",
    "",
    `- Exact SHA: \`${context.sha}\``,
    `- [Runner logs and retained artifacts](${runUrl(context)})`,
    "",
    ...starvedJobSection(starvedJobs),
    "",
    ...footer,
  ].join("\n");
}

/**
 * One starved night after a green one is only a warning. A starved night that
 * follows another non-green (or unreadable) nightly is escalated: the jobs it
 * skipped have now gone uncertified at least twice, so the tracked issue is
 * opened or reopened instead of letting starvation hide for weeks.
 */
async function reportRunnerStarvedNightly({ github, context, core, starvedJobs, workflowId, timeoutMs }) {
  core?.warning?.(
    `The nightly produced no certification verdict: ${starvedJobs.length} job(s) never got a GitHub-hosted runner (${starvedJobs.join(", ")}).`,
  );
  const existing = await trackedIssue(github, context);
  if (existing?.state === "open") {
    await github.rest.issues.createComment({
      ...context.repo,
      issue_number: existing.number,
      body: runnerCapacityBody(context, starvedJobs, [
        "This is GitHub runner capacity, not a certification failure, so it is not counted",
        "as an occurrence. The issue stays open until two consecutive nightlies pass.",
      ]),
    });
    return "runner-starved-commented";
  }
  const previous = await previousNightlyConclusion({ github, context, workflowId, timeoutMs });
  if (previous === "success") return "runner-starved-ignored";
  const escalation = [
    previous === null
      ? "The previous scheduled nightly could not be read, so these jobs may have gone"
      : `The previous scheduled nightly also concluded \`${previous}\`, so these jobs have gone`,
    previous === null
      ? "uncertified for more than one night. This issue is open until two consecutive nightlies pass."
      : "uncertified for at least two nights. This issue is open until two consecutive nightlies pass.",
  ];
  if (!existing) {
    await github.rest.issues.create({
      ...context.repo,
      title: TITLE,
      body: `${MARKER}\n${runnerCapacityBody(context, starvedJobs, escalation)}`,
    });
    return "runner-starved-created";
  }
  await github.rest.issues.update({ ...context.repo, issue_number: existing.number, state: "open" });
  await github.rest.issues.createComment({
    ...context.repo,
    issue_number: existing.number,
    body: runnerCapacityBody(context, starvedJobs, escalation),
  });
  return "runner-starved-reopened";
}

async function reportFailedNightly({
  github, context, core, mergeReadyResult, mergeReadyFailures, workflowId, timeoutMs,
}) {
  const jobs = await github.paginate(
    github.rest.actions.listJobsForWorkflowRun,
    { ...context.repo, run_id: context.runId, filter: "latest", per_page: 100 },
  );
  const { verdict, failureEvidence, starvedJobs } = classifyNightlyJobs({
    jobs,
    mergeReadyResult,
    mergeReadyFailures: parseMergeReadyFailures(mergeReadyFailures),
  });
  if (verdict === "runner-starved") {
    return reportRunnerStarvedNightly({ github, context, core, starvedJobs, workflowId, timeoutMs });
  }
  const failingTests = await failingTestLines({ github, context, jobs, timeoutMs });
  const existing = await trackedIssue(github, context);
  const priorComments = existing
    ? await github.paginate(github.rest.issues.listComments, {
        ...context.repo,
        issue_number: existing.number,
        per_page: 100,
      })
    : [];
  // An issue opened for runner starvation is not itself a failed certification.
  const openedByFailure = existing ? !existing.body?.includes(RUNNER_CAPACITY_MARKER) : false;
  const priorOccurrences = existing
    ? (openedByFailure ? 1 : 0) + priorComments.filter((comment) => comment.body?.includes(MARKER)).length
    : 0;
  const manifestUrl = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/blob/${context.sha}/package.json`;
  const body = [
    MARKER,
    "The scheduled six-target nightly certification did not complete cleanly.",
    "",
    `- Exact SHA: \`${context.sha}\``,
    `- Prior occurrences tracked here: ${priorOccurrences}`,
    `- [Runner logs and retained artifacts](${runUrl(context)})`,
    `- [Provider dependency versions bound to this SHA](${manifestUrl})`,
    "",
    "### Failing invariant / platform evidence",
    ...(failureEvidence.length > 0
      ? failureEvidence.map((value) => `- ${value}`)
      : ["- The workflow stopped before bounded job evidence was available."]),
    ...(failingTests.length > 0
      ? [
          "",
          "### Failing test files",
          "Named by the failed jobs' test annotations. No test output is copied here.",
          ...failingTests.map((value) => `- ${value}`),
        ]
      : []),
    ...(starvedJobs.length > 0 ? ["", ...starvedJobSection(starvedJobs)] : []),
    "",
    "Provider/version is only applicable when named by a failed provider step; exact",
    "locked versions remain bound to the linked SHA. This issue contains no runner",
    "output, prompts, runner paths, provider payloads, environment values, or credentials.",
  ].join("\n");
  if (!existing) {
    await github.rest.issues.create({ ...context.repo, title: TITLE, body });
    return "created";
  }
  const reopened = existing.state !== "open";
  if (reopened) {
    await github.rest.issues.update({
      ...context.repo,
      issue_number: existing.number,
      state: "open",
    });
  }
  await github.rest.issues.createComment({
    ...context.repo,
    issue_number: existing.number,
    body,
  });
  return reopened ? "reopened" : "commented";
}

export async function reportNightly({
  github, context, core, mergeReadyResult, mergeReadyFailures, workflowId,
  timeoutMs = LOOKUP_TIMEOUT_MS,
}) {
  if (mergeReadyResult === "cancelled") return "ignored-cancelled";
  return mergeReadyResult === "success"
    ? reportGreenNightly({ github, context, workflowId, timeoutMs })
    : reportFailedNightly({
      github, context, core, mergeReadyResult, mergeReadyFailures, workflowId, timeoutMs,
    });
}
