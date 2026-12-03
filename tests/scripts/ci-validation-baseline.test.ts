import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  comparisonPaths,
  hasSynchronizedPackageVersions,
  isVersionOnlyPackageDiff,
  resolveCertifiedPullRequest,
} from "../../scripts/ci/validation-baseline.mjs";
import { classifyChangedPaths } from "../../scripts/ci/change-classifier.mjs";

const head = "a".repeat(40);
const parent = "b".repeat(40);
const secondParent = "f".repeat(40);
const sourceHead = "c".repeat(40);
const tree = "d".repeat(40);
const repository = "test/ci";
const runId = 20;

const pullsEndpoint = `repos/${repository}/commits/${head}/pulls`;
const sourcePullsEndpoint = `repos/${repository}/commits/${sourceHead}/pulls`;
const runsEndpoint = `repos/${repository}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${sourceHead}&status=completed&per_page=20`;
const jobsEndpoint = `repos/${repository}/actions/runs/7/jobs?filter=latest&per_page=100&page=1`;

type Responses = Record<string, unknown>;

function responses(overrides: Responses = {}): Responses {
  const pull = {
    number: 12,
    merged_at: "2026-10-02T00:00:00Z",
    merge_commit_sha: head,
    base: { ref: "main", repo: { full_name: repository } },
    head: { ref: "feat/demo", sha: sourceHead, repo: { full_name: repository } },
  };
  return {
    [`repos/${repository}/actions/runs/${runId}`]: {
      id: runId,
      head_sha: head,
      event: "push",
      head_branch: "main",
      repository: { full_name: repository },
    },
    [pullsEndpoint]: [pull],
    [sourcePullsEndpoint]: [pull],
    [`repos/${repository}/git/commits/${sourceHead}`]: { sha: sourceHead, tree: { sha: tree } },
    [`repos/${repository}/compare/${parent}...${sourceHead}`]: {
      status: "ahead",
      merge_base_commit: { sha: parent },
    },
    [runsEndpoint]: {
      workflow_runs: [{
        id: 7,
        event: "pull_request",
        head_branch: "feat/demo",
        head_sha: sourceHead,
        path: ".github/workflows/ci.yml",
        status: "completed",
        conclusion: "success",
        created_at: "2026-10-01T23:40:00Z",
        repository: { full_name: repository },
        head_repository: { full_name: repository },
        // GitHub strips workflow_runs[].pull_requests to [] after merge.
        pull_requests: [],
      }],
    },
    [jobsEndpoint]: {
      jobs: [{
        id: 999,
        run_id: 7,
        name: "merge-ready",
        head_sha: sourceHead,
        status: "completed",
        conclusion: "success",
      }],
      total_count: 1,
    },
    ...overrides,
  };
}

function git(overrides: { parents?: string | null; tree?: string | null } = {}) {
  return (args: string[]) => args[0] === "rev-list"
    ? ("parents" in overrides ? overrides.parents! : `${head} ${parent}\n`)
    : ("tree" in overrides ? overrides.tree! : `${tree}\n`);
}

function resolve(overrides: Responses = {}, gitOverrides = {}) {
  const table = responses(overrides);
  return resolveCertifiedPullRequest({
    head,
    repository,
    runId,
    git: git(gitOverrides),
    api: (endpoint: string) => {
      if (!(endpoint in table)) {
        throw Object.assign(new Error("private output"), { code: "api-command-failed" });
      }
      const value = table[endpoint];
      if (value instanceof Error) throw value;
      return value;
    },
  });
}

const pullRecord = (responses()[pullsEndpoint] as Array<Record<string, unknown>>)[0]!;
const runRecord = (responses()[runsEndpoint] as { workflow_runs: Array<Record<string, unknown>> }).workflow_runs[0]!;
const jobRecord = (responses()[jobsEndpoint] as { jobs: Array<Record<string, unknown>> }).jobs[0]!;

describe("resolveCertifiedPullRequest", () => {
  it("reuses a certified PR run for both 1-parent (squash/rebase) and 2-parent (merge) main commits", async () => {
    expect(await resolve()).toEqual({
      reused: { runId: 7, pullRequest: 12, sourceHead },
      base: parent,
      reason: "certified-pull-request-run:7",
    });

    expect(await resolve({}, { parents: `${head} ${parent} ${secondParent}\n` })).toEqual({
      reused: { runId: 7, pullRequest: 12, sourceHead },
      base: parent,
      reason: "certified-pull-request-run:7",
    });

    // Also succeeds when pull_requests is populated with a matching main-targeted PR.
    expect(await resolve({
      [runsEndpoint]: {
        workflow_runs: [{ ...runRecord, pull_requests: [{ number: 12, base: { ref: "main" } }] }],
      },
    })).toEqual({
      reused: { runId: 7, pullRequest: 12, sourceHead },
      base: parent,
      reason: "certified-pull-request-run:7",
    });
  });

  it("rejects cross-PR runs, non-main PRs on sourceHead, and mismatched job records (C1)", async () => {
    // Second PR referencing sourceHead targets a non-main branch -> fail closed.
    expect(await resolve({
      [sourcePullsEndpoint]: [
        pullRecord,
        {
          ...pullRecord,
          number: 99,
          base: { ref: "release/v1", repo: { full_name: repository } },
        },
      ],
    })).toEqual({ reused: null, reason: "source-head-non-main-pull-request" });

    // Different PR number in populated pull_requests sharing the same head SHA.
    expect(await resolve({
      [runsEndpoint]: {
        workflow_runs: [{ ...runRecord, pull_requests: [{ number: 99, base: { ref: "main" } }] }],
      },
    })).toEqual({ reused: null, reason: "no-successful-merge-ready" });

    // Same PR number but populated pull_requests shows non-main base.
    expect(await resolve({
      [runsEndpoint]: {
        workflow_runs: [{ ...runRecord, pull_requests: [{ number: 12, base: { ref: "release/v1" } }] }],
      },
    })).toEqual({ reused: null, reason: "no-successful-merge-ready" });

    // Run on a different branch or created after the PR was merged.
    expect(await resolve({
      [runsEndpoint]: {
        workflow_runs: [{ ...runRecord, head_branch: "other/branch" }],
      },
    })).toEqual({ reused: null, reason: "no-successful-merge-ready" });

    expect(await resolve({
      [runsEndpoint]: {
        workflow_runs: [{ ...runRecord, created_at: "2026-10-02T00:00:01Z" }],
      },
    })).toEqual({ reused: null, reason: "no-successful-merge-ready" });

    // Duplicate merge-ready jobs or mismatched run_id must be rejected.
    expect(await resolve({
      [jobsEndpoint]: {
        jobs: [jobRecord, { ...jobRecord, id: 1000 }],
        total_count: 2,
      },
    })).toEqual({ reused: null, reason: "no-successful-merge-ready" });

    expect(await resolve({
      [jobsEndpoint]: {
        jobs: [{ ...jobRecord, run_id: 8 }],
        total_count: 1,
      },
    })).toEqual({ reused: null, reason: "no-successful-merge-ready" });
  });

  it("pages through more than 100 latest jobs and requires every page to be complete", async () => {
    const page2Endpoint = jobsEndpoint.replace(/&page=1$/u, "&page=2");
    const fillers = Array.from({ length: 100 }, (_, index) => ({ ...jobRecord, id: 2000 + index, name: `job ${index}` }));
    expect((await resolve({
      [jobsEndpoint]: { jobs: fillers, total_count: 101 },
      [page2Endpoint]: { jobs: [jobRecord], total_count: 101 },
    })).reused).toEqual({ runId: 7, pullRequest: 12, sourceHead });
    expect(await resolve({
      [jobsEndpoint]: { jobs: fillers, total_count: 101 },
      [page2Endpoint]: { jobs: [jobRecord], total_count: 102 },
    })).toEqual({ reused: null, reason: "run-jobs-invalid" });
    expect(await resolve({
      [jobsEndpoint]: { jobs: fillers.slice(0, 99), total_count: 101 },
    })).toEqual({ reused: null, reason: "run-jobs-invalid" });
  });

  it.each([
    ["current-run-identity", { [`repos/${repository}/actions/runs/${runId}`]: { id: runId, head_sha: head, event: "pull_request", head_branch: "main", repository: { full_name: repository } } }],
    ["pull-request-list-invalid", { [pullsEndpoint]: {} }],
    ["pull-request-not-unique", { [pullsEndpoint]: [] }],
    ["pull-request-not-unique", { [pullsEndpoint]: [pullRecord, pullRecord] }],
    ["pull-request-not-unique", { [pullsEndpoint]: [{ ...pullRecord, merged_at: null }] }],
    ["pull-request-not-unique", { [pullsEndpoint]: [{ ...pullRecord, merge_commit_sha: parent }] }],
    ["pull-request-not-unique", { [pullsEndpoint]: [{ ...pullRecord, head: { ref: "feat/demo", sha: sourceHead, repo: { full_name: "fork/ci" } } }] }],
    ["source-pull-request-list-invalid", { [sourcePullsEndpoint]: {} }],
    ["source-head-non-main-pull-request", { [sourcePullsEndpoint]: [] }],
    ["tree-mismatch", { [`repos/${repository}/git/commits/${sourceHead}`]: { sha: sourceHead, tree: { sha: "e".repeat(40) } } }],
    ["parent-not-ancestor", { [`repos/${repository}/compare/${parent}...${sourceHead}`]: { status: "diverged", merge_base_commit: { sha: "e".repeat(40) } } }],
    ["run-list-invalid", { [runsEndpoint]: {} }],
    ["no-successful-merge-ready", { [runsEndpoint]: { workflow_runs: [] } }],
    ["no-successful-merge-ready", { [runsEndpoint]: { workflow_runs: [{ ...runRecord, conclusion: "failure" }] } }],
    ["no-successful-merge-ready", { [runsEndpoint]: { workflow_runs: [{ ...runRecord, head_repository: { full_name: "fork/ci" } }] } }],
    ["no-successful-merge-ready", { [runsEndpoint]: { workflow_runs: [{ ...runRecord, id: runId }] } }],
    ["run-jobs-invalid", { [jobsEndpoint]: {} }],
    ["run-jobs-invalid", { [jobsEndpoint]: { jobs: [jobRecord] } }],
    ["run-jobs-invalid", { [jobsEndpoint]: { jobs: [jobRecord], total_count: 2 } }],
    ["run-jobs-invalid", { [jobsEndpoint]: { jobs: [jobRecord], total_count: 301 } }],
    ["no-successful-merge-ready", { [jobsEndpoint]: { jobs: [{ ...jobRecord, conclusion: "failure" }], total_count: 1 } }],
    ["no-successful-merge-ready", { [jobsEndpoint]: { jobs: [{ ...jobRecord, head_sha: parent }], total_count: 1 } }],
    ["api-command-failed", { [pullsEndpoint]: Object.assign(new Error("private output"), { code: "api-command-failed" }) }],
    ["api-timeout", { [`repos/${repository}/compare/${parent}...${sourceHead}`]: Object.assign(new Error("private"), { code: "api-timeout" }) }],
  ])("falls back to the complete plan: %s", async (reason, overrides) => {
    const result = await resolve(overrides as Responses);
    expect(result).toEqual({ reused: null, reason });
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it.each([
    [{ parents: `${head}\n` }],
    [{ parents: `${head} ${parent} ${secondParent} ${"e".repeat(40)}\n` }],
    [{ parents: null }],
    [{ tree: null }],
  ])("rejects root, octopus, or unreadable commits %j", async (gitOverrides) => {
    expect(await resolve({}, gitOverrides)).toEqual({
      reused: null,
      reason: "main-commit-history-unavailable",
    });
  });

  it("stops at the shared lookup deadline", async () => {
    let clock = 0;
    const table = responses();
    const result = await resolveCertifiedPullRequest({
      head,
      repository,
      runId,
      git: git(),
      now: () => clock,
      api: (endpoint: string) => {
        clock = 120_001;
        return table[endpoint];
      },
    });
    expect(result).toEqual({ reused: null, reason: "metadata-deadline" });
  });
});

describe("git comparison and version-only package diffs", () => {
  it("reads accumulated real Git paths, preserves rename/deletion impact, and verifies version-only package diffs", async () => {
    const root = await mkdtemp(join(tmpdir(), "inertia-ci-baseline-"));
    const run = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    try {
      run("init", "--quiet");
      run("config", "user.name", "CI fixture");
      run("config", "user.email", "ci@example.invalid");
      await mkdir(join(root, "src/renderer"), { recursive: true });
      await mkdir(join(root, "tests"));
      await mkdir(join(root, "docs"));
      await writeFile(join(root, "tests/contract.test.ts"), "initial verifier\n");
      await writeFile(join(root, "src/renderer/view.ts"), "original source\n");
      await writeFile(
        join(root, "package.json"),
        JSON.stringify({ name: "inertia", version: "0.0.89", dependencies: { react: "19.0.0" } }, null, 2),
      );
      await writeFile(
        join(root, "package-lock.json"),
        JSON.stringify({
          name: "inertia",
          version: "0.0.89",
          packages: {
            "": { name: "inertia", version: "0.0.89" },
            "node_modules/react": { version: "19.0.0" },
          },
        }, null, 2),
      );
      run("add", ".");
      run("commit", "--quiet", "-m", "baseline");
      const baseline = run("rev-parse", "HEAD");

      // Version-only bump in both package.json and package-lock.json.
      await writeFile(
        join(root, "package.json"),
        JSON.stringify({ name: "inertia", version: "0.0.90", dependencies: { react: "19.0.0" } }, null, 2),
      );
      await writeFile(
        join(root, "package-lock.json"),
        JSON.stringify({
          name: "inertia",
          version: "0.0.90",
          packages: {
            "": { name: "inertia", version: "0.0.90" },
            "node_modules/react": { version: "19.0.0" },
          },
        }, null, 2),
      );
      run("add", ".");
      run("commit", "--quiet", "-m", "release version bump");
      const versionCommit = run("rev-parse", "HEAD");

      expect(hasSynchronizedPackageVersions(versionCommit, root)).toBe(true);
      expect(isVersionOnlyPackageDiff(baseline, versionCommit, "package.json", root)).toBe(true);
      expect(isVersionOnlyPackageDiff(baseline, versionCommit, "package-lock.json", root)).toBe(true);
      expect(isVersionOnlyPackageDiff(baseline, versionCommit, "README.md", root)).toBe(false);

      // Dependency change alongside version bump must NOT be treated as version-only.
      await writeFile(
        join(root, "package.json"),
        JSON.stringify({ name: "inertia", version: "0.0.91", dependencies: { react: "19.1.0" } }, null, 2),
      );
      await writeFile(
        join(root, "package-lock.json"),
        JSON.stringify({
          name: "inertia",
          version: "0.0.91",
          packages: {
            "": { name: "inertia", version: "0.0.91" },
            "node_modules/react": { version: "19.1.0" },
          },
        }, null, 2),
      );
      run("add", ".");
      run("commit", "--quiet", "-m", "dep update");
      const depCommit = run("rev-parse", "HEAD");

      expect(isVersionOnlyPackageDiff(versionCommit, depCommit, "package.json", root)).toBe(false);
      expect(isVersionOnlyPackageDiff(versionCommit, depCommit, "package-lock.json", root)).toBe(false);

      // Rename into docs still exposes deleted test owner.
      await writeFile(join(root, "src/renderer/view.ts"), "changed source\n");
      await writeFile(join(root, "docs/note.md"), "latest docs\n");
      run("add", ".");
      run("commit", "--quiet", "-m", "latest push");
      const current = run("rev-parse", "HEAD");
      expect(comparisonPaths(depCommit, current, root)).toEqual(["docs/note.md", "src/renderer/view.ts"]);

      run("mv", "tests/contract.test.ts", "docs/contract.md");
      run("commit", "--quiet", "-m", "move verifier into docs");
      const paths = comparisonPaths(current, run("rev-parse", "HEAD"), root)!;
      expect(paths).toEqual(["docs/contract.md", "tests/contract.test.ts"]);
      expect(classifyChangedPaths(paths).tier).toBe("primary");
      expect(comparisonPaths("missing", current, root)).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed on malformed JSON, non-semver versions, deleted lockfile root version, or desynchronized versions", () => {
    const fakeGit = (baseContent: string | null, headContent: string | null) =>
      (args: string[]) => (args[1]?.startsWith(parent) ? baseContent : headContent);

    expect(isVersionOnlyPackageDiff(parent, head, "package.json", undefined, fakeGit("{bad", "{}"))).toBe(false);
    expect(isVersionOnlyPackageDiff(parent, head, "package.json", undefined, fakeGit("{}", "{}"))).toBe(false);
    expect(isVersionOnlyPackageDiff(
      parent,
      head,
      "package.json",
      undefined,
      fakeGit(JSON.stringify({ version: "0.0.89" }), JSON.stringify({ version: "not-semver" })),
    )).toBe(false);
    expect(isVersionOnlyPackageDiff(
      parent,
      head,
      "package-lock.json",
      undefined,
      fakeGit(
        JSON.stringify({ version: "0.0.89", packages: { "": { version: "0.0.89" } } }),
        JSON.stringify({ version: "0.0.90", packages: { "": {} } }),
      ),
    )).toBe(false);
    expect(isVersionOnlyPackageDiff(
      parent,
      head,
      "package-lock.json",
      undefined,
      fakeGit(
        JSON.stringify({ version: "0.0.89", packages: { "": { version: "0.0.89" } } }),
        JSON.stringify({ version: "0.0.90", packages: { "": { version: "0.0.89" } } }),
      ),
    )).toBe(false);
    expect(isVersionOnlyPackageDiff(parent, head, "package.json", undefined, fakeGit(null, "{}"))).toBe(false);

    const desyncedGit = (args: string[]) =>
      args[1]?.endsWith("package.json")
        ? JSON.stringify({ version: "0.0.90" })
        : JSON.stringify({ version: "0.0.89", packages: { "": { version: "0.0.89" } } });
    expect(hasSynchronizedPackageVersions(head, undefined, desyncedGit)).toBe(false);

    const syncedGit = (args: string[]) =>
      args[1]?.endsWith("package.json")
        ? JSON.stringify({ version: "0.0.90-canary.1" })
        : JSON.stringify({ version: "0.0.90-canary.1", packages: { "": { version: "0.0.90-canary.1" } } });
    expect(hasSynchronizedPackageVersions(head, undefined, syncedGit)).toBe(true);
  });
});
