import { Suspense, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ComposerErrorStatus } from "./ComposerStatusItems";
import { lazySurface } from "../lazySurface";
import { failedComposerSurface } from "./composerSurfaceFailure";
import type {
  AgentConversationContextRequest,
  ConversationContextPacketSummary,
} from "@shared/contracts";
import {
  MAX_CONVERSATION_CONTEXT_PACKETS_PER_TURN,
  isOwnConversationContext,
} from "@shared/conversation-context";
import type {
  ConversationContextCommandRunner,
  ConversationContextSourceOption,
} from "../conversation-context/types";
const ConversationContextPacketStrip = lazySurface(async () => ({
  default: (await import("../conversation-context/ConversationContextPacketStrip")).ConversationContextPacketStrip,
}), failedComposerSurface("The attached chat context"));

const PreviewCard = lazySurface(async () => ({
  default: (await import("./ComposerConversationContextCards"))
    .ConversationContextPreviewCard,
}), failedComposerSurface("The context preview"));
const RequestCard = lazySurface(async () => ({
  default: (await import("./ComposerConversationContextCards"))
    .ConversationContextRequestCard,
}), failedComposerSurface("A chat context request"));
const ChatReferenceConfirmation = lazySurface(async () => ({
  default: (await import("./ComposerConversationContextCards")).ChatReferenceConfirmation,
}), failedComposerSurface("The chat reference"));

export interface ComposerConversationContextController {
  contextPacketIds: string[];
  draftContextPackets: ConversationContextPacketSummary[];
  enabled: boolean;
  chatSuggestions: readonly ConversationContextSourceOption[];
  thisChatTitle: string | null;
  referencing: boolean;
  isReferencing(): boolean;
  error: string | null;
  previewPacketId: string | null;
  previewKey: string | null;
  confirmation: ConversationContextSourceOption | null;
  confirmReference(accepted: boolean): void;
  referenceChat(source: ConversationContextSourceOption): Promise<boolean>;
  referenceThisChat(): Promise<boolean>;
  togglePreview(packetId: string): void;
  dismissError(): void;
  remove(packetId: string): Promise<void>;
}

export function useComposerConversationContext(input: {
  conversationId: string;
  workspaceKey: string;
  conversationTitle: string;
  contextSources: readonly ConversationContextSourceOption[];
  contextPackets: readonly ConversationContextPacketSummary[];
  hasVisibleHistory: boolean;
  enabled: boolean;
  latestTurnCompletedAt: string | null;
  paused: boolean;
  onCommand?: ConversationContextCommandRunner;
}): ComposerConversationContextController {
  const {
    contextPackets,
    contextSources,
    conversationId,
    conversationTitle,
    workspaceKey,
    enabled,
    hasVisibleHistory,
    latestTurnCompletedAt,
    paused,
    onCommand,
  } = input;
  const [preview, setPreview] = useState<{ packetId: string; key: string } | null>(null);
  const pendingRequests = useRef(new Map<string, string | null>());
  const [, refresh] = useReducer((revision: number) => revision + 1, 0);
  const [error, setError] = useState<{ conversationId: string; message: string } | null>(null);
  const [confirmation, setConfirmation] = useState<{
    conversationId: string;
    workspaceKey: string;
    source: ConversationContextSourceOption;
  } | null>(null);
  const confirmationReply = useRef<((accepted: boolean) => void) | null>(null);
  const confirmReference = (accepted: boolean): void => {
    const reply = confirmationReply.current;
    confirmationReply.current = null;
    setConfirmation(null);
    reply?.(accepted);
  };
  useEffect(() => {
    setConfirmation(null);
    return () => {
      confirmationReply.current?.(false);
      confirmationReply.current = null;
    };
  }, [conversationId, workspaceKey, enabled]);
  const isReferencing = (): boolean => {
    return pendingRequests.current.has(conversationId)
      && !contextPackets.some(({ id }) => id === pendingRequests.current.get(conversationId));
  };
  const referencing = isReferencing();
  const pendingPacketId = pendingRequests.current.get(conversationId);
  useEffect(() => {
    if (!referencing && pendingRequests.current.get(conversationId) === pendingPacketId) {
      pendingRequests.current.delete(conversationId);
    }
  }, [conversationId, referencing, pendingPacketId]);

  useEffect(() => {
    setPreview(null);
    setError(null);
  }, [conversationId, enabled]);

  const draftContextPackets = useMemo(
    () => enabled
      ? contextPackets.filter(({ consumedMessageId }) =>
          consumedMessageId === null)
      : [],
    [contextPackets, enabled],
  );
  const contextPacketIds = useMemo(
    () => draftContextPackets.map(({ id }) => id),
    [draftContextPackets],
  );
  const canReferenceChat = enabled
    && Boolean(onCommand)
    && !referencing
    && draftContextPackets.length < MAX_CONVERSATION_CONTEXT_PACKETS_PER_TURN;
  const chatSuggestions = useMemo(() => {
    if (!canReferenceChat) return [];
    const referenced = new Set(draftContextPackets.map(({ sourceConversationId }) => sourceConversationId));
    return contextSources.filter(({ conversationId: source, delegated }) => !delegated && !referenced.has(source));
  }, [canReferenceChat, contextSources, draftContextPackets]);

  const remove = async (packetId: string, keepPreview = false): Promise<void> => {
    if (!enabled || !onCommand) return;
    if (!keepPreview) setPreview((current) => current?.packetId === packetId ? null : current);
    await onCommand("conversation.context.remove", {
      type: "conversation.context.remove",
      payload: { packetId, targetConversationId: conversationId },
    });
  };

  const canAddReference = (): boolean => {
    if (!enabled || !onCommand || isReferencing()) return false;
    if (draftContextPackets.length >= MAX_CONVERSATION_CONTEXT_PACKETS_PER_TURN) {
      setError({ conversationId, message: "Send or remove a referenced chat before adding another." });
      return false;
    }
    return true;
  };

  const createReference = async (
    sourceConversationId: string,
    label: string,
    source?: ConversationContextSourceOption,
    acknowledged = false,
    attempts = 1,
  ): Promise<string | null> => {
    if (!onCommand) return null;
    pendingRequests.current.set(conversationId, null);
    refresh();
    setError(null);
    try {
      const acknowledgedWorkspaceDifference = acknowledged || (source?.workspaceRelation === "different-workspace"
        && await new Promise<boolean>((resolve) => {
          confirmationReply.current = resolve;
          setConfirmation({ conversationId, workspaceKey, source });
        }));
      if (source?.workspaceRelation === "different-workspace" && !acknowledgedWorkspaceDifference) {
        pendingRequests.current.delete(conversationId);
        return null;
      }
      const create = async (remaining: number): Promise<string> => {
        try {
          const event = await onCommand("conversation.context.create", {
            type: "conversation.context.create",
            payload: {
              sourceConversationId,
              targetConversationId: conversationId,
              acknowledgedWorkspaceDifference,
            },
          });
          if (event.type !== "request.result"
            || event.result.kind !== "conversation.context.packet"
            || event.result.packet.targetConversationId !== conversationId
            || event.result.packet.sourceConversationId !== sourceConversationId
            || event.result.packet.consumedMessageId !== null) throw new Error("Invalid chat reference response.");
          return event.result.packet.id;
        } catch (error) {
          if (remaining <= 1) throw error;
          return create(remaining - 1);
        }
      };
      const packetId = await create(attempts);
      pendingRequests.current.set(conversationId, packetId);
      return packetId;
    } catch {
      pendingRequests.current.delete(conversationId);
      setError({ conversationId, message: `${label} could not be referenced.` });
      return null;
    } finally {
      refresh();
    }
  };

  const referenceChat = async (
    source: ConversationContextSourceOption,
  ): Promise<boolean> => {
    if (!canAddReference()) return false;
    return await createReference(source.conversationId, source.conversationTitle, source) !== null;
  };

  const referenceThisChat = async (): Promise<boolean> => {
    if (!canAddReference()) return false;
    return await createReference(conversationId, "This chat") !== null;
  };

  const recopying = useRef(new Set<string>());
  const sameRelation = async (packet: ConversationContextPacketSummary): Promise<boolean> => {
    if (isOwnConversationContext(packet)) return true;
    const event = await onCommand!("conversation.context.source.load", {
      type: "conversation.context.source.load",
      payload: { sourceConversationId: packet.sourceConversationId, targetConversationId: conversationId },
    });
    return event.type === "request.result"
      && event.result.kind === "conversation.context.source"
      && event.result.source.conversationId === packet.sourceConversationId
      && event.result.source.targetConversationId === conversationId
      && event.result.source.workspaceRelation === packet.workspaceRelation;
  };
  const recopy = async (packet: ConversationContextPacketSummary): Promise<void> => {
    pendingRequests.current.set(conversationId, null);
    refresh();
    try {
      if (!await sameRelation(packet)) throw new Error("The confirmed workspace relation changed.");
      await remove(packet.id, true);
    } catch {
      pendingRequests.current.delete(conversationId);
      refresh();
      return;
    }
    const packetId = await createReference(
      packet.sourceConversationId,
      isOwnConversationContext(packet) ? "This chat" : packet.sourceConversationTitle,
      undefined,
      packet.workspaceRelation === "different-workspace",
      2,
    );
    setPreview((current) => current?.packetId !== packet.id
      ? current
      : packetId ? { ...current, packetId } : null);
  };
  const recopyRef = useRef(recopy);
  recopyRef.current = recopy;
  useEffect(() => {
    if (!enabled || !onCommand || paused || referencing || draftContextPackets.length === 0) return;
    const stale = draftContextPackets.find((packet) => {
      const completedAt = packet.sourceConversationId === conversationId
        ? latestTurnCompletedAt
        : contextSources.find(({ conversationId: id }) => id === packet.sourceConversationId)
          ?.latestTurnCompletedAt;
      return completedAt
        && Date.parse(completedAt) > Date.parse(packet.createdAt)
        && !recopying.current.has(packet.id);
    });
    if (!stale) return;
    recopying.current.add(stale.id);
    void recopyRef.current(stale);
  }, [
    contextSources,
    conversationId,
    draftContextPackets,
    enabled,
    latestTurnCompletedAt,
    onCommand,
    paused,
    referencing,
  ]);

  return {
    contextPacketIds,
    draftContextPackets,
    enabled,
    chatSuggestions,
    thisChatTitle: canReferenceChat && hasVisibleHistory
      && !draftContextPackets.some(isOwnConversationContext)
      ? conversationTitle
      : null,
    referencing,
    isReferencing,
    error: error?.conversationId === conversationId ? error.message : null,
    previewPacketId: preview?.packetId ?? null,
    previewKey: preview?.key ?? null,
    confirmation: confirmation?.conversationId === conversationId
      && confirmation.workspaceKey === workspaceKey && enabled
      ? confirmation.source : null,
    confirmReference,
    referenceChat,
    referenceThisChat,
    togglePreview: (packetId) => {
      if (!enabled) return;
      setPreview((current) => current?.packetId === packetId ? null : { packetId, key: packetId });
    },
    dismissError: () => setError(null),
    remove,
  };
}

export function ComposerConversationContextStrip({
  controller,
  disabled,
  onConfirmationClosed,
}: {
  controller: ComposerConversationContextController;
  disabled: boolean;
  onConfirmationClosed?: () => void;
}): React.JSX.Element | null {
  if (!controller.enabled) return null;
  return (
    <>
      {controller.draftContextPackets.length > 0 && (
        <Suspense fallback={null}>
          <ConversationContextPacketStrip
            packets={controller.draftContextPackets}
            disabled={disabled}
            previewPacketId={controller.previewPacketId}
            onPreview={controller.togglePreview}
            onRemove={(packetId) => {
              void controller.remove(packetId).catch(() => undefined);
            }}
          />
        </Suspense>
      )}
      {controller.confirmation ? (
        <Suspense fallback={null}>
          <ChatReferenceConfirmation source={controller.confirmation} onConfirm={(accepted) => {
            controller.confirmReference(accepted);
            onConfirmationClosed?.();
          }} />
        </Suspense>
      ) : controller.referencing ? <p role="status">Adding chat reference…</p> : null}
      {controller.error && (
        <ComposerErrorStatus
          id="composer-reference"
          title="Chat not referenced"
          message={controller.error}
          onDismiss={controller.dismissError}
        />
      )}
    </>
  );
}

export function ComposerConversationContextPreview({
  controller,
  targetConversationId,
  onCommand,
}: {
  controller: ComposerConversationContextController;
  targetConversationId: string;
  onCommand?: ConversationContextCommandRunner;
}): React.JSX.Element | null {
  if (!controller.previewPacketId || !onCommand) return null;
  return (
    <Suspense fallback={null}>
      <PreviewCard
        key={`${targetConversationId}/${controller.previewKey}`}
        packetId={controller.previewPacketId}
        targetConversationId={targetConversationId}
        revision={controller.contextPacketIds.join(",")}
        onCommand={onCommand}
        onDismiss={() => controller.togglePreview(controller.previewPacketId!)}
      />
    </Suspense>
  );
}

export function ComposerConversationContextRequestCard({
  request,
  sources,
  onCommand,
  onClosed,
}: {
  request: AgentConversationContextRequest | null;
  sources: readonly ConversationContextSourceOption[];
  onCommand?: ConversationContextCommandRunner;
  onClosed?: () => void;
}): React.JSX.Element | null {
  if (!request || !onCommand) return null;
  return (
    <Suspense fallback={null}>
      <RequestCard key={`${request.targetConversationId}/${request.requestId}`} request={request} sources={sources} onCommand={onCommand} onClosed={onClosed} />
    </Suspense>
  );
}
