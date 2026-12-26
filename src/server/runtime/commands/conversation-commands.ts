import type { ConversationDelegation } from "../../../shared/orchestration-delegation";
import type WebSocket from "ws";
import { resolve } from "node:path";

import type { ConversationAttachmentStore } from "../../../node/conversation-attachment-store";

import {
  type AgentTurn,
  type Conversation,
  type ServerEvent,
} from "../../../shared/contracts";
import {
  continuationSelectionMoved,
  officiallyAllowsFastModeSwitchWithinSession,
  officiallyAllowsModelSwitchWithinSession,
  resolveContinuationDecision,
} from "../../../shared/continuation-policy";
import {
  modelSelectionSchema,
  providerNativeModelSelection,
  type ModelSelection,
} from "../../../shared/model-routing";
import { isAgentTurnTerminalStatus } from "../../../shared/turn-lifecycle";
import { CheckpointError, deleteCheckpoints } from "../../checkpoints";
import { mayBeInsideGitRepository, repositoryRoot } from "../../git/paths";
import { gitFailureMetadata } from "../../git/failure-metadata";
import type { RuntimeStore } from "../../database";
import {
  inspectOwnedWorktreeCleanupState,
  inspectUnacknowledgedWorktreeCreation,
  removeOwnedWorktree,
} from "../../git";
import type { IncidentObservation } from "../../../node/application-incidents";
import type { ProviderTerminalResumeRegistry } from "../../provider/terminal-resume";
import {
  ownedProviderStopBudgetMs,
  providerCleanupIncident,
} from "../../provider/run-cleanup-settlement";
import type { ProviderManager } from "../../providers";
import { RuntimeRequestError } from "../../runtime-errors";
import type { BackendProfileController } from "../backends/backend-profile-controller";
import { ConversationCreationService } from "../conversation-creation-service";
import type { DuoLaunchCoordinator } from "../duo/duo-launch-coordinator";
import type { NativeGoalReads, NativeGoalReadScope } from "../native-goal-reads";
import type { IsolatedRunController } from "../reviews/isolated-run-controller";
import type { RuntimeSyncHub } from "../runtime-sync-hub";
import type { TurnController } from "../turns/turn-controller";
import type { WorkspaceRunController } from "../workspace-run-controller";
import { liveProviderRunOwnership, providerRecoveryRecords } from "../turns/turn-checkout-activity";
import { delegationSubtreeCancelFor, requestAgentStop } from "./agent-stop-command";
import {
  defineRuntimeCommandHandler,
  type RuntimeCommandHandler,
} from "./command-router";
import { ConversationContextService } from "../conversation-context-service";
import type {
  ConversationContextRequestCoordinator,
} from "../conversation-context-request-coordinator";
import type { ConversationRollbackResult } from "../../../shared/orchestration-history";
import { MergeBackError } from "../../orchestration-v2/merge-back-repository";
import { ConversationGroupConflictError } from "../../persistence/conversation-group-repository";
import { OrchestrationConflict, type CommandSource, type JsonValue } from "../../orchestration-v2/types";
import type { OrchestrationDomainEvent } from "../../../shared/orchestration-v2";
import { commandRejection } from "./command-rejection";

type ConversationUpdatePayload = Extract<
  Parameters<RuntimeCommandHandler>[1],
  { type: "conversation.update" }
>["payload"];

const ACTIVE_RUN_CONFIGURATION_MESSAGE = "Stop the active run or review before changing its agent configuration.";

function selectionMovedSinceTurn(
  dependencies: ConversationCommandDependencies,
  current: Conversation,
  turn: AgentTurn,
): boolean {
  try {
    return continuationSelectionMoved(
      turn.continuationIdentity,
      turn.modelSelection.modelId,
      dependencies.providers.resolveModelRoute(current.modelSelection).continuationIdentity,
      current.modelSelection.modelId,
    );
  } catch {
    return false;
  }
}

function requestedConversationModelSelection(
  current: Conversation,
  update: ConversationUpdatePayload,
): ModelSelection {
  if (update.modelSelection) return update.modelSelection;
  if (
    update.providerId === undefined
    && update.model === undefined
    && update.reasoningEffort === undefined
  ) {
    return current.modelSelection;
  }

  const providerId = update.providerId ?? current.providerId;
  const providerChanged = providerId !== current.providerId;
  return providerNativeModelSelection({
    providerId,
    modelId: update.model ?? (
      providerChanged ? "provider-default" : current.modelSelection.modelId
    ),
    alias: update.model ?? (
      providerChanged ? null : current.modelSelection.alias
    ),
    reasoningEffort: update.reasoningEffort ?? (
      providerChanged ? null : current.modelSelection.reasoningEffort
    ),
    providerOptions: providerChanged
      ? {}
      : current.modelSelection.providerOptions,
  });
}

export interface ConversationCommandDependencies {
  orphanSweepAfter?: Promise<unknown>;
  store: RuntimeStore;
  conversationAttachments: ConversationAttachmentStore;
  providers: ProviderManager;
  backendProfileController: BackendProfileController;
  workspaceRuns: WorkspaceRunController<WebSocket>;
  providerTerminalResumes: ProviderTerminalResumeRegistry;
  runtimeSync: RuntimeSyncHub<WebSocket>;
  duoLaunches?: Pick<
    DuoLaunchCoordinator,
    "reconcileConversationDeletion"
  > & Partial<Pick<DuoLaunchCoordinator, "canReconcileConversationDeletion">>;
  watchers?: {
    onConversationArchived(conversationId: string): void;
    assertConversationDeletable?(conversationId: string): void;
    beforeConversationDelete?(conversationId: string): () => void;
  };
  deletedConversationIds: Set<string>;
  dataDirectory: string;
  rollbackHistory?(input: { conversationId: string; turnId: string | null; restoreFiles?: boolean; source: CommandSource }): Promise<ConversationRollbackResult>;
  rememberDeletedConversation(conversationId: string): void;
  forgetRemoteTranscript(conversationId: string): void;
  broadcastSnapshot(): void;
  publicError(error: unknown): string;
  send(socket: WebSocket, event: ServerEvent): void;
  testHooks?: {
    afterIsolatedWorktreeCreate?: () => void | Promise<void>;
  };
  creation?: ConversationCreationService;
  contextRequests?: ConversationContextRequestCoordinator;
  agentSecrets?: { revokeForConversation(conversationId: string): void };
  nativeGoalReads?: Pick<NativeGoalReads, "quiesce">;
  reportIncident?(observation: IncidentObservation): unknown;
  decorateDelegation?(delegation: ConversationDelegation): ConversationDelegation | undefined;
  queuedMessages?: {
    schedule(conversationId: string): void | Promise<void>;
    onWorktreeSetupRetried?(conversationId: string): void;
  };
  turns?: TurnController;
  isolatedRuns?: IsolatedRunController<WebSocket>;
  onConversationDeleted?(conversationId: string, projectId: string): void;
}

const MAX_ORPHAN_SWEEP_PASSES = 32;
const DUO_DELETE_BLOCKED_MESSAGE = "This chat belongs to a Duo that is still running or needs attention. Let its chats finish or stop them, or resolve it from the Duo dialog (the two-chats button in the sidebar), then delete again.";
const orphanSweepsByStore = new WeakMap<object, Promise<number>>();

export async function sweepOrphanedSubagents(dependencies: ConversationCommandDependencies): Promise<number> {
  const skipped = new Set<string>();
  let deleted = 0;
  for (let pass = 0; pass < MAX_ORPHAN_SWEEP_PASSES; pass += 1) {
    const orphanIds = dependencies.store.orphanedSubagentIds().filter((id) => !skipped.has(id));
    if (orphanIds.length === 0) break;
    for (const orphanId of orphanIds) {
      if (orphanBusy(dependencies, orphanId)) {
        skipped.add(orphanId);
        continue;
      }
      try {
        await deleteConversationWithCleanup(dependencies, orphanId, `orphan-sweep:${orphanId}`, () => {
          if (orphanBusy(dependencies, orphanId)) {
            throw new RuntimeRequestError("An orphaned subagent started work during the sweep.");
          }
        });
        deleted += 1;
      } catch {
        skipped.add(orphanId);
      }
    }
  }
  return deleted;
}

function orphanBusy(dependencies: ConversationCommandDependencies, conversationId: string): boolean {
  return dependencies.turns?.isActive(conversationId) === true
    || dependencies.turns?.isReleasing(conversationId) === true
    || dependencies.isolatedRuns?.has(conversationId) === true;
}

export function orphanSweepFor(store: object): Promise<number> | undefined {
  return orphanSweepsByStore.get(store);
}

function startOrphanSweep(dependencies: ConversationCommandDependencies): void {
  if (orphanSweepsByStore.has(dependencies.store)) return;
  const sweep = (dependencies.orphanSweepAfter ?? new Promise<void>((resolve) => { setImmediate(resolve); }))
    .then(() => sweepOrphanedSubagents(dependencies))
    .catch(() => 0);
  orphanSweepsByStore.set(dependencies.store, sweep);
}

export async function deleteConversationWithCleanup(
  dependencies: ConversationCommandDependencies,
  targetConversationId: string,
  requestId: string,
  assertStillIdle?: () => void,
): Promise<void> {
  const conversation = dependencies.store.conversation(
    targetConversationId,
  );
  assertConversationDeletable(dependencies, conversation.id);
  let ownership = dependencies.store.conversationWorktrees.get(
    conversation.id,
  );
  const checkoutPath = conversation.worktreePath
    ?? ownership?.path
    ?? dependencies.store.projectPath(conversation.projectId);
  const deletionReservationId = `conversation-delete:${requestId}`;
  if (!dependencies.providerTerminalResumes.acquireAtCheckout(
    conversation.id,
    conversation.projectId,
    checkoutPath,
    deletionReservationId,
  )) {
    throw new RuntimeRequestError(
      "End the resumed provider terminal before deleting this thread.",
    );
  }
  const goalReadHolds: Array<() => void> = [];
  let exclusiveReservationHeld: string | null = null;
  const holdGoalReads = async (scope: NativeGoalReadScope): Promise<void> => {
    const release = await dependencies.nativeGoalReads?.quiesce(scope);
    if (release) goalReadHolds.push(release);
  };
  try {
    if (liveProviderRunOwnership(
      dependencies.store,
      dependencies.store.providerRunOwnership.forConversation(conversation.id),
    ).length > 0) {
      throw new RuntimeRequestError(
        "Provider process cleanup is unconfirmed. Keep this thread and its checkout until Inertia confirms the prior runtime process tree stopped.",
      );
    }
    if (
      dependencies.store.hasRecordedActiveWorkspaceRunForConversation(
        conversation.id,
      )
    ) {
      throw new RuntimeRequestError(
        "Stop the active run or review before deleting this thread.",
      );
    }
    if (ownership?.creationState === "creating") {
      const creation = await inspectUnacknowledgedWorktreeCreation(
        dependencies.store.projectPath(conversation.projectId),
        ownership.path,
        ownership.branch,
      );
      if (creation === "absent") {
        dependencies.store.conversationWorktrees.rejectCreation(
          conversation.id,
        );
        ownership = null;
      } else {
        throw new RuntimeRequestError(
          "Worktree creation was interrupted and Git artifacts remain. Inertia preserved this thread and its ownership receipt. Remove the retained linked worktree and generated branch manually with Git, then delete the thread again.",
        );
      }
    }
    if (
      ownership?.ownsWorktree
      && (
        conversation.worktreePath === null
        || resolve(conversation.worktreePath) !== resolve(ownership.path)
      )
    ) {
      throw new RuntimeRequestError(
        "The isolated worktree no longer matches this thread's ownership receipt.",
      );
    }
    if (
      dependencies.duoLaunches
      && !await dependencies.duoLaunches.reconcileConversationDeletion(
        conversation.id,
        deletionReservationId,
      )
    ) {
      throw new RuntimeRequestError(DUO_DELETE_BLOCKED_MESSAGE);
    }
    try {
      dependencies.store.assertConversationDeletionAllowed(
        conversation.id,
      );
    } catch (error) {
      if (
        error instanceof Error
        && error.message.includes("Cancel the active Duo launch")
      ) throw new RuntimeRequestError(error.message);
      throw error;
    }
    assertStillIdle?.();
    await holdGoalReads({ conversationId: conversation.id });
    const ownedWorktree = ownership?.ownsWorktree ? ownership : null;
    let removeOwnedCheckout = false;
    if (ownedWorktree) {
      const sharedCheckout = dependencies.store.projectConversations(conversation.projectId)
        .find((candidate) => (
          candidate.id !== conversation.id
          && candidate.worktreePath !== null
          && resolve(candidate.worktreePath)
            === resolve(conversation.worktreePath!)
        ));
      if (sharedCheckout) {
        dependencies.store.conversationWorktrees.transfer(
          conversation.id,
          sharedCheckout.id,
        );
      } else {
        removeOwnedCheckout = true;
      }
    }
    const isScratchProject = dependencies.store.project(conversation.projectId).workspaceKind === "scratch";
    const projectPath = dependencies.store.projectPath(conversation.projectId);
    const shouldDeleteCheckpoints = !isScratchProject && await mayBeInsideGitRepository(projectPath);
    if (removeOwnedCheckout || shouldDeleteCheckpoints) {
      const serializationRoot = await repositoryRoot(projectPath).catch(() => null);
      const runGitMutations = async (): Promise<void> => {
        assertStillIdle?.();
        if (removeOwnedCheckout && ownedWorktree) {
          if (typeof dependencies.store.conversationWork?.upgradeToExclusiveCheckout === "function") {
            if (!dependencies.store.conversationWork.upgradeToExclusiveCheckout(
              deletionReservationId,
              conversation.projectId,
              ownedWorktree.path,
            )) {
              throw new RuntimeRequestError(
                "Stop active work before deleting this thread.",
              );
            }
            exclusiveReservationHeld = deletionReservationId;
          }
          await holdGoalReads({ checkoutPath: ownedWorktree.path });
          const removal = await removeOwnedWorktree(
            projectPath,
            ownedWorktree.path,
            ownedWorktree.branch,
            ownedWorktree.branchHead,
            ownedWorktree.worktreeId,
            ownedWorktree.repositoryIdentity,
            ownedWorktree.ownershipToken,
            ownedWorktree.filesystemReceipt,
          );
          if (removal === "conflict") {
            throw new RuntimeRequestError(
              "The isolated worktree was replaced or changed ownership, so it was preserved.",
            );
          }
          if (removal === "retained") {
            throw new RuntimeRequestError(
              "The isolated worktree is still registered. Inertia preserved it because Git cannot atomically verify ownership during removal. Remove this linked worktree manually with Git, then delete the thread again.",
            );
          }
        }
        if (shouldDeleteCheckpoints) {
          try {
            await deleteCheckpoints(projectPath, conversation.id);
          } catch (error) {
            if (
              !(error instanceof CheckpointError
                && (error.message === "not-repository" || error.message === "not-found"))
            ) {
              console.warn("Conversation checkpoint ref cleanup failed.", {
                projectId: conversation.projectId,
                conversationId: conversation.id,
                reason: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240),
              });
              dependencies.reportIncident?.({
                code: "git.command-failed",
                outcome: "failed",
                context: {
                  projectId: conversation.projectId,
                  conversationId: conversation.id,
                  commandType: "conversation.delete",
                },
                metadata: gitFailureMetadata(error),
              });
            }
          }
        }
      };
      if (
        serializationRoot
        && typeof dependencies.workspaceRuns?.serializeRepositoryMutation === "function"
      ) {
        await dependencies.workspaceRuns.serializeRepositoryMutation(
          serializationRoot,
          runGitMutations,
        );
      } else {
        await runGitMutations();
      }
    }
    assertStillIdle?.();
    const finalConversation = dependencies.store.conversation(
      targetConversationId,
    );
    const attachmentIds = dependencies.store
      .attachments(finalConversation.id)
      .map(({ id }) => id);
    const contextTargetConversationIds = dependencies.store.contextPackets
      .targetConversationIdsForSource(finalConversation.id);
    const delegationNeighbourIds = delegationNeighbours(dependencies.store, finalConversation.id);
    dependencies.contextRequests?.cancelForSource(finalConversation.id);
    dependencies.agentSecrets?.revokeForConversation(finalConversation.id);
    const publishDeletedWatcherLinks = dependencies.watchers?.beforeConversationDelete?.(finalConversation.id);
    const recoveryRecords = providerRecoveryRecords(
      dependencies.store,
      dependencies.store.providerRunOwnership.forConversation(finalConversation.id),
    );
    dependencies.store.deleteConversation(
      finalConversation.id,
      recoveryRecords,
    );
    dependencies.onConversationDeleted?.(finalConversation.id, finalConversation.projectId);
    for (const identity of recoveryRecords) {
      dependencies.reportIncident?.(providerCleanupIncident(identity));
    }
    publishDeletedWatcherLinks?.();
    for (const targetId of new Set([...contextTargetConversationIds, ...delegationNeighbourIds])) {
      dependencies.runtimeSync.broadcast({
        type: "conversation.detail.invalidated",
        conversationId: targetId,
      });
    }
    try {
      const referencedAttachmentIds = dependencies.store
        .referencedAttachmentIds(attachmentIds);
      await dependencies.conversationAttachments.release(
        attachmentIds.filter((attachmentId) =>
          !referencedAttachmentIds.has(attachmentId)),
      );
    } catch {
      void 0;
    }
    dependencies.rememberDeletedConversation(
      finalConversation.id,
    );
    dependencies.forgetRemoteTranscript(finalConversation.id);
  } finally {
    for (const release of goalReadHolds) release();
    if (exclusiveReservationHeld) {
      dependencies.store.conversationWork?.release(exclusiveReservationHeld);
    }
    dependencies.providerTerminalResumes.release(conversation.id);
  }
}

interface CascadeStop {
  turn: boolean;
  isolatedRun: boolean;
}

const NO_CASCADE_STOP: CascadeStop = { turn: false, isolatedRun: false };

function cascadeStopFor(dependencies: ConversationCommandDependencies, conversationId: string): CascadeStop {
  return {
    turn: dependencies.turns?.isActive(conversationId) === true
      || dependencies.turns?.isReleasing(conversationId) === true,
    isolatedRun: dependencies.isolatedRuns?.has(conversationId) === true,
  };
}

function workspaceRunEndedByCascade(
  dependencies: ConversationCommandDependencies,
  conversationId: string,
  run: { id: string; kind: string },
  cascade: CascadeStop,
): boolean {
  if (cascade.isolatedRun && dependencies.isolatedRuns?.ownsWorkspaceRun(run.id) === true) return true;
  if (!cascade.turn || run.kind !== "agent") return false;
  return dependencies.store.agentTurnsForConversation(conversationId).some((turn) => turn.runId === run.id);
}

async function assertSubtreeWorktreesRemovable(
  dependencies: ConversationCommandDependencies,
  deletionOrder: readonly string[],
): Promise<void> {
  const deleted = new Set<string>();
  const owners = new Map<string, string>();
  for (const conversationId of deletionOrder) {
    const ownership = dependencies.store.conversationWorktrees.get(conversationId);
    if (ownership?.ownsWorktree && ownership.creationState !== "creating") owners.set(resolve(ownership.path), conversationId);
  }
  for (const conversationId of deletionOrder) {
    const conversation = dependencies.store.conversation(conversationId);
    deleted.add(conversationId);
    const path = conversation.worktreePath === null ? null : resolve(conversation.worktreePath);
    if (path === null || owners.get(path) !== conversationId) continue;
    const heir = dependencies.store.projectConversations(conversation.projectId).find((candidate) => (
      !deleted.has(candidate.id)
      && candidate.worktreePath !== null
      && resolve(candidate.worktreePath) === path
    ));
    if (heir) {
      owners.set(path, heir.id);
      continue;
    }
    const ownership = dependencies.store.conversationWorktrees.get(conversationId);
    if (!ownership?.ownsWorktree || ownership.creationState !== "created") continue;
    const inspection = await inspectOwnedWorktreeCleanupState(
      dependencies.store.projectPath(conversation.projectId),
      ownership.path,
      ownership.branch,
      ownership.branchHead,
      ownership.worktreeId,
      ownership.repositoryIdentity,
      ownership.ownershipToken,
      ownership.filesystemReceipt,
    ).catch(() => null);
    if (inspection === null || inspection.state !== "absent") {
      throw new RuntimeRequestError(
        "An isolated worktree in this chat or one of its agents is still registered. Inertia preserved it because Git cannot atomically verify ownership during removal. Remove that linked worktree manually with Git, then delete the chat again.",
      );
    }
  }
}

async function preflightConversationDelete(
  dependencies: ConversationCommandDependencies,
  conversationId: string,
  cascade: CascadeStop,
  requestId: string,
): Promise<void> {
  assertConversationDeletable(dependencies, conversationId);
  const conversation = dependencies.store.conversation(conversationId);
  const ownership = dependencies.store.conversationWorktrees.get(conversationId);
  const checkoutPath = conversation.worktreePath
    ?? ownership?.path
    ?? dependencies.store.projectPath(conversation.projectId);
  if (!dependencies.providerTerminalResumes.acquireAtCheckout(
    conversationId,
    conversation.projectId,
    checkoutPath,
    `conversation-delete-preflight:${requestId}:${conversationId}`,
  )) {
    throw new RuntimeRequestError("End the resumed provider terminal before deleting this thread.");
  }
  dependencies.providerTerminalResumes.release(conversationId);
  if (!cascade.turn && liveProviderRunOwnership(
    dependencies.store,
    dependencies.store.providerRunOwnership.forConversation(conversationId),
  ).length > 0) {
    throw new RuntimeRequestError(
      "Provider process cleanup is unconfirmed. Keep this thread and its checkout until Inertia confirms the prior runtime process tree stopped.",
    );
  }
  const remainingRuns = dependencies.store.workspaceRunsForConversation(conversationId)
    .filter((run) => (run.status === "running" || run.status === "waiting")
      && !workspaceRunEndedByCascade(dependencies, conversationId, run, cascade));
  if (remainingRuns.length > 0) {
    if (ownership?.creationState === "creating" && remainingRuns.some((run) => run.kind === "source-control")) {
      throw new RuntimeRequestError("This chat's worktree is still being created. Wait for it to finish, then delete again.");
    }
    throw new RuntimeRequestError("Stop the active run or review before deleting this thread.");
  }
  if (ownership?.creationState === "creating" && await inspectUnacknowledgedWorktreeCreation(
    dependencies.store.projectPath(conversation.projectId),
    ownership.path,
    ownership.branch,
  ) !== "absent") {
    throw new RuntimeRequestError(
      "Worktree creation was interrupted and Git artifacts remain. Inertia preserved this thread and its ownership receipt. Remove the retained linked worktree and generated branch manually with Git, then delete the thread again.",
    );
  }
  if (
    ownership?.ownsWorktree
    && ownership.creationState !== "creating"
    && (conversation.worktreePath === null || resolve(conversation.worktreePath) !== resolve(ownership.path))
  ) {
    throw new RuntimeRequestError("The isolated worktree no longer matches this thread's ownership receipt.");
  }
  if (dependencies.duoLaunches?.canReconcileConversationDeletion?.(conversationId) === false) {
    throw new RuntimeRequestError(DUO_DELETE_BLOCKED_MESSAGE);
  }
  try {
    dependencies.store.assertConversationDeletionAllowed(conversationId);
  } catch (error) {
    if (error instanceof Error && error.message.includes("Cancel the active Duo launch")) {
      throw new RuntimeRequestError(error.message);
    }
    throw error;
  }
}

function assertConversationDeletable(dependencies: ConversationCommandDependencies, conversationId: string): void {
  dependencies.watchers?.assertConversationDeletable?.(conversationId);
  if (dependencies.store.contextPackets.hasDraftForTargetWithoutMessages(conversationId)) {
    throw new RuntimeRequestError(
      "A new chat continues from this one. Send its first message or remove the context first.",
    );
  }
}

function delegationNeighbours(store: RuntimeStore, conversationId: string): string[] {
  const reads = store.orchestration?.delegation.reads;
  if (!reads) return [];
  return reads
    .tasks("parent_conversation_id = ? OR child_conversation_id = ?", conversationId, conversationId)
    .flatMap(({ parentConversationId, childConversationId }) => [parentConversationId, childConversationId])
    .filter((id) => id !== conversationId);
}

export function createConversationCommandHandler(
  dependencies: ConversationCommandDependencies,
): RuntimeCommandHandler {
  startOrphanSweep(dependencies);
  const creation = dependencies.creation
    ?? new ConversationCreationService(dependencies);
  return defineRuntimeCommandHandler([
    "project.ensure-scratch",
    "conversation.create",
    "conversation.fork",
    "conversation.fork.history",
    "conversation.rollback",
    "conversation.merge-back",
    "conversation.select",
    "conversation.detail.load",
    "conversation.detail.subscription",
    "conversation.context.source.load",
    "conversation.context.agent.source.load",
    "conversation.context.agent.respond",
    "conversation.context.create",
    "conversation.context.load",
    "conversation.context.remove",
    "conversation.update",
    "conversation.archive",
    "conversation.unarchive",
    "conversation.settle",
    "conversation.unsettle",
    "conversation.delete",
    "conversation.mark-unread",
    "conversation.regenerate-title",
    "conversation.group.set",
    "conversation.group.rename",
    "conversation.group.dissolve",
  ], async (socket, command) => {
    switch (command.type) {
      case "conversation.fork": {
        const create = () => dependencies.store.orchestration.forks.create(command.payload,
          { actorId: "human", commandId: command.requestId, command: JSON.parse(JSON.stringify(command)) });
        const fork = await dependencies.store.orchestration.lanes.run(command.payload.sourceConversationId, create);
        dependencies.broadcastSnapshot();
        dependencies.send(socket, { type: "request.result", requestId: command.requestId,
          result: { kind: "conversation.created", conversationId: fork.id } });
        return "handled";
      }
      case "conversation.rollback": {
        const rollback = dependencies.rollbackHistory;
        if (!rollback) throw new RuntimeRequestError("Rolling back chat history requires the provider runtime.");
        const source = { actorId: "human", commandId: command.requestId, command: JSON.parse(JSON.stringify(command)) };
        const run = () => rollback({ ...command.payload, source });
        const result = await dependencies.store.orchestration.lanes.run(command.payload.conversationId, run);
        dependencies.broadcastSnapshot();
        dependencies.runtimeSync.broadcast({ type: "conversation.detail.invalidated", conversationId: result.conversationId });
        dependencies.send(socket, { type: "request.result", requestId: command.requestId, result });
        return "handled";
      }
      case "conversation.merge-back": {
        const lineage = dependencies.store.orchestration.forks.get(command.payload.forkConversationId);
        if (!lineage) throw new RuntimeRequestError("Only a fork can merge its findings back into its source chat.");
        const source = { actorId: "human", commandId: command.requestId, command: JSON.parse(JSON.stringify(command)) };
        const result = await dependencies.store.orchestration.lanes.run(lineage.parentThreadId, () => {
          try {
            return dependencies.store.orchestration.mergeBacks.prepare(command.payload.forkConversationId, source,
              command.payload.throughTurnId ?? null);
          }
          catch (error) { if (error instanceof MergeBackError) throw new RuntimeRequestError(error.message); throw error; }
        });
        dependencies.broadcastSnapshot();
        dependencies.runtimeSync.broadcast({ type: "conversation.detail.invalidated", conversationId: result.parentConversationId });
        dependencies.send(socket, { type: "request.result", requestId: command.requestId, result });
        return "handled";
      }
      case "conversation.fork.history": {
        const { conversationId, afterRevision, limit } = command.payload;
        const history = dependencies.store.orchestration.forks.history(conversationId, afterRevision, limit);
        dependencies.send(socket, { type: "request.result", requestId: command.requestId,
          result: { kind: "conversation.fork.history", conversationId,
            lineage: dependencies.store.orchestration.forks.get(conversationId), ...history } });
        return "handled";
      }
      case "project.ensure-scratch": {
        const project = await creation.ensureScratchProject();
        dependencies.broadcastSnapshot();
        dependencies.send(socket, {
          type: "request.result", requestId: command.requestId,
          result: { kind: "project.created", projectId: project.id },
        });
        return "handled";
      }
      case "conversation.mark-unread":
        dependencies.store.markConversationUnread(command.payload.conversationId);
        return "mutation";
      case "conversation.group.set":
        try {
          dependencies.store.conversationGroups.set(command.payload);
        } catch (error) {
          if (error instanceof ConversationGroupConflictError) throw new RuntimeRequestError(error.message);
          throw error;
        }
        return "mutation";
      case "conversation.group.rename":
        dependencies.store.conversationGroups.rename(command.payload.groupId, command.payload.name);
        return "mutation";
      case "conversation.group.dissolve":
        dependencies.store.conversationGroups.dissolve(command.payload.groupId);
        return "mutation";
      case "conversation.regenerate-title":
        if (dependencies.store.hasActiveWorkspaceRunForConversation(command.payload.conversationId)) {
          throw new RuntimeRequestError("Wait for active work to finish before regenerating the title.");
        }
        dependencies.store.regenerateConversationTitle(command.payload.conversationId);
        dependencies.store.lockConversationTitle(command.payload.conversationId);
        return "mutation";
      case "conversation.create": {
        const { group } = command.payload;
        const conversation = await creation.create(
          command.payload,
          command.requestId,
          group
            ? (created) => { dependencies.store.conversationGroups.set({ conversationId: created.id, group }); }
            : undefined,
        );
        if (command.payload.useWorktree || command.payload.worktreePath) {
          dependencies.queuedMessages?.onWorktreeSetupRetried?.(conversation.id);
        }
        if (command.payload.activate !== false) return "mutation";
        dependencies.broadcastSnapshot();
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "conversation.created",
            conversationId: conversation.id,
          },
        });
        return "handled";
      }
      case "conversation.select":
        dependencies.store.selectConversation(
          command.payload.conversationId,
        );
        return "mutation";
      case "conversation.detail.load": {
        const { conversationId } = command.payload;
        if (command.payload.subscribe !== false) {
          dependencies.runtimeSync.ensureConversationSubscription(socket, conversationId);
        }
        const sync = dependencies.runtimeSync.cursor();
        if (dependencies.deletedConversationIds.has(conversationId)) {
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: {
              kind: "conversation.detail",
              conversationId,
              state: "deleted",
              sync,
            },
          });
          return "handled";
        }
        try {
          const loaded = dependencies.store.conversationHistory(
            conversationId,
            command.payload.history,
          );
          const delegation = loaded?.delegation && dependencies.decorateDelegation?.(loaded.delegation);
          const detail = loaded && delegation ? { ...loaded, delegation } : loaded;
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: detail
              ? {
                  kind: "conversation.detail",
                  conversationId,
                  state: "ready",
                  detail,
                  sync,
                }
              : {
                  kind: "conversation.detail",
                  conversationId,
                  state: "missing",
                  sync,
                },
          });
        } catch (error) {
          dependencies.send(socket, {
            type: "request.result",
            requestId: command.requestId,
            result: {
              kind: "conversation.detail",
              conversationId,
              state: "failed",
              message: dependencies.publicError(error),
              sync,
            },
          });
        }
        return "handled";
      }
      case "conversation.detail.subscription":
        dependencies.runtimeSync.setConversationSubscription(
          socket,
          command.payload.owner,
          command.payload.conversationId,
        );
        dependencies.send(socket, {
          type: "request.ok",
          requestId: command.requestId,
        });
        return "handled";
      case "conversation.context.source.load": {
        const { sourceConversationId, targetConversationId } = command.payload;
        const service = new ConversationContextService(dependencies.store);
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "conversation.context.source",
            source: service.sourceTranscript(
              sourceConversationId,
              targetConversationId,
            ),
          },
        });
        return "handled";
      }
      case "conversation.context.agent.source.load": {
        const {
          contextRequestId,
          sourceConversationId,
          targetConversationId,
        } = command.payload;
        if (!dependencies.contextRequests?.sourceAllowed(
          contextRequestId,
          targetConversationId,
          sourceConversationId,
        )) {
          throw new RuntimeRequestError(
            "That context source is not authorized for this pending chooser.",
          );
        }
        const service = new ConversationContextService(dependencies.store);
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "conversation.context.source",
            source: service.sourceTranscript(
              sourceConversationId,
              targetConversationId,
            ),
          },
        });
        return "handled";
      }
      case "conversation.context.agent.respond": {
        const { contextRequestId, targetConversationId } = command.payload;
        const accepted = dependencies.contextRequests?.respond({
          requestId: contextRequestId,
          targetConversationId,
          selection: command.payload.decision === "select" ? {
            sourceConversationId: command.payload.sourceConversationId,
            sourceMessageIds: command.payload.sourceMessageIds,
            note: command.payload.note,
            acknowledgedWorkspaceDifference:
              command.payload.acknowledgedWorkspaceDifference,
          } : null,
        }) ?? false;
        if (!accepted) {
          throw new RuntimeRequestError(
            "That context chooser is no longer pending for this chat.",
          );
        }
        dependencies.send(socket, {
          type: "request.ok",
          requestId: command.requestId,
        });
        return "handled";
      }
      case "conversation.context.create": {
        const service = new ConversationContextService(dependencies.store);
        const packet = service.createFromRenderer(command.payload);
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: { kind: "conversation.context.packet", packet },
        });
        dependencies.runtimeSync.broadcast({
          type: "conversation.detail.invalidated",
          conversationId: command.payload.targetConversationId,
        });
        return "handled";
      }
      case "conversation.context.load": {
        const service = new ConversationContextService(dependencies.store);
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "conversation.context.packet",
            packet: service.load(
              command.payload.packetId,
              command.payload.targetConversationId,
            ),
          },
        });
        return "handled";
      }
      case "conversation.context.remove": {
        const service = new ConversationContextService(dependencies.store);
        service.remove(
          command.payload.packetId,
          command.payload.targetConversationId,
        );
        dependencies.send(socket, {
          type: "request.ok",
          requestId: command.requestId,
        });
        dependencies.runtimeSync.broadcast({
          type: "conversation.detail.invalidated",
          conversationId: command.payload.targetConversationId,
        });
        return "handled";
      }
      case "conversation.update": {
        const target = dependencies.store.conversation(command.payload.conversationId);
        const changesRunConfiguration = (
          command.payload.providerId !== undefined
          || command.payload.modelSelection !== undefined
          || command.payload.model !== undefined
          || command.payload.reasoningEffort !== undefined
          || command.payload.interactionMode !== undefined
          || command.payload.accessMode !== undefined
        );
        const start = await dependencies.store.orchestration.authority.begin({
          source: { actorId: "human", commandId: command.requestId, command: JSON.parse(JSON.stringify(command)) as JsonValue },
          threadId: target.id, projectId: target.projectId, commandType: "conversation.update", rejection: commandRejection,
        }, (ticket) => {
          const {
            conversationId,
            pinned,
            snoozedUntil,
            ...update
          } = command.payload;
          const current = dependencies.store.conversation(conversationId);
          if (
            dependencies.backendProfileController.isExternalSelection(
              current.modelSelection,
            )
            && update.modelSelection === undefined
            && (
              update.model !== undefined
              || update.reasoningEffort !== undefined
            )
          ) {
            throw new RuntimeRequestError(
              "External backend model and reasoning changes require a verified model selection.",
            );
          }
          const changesSelection = (
            update.providerId !== undefined
            || update.modelSelection !== undefined
            || update.model !== undefined
            || update.reasoningEffort !== undefined
          );
          let canonicalSelection: ModelSelection | null = null;
          let canonicalProviderId: Conversation["providerId"] | null = null;
          let resetProviderSession = false;
          let restoredProviderSession: Pick<Conversation, "providerSessionId" | "continuationIdentity"> | null = null;
          if (changesSelection) {
            const selection = dependencies.backendProfileController
              .validateSelection(
                requestedConversationModelSelection(
                  current,
                  command.payload,
                ),
              );
            const route = dependencies.providers.resolveModelRoute(selection);
            if (
              update.providerId !== undefined
              && update.providerId !== route.providerId
            ) {
              throw new RuntimeRequestError(
                "The selected provider does not match the verified model route.",
              );
            }
            canonicalSelection = selection;
            canonicalProviderId = route.providerId;
            const latestTurn = dependencies.store
              .latestAgentTurnForConversation(conversationId);
            const savedSessionId = current.providerSessionId
              ?? (latestTurn && isAgentTurnTerminalStatus(latestTurn.status)
                && selectionMovedSinceTurn(dependencies, current, latestTurn)
                ? latestTurn.providerSessionAfter
                : null);
            const latestTurnMatchesSession = latestTurn !== null
              && savedSessionId !== null
              && latestTurn.providerSessionAfter === savedSessionId;
            const decision = resolveContinuationDecision({
              previousProviderId: latestTurn?.providerId ?? current.providerId,
              previousIdentity: latestTurn
                ? latestTurnMatchesSession
                  ? latestTurn.continuationIdentity
                  : null
                : current.continuationIdentity ?? null,
              nextIdentity: route.continuationIdentity,
              previousModelId: latestTurn
                ? latestTurnMatchesSession
                  ? latestTurn.modelSelection.modelId
                  : null
                : current.continuationIdentity
                ? current.modelSelection.modelId
                : null,
              nextModelId: selection.modelId,
              hasProviderSession: savedSessionId !== null,
              hasTurns: latestTurn !== null,
              allowsModelSwitchWithinSession:
                officiallyAllowsModelSwitchWithinSession(route.compatibility),
              allowsPerformanceModeSwitchWithinSession:
                officiallyAllowsFastModeSwitchWithinSession(route.compatibility)
                && dependencies.backendProfileController
                  .supportsNativeFastModeControl(selection),
            });
            resetProviderSession = decision.action === "start-session"
              && (current.providerSessionId !== null || latestTurn !== null);
            restoredProviderSession = decision.action === "resume-session"
              && current.providerSessionId === null
              && latestTurnMatchesSession
              ? {
                  providerSessionId: savedSessionId,
                  continuationIdentity: latestTurn.continuationIdentity,
                }
              : null;
          }
          if (changesRunConfiguration) {
            try {
              dependencies.store.assertDuoComparisonTurnAllowed(
                conversationId,
              );
              dependencies.store.watcherLinks.assertRunConfigurationAllowed(conversationId, {
                interactionMode: update.interactionMode ?? current.interactionMode,
                accessMode: update.accessMode ?? current.accessMode,
                harnessId: (canonicalSelection ?? current.modelSelection).harnessId,
              });
            } catch (error) {
              throw new RuntimeRequestError(
                error instanceof Error
                  ? error.message
                  : "That judge chat is reserved for a Duo comparison.",
              );
            }
          }
          // Decision 4.8: configuration changes are allowed while an agent turn is running.
          // Keep all non-turn guards (checkout restore, isolated reviews, exclusive workspace
          // runs, Duo comparison admission, and workflow reservations held in conversationWork).
          if (
            changesRunConfiguration
            && (
              dependencies.store.conversationWork.restoreBlocksConversation(
                conversationId,
              )
              || dependencies.store.conversationWork.hasConversation(
                conversationId,
              )
            )
          ) {
            throw new RuntimeRequestError(ACTIVE_RUN_CONFIGURATION_MESSAGE);
          }
          const canonicalUpdate = canonicalSelection && canonicalProviderId
            ? {
                ...update,
                providerId: canonicalProviderId,
                modelSelection: canonicalSelection,
              }
            : update;
          if (canonicalSelection) {
            delete canonicalUpdate.model;
            delete canonicalUpdate.reasoningEffort;
          }
          const configured: OrchestrationDomainEvent[] = canonicalSelection && canonicalProviderId
            && dependencies.store.orchestration.events.projection("thread", conversationId)
            ? [{ type: "thread.configured", payload: { providerId: canonicalProviderId, selection: modelSelectionSchema.parse(canonicalSelection),
              workspaceKey: dependencies.store.conversationPath(conversationId), title: update.title ?? current.title } }]
            : [];
          try {
            ticket.commit({ events: configured, result: null }, () => {
              dependencies.store.updateConversation(conversationId, {
                ...canonicalUpdate,
                ...(resetProviderSession
                  ? {
                      providerSessionId: null,
                      continuationIdentity: null,
                    }
                  : restoredProviderSession ?? {}),
                pinnedAt: pinned === undefined
                  ? current.pinnedAt ?? null
                  : pinned ? new Date().toISOString() : null,
                snoozedUntil: snoozedUntil === undefined
                  ? current.snoozedUntil ?? null
                  : snoozedUntil,
              });
            });
          } catch (error) {
            if (error instanceof OrchestrationConflict && error.code === "revision-conflict") {
              throw new RuntimeRequestError(ACTIVE_RUN_CONFIGURATION_MESSAGE);
            }
            throw error;
          }
        });
        if (start.kind === "rejected") throw new RuntimeRequestError(start.detail);
        if (start.kind === "joined") await start.result;
        if (start.kind === "lead") start.ticket.finish(null);
        if (changesRunConfiguration && start.kind !== "replay") {
          void Promise.resolve(
            dependencies.queuedMessages?.schedule(command.payload.conversationId),
          ).catch(() => undefined);
        }
        return "mutation";
      }
      case "conversation.archive":
        if (dependencies.providerTerminalResumes.isActive(command.payload.conversationId)) {
          throw new RuntimeRequestError(
            "End the resumed provider terminal before archiving this thread.",
          );
        }
        if (
          dependencies.store.hasActiveWorkspaceRunForConversation(
            command.payload.conversationId,
          )
        ) {
          throw new RuntimeRequestError(
            "Stop the active run or review before archiving this thread.",
          );
        }
        dependencies.store.archiveConversation(
          command.payload.conversationId,
          true,
        );
        dependencies.forgetRemoteTranscript(command.payload.conversationId);
        dependencies.watchers?.onConversationArchived(command.payload.conversationId);
        return "mutation";
      case "conversation.unarchive":
        dependencies.store.archiveConversation(
          command.payload.conversationId,
          false,
        );
        return "mutation";
      case "conversation.settle":
        if (dependencies.providerTerminalResumes.isActive(command.payload.conversationId)) {
          throw new RuntimeRequestError(
            "End the resumed provider terminal before settling this thread.",
          );
        }
        if (
          dependencies.store.hasActiveWorkspaceRunForConversation(
            command.payload.conversationId,
          )
        ) {
          throw new RuntimeRequestError(
            "Stop the active run or review before settling this thread.",
          );
        }
        dependencies.store.settleConversation(
          command.payload.conversationId,
          true,
        );
        return "mutation";
      case "conversation.unsettle":
        dependencies.store.settleConversation(
          command.payload.conversationId,
          false,
        );
        return "mutation";
      case "conversation.delete": {
        const deleteOne = (targetConversationId: string, requestId: string): Promise<void> =>
          deleteConversationWithCleanup(dependencies, targetConversationId, requestId);
        const root = { id: command.payload.conversationId };
        const descendants = dependencies.store.subagentSubtreeIds(root.id);
        if (descendants.length > 0) {
          for (const conversationId of [root.id, ...descendants]) {
            await preflightConversationDelete(
              dependencies,
              conversationId,
              conversationId === root.id ? NO_CASCADE_STOP : cascadeStopFor(dependencies, conversationId),
              command.requestId,
            );
          }
          await assertSubtreeWorktreesRemovable(dependencies, [...descendants, root.id]);
          await delegationSubtreeCancelFor(dependencies.store)?.(root.id, "user-delete");
        }
        if (descendants.length > 0 && dependencies.turns) {
          const stoppedIds: string[] = [];
          for (const childId of descendants) {
            const active = dependencies.turns.isActive(childId)
              || dependencies.turns.isReleasing(childId)
              || dependencies.isolatedRuns?.has(childId) === true;
            if (!active) continue;
            const disposition = await requestAgentStop({
              store: dependencies.store,
              turns: dependencies.turns,
              isolatedRuns: dependencies.isolatedRuns,
              broadcast: (event) => dependencies.runtimeSync.broadcast(event),
            }, {
              conversationId: childId,
              expectedTurnId: null,
              cause: "user",
              reason: "Parent chat deleted.",
              source: {
                actorId: "human",
                commandId: `${command.requestId}:stop:${childId}`,
                command: {
                  type: "conversation.delete",
                  conversationId: root.id,
                  childConversationId: childId,
                },
              },
              rejection: null,
            });
            if (disposition === "turn" || disposition === "releasing" || disposition === "ended") {
              stoppedIds.push(childId);
            }
          }
          if (stoppedIds.length > 0) {
            await dependencies.turns.waitForProviderCleanup(
              stoppedIds,
              Date.now() + ownedProviderStopBudgetMs() + 2_000,
            );
          }
        }
        for (const childId of descendants) {
          if (!dependencies.store.conversationShell(childId)) continue;
          await deleteOne(childId, `${command.requestId}:child:${childId}`);
        }
        await deleteOne(root.id, command.requestId);
        return "mutation";
      }
      default:
        return "not-handled";
    }
  });
}
