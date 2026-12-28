import { Suspense } from "react";
import type { Conversation, Project } from "@shared/contracts";

import type { CommitDialogProps } from "../CommitDialog";
import { loadCommitDialog } from "../lazySurfaceLoaders";
import { LoadingMark } from "../ui";
import type { AppLayoutActions, RepositoryState } from "./types";
import type { GitDialogsController } from "./useGitDialogs";
import { lazySurface } from "../lazySurface";
import { failedDialog } from "../surfaceFailure";

const RootCommitDialog = lazySurface(async () => ({
  default: (await loadCommitDialog()).RootCommitDialog,
}), failedDialog("The commit review"));
const PullRequestDialog = lazySurface(() => import("../PullRequestDialog"), failedDialog("The pull request form"));
const GitHistoryPanel = lazySurface(() => import("../GitHistoryPanel"), failedDialog("Git history"));

export function GitDialogs({
  dialogs,
  project,
  conversation,
  repository: { gitStatus, ...review },
  reviewSummary,
  busyAction,
  commitOpen,
  onCloseCommit,
  onError,
  actions,
}: {
  dialogs: GitDialogsController;
  project: Project | null;
  conversation: Conversation | null;
  repository: RepositoryState;
  reviewSummary: CommitDialogProps["reviewSummary"];
  busyAction: string | null;
  commitOpen: boolean;
  onCloseCommit: () => void;
  onError: (message: string) => void;
  actions: AppLayoutActions;
}): React.JSX.Element {
  const { owner, repository } = dialogs;
  return (
    <>
      {commitOpen && (
        <Suspense fallback={<LoadingMark label="Preparing commit review" />}>
          <RootCommitDialog
            owner={owner}
            revision={review.commitReviewRevision}
            status={gitStatus}
            reviewStates={review.reviewStates}
            busy={busyAction === "git.commit" || busyAction === "git.push"}
            reviewSummary={reviewSummary}
            loadReview={review.loadCommitReview}
            discardReview={review.discardCommitReview}
            onClose={onCloseCommit}
            onError={onError}
            onCommit={actions.commit}
          />
        </Suspense>
      )}
      {dialogs.historyOpen && project && (
        <Suspense fallback={null}>
          <GitHistoryPanel
            open
            projectId={project.id}
            conversationId={conversation?.id}
            {...(repository ? { repositoryPath: repository.repositoryPath, authorityRef: repository.authorityRef } : {})}
            branch={gitStatus?.branch ?? null}
            run={actions.run}
            onClose={dialogs.closeHistory}
          />
        </Suspense>
      )}
      {dialogs.pullRequestOpen && project && (
        <Suspense fallback={null}>
          <PullRequestDialog
            open
            initialTitle={conversation?.title ?? gitStatus?.branch ?? "Pull request"}
            target={repository ? JSON.stringify([gitStatus?.branch, gitStatus?.pullRequest?.remoteName]) : undefined}
            revision={JSON.stringify([gitStatus?.upstream, gitStatus?.ahead, gitStatus?.behind])}
            busy={busyAction === "git.pr.create" || busyAction === "git.pr.open"}
            projectId={project.id}
            conversationId={conversation?.id}
            repositoryPath="."
            authorityRef={repository?.authorityRef}
            forge={gitStatus?.pullRequest?.forge ?? "github"}
            run={actions.run}
            onClose={dialogs.closePullRequest}
          />
        </Suspense>
      )}
    </>
  );
}
