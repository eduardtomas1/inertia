import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it, vi } from "vitest";

import { readFollowedPullRequest, verifyPullRequestToFollow } from "../../src/server/git/github-pull-request-follow";
import type { PullRequestObservation } from "../../src/server/git/pull-request-follow-state";
import { RestrictedCliError, type runRestrictedCli } from "../../src/server/restricted-cli-runner";
import type { PullRequestIdentity } from "../../src/shared/pull-request-follow";

const repository = "acme/widgets";
const source = "contributor/widgets";
const identity: PullRequestIdentity = { host: "github.com", repository, number: 834 };
const head = "b".repeat(40);
const base = "c".repeat(40);
const branch = "feature/follow";
const page = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false }, totalCount: nodes.length });
const pr = {
  number: 834, id: "PR_834", state: "OPEN", url: "https://github.com/acme/widgets/pull/834",
  headRefOid: head, headRefName: branch, headRepository: { nameWithOwner: source },
  baseRefOid: base, baseRefName: "main", mergeable: "CONFLICTING", mergeStateStatus: "DIRTY",
  reviewDecision: "CHANGES_REQUESTED",
  latestOpinionatedReviews: page([{ id: "objection", state: "CHANGES_REQUESTED" }, { id: "accepted", state: "APPROVED" }]),
  reviewThreads: page([
    { id: "unresolved", isResolved: false, isOutdated: false },
    { id: "resolved", isResolved: true, isOutdated: false },
    { id: "obsolete", isResolved: false, isOutdated: true },
  ]),
};
const check = {
  __typename: "CheckRun", name: "merge-ready", status: "COMPLETED", conclusion: "FAILURE",
  checkSuite: { app: { databaseId: 7 } }, isRequired: true, pendingDeploymentRequest: null,
};
const expected = {
  ...pr, baseRef: { name: "main", target: { oid: base }, rules: page([]), refUpdateRule: { requiredStatusCheckContexts: ["merge-ready"] } },
  potentialMergeCommit: null,
  commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { contexts: page([
    check, { ...check, name: "advisory", conclusion: "SKIPPED", isRequired: false },
  ]) } } }] },
};
const protectedBranch = {
  name: "main", protected: true, commit: { sha: base },
  protection: { required_status_checks: { contexts: ["merge-ready"], checks: [{ context: "merge-ready", app_id: 7 }] } },
};
function graphql(values: Record<string, unknown> = {}) {
  return { data: { repository: { nameWithOwner: repository, pullRequest: { ...pr, ...values } } } };
}

function gh(...responses: unknown[]) {
  const runCli = vi.fn<typeof runRestrictedCli>(async () => {
    const response = responses.shift();
    if (response instanceof Error) throw response;
    if (!response) throw new Error("Unexpected GitHub CLI read");
    return { stdout: JSON.stringify(response), stderr: "" };
  });
  return {
    environment: async () => ({ env: { PATH: "/fake" }, pathEntries: ["/fake"] }),
    executableCandidates: async () => ["/fake/gh"],
    runCli,
  };
}

function options() {
  return {
    cwd: tmpdir(), active: vi.fn(() => true), signal: new AbortController().signal,
    deadlineAt: Date.now() + 30_000, onHead: vi.fn(),
  };
}

describe("bounded GitHub follow reads", () => {
  it("reads only the linked number, binds requirements to head and base, and ignores resolved and outdated threads", async () => {
    const dependencies = gh(graphql(), protectedBranch, graphql(expected), graphql());
    const opts = options();
    const result = await readFollowedPullRequest(identity, opts, dependencies);
    expect(result).toMatchObject({
      head, headRepository: source, review: "changes-requested", changeRequests: ["objection"], unresolved: ["unresolved"],
      required: { state: "failed", checks: [{ name: "merge-ready", sourceAppId: 7, state: "failed" }] },
      conflict: true, problem: null,
    });
    expect(opts.onHead).toHaveBeenCalledWith(expect.objectContaining({ head, required: null }));
    expect(dependencies.runCli).toHaveBeenCalledTimes(4);
    for (const [executable, args, settings] of dependencies.runCli.mock.calls) {
      expect(executable).toBe("/fake/gh");
      expect(args.slice(-2)).toEqual(["--hostname", "github.com"]);
      expect(settings).toMatchObject({ cwd: opts.cwd, signal: opts.signal, maxOutputBytes: 1024 * 1024 });
      expect(settings.timeoutMs).toBeLessThanOrEqual(20_000);
      if (settings.input) {
        expect(args.slice(0, 4)).toEqual(["api", "graphql", "--input", "-"]);
        const request = JSON.parse(settings.input.toString());
        expect(request.query).toMatch(/^\s*query (?:FollowPullRequest|RequiredChecks)\(/u);
        expect(request.variables).toEqual({ owner: "acme", name: "widgets", number: 834 });
      } else {
        expect(args.slice(0, 4)).toEqual(["api", "--method", "GET", "repos/acme/widgets/branches/main"]);
      }
    }
  });

  it.each(["CLOSED", "MERGED"])("stops at a %s PR even if the fork was removed", async (state) => {
    const dependencies = gh(graphql({ state, headRepository: null }));
    const result = await readFollowedPullRequest(identity, options(), dependencies);
    expect(result.state).toBe(state.toLowerCase());
    expect(dependencies.runCli).toHaveBeenCalledTimes(1);
  });

  it("uses the current base branch tip even when the PR’s baseline is older", async () => {
    const baseline = { baseRefOid: "0".repeat(40) };
    const dependencies = gh(graphql(baseline), protectedBranch, graphql({ ...expected, ...baseline }), graphql(baseline));
    const result = await readFollowedPullRequest(identity, options(), dependencies);
    expect(result).toMatchObject({ problem: null, required: { state: "failed" } });
  });

  it("discards required results when a push, retarget or merge intervenes", async () => {
    for (const change of [{ headRefOid: "d".repeat(40) }, { baseRefOid: "e".repeat(40) }, { baseRefName: "release" }]) {
      const result = await readFollowedPullRequest(identity, options(), gh(graphql(), protectedBranch, graphql(expected), graphql(change)));
      expect(result).toMatchObject({ required: null, problem: "head-changed" });
    }
    const merged = await readFollowedPullRequest(identity, options(), gh(graphql(), protectedBranch, graphql(expected), graphql({ state: "MERGED" })));
    expect(merged).toMatchObject({ state: "merged", required: null });
  });

  it("does not mistake partial rules, truncated reviews or an access failure for a successful read", async () => {
    const reviews = graphql({ reviewThreads: { ...pr.reviewThreads, totalCount: 101, pageInfo: { hasNextPage: true } } });
    const truncated = await readFollowedPullRequest(identity, options(), gh(reviews, protectedBranch, graphql(expected), reviews));
    expect(truncated).toMatchObject({ unresolved: null, problem: "incomplete" });
    const unknown = await readFollowedPullRequest(identity, options(), gh(graphql(), {}, graphql()));
    expect(unknown).toMatchObject({ required: { state: "unknown" }, problem: "incomplete" });
    const denied = new RestrictedCliError("failed", "private", undefined, "signed-out");
    await expect(readFollowedPullRequest(identity, options(), gh(graphql(), denied))).rejects.toBe(denied);
  });

  it("does not treat duplicate or incomplete reviews as a clean decision", async () => {
    const review = { id: "review", state: "APPROVED" };
    for (const latestOpinionatedReviews of [page([review, review]), { ...page([review]), totalCount: 2 }]) {
      const partial = graphql({ latestOpinionatedReviews, reviewDecision: null });
      const value = await readFollowedPullRequest(identity, options(), gh(partial, protectedBranch, graphql(expected), partial));
      expect(value).toMatchObject({ review: "unknown", problem: "incomplete", changeRequests: null, required: { state: "failed" } });
    }
  });

  it("waits for other jobs that may publish a missing required check later", async () => {
    const queued = { ...check, name: "unit", status: "IN_PROGRESS", conclusion: null, isRequired: false };
    const jobs = graphql({ ...expected, commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { contexts: page([queued]) } } }] } });
    const value = await readFollowedPullRequest(identity, options(), gh(graphql(), protectedBranch, jobs, graphql()));
    expect(value).toMatchObject({ anyChecksPending: true, required: { checks: [{ name: "merge-ready", state: "missing" }] } });
  });

  it("rejects foreign identities, partial GraphQL errors and switched source forks", async () => {
    for (const value of [
      graphql({ url: "https://github.com.evil.example/acme/widgets/pull/834" }),
      graphql({ url: "https://github.com/other/widgets/pull/834" }),
      graphql({ number: 42 }), graphql({ headRepository: null }), graphql({ headRefOid: "main" }),
      { ...graphql(), errors: [{ message: "partial" }] }, { data: { repository: null } },
    ]) {
      const dependencies = gh(value);
      await expect(readFollowedPullRequest(identity, options(), dependencies)).rejects.toThrow();
      expect(dependencies.runCli).toHaveBeenCalledTimes(1);
    }
    const swapped = gh(graphql(), protectedBranch, graphql(expected), graphql({ headRepository: { nameWithOwner: "other/widgets" } }));
    await expect(readFollowedPullRequest(identity, options(), swapped)).rejects.toThrow(/changed/u);
  });

  it("checks liveness between reads, respects deadlines and propagates cleanup failures", async () => {
    const stopped = options();
    stopped.active.mockReturnValueOnce(true).mockReturnValue(false);
    const dependencies = gh(graphql());
    await expect(readFollowedPullRequest(identity, stopped, dependencies)).rejects.toThrow(/unlinked/u);
    expect(dependencies.runCli).toHaveBeenCalledTimes(1);
    const expired = gh(graphql());
    await expect(readFollowedPullRequest(identity, { ...options(), deadlineAt: 0 }, expired)).rejects.toThrow(/timed out/u);
    expect(expired.runCli).not.toHaveBeenCalled();
    const cleanup = new RestrictedCliError("cleanup", "cleanup failure");
    await expect(readFollowedPullRequest(identity, options(), gh(graphql(), cleanup))).rejects.toBe(cleanup);
  });
});

const execute = promisify(execFile);
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function checkout() {
  const root = await mkdtemp(join(tmpdir(), "inertia-follow-git-"));
  directories.push(root);
  const git = async (...args: string[]) => (await execute("git", args, { cwd: root })).stdout.trim();
  await git("init", "-q");
  await writeFile(join(root, "README.md"), "fixture\n", "utf8");
  await git("add", "README.md");
  await git("-c", "user.name=Inertia", "-c", "user.email=test@inertia.local", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
  await git("branch", "-m", branch);
  await git("remote", "add", "origin", `https://github.com/${source}.git`);
  const sha = await git("rev-parse", "HEAD");
  const associated = {
    number: identity.number, state: "open",
    head: { ref: branch, sha, repo: { full_name: source } },
    base: { ref: "main", repo: { full_name: repository, html_url: `https://github.com/${repository}` } },
  };
  const observed: PullRequestObservation = {
    nodeId: pr.id, head: sha, headBranch: branch, headRepository: source, baseBranch: "main", state: "open",
    required: null, review: "none", unresolved: [], conflict: false, problem: "incomplete",
  };
  return { git, root, sha, associated, observed };
}

describe("verified follow acquisition", () => {
  it("discovers by the checked-out commit, accepts a confirmed fork and rechecks the local branch after the remote read", async () => {
    const { git, root, sha, associated, observed } = await checkout();
    const read = vi.fn(async () => observed);
    const dependencies = gh([associated]);
    const target = { ...identity, head: sha };
    await expect(verifyPullRequestToFollow(root, target, options(), read, dependencies)).resolves.toEqual({
      identity, observation: observed,
    });
    expect(read).toHaveBeenCalledWith(identity);
    expect(dependencies.runCli.mock.calls[0]?.[1]).toEqual([
      "api", "--method", "GET", `repos/${source}/commits/${sha}/pulls?per_page=100`, "--hostname", "github.com",
    ]);
    await expect(verifyPullRequestToFollow(root, target, options(), async () => {
      await git("branch", "-m", "different");
      return observed;
    }, gh([associated]))).rejects.toThrow(/changed/u);
  });

  it("refuses stale, ambiguous, closed or unverified links without following a renderer-provided target", async () => {
    const { root, sha, associated, observed } = await checkout();
    const read = vi.fn(async () => observed);
    const target = { ...identity, head: sha };
    const dependencies = gh([associated]);
    await expect(verifyPullRequestToFollow(root, { ...identity, head }, options(), read, dependencies)).rejects.toThrow(/changed/u);
    expect(dependencies.runCli).not.toHaveBeenCalled();
    for (const matches of [[], [associated, associated], [{ ...associated, number: 999 }], [{ ...associated, state: "closed" }]]) {
      await expect(verifyPullRequestToFollow(root, target, options(), read, gh(matches))).rejects.toThrow();
    }
    expect(read).not.toHaveBeenCalled();
    await expect(verifyPullRequestToFollow(root, target, options(), async () => ({ ...observed, problem: "signed-out" }), gh([associated])))
      .rejects.toThrow(/changed/u);
    await expect(verifyPullRequestToFollow(root, target, options(), async () => ({ ...observed, state: "closed" }), gh([associated])))
      .rejects.toThrow(/no longer open/u);
  });
});
