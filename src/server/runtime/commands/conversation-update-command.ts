import {
  type AgentTurn,
  type ClientCommand,
  type Conversation,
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
import type { OrchestrationDomainEvent } from "../../../shared/orchestration-v2";
import { isAgentTurnTerminalStatus } from "../../../shared/turn-lifecycle";
import type { RuntimeStore } from "../../database";
import { OrchestrationConflict, type JsonValue } from "../../orchestration-v2/types";
import type { ProviderManager } from "../../providers";
import { RuntimeRequestError } from "../../runtime-errors";
import type { BackendProfileController } from "../backends/backend-profile-controller";
import { commandRejection } from "./command-rejection";

type ConversationUpdateCommand = Extract<ClientCommand, { type: "conversation.update" }>;
type ConversationUpdatePayload = ConversationUpdateCommand["payload"];

export interface ConversationUpdateDependencies {
  store: RuntimeStore;
  providers: ProviderManager;
  backendProfileController: BackendProfileController;
  queuedMessages?: {
    schedule(conversationId: string): void | Promise<void>;
  };
}

const ACTIVE_RUN_CONFIGURATION_MESSAGE = "Stop the active run or review before changing its agent configuration.";

function selectionMovedSinceTurn(
  dependencies: ConversationUpdateDependencies,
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

export async function updateConversation(
  dependencies: ConversationUpdateDependencies,
  command: ConversationUpdateCommand,
): Promise<void> {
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
}
