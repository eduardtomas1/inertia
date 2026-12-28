const shared = String.raw`
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { head: initialHead, phase } = JSON.parse(readFileSync(join(__dirname, "..", "data", "pr-observation.json"), "utf8"));
const print = value => process.stdout.write(JSON.stringify(value));
const repository = "acme/widgets";
const head = phase === "new-head" ? "f".repeat(40) : initialHead;
const failed = phase === "failed" || phase === "new-head";
const checks = [
  { name: "merge-ready", workflowName: "CI", status: "COMPLETED", conclusion: failed ? "FAILURE" : "SUCCESS" },
  { name: "Optional preview", workflowName: "CI", status: "COMPLETED", conclusion: "SKIPPED" },
];
const pr = {
  id: "PR_834", number: 834, url: "https://github.com/acme/widgets/pull/834",
  title: "Verify release checks", state: phase === "merged" ? "MERGED" : "OPEN",
  headRefName: "release/validation", headRefOid: head, headRepository: { nameWithOwner: repository },
  baseRefName: "main", baseRefOid: "c".repeat(40), updatedAt: "2026-10-12T08:12:30Z",
  mergeStateStatus: phase === "conflict" ? "DIRTY" : "CLEAN",
  mergeable: phase === "conflict" ? "CONFLICTING" : "MERGEABLE",
  reviewDecision: phase === "review" ? "CHANGES_REQUESTED" : "APPROVED",
};
`;
export const prSource = shared + String.raw`
print({ ...pr, isDraft: false, statusCheckRollup: checks,
  body: "Verify release checks", changedFiles: 1, files: [{ path: "sample.ts", additions: 1, deletions: 1 }] });
`;
export const apiSource = shared + String.raw`
if (phase === "signed-out") {
  process.stderr.write("HTTP 401: Bad credentials");
  process.exitCode = 1;
} else if (process.argv.includes("graphql")) {
  const request = JSON.parse(readFileSync(0, "utf8"));
  const page = nodes => ({ nodes, totalCount: nodes.length, pageInfo: { hasNextPage: false } });
  const required = {
    baseRef: { name: "main", target: { oid: pr.baseRefOid }, refUpdateRule: { requiredStatusCheckContexts: ["merge-ready"] }, rules: page([]) },
    potentialMergeCommit: null,
    commits: { nodes: [{ commit: { oid: head, statusCheckRollup: {
      contexts: page(checks.map(check => ({
        ...check, __typename: "CheckRun", checkSuite: { app: { databaseId: 7 } },
        pendingDeploymentRequest: null, isRequired: check.name === "merge-ready",
        detailsUrl: "https://github.com/acme/widgets/actions/runs/19/job/7",
      }))),
    } } }] },
  };
  const fields = request.query.includes("RequiredChecks") ? required : {
    reviewThreads: page([]),
    latestOpinionatedReviews: page(phase === "review" ? [{ id: "review", state: "CHANGES_REQUESTED" }] : []),
  };
  print({ data: { repository: { nameWithOwner: repository, pullRequest: { ...pr, ...fields } } } });
} else if (process.argv.some(arg => arg.endsWith("/branches/main"))) {
  print({ name: "main", protected: true, commit: { sha: pr.baseRefOid },
    protection: { required_status_checks: { contexts: ["merge-ready"], checks: [{ context: "merge-ready", app_id: 7 }] } } });
} else {
  print([{ number: pr.number, state: "open", head: { ref: pr.headRefName, sha: head, repo: { full_name: repository } },
    base: { ref: "main", repo: { full_name: repository, html_url: "https://github.com/" + repository } } }]);
}
`;
