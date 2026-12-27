import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Brain, ChevronDown, ChevronRight, Clock } from "lucide-react";
import { PlanDetail } from "./PlanDetail";
import { LiveElapsed } from "../LiveElapsed";
import { usePhaseLockedAnimations } from "../../hooks/usePhaseLockedAnimations";
import type { AgentActivity, AgentTurn } from "@shared/contracts";
import {
  buildTurnExecutionStream,
  formatElapsed,
  needsStaticFoldRow,
  workStatusLabel,
  workSummaryLabel,
  type ResponseTurn,
  type TurnExecutionStreamEntry,
} from "../../utils/responseTimeline";
import {
  isSettledExchangeEntry,
  withHtmlRenders,
  withLiveCommentary,
  type TurnWorkStreamEntry,
} from "../../utils/response-timeline/execution";
import { turnHeadlineFailure } from "../../utils/response-timeline/activity-summary";
import { layeredHtmlRenders } from "../../utils/response-timeline/model";
import { ContextCompactionActivityMarker } from "./ContextCompactionRow";
import { stabilizeTurnExecutionStream } from "./execution-stream";
import { HtmlRenderFrame } from "./html-render";
import { SubagentCallBlock } from "./SubagentCallBlock";
import { SecretRequestCard } from "./SecretRequestCard";
import { SentMessageRow } from "./SentMessageRow";
import {
  NO_DELEGATED_WORK,
  runningSubagentsAtTail,
  withDelegatedWork,
  type DelegatedWork,
} from "../../utils/response-timeline/subagentGroups";
import { SubagentGroupBlock } from "./SubagentGroup";
import {
  ReasoningSummary,
  useReadableThinkingLine,
  useReasoningSpan,
  type ReasoningSpan,
  type ThinkingLineView,
} from "./thinking";
import { FailureSummary } from "./FailureSummary";
import { TurnFoldRow, type TurnFoldControl } from "./TurnFold";
import { ActivityGroup, activityTitleConveysSeverity } from "./activity";
import { CommentaryRow, FollowUpRow, type MarkdownRoutingProps } from "./agentMessageRows";
import { useAnchoredDetailsToggle } from "./useAnchoredDetailsToggle";
import { lazySurface } from "../lazySurface";
import { failedNotice } from "../surfaceFailure";

const FailureDiagnostics = lazySurface(() => import("./failurePanel"), failedNotice("The error details"));

function ExecutionStream({
  entries,
  live = false,
  showTimes = false,
  label = "Agent work transcript",
  projectRoot,
  projectBaseRoot,
  projectId,
  conversationId,
  defaultCodeWrap,
  onOpenProjectFile,
  onPreviewMedia,
  onBeforeToggle,
  onAfterToggle,
}: MarkdownRoutingProps & {
  entries: TurnWorkStreamEntry[];
  live?: boolean;
  showTimes?: boolean;
  label?: string;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}): React.JSX.Element | null {
  if (entries.length === 0) return null;
  const lastIndex = entries.reduce((last, entry, index) => entry.kind === "subagent-group" ? last : index, -1);
  const waitingOn = live ? runningSubagentsAtTail(entries) : 0;
  const tailGroup = waitingOn > 0 ? entries.reduce((last, entry, index) => entry.kind === "subagent-group" ? index : last, -1) : -1;
  const markdown: MarkdownRoutingProps = { projectRoot, projectBaseRoot, projectId, conversationId, defaultCodeWrap, onOpenProjectFile, onPreviewMedia };
  return (
    <div className="turn-execution-stream" role="list" aria-label={label}>
      {entries.map((entry, index) => {
        if (entry.kind === "html-render") {
          return entry.message.htmlRender && (
            <div role="listitem" key={entry.id}>
              <HtmlRenderFrame
                key={entry.message.htmlRender.renderId}
                reference={entry.message.htmlRender}
              />
            </div>
          );
        }
        if (entry.kind === "secret-request") {
          return <div role="listitem" key={entry.id}><SecretRequestCard message={entry.message} /></div>;
        }
        if (entry.kind === "sent-message") {
          return <div role="listitem" key={entry.id}><SentMessageRow message={entry.message} {...markdown} showTime={showTimes} /></div>;
        }
        if (entry.kind === "subagent-call" || entry.kind === "subagent-group") {
          return (
            <div role="listitem" key={entry.id}>
              {entry.kind === "subagent-call"
                ? <SubagentCallBlock entry={entry} onBeforeToggle={onBeforeToggle} onAfterToggle={onAfterToggle} />
                : <SubagentGroupBlock entry={entry} waitingOn={index === tailGroup ? waitingOn : 0} onBeforeToggle={onBeforeToggle} onAfterToggle={onAfterToggle} />}
            </div>
          );
        }
        if (entry.kind === "commentary") {
          return (
            <div role="listitem" key={entry.id}>
              <CommentaryRow entry={entry} {...markdown} showTime={showTimes} />
            </div>
          );
        }
        if (entry.kind === "follow-up") {
          return (
            <div role="listitem" key={entry.id}>
              <FollowUpRow entry={entry} />
            </div>
          );
        }
        if (entry.kind === "compaction") {
          return (
            <div role="listitem" key={entry.id}>
              <ContextCompactionActivityMarker
                activities={entry.activities}
                elapsed={<LiveElapsed startedAt={entry.createdAt} />}
              />
            </div>
          );
        }
        return (
          <div role="listitem" key={entry.id}>
            <ActivityGroup
              entry={entry}
              settled={!live || index < lastIndex}
              onBeforeToggle={onBeforeToggle}
              onAfterToggle={onAfterToggle}
            />
          </div>
        );
      })}
    </div>
  );
}

export function shouldCollapseSuccessfulWorkOnSettlement(input: {
  wasActive: boolean;
  isActive: boolean;
  status: AgentTurn["status"];
  autoCollapse: boolean;
}): boolean {
  return input.autoCollapse
    && input.wasActive
    && !input.isActive
    && input.status === "completed";
}

function ThinkingSummary({
  live,
  line,
  span,
  count,
}: {
  live: boolean;
  line: ThinkingLineView;
  span: ReasoningSpan;
  count: string;
}): React.JSX.Element {
  const pulseRef = usePhaseLockedAnimations<HTMLSpanElement>(`${live}:${line.current?.offset}`);
  return (
    <>
      <span className="turn-thinking-pulse" ref={pulseRef}>
        <Brain size={14} className="turn-thinking-icon" aria-hidden="true" />
        <span className="turn-thinking-label" key={live ? "live" : "folded"}>
          {live
            ? "Thinking"
            : span.durationMs === null
              ? "Thought"
              : `Thought for ${formatElapsed(Math.max(1_000, span.durationMs))}`}
        </span>
        {live && (
          <small className="turn-thinking-elapsed">
            <span className="turn-thinking-separator" aria-hidden="true">·</span>
            {line.holding
              ? <span>{formatElapsed(span.durationMs ?? 0, true)}</span>
              : <LiveElapsed startedAt={span.startedAt} />}
          </small>
        )}
      </span>
      {live
        ? (
            <span className="turn-thinking-line" aria-hidden="true">
              {line.previous && (
                <span className="is-leaving" key={`previous:${line.previous.offset}`}>
                  {line.previous.text}
                </span>
              )}
              {line.current && (
                <span className="is-entering" key={`current:${line.current.offset}`}>
                  {line.current.text}
                </span>
              )}
            </span>
          )
        : count && <small>{count}</small>}
    </>
  );
}

function SettledWorkDetails({
  id,
  entries,
  turn,
  reasoningContent,
  includesReasoning,
  projectRoot,
  projectBaseRoot,
  projectId,
  conversationId,
  defaultCodeWrap,
  onOpenProjectFile,
  onPreviewMedia,
  onBeforeToggle,
  onAfterToggle,
}: MarkdownRoutingProps & {
  id?: string;
  entries: TurnWorkStreamEntry[];
  turn: ResponseTurn;
  reasoningContent: string;
  includesReasoning: boolean;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}): React.JSX.Element {
  return (
    <div className="turn-work-details" id={id}>
      <ExecutionStream
        entries={entries}
        projectRoot={projectRoot}
        projectBaseRoot={projectBaseRoot}
        projectId={projectId}
        conversationId={conversationId}
        defaultCodeWrap={defaultCodeWrap}
        onOpenProjectFile={onOpenProjectFile}
        onPreviewMedia={onPreviewMedia}
        onBeforeToggle={onBeforeToggle}
        onAfterToggle={onAfterToggle}
      />
      {includesReasoning && (
        <div className="turn-reasoning-detail">
          <span>Reasoning summary</span>
          <ReasoningSummary content={reasoningContent} />
        </div>
      )}
      {turn.plans.map((plan) => <PlanDetail key={`${plan.runId}:${plan.turnId ?? "legacy"}`} plan={plan} />)}
    </div>
  );
}

const NO_HELD_FOLLOW_UPS: string[] = [];

export function WorkLog({
  turn,
  autoCollapse,
  reasoningContent,
  reasoningStreaming,
  liveContent,
  liveContentStreaming,
  heldFollowUpIds = NO_HELD_FOLLOW_UPS,
  delegated = NO_DELEGATED_WORK,
  showThinking,
  projectRoot,
  projectBaseRoot,
  projectId,
  conversationId,
  defaultCodeWrap,
  onOpenProjectFile,
  onPreviewMedia,
  onBeforeToggle,
  onAfterToggle,
  fold = null,
}: MarkdownRoutingProps & {
  turn: ResponseTurn;
  autoCollapse: boolean;
  reasoningContent: string;
  reasoningStreaming: boolean;
  liveContent: string;
  liveContentStreaming: boolean;
  heldFollowUpIds?: string[];
  /** Delegated tasks, each placed where it started. */
  delegated?: DelegatedWork;
  showThinking: boolean;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
  fold?: TurnFoldControl | null;
  /** Kept mounted inside the fold's region, so it keeps its state, and hidden with it while the fold is closed. */
}): React.JSX.Element | null {
  const markdown: MarkdownRoutingProps = { projectRoot, projectBaseRoot, projectId, conversationId, defaultCodeWrap, onOpenProjectFile, onPreviewMedia };
  const [expanded, setExpanded] = useState(!autoCollapse);
  const [failureExpanded, setFailureExpanded] = useState(!autoCollapse);
  const workWasActive = useRef(turn.isActive);
  const anchorToggleHandlers = useAnchoredDetailsToggle(onBeforeToggle, onAfterToggle);
  const detailsId = `turn-work-details-${turn.id}`;
  useEffect(() => setExpanded(!autoCollapse), [autoCollapse]);
  useLayoutEffect(() => {
    const shouldCollapse = shouldCollapseSuccessfulWorkOnSettlement({
      wasActive: workWasActive.current,
      isActive: turn.isActive,
      status: turn.agentTurn.status,
      autoCollapse,
    });
    workWasActive.current = turn.isActive;
    if (shouldCollapse) setExpanded(false);
  }, [autoCollapse, turn.agentTurn.status, turn.isActive]);

  const includesReasoning = showThinking && Boolean(reasoningContent);
  const previousDurableStream = useRef<TurnExecutionStreamEntry[]>([]);
  const renderedStream = useMemo(() => {
    const next = stabilizeTurnExecutionStream(buildTurnExecutionStream(turn, {
      includeImportantActivities: turn.isActive,
      includeCompactions: turn.isActive,
    }), previousDurableStream.current);
    previousDurableStream.current = next;
    const layered = layeredHtmlRenders(turn);
    return withHtmlRenders(next, turn.htmlRenders.filter((message) => !layered.includes(message)));
  }, [turn]);
  const durableStream = useMemo(() => withDelegatedWork(renderedStream, delegated), [renderedStream, delegated]);
  // Transient text is the final visible execution entry unless follow-ups
  // were saved while it streamed; then it sits just above them. Inserting that
  // one row keeps settled commentary and activity-group identities stable
  // instead of sorting the complete workstream for every provider token. A
  // reconnect may retain the text while deliberately closing its live channel,
  // so only the current text channel gets live semantics and animation.
  const stream = useMemo<TurnWorkStreamEntry[]>(() => {
    if (!turn.isActive || !liveContent) return durableStream;
    return withLiveCommentary(durableStream, {
      kind: "commentary",
      id: `live-commentary:${turn.id}`,
      createdAt: turn.agentTurn.updatedAt,
      message: null,
      content: liveContent,
      streaming: liveContentStreaming,
    }, heldFollowUpIds);
  }, [
    durableStream,
    heldFollowUpIds,
    liveContent,
    liveContentStreaming,
    turn.agentTurn.updatedAt,
    turn.id,
    turn.isActive,
  ]);
  const supplementalCount = turn.plans.length
    + (includesReasoning ? 1 : 0);
  const planStepCount = turn.plans.reduce(
    (total, plan) => total + plan.steps.length,
    0,
  );
  const activeReasoning = includesReasoning && reasoningStreaming;
  const { attentionGroup, failureDiagnostics } = useMemo(() => {
    const diagnostics: AgentActivity[] = [];
    const pinned: AgentActivity[] = [];
    for (const activity of turn.importantActivities) {
      (activity.kind === "error" && activity.status === "failed"
        ? diagnostics
        : pinned).push(activity);
    }
    return {
      failureDiagnostics: diagnostics,
      attentionGroup: pinned.length > 0
        ? {
            kind: "activity-group" as const,
            id: `activity-group:attention:${turn.id}`,
            createdAt: pinned[0]!.createdAt,
            activities: pinned,
          }
        : null,
    };
  }, [turn.id, turn.importantActivities]);
  const thinkingLine = useReadableThinkingLine(reasoningContent, activeReasoning);
  const thinkingLive = activeReasoning || (includesReasoning && thinkingLine.holding);
  const reasoningSpan = useReasoningSpan(activeReasoning);
  const planCount = planStepCount > 0
    ? `${planStepCount} ${planStepCount === 1 ? "step" : "steps"}`
    : null;
  const activeTraceCount = includesReasoning ? planCount ?? "" : planCount ?? `${supplementalCount} update`;
  const traceDetails = supplementalCount > 0 && (
    <details
      className={includesReasoning ? "turn-thinking" : undefined}
      data-thinking-state={includesReasoning
        ? thinkingLive ? "live" : "folded"
        : undefined}
      data-thinking-hold={thinkingLive && !activeReasoning ? "" : undefined}
      data-agent-trace={activeReasoning
        ? "thinking"
        : includesReasoning
          ? "reasoning"
          : "plan"}
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary
        aria-expanded={expanded}
        aria-controls={detailsId}
        {...anchorToggleHandlers}
      >
        {includesReasoning
          ? (
              <ThinkingSummary
                live={thinkingLive}
                line={thinkingLine}
                span={reasoningSpan}
                count={activeTraceCount}
              />
            )
          : (
              <>
                <span>Plan</span>
                <small>{activeTraceCount}</small>
              </>
            )}
        <ChevronDown size={14} className="turn-work-chevron" aria-hidden="true" />
      </summary>
      <div className="turn-work-details" id={detailsId} hidden={!expanded}>
        {expanded && includesReasoning && (
          <div className="turn-reasoning-detail">
            <span>Reasoning summary</span>
            <ReasoningSummary
              content={reasoningContent}
              streaming={activeReasoning}
            />
          </div>
        )}
        {expanded && turn.plans.map((plan) => <PlanDetail key={`${plan.runId}:${plan.turnId ?? "legacy"}`} plan={plan} />)}
      </div>
    </details>
  );
  if (turn.isActive) {
    if (stream.length === 0 && supplementalCount === 0) return null;
    return (
      <div className="turn-work-log is-live">
        <ExecutionStream
          key="stream"
          entries={stream}
          live
          {...markdown}
          onBeforeToggle={onBeforeToggle}
          onAfterToggle={onAfterToggle}
        />
        {traceDetails}
      </div>
    );
  }

  const exchange = stream.filter(isSettledExchangeEntry);
  const workStream = exchange.length > 0
    ? stream.filter((entry) => !exchange.includes(entry))
    : stream;
  const status = turn.agentTurn.status === "failed" && turn.agentTurn.usageLimited
    ? "limited"
    : turn.agentTurn.status === "failed"
    ? "failed"
    : turn.agentTurn.status === "cancelled" || turn.agentTurn.status === "interrupted"
      ? "stopped"
      : "completed";
  const failureRow = status === "failed"
    || status === "limited"
    || failureDiagnostics.length > 0;
  const headlineFailure = turnHeadlineFailure(failureDiagnostics);
  if (fold) {
    const foldId = `turn-fold-${turn.id}`;
    const failureReason = headlineFailure && !activityTitleConveysSeverity(headlineFailure.title, "failure") ? headlineFailure.title : null;
    const failureTitle = headlineFailure ? failureReason ? "Failed" : headlineFailure.title : null;
    const staticFold = needsStaticFoldRow(turn, fold.visible);
    if (!fold.visible && !staticFold && !failureTitle && !attentionGroup && exchange.length === 0) return null;
    return (
      <div
        className="turn-work-log is-settled is-folded"
        data-settled-work-status={status}
        data-settled-work-visibility={fold.visible ? fold.open ? "expanded" : "collapsed" : "static"}
      >
        {fold.visible && <TurnFoldRow fold={fold} controlsId={foldId} />}
        {staticFold && (
          <div className="turn-fold-row" data-turn-fold-row="static">
            <span className="turn-fold-label">{fold.label}</span>
          </div>
        )}
        {fold.visible && (
          <div className="turn-work-log turn-fold-body" id={foldId} hidden={!fold.open}>
            {fold.open && (
              <>
                <ExecutionStream
                  key="work-stream"
                  entries={workStream}
                  showTimes={fold.showTimes}
                  {...markdown}
                  onBeforeToggle={onBeforeToggle}
                  onAfterToggle={onAfterToggle}
                />
                {traceDetails}
              </>
            )}
          </div>
        )}
        {failureTitle && (
          <details
            className="turn-fold-failure"
            open={failureExpanded}
            onToggle={(event) => setFailureExpanded(event.currentTarget.open)}
          >
            <summary
              className="turn-settled-summary"
              aria-expanded={failureExpanded}
              aria-controls={`${detailsId}-failure`}
              {...anchorToggleHandlers}
            >
              <FailureSummary title={failureTitle} reason={failureReason} />
            </summary>
            <div id={`${detailsId}-failure`} hidden={!failureExpanded}>
              {failureExpanded && failureDiagnostics.map((activity) => (
                <Suspense fallback={null} key={activity.id}>
                  <FailureDiagnostics turn={turn.agentTurn} activity={activity} />
                </Suspense>
              ))}
            </div>
          </details>
        )}
        {attentionGroup && (
          <ActivityGroup
            entry={attentionGroup}
            settled
            onBeforeToggle={onBeforeToggle}
            onAfterToggle={onAfterToggle}
          />
        )}
        <ExecutionStream
          key="stream"
          entries={exchange}
          label="Follow-up messages"
          {...markdown}
          onBeforeToggle={onBeforeToggle}
          onAfterToggle={onAfterToggle}
        />
      </div>
    );
  }
  const hasFoldableDetails = workStream.length > 0
    || supplementalCount > 0
    || failureDiagnostics.length > 0
    || (failureRow && attentionGroup !== null);
  const summaryContent = status === "failed"
    ? (
        <FailureSummary
          title={headlineFailure ? workStatusLabel(turn) : workSummaryLabel(turn)}
          reason={headlineFailure?.title ?? null}
          expandable={hasFoldableDetails}
        />
      )
    : (
        <>
          {status === "limited" && <Clock size={14} aria-hidden="true" />}
          <span>
            {headlineFailure
              ? `${workStatusLabel(turn)} · ${headlineFailure.title}`
              : workSummaryLabel(turn)}
          </span>
          {failureRow && hasFoldableDetails && <small>Details</small>}
          {hasFoldableDetails && <ChevronRight size={14} className="turn-work-chevron" aria-hidden="true" />}
        </>
      );

  return (
    <div
      className="turn-work-log is-settled"
      data-settled-work-status={status}
      data-settled-work-visibility={hasFoldableDetails
        ? expanded ? "expanded" : "collapsed"
        : "static"}
    >
      {hasFoldableDetails && (
        <details
          open={expanded}
          onToggle={(event) => setExpanded(event.currentTarget.open)}
        >
          <summary
            className="turn-settled-summary"
            aria-expanded={expanded}
            aria-controls={detailsId}
            {...anchorToggleHandlers}
          >
            {summaryContent}
          </summary>
          <div id={detailsId} hidden={!expanded}>
            {expanded && (
              <SettledWorkDetails
                entries={workStream}
                turn={turn}
                reasoningContent={reasoningContent}
                includesReasoning={includesReasoning}
                {...markdown}
                onBeforeToggle={onBeforeToggle}
                onAfterToggle={onAfterToggle}
              />
            )}
            {expanded && failureRow && attentionGroup && (
              <ActivityGroup
                entry={attentionGroup}
                settled
                revealLatestFailure
                onBeforeToggle={onBeforeToggle}
                onAfterToggle={onAfterToggle}
              />
            )}
            {expanded && failureDiagnostics.map((activity) => (
              <Suspense fallback={null} key={activity.id}>
                <FailureDiagnostics
                  turn={turn.agentTurn}
                  activity={activity}
                />
              </Suspense>
            ))}
          </div>
        </details>
      )}
      {!hasFoldableDetails && (
        <div className="turn-settled-summary" data-settled-work-summary="static">
          {summaryContent}
        </div>
      )}
      {!failureRow && attentionGroup && (
        <ActivityGroup
          entry={attentionGroup}
          settled
          onBeforeToggle={onBeforeToggle}
          onAfterToggle={onAfterToggle}
        />
      )}
      <ExecutionStream
        key="stream"
        entries={exchange}
        label="Follow-up messages"
        projectRoot={projectRoot}
        projectId={projectId}
        conversationId={conversationId}
        defaultCodeWrap={defaultCodeWrap}
        onOpenProjectFile={onOpenProjectFile}
        onBeforeToggle={onBeforeToggle}
        onAfterToggle={onAfterToggle}
      />
    </div>
  );
}
