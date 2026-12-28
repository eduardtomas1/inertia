import type {
  GitHubRequiredCheck,
  GitHubRequiredChecks,
  GitPreMergeCheck,
} from "../../shared/contracts";
import { plainObject } from "../../shared/plain-object";
import { requiredCheckOutcome } from "../../shared/github-checks";
import { checkState, safeGitHubUrl } from "./github-check";

const MAX_CHECKS = 100;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const REPOSITORY = /^[a-z\d][a-z\d_-]*\/(?!\.{1,2}$)[a-z\d_.-]+$/iu;
const QUERY = `
query RequiredChecks($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name, followRenames: false) {
    nameWithOwner
    pullRequest(number: $number) {
      number state headRefOid headRefName headRepository { nameWithOwner }
      baseRefName baseRefOid
      baseRef {
        name target { oid }
        refUpdateRule { requiredStatusCheckContexts }
        rules(first: 100) {
          totalCount pageInfo { hasNextPage }
          nodes {
            type
            parameters {
              ... on RequiredStatusChecksParameters {
                requiredStatusChecks { context integrationId }
              }
            }
          }
        }
      }
      commits(last: 1) {
        nodes {
          commit {
            oid
            statusCheckRollup {
              contexts(first: 100) {
                totalCount pageInfo { hasNextPage }
                nodes {
                  __typename
                  ... on CheckRun {
                    name status conclusion detailsUrl url
                    isRequired(pullRequestNumber: $number)
                    checkSuite { app { databaseId } workflowRun { event runNumber runAttempt workflow { id } } }
                    pendingDeploymentRequest { reviewers { totalCount } }
                  }
                  ... on StatusContext {
                    context state targetUrl
                    isRequired(pullRequestNumber: $number)
                  }
                }
              }
            }
          }
        }
      }
      potentialMergeCommit { oid statusCheckRollup { contexts { totalCount } } }
    }
  }
}
`;

interface PullRequestIdentity {
  repository: string;
  number: number;
  head: string;
  headBranch: string;
  headRepository: string;
  baseBranch: string;
  baseHead?: string;
  checks?: readonly Pick<GitPreMergeCheck, "name" | "state">[];
}

type ReadGitHub = (args: string[], input?: string) => Promise<string>;
type RecordValue = Record<string, unknown>;
type ExpectedChecks = Map<string, number | null>;
type Report = GitHubRequiredCheck & {
  required: boolean;
  reportedState: GitPreMergeCheck["state"];
  run?: { key: string; number: number; attempt: number };
};
type ReadResult = GitHubRequiredChecks & { identityChanged?: true };

export function unknownRequiredChecks(detail: string): GitHubRequiredChecks {
  return { state: "unknown", detail, checks: [] };
}

function changed(): ReadResult {
  return {
    ...unknownRequiredChecks("The pull request, branch or repository changed during the check. Refresh to try again."),
    identityChanged: true,
  };
}

function json(source: string): unknown {
  try {
    return JSON.parse(source);
  } catch {
    return null;
  }
}

function completePage(value: unknown): RecordValue[] | null {
  if (!plainObject(value) || !plainObject(value.pageInfo) || value.pageInfo.hasNextPage !== false
    || !Array.isArray(value.nodes) || value.nodes.length > MAX_CHECKS
    || value.totalCount !== value.nodes.length || !value.nodes.every(plainObject)) return null;
  return value.nodes;
}

function checkName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 240
    && value.trim() === value && !/[\0\r\n]/u.test(value);
}

function positiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

function addRule(expected: ExpectedChecks, context: unknown, source: unknown): boolean {
  if (!checkName(context) || !(source === null || source === -1 || positiveInteger(source))) return false;
  const previous = expected.get(context);
  const app = source === -1 ? null : source;
  if (previous && app && previous !== app) return false;
  expected.set(context, previous ?? app);
  return expected.size <= MAX_CHECKS;
}

function branchChecks(branch: RecordValue): ExpectedChecks | null {
  const expected: ExpectedChecks = new Map();
  if (typeof branch.protected !== "boolean") return null;
  const config = plainObject(branch.protection) ? branch.protection.required_status_checks : undefined;
  if (!branch.protected && config === undefined) return expected;
  if (!plainObject(config) || !Array.isArray(config.contexts) || !Array.isArray(config.checks)
    || config.checks.length > MAX_CHECKS || config.contexts.length > MAX_CHECKS) return null;
  for (const check of config.checks) {
    if (!plainObject(check) || !addRule(expected, check.context, check.app_id)) return null;
  }
  if (expected.size !== new Set(config.contexts).size
    || !config.contexts.every((context) => checkName(context) && expected.has(context))
    || (expected.size && (!branch.protected || config.enforcement_level === "off"))) return null;
  return expected;
}

function includeRulesets(expected: ExpectedChecks, ref: RecordValue): boolean {
  const rules = completePage(ref.rules);
  if (!rules) return false;
  for (const rule of rules) {
    if (typeof rule.type !== "string" || !rule.type || rule.type === "REQUIRED_WORKFLOW_STATUS_CHECKS"
      || rule.type === "WORKFLOWS") return false;
    if (rule.type !== "REQUIRED_STATUS_CHECKS") continue;
    if (!plainObject(rule.parameters) || !Array.isArray(rule.parameters.requiredStatusChecks)
      || rule.parameters.requiredStatusChecks.length > MAX_CHECKS) return false;
    for (const check of rule.parameters.requiredStatusChecks) {
      if (!plainObject(check) || !addRule(expected, check.context, check.integrationId)) return false;
    }
  }
  if (ref.refUpdateRule === null) return true;
  if (!plainObject(ref.refUpdateRule)) return false;
  const contexts = ref.refUpdateRule.requiredStatusCheckContexts;
  if (contexts === null) return true;
  return Array.isArray(contexts) && contexts.length <= MAX_CHECKS
    && contexts.every((name) => checkName(name) && expected.has(name));
}

function parseReport(node: RecordValue, repositoryBaseUrl: string): Report | null {
  const run = node.__typename === "CheckRun";
  if (!run && node.__typename !== "StatusContext") return null;
  const name = run ? node.name : node.context;
  if (!checkName(name) || typeof node.isRequired !== "boolean") return null;
  if (run
    ? typeof node.status !== "string" || !node.status || !(node.conclusion === null || typeof node.conclusion === "string")
    : typeof node.state !== "string" || !["SUCCESS", "FAILURE", "ERROR", "EXPECTED", "PENDING"].includes(node.state)) return null;
  const state = checkState(run ? { status: node.status, conclusion: node.conclusion } : { state: node.state });
  if (!state) return null;
  let sourceAppId: number | null = null;
  let workflowRun: Report["run"];
  let approval = false;
  if (run) {
    if (!plainObject(node.checkSuite)) return null;
    const app = node.checkSuite.app;
    if (app !== null) {
      if (!plainObject(app) || !positiveInteger(app.databaseId)) return null;
      sourceAppId = app.databaseId;
    }
    const execution = node.checkSuite.workflowRun;
    if (sourceAppId && plainObject(execution) && plainObject(execution.workflow)
      && checkName(execution.workflow.id) && checkName(execution.event)
      && positiveInteger(execution.runNumber) && positiveInteger(execution.runAttempt)) {
      workflowRun = {
        key: JSON.stringify([sourceAppId, name, execution.workflow.id, execution.event]),
        number: execution.runNumber,
        attempt: execution.runAttempt,
      };
    }
    const deployment = node.pendingDeploymentRequest;
    if (deployment !== null) {
      if (!plainObject(deployment) || !plainObject(deployment.reviewers)
        || !Number.isSafeInteger(deployment.reviewers.totalCount) || Number(deployment.reviewers.totalCount) < 0) return null;
      approval = Number(deployment.reviewers.totalCount) > 0;
    }
    if (node.conclusion === "ACTION_REQUIRED") approval = true;
  }
  return {
    name,
    sourceAppId,
    run: workflowRun,
    state: approval ? "approval" : state,
    reportedState: state,
    required: node.isRequired,
    detailsUrl: safeGitHubUrl(run ? node.detailsUrl : node.targetUrl, repositoryBaseUrl)
      ?? (run ? safeGitHubUrl(node.url, repositoryBaseUrl) : null),
  };
}

function latestRuns(reports: Report[]): Report[] {
  const latest = new Map<string, NonNullable<Report["run"]>>();
  for (const { run } of reports) {
    if (!run) continue;
    const previous = latest.get(run.key);
    if (!previous || run.number > previous.number
      || (run.number === previous.number && run.attempt > previous.attempt)) latest.set(run.key, run);
  }
  return reports.filter(({ run }) => {
    if (!run) return true;
    const current = latest.get(run.key);
    return current?.number === run.number && current.attempt === run.attempt;
  });
}

function summarize(expected: ExpectedChecks, reports: Report[], prChecksUrl: string): GitHubRequiredChecks {
  if (reports.some((report) => report.required && !expected.has(report.name))) {
    return unknownRequiredChecks("GitHub reported a requirement that was missing from the base branch rules.");
  }
  if (expected.size === 0) {
    return { state: "none", detail: "The base branch has no required status checks.", checks: [] };
  }
  const checks: GitHubRequiredCheck[] = [];
  let wrongSource = false;
  for (const [name, sourceAppId] of expected) {
    const named = reports.filter((report) => report.name === name);
    const matching = named.filter((report) => sourceAppId === null || report.sourceAppId === sourceAppId);
    if (sourceAppId !== null && named.some((report) => report.required
      && (report.sourceAppId === null || (matching.length > 0 && report.sourceAppId !== sourceAppId)))) {
      checks.push({ name, sourceAppId, state: "unknown", detailsUrl: prChecksUrl });
      continue;
    }
    if (!matching.length) {
      wrongSource ||= named.length > 0;
      checks.push({ name, sourceAppId, state: "missing", detailsUrl: prChecksUrl });
      continue;
    }
    if (matching.some((report) => !report.required)) {
      return unknownRequiredChecks("The reported checks disagree with GitHub’s base branch requirements.");
    }
    for (const report of matching) {
      checks.push({ name, sourceAppId, state: report.state, detailsUrl: report.detailsUrl ?? prChecksUrl });
    }
  }
  const outcome = requiredCheckOutcome(checks);
  if (outcome === "failed") {
    return { state: "failed", detail: "A required check failed or was cancelled.", checks };
  }
  if (outcome === "unknown") {
    return { state: "unknown", detail: "GitHub could not verify the app that reported a required check.", checks };
  }
  if (outcome === "missing") {
    const detail = wrongSource
      ? "A matching name was reported without the required GitHub App."
      : "A required check has not reported for this commit.";
    return { state: "missing", detail, checks };
  }
  if (outcome === "pending") {
    return { state: "pending", detail: "Waiting for required checks or approval.", checks };
  }
  const detail = checks.some(({ state }) => state === "skipped" || state === "neutral")
    ? "GitHub accepts skipped and neutral results for required checks."
    : "All required checks passed for this commit.";
  return { state: "passed", detail, checks };
}

function repositoryMatches(value: unknown, slug: string): boolean {
  return plainObject(value) && typeof value.nameWithOwner === "string"
    && value.nameWithOwner.toLowerCase() === slug.toLowerCase();
}

function checkResults(checks: readonly Pick<GitPreMergeCheck, "name" | "state">[]): string {
  return JSON.stringify(checks.map(({ name, state }) => JSON.stringify([name, state])).sort());
}

export function sameCheckResults(
  left: readonly Pick<GitPreMergeCheck, "name" | "state">[],
  right: readonly Pick<GitPreMergeCheck, "name" | "state">[],
): boolean {
  return checkResults(left) === checkResults(right);
}

function parseRequiredChecks(
  identity: PullRequestIdentity,
  expected: ExpectedChecks,
  branchTip: string,
  response: unknown,
  onPending?: () => void,
): ReadResult {
  if (!plainObject(response) || (response.errors !== undefined
    && (!Array.isArray(response.errors) || response.errors.length > 0))
    || !plainObject(response.data) || !plainObject(response.data.repository)
    || !plainObject(response.data.repository.pullRequest)) {
    return unknownRequiredChecks("GitHub could not return complete branch rules and check results.");
  }
  const repository = response.data.repository;
  const pr = response.data.repository.pullRequest;
  if (!repositoryMatches(repository, identity.repository) || pr.number !== identity.number || pr.state !== "OPEN"
    || pr.headRefOid !== identity.head || pr.headRefName !== identity.headBranch
    || !repositoryMatches(pr.headRepository, identity.headRepository)
    || pr.baseRefName !== identity.baseBranch || (identity.baseHead && pr.baseRefOid !== identity.baseHead)
    || !plainObject(pr.baseRef) || pr.baseRef.name !== identity.baseBranch
    || !plainObject(pr.baseRef.target) || pr.baseRef.target.oid !== branchTip) return changed();
  if (!includeRulesets(expected, pr.baseRef)) {
    return unknownRequiredChecks("GitHub’s base branch requirements are incomplete or unsupported.");
  }
  if (!plainObject(pr.commits) || !Array.isArray(pr.commits.nodes)
    || pr.commits.nodes.length !== 1 || !plainObject(pr.commits.nodes[0])
    || !plainObject(pr.commits.nodes[0].commit) || pr.commits.nodes[0].commit.oid !== identity.head) return changed();
  const rollup = pr.commits.nodes[0].commit.statusCheckRollup;
  const nodes = rollup === null ? [] : plainObject(rollup) ? completePage(rollup.contexts) : null;
  if (!nodes) return unknownRequiredChecks("GitHub’s check results are incomplete or truncated.");
  const merge = pr.potentialMergeCommit;
  if (merge !== null && (!plainObject(merge) || (merge.oid !== identity.head && merge.statusCheckRollup !== null
    && (!plainObject(merge.statusCheckRollup) || !plainObject(merge.statusCheckRollup.contexts)
      || merge.statusCheckRollup.contexts.totalCount !== 0)))) {
    return unknownRequiredChecks("Check GitHub for results on the test merge commit before relying on this head.");
  }
  const repositoryBaseUrl = `https://github.com/${identity.repository}`;
  const reports: Report[] = [];
  for (const node of nodes) {
    const report = parseReport(node, repositoryBaseUrl);
    if (!report) return unknownRequiredChecks("GitHub returned an incomplete check or status.");
    reports.push(report);
  }
  const reported = reports.map(({ name, reportedState }) => ({ name, state: reportedState }));
  if (identity.checks && !sameCheckResults(identity.checks, reported)) {
    return unknownRequiredChecks("Check results changed during the refresh. Refresh to check the latest results.");
  }
  const current = latestRuns(reports);
  if (current.some(({ state }) => state === "pending" || state === "approval")) onPending?.();
  return summarize(expected, current, `${repositoryBaseUrl}/pull/${identity.number}/checks`);
}

export async function readGitHubRequiredChecks(
  identity: PullRequestIdentity,
  run: ReadGitHub,
  onPending?: () => void,
): Promise<ReadResult> {
  const { repository, number, baseBranch, headRepository, head, headBranch } = identity;
  if (!REPOSITORY.test(repository) || !REPOSITORY.test(headRepository)
    || !SHA.test(head) || !Number.isSafeInteger(number) || number < 1
    || !headBranch || !baseBranch || baseBranch.length > 255 || /[\0\r\n\uD800-\uDFFF]|\.\./u.test(baseBranch)
    || baseBranch === ".") return changed();
  const branch = json(await run(["api", "--method", "GET",
    `repos/${repository}/branches/${encodeURIComponent(baseBranch)}`]));
  if (!plainObject(branch) || !plainObject(branch.commit) || typeof branch.commit.sha !== "string"
    || !SHA.test(branch.commit.sha)) return unknownRequiredChecks("GitHub did not return the base branch.");
  if (branch.name !== baseBranch) return changed();
  const expected = branchChecks(branch);
  if (!expected) return unknownRequiredChecks("GitHub could not confirm all required checks and their source apps.");
  const [owner, name] = repository.split("/");
  const response = await run(["api", "graphql", "--input", "-"], JSON.stringify({
    query: QUERY, variables: { owner, name, number },
  }));
  return parseRequiredChecks(identity, expected, branch.commit.sha, json(response), onPending);
}
