import {
  readTranscriptPosition,
  rememberTranscriptLayout,
  rememberTranscriptPosition,
  type TranscriptEstimateLayout,
  type TranscriptLayout,
} from "../../utils/transcriptPosition";
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { foldedCommentaryIds, resolveMessageSearchDestination, useMessageSearchFocus } from "./useMessageSearchFocus";
import { useViewportSyncedVirtualizer } from "./useViewportSyncedVirtualizer";
import { subagentEstimateSignature } from "../../utils/response-timeline/virtualization";
import type {
  InterfaceScale,
  ResponseDensity,
  SubagentTrace,
} from "@shared/contracts";
import { isAgentTurnTerminalStatus } from "@shared/turn-lifecycle";
import { INTERFACE_SCALE_WILL_CHANGE_EVENT } from "../../utils/interfaceScale";
import { isTranscriptReaderNavigationKey } from "../../utils/transcriptNavigation";
import { applyTerminalTurnProjections } from "../../utils/terminalTurnProjection";
import {
  buildResponseTimeline,
  buildTimelineMinimapMarkers,
  estimateTimelineItemRenderWeight,
  estimateTimelineRowSize,
  resolveTimelineKeyboardIntent,
  scrollAnchorSettled,
  shouldAdjustTimelineScrollPosition,
  shouldFollowTimeline,
  shouldShowTimelineMinimap,
  shouldShowTurnGitArtifactSummary,
  shouldVirtualizeTimeline,
  stabilizeResponseTimeline,
  updateResponseTimelineForActivityDelta,
  type BuildResponseTimelineInput,
  type ResponseTimelineItem,
} from "../../utils/responseTimeline";
import { LiveElapsed } from "../LiveElapsed";
import { ContextCompactionRow, PendingContextCompaction } from "./ContextCompactionRow";
import { ProviderHandoffRow } from "./ProviderHandoffRow";
import { WatcherNoteRow } from "./WatcherNoteRow";
import { responseTimelineArticleLabel } from "./row-label";
export { responseTimelineArticleLabel } from "./row-label";
import { CompatibilityTimeline } from "./compatibility";
import { startFinalAnswerAnchor } from "./final-answer-anchor";
import {
  advanceFinalAnswerObservation,
  initialFinalAnswerObservation,
} from "./final-answer-observer";
import {
  TimelineMinimap,
  type TimelineMarker,
} from "./minimap";
import {
  captureTranscriptPosition,
  captureVirtualizedTranscriptPosition,
  createCoalescedScrollRemember,
  findResponseRow,
  findTurnElement,
  firstVisibleResponseRow,
  responseRows,
} from "./row-lookup";
import { startTimelineItemFocus } from "./timeline-item-focus";
import { TurnTimeline } from "./turn";
import { turnFoldOpen } from "./turn-fold-store";
import { delegatedTaskEstimateSignature, foldableSubagentTurnKey, usePublishedTurnSubagents, useTurnDelegatedTaskMap,
  withTurnDelegatedTasks } from "./subagent-trace-store";
import type { ResponseTimelineProps } from "./types";
import { useAssistantCitationFocus } from "./useAssistantCitationFocus";
import { AssistantCitationLayer } from "../citations/AssistantCitationLayer";

type TimelineJumpTarget = "turn" | "request" | "final" | "artifact" | { messageId: string; turnId?: string };

function latestTurnCompletion(
  timeline: ResponseTimelineItem[],
): {
  conversationId: string;
  turnId: string;
  runId: string;
  isActive: boolean;
  answerId: string | null;
  timelineIndex: number;
} | null {
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const item = timeline[index];
    if (item?.kind === "turn") {
      return {
        conversationId: item.turn.agentTurn.conversationId,
        turnId: item.turn.id,
        runId: item.turn.agentTurn.runId,
        isActive: item.turn.isActive,
        answerId: item.turn.terminalAssistantMessage?.id ?? null,
        timelineIndex: index,
      };
    }
  }
  return null;
}

function currentPlainTimelineIndex(
  root: HTMLElement | null | undefined,
  scrollElement: HTMLElement | null | undefined,
  timeline: ResponseTimelineItem[],
): number {
  if (!root || !scrollElement || timeline.length === 0) return 0;
  const visible = firstVisibleResponseRow(root, scrollElement.getBoundingClientRect().top);
  const index = visible
    ? timeline.findIndex(({ id }) => id === visible.dataset.responseRowId)
    : -1;
  return index >= 0 ? index : Math.max(0, timeline.length - 1);
}

function currentInterfaceScale(): InterfaceScale {
  if (typeof document === "undefined") return "default";
  const value = document.documentElement.dataset.interfaceScale;
  return value === "compact"
    || value === "comfortable"
    || value === "large"
    ? value
    : "default";
}

function currentResponseDensity(root: HTMLElement | null | undefined): ResponseDensity {
  const workspace = root?.closest<HTMLElement>(".chat-workspace");
  if (workspace?.classList.contains("response-density-compact")) return "compact";
  if (workspace?.classList.contains("response-density-comfortable")) return "comfortable";
  return "default";
}

interface TimelineLayoutAnchor {
  rowId: string | null;
  viewportOffset: number;
  wasFollowing: boolean;
}

const DEFAULT_TIMELINE_ESTIMATE_LAYOUT: TranscriptEstimateLayout = {
  availableWidth: 880,
  interfaceScale: "default",
  responseDensity: "default",
};
const TIMELINE_WIDTH_ESTIMATE_BUCKET = 16;
const NO_REMEMBERED_MEASUREMENTS: TranscriptLayout["measurements"] = [];

export function useTimelineEstimateLayout(
  timelineElementRef: RefObject<HTMLDivElement | null> | undefined,
  conversationId: string,
  onBeforeLayoutChange: () => void,
  rememberedLayout: TranscriptEstimateLayout = DEFAULT_TIMELINE_ESTIMATE_LAYOUT,
): TranscriptEstimateLayout {
  const [layout, setLayout] = useState(rememberedLayout);
  const measuredLayoutRef = useRef(rememberedLayout);
  useEffect(() => {
    // The timeline element is owned by the parent ChatWorkspace. React runs
    // child layout effects before attaching an ancestor host ref on mount, so
    // registering from a layout effect can permanently miss this element.
    // Passive effects run after every host ref has been attached.
    const timelineElement = timelineElementRef?.current;
    if (!timelineElement) return;
    const workspace = timelineElement.closest<HTMLElement>(".chat-workspace");
    let initialMeasurement = true;
    const measure = (): void => {
      const lastLayout = measuredLayoutRef.current;
      const next = {
        availableWidth: Math.max(
          320,
          Math.round(
            timelineElement.clientWidth / TIMELINE_WIDTH_ESTIMATE_BUCKET,
          ) * TIMELINE_WIDTH_ESTIMATE_BUCKET,
        ),
        interfaceScale: currentInterfaceScale(),
        responseDensity: currentResponseDensity(timelineElement),
      };
      if (
        lastLayout.availableWidth === next.availableWidth
        && lastLayout.interfaceScale === next.interfaceScale
        && lastLayout.responseDensity === next.responseDensity
      ) return;
      // A new conversation owns its initial scroll position; never restore
      // an anchor from the pane's preceding conversation while measuring it.
      if (!initialMeasurement) onBeforeLayoutChange();
      measuredLayoutRef.current = next;
      setLayout(next);
    };
    measure();
    initialMeasurement = false;
    const resizeObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(measure);
    resizeObserver?.observe(timelineElement);
    const mutationObserver = typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver(measure);
    window.addEventListener(
      INTERFACE_SCALE_WILL_CHANGE_EVENT,
      onBeforeLayoutChange,
    );
    mutationObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-interface-scale"],
    });
    if (workspace) {
      mutationObserver?.observe(workspace, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener(
        INTERFACE_SCALE_WILL_CHANGE_EVENT,
        onBeforeLayoutChange,
      );
    };
  }, [conversationId, onBeforeLayoutChange, timelineElementRef]);
  return layout;
}

interface TimelineGutter {
  available: number;
  minimapLeft: number;
}

const EMPTY_TIMELINE_GUTTER: TimelineGutter = { available: 0, minimapLeft: 0 };
// Keep the rail near the transcript column instead of floating in the middle
// of a very wide gutter.
const TIMELINE_MINIMAP_TRAILING_SPACE = 84;

function useTimelineGutter(
  scrollElementRef: RefObject<HTMLDivElement | null> | undefined,
  timelineElement: HTMLDivElement | null,
  enabled: boolean,
  conversationId: string,
): TimelineGutter {
  const [gutter, setGutter] = useState<TimelineGutter>(EMPTY_TIMELINE_GUTTER);
  useLayoutEffect(() => {
    if (!enabled) {
      setGutter(EMPTY_TIMELINE_GUTTER);
      return;
    }
    const scrollElement = scrollElementRef?.current
      ?? timelineElement?.closest<HTMLDivElement>(".message-scroll")
      ?? null;
    if (!scrollElement || !timelineElement) return;
    const measure = (): void => {
      const scrollBounds = scrollElement.getBoundingClientRect();
      const timelineBounds = timelineElement.getBoundingClientRect();
      const visibleTurn = timelineElement.querySelector<HTMLElement>(".response-turn");
      const rowLeft = visibleTurn?.getBoundingClientRect().left
        ?? timelineBounds.left + Math.max(0, (timelineElement.clientWidth - Math.min(760, timelineElement.clientWidth)) / 2);
      const available = Math.max(0, Math.round(rowLeft - scrollBounds.left));
      const minimapLeft = Math.round(
        scrollBounds.left
          + Math.max(
            6,
            available - TIMELINE_MINIMAP_TRAILING_SPACE,
          )
          - timelineBounds.left,
      );
      setGutter((current) =>
        current.available === available && current.minimapLeft === minimapLeft
          ? current
          : { available, minimapLeft });
    };
    measure();
    const frame = window.requestAnimationFrame(measure);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(scrollElement);
    observer.observe(timelineElement);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [conversationId, enabled, scrollElementRef, timelineElement]);
  return gutter;
}

const EMPTY_SUBAGENTS: SubagentTrace[] = [];

function ResponseTimelineView(props: ResponseTimelineProps): React.JSX.Element {
  const onReaderNavigationIntent = props.onReaderNavigationIntent;
  const projectedTurns = useMemo(() => applyTerminalTurnProjections(
    props.turns,
    props.terminalProjections ?? {},
    props.latestTurnSummary?.turn ?? null,
  ), [props.latestTurnSummary?.turn, props.terminalProjections, props.turns]);
  const projectedProps = useMemo<ResponseTimelineProps>(() =>
    projectedTurns === props.turns
      ? props
      : { ...props, turns: projectedTurns },
  [projectedTurns, props]);
  const previousTimeline = useRef<ResponseTimelineItem[]>([]);
  const previousBuild = useRef<{
    input: BuildResponseTimelineInput;
    timeline: ResponseTimelineItem[];
  } | null>(null);
  const renderWeightCache = useRef(
    new WeakMap<ResponseTimelineItem, number>(),
  );
  const rowEstimateCache = useRef(
    new WeakMap<ResponseTimelineItem, Map<string, number>>(),
  );
  const pendingLayoutAnchor = useRef<TimelineLayoutAnchor | null>(null);
  const captureLayoutAnchorRef = useRef<() => void>(() => undefined);
  const restoreLayoutAnchorRef = useRef<(keepMeasurements?: boolean) => void>(() => undefined);
  const captureLayoutAnchorBeforeChange = useCallback(() => {
    captureLayoutAnchorRef.current();
    // Keep scale restoration independent from the observer/state race. The
    // event is synchronous and arrives before Chromium applies new metrics.
    window.requestAnimationFrame(() => restoreLayoutAnchorRef.current());
  }, []);
  const builtTimeline = useMemo(() => {
    const input: BuildResponseTimelineInput = {
      turns: projectedTurns,
      messages: props.messages,
      activities: props.activities,
      reasonings: props.reasonings,
      plans: props.plans,
      approvals: props.approvals,
      inputRequests: props.inputRequests,
      checkpoints: props.checkpoints,
      gitArtifacts: props.gitArtifacts,
      watcherWakes: props.watcherWakes,
    };
    const previous = previousBuild.current;
    const activityOnly = previous !== null
      && previous.input.turns === input.turns
      && previous.input.messages === input.messages
      && previous.input.reasonings === input.reasonings
      && previous.input.plans === input.plans
      && previous.input.approvals === input.approvals
      && previous.input.inputRequests === input.inputRequests
      && previous.input.checkpoints === input.checkpoints
      && previous.input.gitArtifacts === input.gitArtifacts
      && previous.input.watcherWakes === input.watcherWakes;
    const incremental = activityOnly
      ? updateResponseTimelineForActivityDelta(
          input,
          previous.input.activities,
          previous.timeline,
        )
      : null;
    const timeline = incremental ?? buildResponseTimeline(input);
    previousBuild.current = { input, timeline };
    return timeline;
  }, [
    props.activities,
    props.approvals,
    props.checkpoints,
    props.gitArtifacts,
    props.inputRequests,
    props.messages,
    props.plans,
    props.reasonings,
    props.watcherWakes,
    projectedTurns,
  ]);
  const timeline = useMemo(() => {
    const next = stabilizeResponseTimeline(builtTimeline, previousTimeline.current);
    previousTimeline.current = next;
    return next;
  }, [builtTimeline]);
  const turnAnchorIndex = useMemo(() => props.turnAnchorId
    ? timeline.findIndex((item) =>
        item.kind === "turn" && item.turn.id === props.turnAnchorId)
    : -1, [props.turnAnchorId, timeline]);
  const latestCompletion = useMemo(
    () => latestTurnCompletion(timeline),
    [timeline],
  );
  const ownerDetailCompletion = latestCompletion?.conversationId
      === props.conversationId
    ? latestCompletion
    : null;
  const latestShellTurn = props.latestTurnSummary?.conversationId
      === props.conversationId
    ? props.latestTurnSummary.turn
    : null;
  const latestShellSignal = latestShellTurn ? {
    turnId: latestShellTurn.id,
    runId: latestShellTurn.runId,
    isActive: !isAgentTurnTerminalStatus(latestShellTurn.status),
    answerId: null,
    timelineIndex: -1,
  } : null;
  // The shell is owner-scoped and updates before detail hydration. Prefer its
  // identity/lifecycle while taking answer geometry only from matching detail.
  const latestTurnSignal = latestShellSignal ?? ownerDetailCompletion;
  const hasLatestTurnSignal = latestTurnSignal !== null;
  const latestSignalTurnId = latestTurnSignal?.turnId ?? null;
  const latestSignalRunId = latestTurnSignal?.runId ?? null;
  const latestSignalIsActive = latestTurnSignal?.isActive ?? false;
  const matchingDetailCompletion = ownerDetailCompletion
    && latestTurnSignal
    && ownerDetailCompletion.turnId === latestTurnSignal.turnId
    && ownerDetailCompletion.runId === latestTurnSignal.runId
      ? ownerDetailCompletion
      : null;
  const finalAnswerId = matchingDetailCompletion?.answerId ?? null;
  const finalAnswerIndex = matchingDetailCompletion?.timelineIndex ?? -1;
  const finalAnswerIndexRef = useRef(finalAnswerIndex);
  finalAnswerIndexRef.current = finalAnswerIndex;
  const observedLatestTurnRef = useRef(initialFinalAnswerObservation(
    props.conversationId,
    latestTurnSignal,
    finalAnswerId,
  ));
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const previousComparableTurn = useMemo(() => {
    const result = new Map<string, { turnId: string; expired: boolean }>();
    const previousByWorktree = new Map<string, { turnId: string; expired: boolean }>();
    for (const item of timeline) {
      if (item.kind !== "turn") continue;
      const artifact = item.turn.gitArtifact;
      if (!artifact || artifact.status === "pending" || artifact.repositoryIdentity === null || artifact.worktreeIdentity === null || artifact.afterFingerprint === null) continue;
      const key = `${artifact.repositoryIdentity}\u0000${artifact.worktreeIdentity}`;
      const previous = previousByWorktree.get(key);
      if (previous) result.set(artifact.turnId, { turnId: previous.turnId, expired: previous.expired || Boolean(artifact.afterSnapshotExpired) });
      previousByWorktree.set(key, { turnId: artifact.turnId, expired: Boolean(artifact.afterSnapshotExpired) });
    }
    return result;
  }, [timeline]);
  const renderWeight = useMemo(() => timeline.reduce((total, item) => {
    const cached = renderWeightCache.current.get(item);
    if (cached !== undefined) return total + cached;
    const weight = estimateTimelineItemRenderWeight(item);
    renderWeightCache.current.set(item, weight);
    return total + weight;
  }, 0), [timeline]);
  const virtualized = shouldVirtualizeTimeline(timeline.length, renderWeight);
  const [rememberedLayout] = useState(() => ({
    conversationId: props.conversationId,
    layout: readTranscriptPosition(props.conversationId)?.layout ?? null,
  }));
  const estimateLayout = useTimelineEstimateLayout(
    props.timelineElementRef,
    props.conversationId,
    captureLayoutAnchorBeforeChange,
    rememberedLayout.layout?.estimateLayout,
  );
  const estimateKey = [
    estimateLayout.availableWidth,
    estimateLayout.interfaceScale,
    estimateLayout.responseDensity,
    props.autoCollapseWorkLog ? "collapsed" : "expanded",
    props.showThinking ? "thinking" : "hidden-thinking",
    props.showChangedFileSummaries ? "files" : "hidden-files",
  ].join(":");
  const getItemKey = useCallback(
    (index: number) => timelineRef.current[index]?.id ?? `missing-${index}`,
    [],
  );
  const subagentsByTurn = usePublishedTurnSubagents(props.subagents);
  const tasksByTurn = useTurnDelegatedTaskMap();
  const subagentFoldKey = useMemo(() => foldableSubagentTurnKey(subagentsByTurn, tasksByTurn), [subagentsByTurn, tasksByTurn]);
  const subagentFoldTurns = useMemo(() => new Set(subagentFoldKey.split("\n")), [subagentFoldKey]);
  const estimateSize = useCallback((index: number) => {
    const item = timeline[index];
    if (!item) return 280;
    const subagents = item.kind === "turn" ? subagentsByTurn.get(item.turn.id) : undefined;
    const foldExpanded = item.kind === "turn" && turnFoldOpen(item.turn.id, !props.autoCollapseWorkLog);
    const subagentsFold = item.kind === "turn" && subagentFoldTurns.has(item.turn.id);
    const itemKey = `${estimateKey}:${foldExpanded ? "fold-open" : "fold-closed"}:${subagentsFold ? "agents-fold" : "agents-apart"}`
      + `:${subagents ? subagentEstimateSignature(subagents) : "no-agents"}`
      + `:${delegatedTaskEstimateSignature(item.kind === "turn" ? tasksByTurn.get(item.turn.id) : undefined)}`;
    const cachedByLayout = rowEstimateCache.current.get(item);
    const cached = cachedByLayout?.get(itemKey);
    if (cached !== undefined) return cached;
    const artifact = item.kind === "turn" ? item.turn.gitArtifact : null;
    const estimate = estimateTimelineRowSize(item, {
      ...estimateLayout,
      workDetailsExpanded: !props.autoCollapseWorkLog,
      turnFoldExpanded: foldExpanded,
      settledSubagentsFoldable: subagentsFold,
      showThinking: props.showThinking,
      showChangedFiles: props.showChangedFileSummaries
        && artifact !== null
        && shouldShowTurnGitArtifactSummary(artifact),
      subagents,
    });
    const nextCache = cachedByLayout ?? new Map<string, number>();
    if (!nextCache.has(itemKey) && nextCache.size >= 12) {
      const oldestKey = nextCache.keys().next().value;
      if (oldestKey !== undefined) nextCache.delete(oldestKey);
    }
    nextCache.set(itemKey, estimate);
    rowEstimateCache.current.set(item, nextCache);
    return estimate;
  }, [
    props.autoCollapseWorkLog,
    props.showChangedFileSummaries,
    props.showThinking,
    estimateLayout,
    estimateKey,
    subagentsByTurn,
    subagentFoldTurns,
    tasksByTurn,
    timeline,
  ]);
  const rememberedLayoutApplied = useRef(false);
  const exactLayout = virtualized
    && !rememberedLayoutApplied.current
    && rememberedLayout.conversationId === props.conversationId
    && rememberedLayout.layout?.estimateKey === estimateKey
    ? rememberedLayout.layout
    : null;
  const exactLayoutRef = useRef(exactLayout);
  exactLayoutRef.current = exactLayout;
  const [virtualizer, measureVirtualRow] = useViewportSyncedVirtualizer({
    count: timeline.length,
    enabled: virtualized,
    getScrollElement: () => props.scrollElementRef?.current ?? null,
    getItemKey,
    estimateSize,
    overscan: 4,
    anchorTo: "end",
    followOnAppend: false,
    useAnimationFrameWithResizeObserver: true,
    initialMeasurementsCache: exactLayout?.measurements ?? NO_REMEMBERED_MEASUREMENTS,
    initialOffset: () => {
      const saved = readTranscriptPosition(props.conversationId);
      if (!saved || saved.wasFollowing) return Number.MAX_SAFE_INTEGER;
      return exactLayout?.scrollOffset ?? saved.scrollTop;
    },
  });
  const layoutToRemember = useRef({ conversationId: props.conversationId, estimateKey, estimateLayout, virtualized });
  layoutToRemember.current = { conversationId: props.conversationId, estimateKey, estimateLayout, virtualized };
  const mountedScrollElement = useRef<HTMLElement | null>(null);
  useEffect(() => { mountedScrollElement.current = props.scrollElementRef?.current ?? null; });
  useLayoutEffect(() => () => {
    const { conversationId, virtualized: measured, ...layout } = layoutToRemember.current;
    const scroll = mountedScrollElement.current;
    if (!measured || !scroll) return;
    rememberTranscriptLayout(conversationId, {
      ...layout,
      scrollOffset: scroll.scrollTop,
      measurements: virtualizer.takeSnapshot(),
    });
  }, [virtualizer]);
  const initiallyFollowedConversation = useRef<string | null>(null);
  useEffect(() => { initiallyFollowedConversation.current = null; }, [props.conversationId]);
  useEffect(() => {
    if (props.detailLoading || timeline.length === 0) return;
    if (initiallyFollowedConversation.current === props.conversationId) return;
    initiallyFollowedConversation.current = props.conversationId;
    const saved = readTranscriptPosition(props.conversationId);
    const scroll = props.scrollElementRef?.current;
    const exact = exactLayoutRef.current;
    rememberedLayoutApplied.current = true;
    if (saved && !saved.wasFollowing && scroll) {
      scroll.scrollTop = exact?.scrollOffset ?? saved.scrollTop;
      pendingLayoutAnchor.current = saved;
      restoreLayoutAnchorRef.current(exact !== null);
    } else if (virtualized) {
      virtualizer.scrollToIndex(timeline.length - 1, { align: "end", behavior: "auto" });
    }
  }, [
    props.conversationId,
    props.detailLoading,
    props.scrollElementRef,
    timeline.length,
    virtualized,
    virtualizer,
  ]);
  type ExpansionAnchor = {
    sequence: number;
    sourceTurnId: string;
    sourceHeight: number | null;
    rowId: string;
    viewportOffset: number;
  };
  const nextExpansionAnchorSequence = useRef(0);
  const pendingAnchors = useRef(new Map<string, ExpansionAnchor>());
  const activeAnchorRestorations = useRef(new Map<string, number>());
  const manuallyAdjustedRows = useRef(new Set<string>());
  const layoutAnchorActive = useRef(false);
  const turnAnchorActive = useRef(false);
  const finalAnswerAnchorOwner = useRef<string | null>(null);
  const finalAnswerAnchorSignalOwner = useRef<string | null>(null);
  const cancelFinalAnswerAnchorRef = useRef<(() => void) | null>(null);
  const cancelFinalAnswerAnchor = useCallback((): void => {
    const cancelAnchor = cancelFinalAnswerAnchorRef.current;
    cancelFinalAnswerAnchorRef.current = null;
    finalAnswerAnchorSignalOwner.current = null;
    cancelAnchor?.();
  }, []);
  const onTurnAnchorSettledRef = useRef(props.onTurnAnchorSettled);
  const followsLatestRef = useRef(props.followsLatest);
  const onTurnAnchorCancelledRef = useRef(props.onTurnAnchorCancelled);
  const onFinalAnswerAutoScroll = props.onFinalAnswerAutoScroll;
  onTurnAnchorSettledRef.current = props.onTurnAnchorSettled;
  followsLatestRef.current = props.followsLatest;
  onTurnAnchorCancelledRef.current = props.onTurnAnchorCancelled;
  const cancelLayoutAnchorRestoration = useRef<(() => void) | null>(null);
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) =>
    shouldAdjustTimelineScrollPosition({
      itemStart: item.start,
      itemSize: item.size,
      scrollOffset: instance.scrollOffset ?? 0,
      firstMeasurement: !instance.itemSizeCache.has(item.key),
      scrollDirection: instance.scrollDirection,
      manuallyAnchored: layoutAnchorActive.current
        || turnAnchorActive.current
        || finalAnswerAnchorOwner.current !== null
        || manuallyAdjustedRows.current.has(String(item.key)),
    });

  useLayoutEffect(() => () => {
    cancelFinalAnswerAnchor();
  }, [cancelFinalAnswerAnchor]);

  useLayoutEffect(() => {
    const activeOwner = finalAnswerAnchorOwner.current;
    const signalOwner = latestSignalTurnId !== null
        && latestSignalRunId !== null
      ? `${props.conversationId}\u0000${latestSignalTurnId}\u0000${latestSignalRunId}`
      : null;
    if (
      activeOwner !== null
      && (
        !props.autoScrollToFinalAnswer
        // Detail hydration can briefly remove the shell and answer after the
        // terminal transition. Keep the bounded anchor owner through that gap;
        // a concrete different shell identity remains authoritative and must
        // cancel before stale detail can position the prior answer.
        || (
          signalOwner !== null
          && finalAnswerAnchorSignalOwner.current !== signalOwner
        )
        || !activeOwner.startsWith(`${props.conversationId}\u0000`)
        || (
          finalAnswerId !== null
          && activeOwner !== `${props.conversationId}\u0000${finalAnswerId}`
        )
      )
    ) cancelFinalAnswerAnchor();
    const signal = hasLatestTurnSignal
        && latestSignalTurnId !== null
        && latestSignalRunId !== null
      ? {
          turnId: latestSignalTurnId,
          runId: latestSignalRunId,
          isActive: latestSignalIsActive,
        }
      : null;
    const transition = advanceFinalAnswerObservation({
      observed: observedLatestTurnRef.current,
      conversationId: props.conversationId,
      signal,
      // The accepted-turn anchor owns the viewport until it has positioned the
      // request. Do not consume a fast terminal edge while final-answer
      // navigation is still disabled by that pending owner.
      detailLoading: Boolean(props.detailLoading)
        || props.turnAnchorId === latestSignalTurnId,
      answerId: finalAnswerId,
    });
    observedLatestTurnRef.current = transition.observation;
    if (
      !transition.shouldAnchor
      || finalAnswerId === null
      || latestSignalTurnId === null
      || latestSignalRunId === null
      || !props.autoScrollToFinalAnswer
    ) return;

    const conversationId = props.conversationId;
    const answerId = finalAnswerId;
    const answerIndex = finalAnswerIndexRef.current;
    const scrollElement = props.scrollElementRef?.current;
    const root = props.timelineElementRef?.current;
    if (!scrollElement || !root || answerIndex < 0) return;

    cancelFinalAnswerAnchor();
    finalAnswerAnchorSignalOwner.current = signalOwner;
    let cancelAnchor: (() => void) | null = null;
    cancelAnchor = startFinalAnswerAnchor({
      conversationId,
      answerId,
      scrollElement,
      root,
      virtualized,
      getAnswerIndex: () => finalAnswerIndexRef.current,
      scrollToIndex: (index) => virtualizer.scrollToIndex(index, {
        align: "start",
        behavior: "auto",
      }),
      activeOwner: finalAnswerAnchorOwner,
      cancelLayoutAnchorRestoration: () => {
        cancelLayoutAnchorRestoration.current?.();
      },
      onEvent: (event) => {
        if (
          event.status !== "started"
          && cancelFinalAnswerAnchorRef.current === cancelAnchor
        ) {
          cancelFinalAnswerAnchorRef.current = null;
          finalAnswerAnchorSignalOwner.current = null;
        }
        onFinalAnswerAutoScroll?.(event);
      },
    });
    cancelFinalAnswerAnchorRef.current = cancelAnchor;
  }, [
    cancelFinalAnswerAnchor,
    finalAnswerId,
    hasLatestTurnSignal,
    latestSignalIsActive,
    latestSignalRunId,
    latestSignalTurnId,
    props.autoScrollToFinalAnswer,
    props.conversationId,
    props.detailLoading,
    onFinalAnswerAutoScroll,
    props.scrollElementRef,
    props.timelineElementRef,
    props.turnAnchorId,
    virtualized,
    virtualizer,
  ]);

  useEffect(() => {
    const turnId = props.turnAnchorId;
    if (!turnId) return;
    const anchorIndex = turnAnchorIndex;
    if (anchorIndex < 0) return;
    const scrollElement = props.scrollElementRef?.current;
    const root = props.timelineElementRef?.current;
    if (!scrollElement || !root) return;

    cancelLayoutAnchorRestoration.current?.();
    turnAnchorActive.current = true;
    let finished = false;
    let frame = 0;
    let attempts = 0;
    let stableFrames = 0;
    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;

    const removeIntentListeners = (): void => {
      scrollElement.removeEventListener("wheel", cancelForUserIntent);
      scrollElement.removeEventListener("touchstart", cancelForUserIntent);
      scrollElement.removeEventListener("pointerdown", cancelForUserIntent);
      scrollElement.removeEventListener("keydown", cancelForUserIntent);
    };
    const finish = (settled: boolean): void => {
      if (finished) return;
      finished = true;
      turnAnchorActive.current = false;
      window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      removeIntentListeners();
      if (settled) onTurnAnchorSettledRef.current?.(turnId);
      else onTurnAnchorCancelledRef.current?.(turnId);
    };
    const scheduleSettle = (): void => {
      if (finished || frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        settle();
      });
    };
    const settle = (): void => {
      if (finished) return;
      const row = findTurnElement(root, turnId);
      if (!row) {
        if (virtualized && attempts % 4 === 0) {
          virtualizer.scrollToIndex(anchorIndex, {
            align: "start",
            behavior: "auto",
          });
        }
        attempts += 1;
        if (attempts < 30) scheduleSettle();
        return;
      }
      const currentOffset = row.getBoundingClientRect().top
        - scrollElement.getBoundingClientRect().top;
      const delta = currentOffset - 8;
      const previousScrollTop = scrollElement.scrollTop;
      if (Math.abs(delta) >= 0.5) scrollElement.scrollTop += delta;
      const settledOffset = row.getBoundingClientRect().top
        - scrollElement.getBoundingClientRect().top;
      stableFrames = scrollAnchorSettled(settledOffset, 8)
        ? stableFrames + 1
        : 0;
      attempts += 1;
      if (stableFrames < 2) {
        const scrollMoved = Math.abs(scrollElement.scrollTop - previousScrollTop)
          >= 0.5;
        if (stableFrames > 0 || scrollMoved) scheduleSettle();
      } else {
        finish(true);
      }
    };
    function cancelForUserIntent(event: Event): void {
      if (
        event instanceof KeyboardEvent
        && !isTranscriptReaderNavigationKey(event.key)
      ) return;
      if (event instanceof PointerEvent && event.target !== scrollElement) return;
      finish(false);
    }

    scrollElement.addEventListener("wheel", cancelForUserIntent, { passive: true });
    scrollElement.addEventListener("touchstart", cancelForUserIntent, { passive: true });
    scrollElement.addEventListener("pointerdown", cancelForUserIntent);
    scrollElement.addEventListener("keydown", cancelForUserIntent);
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleSettle);
      resizeObserver.observe(root);
    }
    if (typeof MutationObserver !== "undefined") {
      mutationObserver = new MutationObserver(scheduleSettle);
      mutationObserver.observe(root, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
    if (virtualized) {
      virtualizer.scrollToIndex(anchorIndex, {
        align: "start",
        behavior: "auto",
      });
    }
    scheduleSettle();
    return () => {
      if (finished) return;
      finished = true;
      turnAnchorActive.current = false;
      window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      removeIntentListeners();
    };
  }, [
    props.scrollElementRef, props.timelineElementRef,
    props.turnAnchorId,
    turnAnchorIndex,
    virtualized,
    virtualizer,
  ]);
  captureLayoutAnchorRef.current = () => {
    if (pendingLayoutAnchor.current) {
      if (!cancelLayoutAnchorRestoration.current) return;
      cancelLayoutAnchorRestoration.current();
    }
    const scrollElement = props.scrollElementRef?.current;
    const root = props.timelineElementRef?.current;
    if (!scrollElement || !root) return;
    pendingLayoutAnchor.current = captureTranscriptPosition(root, scrollElement, props.followsLatest);
  };
  restoreLayoutAnchorRef.current = (keepMeasurements = false) => {
    const layoutAnchor = pendingLayoutAnchor.current;
    if (!layoutAnchor || cancelLayoutAnchorRestoration.current) return;
    const scrollElement = props.scrollElementRef?.current;
    const root = props.timelineElementRef?.current;
    if (!scrollElement || !root) {
      pendingLayoutAnchor.current = null;
      return;
    }
    const { rowId, viewportOffset, wasFollowing } = layoutAnchor;
    const anchorIndex = rowId === null
      ? -1
      : timeline.findIndex((item) => item.id === rowId);
    layoutAnchorActive.current = true;
    if (virtualized && !keepMeasurements) virtualizer.measure();

    let cancelled = false;
    let attempts = 0;
    let stableFrames = 0;
    let anchorRow: HTMLElement | null = null;
    const maximumSettleFrames = 30;
    const removeIntentListeners = (): void => {
      scrollElement.removeEventListener("wheel", cancelForUserIntent);
      scrollElement.removeEventListener("touchstart", cancelForUserIntent);
      scrollElement.removeEventListener("pointerdown", cancelForUserIntent);
      scrollElement.removeEventListener("keydown", cancelForUserIntent);
    };
    const finishRestoration = (): void => {
      if (cancelled) return;
      cancelled = true;
      if (pendingLayoutAnchor.current === layoutAnchor) {
        pendingLayoutAnchor.current = null;
      }
      layoutAnchorActive.current = false;
      cancelLayoutAnchorRestoration.current = null;
      removeIntentListeners();
    };
    const restore = (): void => {
      if (cancelled) return;
      if (wasFollowing) {
        scrollElement.scrollTo({ top: scrollElement.scrollHeight, behavior: "auto" });
        finishRestoration();
        return;
      }
      if (!anchorRow?.isConnected && rowId) anchorRow = findResponseRow(root, rowId);
      const row = anchorRow;
      if (!row) {
        if (virtualized && anchorIndex >= 0 && attempts % 4 === 0) {
          virtualizer.scrollToIndex(anchorIndex, { align: "start", behavior: "auto" });
        }
        attempts += 1;
        if (attempts < maximumSettleFrames) {
          window.requestAnimationFrame(restore);
        } else {
          finishRestoration();
        }
        return;
      }
      const currentOffset = row.getBoundingClientRect().top
        - scrollElement.getBoundingClientRect().top;
      const delta = currentOffset - viewportOffset;
      if (Math.abs(delta) >= 0.5) scrollElement.scrollTop += delta;
      stableFrames = scrollAnchorSettled(currentOffset, viewportOffset) ? stableFrames + 1 : 0;
      attempts += 1;
      if (attempts < maximumSettleFrames && stableFrames < 4) {
        window.requestAnimationFrame(restore);
      } else {
        finishRestoration();
      }
    };
    function cancelForUserIntent(): void {
      finishRestoration();
    }
    scrollElement.addEventListener("wheel", cancelForUserIntent, { passive: true });
    scrollElement.addEventListener("touchstart", cancelForUserIntent, { passive: true });
    scrollElement.addEventListener("pointerdown", cancelForUserIntent);
    scrollElement.addEventListener("keydown", cancelForUserIntent);
    cancelLayoutAnchorRestoration.current = finishRestoration;
    window.requestAnimationFrame(restore);
  };
  const previousEstimateLayout = useRef(estimateLayout);
  useLayoutEffect(() => {
    const previous = previousEstimateLayout.current;
    previousEstimateLayout.current = estimateLayout;
    if (
      !virtualized
      || (
        previous.availableWidth === estimateLayout.availableWidth
        && previous.interfaceScale === estimateLayout.interfaceScale
        && previous.responseDensity === estimateLayout.responseDensity
      )
    ) return;
    restoreLayoutAnchorRef.current();
  }, [
    estimateLayout,
    virtualized,
  ]);
  useLayoutEffect(() => () => {
    cancelLayoutAnchorRestoration.current?.();
    pendingLayoutAnchor.current = null;
  }, [props.conversationId]);
  useLayoutEffect(() => {
    if (!props.followsLatest) return;
    cancelLayoutAnchorRestoration.current?.();
    pendingLayoutAnchor.current = null;
  }, [props.followsLatest]);

  const rememberedFollowMode = useRef<{ conversationId: string; followsLatest?: boolean } | null>(null);
  useEffect(() => {
    if (props.detailLoading || timeline.length === 0) return;
    const scroll = props.scrollElementRef?.current;
    const root = props.timelineElementRef?.current;
    if (!scroll || !root) return;
    const rememberNow = (): void => {
      if (layoutAnchorActive.current || turnAnchorActive.current || props.turnAnchorId) return;
      const position = virtualized
        ? captureVirtualizedTranscriptPosition(root, scroll, virtualizer.getVirtualItems(), timelineRef.current, props.followsLatest)
        : captureTranscriptPosition(root, scroll, props.followsLatest);
      rememberTranscriptPosition(props.conversationId, position);
    };
    const coalesced = createCoalescedScrollRemember(rememberNow);
    const previous = rememberedFollowMode.current;
    rememberedFollowMode.current = { conversationId: props.conversationId, followsLatest: props.followsLatest };
    if (previous?.conversationId === props.conversationId && previous.followsLatest !== props.followsLatest) coalesced.flush();
    scroll.addEventListener("scroll", coalesced.schedule, { passive: true });
    return () => {
      scroll.removeEventListener("scroll", coalesced.schedule);
      coalesced.dispose();
    };
  }, [
    props.conversationId, props.detailLoading, props.followsLatest,
    props.scrollElementRef, props.timelineElementRef, props.turnAnchorId,
    timeline.length, virtualized, virtualizer,
  ]);

  const beginReaderTimelineNavigation = useCallback((): void => {
    cancelLayoutAnchorRestoration.current?.();
    pendingLayoutAnchor.current = null;
    cancelFinalAnswerAnchor();
    onReaderNavigationIntent?.();
  }, [cancelFinalAnswerAnchor, onReaderNavigationIntent]);

  const captureExpansionAnchor = useCallback((sourceTurnId: string): void => {
    const scrollElement = props.scrollElementRef?.current;
    if (followsLatestRef.current && scrollElement
      && shouldFollowTimeline(scrollElement.scrollTop, scrollElement.clientHeight, scrollElement.scrollHeight)) return;
    beginReaderTimelineNavigation();
    const root = props.timelineElementRef?.current;
    if (!scrollElement || !root) return;
    const viewport = scrollElement.getBoundingClientRect();
    const viewportTop = viewport.top;
    const rows = responseRows(root);
    const sourceIndex = rows.findIndex((row) => row.dataset.responseRowId === sourceTurnId);
    const rowsAfterSource = sourceIndex >= 0 ? rows.slice(sourceIndex + 1) : rows;
    const visible = (row: HTMLElement): boolean => {
      const bounds = row.getBoundingClientRect();
      return bounds.top < viewport.bottom - 8 && bounds.bottom > viewportTop + 8;
    };
    const source = sourceIndex >= 0 ? rows[sourceIndex] : undefined;
    // A tall source must retain the disclosure the reader just opened, even
    // when a following row is visible. Following that row evicts the control.
    // Otherwise preserve a visible following row, never an overscanned one.
    const anchor = source && visible(source) && source.getBoundingClientRect().height > viewport.height
      ? source
      : rowsAfterSource.find((row) => visible(row) && row.getBoundingClientRect().top >= viewportTop + 8)
      ?? rowsAfterSource.find(visible)
      ?? rows.find((row) => visible(row) && row.getBoundingClientRect().top >= viewportTop + 8)
      ?? rows.find(visible);
    if (!anchor?.dataset.responseRowId) return;
    const capturedAnchor: ExpansionAnchor = {
      sequence: nextExpansionAnchorSequence.current += 1,
      sourceTurnId,
      sourceHeight: source?.getBoundingClientRect().height ?? null,
      rowId: anchor.dataset.responseRowId,
      viewportOffset: anchor.getBoundingClientRect().top - viewportTop,
    };
    pendingAnchors.current.set(sourceTurnId, capturedAnchor);
    manuallyAdjustedRows.current.add(sourceTurnId);
  }, [beginReaderTimelineNavigation, props.scrollElementRef, props.timelineElementRef]);

  const restoreExpansionAnchor = useCallback((sourceTurnId: string): void => {
    const anchor = pendingAnchors.current.get(sourceTurnId);
    if (!anchor) return;
    if (activeAnchorRestorations.current.get(sourceTurnId) === anchor.sequence) return;
    const scrollElement = props.scrollElementRef?.current;
    const root = props.timelineElementRef?.current;
    if (!scrollElement || !root) return;
    activeAnchorRestorations.current.set(sourceTurnId, anchor.sequence);
    let sourceHeight = anchor.sourceHeight;
    const adjustToAnchor = (): number | null => {
      const rows = responseRows(root);
      const source = rows.find((element) => element.dataset.responseRowId === sourceTurnId);
      const row = rows
        .find((element) => element.dataset.responseRowId === anchor.rowId);
      if (!row) {
        if (source && sourceHeight !== null) {
          const currentSourceHeight = source.getBoundingClientRect().height;
          const sizeDelta = currentSourceHeight - sourceHeight;
          if (Math.abs(sizeDelta) >= 0.5) scrollElement.scrollTop += sizeDelta;
          sourceHeight = currentSourceHeight;
          return Math.abs(sizeDelta);
        }
        return null;
      }
      const currentOffset = row.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top;
      const delta = currentOffset - anchor.viewportOffset;
      if (Math.abs(delta) >= 0.5) scrollElement.scrollTop += delta;
      if (source) sourceHeight = source.getBoundingClientRect().height;
      return Math.abs(delta);
    };
    let stableFrames = 0;
    let sawAdjustment = false;
    const settle = (remainingFrames: number): void => {
      if (pendingAnchors.current.get(sourceTurnId) !== anchor) {
        if (activeAnchorRestorations.current.get(sourceTurnId) === anchor.sequence) {
          activeAnchorRestorations.current.delete(sourceTurnId);
        }
        return;
      }
      const adjustment = adjustToAnchor();
      if (adjustment !== null && adjustment >= 0.5) sawAdjustment = true;
      stableFrames = sawAdjustment && adjustment !== null && adjustment < 0.5
        ? stableFrames + 1
        : 0;
      if (remainingFrames > 0 && stableFrames < 2) {
        window.requestAnimationFrame(() => settle(remainingFrames - 1));
        return;
      }
      pendingAnchors.current.delete(sourceTurnId);
      activeAnchorRestorations.current.delete(sourceTurnId);
      manuallyAdjustedRows.current.delete(sourceTurnId);
    };
    settle(10);
  }, [props.scrollElementRef, props.timelineElementRef]);

  const virtualItems = virtualized ? virtualizer.getVirtualItems() : [];
  const activeIndex = virtualized
    ? virtualizer.range?.startIndex ?? virtualItems[0]?.index ?? 0
    : 0;
  const [virtualWindowElement, setVirtualWindowElement] = useState<HTMLDivElement | null>(null);
  const gutter = useTimelineGutter(
    props.scrollElementRef,
    virtualWindowElement,
    virtualized,
    props.conversationId,
  );
  const turnItems = useMemo(() => timeline.flatMap((item, timelineIndex) =>
    item.kind === "turn" ? [{ turn: item.turn, timelineIndex }] : []), [timeline]);
  const markers = useMemo<TimelineMarker[]>(() =>
    buildTimelineMinimapMarkers(turnItems.map(({ turn }) => turn)).map((marker) => ({
      ...marker,
      number: turnItems[marker.index]!.turn.index,
      timelineIndex: turnItems[marker.index]!.timelineIndex,
    })), [turnItems]);

  const cancelTimelineItemFocus = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => {
    cancelTimelineItemFocus.current?.();
    cancelTimelineItemFocus.current = null;
  }, [props.conversationId]);

  const focusTimelineItem = useCallback((
    index: number,
    target: TimelineJumpTarget,
  ): void => {
    if (timeline.length === 0) return;
    const boundedIndex = Math.max(0, Math.min(index, timeline.length - 1));
    const item = timeline[boundedIndex];
    if (!item) return;
    const align = target === "turn" ? "center" : "start";
    cancelTimelineItemFocus.current?.();
    cancelTimelineItemFocus.current = startTimelineItemFocus({
      root: props.timelineElementRef?.current ?? null,
      scrollElement: props.scrollElementRef?.current ?? null,
      index: boundedIndex,
      align,
      virtualized,
      resolveTarget: (root) => {
        const row = item.kind === "turn"
          ? findTurnElement(root, item.turn.id)
          : findResponseRow(root, item.id);
        if (!row) return null;
        const destination = typeof target === "object"
          ? resolveMessageSearchDestination(
              row,
              target.messageId,
              target.turnId,
              foldedCommentaryIds(item, target.turnId),
            )
          : target === "turn"
          ? row
          : row.querySelector<HTMLElement>(
              `[data-turn-jump-target="${target}"]`,
            ) ?? row;
        return destination ? { row, destination } : null;
      },
      scrollToIndex: (targetIndex, targetAlign) =>
        virtualizer.scrollToIndex(targetIndex, {
          align: targetAlign,
          behavior: "auto",
        }),
    });
  }, [
    props.scrollElementRef,
    props.timelineElementRef,
    timeline,
    virtualized,
    virtualizer,
  ]);

  const captureLayoutAnchor = useCallback(() => captureLayoutAnchorRef.current(), []);
  const restoreLayoutAnchor = useCallback(() => restoreLayoutAnchorRef.current(), []);
  useMessageSearchFocus(props, timeline, beginReaderTimelineNavigation, focusTimelineItem,
    virtualized ? undefined : captureLayoutAnchor, restoreLayoutAnchor);
  useAssistantCitationFocus(props, timeline, beginReaderTimelineNavigation, focusTimelineItem);

  const navigateTimelineFromKeyboard = useEffectEvent((
    event: KeyboardEvent,
    scrollElement: HTMLElement,
  ): void => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.matches("input, textarea, select")
      || target?.isContentEditable
    ) return;
    const current = virtualized
      ? virtualizer.getVirtualItemForOffset(scrollElement.scrollTop + 8)?.index ?? 0
      : currentPlainTimelineIndex(props.timelineElementRef?.current, scrollElement, timeline);
    const intent = resolveTimelineKeyboardIntent(event, current, timeline.length);
    if (!intent) return;
    event.preventDefault();
    beginReaderTimelineNavigation();
    focusTimelineItem(intent.index, intent.target);
  });

  useEffect(() => {
    const scrollElement = props.scrollElementRef?.current;
    if (!scrollElement) return;
    const onKeyDown = (event: KeyboardEvent): void => navigateTimelineFromKeyboard(event, scrollElement);
    scrollElement.addEventListener("keydown", onKeyDown);
    return () => scrollElement.removeEventListener("keydown", onKeyDown);
  }, [props.scrollElementRef]);

  const renderItem = (item: ResponseTimelineItem): React.JSX.Element => item.kind === "turn"
    ? (
      <TurnTimeline
        turn={item.turn}
        props={projectedProps}
        subagents={subagentsByTurn.get(item.turn.id) ?? EMPTY_SUBAGENTS}
        previousArtifactTurnId={previousComparableTurn.get(item.turn.id)?.turnId ?? null}
        previousArtifactCompareExpired={previousComparableTurn.get(item.turn.id)?.expired ?? false}
        onBeforeToggle={captureExpansionAnchor}
        onAfterToggle={restoreExpansionAnchor}
      />
    )
    : item.kind === "compaction" ? <ContextCompactionRow message={item.message} />
    : item.kind === "handoff" ? (
      <ProviderHandoffRow id={item.id} handoff={item.handoff} providerIdentityLabels={props.providerIdentityLabels} />
    ) : item.kind === "watcher-note" ? <WatcherNoteRow id={item.id} note={item.note} /> : (
      <CompatibilityTimeline
        key={props.conversationId}
        compatibility={item.compatibility}
        props={projectedProps}
      />
    );

  return (
    <>
      <AssistantCitationLayer conversationId={props.conversationId} scrollElementRef={props.scrollElementRef} />
      {shouldShowTimelineMinimap(timeline.length, gutter.available) && (
        <TimelineMinimap
          activeIndex={activeIndex}
          left={gutter.minimapLeft}
          markers={markers}
          onNavigationIntent={beginReaderTimelineNavigation}
          onNavigate={focusTimelineItem}
        />
      )}
      {virtualized
        ? (
          <div
            ref={setVirtualWindowElement}
            className="response-virtual-window"
            role="feed"
            aria-label={`${timeline.length} conversation turns`}
            data-timeline-side-gutter={gutter.available}
            style={{ height: `${virtualizer.getTotalSize()}px` }}
          >
            {virtualItems.map((virtualItem) => {
              const item = timeline[virtualItem.index];
              if (!item) return null;
              return (
                <article
                  className="response-virtual-item"
                  key={virtualItem.key}
                  data-index={virtualItem.index}
                  aria-posinset={virtualItem.index + 1}
                  aria-setsize={timeline.length}
                  aria-label={responseTimelineArticleLabel(item, props.providerIdentityLabels)}
                  ref={measureVirtualRow}
                  style={{ transform: `translateY(${virtualItem.start}px)` }}
                >
                  {renderItem(item)}
                </article>
              );
            })}
          </div>
        )
        : timeline.map((item) => <div className="response-static-item" key={item.id}>{renderItem(item)}</div>)}
      {props.compactingSince && <PendingContextCompaction since={props.compactingSince} trigger={props.compactingTrigger ?? "manual"} items={timeline} elapsed={<LiveElapsed startedAt={props.compactingSince} />} />}
    </>
  );
}

export const ResponseTimeline = memo(withTurnDelegatedTasks(ResponseTimelineView));
ResponseTimeline.displayName = "ResponseTimeline";
