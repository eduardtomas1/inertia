import type WebSocket from "ws";
import { resolve } from "node:path";

import type { IncidentObservation } from "../../../node/application-incidents";
import type { ConversationAttachmentStore } from "../../../node/conversation-attachment-store";
import { CheckpointError, deleteCheckpoints } from "../../checkpoints";
import type { RuntimeStore } from "../../database";
import {
  inspectOwnedWorktreeCleanupState,
  inspectUnacknowledgedWorktreeCreation,
  removeOwnedWorktree,
} from "../../git";
import { gitFailureMetadata } from "../../git/failure-metadata";
import { mayBeInsideGitRepository, repositoryRoot } from "../../git/paths";
import {
  ownedProviderStopBudgetMs,
  providerCleanupIncident,
} from "../../provider/run-cleanup-settlement";
import type { ProviderTerminalResumeRegistry } from "../../provider/terminal-resume";
import { RuntimeRequestError } from "../../runtime-errors";
import type {
  ConversationContextRequestCoordinator,
} from "../conversation-context-request-coordinator";
import type { DuoLaunchCoordinator } from "../duo/duo-launch-coordinator";
import type { NativeGoalReads, NativeGoalReadScope } from "../native-goal-reads";
import type { IsolatedRunController } from "../reviews/isolated-run-controller";
import type { RuntimeSyncHub } from "../runtime-sync-hub";
import { liveProviderRunOwnership, providerRecoveryRecords } from "../turns/turn-checkout-activity";
import type { TurnController } from "../turns/turn-controller";
import type { WorkspaceRunController } from "../workspace-run-controller";
import { delegationSubtreeCancelFor, requestAgentStop } from "./agent-stop-command";

export interface ConversationDeletionDependencies {
  orphanSweepAfter?: Promise<unknown>;
  store: RuntimeStore;
  conversationAttachments: ConversationAttachmentStore;
  workspaceRuns: WorkspaceRunController<WebSocket>;
  providerTerminalResumes: ProviderTerminalResumeRegistry;
  runtimeSync: RuntimeSyncHub<WebSocket>;
  duoLaunches?: Pick<
    DuoLaunchCoordinator,
    "reconcileConversationDeletion"
  > & Partial<Pick<DuoLaunchCoordinator, "canReconcileConversationDeletion">>;
  watchers?: {
    assertConversationDeletable?(conversationId: string): void;
    beforeConversationDelete?(conversationId: string): () => void;
  };
  rememberDeletedConversation(conversationId: string): void;
  forgetRemoteTranscript(conversationId: string): void;
  contextRequests?: Pick<ConversationContextRequestCoordinator, "cancelForSource">;
  agentSecrets?: { revokeForConversation(conversationId: string): void };
  nativeGoalReads?: Pick<NativeGoalReads, "quiesce">;
  reportIncident?(observation: IncidentObservation): unknown;
  turns?: TurnController;
  isolatedRuns?: IsolatedRunController<WebSocket>;
  onConversationDeleted?(conversationId: string, projectId: string): void;
}

const MAX_ORPHAN_SWEEP_PASSES = 32;
const DUO_DELETE_BLOCKED_MESSAGE = "This chat belongs to a Duo that is still running or needs attention. Let its chats finish or stop them, or resolve it from the Duo dialog (the two-chats button in the sidebar), then delete again.";
const orphanSweepsByStore = new WeakMap<object, Promise<number>>();

export async function sweepOrphanedSubagents(dependencies: ConversationDeletionDependencies): Promise<number> {
  const skipped = new Set<string>();
  let deleted = 0;
  for (let pass = 0; pass < MAX_ORPHAN_SWEEP_PASSES; pass += 1) {
    const orphanIds = dependencies.store.orphanedSubagentIds().filter((id) => !skipped.has(id));
    if (orphanIds.length === 0) break;
    for (const orphanId of orphanIds) {
      if (conversationBusy(dependencies, orphanId)) {
        skipped.add(orphanId);
        continue;
      }
      try {
        await deleteConversationWithCleanup(dependencies, orphanId, `orphan-sweep:${orphanId}`, () => {
          if (conversationBusy(dependencies, orphanId)) {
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

function conversationBusy(dependencies: ConversationDeletionDependencies, conversationId: string): boolean {
  return dependencies.turns?.isActive(conversationId) === true
    || dependencies.turns?.isReleasing(conversationId) === true
    || dependencies.isolatedRuns?.has(conversationId) === true;
}

export function orphanSweepFor(store: object): Promise<number> | undefined {
  return orphanSweepsByStore.get(store);
}

export function startOrphanSweep(dependencies: ConversationDeletionDependencies): void {
  if (orphanSweepsByStore.has(dependencies.store)) return;
  const sweep = (dependencies.orphanSweepAfter ?? new Promise<void>((resolve) => { setImmediate(resolve); }))
    .then(() => sweepOrphanedSubagents(dependencies))
    .catch(() => 0);
  orphanSweepsByStore.set(dependencies.store, sweep);
}

async function deleteConversationWithCleanup(
  dependencies: ConversationDeletionDependencies,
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
          assertConversationDeletable(dependencies, conversation.id);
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

function cascadeStopFor(dependencies: ConversationDeletionDependencies, conversationId: string): CascadeStop {
  return {
    turn: dependencies.turns?.isActive(conversationId) === true
      || dependencies.turns?.isReleasing(conversationId) === true,
    isolatedRun: dependencies.isolatedRuns?.has(conversationId) === true,
  };
}

function workspaceRunEndedByCascade(
  dependencies: ConversationDeletionDependencies,
  conversationId: string,
  run: { id: string; kind: string },
  cascade: CascadeStop,
): boolean {
  if (cascade.isolatedRun && dependencies.isolatedRuns?.ownsWorkspaceRun(run.id) === true) return true;
  if (!cascade.turn || run.kind !== "agent") return false;
  return dependencies.store.agentTurnsForConversation(conversationId).some((turn) => turn.runId === run.id);
}

async function assertSubtreeWorktreesRemovable(
  dependencies: ConversationDeletionDependencies,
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
  dependencies: ConversationDeletionDependencies,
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

function assertConversationDeletable(dependencies: ConversationDeletionDependencies, conversationId: string): void {
  if (dependencies.store.conversationWorktrees.setup.blocksRemoval(conversationId)) {
    throw new RuntimeRequestError("Finish worktree setup or confirm process cleanup before deleting this chat.");
  }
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

async function stopActiveDescendants(
  dependencies: ConversationDeletionDependencies,
  rootConversationId: string,
  descendants: readonly string[],
  requestId: string,
): Promise<void> {
  const turns = dependencies.turns;
  if (!turns) return;
  const stoppedIds: string[] = [];
  for (const childId of descendants) {
    if (!conversationBusy(dependencies, childId)) continue;
    const disposition = await requestAgentStop({
      store: dependencies.store,
      turns,
      isolatedRuns: dependencies.isolatedRuns,
      broadcast: (event) => dependencies.runtimeSync.broadcast(event),
    }, {
      conversationId: childId,
      expectedTurnId: null,
      cause: "user",
      reason: "Parent chat deleted.",
      source: {
        actorId: "human",
        commandId: `${requestId}:stop:${childId}`,
        command: {
          type: "conversation.delete",
          conversationId: rootConversationId,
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
    await turns.waitForProviderCleanup(
      stoppedIds,
      Date.now() + ownedProviderStopBudgetMs() + 2_000,
    );
  }
}

export async function deleteConversationTree(
  dependencies: ConversationDeletionDependencies,
  rootConversationId: string,
  requestId: string,
): Promise<void> {
  const descendants = dependencies.store.subagentSubtreeIds(rootConversationId);
  if (descendants.length > 0) {
    for (const conversationId of [rootConversationId, ...descendants]) {
      await preflightConversationDelete(
        dependencies,
        conversationId,
        conversationId === rootConversationId
          ? NO_CASCADE_STOP
          : cascadeStopFor(dependencies, conversationId),
        requestId,
      );
    }
    await assertSubtreeWorktreesRemovable(dependencies, [...descendants, rootConversationId]);
    await delegationSubtreeCancelFor(dependencies.store)?.(rootConversationId, "user-delete");
    await stopActiveDescendants(dependencies, rootConversationId, descendants, requestId);
  }
  for (const childId of descendants) {
    if (!dependencies.store.conversationShell(childId)) continue;
    await deleteConversationWithCleanup(dependencies, childId, `${requestId}:child:${childId}`);
  }
  await deleteConversationWithCleanup(dependencies, rootConversationId, requestId);
}
