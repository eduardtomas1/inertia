export {
  GitError,
  type GitRepositoryStatus,
  type GitUnifiedDiff,
} from "./git/types";
export { getRepositoryStatus, repositoryChangeCounts } from "./git/status";
export {
  captureGitArtifactState,
  compareGitSnapshots,
} from "./git/artifacts";
export { getUnifiedDiff } from "./git/diff";
export {
  createBranch,
  inspectBranchCleanupOutcome,
  listBranches,
  switchBranch,
} from "./git/branches";
export {
  createWorktreeWithOwnershipReceipt,
  inspectOwnedWorktreeCleanupState,
  inspectUnacknowledgedWorktreeCreation,
  preflightWorktreeFilesystemIdentity,
  type OwnedWorktreeCreationHooks,
  type RegisteredWorktreeIdentity,
  removeOwnedWorktree,
} from "./git/worktrees";
export { commitReviewedChanges } from "./git/commits";
export { recoverReviewedCommitTransaction } from "./git/commit-recovery";
export {
  prepareGitCommitReview,
  renderGitCommitReviewDiff,
  gitCommitReviewFingerprintsEqual,
  gitCommitReviewStatusMatches,
} from "./git/commit-review";
export {
  getPullRequestCreateUrl,
  fetchRepository,
  pullRepository,
  pushCurrentBranch,
} from "./git/remotes";
export {
  createGitHubPullRequest,
} from "./git/github-pull-request";
export {
  inspectGitHubPreMergeConfidence,
} from "./git/github-pre-merge";
export {
  GitHubPullRequestStatusError,
  inspectGitHubPullRequestStatus,
  type GitHubPullRequestLookup,
} from "./git/github-pull-request-status";
export {
  inspectDiffSelection,
  revertDiffSelection,
  undoDiffSelection,
} from "./git/reversal";
