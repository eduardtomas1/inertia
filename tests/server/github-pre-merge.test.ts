import { execFile } from "node:child_process";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  gitHubPreMergeTestSupport,
  inspectGitHubPreMergeConfidence,
} from "../../src/server/git/github-pre-merge";
import {
  RestrictedCliError,
  type runRestrictedCli,
} from "../../src/server/restricted-cli-runner";
import { GitError } from "../../src/server/git/types";
import { mixedPreMergeChecks } from "../helpers/pre-merge-checks";

const execFileAsync = promisify(execFile);
const directories: string[] = [];

async function repository(): Promise<{ root: string; head: string }> {
  const root = await mkdtemp(join(tmpdir(), "inertia-pre-merge-"));
  directories.push(root);
  await writeFile(join(root, "README.md"), "fixture\n", "utf8");
  await execFileAsync("git", ["init", "-q"], { cwd: root });
  await execFileAsync("git", ["add", "README.md"], { cwd: root });
  await execFileAsync("git", [
    "-c", "user.name=Inertia", "-c", "user.email=test@inertia.local",
    "commit", "-qm", "fixture",
  ], { cwd: root });
  await execFileAsync("git", ["branch", "-m", "feature/confidence"], {
    cwd: root,
  });
  await execFileAsync("git", [
    "remote", "add", "origin", "https://github.com/openai/codex.git",
  ], { cwd: root });
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
    cwd: root,
  });
  return { root, head: stdout.trim() };
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map(async (directory) => {
    await rm(directory, { recursive: true, force: true });
  }));
});

const pullRequestIdentity = {
  headRepository: { nameWithOwner: "openai/codex" },
  baseRefOid: "b".repeat(40),
};

const platformChecks = ["Linux x64", "Windows x64", "macOS arm64"].map((name) => ({
  name, workflowName: "CI", status: "COMPLETED", conclusion: "SUCCESS",
}));

async function inspectFixture(options: {
  headRepository?: string;
  number?: number;
  required?: string | null;
  checks?: typeof platformChecks;
  reviewTruncated?: boolean;
  unresolved?: boolean;
  accessFailure?: RestrictedCliError;
  finalFailure?: RestrictedCliError;
  prOverrides?: Record<string, unknown>;
  finalOverrides?: Record<string, unknown>;
  reviewOverrides?: Record<string, unknown>;
  onRevalidate?: (root: string) => Promise<void>;
} = {}) {
  const { root, head } = await repository();
  const headRepository = options.headRepository ?? "openai/codex";
  if (options.headRepository) {
    await execFileAsync("git", [
      "remote", "set-url", "origin", `https://github.com/${headRepository}.git`,
    ], { cwd: root });
  }
  const number = options.number ?? 42;
  const required = options.required === undefined ? "Linux x64" : options.required;
  const checks = options.checks ?? platformChecks;
  const identity = {
    number,
    headRepository: { nameWithOwner: headRepository },
    headRefName: "feature/confidence",
    headRefOid: head,
    baseRefName: "main",
    baseRefOid: pullRequestIdentity.baseRefOid,
    state: "OPEN",
    updatedAt: "2026-08-22T15:00:00Z",
  };
  const pullRequest = {
    ...identity,
    url: `https://github.com/openai/codex/pull/${number}`,
    title: "Add exact-head confidence",
    isDraft: false,
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    changedFiles: 3,
    body: "## Verification\n\nAuthor-entered claim",
    files: [
      { path: "src/server/git/github-pre-merge.ts", additions: 10, deletions: 2 },
      { path: "tests/server/github-pre-merge.test.ts", additions: 8, deletions: 0 },
      { path: "src/renderer/src/components/PreMergeConfidenceDialog.tsx", additions: 12, deletions: 1 },
    ],
    statusCheckRollup: checks,
    ...options.prOverrides,
  };
  const associated = [{
    number,
    state: "open",
    head: { ref: identity.headRefName, sha: head, repo: { full_name: headRepository } },
    base: {
      ref: "main",
      repo: { full_name: "openai/codex", html_url: "https://github.com/openai/codex" },
    },
  }];
  const contexts = required ? [required] : [];
  const protection = { required_status_checks: {
    contexts,
    checks: contexts.map((context) => ({ context, app_id: 77 })),
  } };
  const nodes = checks.map((check) => ({
    ...check, __typename: "CheckRun", isRequired: check.name === required,
    checkSuite: { app: { databaseId: 77 } }, pendingDeploymentRequest: null,
  }));
  const reviews = options.unresolved ? [{
    id: "thread", path: "src/server/file.ts", isResolved: false, isOutdated: false,
    comments: { nodes: [{ author: { login: "reviewer" }, body: "Please address this." }] },
  }] : [];
  const graph = { data: { repository: {
    nameWithOwner: "openai/codex",
    pullRequest: {
      ...identity,
      baseRef: {
        name: "main", target: { oid: "c".repeat(40) }, refUpdateRule: { requiredStatusCheckContexts: contexts },
        rules: { nodes: [], totalCount: 0, pageInfo: { hasNextPage: false } },
      },
      commits: { nodes: [{ commit: { oid: head, statusCheckRollup: {
        contexts: { nodes, totalCount: nodes.length, pageInfo: { hasNextPage: false } },
      } } }] },
      potentialMergeCommit: null,
    },
  } } };
  const review = { data: { repository: {
    nameWithOwner: "openai/codex",
    pullRequest: {
      ...identity, ...options.reviewOverrides,
      reviewThreads: {
        nodes: reviews, totalCount: reviews.length, pageInfo: { hasNextPage: Boolean(options.reviewTruncated) },
      },
    },
  } } };
  let views = 0;
  const runCli = vi.fn<typeof runRestrictedCli>(async (_executable, args, cliOptions) => {
    const response = (value: unknown) => ({ stdout: JSON.stringify(value), stderr: "" });
    if (args[0] === "pr") {
      views += 1;
      if (views === 2) {
        if (options.finalFailure) throw options.finalFailure;
        await options.onRevalidate?.(root);
        return response({ ...pullRequest, ...options.finalOverrides });
      }
      return response(pullRequest);
    }
    if (args[1] === "graphql") return response(cliOptions.input?.includes("reviewThreads") ? review : graph);
    if (args[3]?.includes("/branches/")) {
      if (options.accessFailure) throw options.accessFailure;
      return response({ name: "main", protected: true, commit: { sha: "c".repeat(40) }, protection });
    }
    return response(associated);
  });
  const signal = new AbortController().signal;
  const confidence = await inspectGitHubPreMergeConfidence(root, { signal }, {
    now: () => new Date(views === 2 ? "2026-08-22T15:02:30Z" : "2026-08-22T15:00:00Z"),
    environment: async () => ({ env: { PATH: "/fake" }, pathEntries: ["/fake"] }),
    executableCandidates: async () => ["/fake/gh"],
    runCli,
  });
  return { confidence, root, head, signal, runCli };
}

describe("GitHub pre-merge confidence", () => {
  it("marks only a stable exact head with clean reviews and complete platforms ready", async () => {
    const { confidence, head, signal, root, runCli } = await inspectFixture();
    expect(confidence).toMatchObject({
      state: "ready",
      generatedAt: "2026-08-22T15:02:30.000Z",
      local: { branch: "feature/confidence", head, dirty: false },
      github: { number: 42, head, repository: "openai/codex" },
      identity: { state: "exact" },
      requiredChecks: { state: "passed", checks: [{ name: "Linux x64", sourceAppId: 77 }] },
      platforms: [
        { platform: "Linux", state: "passed" },
        { platform: "Windows", state: "passed" },
        { platform: "macOS", state: "passed" },
      ],
      mergeReadiness: { state: "ready", blockers: [] },
      bundle: { state: "not-published" },
      releaseReadiness: { state: "not-proven" },
      authorClaim: { source: "pull-request-body" },
    });
    expect(confidence.changedTestFiles).toEqual(["tests/server/github-pre-merge.test.ts"]);
    expect(runCli).toHaveBeenCalledTimes(6);
    for (const [executable, args, options] of runCli.mock.calls) {
      expect(executable).toBe("/fake/gh");
      expect(options).toMatchObject({ cwd: root, signal, timeoutMs: 20_000, maxOutputBytes: 1024 * 1024 });
      if (args[0] === "api") expect(args.slice(-2)).toEqual(["--hostname", "github.com"]);
      if (args[1] === "graphql") {
        expect(args).toEqual(["api", "graphql", "--input", "-", "--hostname", "github.com"]);
        expect(options.input).not.toContain("token");
        expect(JSON.parse(options.input ?? "{}").query).toContain("query");
      } else if (args[0] === "api") {
        expect(args.slice(0, 3)).toEqual(["api", "--method", "GET"]);
      } else {
        expect(args.slice(0, 3)).toEqual(["pr", "view", "42"]);
        expect(args.at(-1)).toContain("headRepository");
        expect(args.at(-1)).toContain("headRepositoryOwner");
        expect(args.at(-1)).not.toContain("baseRefOid");
      }
    }
    expect(runCli.mock.calls[0]?.[1][3]).toBe(`repos/openai/codex/commits/${head}/pulls?per_page=100`);
    expect(runCli.mock.calls[5]?.[1].slice(0, 3)).toEqual(["pr", "view", "42"]);
  });

  it("separates the required result from 23 passed and 7 skipped jobs across the three platforms", async () => {
    const { confidence } = await inspectFixture({ number: 834, required: "merge-ready", checks: mixedPreMergeChecks });
    expect(confidence).toMatchObject({
      state: "ready",
      requiredChecks: { state: "passed", checks: [{ name: "merge-ready", state: "passed" }] },
      mergeReadiness: { state: "blocked", blockers: ["7 checks are skipped."] },
      releaseReadiness: { state: "not-proven" },
    });
    const counts = (checks: { state: string }[]) => ["passed", "skipped"].map((state) =>
      checks.filter((check) => check.state === state).length);
    expect(counts(confidence.checks)).toEqual([23, 7]);
    expect(confidence.platforms.map((platform) => [platform.platform, ...counts(platform.checks)])).toEqual([
      ["Linux", 4, 2], ["Windows", 9, 1], ["macOS", 6, 1],
    ]);
  });

  it("keeps local edits, draft state, optional failures, missing platforms and reviews visible", async () => {
    const { confidence } = await inspectFixture({
      unresolved: true,
      prOverrides: { isDraft: true, reviewDecision: "CHANGES_REQUESTED" },
      checks: [platformChecks[0]!, { ...platformChecks[1]!, conclusion: "FAILURE" }],
      onRevalidate: async (root) => await writeFile(join(root, "dirty.txt"), "changed"),
    });
    expect(confidence.requiredChecks.state).toBe("passed");
    expect(confidence.mergeReadiness.state).toBe("blocked");
    expect(confidence.mergeReadiness.blockers).toEqual(expect.arrayContaining([
      "The local repository has changes that are not represented by the PR head.",
      "The pull request is still a draft.",
      "1 check failed.",
      "macOS coverage is missing.",
      "1 actionable review thread remains.",
      "GitHub records changes requested.",
    ]));
  });

  it.each([
    ["UNSTABLE", "Linux x64", "APPROVED", "pending"],
    ["BLOCKED", "Coverage", "APPROVED", "pending"],
    ["BLOCKED", "Coverage", "REVIEW_REQUIRED", "blocked"],
    ["BLOCKED", "Linux x64", "APPROVED", "blocked"],
    ["DIRTY", "Coverage", "APPROVED", "blocked"],
  ])("separates active CI from other merge blockers for %s with %s and %s", async (mergeStateStatus, required, reviewDecision, state) => {
    const { confidence } = await inspectFixture({
      required,
      prOverrides: { mergeStateStatus, reviewDecision },
      checks: [...platformChecks, { name: "Coverage", workflowName: "CI", status: "IN_PROGRESS", conclusion: "" }],
    });
    expect(confidence.mergeReadiness.state).toBe(state);
  });

  it("keeps a failed check blocking while another check is pending", async () => {
    const { confidence } = await inspectFixture({
      checks: [...platformChecks, { name: "Lint", workflowName: "CI", status: "COMPLETED", conclusion: "FAILURE" },
        { name: "Coverage", workflowName: "CI", status: "IN_PROGRESS", conclusion: "" }],
    });
    expect(confidence.mergeReadiness).toMatchObject({ state: "blocked", blockers: ["1 check failed.", "1 check is pending."] });
  });

  it("shows unknown when rule access fails without erasing independently verified check results", async () => {
    const { confidence } = await inspectFixture({
      accessFailure: new RestrictedCliError("failed", "private response", undefined, "repository"),
    });
    expect(confidence).toMatchObject({
      state: "unavailable",
      requiredChecks: { state: "unknown", checks: [], detail: expect.stringContaining("access") },
      identity: { state: "exact" },
      mergeReadiness: { state: "unknown" },
      reviewThreadsTruncated: false,
    });
    expect(confidence.checks).toHaveLength(3);
    expect(JSON.stringify(confidence)).not.toContain("private response");
  });

  it("propagates process cleanup failures from the required read", async () => {
    const failure = new RestrictedCliError("cleanup", "cleanup failed");
    await expect(inspectFixture({ accessFailure: failure })).rejects.toBe(failure);
  });

  it("keeps missing required work separate from a checkout with no reported checks", async () => {
    const { confidence } = await inspectFixture({ checks: [] });
    expect(confidence.requiredChecks).toMatchObject({ state: "missing", checks: [{ name: "Linux x64" }] });
    expect(confidence.mergeReadiness.blockers).toContain("GitHub reported no checks for this head.");
  });

  it("accepts a legacy CLI head repository when the live base has advanced past the PR baseline", async () => {
    const { confidence } = await inspectFixture({
      prOverrides: { headRepository: { name: "codex" }, headRepositoryOwner: { login: "openai" }, baseRefOid: undefined },
    });
    expect(confidence).toMatchObject({ state: "ready", requiredChecks: { state: "passed" } });
  });

  it("keeps verified checks separate from changed-file truncation and incidental check order", async () => {
    const { confidence } = await inspectFixture({
      prOverrides: { changedFiles: 202 },
      finalOverrides: { statusCheckRollup: [...platformChecks].reverse() },
    });
    expect(confidence).toMatchObject({
      filesTruncated: true, requiredChecks: { state: "passed" }, mergeReadiness: { state: "blocked" },
    });
  });

  it("keeps verified checks separate from incomplete review evidence", async () => {
    const { confidence } = await inspectFixture({ reviewTruncated: true });
    expect(confidence).toMatchObject({
      state: "unavailable",
      unavailableReason: "GitHub review-thread evidence is truncated.",
      reviewThreadsTruncated: true,
      requiredChecks: { state: "passed" },
      mergeReadiness: {
        state: "blocked",
        blockers: expect.arrayContaining(["GitHub evidence is incomplete or truncated."]),
      },
    });
  });

  it("discovers a fork pull request and checks requirements on its authoritative base", async () => {
    const { confidence, head, runCli } = await inspectFixture({ headRepository: "contributor/codex", number: 73 });
    expect(confidence).toMatchObject({
      state: "ready",
      github: { repository: "openai/codex", number: 73, head },
      requiredChecks: { state: "passed" },
      identity: { state: "exact" },
    });
    expect(runCli.mock.calls[0]?.[1][3]).toBe(`repos/contributor/codex/commits/${head}/pulls?per_page=100`);
    expect(runCli.mock.calls[3]?.[1][3]).toBe("repos/openai/codex/branches/main");
    expect(runCli.mock.calls[1]?.[1]).toContain("github.com/openai/codex");
    expect(runCli.mock.calls[5]?.[1]).toContain("github.com/openai/codex");
    for (const index of [2, 4]) {
      expect(JSON.parse(runCli.mock.calls[index]?.[2].input ?? "{}")).toMatchObject({
        variables: { owner: "openai", name: "codex", number: 73 },
      });
    }
  });

  it.each([
    ["a same-named branch in another fork", { headRepository: { nameWithOwner: "other/codex" } }],
    ["a different remote commit", { headRefOid: "d".repeat(40) }],
    ["a different source branch", { headRefName: "new-branch" }],
    ["a retargeted PR", { baseRefName: "release" }],
    ["a changed review", { updatedAt: "2026-08-22T15:01:00Z" }],
  ])("discards the previous verdict after %s", async (_reason, finalOverrides) => {
    const { confidence } = await inspectFixture({ finalOverrides });
    expect(confidence).toMatchObject({
      state: "unavailable", github: null, identity: { state: "changed" },
      requiredChecks: { state: "unknown", checks: [] }, checks: [], mergeReadiness: { state: "blocked" },
    });
  });

  it("discards approvals if the review query belongs to another fork", async () => {
    const { confidence } = await inspectFixture({
      reviewOverrides: { headRepository: { nameWithOwner: "other/codex" } },
    });
    expect(confidence).toMatchObject({ github: null, identity: { state: "changed" }, requiredChecks: { state: "unknown" } });
  });

  it("does not keep a successful result if the last read fails or a check changes", async () => {
    const failed = await inspectFixture({ finalFailure: new RestrictedCliError("timeout", "timeout") });
    expect(failed.confidence).toMatchObject({
      state: "unavailable", github: null, checks: [], requiredChecks: { state: "unknown", checks: [] },
    });
    const changed = await inspectFixture({ finalOverrides: { statusCheckRollup: [
      { ...platformChecks[0]!, conclusion: "FAILURE" }, ...platformChecks.slice(1),
    ] } });
    expect(changed.confidence).toMatchObject({
      requiredChecks: { state: "unknown", checks: [] }, mergeReadiness: { state: "blocked" },
    });
  });

  it("withholds no-PR evidence when the local identity changes during discovery", async () => {
    const { root } = await repository();
    const runCli = vi.fn<typeof runRestrictedCli>(async () => {
      await execFileAsync("git", ["checkout", "-qb", "feature/moved"], {
        cwd: root,
      });
      return { stdout: "[]", stderr: "" };
    });

    const confidence = await inspectGitHubPreMergeConfidence(root, {}, {
      environment: async () => ({ env: { PATH: "/fake" }, pathEntries: ["/fake"] }),
      executableCandidates: async () => ["/fake/gh"],
      runCli,
    });

    expect(confidence).toMatchObject({
      state: "unavailable",
      local: { branch: "feature/moved" },
      identity: { state: "changed" },
      unavailableReason: "The local identity or selected GitHub repository changed while GitHub was checked. Refresh before relying on this result.",
    });
  });

  it("propagates an unconfirmed GitHub CLI process-tree cleanup", async () => {
    const { root } = await repository();
    const cleanupFailure = new RestrictedCliError(
      "cleanup",
      "gh stopped responding and its process tree could not be confirmed stopped.",
    );
    const runCli = vi.fn<typeof runRestrictedCli>(async () => {
      throw cleanupFailure;
    });

    await expect(inspectGitHubPreMergeConfidence(root, {}, {
      environment: async () => ({ env: { PATH: "/fake" }, pathEntries: ["/fake"] }),
      executableCandidates: async () => ["/fake/gh"],
      runCli,
    })).rejects.toBe(cleanupFailure);
  });

  it("propagates an unconfirmed initial HEAD inspection cleanup", async () => {
    const { root } = await repository();
    const cleanupFailure = new GitError(
      "operation-failed",
      "Git stopped responding, and its process tree could not be confirmed stopped.",
    );

    await expect(inspectGitHubPreMergeConfidence(root, {}, {
      runGitInspection: vi.fn(async () => { throw cleanupFailure; }),
    })).rejects.toBe(cleanupFailure);
  });

  it("propagates an unconfirmed final HEAD inspection cleanup", async () => {
    const { root, head } = await repository();
    const cleanupFailure = new GitError(
      "operation-failed",
      "Git stopped responding, and its process tree could not be confirmed stopped.",
    );
    let headInspections = 0;
    const runGitInspection = vi.fn(async () => {
      headInspections += 1;
      if (headInspections > 1) throw cleanupFailure;
      return {
        stdout: Buffer.from(`${head}\n`, "utf8"),
        stderr: Buffer.alloc(0),
        truncated: false,
      };
    });
    const runCli = vi.fn<typeof runRestrictedCli>(async () => ({
      stdout: "[]",
      stderr: "",
    }));

    await expect(inspectGitHubPreMergeConfidence(root, {}, {
      environment: async () => ({ env: { PATH: "/fake" }, pathEntries: ["/fake"] }),
      executableCandidates: async () => ["/fake/gh"],
      runGitInspection,
      runCli,
    })).rejects.toBe(cleanupFailure);
  });

  it("records a final Git inspection failure before settlement completes", async () => {
    const { root } = await repository();
    const recordedFailure = vi.fn();
    const runCli = vi.fn<typeof runRestrictedCli>(async () => {
      await rename(join(root, ".git"), join(root, ".git-moved"));
      return { stdout: "[]", stderr: "" };
    });

    await expect(inspectGitHubPreMergeConfidence(
      root,
      { recordTriggeringFailure: recordedFailure },
      {
        environment: async () => ({ env: { PATH: "/fake" }, pathEntries: ["/fake"] }),
        executableCandidates: async () => ["/fake/gh"],
        runCli,
      },
    )).rejects.toBeInstanceOf(Error);
    expect(recordedFailure).toHaveBeenCalledTimes(1);
  });

  it("withholds no-PR evidence when the selected GitHub repository changes", async () => {
    const { root } = await repository();
    const runCli = vi.fn<typeof runRestrictedCli>(async () => {
      await execFileAsync("git", [
        "remote", "set-url", "origin", "https://github.com/other/codex.git",
      ], { cwd: root });
      return { stdout: "[]", stderr: "" };
    });

    const confidence = await inspectGitHubPreMergeConfidence(root, {}, {
      environment: async () => ({ env: { PATH: "/fake" }, pathEntries: ["/fake"] }),
      executableCandidates: async () => ["/fake/gh"],
      runCli,
    });

    expect(confidence).toMatchObject({
      state: "unavailable",
      local: { branch: "feature/confidence" },
      identity: { state: "changed" },
      unavailableReason: "The local identity or selected GitHub repository changed while GitHub was checked. Refresh before relying on this result.",
    });
  });

  it("withholds green when the selected GitHub repository changes", async () => {
    const { confidence } = await inspectFixture({
      onRevalidate: async (root) => {
        await execFileAsync("git", [
          "remote", "set-url", "origin", "https://github.com/other/codex.git",
        ], { cwd: root });
      },
    });
    expect(confidence).toMatchObject({
      identity: { state: "changed" },
      requiredChecks: { state: "unknown", checks: [] },
      github: null,
      mergeReadiness: {
        state: "blocked",
        blockers: expect.arrayContaining(["The local and GitHub heads are not an exact stable match."]),
      },
    });
  });

  it("keeps an associated open PR discoverable when its remote head moved", () => {
    const discovery = gitHubPreMergeTestSupport.parseAssociatedPullRequests(
      JSON.stringify([{
        number: 73,
        state: "open",
        head: {
          ref: "feature/confidence",
          sha: "d".repeat(40),
          repo: { full_name: "contributor/codex" },
        },
        base: {
          ref: "main",
          repo: {
            full_name: "openai/codex",
            html_url: "https://github.com/openai/codex",
          },
        },
      }]),
      "contributor/codex",
      "feature/confidence",
    );

    expect(discovery).toEqual({
      number: 73,
      head: "d".repeat(40),
      baseBranch: "main",
      repositorySlug: "openai/codex",
      repositoryBaseUrl: "https://github.com/openai/codex",
    });
  });

  it("rejects unknown associated pull request states", () => {
    expect(() => gitHubPreMergeTestSupport.parseAssociatedPullRequests(
      JSON.stringify([{
        number: 73,
        state: "UNKNOWN",
        head: {
          ref: "feature/confidence",
          sha: "d".repeat(40),
          repo: { full_name: "contributor/codex" },
        },
        base: {
          ref: "main",
          repo: {
            full_name: "openai/codex",
            html_url: "https://github.com/openai/codex",
          },
        },
      }]),
      "contributor/codex",
      "feature/confidence",
    )).toThrowError("GitHub returned incomplete pull request discovery evidence.");
  });

  it("keeps unresolved Codex threads actionable and detects a changed remote head", () => {
    const evidence = gitHubPreMergeTestSupport.parseReviewThreads(
      JSON.stringify({
        data: {
          repository: {
            pullRequest: {
              number: 7,
              headRefOid: "b".repeat(40),
              updatedAt: "2026-08-22T15:00:00Z",
              reviewThreads: {
                nodes: [
                  {
                    id: "resolved",
                    isResolved: true,
                    isOutdated: false,
                    path: "src/old.ts",
                    line: 3,
                    comments: { nodes: [{ author: { login: "codex-review" }, body: "Old", url: "https://github.com/openai/codex/pull/7#discussion_r1" }] },
                  },
                  {
                    id: "actionable",
                    isResolved: false,
                    isOutdated: true,
                    path: "src/current.ts",
                    line: 12,
                    comments: { nodes: [{ author: { login: "chatgpt-codex-connector" }, body: "Revalidate the exact head.", url: "https://github.com/openai/codex/pull/7#discussion_r2" }] },
                  },
                ],
                pageInfo: { hasNextPage: false },
              },
            },
          },
        },
      }),
      "https://github.com/openai/codex",
      7,
    );

    expect(evidence.head).toBe("b".repeat(40));
    expect(evidence.threads).toEqual([
      expect.objectContaining({
        id: "actionable",
        codex: true,
        path: "src/current.ts",
        line: 12,
        url: "https://github.com/openai/codex/pull/7#discussion_r2",
        outdated: true,
      }),
    ]);
  });

  it("does not expose a review-thread URL for another pull request", () => {
    const evidence = gitHubPreMergeTestSupport.parseReviewThreads(
      JSON.stringify({
        data: {
          repository: {
            pullRequest: {
              number: 7,
              headRefOid: "b".repeat(40),
              updatedAt: "2026-08-22T15:00:00Z",
              reviewThreads: {
                nodes: [{
                  id: "cross-pull-request",
                  isResolved: false,
                  isOutdated: false,
                  path: "src/current.ts",
                  line: 12,
                  comments: { nodes: [{
                    author: { login: "chatgpt-codex-connector" },
                    body: "Review this exact pull request.",
                    url: "https://github.com/openai/codex/pull/8#discussion_r2",
                  }] },
                }],
                pageInfo: { hasNextPage: false },
              },
            },
          },
        },
      }),
      "https://github.com/openai/codex",
      7,
    );

    expect(evidence.threads).toEqual([
      expect.objectContaining({ id: "cross-pull-request", url: null }),
    ]);
  });

  it("rejects malformed review-thread collections instead of treating them as empty", () => {
    const malformed = JSON.stringify({
      data: { repository: { pullRequest: {
        number: 7,
        headRefOid: "b".repeat(40),
        updatedAt: "2026-08-22T15:00:00Z",
        reviewThreads: { pageInfo: { hasNextPage: false } },
      } } },
    });

    expect(() => gitHubPreMergeTestSupport.parseReviewThreads(
      malformed,
      "https://github.com/openai/codex",
      7,
    )).toThrowError("GitHub returned incomplete review evidence.");
  });

  it("rejects partial GraphQL review evidence containing errors", () => {
    const partial = JSON.stringify({
      errors: [{ message: "Review threads could not be loaded." }],
      data: { repository: { pullRequest: {
        number: 7,
        headRefOid: "b".repeat(40),
        updatedAt: "2026-08-22T15:00:00Z",
        reviewThreads: {
          nodes: [],
          pageInfo: { hasNextPage: false },
        },
      } } },
    });

    expect(() => gitHubPreMergeTestSupport.parseReviewThreads(
      partial,
      "https://github.com/openai/codex",
      7,
    )).toThrowError("GitHub returned malformed review evidence.");
  });

  it("treats a full bounded check page as truncated", () => {
    const details = gitHubPreMergeTestSupport.parsePullRequestObject(
      JSON.stringify({
        number: 9,
        url: "https://github.com/openai/codex/pull/9",
        state: "OPEN",
        isDraft: false,
        reviewDecision: "",
        ...pullRequestIdentity,
        headRefName: "feature/confidence",
        baseRefName: "main",
        headRefOid: "c".repeat(40),
        updatedAt: "2026-08-22T15:00:00Z",
        changedFiles: 0,
        files: [],
        statusCheckRollup: Array.from({ length: 100 }, (_, index) => ({
          name: `check-${index}`,
          status: "COMPLETED",
          conclusion: "SUCCESS",
        })),
      }),
      "https://github.com/openai/codex",
      9,
    );

    expect(details.checks).toHaveLength(100);
    expect(details.checksTruncated).toBe(true);
  });

  it("rejects successful checks with unknown lifecycle states", () => {
    const details = gitHubPreMergeTestSupport.parsePullRequestObject(
      JSON.stringify({
        number: 9,
        url: "https://github.com/openai/codex/pull/9",
        state: "OPEN",
        isDraft: false,
        reviewDecision: "",
        ...pullRequestIdentity,
        headRefName: "feature/confidence",
        baseRefName: "main",
        headRefOid: "c".repeat(40),
        updatedAt: "2026-08-22T15:00:00Z",
        changedFiles: 0,
        files: [],
        statusCheckRollup: [
          { name: "malformed", status: "BOGUS", conclusion: "SUCCESS" },
          { context: "legacy", state: "SUCCESS" },
        ],
      }),
      "https://github.com/openai/codex",
      9,
    );

    expect(details).toMatchObject({
      checks: [{ name: "legacy", state: "passed" }],
      checksTruncated: true,
    });
  });

  it("rejects missing file collections and marks rejected file rows incomplete", () => {
    const identity = {
      number: 9,
      url: "https://github.com/openai/codex/pull/9",
      state: "OPEN",
      isDraft: false,
      reviewDecision: "",
      ...pullRequestIdentity,
      headRefName: "feature/confidence",
      baseRefName: "main",
      headRefOid: "c".repeat(40),
      updatedAt: "2026-08-22T15:00:00Z",
      statusCheckRollup: [],
    };

    expect(() => gitHubPreMergeTestSupport.parsePullRequestObject(
      JSON.stringify({ ...identity, changedFiles: 1 }),
      "https://github.com/openai/codex",
      9,
    )).toThrowError("GitHub returned incomplete changed-file evidence.");

    const details = gitHubPreMergeTestSupport.parsePullRequestObject(
      JSON.stringify({
        ...identity,
        changedFiles: 1,
        files: [{
          path: "src/server/git/github-pre-merge.ts",
          additions: "4",
          deletions: 1,
        }],
      }),
      "https://github.com/openai/codex",
      9,
    );
    expect(details).toMatchObject({
      changedFiles: 1,
      files: [],
      filesTruncated: true,
    });
  });

  it("marks every changed-file count or uniqueness mismatch incomplete", () => {
    const identity = {
      number: 9,
      url: "https://github.com/openai/codex/pull/9",
      state: "OPEN",
      isDraft: false,
      reviewDecision: "",
      ...pullRequestIdentity,
      headRefName: "feature/confidence",
      baseRefName: "main",
      headRefOid: "c".repeat(40),
      updatedAt: "2026-08-22T15:00:00Z",
      statusCheckRollup: [],
    };
    const file = {
      path: "src/server/git/github-pre-merge.ts",
      additions: 4,
      deletions: 1,
    };
    const parse = (changedFiles: number, files: unknown[]) =>
      gitHubPreMergeTestSupport.parsePullRequestObject(
        JSON.stringify({ ...identity, changedFiles, files }),
        "https://github.com/openai/codex",
        9,
      );

    expect(parse(0, [file]).filesTruncated).toBe(true);
    expect(parse(2, [file, file]).filesTruncated).toBe(true);
    expect(parse(1, [file]).filesTruncated).toBe(false);
  });

  it("rejects missing, non-string, and empty base-branch evidence", () => {
    for (const baseRefName of [undefined, 42, "", "   "]) {
      expect(() => gitHubPreMergeTestSupport.parsePullRequestObject(
        JSON.stringify({
          number: 9,
          url: "https://github.com/openai/codex/pull/9",
          state: "OPEN",
          isDraft: false,
          reviewDecision: "",
          ...pullRequestIdentity,
          headRefName: "feature/confidence",
          baseRefName,
          headRefOid: "c".repeat(40),
          updatedAt: "2026-08-22T15:00:00Z",
          changedFiles: 0,
          files: [],
          statusCheckRollup: [],
        }),
        "https://github.com/openai/codex",
        9,
      )).toThrowError("GitHub returned evidence for a different pull request.");
    }
  });

  it("rejects malformed draft evidence instead of coercing it to non-draft", () => {
    expect(() => gitHubPreMergeTestSupport.parsePullRequestObject(
      JSON.stringify({
        number: 9,
        url: "https://github.com/openai/codex/pull/9",
        state: "OPEN",
        isDraft: "false",
        reviewDecision: "",
        ...pullRequestIdentity,
        headRefName: "feature/confidence",
        baseRefName: "main",
        headRefOid: "c".repeat(40),
        updatedAt: "2026-08-22T15:00:00Z",
        changedFiles: 0,
        files: [],
        statusCheckRollup: [],
      }),
      "https://github.com/openai/codex",
      9,
    )).toThrowError("GitHub returned evidence for a different pull request.");
  });

  it("rejects a pull request URL whose number differs from its evidence", () => {
    expect(() => gitHubPreMergeTestSupport.parsePullRequestObject(
      JSON.stringify({
        number: 9,
        url: "https://github.com/openai/codex/pull/8",
        state: "OPEN",
        isDraft: false,
        reviewDecision: "",
        ...pullRequestIdentity,
        headRefName: "feature/confidence",
        baseRefName: "main",
        headRefOid: "c".repeat(40),
        updatedAt: "2026-08-22T15:00:00Z",
        changedFiles: 0,
        files: [],
        statusCheckRollup: [],
      }),
      "https://github.com/openai/codex",
      9,
    )).toThrowError("GitHub returned evidence for a different pull request.");
  });

  it("rejects missing, non-string, and unknown review decisions", () => {
    for (const reviewDecision of [undefined, 42, "UNKNOWN"]) {
      expect(() => gitHubPreMergeTestSupport.parsePullRequestObject(
        JSON.stringify({
          number: 9,
          url: "https://github.com/openai/codex/pull/9",
          state: "OPEN",
          isDraft: false,
          reviewDecision,
          ...pullRequestIdentity,
          headRefName: "feature/confidence",
          baseRefName: "main",
          headRefOid: "c".repeat(40),
          updatedAt: "2026-08-22T15:00:00Z",
          changedFiles: 0,
          files: [],
          statusCheckRollup: [],
        }),
        "https://github.com/openai/codex",
        9,
      )).toThrowError("GitHub returned evidence for a different pull request.");
    }
  });

  it("treats skipped and missing platform checks as visibly incomplete", () => {
    const coverage = gitHubPreMergeTestSupport.platformCoverage([
      {
        name: "Linux x64",
        workflow: "CI",
        state: "passed",
        detailsUrl: null,
        startedAt: null,
        completedAt: null,
      },
      {
        name: "Windows x64",
        workflow: "CI",
        state: "skipped",
        detailsUrl: null,
        startedAt: null,
        completedAt: null,
      },
    ]);

    expect(coverage).toEqual([
      expect.objectContaining({ platform: "Linux", state: "passed" }),
      expect.objectContaining({ platform: "Windows", state: "skipped" }),
      expect.objectContaining({ platform: "macOS", state: "missing" }),
    ]);
  });
});
