import { repositoryAuthorityBinding, commitReviewAuthorityBinding } from "./source-control-authority";
import { realpath } from "node:fs/promises";
import WebSocket from "ws";

import type { GitStatusSnapshot, ServerEvent } from "../../../shared/contracts";
import {
  GIT_READ_OPERATION_TIMEOUT_MS,
  WORKSPACE_GIT_DISCOVERY_TIMEOUT_MS,
} from "../../../shared/runtime-command-timeouts";
import type { RuntimeStore } from "../../database";
import {
  commitReviewedChanges,
  createBranch,
  createGitHubPullRequest,
  fetchRepository,
  getPullRequestCreateUrl,
  getUnifiedDiff,
  gitCommitReviewFingerprintsEqual,
  gitCommitReviewStatusMatches,
  prepareGitCommitReview,
  renderGitCommitReviewDiff,
  GitError,
  listBranches,
  pullRepository,
  pushCurrentBranch,
  switchBranch,
} from "../../git";
import { RuntimeRequestError } from "../../runtime-errors";
import { emptyGitStatusSnapshot, gitStatusSnapshot } from "../../runtime-snapshots";
import { TurnGitArtifactError, type TurnGitArtifactManager } from "../../turn-git-artifacts";
import type { RuntimeSecureFileBroker } from "../../secure-files";
import { canonicalDirectoryPath, repositoryMetadataMarkerIdentity, repositoryRoot, sameFilesystemPath } from "../../git/paths";
import {
  changedFiles,
  discoverWorkspaceGitRepositories,
  resolveWorkspaceGitRepository,
  resolveWorkspaceGitRepositoryIdentity,
  type WorkspaceGitDiscoveryOptions,
} from "../../workspace-git";
import type { SecureFileAuthorityRegistry } from "../secure-file-authorities";
import type { WorkspaceRunController } from "../workspace-run-controller";
import { issueAuthorityForLiveOwner } from "../live-authority";
import {
  defineRuntimeCommandHandler,
  type RuntimeCommandHandler,
} from "./command-router";
import { reconcileReviews } from "./review-support";
import { handleBranchListCommand } from "./source-control-branch-list";
import { handleStagingCommand } from "./source-control-staging-command";
import { handlePullRequestDraftCommand } from "./pull-request-draft-command";
import { handlePreMergeConfidenceCommand } from "./pre-merge-confidence-command";
import { handlePullRequestFollowCommand } from "./pull-request-follow-command";
import { GIT_HISTORY_COMMAND_TYPES, handleGitHistoryCommand } from "./git-history-commands";
import {
  mapWithinSourceControlDeadline,
  SourceControlDeadline,
} from "./source-control-deadline";
import {
  readSourceControlDiffAndStatus,
  readSourceControlStatus,
  sourceControlMutationInvalidation,
  sourceControlScanAuthorityGeneration,
} from "./source-control-scan-coordination";
import { isInsideOrEqual } from "../../../node/path-containment";

export interface SourceControlCommandDependencies {
  pullRequestFollows?: import("../pull-request-follows").PullRequestFollows;
  store: RuntimeStore;
  workspaceRuns: WorkspaceRunController<WebSocket>;
  turnGitArtifacts: TurnGitArtifactManager;
  secureFiles: RuntimeSecureFileBroker;
  secureFileAuthorities: SecureFileAuthorityRegistry;
  workspacePath(projectId: string, conversationId?: string): string;
  broadcastSnapshot(): void;
  send(socket: WebSocket, event: ServerEvent): void;
}

export function createSourceControlCommandHandler(
  dependencies: SourceControlCommandDependencies,
): RuntimeCommandHandler {
  const resolveCommandRepository = async (socket: WebSocket, payload: {
    projectId: string;
    conversationId?: string;
    repositoryPath?: string;
    authorityRef?: string;
  }, options: { requireAuthority?: boolean; deadlineAt?: number; signal?: AbortSignal } = {}) => {
    const workspaceRoot = dependencies.workspacePath(
      payload.projectId,
      payload.conversationId,
    );
    if (!payload.repositoryPath) {
      if (options.requireAuthority) {
        throw new RuntimeRequestError("Refresh repository status before changing this repository.");
      }
      const canonicalWorkspace = await canonicalDirectoryPath(workspaceRoot, options);
      return {
        workspaceRoot,
        repositoryRoot: workspaceRoot,
        serializationRoot: await repositoryRoot(canonicalWorkspace),
        secureRoot: null,
        metadataMarkerIdentity: null,
      };
    }
    if (!payload.authorityRef) {
      throw new RuntimeRequestError(
        "Refresh repository status before changing this nested repository.",
      );
    }
    const repository = payload.repositoryPath === "."
      ? await (async () => {
          const canonicalWorkspace = await canonicalDirectoryPath(workspaceRoot, options);
          const owningRoot = await repositoryRoot(canonicalWorkspace, options);
          if (!isInsideOrEqual(owningRoot, canonicalWorkspace)) {
            throw new RuntimeRequestError(
              "The project workspace no longer belongs to its Git repository. Refresh and try again.",
            );
          }
          return await resolveWorkspaceGitRepositoryIdentity(
            owningRoot,
            ".",
            dependencies.secureFiles,
            options.signal,
          );
        })()
      : await resolveWorkspaceGitRepositoryIdentity(
          workspaceRoot,
          payload.repositoryPath,
          dependencies.secureFiles,
          options.signal,
        );
    const issuedRoot = await dependencies.secureFileAuthorities.resolve(
      socket,
      payload.authorityRef,
      "git-repository",
      repositoryAuthorityBinding(
        payload.projectId,
        payload.conversationId,
        workspaceRoot,
        payload.repositoryPath,
        repository.metadataMarkerIdentity,
      ),
      { signal: options.signal },
    );
    // Windows may report the same directory through case or 8.3 aliases on
    // separate realpath calls. The broker's retained filesystem identity and
    // creation time are the authority; the freshly resolved path is still
    // independently contained and bound to the exact Git metadata marker.
    if (
      !repository.secureRoot
      || repository.secureRoot.identity.dev !== issuedRoot.identity.dev
      || repository.secureRoot.identity.ino !== issuedRoot.identity.ino
      || repository.secureRoot.birthtimeNs !== issuedRoot.birthtimeNs
    ) {
      throw new RuntimeRequestError(
        "This repository changed after its status was loaded. Refresh and try again.",
      );
    }
    return {
      workspaceRoot,
      repositoryRoot: issuedRoot.root,
      serializationRoot: await repositoryRoot(issuedRoot.root, options),
      secureRoot: issuedRoot,
      metadataMarkerIdentity: repository.metadataMarkerIdentity,
    };
  };
  const verifyCommandRepository = async (
    secureRoot: Awaited<ReturnType<typeof resolveWorkspaceGitRepository>>["secureRoot"] | null,
    metadataMarkerIdentity: string | null,
    options: { deadlineAt?: number; signal?: AbortSignal } = {},
  ): Promise<void> => {
    if (!secureRoot || !metadataMarkerIdentity) return;
    await dependencies.secureFiles.verifyRoot(secureRoot, options.signal);
    if (
      !await sameFilesystemPath(
        await repositoryRoot(secureRoot.root, options),
        secureRoot.root,
        options,
      )
      || await repositoryMetadataMarkerIdentity(secureRoot.root, options)
        !== metadataMarkerIdentity
    ) {
      throw new RuntimeRequestError(
        "This repository changed after its status was loaded. Refresh and try again.",
      );
    }
  };
  const runVerifiedRepositoryOperation = async <Result>(
    repository: Awaited<ReturnType<typeof resolveCommandRepository>>,
    operation: (root: string) => Promise<Result>,
    options: { deadlineAt?: number; signal?: AbortSignal } = {},
  ): Promise<Result> => {
    await verifyCommandRepository(repository.secureRoot, repository.metadataMarkerIdentity, options);
    const result = await operation(repository.repositoryRoot);
    await verifyCommandRepository(repository.secureRoot, repository.metadataMarkerIdentity, options);
    return result;
  };
  const trackedRepositoryOptions = (
    repository: Awaited<ReturnType<typeof resolveCommandRepository>>,
    recoverReviewedCommit = true,
  ) => {
    const scanInvalidation = sourceControlMutationInvalidation(
      repository.repositoryRoot,
      repository.metadataMarkerIdentity,
    );
    if (
      !recoverReviewedCommit
      || !repository.secureRoot
      || !repository.metadataMarkerIdentity
    ) {
      return {
        recoverReviewedCommit: false,
        serializationRoot: repository.serializationRoot,
        ...scanInvalidation,
      };
    }
    return {
      recoverReviewedCommit: true,
      serializationRoot: repository.serializationRoot,
      ...scanInvalidation,
      verifyRepositoryIdentity: async () => await verifyCommandRepository(
        repository.secureRoot,
        repository.metadataMarkerIdentity,
      ),
    };
  };
  const issueLiveAuthority = async (
    socket: WebSocket,
    purpose: Parameters<SecureFileAuthorityRegistry["issue"]>[1],
    binding: readonly string[],
    root: Parameters<SecureFileAuthorityRegistry["issue"]>[3],
    signal?: AbortSignal,
  ): Promise<string | null> => {
    return await issueAuthorityForLiveOwner(
      () => socket.readyState === WebSocket.OPEN,
      async () => await dependencies.secureFileAuthorities.issue(
        socket,
        purpose,
        binding,
        root,
        { signal },
      ),
      () => dependencies.secureFileAuthorities.clearOwner(socket),
    );
  };

  return defineRuntimeCommandHandler([
    "git.refresh",
    "git.diff",
    "git.workspace.refresh",
    "git.workspace.diff",
    "git.turn.diff",
    "git.turn.compare",
    "git.branches",
    "git.branch.create",
    "git.branch.switch",
    "git.fetch",
    "git.pull",
    "git.commit",
    "git.stage",
    "git.unstage",
    "git.push",
    "git.pr.open",
    "git.pr.prepare",
    "git.pr.confidence",
    "git.pr.follow",
    "git.pr.create",
    ...GIT_HISTORY_COMMAND_TYPES,
  ], async (socket, command) => {
    switch (command.type) {
      case "git.refresh": {
        const deadlineAt = Date.now() + GIT_READ_OPERATION_TIMEOUT_MS;
        const deadline = new SourceControlDeadline(deadlineAt, "read");
        const path = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        let status: GitStatusSnapshot;
        try {
          const root = await deadline.run(
            async () => await repositoryRoot(path, { deadlineAt }),
          );
          const secureRoot = await deadline.run(
            async (signal) =>
              await dependencies.secureFiles.authorizeRoot(root, signal),
          );
          const metadataMarkerIdentity = await deadline.run(
            async () => await repositoryMetadataMarkerIdentity(root, {
              deadlineAt,
            }),
          );
          const inspected = await deadline.run(
            async () => await readSourceControlStatus({
              conversationId: command.payload.conversationId,
              deadlineAt,
              metadataMarkerIdentity,
              projectId: command.payload.projectId,
              repositoryRoot: secureRoot.root,
              workspaceRoot: path,
            }),
          );
          const verifiedMetadataMarkerIdentity = await deadline.run(
            async () => await repositoryMetadataMarkerIdentity(root, {
              deadlineAt,
            }),
          );
          if (metadataMarkerIdentity !== verifiedMetadataMarkerIdentity) {
            throw new GitError(
              "conflict",
              "The Git repository identity changed while it was being inspected.",
            );
          }
          await deadline.run(
            async (signal) =>
              await dependencies.secureFiles.verifyRoot(secureRoot, signal),
          );
          const authorityRef =
            await deadline.run(
              async (signal) => await issueLiveAuthority(
                socket,
                "git-repository",
                repositoryAuthorityBinding(
                  command.payload.projectId,
                  command.payload.conversationId,
                  path,
                  ".",
                  metadataMarkerIdentity,
                ),
                secureRoot,
                signal,
              ),
            );
          if (!authorityRef) return "handled";
          status = gitStatusSnapshot(inspected, authorityRef);
        } catch (error) {
          if (
            !(error instanceof GitError && error.code === "not-repository")
          ) {
            throw error;
          }
          status = emptyGitStatusSnapshot();
        } finally {
          deadline.dispose();
        }
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: { kind: "git.status", status },
        });
        return "handled";
      }
      case "git.diff": {
        const deadlineAt = Date.now() + GIT_READ_OPERATION_TIMEOUT_MS;
        const deadline = new SourceControlDeadline(deadlineAt, "read");
        const path = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        try {
          const metadataMarkerIdentity = await deadline.run(
            async () => await repositoryMetadataMarkerIdentity(path, {
              deadlineAt,
            }),
          );
          const secureRoot = await deadline.run(
            async (signal) =>
              await dependencies.secureFileAuthorities.resolve(
                socket,
                command.payload.authorityRef,
                "git-repository",
                repositoryAuthorityBinding(
                  command.payload.projectId,
                  command.payload.conversationId,
                  path,
                  ".",
                  metadataMarkerIdentity,
                ),
                { signal },
              ),
          );
          await deadline.run(
            async (signal) => await verifyCommandRepository(
              secureRoot,
              metadataMarkerIdentity,
              { deadlineAt, signal },
            ),
          );
          let commitReview: { authorityRef: string; fingerprint: string } | null = null;
          let diff;
          let status;
          if (command.payload.commitReview && !command.payload.path) {
            const before = await deadline.run(
              async () => await prepareGitCommitReview(
                secureRoot.root,
                { deadlineAt },
              ),
            );
            try {
              const text = await deadline.run(
                async () => await renderGitCommitReviewDiff(
                  secureRoot.root,
                  before,
                  { deadlineAt },
                ),
              );
              const after = await deadline.run(
                async () => await prepareGitCommitReview(
                  secureRoot.root,
                  { deadlineAt },
                ),
              );
              try {
                status = before.capture.status;
                diff = { text, truncated: false };
                if (
                  gitCommitReviewFingerprintsEqual(
                    before.capture.fingerprint,
                    after.capture.fingerprint,
                  )
                  && gitCommitReviewStatusMatches(before.capture, status)
                  && gitCommitReviewStatusMatches(after.capture, status)
                ) {
                  const authorityRef = await deadline.run(
                    async (signal) => await issueLiveAuthority(
                      socket,
                      "git-commit-review",
                      commitReviewAuthorityBinding(
                        command.payload.projectId,
                        command.payload.conversationId,
                        path,
                        ".",
                        metadataMarkerIdentity,
                        after.capture.fingerprint,
                      ),
                      secureRoot,
                      signal,
                    ),
                  );
                  if (!authorityRef) return "handled";
                  commitReview = {
                    authorityRef,
                    fingerprint: after.capture.fingerprint,
                  };
                }
              } finally {
                await after.selection.dispose().catch(() => undefined);
              }
            } finally {
              await before.selection.dispose().catch(() => undefined);
            }
          } else {
            [diff, status] = await deadline.runToSettlement(
              (signal, recordTriggeringFailure) => readSourceControlDiffAndStatus({
                conversationId: command.payload.conversationId,
                deadlineAt,
                filePath: command.payload.path,
                ignoreWhitespace: command.payload.ignoreWhitespace,
                metadataMarkerIdentity,
                projectId: command.payload.projectId,
                recordTriggeringFailure,
                repositoryRoot: secureRoot.root,
                secureFiles: dependencies.secureFiles,
                secureRoot,
                signal,
                workspaceRoot: path,
              }),
            );
          }
          await deadline.run(
            async (signal) => await verifyCommandRepository(
              secureRoot,
              metadataMarkerIdentity,
              { deadlineAt, signal },
            ),
          );
          const reviewMetadataChanged = Boolean(
            command.payload.conversationId
            && !command.payload.path
            && !diff.truncated
            && reconcileReviews(
              dependencies.store,
              command.payload.conversationId,
              diff.text,
            ),
          );
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: {
              kind: "git.diff",
              diff: {
                patch: diff.text,
                truncated: diff.truncated,
                files: changedFiles(status),
                commitReview,
              },
            },
          });
          if (reviewMetadataChanged) {
            dependencies.broadcastSnapshot();
          }
          return "handled";
        } finally {
          deadline.dispose();
        }
      }
      case "git.workspace.refresh": {
        const deadlineAt = Date.now() + WORKSPACE_GIT_DISCOVERY_TIMEOUT_MS;
        const deadline = new SourceControlDeadline(
          deadlineAt,
          "workspace-discovery",
        );
        const path = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        const maxRepositories = dependencies.store
          .project(command.payload.projectId).gitRepositoryLimit;
        const issuedAuthorityRefs: string[] = [];
        try {
          const discovered = await discoverFreshWorkspaceGitRepositories(
            path,
            {
              deadlineAt,
              maxRepositories,
              secureFiles: dependencies.secureFiles,
              scanAuthorityGeneration: sourceControlScanAuthorityGeneration(
                command.payload.projectId,
                command.payload.conversationId,
                path,
              ),
            },
          );
          deadline.requireTime();
          if (socket.readyState !== WebSocket.OPEN) return "handled";
          const repositories = await mapWithinSourceControlDeadline(
            discovered.snapshot.repositories,
            4,
            deadline,
            async (repository, signal) => {
              const authority = discovered.repositoryAuthorities.get(
                repository.repositoryPath,
              );
              if (!authority || repository.state !== "ready") {
                return { ...repository, authorityRef: null };
              }
              const authorityRef =
                await issueLiveAuthority(
                  socket,
                  "git-repository",
                  repositoryAuthorityBinding(
                    command.payload.projectId,
                    command.payload.conversationId,
                    path,
                    repository.repositoryPath,
                    authority.metadataMarkerIdentity,
                  ),
                  authority.secureRoot,
                  signal,
                );
              if (authorityRef) issuedAuthorityRefs.push(authorityRef);
              return { ...repository, authorityRef };
            },
          );
          const status = { ...discovered.snapshot, repositories };
          if (socket.readyState !== WebSocket.OPEN) {
            dependencies.secureFileAuthorities.clearOwner(socket);
            return "handled";
          }
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: { kind: "git.workspace.status", status },
          });
          return "handled";
        } catch (error) {
          deadline.cancel();
          for (const reference of issuedAuthorityRefs) {
            dependencies.secureFileAuthorities.revoke(socket, reference);
          }
          throw error;
        } finally {
          deadline.dispose();
        }
      }
      case "git.workspace.diff": {
        const deadlineAt = Date.now() + GIT_READ_OPERATION_TIMEOUT_MS;
        const deadline = new SourceControlDeadline(deadlineAt, "read");
        const path = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        try {
          const repository = await deadline.run(
            async (signal) => await resolveWorkspaceGitRepositoryIdentity(
              path,
              command.payload.repositoryPath,
              undefined,
              signal,
            ),
          );
          const secureRoot = await deadline.run(
            async (signal) =>
              await dependencies.secureFileAuthorities.resolve(
                socket,
                command.payload.authorityRef,
                "git-repository",
                repositoryAuthorityBinding(
                  command.payload.projectId,
                  command.payload.conversationId,
                  path,
                  command.payload.repositoryPath,
                  repository.metadataMarkerIdentity,
                ),
                { signal },
              ),
          );
          await deadline.run(
            async (signal) => await verifyCommandRepository(
              secureRoot,
              repository.metadataMarkerIdentity,
              { deadlineAt, signal },
            ),
          );
          let commitReview: { authorityRef: string; fingerprint: string } | null = null;
          let diff;
          let repositoryStatus;
          if (command.payload.commitReview && !command.payload.path) {
            const before = await deadline.run(
              async () => await prepareGitCommitReview(
                secureRoot.root,
                { deadlineAt },
              ),
            );
            try {
              const text = await deadline.run(
                async () => await renderGitCommitReviewDiff(
                  secureRoot.root,
                  before,
                  { deadlineAt },
                ),
              );
              const after = await deadline.run(
                async () => await prepareGitCommitReview(
                  secureRoot.root,
                  { deadlineAt },
                ),
              );
              try {
                repositoryStatus = before.capture.status;
                diff = { text, truncated: false };
                if (
                  gitCommitReviewFingerprintsEqual(
                    before.capture.fingerprint,
                    after.capture.fingerprint,
                  )
                  && gitCommitReviewStatusMatches(
                    before.capture,
                    repositoryStatus,
                  )
                  && gitCommitReviewStatusMatches(
                    after.capture,
                    repositoryStatus,
                  )
                ) {
                  const authorityRef = await deadline.run(
                    async (signal) => await issueLiveAuthority(
                      socket,
                      "git-commit-review",
                      commitReviewAuthorityBinding(
                        command.payload.projectId,
                        command.payload.conversationId,
                        path,
                        command.payload.repositoryPath,
                        repository.metadataMarkerIdentity,
                        after.capture.fingerprint,
                      ),
                      secureRoot,
                      signal,
                    ),
                  );
                  if (!authorityRef) return "handled";
                  commitReview = {
                    authorityRef,
                    fingerprint: after.capture.fingerprint,
                  };
                }
              } finally {
                await after.selection.dispose().catch(() => undefined);
              }
            } finally {
              await before.selection.dispose().catch(() => undefined);
            }
          } else {
            [diff, repositoryStatus] = await deadline.runToSettlement(
              (signal, recordTriggeringFailure) => readSourceControlDiffAndStatus({
                conversationId: command.payload.conversationId,
                deadlineAt,
                filePath: command.payload.path,
                ignoreWhitespace: command.payload.ignoreWhitespace,
                metadataMarkerIdentity: repository.metadataMarkerIdentity,
                projectId: command.payload.projectId,
                recordTriggeringFailure,
                repositoryRoot: secureRoot.root,
                secureFiles: dependencies.secureFiles,
                secureRoot,
                signal,
                workspaceRoot: path,
              }),
            );
          }
          await deadline.run(
            async (signal) => await verifyCommandRepository(
              secureRoot,
              repository.metadataMarkerIdentity,
              { deadlineAt, signal },
            ),
          );
          const reviewMetadataChanged = Boolean(
            command.payload.conversationId
            && !diff.truncated
            && reconcileReviews(
              dependencies.store,
              command.payload.conversationId!,
              diff.text,
              command.payload.repositoryPath,
              command.payload.path,
            ),
          );
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: {
              kind: "git.workspace.diff",
              diff: {
                repositoryPath: command.payload.repositoryPath,
                reviewMetadataChanged,
                patch: diff.text,
                truncated: diff.truncated,
                files: changedFiles(repositoryStatus),
                commitReview,
              },
            },
          });
          if (reviewMetadataChanged) {
            dependencies.broadcastSnapshot();
          }
          return "handled";
        } finally {
          deadline.dispose();
        }
      }
      case "git.turn.diff": {
        const conversation = dependencies.store.conversation(
          command.payload.conversationId,
        );
        if (conversation.projectId !== command.payload.projectId) {
          throw new RuntimeRequestError(
            "The thread does not belong to this project.",
          );
        }
        const turn = dependencies.store.agentTurn(command.payload.turnId);
        if (turn.conversationId !== conversation.id) {
          throw new RuntimeRequestError(
            "The Git artifact does not belong to this thread.",
          );
        }
        try {
          const diff = await dependencies.turnGitArtifacts.turnDiff(
            turn.id,
            command.payload.path,
          );
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: { kind: "git.turn.diff", diff },
          });
        } catch (error) {
          if (error instanceof TurnGitArtifactError) {
            throw new RuntimeRequestError(error.message);
          }
          throw error;
        }
        return "handled";
      }
      case "git.turn.compare": {
        const conversation = dependencies.store.conversation(
          command.payload.conversationId,
        );
        if (conversation.projectId !== command.payload.projectId) {
          throw new RuntimeRequestError(
            "The thread does not belong to this project.",
          );
        }
        const earlier = dependencies.store.agentTurn(
          command.payload.earlierTurnId,
        );
        const later = dependencies.store.agentTurn(
          command.payload.laterTurnId,
        );
        if (
          earlier.conversationId !== conversation.id
          || later.conversationId !== conversation.id
        ) {
          throw new RuntimeRequestError(
            "Both Git artifacts must belong to this thread.",
          );
        }
        const deadlineAt = Date.now() + GIT_READ_OPERATION_TIMEOUT_MS;
        const deadline = new SourceControlDeadline(deadlineAt, "read");
        try {
          const diff = await deadline.run(
            async (signal) =>
              await dependencies.turnGitArtifacts.compare(
                earlier.id,
                later.id,
                command.payload.path,
                deadlineAt,
                signal,
              ),
          );
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: { kind: "git.turn.diff", diff },
          });
        } catch (error) {
          if (error instanceof TurnGitArtifactError) {
            throw new RuntimeRequestError(error.message);
          }
          throw error;
        } finally {
          deadline.dispose();
        }
        return "handled";
      }
      case "git.branches":
        return await handleBranchListCommand(socket, command, {
          send: dependencies.send,
          inspectBranches: async (options) => {
            const repository = await resolveCommandRepository(socket,
              { ...command.payload, repositoryPath: "." }, { ...options, requireAuthority: true });
            return await runVerifiedRepositoryOperation(repository,
              async (root) => await listBranches(root, options), options);
          },
        });
      case "git.branch.create": {
        const repository = await resolveCommandRepository(
          socket,
          command.payload,
          { requireAuthority: true },
        );
        const result = await dependencies.workspaceRuns.trackSourceControl(
          "Create branch",
          command.payload.projectId,
          command.payload.conversationId,
          repository.workspaceRoot,
          command.requestId,
          async () => await runVerifiedRepositoryOperation(
            repository,
            async (root) => await createBranch(root, command.payload.name),
          ),
          trackedRepositoryOptions(repository),
        );
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "git.action",
            message:
              `Created ${result.status.branch ?? command.payload.name}.`,
          },
        });
        return "handled";
      }
      case "git.branch.switch": {
        const repository = await resolveCommandRepository(
          socket,
          command.payload,
          { requireAuthority: true },
        );
        const result = await dependencies.workspaceRuns.trackSourceControl(
          "Switch branch",
          command.payload.projectId,
          command.payload.conversationId,
          repository.workspaceRoot,
          command.requestId,
          async () => await runVerifiedRepositoryOperation(
            repository,
            async (root) => await switchBranch(root, command.payload.name, {
              remote: command.payload.remote,
              deadlineAt: Date.now() + GIT_READ_OPERATION_TIMEOUT_MS,
            }),
          ),
          trackedRepositoryOptions(repository),
        );
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "git.action",
            message:
              `Switched to ${result.status.branch ?? command.payload.name}.`,
          },
        });
        return "handled";
      }
      case "git.fetch": {
        const deadlineAt = Date.now() + GIT_READ_OPERATION_TIMEOUT_MS + 60_000;
        const deadline = new SourceControlDeadline(deadlineAt, "read");
        const cancellation = new AbortController();
        const cancel = (): void => cancellation.abort();
        socket.once("close", cancel);
        try {
          const repository = await deadline.runToSettlement(async (signal) =>
            await resolveCommandRepository(socket, command.payload, {
              requireAuthority: true, deadlineAt, signal: AbortSignal.any([signal, cancellation.signal]),
            }));
          await dependencies.workspaceRuns.trackSourceControl(
            "Fetch remote branches",
            command.payload.projectId,
            command.payload.conversationId,
            repository.workspaceRoot,
            command.requestId,
            async () => await deadline.runToSettlement(async (signal) =>
              await runVerifiedRepositoryOperation(repository,
                async (root) => await fetchRepository(root, { deadlineAt, signal: AbortSignal.any([signal, cancellation.signal]) }),
                { deadlineAt, signal })),
            { ...trackedRepositoryOptions(repository, false), cancellation },
          );
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: { kind: "git.action", message: "Fetched remote branches. Your local changes are preserved." },
          });
          return "handled";
        } finally {
          socket.off("close", cancel);
          deadline.dispose();
        }
      }
      case "git.pull": {
        const repository = await resolveCommandRepository(
          socket,
          command.payload,
          { requireAuthority: true },
        );
        await dependencies.workspaceRuns.trackSourceControl(
          "Pull changes",
          command.payload.projectId,
          command.payload.conversationId,
          repository.workspaceRoot,
          command.requestId,
          async () => await runVerifiedRepositoryOperation(
            repository,
            async (root) => await pullRepository(root, {
              deadlineAt: Date.now() + GIT_READ_OPERATION_TIMEOUT_MS + 60_000,
            }),
          ),
          trackedRepositoryOptions(repository),
        );
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "git.action",
            message: "Pulled the latest changes.",
          },
        });
        return "handled";
      }
      case "git.commit": {
        const repository = await resolveCommandRepository(socket, command.payload);
        const result = await dependencies.workspaceRuns.trackSourceControl(
          "Commit changes",
          command.payload.projectId,
          command.payload.conversationId,
          repository.workspaceRoot,
          command.requestId,
          async () => {
            await verifyCommandRepository(
              repository.secureRoot,
              repository.metadataMarkerIdentity,
            );
            const metadataMarkerIdentity = await repositoryMetadataMarkerIdentity(
              repository.repositoryRoot,
            );
            const reviewRoot = await dependencies.secureFileAuthorities.resolve(
              socket,
              command.payload.reviewReceipt.authorityRef,
              "git-commit-review",
              commitReviewAuthorityBinding(
                command.payload.projectId,
                command.payload.conversationId,
                repository.workspaceRoot,
                command.payload.repositoryPath ?? ".",
                metadataMarkerIdentity,
                command.payload.reviewReceipt.fingerprint,
              ),
              { consume: true },
            );
            if (
              !await sameFilesystemPath(
                reviewRoot.root,
                await realpath(repository.repositoryRoot),
              )
              || (
                repository.secureRoot
                && (
                  reviewRoot.identity.dev !== repository.secureRoot.identity.dev
                  || reviewRoot.identity.ino !== repository.secureRoot.identity.ino
                  || reviewRoot.birthtimeNs !== repository.secureRoot.birthtimeNs
                )
              )
            ) {
              throw new RuntimeRequestError(
                "This repository changed after its complete diff was reviewed. Refresh and try again.",
              );
            }
            const verifyReviewedRepository = async (
              signal?: AbortSignal,
            ): Promise<void> => {
              await dependencies.secureFiles.verifyRoot(reviewRoot, signal);
              if (
                !await sameFilesystemPath(
                  await repositoryRoot(reviewRoot.root, { signal }),
                  reviewRoot.root,
                )
                || await repositoryMetadataMarkerIdentity(reviewRoot.root, {
                  signal,
                })
                  !== metadataMarkerIdentity
              ) {
                throw new RuntimeRequestError(
                  "This repository changed after its complete diff was reviewed. Refresh and try again.",
                );
              }
            };
            const committed = await commitReviewedChanges(
              reviewRoot.root,
              command.payload.message,
              command.payload.paths ?? [],
              command.payload.reviewReceipt.fingerprint,
              {
                deadlineAt: Date.now() + GIT_READ_OPERATION_TIMEOUT_MS,
                verifyRepositoryIdentity: verifyReviewedRepository,
              },
            );
            try {
              await verifyCommandRepository(
                repository.secureRoot,
                repository.metadataMarkerIdentity,
              );
              await verifyReviewedRepository();
              return committed;
            } catch {
              return {
                ...committed,
                refreshWarning: committed.refreshWarning
                  ?? "The commit was created, but repository identity could not be refreshed yet.",
              };
            }
          },
          trackedRepositoryOptions(repository, false),
        );
        let refreshWarning = result.refreshWarning;
        if (command.payload.conversationId) {
          try {
            const current = await getUnifiedDiff(
              repository.repositoryRoot,
              {},
              undefined,
              dependencies.secureFiles,
              repository.secureRoot ?? undefined,
            );
            if (!current.truncated) {
              reconcileReviews(
                dependencies.store,
                command.payload.conversationId,
                current.text,
                command.payload.repositoryPath ?? ".",
              );
            } else {
              refreshWarning ??=
                "The commit was created, but its review state could not be refreshed yet.";
            }
          } catch {
            refreshWarning ??=
              "The commit was created, but its review state could not be refreshed yet.";
          }
        }
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "git.action",
            message: refreshWarning
              ? `Committed ${result.commit.slice(0, 7)}. ${refreshWarning}`
              : `Committed ${result.commit.slice(0, 7)}.`,
          },
        });
        dependencies.broadcastSnapshot();
        return "handled";
      }
      case "git.stage":
      case "git.unstage": {
        const repository = await resolveCommandRepository(socket, command.payload, { requireAuthority: true });
        return await handleStagingCommand({
          socket,
          command,
          send: dependencies.send,
          runTrackedRepositoryOperation: async (label, operation) =>
            await dependencies.workspaceRuns.trackSourceControl(label, command.payload.projectId,
              command.payload.conversationId, repository.workspaceRoot, command.requestId,
              async () => await runVerifiedRepositoryOperation(repository, operation),
              trackedRepositoryOptions(repository)),
        });
      }
      case "git.push": {
        const repository = await resolveCommandRepository(
          socket,
          command.payload,
          { requireAuthority: true },
        );
        await dependencies.workspaceRuns.trackSourceControl(
          "Push branch",
          command.payload.projectId,
          command.payload.conversationId,
          repository.workspaceRoot,
          command.requestId,
          async () => await runVerifiedRepositoryOperation(
            repository,
            pushCurrentBranch,
          ),
          trackedRepositoryOptions(repository),
        );
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "git.action",
            message: "Pushed the current branch.",
          },
        });
        return "handled";
      }
      case "git.log": case "git.commit.show": case "git.blame":
        return await handleGitHistoryCommand({ socket, command, resolveRepository: resolveCommandRepository, runVerified: runVerifiedRepositoryOperation, send: dependencies.send });
      case "git.pr.follow":
        return await handlePullRequestFollowCommand({ socket, command, dependencies, resolveRepository: resolveCommandRepository, runVerified: runVerifiedRepositoryOperation });
      case "git.pr.confidence":
        return await handlePreMergeConfidenceCommand({ socket, command, resolveRepository: resolveCommandRepository, runVerified: runVerifiedRepositoryOperation, send: dependencies.send });
      case "git.pr.prepare":
        return await handlePullRequestDraftCommand({ socket, command, resolveRepository: resolveCommandRepository, runVerified: runVerifiedRepositoryOperation, send: dependencies.send });
      case "git.pr.open": {
        const repository = await resolveCommandRepository(socket, command.payload, { requireAuthority: true });
        const url = await dependencies.workspaceRuns.trackSourceControl(
          "Prepare pull request",
          command.payload.projectId,
          command.payload.conversationId,
          repository.workspaceRoot,
          command.requestId,
          async () => await runVerifiedRepositoryOperation(
            repository,
            getPullRequestCreateUrl,
          ),
          trackedRepositoryOptions(repository),
        );
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "external.url",
            url,
            label: "Open pull request",
          },
        });
        return "handled";
      }
      case "git.pr.create": {
        const repository = await resolveCommandRepository(socket, command.payload, { requireAuthority: true });
        const url = await dependencies.workspaceRuns.trackSourceControl(
          "Create pull request",
          command.payload.projectId,
          command.payload.conversationId,
          repository.workspaceRoot,
          command.requestId,
          async () => await runVerifiedRepositoryOperation(
            repository,
            async (root) => await createGitHubPullRequest(root, command.payload, {
              verifyRepository: async () => await verifyCommandRepository(repository.secureRoot, repository.metadataMarkerIdentity),
            }),
          ),
          trackedRepositoryOptions(repository),
        );
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "external.url",
            url,
            label: "Open pull request",
          },
        });
        return "handled";
      }
      default:
        return "not-handled";
    }
  });
}

export async function discoverFreshWorkspaceGitRepositories(
  path: string,
  options: WorkspaceGitDiscoveryOptions,
  discover: typeof discoverWorkspaceGitRepositories =
    discoverWorkspaceGitRepositories,
) {
  const repositoryAuthorities = new Map<string, {
    secureRoot: Awaited<ReturnType<RuntimeSecureFileBroker["authorizeRoot"]>>;
    metadataMarkerIdentity: string;
  }>();
  const snapshot = await discover(path, {
    ...options,
    onRepositoryAuthorized: (
      repositoryPath,
      secureRoot,
      metadataMarkerIdentity,
    ) => {
      repositoryAuthorities.set(repositoryPath, {
        secureRoot,
        metadataMarkerIdentity,
      });
      options.onRepositoryAuthorized?.(
        repositoryPath,
        secureRoot,
        metadataMarkerIdentity,
      );
    },
  });
  return { snapshot, repositoryAuthorities };
}
