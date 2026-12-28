import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CloudDownload,
  CloudUpload,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  Info,
  RefreshCw,
  TriangleAlert,
  UsersRound,
} from "lucide-react";

import type {
  DiffReviewNote,
  DiffReviewState,
  WorkspaceGitDiffSnapshot,
  WorkspaceGitRepositorySnapshot,
  WorkspaceGitSnapshot,
  ServerEvent,
} from "@shared/contracts";
import { GIT_INDEX_REFRESH_WARNING } from "@shared/git-staging";
import { useParsedUnifiedDiff } from "../hooks/useParsedUnifiedDiff";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import { headerGitActions } from "../utils/headerGitActions";
import {
  retainedDiffLock,
  type RetainedDiffValidation,
} from "../utils/retainedDiffLock";
import {
  parseWorkspaceGitIdentity,
  workspaceGitFile,
  workspaceGitOpenFilePath,
  workspaceGitIdentity,
  workspaceGitRepositoryLabel,
  type WorkspaceChangesRequest,
  type WorkspaceGitFileIdentity,
} from "../utils/workspaceGit";
import {
  changedFileStatusCode,
  ChangesPanel,
  type ChangesAccordion,
  type ChangesPanelProps,
  type DiffSelection,
} from "./ChangesPanel";
import { WorkspaceRepositoryFileList } from "./WorkspaceRepositoryFileList";
import { HintButton } from "./HintButton";
import { CommitDialog } from "./CommitDialog";
import {
  confidenceTitle,
  RepositoryScopeActions,
  type MergeDialogRequest,
} from "./RepositoryScopeActions";
import { TooltipText } from "./TooltipText";
import { lazySurface } from "./lazySurface";
import { failedControl, failedDialog } from "./surfaceFailure";
import type { ReviewTeamContext } from "./review-team/useReviewTeam";

const ReviewTeamDialog = lazySurface(
  () => import("./review-team/ReviewTeamDialog"), failedDialog("Review teams"),
);

const PreMergeConfidenceLauncher = lazySurface(async () => {
  const module = await import("./PreMergeConfidenceLauncher");
  return { default: module.PreMergeConfidenceLauncher };
}, failedControl("The pre-merge check"));

type ForwardedChangesProps = Omit<
  ChangesPanelProps,
  | "files"
  | "diff"
  | "selectedPath"
  | "loading"
  | "fileNavigator"
  | "compactFileNavigator"
  | "scopeNavigator"
  | "notice"
  | "headerMetrics"
  | "emptyState"
  | "diffEmptyState"
  | "capabilities"
  | "repositoryPath"
  | "reviewScope"
  | "reviewLock"
  | "onSelectFile"
  | "onOpenFile"
  | "onRefresh"
>;

export interface WorkspaceChangesPanelProps extends ForwardedChangesProps {
  projectName: string;
  reviewTeams?: ReviewTeamContext;
  snapshot: WorkspaceGitSnapshot | null;
  loading?: boolean;
  statusError?: string | null;
  statusStale?: boolean;
  onRefresh: () => void;
  onLoadRepositoryDiff: (
    repositoryPath: string,
    filePath?: string,
    commitReview?: boolean,
  ) => Promise<WorkspaceGitDiffSnapshot>;
  onOpenWorkspaceFile: (path: string) => void;
  projectRoot?: string;
  projectId?: string;
  conversationId?: string;
  pullRequestFollow?: import("@shared/pull-request-follow").PullRequestFollow;
  busyAction?: string | null;
  run?: (key: string, command: CommandWithoutId) => Promise<ServerEvent>;
  onActionError?: (message: string) => void;
  changesRequest?: WorkspaceChangesRequest | null;
  onChangesRequestHandled?: (revision: number) => void;
}

/** Matches the runtime's per-request path bound for `git.stage` / `git.unstage`. */
const STAGING_BATCH_SIZE = 200;

function repositoryStatus(repository: WorkspaceGitRepositorySnapshot): string {
  if (repository.state === "error") return "Unavailable";
  if (repository.clean) return "Clean";
  return `${repository.files.length} ${repository.files.length === 1 ? "file" : "files"}`;
}

function pullRequestActionRevision(
  repository: WorkspaceGitRepositorySnapshot | null,
): string | null {
  if (!repository || repository.state !== "ready") return null;
  return JSON.stringify([
    repository.repositoryPath,
    repository.branch,
    repository.pullRequest?.remoteName ?? null,
    repository.pullRequest?.forge ?? null,
  ]);
}

function selectionWithRepository(
  selection: DiffSelection,
  repositoryPath: string,
): DiffSelection {
  return { ...selection, repositoryPath };
}

export function workspaceGitSelectedFileRevision(
  snapshot: WorkspaceGitSnapshot | null,
  selection: WorkspaceGitFileIdentity | null,
): string | null {
  if (!snapshot || !selection) return null;
  const entry = workspaceGitFile(snapshot, selection);
  if (!entry) return null;
  const { file, repository } = entry;
  return JSON.stringify([
    repository.repositoryPath,
    repository.state,
    repository.truncated,
    file.path,
    file.status,
    file.indexStatus,
    file.worktreeStatus,
    file.staged,
    file.unstaged,
    file.untracked,
    file.insertions,
    file.deletions,
  ]);
}

export function workspaceGitRepositoriesWithMissingReviewTargets(
  snapshot: WorkspaceGitSnapshot | null,
  reviewStates: readonly DiffReviewState[],
  notes: readonly DiffReviewNote[],
): string[] {
  if (!snapshot) return [];
  const activePathsByRepository = new Map<string, Set<string>>();
  for (const targets of [reviewStates, notes]) {
    for (const target of targets) {
      const repositoryPath = target.repositoryPath ?? ".";
      if (target.stale || repositoryPath === ".") continue;
      const paths = activePathsByRepository.get(repositoryPath)
        ?? new Set<string>();
      paths.add(target.path);
      activePathsByRepository.set(repositoryPath, paths);
    }
  }
  return snapshot.repositories
    .filter((repository) => {
      const activePaths = activePathsByRepository.get(
        repository.repositoryPath,
      );
      if (
        !activePaths
        || repository.state !== "ready"
        || repository.truncated
      ) {
        return false;
      }
      const changedPaths = new Set(repository.files.map((file) => file.path));
      for (const path of activePaths) {
        if (!changedPaths.has(path)) return true;
      }
      return false;
    })
    .map((repository) => repository.repositoryPath);
}

export function WorkspaceChangesPanel({
  projectName,
  reviewTeams,
  snapshot,
  loading = false,
  statusError = null,
  statusStale = false,
  onRefresh,
  onLoadRepositoryDiff,
  onOpenWorkspaceFile,
  projectRoot,
  projectId,
  conversationId,
  pullRequestFollow,
  busyAction = null,
  run,
  onActionError,
  changesRequest = null,
  onChangesRequestHandled,
  summary,
  selectionAnswer,
  reviewStates = [],
  notes = [],
  lastReversal,
  onGenerateSummary,
  onCancelSummary,
  onAsk,
  onRequestRevision,
  onRevert,
  onAddToPrompt,
  ...changesProps
}: WorkspaceChangesPanelProps): React.JSX.Element {
  const [selected, setSelected] = useState<WorkspaceGitFileIdentity | null>(null);
  const [selectedRepositoryPath, setSelectedRepositoryPath] = useState<string | null>(null);
  const [diff, setDiff] = useState<WorkspaceGitDiffSnapshot | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [validatedFor, setValidatedFor] = useState<RetainedDiffValidation | null>(null);
  const [commitDialogOpen, setCommitDialogOpen] = useState(false);
  const [teamScope, setTeamScope] = useState<string | null>(null);
  const [commitDiff, setCommitDiff] = useState<WorkspaceGitDiffSnapshot | null>(null);
  const [commitDiffLoading, setCommitDiffLoading] = useState(false);
  const [commitDiffError, setCommitDiffError] = useState<string | null>(null);
  const commitDiffRequestRef = useRef(0);
  const diffIdentityRef = useRef<string | null>(null);
  const handledChangesRequestRef = useRef(0);
  const parsedCommitDiff = useParsedUnifiedDiff(
    commitDiff?.patch ?? "",
    commitDiff,
  );

  useEffect(() => {
    handledChangesRequestRef.current = 0;
  }, [conversationId, projectId]);

  const selectedEntry = useMemo(
    () => snapshot ? workspaceGitFile(snapshot, selected) : null,
    [selected, snapshot],
  );
  const requestedRepository = snapshot?.repositories.find(
    (repository) => repository.repositoryPath === selectedRepositoryPath,
  ) ?? null;
  const activeRepository = requestedRepository
    ?? selectedEntry?.repository
    ?? snapshot?.repositories.find((repository) => repository.files.length > 0)
    ?? snapshot?.repositories[0]
    ?? null;
  const activeRepositoryPath = activeRepository?.repositoryPath ?? null;
  const activeRepositoryAuthorityRef = activeRepository?.authorityRef ?? undefined;
  const currentTeamScope = JSON.stringify([projectId, conversationId, activeRepositoryPath]);
  useEffect(() => {
    if (teamScope && (teamScope !== currentTeamScope || !activeRepositoryAuthorityRef)) setTeamScope(null);
  }, [activeRepositoryAuthorityRef, currentTeamScope, teamScope]);
  const activePullRequestActionRevision = pullRequestActionRevision(
    activeRepository,
  );
  const [lastPullRequestTarget, setLastPullRequestTarget] = useState(activePullRequestActionRevision);
  useEffect(() => {
    if (activePullRequestActionRevision) setLastPullRequestTarget(activePullRequestActionRevision);
  }, [activePullRequestActionRevision]);
  const activeRepositoryActionRevision = activeRepository
    ? JSON.stringify([
        activeRepository.repositoryPath,
        activeRepository.authorityRef ?? null,
        activeRepository.state,
        activeRepository.truncated,
        activeRepository.branch,
        activeRepository.upstream,
        activeRepository.ahead,
        activeRepository.behind,
        activeRepository.files.map((file) => [
          file.path,
          file.status,
          file.indexStatus,
          file.worktreeStatus,
          file.staged,
          file.unstaged,
          file.untracked,
          file.insertions,
          file.deletions,
        ]),
      ])
    : null;
  const effectiveSelection = useMemo<WorkspaceGitFileIdentity | null>(
    () => selectedEntry
      && selectedEntry.repository.repositoryPath === activeRepositoryPath
      ? selected
      : activeRepository?.files[0]
        ? {
            repositoryPath: activeRepository.repositoryPath,
            filePath: activeRepository.files[0].path,
          }
        : null,
    [activeRepository, activeRepositoryPath, selected, selectedEntry],
  );
  const nestedRepository = activeRepositoryPath !== null && activeRepositoryPath !== ".";
  const selectedOpenPath = activeRepository && effectiveSelection
    ? workspaceGitOpenFilePath(activeRepository, effectiveSelection.filePath)
    : null;
  const activeFiles = activeRepository?.files ?? [];
  const activeReviewStates = reviewStates.filter(
    (state) => (state.repositoryPath ?? ".") === (activeRepositoryPath ?? "."),
  );
  const activeNotes = notes.filter(
    (note) => (note.repositoryPath ?? ".") === (activeRepositoryPath ?? "."),
  );
  const selectedFileRevision = workspaceGitSelectedFileRevision(
    snapshot,
    effectiveSelection,
  );
  const diffIdentity = activeRepositoryPath && effectiveSelection
    ? JSON.stringify([
        projectId ?? null,
        conversationId ?? null,
        workspaceGitIdentity(effectiveSelection),
      ])
    : null;
  const reviewLock = retainedDiffLock({
    snapshot,
    identity: diffIdentity,
    repositoryReady: activeRepository?.state === "ready",
    statusLoading: loading,
    statusError,
    statusStale,
    diffLoading,
    diffError,
    validatedFor,
  });
  const missingReviewRepositories = useMemo(
    () => workspaceGitRepositoriesWithMissingReviewTargets(
      snapshot,
      reviewStates,
      notes,
    ),
    [notes, reviewStates, snapshot],
  );
  const activeGitStatus = useMemo(() => activeRepository?.state === "ready"
    ? {
        isRepository: true,
        truncated: activeRepository.truncated,
        authorityRef: activeRepository.authorityRef,
        root: null,
        branch: activeRepository.branch,
        upstream: activeRepository.upstream,
        ahead: activeRepository.ahead,
        behind: activeRepository.behind,
        hasRemote: activeRepository.hasRemote,
        pullRequest: activeRepository.pullRequest,
        files: activeRepository.files,
        insertions: activeRepository.insertions,
        deletions: activeRepository.deletions,
      }
    : null, [activeRepository]);
  const nestedGitActions = useMemo(
    () => headerGitActions(activeGitStatus, Boolean(busyAction)),
    [activeGitStatus, busyAction],
  );
  const commitGitStatus = useMemo(() => activeGitStatus && commitDiff
    ? {
        ...activeGitStatus,
        files: commitDiff.files,
        insertions: commitDiff.files.reduce(
          (total, file) => total + file.insertions,
          0,
        ),
        deletions: commitDiff.files.reduce(
          (total, file) => total + file.deletions,
          0,
        ),
      }
    : activeGitStatus, [activeGitStatus, commitDiff]);

  useEffect(() => {
    commitDiffRequestRef.current += 1;
    setCommitDialogOpen(false);
    setCommitDiff(null);
    setCommitDiffLoading(false);
    setCommitDiffError(null);
  }, [activeRepositoryActionRevision, activeRepositoryPath, conversationId, projectId]);

  useEffect(() => {
    if (!changesRequest || !snapshot) return;
    const repository = snapshot.repositories.find(
      (candidate) => candidate.repositoryPath === changesRequest.repositoryPath,
    );
    if (!repository) return;
    setSelectedRepositoryPath(repository.repositoryPath);
    setSelected(repository.files[0]
      ? {
          repositoryPath: repository.repositoryPath,
          filePath: repository.files[0].path,
        }
      : null);
  }, [changesRequest, snapshot]);

  useEffect(() => {
    if (!activeRepositoryPath) {
      if (selectedRepositoryPath !== null) setSelectedRepositoryPath(null);
      if (selected !== null) setSelected(null);
    } else {
      if (selectedRepositoryPath !== activeRepositoryPath) {
        setSelectedRepositoryPath(activeRepositoryPath);
      }
      if (!effectiveSelection) {
        if (selected !== null) setSelected(null);
      } else if (
        selected === null
        || workspaceGitIdentity(selected) !== workspaceGitIdentity(effectiveSelection)
      ) {
        setSelected(effectiveSelection);
      }
    }
  }, [activeRepositoryPath, effectiveSelection, selected, selectedRepositoryPath]);

  useEffect(() => {
    if (statusError !== null) setValidatedFor(null);
  }, [statusError]);

  useEffect(() => {
    for (const repositoryPath of missingReviewRepositories) {
      void onLoadRepositoryDiff(repositoryPath).catch(() => undefined);
    }
  }, [
    missingReviewRepositories,
    onLoadRepositoryDiff,
  ]);

  useEffect(() => {
    if (
      !activeRepositoryPath
      || !effectiveSelection
      || activeRepository?.state !== "ready"
      || activeFiles.length === 0
      || !snapshot
      || diffIdentity === null
    ) {
      diffIdentityRef.current = null;
      setValidatedFor(null);
      setDiff(null);
      setDiffError(null);
      setDiffLoading(false);
      return;
    }
    let cancelled = false;
    if (diffIdentityRef.current !== diffIdentity) {
      diffIdentityRef.current = diffIdentity;
      setDiff(null);
    }
    setDiffLoading(true);
    setDiffError(null);
    void onLoadRepositoryDiff(
      activeRepositoryPath,
      effectiveSelection.filePath,
    )
      .then((nextDiff) => {
        if (cancelled) return;
        if (nextDiff.repositoryPath !== activeRepositoryPath) {
          setDiffError("The repository changed while its diff was loading. Refresh and try again.");
          return;
        }
        setDiff((current) => current
          && current.patch === nextDiff.patch
          && current.truncated === nextDiff.truncated
          ? current
          : nextDiff);
        setValidatedFor({ snapshot, identity: diffIdentity });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setDiffError(error instanceof Error ? error.message : "This repository diff could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeFiles.length,
    activeRepository?.state,
    activeRepositoryPath,
    diffIdentity,
    effectiveSelection,
    onLoadRepositoryDiff,
    selectedFileRevision,
    snapshot,
  ]);

  const prepareActiveCommit = useCallback((): void => {
    if (!activeRepository || !activeRepositoryAuthorityRef || commitDiffLoading) {
      return;
    }
    const commitAction = nestedGitActions.find(({ id }) => id === "commit");
    if (commitAction?.disabled || activeRepository.truncated) {
      onActionError?.(activeRepository.truncated
        ? "Refresh this repository before committing its complete change set."
        : commitAction?.detail ?? "This repository cannot be committed right now.");
      return;
    }
    const request = ++commitDiffRequestRef.current;
    setCommitDiff(null);
    setCommitDiffError(null);
    setCommitDiffLoading(true);
    setCommitDialogOpen(true);
    void onLoadRepositoryDiff(
      activeRepository.repositoryPath,
      undefined,
      true,
    )
      .then((repositoryDiff) => {
        if (request !== commitDiffRequestRef.current) return;
        if (repositoryDiff.repositoryPath !== activeRepository.repositoryPath) {
          throw new Error("The repository changed while its complete diff was loading.");
        }
        if (repositoryDiff.truncated) {
          throw new Error("The complete repository diff was truncated. Refresh this repository and try again before committing.");
        }
        if (!repositoryDiff.commitReview) {
          throw new Error("The complete reviewed repository state is unavailable. Refresh this repository and try again before committing.");
        }
        setCommitDiff(repositoryDiff);
      })
      .catch((error: unknown) => {
        if (request !== commitDiffRequestRef.current) return;
        setCommitDiffError(error instanceof Error
          ? error.message
          : "The complete repository diff could not be loaded.");
      })
      .finally(() => {
        if (request === commitDiffRequestRef.current) {
          setCommitDiffLoading(false);
        }
      });
  }, [
    activeRepository,
    activeRepositoryAuthorityRef,
    commitDiffLoading,
    nestedGitActions,
    onActionError,
    onLoadRepositoryDiff,
  ]);

  const pushActiveRepository = useCallback((): void => {
    if (!activeRepository || !activeRepositoryAuthorityRef || !projectId || !run) {
      return;
    }
    const pushAction = nestedGitActions.find(({ id }) => id === "push");
    if (pushAction?.disabled) {
      onActionError?.(pushAction.detail);
      return;
    }
    void run("git.push", {
      type: "git.push",
      payload: {
        projectId,
        conversationId,
        repositoryPath: activeRepository.repositoryPath,
        authorityRef: activeRepositoryAuthorityRef,
      },
    }).then(onRefresh).catch(() => undefined);
  }, [
    activeRepository,
    activeRepositoryAuthorityRef,
    conversationId,
    nestedGitActions,
    onActionError,
    onRefresh,
    projectId,
    run,
  ]);

  useEffect(() => {
    if (
      !changesRequest
      || !snapshot
      || handledChangesRequestRef.current === changesRequest.revision
    ) return;
    const repository = snapshot.repositories.find(
      (candidate) => candidate.repositoryPath === changesRequest.repositoryPath,
    );
    if (!repository) {
      handledChangesRequestRef.current = changesRequest.revision;
      onActionError?.("The requested repository is no longer available. Refresh changes and try again.");
      onChangesRequestHandled?.(changesRequest.revision);
      return;
    }
    if (activeRepositoryPath !== repository.repositoryPath) return;
    handledChangesRequestRef.current = changesRequest.revision;
    if (changesRequest.action === "commit") prepareActiveCommit();
    if (changesRequest.action === "push") pushActiveRepository();
    onChangesRequestHandled?.(changesRequest.revision);
  }, [
    activeRepositoryPath,
    changesRequest,
    onActionError,
    onChangesRequestHandled,
    prepareActiveCommit,
    pushActiveRepository,
    snapshot,
  ]);

  const stagingRequestRef = useRef(false);
  const [stagingPending, setStagingPending] = useState(false);
  const [indexRefreshWarning, setIndexRefreshWarning] = useState<{
    repositoryPath: string;
    message: string;
  } | null>(null);
  const stagingAvailable = Boolean(
    activeRepository?.state === "ready"
    && activeRepositoryAuthorityRef
    && projectId
    && run,
  );
  const stagingDisabled = stagingPending || Boolean(busyAction);
  const changeIndex = useCallback((
    type: "git.stage" | "git.unstage",
    paths: readonly string[],
  ): void => {
    if (
      !activeRepository
      || !activeRepositoryAuthorityRef
      || !projectId
      || !run
      || paths.length === 0
      || stagingRequestRef.current
    ) return;
    stagingRequestRef.current = true;
    setStagingPending(true);
    setIndexRefreshWarning(null);
    const repositoryPath = activeRepository.repositoryPath;
    const authorityRef = activeRepositoryAuthorityRef;
    void (async () => {
      try {
        for (let index = 0; index < paths.length; index += STAGING_BATCH_SIZE) {
          const event = await run(type, {
            type,
            payload: {
              projectId,
              conversationId,
              repositoryPath,
              authorityRef,
              paths: paths.slice(index, index + STAGING_BATCH_SIZE),
            },
          });
          if (
            event.type === "request.result"
            && event.result.kind === "git.action"
            && event.result.message.endsWith(GIT_INDEX_REFRESH_WARNING)
          ) {
            setIndexRefreshWarning({ repositoryPath, message: event.result.message });
          }
        }
      } catch {
        // The runtime command surface presents the Git error.
      } finally {
        stagingRequestRef.current = false;
        setStagingPending(false);
        onRefresh();
      }
    })();
  }, [
    activeRepository,
    activeRepositoryAuthorityRef,
    conversationId,
    onRefresh,
    projectId,
    run,
  ]);

  const [mergeDialogRequest, setMergeDialogRequest] = useState<MergeDialogRequest | null>(null);
  const scopeNavigator = useMemo(() => {
    if (!snapshot || !activeRepository) return undefined;
    const label = workspaceGitRepositoryLabel(
      projectName,
      activeRepository.repositoryPath,
    );
    const nested = activeRepository.repositoryPath !== ".";
    const single = snapshot.repositories.length === 1;
    const canRunRepositoryActions = projectId && run;
    const authorityRef = activeRepository.state === "ready" ? activeRepository.authorityRef ?? undefined : undefined;
    const commitAction = nestedGitActions.find(({ id }) => id === "commit");
    const pullAction = nestedGitActions.find(({ id }) => id === "pull");
    const pushAction = nestedGitActions.find(({ id }) => id === "push");
    const pullRequestAction = nestedGitActions.find(
      ({ id }) => id === "pull-request",
    );
    return (
      <div className="workspace-repository-scope" aria-label="Git repository scope" data-single-repository={single || undefined}>
        <span className="workspace-repository-scope-leading">
          {!single && <FolderGit2 size={14} aria-hidden="true" />}
          {snapshot.repositories.length > 1 ? (
            <select
              aria-label="Repository scope"
              value={activeRepository.repositoryPath}
              onChange={(event) => {
                const repository = snapshot.repositories.find(
                  (candidate) => candidate.repositoryPath === event.currentTarget.value,
                );
                if (!repository) return;
                setSelectedRepositoryPath(repository.repositoryPath);
                setSelected(repository.files[0]
                  ? {
                      repositoryPath: repository.repositoryPath,
                      filePath: repository.files[0].path,
                    }
                  : null);
              }}
            >
              {snapshot.repositories.map((repository) => (
                <option value={repository.repositoryPath} key={repository.repositoryPath}>
                  {workspaceGitRepositoryLabel(projectName, repository.repositoryPath)} · {repositoryStatus(repository)}
                </option>
              ))}
            </select>
          ) : (
            <strong className={single ? "visually-hidden" : undefined} title={label}>{label}</strong>
          )}
        </span>
        <span className="workspace-repository-scope-meta">
          {activeRepository.branch && (
            <span className="workspace-repository-scope-branch">
              <GitBranch size={14} aria-hidden="true" /><TooltipText tooltip={activeRepository.branch}>{activeRepository.branch}</TooltipText>
            </span>
          )}
          {!single && (
            <span className="workspace-repository-scope-status">
              {repositoryStatus(activeRepository)}
            </span>
          )}
          {!single && !activeRepository.clean && activeRepository.state === "ready" && (
            <span
              className="workspace-repository-scope-stats"
              aria-label={`${activeRepository.insertions} insertions and ${activeRepository.deletions} deletions`}
            >
              <b>+{activeRepository.insertions}</b><i>−{activeRepository.deletions}</i>
            </span>
          )}
          {nested && (
            <HintButton
              className="workspace-repository-scope-boundary"
              hint="Review marks, local notes, questions, prompt references, and selective revert keep this repository identity. Agent summaries and revisions remain available only for the project-root repository because their recovery checkpoints cover that root."
            >
              <Info size={14} aria-hidden="true" />Nested repo
            </HintButton>
          )}
        </span>
        {canRunRepositoryActions && (
          <RepositoryScopeActions
            label={label}
            moreActions={conversationId && reviewTeams ? [{
              id: "review-team",
              label: "Review with team…",
              icon: <UsersRound size={14} aria-hidden="true" />,
              disabled: !authorityRef,
              title: !authorityRef ? "Refresh this repository to review it." : undefined,
              onSelect: () => setTeamScope(currentTeamScope),
            }] : []}
            commit={{
              id: "commit",
              label: commitAction?.label ?? "Commit",
              icon: <GitCommitHorizontal size={14} aria-hidden="true" />,
              disabled: commitDiffLoading
                || !authorityRef
                || Boolean(commitAction?.disabled)
                || activeRepository.truncated,
              title: !authorityRef
                ? "Refresh this repository before changing it."
                : activeRepository.truncated
                ? "Refresh this repository before committing its complete change set."
                : commitAction?.disabled ? commitAction.detail : undefined,
              onSelect: prepareActiveCommit,
            }}
            actions={[
              {
                id: "fetch",
                label: "Fetch",
                icon: <RefreshCw size={14} aria-hidden="true" />,
                disabled: !authorityRef || Boolean(busyAction) || !activeRepository.hasRemote,
                title: "Refresh remote branches while preserving local changes",
                onSelect: () => {
                  void run("git.fetch", { type: "git.fetch", payload: { projectId, conversationId, repositoryPath: activeRepository.repositoryPath, authorityRef } }).then(onRefresh).catch(() => undefined);
                },
              },
              {
                id: "pull",
                label: pullAction?.label ?? "Pull",
                icon: <CloudDownload size={14} aria-hidden="true" />,
                disabled: !authorityRef || (pullAction?.disabled ?? true),
                ...(!authorityRef ? { title: "Refresh this repository before changing it." } : pullAction?.detail ? { title: pullAction.detail } : {}),
                onSelect: () => {
                  void run("git.pull", {
                    type: "git.pull",
                    payload: {
                      projectId,
                      conversationId,
                      repositoryPath: activeRepository.repositoryPath,
                      authorityRef,
                    },
                  }).then(onRefresh).catch(() => undefined);
                },
              },
              {
                id: "push",
                label: pushAction?.label ?? "Push",
                icon: <CloudUpload size={14} aria-hidden="true" />,
                disabled: !authorityRef || (pushAction?.disabled ?? true),
                ...(!authorityRef ? { title: "Refresh this repository before changing it." } : pushAction?.detail ? { title: pushAction.detail } : {}),
                onSelect: pushActiveRepository,
              },
            ]}
            confidence={{
              disabled: !authorityRef || activeRepository.pullRequest?.forge !== "github",
              title: confidenceTitle(authorityRef, activeRepository.pullRequest?.forge ?? undefined),
            }}
            pullRequest={{
              disabled: !authorityRef || (pullRequestAction?.disabled ?? true),
              ...(!authorityRef ? { title: "Refresh this repository before changing it." } : pullRequestAction?.detail ? { title: pullRequestAction.detail } : {}),
            }}
            onRequestMergeDialog={(kind) => setMergeDialogRequest((current) => ({ kind, id: (current?.id ?? 0) + 1 }))}
          >
            {(compact) => (
              <Suspense fallback={null}>
                <PreMergeConfidenceLauncher
                  key={JSON.stringify([
                    projectId,
                    conversationId ?? null,
                    activeRepository.repositoryPath,
                    activePullRequestActionRevision ?? lastPullRequestTarget,
                  ])}
                  projectId={projectId}
                  conversationId={conversationId}
                  pullRequestFollow={pullRequestFollow}
                  repositoryPath={activeRepository.repositoryPath}
                  authorityRef={authorityRef}
                  forge={activeRepository.pullRequest?.forge ?? undefined}
                  initialTitle={activeRepository.branch ?? "Pull request"}
                  pullRequestRevision={JSON.stringify([activeRepository.upstream, activeRepository.ahead, activeRepository.behind])}
                  pullRequestBusy={busyAction === "git.pr.create" || busyAction === "git.pr.open"}
                  pullRequestDisabled={pullRequestAction?.disabled ?? true}
                  pullRequestDetail={pullRequestAction?.detail}
                  run={run}
                  buttons={!compact}
                  openRequest={mergeDialogRequest}
                />
              </Suspense>
            )}
          </RepositoryScopeActions>
        )}
      </div>
    );
  }, [
    activePullRequestActionRevision,
    lastPullRequestTarget,
    activeRepository,
    busyAction,
    commitDiffLoading,
    conversationId,
    pullRequestFollow,
    mergeDialogRequest,
    nestedGitActions,
    onRefresh,
    prepareActiveCommit,
    projectId,
    projectName,
    pushActiveRepository,
    reviewTeams,
    currentTeamScope,
    run,
    snapshot,
  ]);

  const navigatorRepository = snapshot && activeRepository?.state !== "error" && (activeRepository?.files.length ?? 0) > 0
    ? activeRepository
    : null;
  const navigator = useCallback((accordion: ChangesAccordion | null) => {
    if (!navigatorRepository) return null;
    return (
      <WorkspaceRepositoryFileList
        repository={navigatorRepository}
        projectName={projectName}
        selection={effectiveSelection}
        stagingAvailable={stagingAvailable}
        stagingDisabled={stagingDisabled}
        projectId={projectId}
        projectRoot={projectRoot}
        conversationId={conversationId}
        accordion={accordion}
        onSelect={setSelected}
        onChangeIndex={changeIndex}
        onOpenWorkspaceFile={onOpenWorkspaceFile}
      />
    );
  }, [changeIndex, conversationId, effectiveSelection, navigatorRepository, onOpenWorkspaceFile, projectId, projectName, projectRoot, stagingAvailable, stagingDisabled]);

  const compactNavigator = useMemo(() => {
    if (!snapshot || snapshot.files === 0 || !effectiveSelection) return undefined;
    return (
      <div className="changes-file-picker workspace-repository-picker">
        <select
          aria-label="Repository and changed file"
          value={workspaceGitIdentity(effectiveSelection)}
          onChange={(event) => {
            const identity = parseWorkspaceGitIdentity(event.currentTarget.value, snapshot);
            if (identity) setSelected(identity);
          }}
        >
          {activeRepository?.files.map((file) => {
            const identity = { repositoryPath: activeRepository.repositoryPath, filePath: file.path };
            return (
              <option value={workspaceGitIdentity(identity)} key={workspaceGitIdentity(identity)}>
                {changedFileStatusCode(file)} · {file.path}
              </option>
            );
          })}
        </select>
      </div>
    );
  }, [activeRepository, effectiveSelection, snapshot]);

  const notice = (
    <>
      {snapshot?.partial && (
        <div className="panel-notice workspace-repository-notice" role="status">
          <TriangleAlert size={14} />
          <span>
            <strong>{snapshot.truncated ? "Repository discovery was bounded." : "Some repositories could not be read."}</strong>
            {snapshot.discoveredRepositories > snapshot.repositories.length
              ? ` Showing ${snapshot.repositories.length} of ${snapshot.discoveredRepositories} repository roots after scanning ${snapshot.scannedDirectories} folders. Choose a narrower project folder.`
              : snapshot.truncated
                ? ` Scanned ${snapshot.scannedDirectories} folders; automatic discovery is limited. Choose a closer project folder.`
              : ""}
          </span>
        </div>
      )}
      {diffError && (
        <div className="panel-notice workspace-repository-notice is-error" role="alert">
          <TriangleAlert size={14} /><span><strong>{diff ? "Diff could not be refreshed." : "Diff unavailable."}</strong> {diffError}</span>
        </div>
      )}
      {indexRefreshWarning && indexRefreshWarning.repositoryPath === activeRepositoryPath && (
        <div className="panel-notice workspace-repository-notice" role="status">
          <TriangleAlert size={14} /><span>{indexRefreshWarning.message}</span>
          <button type="button" className="subtle-button" aria-disabled={loading || undefined}
            onClick={() => { if (!loading) { setIndexRefreshWarning(null); onRefresh(); } }}>Refresh</button>
        </div>
      )}
      {statusError && (
        <div className="panel-notice workspace-repository-notice is-error" role="alert">
          <TriangleAlert size={14} /><span><strong>Git status could not be refreshed.</strong> {statusError}</span>
          <button type="button" className="subtle-button" aria-disabled={loading || undefined} onClick={() => { if (!loading) onRefresh(); }}>Retry</button>
        </div>
      )}
    </>
  );

  const identify = (selection: DiffSelection): DiffSelection => selectionWithRepository(
    selection,
    activeRepositoryPath ?? ".",
  );
  const allRepositoriesClean = Boolean(
    snapshot?.repositories.length
    && snapshot.repositories.every(
      (repository) => repository.state === "ready" && repository.clean,
    ),
  );
  const activeRepositoryLabel = activeRepository
    ? workspaceGitRepositoryLabel(projectName, activeRepository.repositoryPath)
    : null;
  const emptyState = !snapshot
    ? { title: "Loading repositories", detail: "" }
    : snapshot.repositories.length === 0
      ? { title: "No Git repositories found", detail: "" }
      : activeRepository?.state === "error"
        ? { title: "Repository unavailable", detail: activeRepository.error ?? "This repository could not be inspected." }
        : activeRepository?.clean && !allRepositoriesClean
          ? { title: `${activeRepositoryLabel ?? "Repository"} is clean`, detail: "" }
          : { title: "No local changes", detail: "" };

  return (
    <>
      <ChangesPanel
      {...changesProps}
      files={activeFiles}
      diff={diff}
      selectedPath={effectiveSelection?.filePath ?? null}
      repositoryPath={activeRepositoryPath ?? "."}
      reviewScope={diffIdentity ?? ""}
      reviewLock={reviewLock}
      summary={nestedRepository ? null : summary}
      selectionAnswer={selectionAnswer}
      reviewStates={activeReviewStates}
      notes={activeNotes}
      loading={loading || diffLoading}
      lastReversal={
        (lastReversal?.repositoryPath ?? ".") === (activeRepositoryPath ?? ".")
          ? lastReversal
          : null
      }
      fileNavigator={navigatorRepository ? navigator : undefined}
      compactFileNavigator={compactNavigator}
      scopeNavigator={scopeNavigator}
      notice={notice}
      headerMetrics={{
        files: snapshot?.files ?? 0,
        repositories: snapshot?.repositories.length ?? 0,
        insertions: snapshot?.insertions ?? 0,
        deletions: snapshot?.deletions ?? 0,
      }}
      emptyState={emptyState}
      diffEmptyState={{
        title: allRepositoriesClean ? "Repositories are clean" : emptyState.title,
        detail: allRepositoriesClean ? "" : emptyState.detail,
      }}
      capabilities={{
        persistentReview: true,
        agentRevision: !nestedRepository && selectedOpenPath !== null,
        selectiveRevert: selectedOpenPath !== null,
      }}
      onSelectFile={(filePath) => {
        if (activeRepositoryPath) setSelected({ repositoryPath: activeRepositoryPath, filePath });
      }}
      onOpenFile={selectedOpenPath === null ? undefined : () => onOpenWorkspaceFile(selectedOpenPath)}
      onRefresh={onRefresh}
      onGenerateSummary={nestedRepository ? undefined : onGenerateSummary}
      onCancelSummary={nestedRepository ? undefined : onCancelSummary}
      onAsk={(selection, comment) => onAsk(identify(selection), comment)}
      onRequestRevision={(selection, comment) => onRequestRevision(identify(selection), comment)}
      onRevert={(selection, comment) => onRevert(identify(selection), comment)}
      onAddToPrompt={(selection) => {
        const identified = identify(selection);
        const label = workspaceGitRepositoryLabel(projectName, identified.repositoryPath ?? ".");
        onAddToPrompt({ ...identified, reference: `Repository: ${label}\n${identified.reference}` });
      }}
      />
      {teamScope === currentTeamScope
        && activeRepository && activeRepositoryAuthorityRef && reviewTeams && projectId && conversationId && run && (
        <Suspense fallback={null}>
          <ReviewTeamDialog key={teamScope} {...reviewTeams} projectId={projectId} conversationId={conversationId}
            repositoryPath={activeRepository.repositoryPath} authorityRef={activeRepositoryAuthorityRef}
            clean={activeRepository.clean} run={run} onClose={() => setTeamScope(null)} />
        </Suspense>
      )}
      {commitDialogOpen && activeRepositoryPath && activeRepositoryAuthorityRef && commitGitStatus && run && projectId && (
        <CommitDialog
          open
          repositoryPath={activeRepositoryPath}
          status={commitGitStatus}
          reviewStates={activeReviewStates}
          diff={parsedCommitDiff.structured}
          diffParsing={commitDiffLoading || parsedCommitDiff.parsing}
          diffError={commitDiffError ?? parsedCommitDiff.error}
          busy={busyAction === "git.commit" || busyAction === "git.push"}
          reviewSummary={nestedRepository ? null : summary ?? null}
          onClose={() => {
            commitDiffRequestRef.current += 1;
            setCommitDialogOpen(false);
            setCommitDiff(null);
            setCommitDiffLoading(false);
            setCommitDiffError(null);
          }}
          onCommit={async (message, push, paths) => {
            if (!commitDiff?.commitReview) {
              throw new Error("The complete reviewed repository state is unavailable. Refresh before committing.");
            }
            const reviewReceipt = commitDiff.commitReview;
            setCommitDiff(null);
            try {
              await run("git.commit", {
                type: "git.commit",
                payload: {
                  projectId,
                  conversationId,
                  repositoryPath: activeRepositoryPath,
                  authorityRef: activeRepositoryAuthorityRef,
                  message,
                  paths,
                  reviewReceipt,
                },
              });
            } catch (error) {
              setCommitDialogOpen(false);
              setCommitDiffError(null);
              throw error;
            }
            if (push) {
              try {
                await run("git.push", {
                  type: "git.push",
                  payload: {
                    projectId,
                    conversationId,
                    repositoryPath: activeRepositoryPath,
                    authorityRef: activeRepositoryAuthorityRef,
                  },
                });
              } catch (error) {
                const partialSuccess = "The commit was created, but push failed. Refresh the repository before retrying the push.";
                setCommitDialogOpen(false);
                setCommitDiffError(null);
                onRefresh();
                if (onActionError) {
                  onActionError(partialSuccess);
                  return;
                }
                throw new Error(partialSuccess, { cause: error });
              }
            }
            setCommitDialogOpen(false);
            setCommitDiffError(null);
            onRefresh();
          }}
        />
      )}
    </>
  );
}
