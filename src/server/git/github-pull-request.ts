import { repositoryRoot } from "./paths";
import { readPullRequestCheckout, readPullRequestDraft } from "./github-pull-request-draft";
import { pullRequestEvidenceSchema } from "../../shared/contracts/pull-request-evidence";
import { pullRequestBody, pullRequestBodyFits, type PullRequestEvidence } from "../../shared/pull-request-draft";
import { GitError } from "./types";
import {
  executableCandidates,
  providerEnvironment,
  type ProviderEnvironment,
} from "../environment";
import {
  RestrictedCliError,
  runRestrictedCli,
  type RestrictedCliDependencies,
} from "../restricted-cli-runner";

export interface GitHubPullRequestDependencies extends RestrictedCliDependencies {
  environment?: () => Promise<ProviderEnvironment>;
  executableCandidates?: typeof executableCandidates;
  runCli?: typeof runRestrictedCli;
  verifyRepository?: () => Promise<void>;
}

interface GitHubPullRequestInput {
  title: string;
  body: string;
  evidence?: PullRequestEvidence;
  draft: boolean;
}

function cliDiscoveryCancelled(): RestrictedCliError {
  return new RestrictedCliError("timeout", "GitHub CLI discovery was cancelled.");
}

async function beforeCliDiscoveryAbort<T>(
  operation: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return await operation();
  let rejectCancellation!: (error: RestrictedCliError) => void;
  const cancellation = new Promise<never>((_resolve, reject) => {
    rejectCancellation = reject;
  });
  const onAbort = (): void => rejectCancellation(cliDiscoveryCancelled());
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    if (signal.aborted) throw cliDiscoveryCancelled();
    return await Promise.race([operation(), cancellation]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export function githubRepositorySlug(repositoryBaseUrl: string): string {
  const url = new URL(repositoryBaseUrl);
  const slug = url.pathname.replace(/^\/+|\/+$/gu, "");
  if (url.hostname !== "github.com" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(slug)) {
    throw new GitError("invalid-input", "The selected GitHub repository is invalid.");
  }
  return slug;
}

export function verifiedGitHubPullRequestUrl(
  value: string,
  repositoryBaseUrl: string,
  expectedNumber?: number,
): string | null {
  const match = /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/([1-9][0-9]*)/u.exec(value);
  if (!match) return null;
  const url = new URL(match[0]);
  const repository = new URL(repositoryBaseUrl);
  return url.origin === repository.origin
    && url.pathname.toLowerCase().startsWith(
      `${repository.pathname.toLowerCase()}/pull/`,
    )
    && (expectedNumber === undefined || Number(match[1]) === expectedNumber)
    ? url.toString()
    : null;
}

export async function resolveGitHubCli(
  dependencies: GitHubPullRequestDependencies = {},
  options: { signal?: AbortSignal } = {},
): Promise<{ executable: string; environment: NodeJS.ProcessEnv }> {
  const environment = await beforeCliDiscoveryAbort(
    dependencies.environment ?? providerEnvironment,
    options.signal,
  );
  const candidates = await beforeCliDiscoveryAbort(
    async () => await (dependencies.executableCandidates ?? executableCandidates)("gh", environment),
    options.signal,
  );
  const executable = candidates[0];
  if (!executable) {
    throw new RestrictedCliError(
      "unavailable",
      "gh is not installed or could not be started.",
    );
  }
  return { executable, environment: environment.env };
}

export async function createGitHubPullRequest(
  repositoryPath: string,
  input: GitHubPullRequestInput,
  dependencies: GitHubPullRequestDependencies = {},
): Promise<string> {
  if (input.evidence !== undefined && !pullRequestEvidenceSchema.safeParse(input.evidence).success) {
    throw new GitError("invalid-input", "The pull request evidence is invalid.");
  }
  const body = pullRequestBody(input.body, input.evidence);
  if (!pullRequestBodyFits(body)) {
    throw new GitError("invalid-input", "The pull request description is too large.");
  }
  const root = await repositoryRoot(repositoryPath);
  const expected = input.evidence?.reviewedSource ?? input.evidence?.source;
  try {
    const gh = await resolveGitHubCli(dependencies);
    const { branch, repository } = expected
      ? (await readPullRequestDraft(root, gh, { includeTemplate: false, expected }, dependencies)).source
      : await readPullRequestCheckout(root);
    await dependencies.verifyRepository?.();
    const result = await (dependencies.runCli ?? runRestrictedCli)(
      gh.executable,
      [
        "pr", "create", "--repo", `github.com/${repository}`, "--title", input.title,
        "--body-file", "-", "--head", branch,
        ...(expected ? ["--base", expected.baseBranch] : []),
        ...(input.draft ? ["--draft"] : []),
      ],
      {
        cwd: root,
        environment: gh.environment,
        input: body,
        failureMessage: "GitHub could not create the pull request. Confirm the branch is pushed and GitHub CLI is signed in.",
      },
      dependencies,
    );
    const url = verifiedGitHubPullRequestUrl(
      `${result.stdout}\n${result.stderr}`,
      `https://github.com/${repository}`,
    );
    if (!url) {
      throw new GitError(
        "operation-failed",
        "GitHub created no verifiable pull request URL.",
      );
    }
    return url;
  } catch (error) {
    if (error instanceof GitError) throw error;
    if (error instanceof RestrictedCliError && error.code === "unavailable") {
      throw new GitError(
        "operation-failed",
        "GitHub CLI is not installed. Install and sign in to gh, or use the browser pull request flow.",
      );
    }
    throw new GitError(
      "operation-failed",
      error instanceof Error
        ? error.message
        : "GitHub could not create the pull request.",
    );
  }
}
