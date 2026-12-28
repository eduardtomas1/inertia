import { describe, expect, it, vi } from "vitest";

import { readGitHubRequiredChecks } from "../../src/server/git/github-required-checks";
import { RestrictedCliError } from "../../src/server/restricted-cli-runner";

const identity = {
  repository: "base/widgets",
  headRepository: "contributor/widgets",
  number: 834,
  head: "a".repeat(40),
  headBranch: "topic",
  baseBranch: "release/next",
  baseHead: "b".repeat(40),
};
const baseHead = identity.baseHead;
const tip = "d".repeat(40);
const repo = "https://github.com/base/widgets";
const job = `${repo}/actions/runs/123/job/456`;
const run = {
  __typename: "CheckRun",
  name: "test",
  isRequired: true,
  status: "COMPLETED",
  conclusion: "SUCCESS",
  detailsUrl: `${job}?private=omit#omitted`,
  url: job,
  checkSuite: { app: { databaseId: 77 } },
  pendingDeploymentRequest: null,
};
const status = {
  __typename: "StatusContext",
  context: "lint",
  isRequired: true,
  state: "SUCCESS",
  targetUrl: "https://outside.example/status",
};
const rule = { context: "test", app_id: 77 };
const branch = {
  name: identity.baseBranch,
  commit: { sha: tip },
  protected: true,
  protection: { required_status_checks: { checks: [rule], contexts: ["test"] } },
};
const page = (nodes: unknown[]) => ({ nodes, totalCount: nodes.length, pageInfo: { hasNextPage: false } });
const ref = {
  name: identity.baseBranch,
  target: { oid: tip },
  refUpdateRule: { requiredStatusCheckContexts: ["test"] },
  rules: page([]),
};
const statusRule = {
  type: "REQUIRED_STATUS_CHECKS",
  parameters: { requiredStatusChecks: [{ context: "lint", integrationId: null }] },
};
const commit = (contexts: unknown) => ({
  nodes: [{ commit: { oid: identity.head, statusCheckRollup: { contexts } } }],
});
const pr = {
  number: identity.number,
  state: "OPEN",
  headRefOid: identity.head,
  headRefName: identity.headBranch,
  headRepository: { nameWithOwner: identity.headRepository },
  baseRefName: identity.baseBranch,
  baseRefOid: baseHead,
  baseRef: ref,
  commits: commit(page([run])),
  potentialMergeCommit: null,
};

function runner(options: {
  protection?: unknown;
  branchFields?: Record<string, unknown>;
  prFields?: Record<string, unknown>;
  errors?: unknown;
  repository?: string;
} = {}) {
  const branchData = { ...branch, protection: options.protection ?? branch.protection, ...options.branchFields };
  const graph = {
    data: { repository: {
      nameWithOwner: options.repository ?? identity.repository,
      pullRequest: { ...pr, ...options.prFields },
    } },
    errors: options.errors,
  };
  return vi.fn(async (args: string[], _input?: string) =>
    JSON.stringify(args[1] === "graphql" ? graph : branchData));
}

describe("GitHub required checks", () => {
  it.each([
    ["newer run", { runNumber: 14 }, "passed"],
    ["newer attempt", { runAttempt: 2 }, "passed"],
    ["same attempt", {}, "failed"],
    ["different workflow", { runNumber: 14, workflow: { id: "another" } }, "failed"],
    ["different event", { runNumber: 14, event: "push" }, "failed"],
    ["unknown attempt", { runNumber: 14, runAttempt: null }, "failed"],
  ] as const)("distinguishes a superseded cancellation from a separate failure for a %s", async (_, next, state) => {
    const execution = { workflow: { id: "CI" }, event: "pull_request", runNumber: 13, runAttempt: 1 };
    const cancelled = { ...run, conclusion: "CANCELLED", checkSuite: { ...run.checkSuite, workflowRun: execution } };
    const passed = { ...run, checkSuite: { ...run.checkSuite, workflowRun: { ...execution, ...next } } };
    const checks = [{ name: run.name, state: "passed" as const }, { name: run.name, state: "cancelled" as const }];
    for (const reports of [[passed, cancelled], [cancelled, passed]]) {
      const read = runner({ prFields: { commits: commit(page(reports)) } });
      const result = await readGitHubRequiredChecks({ ...identity, checks }, read);
      expect(result.state).toBe(state);
      expect(result.checks).toHaveLength(state === "passed" ? 1 : 2);
    }
  });

  it("reads only the base branch and exact PR, with PR-scoped flags for both kinds of check", async () => {
    const read = runner({ prFields: {
      baseRef: { ...ref, rules: page([statusRule]) },
      commits: commit(page([run, status, { ...run, name: "optional", isRequired: false, conclusion: "FAILURE" }])),
    } });
    const result = await readGitHubRequiredChecks(identity, read);
    expect(result).toMatchObject({
      state: "passed",
      checks: [
        { name: "test", state: "passed", sourceAppId: 77, detailsUrl: job },
        { name: "lint", state: "passed", sourceAppId: null, detailsUrl: `${repo}/pull/834/checks` },
      ],
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[0]?.[0]).toEqual(["api", "--method", "GET", "repos/base/widgets/branches/release%2Fnext"]);
    const [args, input] = read.mock.calls[1]!;
    expect(args).toEqual(["api", "graphql", "--input", "-"]);
    const payload = JSON.parse(input!);
    expect(payload.variables).toEqual({ owner: "base", name: "widgets", number: 834 });
    expect(payload.query.match(/isRequired\(pullRequestNumber: \$number\)/gu)).toHaveLength(2);
    expect(payload.query).toContain("integrationId");
    expect(payload.query).toContain("databaseId");
    expect(payload.query).not.toContain("mutation");
  });

  it("confirms none only with full branch and ruleset evidence, even when merge-ready succeeds", async () => {
    const noRules = {
      branchFields: { protected: false, protection: undefined },
      prFields: {
        baseRef: { ...ref, refUpdateRule: null },
        commits: commit(page([{ ...run, name: "merge-ready", isRequired: false }])),
      },
    };
    expect(await readGitHubRequiredChecks(identity, runner(noRules))).toMatchObject({ state: "none", checks: [] });
    expect(await readGitHubRequiredChecks(identity, runner({
      ...noRules, branchFields: { protected: true, protection: undefined },
    }))).toMatchObject({ state: "unknown" });
    expect(await readGitHubRequiredChecks(identity, runner({
      ...noRules, prFields: { ...noRules.prFields, commits: commit(page([run])) },
    }))).toMatchObject({ state: "unknown" });
  });

  it.each([
    ["no reports", []],
    ["a different app", [{ ...run, checkSuite: { app: { databaseId: 88 } } }]],
    ["an optional check from another app", [{ ...run, isRequired: false, checkSuite: { app: { databaseId: 88 } } }]],
    ["another name", [{ ...run, name: "merge-ready", isRequired: false }]],
  ] as const)("leaves the expected check missing with %s", async (_reason, reports) => {
    const read = runner({ prFields: { commits: commit(page([...reports])) } });
    expect(await readGitHubRequiredChecks(identity, read)).toMatchObject({
      state: "missing",
      checks: [{ name: "test", state: "missing", sourceAppId: 77, detailsUrl: `${repo}/pull/834/checks` }],
    });
  });

  it("enforces app pins from organization and repository rulesets as well", async () => {
    const pinned = { ...statusRule, parameters: { requiredStatusChecks: [{ context: "lint", integrationId: 89 }] } };
    const read = runner({ prFields: {
      baseRef: { ...ref, rules: page([pinned]) },
      commits: commit(page([run, { ...run, name: "lint" }])),
    } });
    expect(await readGitHubRequiredChecks(identity, read)).toMatchObject({
      state: "missing",
      checks: [{ state: "passed" }, { state: "missing", name: "lint", sourceAppId: 89 }],
    });
  });

  it.each([
    ["FAILURE", "failed", "failed"],
    ["TIMED_OUT", "failed", "failed"],
    ["CANCELLED", "failed", "cancelled"],
    ["ACTION_REQUIRED", "pending", "approval"],
    ["SKIPPED", "passed", "skipped"],
    ["NEUTRAL", "passed", "neutral"],
  ])("preserves the required check conclusion %s", async (conclusion, overall, individual) => {
    const read = runner({ prFields: { commits: commit(page([{ ...run, conclusion }])) } });
    expect(await readGitHubRequiredChecks(identity, read)).toMatchObject({
      state: overall, checks: [{ name: "test", state: individual, detailsUrl: job }],
    });
  });

  it.each([
    ["IN_PROGRESS", null, "pending"],
    ["QUEUED", null, "pending"],
    ["WAITING", null, "pending"],
    ["WAITING", { reviewers: { totalCount: 2 } }, "approval"],
  ])("links the waiting check when its status is %s", async (lifecycle, deployment, state) => {
    const waiting = { ...run, status: lifecycle, conclusion: null, pendingDeploymentRequest: deployment };
    const read = runner({ prFields: { commits: commit(page([waiting])) } });
    expect(await readGitHubRequiredChecks(identity, read)).toMatchObject({
      state: "pending", checks: [{ state, detailsUrl: job }],
    });
  });

  it.each([
    ["ERROR", "failed"],
    ["FAILURE", "failed"],
    ["EXPECTED", "pending"],
    ["PENDING", "pending"],
  ])("needs both a check run and a same-named %s commit status to succeed", async (state, overall) => {
    const read = runner({
      protection: { required_status_checks: { checks: [{ context: "test", app_id: null }], contexts: ["test"] } },
      prFields: { commits: commit(page([run, { ...status, context: "test", state }])) },
    });
    expect(await readGitHubRequiredChecks(identity, read)).toMatchObject({
      state: overall, checks: [{ state: "passed" }, { name: "test", state: overall }],
    });
  });

  it.each([
    ["missing app information", [{ ...run, checkSuite: { app: null } }]],
    ["an unverified pinned commit status", [{ ...status, context: "test" }]],
    ["conflicting required app reports", [run, { ...run, conclusion: "FAILURE", checkSuite: { app: { databaseId: 88 } } }]],
  ] as const)("never accepts %s as a required pass", async (_case, reports) => {
    const read = runner({ prFields: { commits: commit(page([...reports])) } });
    expect(await readGitHubRequiredChecks(identity, read)).toMatchObject({
      state: "unknown", checks: [{ name: "test", state: "unknown" }],
    });
  });

  it("preserves confirmed failures when another check has an unverifiable source", async () => {
    const read = runner({ prFields: {
      baseRef: { ...ref, rules: page([statusRule]) },
      commits: commit(page([{ ...run, checkSuite: { app: null } }, { ...status, state: "FAILURE" }])),
    } });
    expect(await readGitHubRequiredChecks(identity, read)).toMatchObject({
      state: "failed", checks: [{ state: "unknown" }, { state: "failed" }],
    });
  });

  it("accepts managed fork names and rules without classic status contexts", async () => {
    const managed = { ...identity, headRepository: "mona_acme/widgets" };
    const read = runner({ prFields: {
      headRepository: { nameWithOwner: managed.headRepository },
      baseRef: { ...ref, refUpdateRule: { requiredStatusCheckContexts: null } },
      commits: commit(page([{ ...run, detailsUrl: `${repo}/releases/download/v1/asset.exe` }])),
    } });
    expect(await readGitHubRequiredChecks(managed, read)).toMatchObject({
      state: "passed", checks: [{ detailsUrl: job }],
    });
  });

  it.each([
    ["an unknown check status", { ...run, status: "OTHER" }],
    ["a malformed legacy status", { ...status, state: "SKIPPED" }],
    ["a missing required flag", { ...run, isRequired: undefined }],
    ["a contradictory required flag", { ...run, isRequired: false }],
    ["an invalid app identity", { ...run, checkSuite: { app: { databaseId: "77" } } }],
    ["an unknown node", { ...run, __typename: "Unknown" }],
    ["a null node", null],
  ])("withholds a verdict for %s", async (_case, report) => {
    const read = runner({ prFields: { commits: commit(page([report])) } });
    expect(await readGitHubRequiredChecks(identity, read)).toMatchObject({ state: "unknown", checks: [] });
  });

  it.each([
    ["a future check page", { commits: commit({ ...page([run]), pageInfo: { hasNextPage: true } }) }],
    ["a miscounted check page", { commits: commit({ ...page([run]), totalCount: 2 }) }],
    ["missing rules", { baseRef: { ...ref, rules: null } }],
    ["an incomplete rules page", { baseRef: { ...ref, rules: { ...page([]), totalCount: 1 } } }],
    ["a required workflow", { baseRef: { ...ref, rules: page([{ type: "WORKFLOWS" }]) } }],
    ["a ruleset with no check definitions", { baseRef: { ...ref, rules: page([{ type: "REQUIRED_STATUS_CHECKS" }]) } }],
    ["an additional protected context", { baseRef: { ...ref, refUpdateRule: { requiredStatusCheckContexts: ["absent"] } } }],
    ["an alternate test merge result", { potentialMergeCommit: { oid: "c".repeat(40), statusCheckRollup: { contexts: { totalCount: 1 } } } }],
  ])("withholds a verdict for %s", async (_case, prFields) => {
    expect(await readGitHubRequiredChecks(identity, runner({ prFields }))).toMatchObject({ state: "unknown" });
  });

  it.each([
    ["a changed pull request", { number: 88 }],
    ["a changed commit", { headRefOid: "c".repeat(40) }],
    ["a changed source repository", { headRepository: { nameWithOwner: "other/widgets" } }],
    ["a changed source branch", { headRefName: "other" }],
    ["a changed base", { baseRefName: "other" }],
    ["a changed PR baseline", { baseRefOid: "c".repeat(40) }],
    ["a branch tip that changed between reads", { baseRef: { ...ref, target: { oid: baseHead } } }],
    ["an older rollup", { commits: { nodes: [{ commit: { oid: baseHead, statusCheckRollup: { contexts: page([run]) } } }] } }],
  ])("discards results after %s", async (_case, prFields) => {
    expect(await readGitHubRequiredChecks(identity, runner({ prFields }))).toMatchObject({
      state: "unknown", identityChanged: true, checks: [],
    });
  });

  it("fails closed on partial responses, hidden rule sources, redirects and malformed JSON", async () => {
    for (const read of [
      runner({ errors: [{ message: "access denied" }] }),
      runner({ protection: { required_status_checks: { contexts: ["test"] } } }),
      runner({ protection: { required_status_checks: { contexts: ["test"], checks: [{ context: "test" }] } } }),
      runner({ protection: { required_status_checks: { contexts: ["test", "lint"], checks: [rule] } } }),
      runner({ repository: "different/widgets" }),
      runner({ branchFields: { name: "renamed" } }),
      async () => "{",
    ]) {
      expect(await readGitHubRequiredChecks(identity, read)).toMatchObject({ state: "unknown" });
    }
  });

  it("preserves transport failures so subscribers can back off", async () => {
    const failure = new RestrictedCliError("failed", "rate limited", undefined, "rate-limited");
    await expect(readGitHubRequiredChecks(identity, async () => { throw failure; })).rejects.toBe(failure);
  });

  it("rejects unverified endpoints before starting a read", async () => {
    const read = runner();
    for (const invalid of [{ repository: "../wrong" }, { headRepository: "other/user/widgets" },
      { baseBranch: ".." }, { head: "short" }, { number: -1 }]) {
      expect(await readGitHubRequiredChecks({ ...identity, ...invalid }, read)).toMatchObject({ state: "unknown" });
    }
    expect(read).not.toHaveBeenCalled();
  });
});
