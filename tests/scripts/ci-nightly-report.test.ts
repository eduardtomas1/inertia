import { describe, expect, it, vi } from "vitest";
import {
  classifyNightlyJobs,
  failingTestFiles,
  parseMergeReadyFailures,
  previousNightlyConclusion,
  reportNightly,
  type NightlyReportContext,
  type NightlyReportGitHub,
} from "../../scripts/ci/nightly-report.mjs";
import { jobNeverGotRunner } from "../../scripts/ci/runner-acquisition.mjs";

const MARKER = "<!-- inertia-nightly-lifecycle-certification -->";
const context: NightlyReportContext = {
  repo: { owner: "eduardtomas1", repo: "inertia" },
  runId: 900,
  runNumber: 50,
  sha: "a".repeat(40),
  serverUrl: "https://github.com",
};

type Run = { id: number; run_number: number; conclusion: string | null };

function fakeGitHub({
  issueState = "open",
  runs = [] as Run[],
  listWorkflowRuns,
  jobs = [] as unknown[],
  issueBody = `${MARKER}\nfailed`,
  listAnnotations,
}: {
  issueState?: "open" | "closed" | null;
  issueBody?: string;
  runs?: Run[];
  listWorkflowRuns?: (parameters: Record<string, unknown>) => Promise<unknown>;
  jobs?: unknown[];
  listAnnotations?: (parameters: Record<string, unknown>) => Promise<unknown>;
} = {}) {
  const issue = issueState === null ? null
    : { number: 272, state: issueState, user: { login: "github-actions[bot]" }, body: issueBody };
  const rest = {
    actions: {
      listJobsForWorkflowRun: vi.fn(async () => ({ data: { jobs } })),
      listWorkflowRuns: vi.fn(listWorkflowRuns ?? (async () => ({ data: { workflow_runs: runs } }))),
    },
    checks: {
      listAnnotations: vi.fn(listAnnotations ?? (async () => ({ data: [] }))),
    },
    issues: {
      listForRepo: vi.fn(async () => ({ data: [] })),
      listComments: vi.fn(async () => ({ data: [] })),
      create: vi.fn(async () => ({ data: {} })),
      createComment: vi.fn(async () => ({ data: {} })),
      update: vi.fn(async () => ({ data: {} })),
    },
  };
  const paginate = vi.fn(async (method: unknown) => {
    if (method === rest.issues.listForRepo) {
      return [{ number: 1, state: "open", user: { login: "someone" }, body: MARKER }, ...(issue ? [issue] : [])];
    }
    if (method === rest.actions.listJobsForWorkflowRun) return jobs;
    return [];
  });
  const github: NightlyReportGitHub = { paginate, rest };
  return { github, rest, paginate };
}

function commentBody(rest: ReturnType<typeof fakeGitHub>["rest"]): string {
  const [parameters] = rest.issues.createComment.mock.calls[0] as unknown as [{ body: string }];
  return parameters.body;
}

it("closes the tracked issue only when the previous scheduled nightly also passed and filters issues by creator", async () => {
  const { github, rest, paginate } = fakeGitHub({ runs: [
    { id: 880, run_number: 48, conclusion: "failure" },
    { id: 890, run_number: 49, conclusion: "success" },
  ] });
  expect(await reportNightly({ github, context, mergeReadyResult: "success", workflowId: "ci.yml" }))
    .toBe("closed");
  expect(paginate).toHaveBeenCalledWith(rest.issues.listForRepo, expect.objectContaining({
    owner: "eduardtomas1",
    repo: "inertia",
    creator: "github-actions[bot]",
    state: "all",
    per_page: 100,
  }));
  expect(rest.actions.listWorkflowRuns).toHaveBeenCalledWith(expect.objectContaining({
    owner: "eduardtomas1", repo: "inertia", workflow_id: "ci.yml",
    event: "schedule", status: "completed", per_page: 20,
  }));
  expect(commentBody(rest)).toContain("previous scheduled nightly also passed");
  expect(rest.issues.update).toHaveBeenCalledWith(expect.objectContaining({
    issue_number: 272, state: "closed", state_reason: "completed",
  }));
});

it("only comments on a single green night after a failed nightly", async () => {
  const { github, rest } = fakeGitHub({ runs: [
    { id: 890, run_number: 49, conclusion: "failure" },
    { id: 880, run_number: 48, conclusion: "success" },
  ] });
  expect(await reportNightly({ github, context, mergeReadyResult: "success", workflowId: "ci.yml" }))
    .toBe("commented");
  expect(commentBody(rest)).toContain("concluded `failure`, so this issue stays open until two consecutive nightlies pass");
  expect(rest.issues.update).not.toHaveBeenCalled();
});

it("ignores the current and later runs when choosing the previous nightly", async () => {
  const { github } = fakeGitHub({ runs: [
    { id: 900, run_number: 50, conclusion: "success" },
    { id: 910, run_number: 51, conclusion: "success" },
    { id: 870, run_number: 47, conclusion: "success" },
    { id: 885, run_number: 48, conclusion: "cancelled" },
  ] });
  expect(await previousNightlyConclusion({ github, context, workflowId: "ci.yml" })).toBe("cancelled");
});

it.each([
  ["the lookup fails", async () => { throw new Error("HTTP 502"); }],
  ["no earlier nightly is listed", async () => ({ data: { workflow_runs: [] } })],
  ["the response is malformed", async () => ({ data: { workflow_runs: "unexpected" } })],
  ["the conclusion is not a GitHub conclusion", async () => ({
    data: { workflow_runs: [{ id: 890, run_number: 49, conclusion: "success\n- injected" }] },
  })],
])("fails open to a comment when %s", async (_label, listWorkflowRuns) => {
  const { github, rest } = fakeGitHub({ listWorkflowRuns });
  expect(await reportNightly({ github, context, mergeReadyResult: "success", workflowId: "ci.yml" }))
    .toBe("commented");
  expect(commentBody(rest)).toContain("previous scheduled nightly could not be read");
  expect(rest.issues.update).not.toHaveBeenCalled();
});

it("bounds the previous nightly lookup and aborts the request on timeout", async () => {
  let signal: AbortSignal | undefined;
  const { github, rest } = fakeGitHub({
    listWorkflowRuns: (parameters) => {
      signal = (parameters.request as { signal: AbortSignal }).signal;
      return new Promise(() => {});
    },
  });
  expect(await reportNightly({
    github, context, mergeReadyResult: "success", workflowId: "ci.yml", timeoutMs: 5,
  })).toBe("commented");
  expect(signal?.aborted).toBe(true);
  expect(rest.issues.update).not.toHaveBeenCalled();
});

it.each([["closed" as const], [null]])("does nothing on a green night when the tracked issue is %s", async (issueState) => {
  const { github, rest } = fakeGitHub({ issueState, runs: [{ id: 890, run_number: 49, conclusion: "success" }] });
  expect(await reportNightly({ github, context, mergeReadyResult: "success", workflowId: "ci.yml" }))
    .toBe("none");
  expect(rest.actions.listWorkflowRuns).not.toHaveBeenCalled();
  expect(rest.issues.createComment).not.toHaveBeenCalled();
  expect(rest.issues.update).not.toHaveBeenCalled();
});

it("ignores cancelled nightly runs without opening, reopening, or commenting on any issue (M3)", async () => {
  const { github, rest, paginate } = fakeGitHub({ issueState: null });
  expect(await reportNightly({ github, context, mergeReadyResult: "cancelled", workflowId: "ci.yml" }))
    .toBe("ignored-cancelled");
  expect(paginate).not.toHaveBeenCalled();
  expect(rest.issues.create).not.toHaveBeenCalled();
  expect(rest.issues.createComment).not.toHaveBeenCalled();
  expect(rest.issues.update).not.toHaveBeenCalled();
});

it("reopens and comments on the tracked issue when the nightly fails", async () => {
  const { github, rest, paginate } = fakeGitHub({
    issueState: "closed",
    jobs: [{ name: "macOS x64 unit tests (1/2)", conclusion: "failure",
      steps: [{ name: "Run macOS x64 unit-test shard", conclusion: "failure" }] }],
  });
  expect(await reportNightly({ github, context, mergeReadyResult: "failure", workflowId: "ci.yml" }))
    .toBe("reopened");
  expect(paginate).toHaveBeenCalledWith(rest.issues.listForRepo, expect.objectContaining({
    creator: "github-actions[bot]",
  }));
  expect(rest.issues.update).toHaveBeenCalledWith(expect.objectContaining({ issue_number: 272, state: "open" }));
  expect(commentBody(rest)).toContain("- macOS x64 unit tests (1/2): Run macOS x64 unit-test shard");
  expect(rest.actions.listWorkflowRuns).not.toHaveBeenCalled();
});

it("opens the tracked issue on the first failed nightly", async () => {
  const { github, rest } = fakeGitHub({ issueState: null });
  expect(await reportNightly({ github, context, mergeReadyResult: "failure", workflowId: "ci.yml" }))
    .toBe("created");
  expect(rest.issues.create).toHaveBeenCalledWith(expect.objectContaining({ title: "Nightly certification failed" }));
});

// Job shapes as `GET /actions/runs/{id}/jobs?filter=latest` returns them. The
// starved shape is run 48616517812 (v0.0.92): GitHub cancelled the macOS arm64
// jobs with "The job was not acquired by Runner of type hosted even after
// multiple attempts", and merge-ready reported their needs as `abandoned`.
function starvedJob(name: string) {
  return { name, conclusion: "cancelled", runner_id: 0, runner_name: "", steps: [] };
}
function passedJob(name: string) {
  return { name, conclusion: "success", runner_id: 1000055286, runner_name: "GitHub Actions 1000055286",
    steps: [{ name: "Set up job", conclusion: "success" }] };
}
const mergeReadyJob = {
  name: "merge-ready", conclusion: "failure", runner_id: 1000055300, runner_name: "GitHub Actions 1000055300",
  steps: [
    { name: "Set up job", conclusion: "success" },
    { name: "Require complete exact-candidate evidence", conclusion: "failure" },
  ],
};
const reporterJob = { name: "Report nightly certification", conclusion: null, runner_id: 1000055301,
  runner_name: "GitHub Actions 1000055301", steps: [] };
const starvedNight = [
  passedJob("Quality gate"),
  starvedJob("macOS arm64 unit tests (1/2)"),
  starvedJob("macOS arm64 unit tests (2/2)"),
  passedJob("macOS arm64 Electron (display-sensitive)"),
  starvedJob("macOS arm64 Electron (isolated 1/2)"),
  starvedJob("macOS arm64 Electron (isolated 2/2)"),
  { name: "Linux core and portable conformance", conclusion: "skipped", runner_id: 0, runner_name: "", steps: [] },
  mergeReadyJob,
  reporterJob,
];
const starvedMergeReadyFailures = JSON.stringify([
  "Required job electron: abandoned.",
  "Required job macos-arm64-unit: abandoned.",
]);
const genuineFailure = {
  name: "Linux x64", conclusion: "failure", runner_id: 1000055113, runner_name: "GitHub Actions 1000055113",
  steps: [
    { name: "Set up job", conclusion: "success" },
    { name: "Audit all dependencies, including the shipped Electron runtime", conclusion: "failure" },
  ],
};

describe("runner starvation classification", () => {
  it("recognises only a cancelled job with no steps and no runner as never having had a runner", () => {
    expect(jobNeverGotRunner(starvedJob("a"))).toBe(true);
    expect(jobNeverGotRunner({ ...starvedJob("a"), runner_id: null, runner_name: null })).toBe(true);
    expect(jobNeverGotRunner({ ...starvedJob("a"), conclusion: "failure" })).toBe(false);
    expect(jobNeverGotRunner({ ...starvedJob("a"), conclusion: "timed_out" })).toBe(false);
    expect(jobNeverGotRunner({ ...starvedJob("a"), steps: [{ name: "Set up job", conclusion: "cancelled" }] }))
      .toBe(false);
    expect(jobNeverGotRunner({ ...starvedJob("a"), steps: undefined })).toBe(false);
    expect(jobNeverGotRunner({ ...starvedJob("a"), runner_id: 1000055286 })).toBe(false);
    expect(jobNeverGotRunner({ ...starvedJob("a"), runner_name: "GitHub Actions 1000055286" })).toBe(false);
    expect(jobNeverGotRunner(null)).toBe(false);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["not JSON", "Required job electron: abandoned."],
    ["not an array", JSON.stringify({ failures: [] })],
    ["not strings", JSON.stringify([1])],
    ["oversized", JSON.stringify(Array.from({ length: 65 }, () => "Required job test: abandoned."))],
  ])("treats %s merge-ready failures as unknown", (_label, value) => {
    expect(parseMergeReadyFailures(value)).toBeNull();
  });

  it("classifies a night whose only failures are runner starvation", () => {
    expect(classifyNightlyJobs({
      jobs: starvedNight,
      mergeReadyResult: "failure",
      mergeReadyFailures: parseMergeReadyFailures(starvedMergeReadyFailures),
    })).toEqual({
      verdict: "runner-starved",
      failureEvidence: ["merge-ready: Require complete exact-candidate evidence"],
      starvedJobs: [
        "macOS arm64 unit tests (1/2)",
        "macOS arm64 unit tests (2/2)",
        "macOS arm64 Electron (isolated 1/2)",
        "macOS arm64 Electron (isolated 2/2)",
      ],
    });
  });

  it("keeps a genuine failure a failure and lists the starved jobs apart (mixed night)", () => {
    const classification = classifyNightlyJobs({
      jobs: [...starvedNight, genuineFailure],
      mergeReadyResult: "failure",
      mergeReadyFailures: ["Required job test: failure.", "Required job macos-arm64-unit: abandoned."],
    });
    expect(classification.verdict).toBe("failed");
    expect(classification.failureEvidence).toEqual([
      "merge-ready: Require complete exact-candidate evidence",
      "Linux x64: Audit all dependencies, including the shipped Electron runtime",
    ]);
    expect(classification.starvedJobs).toHaveLength(4);
  });

  it("keeps a failed matrix leg a failure even when GitHub aggregates its needs result as abandoned", () => {
    // Run 45407998696: one macOS arm64 Electron leg failed while others starved,
    // and merge-ready still saw `electron: abandoned`.
    const failedLeg = { ...genuineFailure, name: "macOS arm64 Electron (isolated 2/2)",
      steps: [{ name: "Run isolated Electron end-to-end tests", conclusion: "failure" }] };
    expect(classifyNightlyJobs({
      jobs: [starvedJob("macOS arm64 Electron (display-sensitive)"), failedLeg, mergeReadyJob],
      mergeReadyResult: "failure",
      mergeReadyFailures: ["Required job electron: abandoned."],
    }).verdict).toBe("failed");
  });

  it.each([
    ["merge-ready also failed a structural check", ["Required job electron: abandoned.", "Plan event does not match the workflow context."]],
    ["a required job was skipped", ["Required job electron: abandoned.", "Required job test: skipped."]],
    ["merge-ready recorded no failure lines", []],
    ["merge-ready failure lines are unavailable", null],
  ])("does not call starvation when %s", (_label, mergeReadyFailures) => {
    expect(classifyNightlyJobs({ jobs: starvedNight, mergeReadyResult: "failure", mergeReadyFailures }).verdict)
      .toBe("failed");
  });

  it("does not call starvation without a starved job", () => {
    expect(classifyNightlyJobs({
      jobs: [passedJob("Quality gate"), mergeReadyJob],
      mergeReadyResult: "failure",
      mergeReadyFailures: ["Required job test: cancelled."],
    }).verdict).toBe("failed");
  });

  it("does not call starvation when merge-ready did not fail", () => {
    expect(classifyNightlyJobs({
      jobs: starvedNight.filter((job) => job !== mergeReadyJob),
      mergeReadyResult: "skipped",
      mergeReadyFailures: parseMergeReadyFailures(starvedMergeReadyFailures),
    }).verdict).toBe("failed");
  });
});

describe("reporting a runner-starved nightly", () => {
  it("comments on the open issue without counting an occurrence and warns on the run", async () => {
    const { github, rest } = fakeGitHub({ issueState: "open", jobs: starvedNight });
    const core = { warning: vi.fn() };
    expect(await reportNightly({
      github, context, core, mergeReadyResult: "failure",
      mergeReadyFailures: starvedMergeReadyFailures, workflowId: "ci.yml",
    })).toBe("runner-starved-commented");
    const body = commentBody(rest);
    expect(body).not.toContain(MARKER);
    expect(body).toContain("<!-- inertia-nightly-runner-capacity -->");
    expect(body).toContain("no certification verdict");
    expect(body).toContain("### Jobs that never got a GitHub runner");
    expect(body).toContain("- macOS arm64 unit tests (1/2)");
    expect(body).not.toContain("Failing invariant");
    expect(rest.issues.create).not.toHaveBeenCalled();
    expect(rest.issues.update).not.toHaveBeenCalled();
    expect(rest.issues.listComments).not.toHaveBeenCalled();
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining("4 job(s) never got a GitHub-hosted runner"));
  });

  it.each([["closed" as const], [null]])(
    "neither opens nor reopens the issue (%s) for one starved night after a passing nightly",
    async (issueState) => {
      const { github, rest } = fakeGitHub({
        issueState, jobs: starvedNight, runs: [{ id: 899, run_number: 49, conclusion: "success" }],
      });
      expect(await reportNightly({
        github, context, mergeReadyResult: "failure",
        mergeReadyFailures: starvedMergeReadyFailures, workflowId: "ci.yml",
      })).toBe("runner-starved-ignored");
      expect(rest.issues.create).not.toHaveBeenCalled();
      expect(rest.issues.update).not.toHaveBeenCalled();
      expect(rest.issues.createComment).not.toHaveBeenCalled();
    },
  );

  it.each([["failure"], ["cancelled"]])(
    "reopens the closed issue when the previous nightly concluded %s (starved again)",
    async (previous) => {
      const { github, rest } = fakeGitHub({
        issueState: "closed", jobs: starvedNight, runs: [{ id: 899, run_number: 49, conclusion: previous }],
      });
      expect(await reportNightly({
        github, context, mergeReadyResult: "failure",
        mergeReadyFailures: starvedMergeReadyFailures, workflowId: "ci.yml",
      })).toBe("runner-starved-reopened");
      expect(rest.issues.update).toHaveBeenCalledWith(expect.objectContaining({ issue_number: 272, state: "open" }));
      const body = commentBody(rest);
      expect(body).not.toContain(MARKER);
      expect(body).toContain("<!-- inertia-nightly-runner-capacity -->");
      expect(body).toContain(`The previous scheduled nightly also concluded \`${previous}\``);
      expect(body).toContain("- macOS arm64 unit tests (1/2)");
      expect(body).not.toContain("Failing invariant");
      expect(rest.issues.create).not.toHaveBeenCalled();
    },
  );

  it("opens a tracked issue when none exists and the previous nightly did not pass", async () => {
    const { github, rest } = fakeGitHub({
      issueState: null, jobs: starvedNight, runs: [{ id: 899, run_number: 49, conclusion: "failure" }],
    });
    expect(await reportNightly({
      github, context, mergeReadyResult: "failure",
      mergeReadyFailures: starvedMergeReadyFailures, workflowId: "ci.yml",
    })).toBe("runner-starved-created");
    expect(rest.issues.create).toHaveBeenCalledTimes(1);
    const created = (rest.issues.create.mock.calls[0] as unknown as [{ body: string; title: string }])[0];
    // The issue body carries the tracking marker so later nights find it.
    expect(created.body.startsWith(`${MARKER}\n<!-- inertia-nightly-runner-capacity -->`)).toBe(true);
    expect(created.body).toContain("### Jobs that never got a GitHub runner");
    expect(created.body).not.toContain("Failing invariant");
    expect(rest.issues.update).not.toHaveBeenCalled();
    expect(rest.issues.createComment).not.toHaveBeenCalled();
  });

  it("escalates when the previous nightly cannot be read", async () => {
    const { github, rest } = fakeGitHub({
      issueState: "closed",
      jobs: starvedNight,
      listWorkflowRuns: async () => { throw new Error("api down"); },
    });
    expect(await reportNightly({
      github, context, mergeReadyResult: "failure",
      mergeReadyFailures: starvedMergeReadyFailures, workflowId: "ci.yml",
    })).toBe("runner-starved-reopened");
    expect(commentBody(rest)).toContain("The previous scheduled nightly could not be read");
  });

  it("reports a mixed night as a failure, exactly as before, with the starved jobs in their own section", async () => {
    const { github, rest } = fakeGitHub({ issueState: "closed", jobs: [...starvedNight, genuineFailure] });
    expect(await reportNightly({
      github, context, mergeReadyResult: "failure",
      mergeReadyFailures: JSON.stringify(["Required job test: failure.", "Required job electron: abandoned."]),
      workflowId: "ci.yml",
    })).toBe("reopened");
    const body = commentBody(rest);
    expect(body).toContain(MARKER);
    const invariants = body.slice(
      body.indexOf("### Failing invariant / platform evidence"),
      body.indexOf("### Jobs that never got a GitHub runner"),
    );
    expect(invariants).toContain("- Linux x64: Audit all dependencies, including the shipped Electron runtime");
    expect(invariants).toContain("- merge-ready: Require complete exact-candidate evidence");
    expect(invariants).not.toContain("macOS arm64 unit tests");
    expect(body).toContain("- macOS arm64 Electron (isolated 2/2)");
  });

  it.each([
    ["a failed certification", `${MARKER}\nfailed`, 1],
    ["runner starvation", `${MARKER}\n<!-- inertia-nightly-runner-capacity -->\nno runners`, 0],
  ])("counts the issue itself as an occurrence only when %s opened it", async (_label, issueBody, occurrences) => {
    const { github, rest } = fakeGitHub({ issueState: "open", issueBody, jobs: [genuineFailure, mergeReadyJob] });
    expect(await reportNightly({
      github, context, mergeReadyResult: "failure",
      mergeReadyFailures: JSON.stringify(["Required job test: failure."]), workflowId: "ci.yml",
    })).toBe("commented");
    expect(commentBody(rest)).toContain(`- Prior occurrences tracked here: ${occurrences}`);
  });

  it("keeps the failure report unchanged when no job was starved", async () => {
    const { github, rest } = fakeGitHub({ issueState: "open", jobs: [genuineFailure, mergeReadyJob] });
    expect(await reportNightly({
      github, context, mergeReadyResult: "failure",
      mergeReadyFailures: JSON.stringify(["Required job test: failure."]), workflowId: "ci.yml",
    })).toBe("commented");
    const body = commentBody(rest);
    expect(body).not.toContain("never got a GitHub runner");
    expect(body).toContain([
      "### Failing invariant / platform evidence",
      "- Linux x64: Audit all dependencies, including the shipped Electron runtime",
      "- merge-ready: Require complete exact-candidate evidence",
      "",
      "Provider/version is only applicable when named by a failed provider step; exact",
    ].join("\n"));
  });
});

const exitCodeAnnotation = {
  annotation_level: "failure", path: ".github", start_line: 4794, title: "",
  message: "Process completed with exit code 1.",
};
const vitestAnnotation = {
  annotation_level: "failure", path: "tests/server/database-recovery-bundle.test.ts", start_line: 356,
  title: "[node] tests/server/database-recovery-bundle.test.ts > portable recovery bundles > refuses corrupted hash",
  message: "TestTimeoutError: Test timed out in 15000ms.",
};
const playwrightAnnotation = {
  annotation_level: "failure", path: "tests/e2e/support/electron-app.ts", start_line: 784,
  title: "[display-sensitive] › tests/e2e/quiet-ledger.spec.ts:56:1 › presents the Quiet Ledger states",
  message: "Test timeout of 45000ms exceeded.",
};

describe("failing test files", () => {
  it("names each failing test file once from the annotation title, then from its path", () => {
    expect(failingTestFiles([
      exitCodeAnnotation,
      vitestAnnotation,
      { ...vitestAnnotation, start_line: 400 },
      playwrightAnnotation,
      { annotation_level: "failure", path: "tests\\renderer\\chat-details-card.dom.test.tsx", title: "" },
    ])).toEqual([
      "tests/e2e/quiet-ledger.spec.ts",
      "tests/renderer/chat-details-card.dom.test.tsx",
      "tests/server/database-recovery-bundle.test.ts",
    ]);
  });

  it("ignores warnings, source files and anything that is not a repository test file", () => {
    expect(failingTestFiles([
      { ...vitestAnnotation, annotation_level: "warning" },
      { annotation_level: "failure", path: "src/server/database.ts", title: "TypeError" },
      { annotation_level: "failure", path: "/Users/runner/secret.txt", title: "[x](https://example.test) @someone" },
      { annotation_level: "failure", path: 7, title: null },
      null,
    ])).toEqual([]);
    expect(failingTestFiles("tests/server/database.test.ts")).toEqual([]);
  });

  it("copies only the file name out of an annotation that also carries other text", () => {
    expect(failingTestFiles([{
      annotation_level: "failure",
      path: ".github",
      title: "@someone [node] tests/server/agent-thread-manager.test.ts > <img src=x> > does not charge",
    }])).toEqual(["tests/server/agent-thread-manager.test.ts"]);
  });

  it("bounds the files named for one job", () => {
    const annotations = Array.from({ length: 30 }, (_, index) => ({
      annotation_level: "failure", path: `tests/server/file-${String(index).padStart(2, "0")}.test.ts`,
    }));
    expect(failingTestFiles(annotations)).toHaveLength(10);
  });
});

describe("naming failing test files on a failed nightly", () => {
  const unitJob = { id: 155050749683, name: "macOS x64 unit tests (1/2)", conclusion: "failure",
    runner_id: 1000055113, runner_name: "GitHub Actions 1000055113",
    steps: [{ name: "Run macOS x64 unit-test shard", conclusion: "failure" }] };
  const electronJob = { id: 153505351345, name: "macOS x64 Electron (display-sensitive)", conclusion: "failure",
    runner_id: 1000055114, runner_name: "GitHub Actions 1000055114",
    steps: [{ name: "Run display-sensitive Electron end-to-end tests", conclusion: "failure" }] };
  const mergeReadyWithId = { ...mergeReadyJob, id: 155086774558 };

  it("lists the test files the failed jobs annotated, between the failing steps and the starved jobs", async () => {
    const listAnnotations = vi.fn(async (parameters: Record<string, unknown>) => ({
      data: parameters.check_run_id === unitJob.id
        ? [exitCodeAnnotation, vitestAnnotation]
        : [exitCodeAnnotation, playwrightAnnotation],
    }));
    const { github, rest } = fakeGitHub({
      issueState: "open",
      jobs: [{ ...passedJob("Quality gate"), id: 1 }, unitJob, electronJob, ...starvedNight.slice(1, 3), mergeReadyWithId],
      listAnnotations,
    });
    expect(await reportNightly({
      github, context, mergeReadyResult: "failure",
      mergeReadyFailures: JSON.stringify(["Required job macos-x64-unit: failure."]), workflowId: "ci.yml",
    })).toBe("commented");
    expect(listAnnotations.mock.calls.map(([parameters]) => parameters.check_run_id))
      .toEqual([unitJob.id, electronJob.id]);
    expect(listAnnotations).toHaveBeenCalledWith(expect.objectContaining({
      owner: "eduardtomas1", repo: "inertia", per_page: 100,
    }));
    const body = commentBody(rest);
    expect(body).toContain([
      "- merge-ready: Require complete exact-candidate evidence",
      "",
      "### Failing test files",
      "Named by the failed jobs' test annotations. No test output is copied here.",
      "- macOS x64 unit tests (1/2): tests/server/database-recovery-bundle.test.ts",
      "- macOS x64 Electron (display-sensitive): tests/e2e/quiet-ledger.spec.ts",
      "",
      "### Jobs that never got a GitHub runner",
    ].join("\n"));
    expect(body).not.toContain("TestTimeoutError");
    expect(body).not.toContain("refuses corrupted hash");
  });

  it("reads the annotations a job wrote before it timed out, and none from a cancelled job", async () => {
    const timedOutJob = { ...unitJob, conclusion: "timed_out",
      steps: [{ name: "Run macOS x64 unit-test shard", conclusion: "cancelled" }] };
    const cancelledJob = { ...electronJob, conclusion: "cancelled" };
    const listAnnotations = vi.fn(async (parameters: Record<string, unknown>) => ({
      data: parameters.check_run_id === unitJob.id ? [exitCodeAnnotation, vitestAnnotation] : [],
    }));
    const { github, rest } = fakeGitHub({
      issueState: "open",
      jobs: [timedOutJob, cancelledJob, mergeReadyWithId],
      listAnnotations,
    });
    expect(await reportNightly({
      github, context, mergeReadyResult: "failure",
      mergeReadyFailures: JSON.stringify(["Required job macos-x64-unit: failure."]), workflowId: "ci.yml",
    })).toBe("commented");
    expect(listAnnotations.mock.calls.map(([parameters]) => parameters.check_run_id)).toEqual([unitJob.id]);
    expect(commentBody(rest))
      .toContain("- macOS x64 unit tests (1/2): tests/server/database-recovery-bundle.test.ts");
  });

  it("reports the failed steps alone when a job's annotations cannot be read in time", async () => {
    const signals: AbortSignal[] = [];
    const { github, rest } = fakeGitHub({
      issueState: "open",
      jobs: [unitJob, electronJob, mergeReadyWithId],
      listAnnotations: (parameters) => {
        if (parameters.check_run_id === unitJob.id) return Promise.reject(new Error("Not Found"));
        signals.push((parameters.request as { signal: AbortSignal }).signal);
        return new Promise(() => {});
      },
    });
    expect(await reportNightly({
      github, context, mergeReadyResult: "failure",
      mergeReadyFailures: JSON.stringify(["Required job macos-x64-unit: failure."]), workflowId: "ci.yml",
      timeoutMs: 5,
    })).toBe("commented");
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    const body = commentBody(rest);
    expect(body).toContain("- macOS x64 unit tests (1/2): Run macOS x64 unit-test shard");
    expect(body).not.toContain("### Failing test files");
  });

  it("does not read annotations for a runner-starved night", async () => {
    const { github, rest } = fakeGitHub({
      issueState: "open",
      jobs: starvedNight.map((job, index) => ({ ...job, id: index + 1 })),
    });
    expect(await reportNightly({
      github, context, mergeReadyResult: "failure",
      mergeReadyFailures: starvedMergeReadyFailures, workflowId: "ci.yml",
    })).toBe("runner-starved-commented");
    expect(rest.checks.listAnnotations).not.toHaveBeenCalled();
  });
});
