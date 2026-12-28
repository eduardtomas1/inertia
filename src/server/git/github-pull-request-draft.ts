import { pullRequestSourceSchema } from "../../shared/contracts/pull-request-draft";
import { plainObject } from "../../shared/plain-object";
import {
  MAX_PULL_REQUEST_TEMPLATE_BYTES,
  PULL_REQUEST_HEAD_MISMATCH,
  PULL_REQUEST_SOURCE_CHANGED,
  TEMPLATE_PATHS,
  samePullRequestSource,
  validTemplateBody,
  type PullRequestDraft,
  type PullRequestSource,
} from "../../shared/pull-request-draft";
import { RestrictedCliError, runRestrictedCli, type RestrictedCliDependencies } from "../restricted-cli-runner";
import { inspectGitRemoteRouting } from "./remote-routing";
import { runGitInspection } from "./runner";
import { GitError } from "./types";

type Checkout = Pick<PullRequestSource, "branch" | "head" | "repository" | "remote">;
type GitHubCli = { executable: string; environment: NodeJS.ProcessEnv };
type Options = { includeTemplate: boolean; signal?: AbortSignal; expected?: PullRequestSource };
type TemplateBlob = { path: string; oid: string; size: number };

const templateFields = TEMPLATE_PATHS.map((path, index) =>
  `template${index}: file(path: "${path}") { path mode type size oid }`).join("\n");

function draftQuery(templates: boolean, blob: boolean): string {
  return `query PullRequestDraft($owner: String!, $name: String!, $head: String!${blob ? ", $oid: GitObjectID!" : ""}) {
    repository(owner: $owner, name: $name) {
      id nameWithOwner
      head: ref(qualifiedName: $head) { name target { ... on Commit { oid } } }
      defaultBranchRef { name target { ... on Commit { oid ${templates ? templateFields : ""} } } }
      ${blob ? "blob: object(oid: $oid) { ... on Blob { oid byteSize isBinary isTruncated text } }" : ""}
    }
  }`;
}

function changedSource(): GitError {
  return new GitError("conflict", PULL_REQUEST_SOURCE_CHANGED);
}

function unavailable(): GitError {
  return new GitError("operation-failed", "Could not verify the GitHub branches. Check your GitHub CLI sign-in and try again.");
}

export async function readPullRequestCheckout(root: string, signal?: AbortSignal): Promise<Checkout> {
  const options = { signal, maxOutputBytes: 512, failureMessage: "Check out a branch with a commit before preparing a pull request." };
  const branchRef = (await runGitInspection(root, ["symbolic-ref", "--quiet", "HEAD"], options)).stdout.toString("utf8").trimEnd();
  if (!branchRef.startsWith("refs/heads/")) throw unavailable();
  const branch = branchRef.slice("refs/heads/".length);
  const head = (await runGitInspection(root, ["rev-parse", "--verify", "HEAD"], options)).stdout.toString("utf8").trimEnd();
  const { target } = await inspectGitRemoteRouting(root, branch, { signal });
  if (target?.forge !== "github" || !/^https:\/\/github\.com\/[a-z0-9_-]+\/(?!\.{1,2}$)[a-z0-9_.-]+$/iu.test(target.baseUrl)) {
    throw new GitError("invalid-input", "Choose a GitHub remote or use the browser pull request flow for this remote.");
  }
  return { branch, head, repository: target.baseUrl.slice("https://github.com/".length).toLowerCase(), remote: target.remoteName };
}

function assertCheckout(actual: Checkout, expected: Checkout): void {
  if (actual.head !== expected.head || actual.branch !== expected.branch
    || actual.remote !== expected.remote || actual.repository !== expected.repository) throw changedSource();
}

function parseRepository(stdout: string, checkout: Checkout) {
  let response: unknown;
  try {
    response = JSON.parse(stdout);
  } catch {
    throw unavailable();
  }
  if (!plainObject(response) || response.errors !== undefined
    || !plainObject(response.data) || !plainObject(response.data.repository)) throw unavailable();
  const repository = response.data.repository;
  const { defaultBranchRef: base, head } = repository;
  if (typeof repository.nameWithOwner !== "string" || !plainObject(base) || !plainObject(base.target)) throw unavailable();
  if (repository.nameWithOwner.toLowerCase() !== checkout.repository) {
    throw new GitError("conflict", "The GitHub repository moved. Update the remote and check the revision again.");
  }
  if (!plainObject(head) || head.name !== checkout.branch
    || !plainObject(head.target) || head.target.oid !== checkout.head) {
    throw new GitError("conflict", PULL_REQUEST_HEAD_MISMATCH);
  }
  if (checkout.branch === base.name) {
    throw new GitError("invalid-input", "Choose a branch other than the GitHub default branch.");
  }
  const parsed = pullRequestSourceSchema.safeParse({
    ...checkout,
    repositoryId: repository.id,
    baseBranch: base.name,
    baseHead: base.target.oid,
  });
  if (!parsed.success) throw unavailable();
  return { source: parsed.data, base: base.target, blob: repository.blob };
}

function findTemplate(base: Record<string, unknown>): TemplateBlob | null | "unavailable" {
  let skipped = false;
  for (const [index, path] of TEMPLATE_PATHS.entries()) {
    const file = base[`template${index}`];
    if (file === null) continue;
    if (plainObject(file) && file.path === path && file.type === "blob"
      && (file.mode === 0o100644 || file.mode === 0o100755)
      && typeof file.oid === "string" && /^[0-9a-f]{40}$/u.test(file.oid)
      && typeof file.size === "number" && Number.isSafeInteger(file.size)
      && file.size > 0 && file.size <= MAX_PULL_REQUEST_TEMPLATE_BYTES) {
      return { path, oid: file.oid, size: file.size };
    }
    skipped = true;
  }
  return skipped ? "unavailable" : null;
}

function readTemplate(blob: unknown, file: TemplateBlob): PullRequestDraft["template"] {
  if (!plainObject(blob) || blob.oid !== file.oid || blob.byteSize !== file.size
    || blob.isBinary !== false || blob.isTruncated !== false || typeof blob.text !== "string"
    || Buffer.byteLength(blob.text) !== file.size || !validTemplateBody(blob.text)) return null;
  return { path: file.path, body: blob.text.replace(/\r\n?/gu, "\n") };
}

export async function readPullRequestDraft(
  root: string,
  gh: GitHubCli,
  { signal, includeTemplate, expected }: Options,
  dependencies: RestrictedCliDependencies & { runCli?: typeof runRestrictedCli } = {},
): Promise<PullRequestDraft> {
  const checkout = await readPullRequestCheckout(root, signal);
  if (expected) assertCheckout(checkout, expected);
  const [owner, name] = checkout.repository.split("/");
  const read = async (oid?: string) => {
    try {
      const { stdout } = await (dependencies.runCli ?? runRestrictedCli)(
        gh.executable, ["api", "graphql", "--hostname", "github.com", "--input", "-"],
        {
          cwd: root,
          environment: gh.environment,
          signal,
          timeoutMs: 20_000,
          maxOutputBytes: 128 * 1024,
          input: JSON.stringify({
            query: draftQuery(includeTemplate && !oid, Boolean(oid)),
            variables: { owner, name, head: `refs/heads/${checkout.branch}`, oid },
          }),
          failureMessage: "Unable to read the pull request source from GitHub.",
        },
        dependencies,
      );
      return parseRepository(stdout, checkout);
    } catch (error) {
      if (error instanceof GitError
        || error instanceof RestrictedCliError && (error.code === "cleanup" || error.code === "unavailable")) throw error;
      throw unavailable();
    }
  };
  const { source, base } = await read();
  if (expected && !samePullRequestSource(source, expected)) throw changedSource();
  const candidate = includeTemplate ? findTemplate(base) : null;
  let template: PullRequestDraft["template"] = null;
  if (candidate && candidate !== "unavailable") {
    const result = await read(candidate.oid);
    if (!samePullRequestSource(source, result.source)) throw changedSource();
    template = readTemplate(result.blob, candidate);
  }
  assertCheckout(await readPullRequestCheckout(root, signal), checkout);
  return { source, template, templateUnavailable: candidate !== null && !template };
}
