import { describe, expect, it, vi } from "vitest";
import {
  rerunUnacquiredJobs,
  type AcquisitionContext,
  type AcquisitionGitHub,
  type AcquisitionJob,
} from "../../scripts/ci/runner-acquisition.mjs";

const HEAD = "a".repeat(40);
const NOT_ACQUIRED = "The job was not acquired by Runner of type hosted even after multiple attempts";

type Run = AcquisitionContext["payload"]["workflow_run"];

function unacquired(overrides: AcquisitionJob = {}): AcquisitionJob {
  return { id: 1, name: "macOS arm64", conclusion: "cancelled", runner_id: 0, runner_name: "", steps: [], ...overrides };
}

function setup({
  run = {},
  jobs = [unacquired()],
  annotations = [{ message: NOT_ACQUIRED }],
  pulls = [{ state: "open", head: { sha: HEAD } }],
  commit = HEAD,
}: {
  run?: Partial<Run>;
  jobs?: AcquisitionJob[];
  annotations?: Array<{ message: string }>;
  pulls?: Array<{ state: string; head: { sha: string } }>;
  commit?: string;
} = {}) {
  const rest = {
    actions: { listJobsForWorkflowRun: vi.fn(async () => ({})), reRunWorkflowFailedJobs: vi.fn(async () => ({})) },
    checks: { listAnnotations: vi.fn(async () => ({ data: annotations })) },
    repos: {
      getCommit: vi.fn(async ({ ref }: Record<string, unknown>) => {
        if (!/^refs\/(?:heads|tags)\//u.test(String(ref))) {
          throw Object.assign(new Error(`No commit found for SHA: ${String(ref)}`), { status: 422 });
        }
        return { data: { sha: commit } };
      }),
      listPullRequestsAssociatedWithCommit: vi.fn(async () => ({ data: pulls })),
    },
  };
  const github: AcquisitionGitHub = { paginate: vi.fn(async () => jobs), rest };
  const context: AcquisitionContext = {
    repo: { owner: "eduardtomas1", repo: "inertia" },
    payload: {
      workflow_run: {
        id: 77, name: "CI", event: "pull_request", conclusion: "failure", head_branch: "work", head_sha: HEAD, run_attempt: 1, ...run,
      },
    },
  };
  const core = { notice: vi.fn() };
  return { rest, core, outcome: () => rerunUnacquiredJobs({ github, context, core }) };
}

describe("asking again for machines GitHub never supplied", () => {
  it("reruns the failed jobs when none of them ever started, whatever merge-ready says", async () => {
    const { rest, core, outcome } = setup({
      jobs: [
        unacquired(),
        unacquired({ id: 2, name: "macOS x64" }),
        { id: 3, name: "merge-ready", conclusion: "failure", runner_id: 9, runner_name: "GitHub Actions 9", steps: [{ name: "Gate" }] },
        { id: 4, name: "Linux x64", conclusion: "success", runner_id: 8, runner_name: "GitHub Actions 8", steps: [{ name: "Test" }] },
      ],
    });
    expect(await outcome()).toBe("rerun");
    expect(rest.actions.reRunWorkflowFailedJobs).toHaveBeenCalledExactlyOnceWith({ owner: "eduardtomas1", repo: "inertia", run_id: 77 });
    expect(rest.checks.listAnnotations).toHaveBeenCalledTimes(2);
    expect(core.notice).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("macOS arm64, macOS x64"));
  });

  it.each([
    ["a job that ran and failed beside it", { jobs: [unacquired(), { id: 2, name: "Windows x64", conclusion: "failure", runner_id: 5, steps: [{ name: "Test" }] }] }],
    ["a job someone cancelled while it waited", { annotations: [{ message: "The operation was canceled." }] }],
    ["only merge-ready", { jobs: [{ id: 3, name: "merge-ready", conclusion: "failure", runner_id: 9, steps: [{ name: "Gate" }] }] }],
  ])("leaves the run alone for %s", async (_label, options) => {
    const { rest, outcome } = setup(options);
    expect(await outcome()).toBe("real-result");
    expect(rest.actions.reRunWorkflowFailedJobs).not.toHaveBeenCalled();
  });

  it.each([
    ["a passing run", { conclusion: "success" }, "nothing-to-recover"],
    ["another workflow", { name: "Provider drift" }, "nothing-to-recover"],
    ["a fourth attempt", { run_attempt: 4 }, "attempts-exhausted"],
    ["a scheduled run", { event: "schedule" }, "superseded"],
  ])("does not rerun %s", async (_label, run, expected) => {
    const { rest, outcome } = setup({ run });
    expect(await outcome()).toBe(expected);
    expect(rest.actions.reRunWorkflowFailedJobs).not.toHaveBeenCalled();
  });

  it("reruns merge-ready when it is the only job without a machine", async () => {
    expect(await setup({ jobs: [unacquired({ name: "merge-ready" })] }).outcome()).toBe("rerun");
  });

  it("stops quietly when the branch or tag is gone, and still reports any other lookup failure", async () => {
    const deleted = setup({ run: { event: "push" } });
    deleted.rest.repos.getCommit.mockRejectedValueOnce(Object.assign(new Error("No commit found"), { status: 422 }));
    expect(await deleted.outcome()).toBe("superseded");
    const unavailable = setup({ run: { event: "push" } });
    unavailable.rest.repos.getCommit.mockRejectedValueOnce(Object.assign(new Error("Unavailable"), { status: 503 }));
    await expect(unavailable.outcome()).rejects.toThrow("Unavailable");
  });

  it("does not rerun a pull request that has moved on or closed", async () => {
    expect(await setup({ pulls: [{ state: "open", head: { sha: "b".repeat(40) } }] }).outcome()).toBe("superseded");
    expect(await setup({ pulls: [{ state: "closed", head: { sha: HEAD } }] }).outcome()).toBe("superseded");
  });

  it("follows the branch of a CI push and the tag of a release", async () => {
    const pushed = setup({ run: { event: "push", head_branch: "main" } });
    expect(await pushed.outcome()).toBe("rerun");
    expect(pushed.rest.repos.getCommit).toHaveBeenCalledWith(expect.objectContaining({ ref: "refs/heads/main" }));

    const released = setup({ run: { name: "Release", event: "push", head_branch: "v0.0.97" } });
    expect(await released.outcome()).toBe("rerun");
    expect(released.rest.repos.getCommit).toHaveBeenCalledWith(expect.objectContaining({ ref: "refs/tags/v0.0.97" }));

    expect(await setup({ run: { event: "push", head_branch: "main" }, commit: "b".repeat(40) }).outcome()).toBe("superseded");
  });
});
