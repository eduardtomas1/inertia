import { z } from "zod";

import {
  gitHubSlugSchema, pullRequestHeadSchema, pullRequestIdentitySchema,
  type PullRequestFollowStatus, type PullRequestIdentity,
} from "../../shared/pull-request-follow";
import { RestrictedCliError, runRestrictedCli } from "../restricted-cli-runner";
import { classifyGitHubCliFailure } from "./github-issue-report";
import { parseAssociatedPullRequests } from "./github-pre-merge";
import { githubRepositorySlug, resolveGitHubCli, type GitHubPullRequestDependencies } from "./github-pull-request";
import { readGitHubRequiredChecks } from "./github-required-checks";
import type { PullRequestObservation } from "./pull-request-follow-state";
import { inspectGitRemoteRouting } from "./remote-routing";
import { runGitInspection } from "./runner";
import { GitError } from "./types";

const QUERY = `
query FollowPullRequest($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name, followRenames: false) {
    nameWithOwner
    pullRequest(number: $number) {
      id number url state headRefOid headRefName headRepository { nameWithOwner }
      baseRefName baseRefOid mergeable mergeStateStatus reviewDecision
      latestOpinionatedReviews(first: 100, writersOnly: true) {
        totalCount pageInfo { hasNextPage }
        nodes { id state }
      }
      reviewThreads(first: 100) {
        totalCount pageInfo { hasNextPage }
        nodes { id isOutdated isResolved }
      }
    }
  }
}
`;

const branch = z.string().min(1).max(255).regex(/^[^\0\r\n]+$/u);
const nodeId = z.string().min(1).max(256);
const repositoryName = z.object({ nameWithOwner: gitHubSlugSchema });
const responseSchema = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.object({ repository: repositoryName.extend({
    pullRequest: z.object({
      id: nodeId, number: z.number().int().positive(), url: z.string().max(512),
      state: z.enum(["OPEN", "MERGED", "CLOSED"]),
      headRefOid: pullRequestHeadSchema, headRefName: branch,
      baseRefName: branch, baseRefOid: pullRequestHeadSchema,
      headRepository: repositoryName.nullable(),
      mergeable: z.enum(["MERGEABLE", "CONFLICTING", "UNKNOWN"]),
      mergeStateStatus: z.string().max(64),
      reviewDecision: z.enum(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"]).nullable(),
      latestOpinionatedReviews: z.object({
        nodes: z.array(z.object({ id: nodeId, state: z.string().max(64) })).max(100),
        pageInfo: z.object({ hasNextPage: z.boolean() }),
        totalCount: z.number().int().nonnegative(),
      }).nullable(),
      reviewThreads: z.object({
        nodes: z.array(z.object({ id: nodeId, isResolved: z.boolean(), isOutdated: z.boolean() })).max(100),
        pageInfo: z.object({ hasNextPage: z.boolean() }),
        totalCount: z.number().int().nonnegative(),
      }),
    }),
  }) }),
});

interface ReadOptions {
  signal: AbortSignal;
  deadlineAt: number;
}

interface Dependencies extends GitHubPullRequestDependencies {
  runCli?: typeof runRestrictedCli;
}

function mismatch(): GitError {
  return new GitError("operation-failed", "The repository, branch or pull request changed. Refresh Confidence before following it.");
}

export function followFailure(error: unknown): NonNullable<PullRequestFollowStatus["problem"]> {
  if (error instanceof RestrictedCliError && (error.reason === "signed-out" || error.reason === "rate-limited")) {
    return error.reason;
  }
  return "unavailable";
}

async function githubReader(cwd: string, options: ReadOptions, dependencies: Dependencies) {
  const { signal } = options;
  const gh = await resolveGitHubCli(dependencies, { signal });
  return async (args: string[], input?: string): Promise<string> => {
    const { deadlineAt } = options;
    if (signal.aborted || Date.now() >= deadlineAt) throw new RestrictedCliError("timeout", "The GitHub read timed out.");
    const result = await (dependencies.runCli ?? runRestrictedCli)(gh.executable, [...args, "--hostname", "github.com"], {
      cwd, environment: gh.environment, signal, input,
      timeoutMs: Math.min(20_000, deadlineAt - Date.now()), maxOutputBytes: 1024 * 1024,
      failureMessage: "GitHub could not check this pull request.",
      classifyFailure: classifyGitHubCliFailure,
    }, dependencies);
    return result.stdout;
  };
}

function parsePullRequest(source: string, identity: PullRequestIdentity): PullRequestObservation & { baseHead: string } {
  const { data } = responseSchema.parse(JSON.parse(source));
  const { pullRequest: pr, nameWithOwner } = data.repository;
  if (nameWithOwner.toLowerCase() !== identity.repository.toLowerCase()
    || pr.number !== identity.number
    || pr.url.toLowerCase() !== `https://github.com/${identity.repository}/pull/${identity.number}`.toLowerCase()
    || (pr.state === "OPEN" && !pr.headRepository)) throw mismatch();
  const threads = pr.reviewThreads;
  const partial = threads.pageInfo.hasNextPage || threads.totalCount !== threads.nodes.length
    || new Set(threads.nodes.map((item) => item.id)).size !== threads.nodes.length;
  const reviews = pr.latestOpinionatedReviews;
  const changeRequests = reviews && !reviews.pageInfo.hasNextPage && reviews.totalCount === reviews.nodes.length
    && new Set(reviews.nodes.map((item) => item.id)).size === reviews.nodes.length
    ? reviews.nodes.filter((item) => item.state === "CHANGES_REQUESTED").map((item) => item.id)
    : null;
  return {
    nodeId: pr.id,
    state: pr.state === "MERGED" ? "merged" : pr.state === "CLOSED" ? "closed" : "open",
    headRepository: pr.headRepository?.nameWithOwner ?? nameWithOwner,
    head: pr.headRefOid, headBranch: pr.headRefName, baseBranch: pr.baseRefName, baseHead: pr.baseRefOid,
    changeRequests,
    review: pr.reviewDecision === "CHANGES_REQUESTED" || (pr.reviewDecision === null && changeRequests?.length) ? "changes-requested"
      : pr.reviewDecision === "REVIEW_REQUIRED" ? "required" : pr.reviewDecision === "APPROVED" ? "approved"
      : changeRequests === null ? "unknown" : "none",
    unresolved: partial ? null : threads.nodes.filter((item) => !item.isResolved && !item.isOutdated).map((item) => item.id),
    conflict: pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY" ? true
      : pr.mergeable === "MERGEABLE" ? false : null,
    required: null,
    problem: partial || !changeRequests ? "incomplete" : null,
  };
}

export async function readFollowedPullRequest(
  identity: PullRequestIdentity,
  options: ReadOptions & {
    cwd: string;
    onHead: (observation: PullRequestObservation) => void;
    active: () => boolean;
  },
  dependencies: Dependencies = {},
): Promise<PullRequestObservation> {
  const { repository, number } = pullRequestIdentitySchema.parse(identity);
  const [owner, name] = repository.split("/");
  const cli = await githubReader(options.cwd, options, dependencies);
  const run = async (args: string[], input?: string): Promise<string> => {
    if (!options.active()) throw new Error("The pull request was unlinked.");
    return await cli(args, input);
  };
  const read = async () => parsePullRequest(await run(["api", "graphql", "--input", "-"],
    JSON.stringify({ query: QUERY, variables: { owner, name, number } })), identity);
  const first = await read();
  if (first.state !== "open") return first;
  options.onHead(first);
  const { head, headBranch, headRepository, baseBranch, baseHead } = first;
  let anyChecksPending = false;
  const required = await readGitHubRequiredChecks(
    { repository, number, head, headBranch, headRepository, baseBranch, baseHead }, run,
    () => { anyChecksPending = true; },
  );
  const last = await read();
  if (last.nodeId !== first.nodeId) throw mismatch();
  if (last.state !== "open") return last;
  if (last.headRepository.toLowerCase() !== headRepository.toLowerCase()) throw mismatch();
  if (required.identityChanged || last.head !== head || last.headBranch !== headBranch
    || last.baseBranch !== baseBranch || last.baseHead !== baseHead) {
    return { ...last, review: "unknown", unresolved: null, conflict: null, problem: "head-changed" };
  }
  return { ...last, required, anyChecksPending, problem: required.state === "unknown" ? "incomplete" : last.problem };
}

async function checkout(root: string, options: ReadOptions) {
  const git = async (args: string[]): Promise<string> => (await runGitInspection(root, args, {
    ...options, maxOutputBytes: 4096, failureMessage: "Check out a branch with a commit before following a pull request.",
  })).stdout.toString("utf8").trim();
  const headBranch = await git(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const head = await git(["rev-parse", "--verify", "HEAD"]);
  const { target } = await inspectGitRemoteRouting(root, headBranch, options);
  if (!target || target.forge !== "github" || !pullRequestHeadSchema.safeParse(head).success) throw mismatch();
  const headRepository = githubRepositorySlug(target.baseUrl);
  if (!gitHubSlugSchema.safeParse(headRepository).success) throw mismatch();
  return { head, headBranch, headRepository };
}

export async function verifyPullRequestToFollow(
  root: string,
  expected: PullRequestIdentity & { head: string },
  options: ReadOptions,
  read: (identity: PullRequestIdentity) => Promise<PullRequestObservation>,
  dependencies: Dependencies = {},
): Promise<{ identity: PullRequestIdentity; observation: PullRequestObservation }> {
  const { head, headBranch, headRepository } = await checkout(root, options);
  if (head !== expected.head) throw mismatch();
  const run = await githubReader(root, options, dependencies);
  const associated = parseAssociatedPullRequests(await run([
    "api", "--method", "GET", `repos/${headRepository}/commits/${head}/pulls?per_page=100`,
  ]), headRepository, headBranch);
  if (!associated || associated.number !== expected.number || associated.head !== head
    || associated.repositorySlug.toLowerCase() !== expected.repository.toLowerCase()) throw mismatch();
  const identity = pullRequestIdentitySchema.parse({
    host: "github.com", repository: associated.repositorySlug, number: associated.number,
  });
  const observation = await read(identity);
  if (observation.state !== "open") throw new GitError("operation-failed", "This pull request is no longer open.");
  const final = await checkout(root, options);
  if (observation.head !== head || observation.headBranch !== headBranch || observation.baseBranch !== associated.baseBranch
    || observation.headRepository.toLowerCase() !== headRepository.toLowerCase()
    || (observation.problem !== null && observation.problem !== "incomplete")
    || final.head !== head || final.headBranch !== headBranch
    || final.headRepository.toLowerCase() !== headRepository.toLowerCase()) throw mismatch();
  return { identity, observation };
}
