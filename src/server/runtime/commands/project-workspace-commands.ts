import WebSocket from "ws";

import type { ConversationAttachmentStore } from "../../../node/conversation-attachment-store";
import type { ServerEvent } from "../../../shared/contracts";
import { sourceLanguageForFile } from "../../../shared/source-language";
import { applyProjectAppearance } from "../../../shared/project-preference-defaults";
import {
  hasNativeProviderTerminalSession,
  isProviderTerminalSessionId,
} from "../../../shared/provider-terminal-resume";
import { restoreConversationCheckpoint } from "../checkpoint-restoration";
import {
  CHECKOUT_RESTORE_BUSY,
  CHECKOUT_RESTORE_TERMINAL_REFUSAL,
  claimCheckoutForRestore,
  isRolledBackTurnCheckpoint,
  ROLLED_BACK_CHECKPOINT,
} from "../checkout-restore-fence";
import {
  CheckpointError,
  deleteCheckpointsForConversations,
  resolveCheckpointCommonGitDir,
} from "../../checkpoints";
import { mayBeInsideGitRepository } from "../../git/paths";
import { gitFailureMetadata } from "../../git/failure-metadata";
import { importedResumeCwd } from "../../cli-import/resume-cwd";
import type { RuntimeStore } from "../../database";
import { cloneProject } from "../../project-clone";
import { inspectProjectIdentity } from "../../project-identity";
import { requireRuntimeDirectory } from "../../runtime-commands";
import { RuntimeRequestError } from "../../runtime-errors";
import { isWithinScratchRoot } from "../../scratch-root";
import { WorkspacePathAuthorityError } from "../../workspace-path-authority";
import type { TerminalManager } from "../../terminal";
import { PROVIDER_INFO, type ProviderManager } from "../../providers";
import type { ProviderInstallationUseTransfer } from
  "../../provider/contracts";
import type { ProviderTerminalResumeRegistry } from "../../provider/terminal-resume";
import { providerCleanupIncident } from "../../provider/run-cleanup-settlement";
import type { IncidentObservation } from "../../../node/application-incidents";
import type { RuntimeSecureFileBroker } from "../../secure-files";
import type { SecureFileAuthorityRegistry } from "../secure-file-authorities";
import {
  listWorkspaceEntries,
  readWorkspaceTextFile,
  searchWorkspaceContent,
  searchWorkspaceEntries,
  WorkspaceError,
  writeWorkspaceTextFile,
} from "../../workspace";
import type { WorkspaceRunController } from "../workspace-run-controller";
import type { TurnController } from "../turns/turn-controller";
import { providerRecoveryRecords } from "../turns/turn-checkout-activity";
import type { DuoLaunchCoordinator } from "../duo/duo-launch-coordinator";
import {
  defineRuntimeCommandHandler,
  type RuntimeCommandHandler,
} from "./command-router";

interface TerminalProviderResumeRejectionDiagnostic {
  phase: "preflight" | "authority" | "post-launch";
  reason:
    | "provider-running"
    | "turn-active"
    | "workspace-run-active"
    | "resume-authority-unavailable"
    | "socket-closed"
    | "checkout-active";
}

export interface ProjectWorkspaceCommandDependencies {
  store: RuntimeStore;
  dataDirectory: string;
  conversationAttachments: ConversationAttachmentStore;
  workspaceRuns: WorkspaceRunController<WebSocket>;
  turns: TurnController;
  providers: ProviderManager;
  providerTerminalResumes: ProviderTerminalResumeRegistry;
  duoLaunches?: Pick<DuoLaunchCoordinator, "reconcileProjectDeletion">;
  watchers?: { beforeProjectRemove?(projectId: string): () => void };
  agentSecrets?: { revokeForConversation(conversationId: string): void };
  revokeDesktopAccess?(projectId: string): void;
  terminals: TerminalManager;
  secureFiles: RuntimeSecureFileBroker;
  secureFileAuthorities: SecureFileAuthorityRegistry;
  workspacePath(projectId: string, conversationId?: string): string;
  rememberDeletedConversation(conversationId: string): void;
  forgetRemoteTranscript(conversationId: string): void;
  broadcastSnapshot(): void;
  send(socket: WebSocket, event: ServerEvent): void;
  reportTerminalProviderResumeRejection?(
    diagnostic: TerminalProviderResumeRejectionDiagnostic,
  ): void;
  reportIncident?(observation: IncidentObservation): unknown;
}

export function createProjectWorkspaceCommandHandler(
  dependencies: ProjectWorkspaceCommandDependencies,
): RuntimeCommandHandler {
  // One content search per socket: a newer query (typing) or a closed
  // socket cancels the previous scan instead of letting scans pile up.
  const contentSearches = new WeakMap<WebSocket, AbortController>();
  return defineRuntimeCommandHandler([
    "project.create",
    "project.select",
    "project.remove",
    "project.update",
    "workspace.entries",
    "workspace.search.content",
    "workspace.file.read",
    "workspace.file.write",
    "project.actions",
    "project.action.run",
    "checkpoint.revert",
    "terminal.create",
    "terminal.attach",
    "terminal.detach",
    "terminal.provider.resume",
    "terminal.input",
    "terminal.resize",
    "terminal.close",
  ], async (socket, command) => {
    switch (command.type) {
      case "project.create": {
        let path = requireRuntimeDirectory(command.payload.path);
        const refuseScratchFolder = (): void => {
          if (isWithinScratchRoot(dependencies.dataDirectory, path)) {
            throw new RuntimeRequestError("Inertia manages this folder for chats without a project. Choose another folder.");
          }
        };
        refuseScratchFolder();
        if (command.payload.clone) {
          const controller = new AbortController();
          const cancel = (): void => controller.abort();
          socket.once("close", cancel);
          try { path = await cloneProject(path, command.payload.clone, controller.signal); }
          finally { socket.off("close", cancel); }
          if (socket.readyState !== WebSocket.OPEN) return "handled";
        }
        const identity = await inspectProjectIdentity(path);
        refuseScratchFolder();
        const project = dependencies.store.createProject(
          command.payload.name,
          path,
          identity,
        );
        dependencies.broadcastSnapshot();
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: { kind: "project.created", projectId: project.id },
        });
        return "handled";
      }
      case "project.select":
        dependencies.store.selectProject(command.payload.projectId);
        return "mutation";
      case "project.remove": {
        const projectId = command.payload.projectId;
        if (dependencies.store.project(projectId).workspaceKind === "scratch") {
          throw new RuntimeRequestError("Delete chats without a project one at a time.");
        }
        const conversations = dependencies.store.projectConversations(projectId);
        const storedWorkspaces = (items: typeof conversations) => {
          const projectPath = dependencies.store.project(projectId).path;
          return [
            { projectId, checkoutPath: projectPath },
            ...items.map((conversation) => ({
              projectId: conversation.projectId,
              checkoutPath: conversation.worktreePath ?? projectPath,
            })),
          ];
        };
        if (conversations.some((conversation) => (
          dependencies.providerTerminalResumes.isActive(conversation.id)
        ))) {
          throw new RuntimeRequestError(
            "End resumed provider terminals for this project before removing it.",
          );
        }
        const workspaces = storedWorkspaces(conversations);
        if (
          workspaces.some(({ checkoutPath }) =>
            dependencies.turns.hasActiveCheckout(checkoutPath))
          || dependencies.store.hasRecordedActiveWorkspaceRunForProject(
            projectId,
          )
        ) {
          throw new RuntimeRequestError(
            "Stop active work for this project before removing it.",
          );
        }
        const reservationIds = dependencies.store.conversationWork
          .reserveProviderCheckouts(
            `project-delete:${command.requestId}`,
            workspaces,
          );
        if (!reservationIds) {
          throw new RuntimeRequestError(
            "Stop active work for this project before removing it.",
          );
        }
        try {
          if (
            dependencies.duoLaunches
            && !await dependencies.duoLaunches.reconcileProjectDeletion(
              projectId,
              reservationIds,
            )
          ) {
            throw new RuntimeRequestError(
              "A Duo in this project is still running or needs attention. Let its chats finish or stop them, or resolve it from the Duo dialog (the two-chats button in the sidebar), then remove the project again.",
            );
          }
          const latestConversations = dependencies.store.projectConversations(projectId);
          const latestWorkspaces = storedWorkspaces(latestConversations);
          if (
            latestConversations.length !== conversations.length
            || latestConversations.some((conversation) =>
              !conversations.some(({ id }) => id === conversation.id))
            || !dependencies.store.conversationWork
              .providerReservationsExactlyCover(
                reservationIds,
                latestWorkspaces,
              )
          ) {
            throw new RuntimeRequestError(
              "The project changed while removal was being prepared. Try again.",
            );
          }
          if (latestConversations.some((conversation) => (
            dependencies.providerTerminalResumes.isActive(conversation.id)
          ))) {
            throw new RuntimeRequestError(
              "End resumed provider terminals for this project before removing it.",
            );
          }
          if (
            latestWorkspaces.some(({ checkoutPath }) =>
              dependencies.turns.hasActiveCheckout(checkoutPath))
            || dependencies.store.hasRecordedActiveWorkspaceRunForProject(
              projectId,
            )
          ) {
            throw new RuntimeRequestError(
              "Stop active work for this project before removing it.",
            );
          }
          try {
            dependencies.store.assertProjectDeletionAllowed(projectId);
          } catch (error) {
            if (
              error instanceof Error
              && error.message.includes("Cancel the active Duo launch")
            ) throw new RuntimeRequestError(error.message);
            throw error;
          }
          const projectConversationIds = latestConversations.map(({ id }) => id);
          if (projectConversationIds.length > 0) {
            let projectRootPath: string | undefined;
            try {
              projectRootPath = typeof dependencies.store.projectPath === "function"
                ? dependencies.store.projectPath(projectId)
                : dependencies.store.project(projectId).path;
            } catch (error) {
              if (!(error instanceof WorkspacePathAuthorityError)) throw error;
            }
            const candidatePaths = new Set<string>([
              ...(projectRootPath === undefined ? [] : [projectRootPath]),
              ...latestConversations.flatMap(({ worktreePath }) => worktreePath ? [worktreePath] : []),
            ]);
            const cleanedCommonDirs = new Set<string>();
            for (const candidatePath of candidatePaths) {
              try {
                if (!await mayBeInsideGitRepository(candidatePath)) continue;
                const resolved = await resolveCheckpointCommonGitDir(candidatePath);
                if (cleanedCommonDirs.has(resolved.commonGitDir)) continue;
                cleanedCommonDirs.add(resolved.commonGitDir);
                await deleteCheckpointsForConversations(
                  resolved.gitRoot,
                  projectConversationIds,
                );
              } catch (error) {
                if (
                  error instanceof CheckpointError
                  && (error.message === "not-repository" || error.message === "not-found")
                ) {
                  continue;
                }
                console.warn("Project checkpoint ref cleanup failed.", {
                  projectId,
                  reason: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240),
                });
                dependencies.reportIncident?.({
                  code: "git.command-failed",
                  outcome: "failed",
                  context: { projectId, commandType: "project.remove" },
                  metadata: gitFailureMetadata(error),
                });
              }
            }
          }
          const attachmentIds = latestConversations.flatMap(({ id }) =>
            dependencies.store.attachments(id).map(({ id: attachmentId }) =>
              attachmentId));
          for (const { id } of latestConversations) dependencies.agentSecrets?.revokeForConversation(id);
          const publishRemovedWatcherLinks = dependencies.watchers?.beforeProjectRemove?.(projectId);
          const recoveryRecords = latestConversations.flatMap(({ id }) => providerRecoveryRecords(
            dependencies.store,
            dependencies.store.providerRunOwnership.forConversation(id),
          ));
          dependencies.store.removeProject(projectId, recoveryRecords);
          dependencies.revokeDesktopAccess?.(projectId);
          for (const identity of recoveryRecords) {
            dependencies.reportIncident?.(providerCleanupIncident(identity));
          }
          publishRemovedWatcherLinks?.();
          try {
            const referencedAttachmentIds = dependencies.store
              .referencedAttachmentIds(attachmentIds);
            await dependencies.conversationAttachments.release(
              attachmentIds.filter((attachmentId) =>
                !referencedAttachmentIds.has(attachmentId)),
            );
          } catch {
            // Startup reconciliation retries cleanup against authoritative SQL.
          }
          for (const { id } of latestConversations) {
            dependencies.rememberDeletedConversation(id);
            dependencies.forgetRemoteTranscript(id);
          }
          return "mutation";
        } finally {
          for (const reservationId of reservationIds) {
            dependencies.store.conversationWork.release(reservationId);
          }
        }
      }
      case "project.update": {
        const { projectId, expectedUpdatedAt, appearance, ...update } = command.payload;
        const current = dependencies.store.project(projectId);
        if (current.workspaceKind === "scratch") {
          throw new RuntimeRequestError("Chats without a project have no project settings.");
        }
        if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
          throw new RuntimeRequestError("This project changed in another view. Review the current settings and try again.");
        }
        dependencies.store.updateProject(projectId, appearance
          ? { ...update, preferences: applyProjectAppearance(update.preferences ?? current.preferences, appearance) }
          : update);
        if (current.preferences?.desktopAccess && update.preferences && update.preferences.desktopAccess !== true) {
          dependencies.revokeDesktopAccess?.(projectId);
        }
        return "mutation";
      }
      case "workspace.entries": {
        const path = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        const result = command.payload.query
          ? await searchWorkspaceEntries(path, command.payload.query)
          : await listWorkspaceEntries(path, command.payload.directory);
        const entries = result.entries
          .filter((entry) => (
            entry.kind === "file" || entry.kind === "directory"
          ))
          .map((entry) => ({
            path: entry.path,
            kind: entry.kind as "file" | "directory",
          }));
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "workspace.entries",
            directory: "directory" in result ? result.directory : "",
            entries,
            truncated: result.truncated,
          },
        });
        return "handled";
      }
      case "workspace.search.content": {
        const path = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        contentSearches.get(socket)?.abort();
        const controller = new AbortController();
        contentSearches.set(socket, controller);
        const cancel = (): void => controller.abort();
        socket.once("close", cancel);
        try {
          const result = await searchWorkspaceContent(
            path,
            command.payload.query,
            {
              maxResults: command.payload.maxResults,
              signal: controller.signal,
            },
          );
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: result.cancelled
              ? { kind: "workspace.search.content", matches: [], truncated: false, cancelled: true }
              : {
                kind: "workspace.search.content",
                matches: result.matches,
                truncated: result.truncated,
              },
          });
        } finally {
          socket.off("close", cancel);
          if (contentSearches.get(socket) === controller) {
            contentSearches.delete(socket);
          }
        }
        return "handled";
      }
      case "workspace.file.read": {
        const workspacePath = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        const secureRoot = await dependencies.secureFiles.authorizeRoot(
          workspacePath,
        );
        const readFile = (path: string) => readWorkspaceTextFile(
          workspacePath,
          path,
          {
            secureFiles: dependencies.secureFiles,
            secureRoot,
          },
        );
        let file;
        let usedFallback = false;
        try {
          file = await readFile(command.payload.path);
        } catch (error) {
          const fallbackPath = command.payload.fallbackPath;
          const canUseFallback = fallbackPath
            && error instanceof WorkspaceError
            && (
              error.code === "not-found"
              || (process.platform === "win32" && error.code === "invalid-input")
            );
          if (!canUseFallback) throw error;
          file = await readFile(fallbackPath);
          usedFallback = true;
        }
        const authorityRef = await dependencies.secureFileAuthorities.issue(
          socket,
          "workspace-save",
          [
            command.payload.projectId,
            command.payload.conversationId ?? "",
            workspacePath,
            file.path,
            file.contentDigest,
          ],
          secureRoot,
        );
        const language = sourceLanguageForFile(file.path, file.content);
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "workspace.file",
            usedFallback,
            file: {
              path: file.path,
              content: file.content,
              truncated: false,
              language: language.id,
              contentDigest: file.contentDigest,
              modifiedAt: file.modifiedAt,
              authorityRef,
            },
          },
        });
        return "handled";
      }
      case "workspace.file.write": {
        const workspacePath = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        const secureRoot = await dependencies.secureFileAuthorities.resolve(
          socket,
          command.payload.authorityRef,
          "workspace-save",
          [
            command.payload.projectId,
            command.payload.conversationId ?? "",
            workspacePath,
            command.payload.path,
            command.payload.expectedDigest,
          ],
          { consume: true },
        );
        const file = await writeWorkspaceTextFile(
          workspacePath,
          command.payload.path,
          command.payload.content,
          command.payload.expectedDigest,
          {
            secureFiles: dependencies.secureFiles,
            secureRoot,
          },
        );
        const authorityRef = await dependencies.secureFileAuthorities.issue(
          socket,
          "workspace-save",
          [
            command.payload.projectId,
            command.payload.conversationId ?? "",
            workspacePath,
            file.path,
            file.contentDigest,
          ],
          secureRoot,
        );
        const language = sourceLanguageForFile(file.path, file.content);
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "workspace.file",
            usedFallback: false,
            file: {
              path: file.path,
              content: file.content,
              truncated: false,
              language: language.id,
              contentDigest: file.contentDigest,
              modifiedAt: file.modifiedAt,
              authorityRef,
            },
          },
        });
        return "handled";
      }
      case "project.actions": {
        const actions = await dependencies.workspaceRuns.listActions(
          dependencies.workspacePath(
            command.payload.projectId,
            command.payload.conversationId,
          ),
          command.payload.projectId,
        );
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: { kind: "project.actions", actions },
        });
        return "handled";
      }
      case "project.action.run": {
        const cwd = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        await dependencies.workspaceRuns.startAction({
          owner: socket,
          cwd,
          projectId: command.payload.projectId,
          conversationId: command.payload.conversationId,
          actionId: command.payload.actionId,
          replacementRequestId: command.requestId,
          terminalId: command.payload.terminalId,
          cols: command.payload.cols,
          rows: command.payload.rows,
          onStarted: (terminalId) => {
            dependencies.send(socket, {
              type: "terminal.created",
              requestId: command.requestId,
              terminalId,
            });
          },
        });
        return "handled";
      }
      case "checkpoint.revert": {
        const revert = async (): Promise<void> => {
          const checkpoint = dependencies.store.checkpoint(
            command.payload.checkpointId,
          );
          if (checkpoint.conversationId !== command.payload.conversationId) {
            throw new RuntimeRequestError(
              "The checkpoint does not belong to this thread.",
            );
          }
          if (checkpoint.expiredAt) {
            throw new RuntimeRequestError(
              "This checkpoint was pruned and is no longer available to restore.",
            );
          }
          if (isRolledBackTurnCheckpoint(dependencies.store, checkpoint)) {
            throw new RuntimeRequestError(ROLLED_BACK_CHECKPOINT);
          }
          if (
            dependencies.store.hasActiveWorkspaceRunForConversation(
              command.payload.conversationId,
            )
            || !dependencies.providerTerminalResumes.acquire(
              command.payload.conversationId,
            )
          ) {
            throw new RuntimeRequestError(
              "Stop active work, reviews, or resumed terminals before restoring a checkpoint.",
            );
          }
          let releaseClaim: (() => void) | null = null;
          try {
            releaseClaim = claimCheckoutForRestore(
              dependencies.store,
              command.payload.conversationId,
              { turns: dependencies.turns, terminals: dependencies.terminals },
            );
            if (!releaseClaim) throw new RuntimeRequestError(CHECKOUT_RESTORE_BUSY);
            await restoreConversationCheckpoint(
              dependencies.store,
              checkpoint,
              () => dependencies.broadcastSnapshot(),
            );
          } finally {
            releaseClaim?.();
            dependencies.providerTerminalResumes.release(
              command.payload.conversationId,
            );
          }
        };
        await dependencies.store.orchestration.lanes.run(command.payload.conversationId, revert);
        dependencies.send(socket, { type: "request.ok", requestId: command.requestId });
        dependencies.broadcastSnapshot();
        return "handled";
      }
      case "terminal.create": {
        const cwd = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        if (dependencies.store.conversationWork.hasRestoreClaim(cwd)) {
          throw new RuntimeRequestError(CHECKOUT_RESTORE_TERMINAL_REFUSAL);
        }
        if (dependencies.store.conversationWork.hasExclusiveCheckout(cwd)) {
          throw new RuntimeRequestError("This checkout is finishing an automatic Git update. Try opening the terminal again shortly.");
        }
        const terminalId = dependencies.terminals.create(
          socket,
          cwd,
          command.payload.cols,
          command.payload.rows,
          undefined,
          undefined,
          {
            projectId: command.payload.projectId,
            conversationId: command.payload.conversationId ?? null,
          },
        );
        dependencies.send(socket, {
          type: "terminal.created",
          requestId: command.requestId,
          terminalId,
        });
        return "handled";
      }
      case "terminal.attach": {
        const cwd = dependencies.workspacePath(
          command.payload.projectId,
          command.payload.conversationId,
        );
        const attachment = dependencies.terminals.attach(
          socket,
          command.payload.terminalId,
          cwd,
          {
            projectId: command.payload.projectId,
            conversationId: command.payload.conversationId ?? null,
          },
          command.payload.cols,
          command.payload.rows,
          command.payload.replacementRequestId,
          command.payload.background === true
            && command.payload.replacementRequestId === undefined,
        );
        dependencies.send(socket, attachment.providerResume
          ? {
              type: "terminal.created",
              requestId: command.requestId,
              terminalId: attachment.terminalId,
              providerResume: attachment.providerResume,
              providerResumeConversationId:
                attachment.providerResumeConversationId,
            }
          : {
              type: "terminal.created",
              requestId: command.requestId,
              terminalId: attachment.terminalId,
            });
        return "handled";
      }
      case "terminal.detach":
        dependencies.terminals.detach(socket, command.payload.terminalId);
        dependencies.send(socket, {
          type: "request.ok",
          requestId: command.requestId,
        });
        return "handled";
      case "terminal.provider.resume": {
        const rejectResume = (
          phase: TerminalProviderResumeRejectionDiagnostic["phase"],
          reason: TerminalProviderResumeRejectionDiagnostic["reason"],
          message = "Stop the active provider session for this chat before resuming it in another terminal.",
        ): never => {
          dependencies.reportTerminalProviderResumeRejection?.({
            phase,
            reason,
          });
          throw new RuntimeRequestError(message);
        };
        const conversation = dependencies.store.conversation(
          command.payload.conversationId,
        );
        if (conversation.projectId !== command.payload.projectId) {
          throw new RuntimeRequestError(
            "The conversation does not belong to this project.",
          );
        }
        if (!conversation.providerSessionId) {
          throw new RuntimeRequestError(
            "No resumable provider CLI session is stored for this chat. It may be new or the saved session may be stale.",
          );
        }
        if (!isProviderTerminalSessionId(conversation.providerSessionId)) {
          throw new RuntimeRequestError(
            "The saved provider session identifier is invalid or stale.",
          );
        }
        if (!hasNativeProviderTerminalSession(conversation)) {
          throw new RuntimeRequestError(
            "This chat does not use the provider's native CLI session store, so Inertia cannot resume it truthfully in a terminal.",
          );
        }
        const cwd = dependencies.workspacePath(
          command.payload.projectId,
          conversation.id,
        );
        const resumeCwd = importedResumeCwd(dependencies.store, conversation.id, conversation.providerSessionId, cwd);
        if (dependencies.providers.isRunning(conversation.id)) {
          rejectResume("preflight", "provider-running");
        }
        if (dependencies.turns.isActive(conversation.id)) {
          rejectResume("preflight", "turn-active");
        }
        if (dependencies.store.hasRecordedActiveWorkspaceRunForConversation(
          conversation.id,
        )) {
          rejectResume("preflight", "workspace-run-active");
        }
        if (dependencies.providerTerminalResumes.isActive(conversation.id)) {
          rejectResume("authority", "resume-authority-unavailable");
        }
        if (!await dependencies.providerTerminalResumes.acquireWhenAvailable(
          conversation.id,
        )) {
          rejectResume("authority", "resume-authority-unavailable");
        }
        let installationUse: ProviderInstallationUseTransfer | undefined;
        try {
          const launch = await dependencies.providers.terminalResumeLaunch(
            conversation.id,
            conversation.providerId,
            conversation.providerSessionId,
            resumeCwd,
          );
          installationUse = launch.installationUse;
          if (socket.readyState !== WebSocket.OPEN) {
            rejectResume(
              "post-launch",
              "socket-closed",
              "The terminal connection closed before the provider session could start.",
            );
          }
          if (dependencies.providers.isRunning(conversation.id)) {
            rejectResume("post-launch", "provider-running");
          }
          if (dependencies.turns.isActive(conversation.id)) {
            rejectResume("post-launch", "turn-active");
          }
          if (dependencies.turns.hasActiveCheckout(cwd)) {
            rejectResume("post-launch", "checkout-active");
          }
          if (dependencies.store.hasRecordedActiveWorkspaceRunForConversation(
            conversation.id,
          )) {
            rejectResume("post-launch", "workspace-run-active");
          }
          const providerResume = {
            providerId: conversation.providerId,
            providerLabel: PROVIDER_INFO[conversation.providerId].name,
            sessionId: conversation.providerSessionId,
          };
          const terminalId = await dependencies.terminals.replaceProcess(
            socket,
            command.payload.terminalId,
            cwd,
            launch.executable,
            launch.args,
            launch.env,
            command.payload.cols,
            command.payload.rows,
            () => dependencies.providerTerminalResumes.release(conversation.id),
            undefined,
            {
              descriptor: providerResume,
              conversationId: conversation.id,
              ...(resumeCwd === cwd ? {} : { cwd: resumeCwd }),
            },
            false,
            command.requestId,
            launch.installationUse,
          );
          dependencies.send(socket, {
            type: "terminal.created",
            requestId: command.requestId,
            terminalId,
            providerResume,
            providerResumeConversationId: conversation.id,
          });
        } catch (error) {
          installationUse?.abandonBeforeSpawn();
          dependencies.providerTerminalResumes.release(conversation.id);
          throw error;
        }
        return "handled";
      }
      case "terminal.input":
        dependencies.terminals.input(
          socket,
          command.payload.terminalId,
          command.payload.data,
        );
        dependencies.send(socket, {
          type: "request.ok",
          requestId: command.requestId,
        });
        return "handled";
      case "terminal.resize":
        dependencies.terminals.resize(
          socket,
          command.payload.terminalId,
          command.payload.cols,
          command.payload.rows,
        );
        dependencies.send(socket, {
          type: "request.ok",
          requestId: command.requestId,
        });
        return "handled";
      case "terminal.close":
        await dependencies.terminals.close(socket, command.payload.terminalId);
        dependencies.send(socket, {
          type: "request.ok",
          requestId: command.requestId,
        });
        return "handled";
      default:
        return "not-handled";
    }
  });
}
