import { useState } from "react";
import type { Conversation, GitStatusSnapshot, Project } from "@shared/contracts";

import { rootGitMutationScope } from "../../utils/workspaceGit";

export function useGitDialogs({ project, conversation, gitStatus, reportError }: {
  project: Project | null;
  conversation: Conversation | null;
  gitStatus: GitStatusSnapshot | null;
  reportError: (message: string) => void;
}) {
  const [pullRequestOpen, setPullRequestOpen] = useState(false);
  // History belongs to the chat it was opened from; switching chats hides it.
  const [historyOwner, setHistoryOwner] = useState<string | null>(null);
  const owner = `${project?.id ?? ""}:${conversation?.id ?? ""}`;
  const repository = rootGitMutationScope(gitStatus);
  return {
    owner,
    repository,
    pullRequestOpen,
    openPullRequest: (): void => {
      if (!project) return;
      if (!repository) {
        reportError("Refresh repository status before opening a pull request.");
        return;
      }
      setPullRequestOpen(true);
    },
    closePullRequest: () => setPullRequestOpen(false),
    historyOpen: historyOwner === owner,
    openHistory: () => setHistoryOwner(owner),
    closeHistory: () => setHistoryOwner(null),
  };
}

export type GitDialogsController = ReturnType<typeof useGitDialogs>;
