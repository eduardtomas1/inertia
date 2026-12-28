import type WebSocket from "ws";

import type { ClientCommand, ServerEvent } from "../../../shared/contracts";
import type { ConversationDelegation } from "../../../shared/orchestration-delegation";
import type { ConversationRollbackResult } from "../../../shared/orchestration-history";
import { MergeBackError } from "../../orchestration-v2/merge-back-repository";
import type { CommandSource } from "../../orchestration-v2/types";
import type { ProviderManager } from "../../providers";
import { RuntimeRequestError } from "../../runtime-errors";
import type { BackendProfileController } from "../backends/backend-profile-controller";
import type {
  ConversationContextRequestCoordinator,
} from "../conversation-context-request-coordinator";
import { ConversationContextService } from "../conversation-context-service";
import { ConversationCreationService } from "../conversation-creation-service";
import {
  defineRuntimeCommandHandler,
  type RuntimeCommandHandler,
} from "./command-router";
import {
  deleteConversationTree,
  startOrphanSweep,
  type ConversationDeletionDependencies,
} from "./conversation-deletion";
import { updateConversation } from "./conversation-update-command";

export interface ConversationCommandDependencies extends ConversationDeletionDependencies {
  restrictDesktopAccess?(conversationId: string): void;
  providers: ProviderManager;
  backendProfileController: BackendProfileController;
  watchers?: NonNullable<ConversationDeletionDependencies["watchers"]> & {
    onConversationArchived(conversationId: string): void;
  };
  deletedConversationIds: Set<string>;
  dataDirectory: string;
  rollbackHistory?(input: {
    conversationId: string;
    turnId: string | null;
    restoreFiles?: boolean;
    source: CommandSource;
  }): Promise<ConversationRollbackResult>;
  broadcastSnapshot(): void;
  publicError(error: unknown): string;
  send(socket: WebSocket, event: ServerEvent): void;
  testHooks?: {
    afterIsolatedWorktreeCreate?: () => void | Promise<void>;
  };
  creation?: ConversationCreationService;
  contextRequests?: ConversationContextRequestCoordinator;
  decorateDelegation?(delegation: ConversationDelegation): ConversationDelegation | undefined;
  queuedMessages?: {
    schedule(conversationId: string): void | Promise<void>;
    onWorktreeSetupRetried?(conversationId: string): void;
  };
}

function humanCommandSource(command: ClientCommand): CommandSource {
  return {
    actorId: "human",
    commandId: command.requestId,
    command: JSON.parse(JSON.stringify(command)),
  };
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
    "conversation.settled.restore",
    "conversation.delete",
    "conversation.mark-unread",
    "conversation.regenerate-title",
  ], async (socket, command) => {
    switch (command.type) {
      case "conversation.fork": {
        const source = humanCommandSource(command);
        const fork = await dependencies.store.orchestration.lanes.run(
          command.payload.sourceConversationId,
          () => dependencies.store.orchestration.forks.create(command.payload, source),
        );
        dependencies.broadcastSnapshot();
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: { kind: "conversation.created", conversationId: fork.id },
        });
        return "handled";
      }
      case "conversation.rollback": {
        const rollback = dependencies.rollbackHistory;
        if (!rollback) {
          throw new RuntimeRequestError("Rolling back chat history requires the provider runtime.");
        }
        const source = humanCommandSource(command);
        const result = await dependencies.store.orchestration.lanes.run(
          command.payload.conversationId,
          () => rollback({ ...command.payload, source }),
        );
        dependencies.broadcastSnapshot();
        dependencies.runtimeSync.broadcast({
          type: "conversation.detail.invalidated",
          conversationId: result.conversationId,
        });
        dependencies.send(socket, { type: "request.result", requestId: command.requestId, result });
        return "handled";
      }
      case "conversation.merge-back": {
        const { forkConversationId, throughTurnId } = command.payload;
        const lineage = dependencies.store.orchestration.forks.get(forkConversationId);
        if (!lineage) {
          throw new RuntimeRequestError("Only a fork can merge its findings back into its source chat.");
        }
        const source = humanCommandSource(command);
        const result = await dependencies.store.orchestration.lanes.run(lineage.parentThreadId, () => {
          try {
            return dependencies.store.orchestration.mergeBacks.prepare(
              forkConversationId,
              source,
              throughTurnId ?? null,
            );
          } catch (error) {
            if (error instanceof MergeBackError) throw new RuntimeRequestError(error.message);
            throw error;
          }
        });
        dependencies.broadcastSnapshot();
        dependencies.runtimeSync.broadcast({
          type: "conversation.detail.invalidated",
          conversationId: result.parentConversationId,
        });
        dependencies.send(socket, { type: "request.result", requestId: command.requestId, result });
        return "handled";
      }
      case "conversation.fork.history": {
        const { conversationId, afterRevision, limit } = command.payload;
        const history = dependencies.store.orchestration.forks.history(conversationId, afterRevision, limit);
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "conversation.fork.history",
            conversationId,
            lineage: dependencies.store.orchestration.forks.get(conversationId),
            ...history,
          },
        });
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
            ? (created) => { dependencies.store.conversationGroups.attachCreated(created.id, group); }
            : undefined,
          { returnOnSetupFailure: true },
        );
        if (!conversation.worktreeSetup && (command.payload.useWorktree || command.payload.worktreePath)) {
          dependencies.queuedMessages?.onWorktreeSetupRetried?.(conversation.id);
        }
        if (command.payload.activate !== false && !conversation.worktreeSetup) return "mutation";
        dependencies.broadcastSnapshot();
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: {
            kind: "conversation.created",
            conversationId: conversation.id,
            ...(conversation.worktreeSetup ? { worktreeSetupFailed: true } : {}),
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
        if (dependencies.store.conversationShell(command.payload.targetConversationId)?.worktreeSetup) {
          throw new RuntimeRequestError("Resolve worktree setup before adding context to this chat.");
        }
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
      case "conversation.update":
        await updateConversation(dependencies, command);
        if (command.payload.accessMode !== undefined || command.payload.interactionMode !== undefined) {
          dependencies.restrictDesktopAccess?.(command.payload.conversationId);
        }
        return "mutation";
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
      case "conversation.settled.restore":
        dependencies.store.restoreSettledConversations(command.payload.conversations.filter(
          ({ conversationId, settledAt }) => settledAt === null || (
            !dependencies.providerTerminalResumes.isActive(conversationId)
            && !dependencies.store.hasActiveWorkspaceRunForConversation(conversationId)
          ),
        ));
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
      case "conversation.delete":
        await deleteConversationTree(dependencies, command.payload.conversationId, command.requestId);
        return "mutation";
      default:
        return "not-handled";
    }
  });
}
