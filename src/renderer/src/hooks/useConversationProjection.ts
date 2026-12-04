import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  AgentActivity,
  AgentApprovalRequest,
  AgentInputRequest,
  AgentPlan,
  AgentReasoning,
  AgentTurn,
  AppSnapshot,
  ChatMessage,
  CheckpointSummary,
  ConversationShell,
  ConversationDetailViewState,
  ServerEvent,
  SubagentTrace,
  ThreadUsageSnapshot,
  TurnGitArtifact,
} from "@shared/contracts";
import {
  archivedConversationShell,
  mergeConversationShell,
  resolveConversationDetail,
} from "../utils/conversationDetail";
import type { ConnectionStatus } from "./useInertiaConnection";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import { markTestStreamingStage } from "../utils/testStreamingTrace";
import {
  announceRuntimeQueueChanged,
  announceRuntimeQueueReconnected,
  useRuntimeQueuedFollowUps,
} from "../components/composer/runtimeQueueEvents";
import type { StreamingAgentChannel } from "../utils/responseTimeline";
import {
  appendStreamingReasoning,
  replaceStreamingReasoning,
  appendStreamingText,
  replaceStreamingText,
  applyTerminalTurnProjections,
  closeStreamingChannelState,
  closeTextStreamState,
  compareCreatedRecords,
  compareSubagentTraces,
  EMPTY_STREAMING_AGENT_STATE,
  interactionKey,
  mergeProjectionPlans,
  mergeProjectionRecords,
  projectConversationTerminal,
  projectionUsage,
  reconcileTerminalTurnProjections,
  recordsForConversation,
  sameAgentPlan,
  sameAgentPlanSteps,
  storedMessageSupersedesLive,
  terminalEventMatchesCurrentTurn,
  turnEventOwner,
  withoutHydratedBaseline,
  withProvisionalLatestTurn,
  withTerminalTurnProjection,
  type TerminalTurnProjections,
} from "../utils/terminalTurnProjection";
import { createStreamingAgentStore } from "./useStreamingAgentState";
import { useConversationHistory } from "./useConversationHistory";
import { materializeActivityEvent, withFullActivityDetail } from "../utils/activityDetailStream";
import type { RuntimeDetailSubscriptionOwner } from "@shared/runtime-detail-subscriptions";
import type { PendingInteractionSource } from "../utils/pendingInteractionStore";

// A chat that is listed but unreadable is retried at these intervals before
// its pane reports a failure the user can retry (issue #410).
const MISSING_DETAIL_RETRY_DELAYS_MS: readonly number[] = [400, 1200, 3000];
const MISSING_DETAIL_MESSAGE =
  "This chat could not be loaded. It may have been deleted; refresh to try again.";

const EMPTY_REASONINGS: AgentReasoning[] = [];
const EMPTY_MESSAGES: ChatMessage[] = [];
const EMPTY_TURNS: AgentTurn[] = [];
const EMPTY_CHECKPOINTS: CheckpointSummary[] = [];
const EMPTY_GIT_ARTIFACTS: TurnGitArtifact[] = [];
const MAX_STREAMING_CHARACTERS = 500_000;

function replaceAssistantMessagesForTurn(
  messages: readonly ChatMessage[],
  turnId: string,
  replacement: ChatMessage | null,
  after?: string,
): ChatMessage[] {
  const retained = messages.filter((message) =>
    message.turnId !== turnId
    || message.role !== "assistant"
    || (after !== undefined && Date.parse(message.createdAt) <= Date.parse(after)));
  if (replacement) retained.push(replacement);
  return retained.sort(compareCreatedRecords);
}

interface FreshHydrationBaseline {
  conversationId: string;
  syncCompleted: boolean;
  text: string | null;
  reasoning: string | null;
  channel: StreamingAgentChannel;
  liveMessages: ChatMessage[];
  liveUsage: ThreadUsageSnapshot | null;
  liveActivities: AgentActivity[];
  liveSubagents: SubagentTrace[];
  nativePlan: AgentPlan | null;
  effectivePlan: AgentPlan | null;
  approvals: Map<string, AgentApprovalRequest>;
  inputs: Map<string, AgentInputRequest>;
  hydratedApprovals: Set<string>;
  hydratedInputs: Set<string>;
}

interface ConversationProjectionOptions {
  snapshot: AppSnapshot | null;
  status: ConnectionStatus;
  request: (command: CommandWithoutId) => Promise<ServerEvent>;
  subscribe: (listener: (event: ServerEvent) => void) => () => void;
  /**
   * Loads a specific conversation without changing the runtime's active
   * conversation. `undefined` preserves the primary-workspace behavior.
   */
  targetConversationId?: string | null;
  subscriptionOwner?: RuntimeDetailSubscriptionOwner;
  pendingInteractions?: PendingInteractionSource;
  /** Keeps a split pane dormant until a conversation exists. */
  enabled?: boolean;
  /**
   * Waits between reloads when the runtime answers "missing" for a chat the
   * shell snapshot still lists. After the last wait the chat is reported as
   * failed with a retry instead of staying disabled forever.
   */
  missingDetailRetryDelaysMs?: readonly number[];
  autoOpenPlan: boolean;
  onOpenPlan: (conversationId: string) => void;
  onTerminal: () => void;
}

export function useConversationProjection({
  snapshot,
  status,
  request,
  subscribe,
  targetConversationId,
  subscriptionOwner = targetConversationId === undefined ? "primary" : "secondary",
  pendingInteractions,
  enabled = true,
  missingDetailRetryDelaysMs = MISSING_DETAIL_RETRY_DELAYS_MS,
  autoOpenPlan,
  onOpenPlan,
  onTerminal,
}: ConversationProjectionOptions) {
  const [detailState, setDetailState] =
    useState<ConversationDetailViewState | null>(null);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const missingRetryRef = useRef<{ conversationId: string; attempts: number } | null>(null);
  // Read through a ref so a caller passing a fresh array cannot retrigger loads.
  const missingRetryDelaysRef = useRef(missingDetailRetryDelaysMs);
  missingRetryDelaysRef.current = missingDetailRetryDelaysMs;
  const [streamingStore] = useState(createStreamingAgentStore);
  const setStreaming = streamingStore.update;
  const [liveMessages, setLiveMessages] =
    useState<Record<string, ChatMessage[]>>({});
  const [liveUsage, setLiveUsage] =
    useState<Record<string, ThreadUsageSnapshot>>({});
  const [liveActivities, setLiveActivities] =
    useState<Record<string, AgentActivity[]>>({});
  const [liveSubagents, setLiveSubagents] =
    useState<Record<string, SubagentTrace[]>>({});
  const [pendingApprovals, setPendingApprovals] =
    useState<AgentApprovalRequest[]>(() => pendingInteractions?.approvals() ?? []);
  const [pendingInputs, setPendingInputs] =
    useState<AgentInputRequest[]>(() => pendingInteractions?.inputs() ?? []);
  const [nativePlans, setNativePlans] =
    useState<Record<string, AgentPlan>>({});
  const [terminalProjections, setTerminalProjections] =
    useState<TerminalTurnProjections>({});
  const requestGenerationRef = useRef(0);
  const terminalRefreshPendingRef = useRef(false);
  const liveTurnOwnerRef = useRef<string | null>(null);
  const freshHydrationRef = useRef<FreshHydrationBaseline | null>(null);
  const snapshotRef = useRef(snapshot);
  const conversationRef = useRef<ConversationShell | null>(null);
  const detailStateRef = useRef(detailState);
  const liveMessagesRef = useRef(liveMessages);
  const liveUsageRef = useRef(liveUsage);
  const liveActivitiesRef = useRef(liveActivities);
  const streamedActivitiesRef = useRef(new Map<string, { activity: AgentActivity; revision: number }>());
  const activityResyncsRef = useRef(new Set<string>());
  const requestRef = useRef(request);
  requestRef.current = request;
  const liveSubagentsRef = useRef(liveSubagents);
  const pendingApprovalsRef = useRef(pendingApprovals);
  const pendingInputsRef = useRef(pendingInputs);
  const nativePlansRef = useRef(nativePlans);
  const enabledRef = useRef(enabled);
  const autoOpenPlanRef = useRef(autoOpenPlan);
  const terminalCallbackRef = useRef(onTerminal);
  const openPlanCallbackRef = useRef(onOpenPlan);
  snapshotRef.current = snapshot;
  detailStateRef.current = detailState;
  liveMessagesRef.current = liveMessages;
  liveUsageRef.current = liveUsage;
  liveActivitiesRef.current = liveActivities;
  liveSubagentsRef.current = liveSubagents;
  pendingApprovalsRef.current = pendingApprovals;
  pendingInputsRef.current = pendingInputs;
  nativePlansRef.current = nativePlans;
  enabledRef.current = enabled;
  autoOpenPlanRef.current = autoOpenPlan;
  terminalCallbackRef.current = onTerminal;
  openPlanCallbackRef.current = onOpenPlan;
  const resetLiveProjection = useCallback((): void => {
    freshHydrationRef.current = null;
    terminalRefreshPendingRef.current = false;
    liveTurnOwnerRef.current = null;
    setStreaming(EMPTY_STREAMING_AGENT_STATE);
    setLiveMessages({});
    setLiveUsage({});
    setLiveActivities({});
    streamedActivitiesRef.current.clear();
    activityResyncsRef.current.clear();
    setLiveSubagents({});
    setNativePlans({});
    setTerminalProjections({});
  }, [setStreaming]);
  const closeTextStream = useCallback((kept: StreamingAgentChannel = null): void => {
    const hydration = freshHydrationRef.current;
    if (hydration) {
      hydration.text = "";
      if (hydration.channel !== kept) hydration.channel = null;
    }
    setStreaming(([, reasoning, channel]) =>
      ["", reasoning, channel === kept ? kept : null]);
  }, [setStreaming]);

  const conversationId = enabled
    ? targetConversationId === undefined
      ? snapshot?.activeConversationId ?? null
      : targetConversationId
    : null;
  const snapshotConversations = snapshot?.conversations;
  const persistedConversation = useMemo(
    () => snapshotConversations?.find(({ id }) =>
      id === conversationId) ?? null,
    [conversationId, snapshotConversations],
  );
  const history = useConversationHistory({ conversationId, online: status === "online", detailState, setDetailState, request });
  const archivedAt = targetConversationId !== undefined && !persistedConversation && conversationId
    ? snapshot?.archivedDelegatedChildren?.find(({ id }) => id === conversationId)?.archivedAt
      ?? snapshot?.archivedConversationRefs?.find(({ id }) => id === conversationId)?.archivedAt
      ?? null
    : null;
  const archivedDetail = targetConversationId !== undefined
    && !persistedConversation
    && detailState?.state === "ready"
    && detailState.conversationId === conversationId
    && (detailState.detail.conversation.archivedAt !== null || archivedAt !== null)
    ? detailState.detail.conversation
    : null;
  const archivedShell = useMemo(
    () => archivedDetail ? archivedConversationShell(archivedDetail, archivedAt) : null,
    [archivedAt, archivedDetail],
  );
  const conversation = useMemo(() => projectConversationTerminal(
    persistedConversation ?? archivedShell,
    terminalProjections,
  ), [archivedShell, persistedConversation, terminalProjections]);
  conversationRef.current = conversation;
  useEffect(() => {
    if (enabled) return;
    resetLiveProjection();
  }, [enabled, resetLiveProjection]);
  useEffect(() => {
    if (status !== "online") {
      liveTurnOwnerRef.current = null;
      setStreaming(closeStreamingChannelState);
    }
  }, [setStreaming, status]);
  const detail = useMemo(() => {
    if (
      detailState?.state !== "ready"
      || detailState.conversationId !== conversation?.id
    ) {
      return null;
    }
    return conversation
      ? mergeConversationShell(detailState.detail, conversation)
      : detailState.detail;
  }, [conversation, detailState]);

  useEffect(() => {
    if (!conversationId) return;
    const setSubscription = (nextConversationId: string | null): void => {
      void request({
        type: "conversation.detail.subscription",
        payload: {
          owner: subscriptionOwner,
          conversationId: nextConversationId,
        },
      }).catch(() => undefined);
    };
    setSubscription(conversationId);
    return () => setSubscription(null);
  }, [conversationId, request, subscriptionOwner]);

  useEffect(() => {
    if (status !== "online" || !conversationId) return;
    void request({
      type: "conversation.detail.subscription",
      payload: {
        owner: subscriptionOwner,
        conversationId,
      },
    }).catch(() => undefined);
  }, [conversationId, request, status, subscriptionOwner]);

  useEffect(() => {
    if (!conversationId) {
      requestGenerationRef.current += 1;
      setDetailState(null);
      return;
    }
    setDetailState((current) => (
      current?.conversationId === conversationId && current.state === "ready"
        ? current
        : { conversationId, state: "loading" }
    ));
    if (status !== "online") {
      requestGenerationRef.current += 1;
      return;
    }

    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    let retryTimer: number | null = null;
    void request({
      type: "conversation.detail.load",
      payload: { conversationId },
    }).then((event) => {
      if (generation !== requestGenerationRef.current) return;
      if (
        event.type !== "request.result"
        || event.result.kind !== "conversation.detail"
      ) {
        throw new Error(
          "The local service returned an unexpected chat detail response.",
        );
      }
      const result = event.result;
      const shell = snapshotRef.current?.conversations.find(
        ({ id }) => id === conversationId,
      ) ?? null;
      setDetailState((current) =>
        resolveConversationDetail(
          current,
          conversationId,
          result,
          shell,
        ));
      if (result.state === "missing" && shell?.id === conversationId) {
        // The shell still lists the chat but its detail is not readable: a
        // just-created row, or a chat deleted under this pane. Retry a bounded
        // number of times, then surface a failure with a retry action rather
        // than leaving the composer disabled in a permanent "loading" state.
        const retry = missingRetryRef.current?.conversationId === conversationId
          ? missingRetryRef.current
          : { conversationId, attempts: 0 };
        const delay = missingRetryDelaysRef.current[retry.attempts];
        if (delay === undefined) {
          missingRetryRef.current = null;
          setDetailState((current) => (
            current?.conversationId === conversationId && current.state === "ready"
              ? current
              : {
                  kind: "conversation.detail",
                  conversationId,
                  state: "failed",
                  message: MISSING_DETAIL_MESSAGE,
                }
          ));
        } else {
          missingRetryRef.current = { conversationId, attempts: retry.attempts + 1 };
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            if (generation !== requestGenerationRef.current) return;
            setDetailRefresh((current) => current + 1);
          }, delay);
        }
      } else if (result.state === "ready") {
        missingRetryRef.current = null;
      }
      const hydration = freshHydrationRef.current;
      if (
        result.state === "ready"
        && hydration?.conversationId === conversationId
      ) {
        freshHydrationRef.current = null;
        setStreaming([
          hydration.text ?? "",
          hydration.reasoning ?? "",
          hydration.channel,
        ]);
        setLiveMessages((current) => withoutHydratedBaseline(
          current,
          conversationId,
          hydration.liveMessages,
        ));
        setLiveActivities((current) => withoutHydratedBaseline(
          current,
          conversationId,
          hydration.liveActivities,
        ));
        setLiveSubagents((current) => withoutHydratedBaseline(
          current,
          conversationId,
          hydration.liveSubagents,
        ));
        setLiveUsage((current) => {
          if (
            hydration.liveUsage === null
            || current[conversationId] !== hydration.liveUsage
          ) return current;
          const next = { ...current };
          delete next[conversationId];
          return next;
        });
        setNativePlans((current) => {
          if (
            hydration.nativePlan === null
            || current[conversationId] !== hydration.nativePlan
          ) return current;
          const next = { ...current };
          delete next[conversationId];
          return next;
        });
      }
      if (
        result.state === "ready"
        && terminalRefreshPendingRef.current
      ) {
        terminalRefreshPendingRef.current = false;
        setStreaming(EMPTY_STREAMING_AGENT_STATE);
      }
    }).catch((error) => {
      if (generation !== requestGenerationRef.current) return;
      setDetailState((current) => (
        current?.conversationId === conversationId
        && current.state === "ready"
          ? current
          : {
              kind: "conversation.detail",
              conversationId,
              state: "failed",
              message: error instanceof Error
                ? error.message
                : "This chat could not be loaded.",
            }
      ));
    });
    return () => {
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [
    detailRefresh,
    conversationId,
    request,
    setStreaming,
    status,
  ]);

  useEffect(() => {
    if (!detail || detail.conversation.id !== conversation?.id) return;
    const conversationId = detail.conversation.id;
    const hasLiveMessages = Boolean(liveMessagesRef.current[conversationId]?.length);
    const hasLiveActivities = Boolean(liveActivitiesRef.current[conversationId]?.length);
    const hasLiveSubagents = Boolean(liveSubagentsRef.current[conversationId]?.length);
    const hasLiveUsage = Boolean(liveUsageRef.current[conversationId]);
    const hasNativePlan = Boolean(nativePlansRef.current[conversationId]);
    if (
      !hasLiveMessages
      && !hasLiveActivities
      && !hasLiveSubagents
      && !hasLiveUsage
      && !hasNativePlan
    ) return;

    if (hasLiveMessages) {
      const authoritativeMessages = new Map(
        detail.messages.map((message) => [message.id, message]),
      );
      setLiveMessages((current) => {
        const existing = current[conversationId];
        if (!existing) return current;
        const remaining = existing.filter((message) => {
          const stored = authoritativeMessages.get(message.id);
          return !stored || !storedMessageSupersedesLive(stored, message);
        });
        if (remaining.length === existing.length) return current;
        const next = { ...current };
        if (remaining.length > 0) next[conversationId] = remaining;
        else delete next[conversationId];
        return next;
      });
    }
    if (hasLiveActivities) {
      const authoritativeActivities = new Map(
        detail.activities.map((activity) => [activity.id, activity]),
      );
      setLiveActivities((current) => {
        const existing = current[conversationId];
        if (!existing) return current;
        const remaining = existing.filter((activity) => {
          const stored = authoritativeActivities.get(activity.id);
          return !stored
            || stored.title !== activity.title
            || (stored.detailTruncated
              ? activity.status === "running" || !activity.detail?.startsWith((stored.detail ?? "").slice(0, 1_024))
              : stored.detail !== activity.detail)
            || stored.status !== activity.status;
        });
        if (remaining.length === existing.length) return current;
        const next = { ...current };
        if (remaining.length > 0) next[conversationId] = remaining;
        else delete next[conversationId];
        return next;
      });
    }
    if (hasLiveSubagents) {
      const authoritativeSubagents = new Map(
        detail.subagents.map((trace) => [trace.id, trace]),
      );
      setLiveSubagents((current) => {
        const existing = current[conversationId];
        if (!existing) return current;
        const remaining = existing.filter((trace) => {
          const stored = authoritativeSubagents.get(trace.id);
          return !stored
            || stored.sequence < trace.sequence
            || (stored.sequence === trace.sequence && stored.updatedAt < trace.updatedAt);
        });
        if (remaining.length === existing.length) return current;
        const next = { ...current };
        if (remaining.length > 0) next[conversationId] = remaining;
        else delete next[conversationId];
        return next;
      });
    }
    if (hasLiveUsage) {
      const authoritativeUsage = detail.usage.find(
        ({ conversationId: usageConversationId }) => usageConversationId === conversationId,
      );
      if (authoritativeUsage) {
        setLiveUsage((current) => {
          const live = current[conversationId];
          if (!live || live.updatedAt > authoritativeUsage.updatedAt) {
            return current;
          }
          const next = { ...current };
          delete next[conversationId];
          return next;
        });
      }
    }
    if (hasNativePlan) {
      const authoritativePlan = detail.plans.at(-1);
      if (authoritativePlan) {
        setNativePlans((current) => {
          const live = current[conversationId];
          if (
            !live
            || live.runId !== authoritativePlan.runId
            || live.turnId !== authoritativePlan.turnId
            || live.explanation !== authoritativePlan.explanation
            || !sameAgentPlanSteps(live.steps, authoritativePlan.steps)
          ) {
            return current;
          }
          const next = { ...current };
          delete next[conversationId];
          return next;
        });
      }
    }
  }, [conversation?.id, detail, detailState]);

  const persistedLatestTurn = persistedConversation?.latestTurn ?? null;
  useEffect(() => {
    if (detailState?.state !== "ready") return;
    if (detailState.conversationId !== persistedConversation?.id) return;
    setTerminalProjections((current) => reconcileTerminalTurnProjections(
      current,
      detailState.detail.agentTurns,
      persistedLatestTurn,
    ));
  }, [detailState, persistedConversation?.id, persistedLatestTurn]);

  useEffect(() => subscribe((event) => {
    const activeConversation = conversationRef.current;
    const projectionEnabled = enabledRef.current;
    if (event.type === "server.welcome") {
      requestGenerationRef.current += 1;
      terminalRefreshPendingRef.current = false;
      liveTurnOwnerRef.current = null;
      const currentDetail = detailStateRef.current;
      const remainsMounted = Boolean(
        projectionEnabled
        && activeConversation
        && currentDetail?.state === "ready"
        && currentDetail.conversationId === activeConversation.id
        && event.snapshot.conversations.some(
          ({ id }) => id === activeConversation.id,
        )
        && (
          subscriptionOwner !== "primary"
          || event.snapshot.activeConversationId === activeConversation.id
        )
      );
      if (remainsMounted && activeConversation) {
        // A disconnected stream is historical until this runtime generation
        // replays a new text or reasoning delta for the mounted conversation.
        setStreaming(closeStreamingChannelState);
        freshHydrationRef.current = {
          conversationId: activeConversation.id,
          syncCompleted: false,
          text: null,
          reasoning: null,
          channel: null,
          liveMessages: liveMessagesRef.current[activeConversation.id] ?? [],
          liveUsage: liveUsageRef.current[activeConversation.id] ?? null,
          liveActivities:
            liveActivitiesRef.current[activeConversation.id] ?? [],
          liveSubagents:
            liveSubagentsRef.current[activeConversation.id] ?? [],
          nativePlan: nativePlansRef.current[activeConversation.id] ?? null,
          effectivePlan:
            nativePlansRef.current[activeConversation.id]
            ?? (currentDetail?.state === "ready"
              ? currentDetail.detail.plans.at(-1) ?? null
              : null),
          approvals: new Map(
            pendingApprovalsRef.current.map((request) => [
              interactionKey(request),
              request,
            ]),
          ),
          inputs: new Map(
            pendingInputsRef.current.map((request) => [
              interactionKey(request),
              request,
            ]),
          ),
          hydratedApprovals: new Set(),
          hydratedInputs: new Set(),
        };
      } else {
        resetLiveProjection();
        setDetailState(null);
        setPendingApprovals([]);
        setPendingInputs([]);
      }
      return;
    }
    if (event.type === "runtime.sync.completed") {
      const hydration = freshHydrationRef.current;
      if (hydration) {
        hydration.syncCompleted = true;
        setPendingApprovals((current) => current.filter((request) => {
          const key = interactionKey(request);
          return !hydration.approvals.has(key)
            || hydration.hydratedApprovals.has(key);
        }));
        setPendingInputs((current) => current.filter((request) => {
          const key = interactionKey(request);
          return !hydration.inputs.has(key)
            || hydration.hydratedInputs.has(key);
        }));
      }
      if (projectionEnabled && activeConversation?.id) {
        announceRuntimeQueueReconnected(activeConversation.id);
      }
      return;
    }
    if (event.type === "conversation.queue.changed") {
      if (
        projectionEnabled
        && event.conversationId === activeConversation?.id
      ) {
        announceRuntimeQueueChanged(event.conversationId, event.revision);
      }
      return;
    }
    if (event.type === "conversation.detail.invalidated") {
      if (
        projectionEnabled
        && event.conversationId === activeConversation?.id
      ) {
        setDetailRefresh((current) => current + 1);
        announceRuntimeQueueChanged(event.conversationId);
      }
      return;
    }
    if (event.type === "agent.approval.requested") {
      freshHydrationRef.current?.hydratedApprovals.add(
        interactionKey(event.request),
      );
      setPendingApprovals((current) => [
        ...current.filter(({ id, conversationId }) =>
          id !== event.request.id
          || conversationId !== event.request.conversationId),
        event.request,
      ]);
      if (
        projectionEnabled
        && event.request.conversationId === activeConversation?.id
      ) {
        liveTurnOwnerRef.current = turnEventOwner(event.request);
        closeTextStream();
      }
      return;
    }
    if (event.type === "agent.approval.resolved") {
      setPendingApprovals((current) =>
        current.filter(({ id, conversationId }) =>
          id !== event.requestId
          || conversationId !== event.conversationId));
      return;
    }
    if (event.type === "agent.input.requested") {
      freshHydrationRef.current?.hydratedInputs.add(
        interactionKey(event.request),
      );
      setPendingInputs((current) => [
        ...current.filter(({ id, conversationId }) =>
          id !== event.request.id
          || conversationId !== event.request.conversationId),
        event.request,
      ]);
      if (
        projectionEnabled
        && event.request.conversationId === activeConversation?.id
      ) {
        liveTurnOwnerRef.current = turnEventOwner(event.request);
        closeTextStream();
      }
      return;
    }
    if (event.type === "agent.input.resolved") {
      setPendingInputs((current) =>
        current.filter(({ id, conversationId }) =>
          id !== event.requestId
          || conversationId !== event.conversationId));
      return;
    }
    if (!projectionEnabled) return;
    if (event.type === "conversation.message.persisted") {
      if (event.message.conversationId !== activeConversation?.id) return;
      setLiveMessages((current) => {
        const existing = current[event.message.conversationId] ?? [];
        return {
          ...current,
          [event.message.conversationId]: [
            ...existing.filter(({ id }) => id !== event.message.id),
            event.message,
          ],
        };
      });
      return;
    }
    if (event.type === "agent.commentary.persisted") {
      if (event.message.conversationId !== activeConversation?.id) return;
      setLiveMessages((current) => {
        const existing = current[event.message.conversationId] ?? [];
        return {
          ...current,
          [event.message.conversationId]: [
            ...existing.filter(({ id }) => id !== event.message.id),
            event.message,
          ],
        };
      });
      closeTextStream();
      return;
    }
    if (event.type === "agent.plan.updated") {
      if (event.plan.conversationId !== activeConversation?.id) return;
      if (event.plan.turnId) liveTurnOwnerRef.current = turnEventOwner({
        runId: event.plan.runId,
        turnId: event.plan.turnId,
      });
      const hydration = freshHydrationRef.current;
      const replayedHydrationPlan = Boolean(
        hydration
        && !hydration.syncCompleted
        && hydration.conversationId === event.plan.conversationId
        && sameAgentPlan(hydration.effectivePlan, event.plan),
      );
      setNativePlans((current) => ({
        ...current,
        [event.plan.conversationId]: event.plan,
      }));
      if (event.plan.conversationId === activeConversation?.id) {
        if (replayedHydrationPlan) {
          if (hydration) hydration.channel = null;
          setStreaming(closeStreamingChannelState);
          return;
        }
        closeTextStream();
        if (autoOpenPlanRef.current) {
          openPlanCallbackRef.current(event.plan.conversationId);
        }
      }
      return;
    }
    if (event.type === "agent.usage") {
      if (event.usage.conversationId !== activeConversation?.id) return;
      setLiveUsage((current) => ({
        ...current,
        [event.usage.conversationId]: event.usage,
      }));
      return;
    }
    if (event.type === "agent.activity") {
      if (event.activity.conversationId !== activeConversation?.id) return;
      if (event.activity.turnId) liveTurnOwnerRef.current = turnEventOwner({
        runId: event.activity.runId,
        turnId: event.activity.turnId,
      });
      if (event.activity.kind === "reasoning" && event.activity.status === "running") {
        closeTextStream("reasoning");
      } else {
        closeTextStream();
      }
      const streamed = streamedActivitiesRef.current;
      const previous = streamed.get(event.activity.id);
      const history = detailStateRef.current?.state === "ready"
        && detailStateRef.current.conversationId === event.activity.conversationId
        ? detailStateRef.current.detail.activities.find(({ id }) => id === event.activity.id)
        : undefined;
      const materialized = materializeActivityEvent(event, previous?.activity ?? history);
      const statusChangedToTerminal = previous?.activity.status === "running" && materialized.activity.status !== "running";
      const revision = (previous?.revision ?? 0) + (materialized.resync && !statusChangedToTerminal ? 0 : 1);
      streamed.delete(event.activity.id);
      if (materialized.activity.status === "running" || materialized.resync) {
        streamed.set(event.activity.id, { activity: materialized.activity, revision });
      }
      const publish = (activity: AgentActivity): void => setLiveActivities((current) => {
        const existing = current[activity.conversationId] ?? [];
        return {
          ...current,
          [activity.conversationId]: [
            ...existing.filter(({ id }) => id !== activity.id),
            activity,
          ],
        };
      });
      publish(materialized.activity);
      const runResync = (ownerId: string, activityId: string, targetRevision: number): void => {
        activityResyncsRef.current.add(activityId);
        void requestRef.current({ type: "activity.detail.read", payload: { conversationId: ownerId, activityId } })
          .then((result) => {
            const current = streamedActivitiesRef.current.get(activityId);
            if (!current || current.revision !== targetRevision) {
              if (current?.activity.detailTruncated) runResync(ownerId, activityId, current.revision);
              else activityResyncsRef.current.delete(activityId);
              return;
            }
            activityResyncsRef.current.delete(activityId);
            if (
              result.type !== "request.result"
              || result.result.kind !== "activity.detail"
              || result.result.conversationId !== ownerId
              || result.result.activityId !== activityId
            ) return;
            const activity = withFullActivityDetail(current.activity, result.result.detail);
            streamedActivitiesRef.current.delete(activityId);
            if (activity.status === "running") {
              streamedActivitiesRef.current.set(activityId, { activity, revision: targetRevision + 1 });
            }
            publish(activity);
          })
          .catch(() => { activityResyncsRef.current.delete(activityId); });
      };
      if (materialized.resync && !activityResyncsRef.current.has(event.activity.id)) {
        runResync(event.activity.conversationId, event.activity.id, revision);
      }
      return;
    }
    if (event.type === "agent.subagent.updated") {
      if (event.trace.conversationId !== activeConversation?.id) return;
      setLiveSubagents((current) => {
        const existing = current[event.trace.conversationId] ?? [];
        return {
          ...current,
          [event.trace.conversationId]: [
            ...existing.filter(({ id }) => id !== event.trace.id),
            event.trace,
          ],
        };
      });
      return;
    }
    if (
      !activeConversation
      || !("conversationId" in event)
      || event.conversationId !== activeConversation.id
    ) {
      return;
    }
    if (event.type === "agent.started") {
      terminalRefreshPendingRef.current = false;
      liveTurnOwnerRef.current = turnEventOwner(event);
      if (freshHydrationRef.current) {
        freshHydrationRef.current.text = "";
        freshHydrationRef.current.reasoning = "";
        freshHydrationRef.current.channel = null;
      }
      setStreaming(EMPTY_STREAMING_AGENT_STATE);
    }
    if (event.type === "agent.text") {
      liveTurnOwnerRef.current = turnEventOwner(event);
      const hydration = freshHydrationRef.current;
      if (hydration) {
        hydration.text = `${
          event.replace ? "" : hydration.text ?? ""
        }${event.text}`.slice(-MAX_STREAMING_CHARACTERS);
      }
      setStreaming((current) => (event.replace ? replaceStreamingText : appendStreamingText)(
        current,
        event.text,
        MAX_STREAMING_CHARACTERS,
      ));
      if (hydration) hydration.channel = "text";
      markTestStreamingStage("renderer-projection-updated");
    }
    if (event.type === "agent.text.replaced") {
      const eventOwner = turnEventOwner(event);
      if (terminalEventMatchesCurrentTurn({
        conversation: activeConversation,
        detailState: detailStateRef.current,
        eventOwner,
        liveOwner: liveTurnOwnerRef.current,
      })) {
        liveTurnOwnerRef.current = eventOwner;
        const hydration = freshHydrationRef.current;
        if (hydration) {
          hydration.text = "";
          hydration.channel = null;
        }
        setStreaming(closeTextStreamState);
      }
      setDetailState((current) => {
        if (
          current?.state !== "ready"
          || current.conversationId !== event.conversationId
        ) return current;
        return {
          ...current,
          detail: {
            ...current.detail,
            messages: replaceAssistantMessagesForTurn(
              current.detail.messages,
              event.turnId,
              event.message,
              event.after,
            ),
          },
        };
      });
      setLiveMessages((current) => {
        const existing = current[event.conversationId] ?? [];
        const replacement = replaceAssistantMessagesForTurn(
          existing,
          event.turnId,
          event.message,
          event.after,
        );
        if (replacement.length === 0) {
          if (!(event.conversationId in current)) return current;
          const next = { ...current };
          delete next[event.conversationId];
          return next;
        }
        return {
          ...current,
          [event.conversationId]: replacement,
        };
      });
    }
    if (event.type === "agent.reasoning") {
      liveTurnOwnerRef.current = turnEventOwner(event);
      const hydration = freshHydrationRef.current;
      if (hydration) {
        hydration.reasoning = `${
          event.replace ? "" : hydration.reasoning ?? ""
        }${event.text}`.slice(-MAX_STREAMING_CHARACTERS);
      }
      setStreaming((current) => (event.replace ? replaceStreamingReasoning : appendStreamingReasoning)(
        current,
        event.text,
        MAX_STREAMING_CHARACTERS,
      ));
      if (hydration) hydration.channel = "reasoning";
    }
    if (event.type === "agent.completed" || event.type === "agent.failed") {
      const embeddedTerminalAssistantMessage = event.terminalAssistantMessage;
      const terminalAssistantMessage = embeddedTerminalAssistantMessage
        && embeddedTerminalAssistantMessage.role === "assistant"
        && embeddedTerminalAssistantMessage.conversationId === event.conversationId
        && embeddedTerminalAssistantMessage.turnId === event.turnId
        && embeddedTerminalAssistantMessage.id === event.terminalAssistantMessageId
        ? embeddedTerminalAssistantMessage
        : null;
      if (terminalAssistantMessage) {
        setLiveMessages((current) => {
          const existing = current[terminalAssistantMessage.conversationId] ?? [];
          return {
            ...current,
            [terminalAssistantMessage.conversationId]: [
              ...existing.filter(({ id }) => id !== terminalAssistantMessage.id),
              terminalAssistantMessage,
            ],
          };
        });
      }
      const liveTurnOwner = liveTurnOwnerRef.current;
      const eventOwner = turnEventOwner(event);
      if (!terminalEventMatchesCurrentTurn({
        conversation: activeConversation,
        detailState: detailStateRef.current,
        eventOwner,
        liveOwner: liveTurnOwner,
      })) return;
      liveTurnOwnerRef.current = null;
      if (freshHydrationRef.current) {
        freshHydrationRef.current.channel = null;
      }
      setStreaming(closeStreamingChannelState);
      const retainOtherTurn = (request: {
        conversationId: string;
        runId: string;
        turnId: string;
      }): boolean => request.conversationId !== event.conversationId
        || turnEventOwner(request) !== eventOwner;
      setPendingApprovals((current) => current.filter(retainOtherTurn));
      setPendingInputs((current) => current.filter(retainOtherTurn));
      setTerminalProjections((current) => withTerminalTurnProjection(
        current,
        {
          owner: eventOwner,
          status: event.status,
          terminalReason: event.terminalReason,
          terminalAssistantMessageId:
            terminalAssistantMessage?.id ?? event.terminalAssistantMessageId,
        },
      ));
      terminalRefreshPendingRef.current = true;
      terminalCallbackRef.current();
    }
  }), [
    closeTextStream,
    resetLiveProjection,
    setStreaming,
    subscribe,
    subscriptionOwner,
  ]);

  useEffect(() => {
    resetLiveProjection();
  }, [conversation?.id, resetLiveProjection]);

  const activeConversationId = conversation?.id ?? null;
  const activeLiveMessages = activeConversationId
    ? liveMessages[activeConversationId] ?? EMPTY_MESSAGES
    : EMPTY_MESSAGES;
  const projectedTurns = useMemo(() => applyTerminalTurnProjections(
    detail?.agentTurns ?? EMPTY_TURNS,
    terminalProjections,
    conversation?.latestTurn ?? null,
  ), [conversation?.latestTurn, detail?.agentTurns, terminalProjections]);
  const turns = useMemo(
    () => withProvisionalLatestTurn(projectedTurns, conversation, activeLiveMessages),
    [activeLiveMessages, conversation, projectedTurns],
  );
  // A follow-up the agent never read waits in the queue as its own turn's prompt; the timeline shows it there.
  const queuedFollowUps = useRuntimeQueuedFollowUps(activeConversationId);
  const messages = useMemo(() => {
    const merged = mergeProjectionRecords(
      detail?.messages ?? [],
      activeLiveMessages,
      compareCreatedRecords,
    );
    return queuedFollowUps.length === 0 ? merged : merged.filter(({ id }) => !queuedFollowUps.includes(id));
  }, [activeLiveMessages, detail?.messages, queuedFollowUps]);
  const activities = useMemo(() => mergeProjectionRecords(
    detail?.activities ?? [],
    activeConversationId ? liveActivities[activeConversationId] ?? [] : [],
    compareCreatedRecords,
  ), [activeConversationId, detail?.activities, liveActivities]);
  const subagents = useMemo(() => mergeProjectionRecords(
    detail?.subagents ?? [],
    activeConversationId ? liveSubagents[activeConversationId] ?? [] : [],
    compareSubagentTraces,
  ), [activeConversationId, detail?.subagents, liveSubagents]);
  const usage = useMemo(() => projectionUsage(
    activeConversationId,
    liveUsage,
    detail?.usage ?? [],
  ), [activeConversationId, detail?.usage, liveUsage]);
  const plans = useMemo(() => activeConversationId
    ? mergeProjectionPlans(
        detail?.plans ?? [],
        nativePlans[activeConversationId],
      )
    : [], [activeConversationId, detail?.plans, nativePlans]);
  const approvals = useMemo(
    () => recordsForConversation(pendingApprovals, conversation?.id),
    [conversation?.id, pendingApprovals],
  );
  const inputRequests = useMemo(
    () => recordsForConversation(pendingInputs, conversation?.id),
    [conversation?.id, pendingInputs],
  );
  const refreshDetail = useCallback(
    () => setDetailRefresh((version) => version + 1),
    [],
  );

  return {
    conversation,
    history,
    latestTurnSummary: conversation?.latestTurn ?? null,
    detail,
    detailState,
    refreshDetail,
    turns,
    messages,
    liveMessages: activeLiveMessages,
    activities,
    subagents,
    reasonings: detail?.reasonings ?? EMPTY_REASONINGS,
    plans,
    checkpoints: detail?.checkpoints ?? EMPTY_CHECKPOINTS,
    turnGitArtifacts: detail?.turnGitArtifacts ?? EMPTY_GIT_ARTIFACTS,
    usage,
    streaming: streamingStore,
    terminalProjections,
    pendingApprovals: approvals,
    allPendingApprovals: pendingApprovals,
    pendingInputs: inputRequests,
  };
}
