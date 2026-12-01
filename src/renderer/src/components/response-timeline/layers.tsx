import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MessagesSquare, RotateCcw } from "lucide-react";
import { isOwnConversationContext } from "@shared/conversation-context";
import clsx from "clsx";
import { agentRunStateForTurn } from "@shared/run-state";
import { isAgentTurnTerminalStatus } from "@shared/turn-lifecycle";
import { useForkActionsAvailable, useTurnRolledBack } from "../orchestration/fork-surface";
import { revertsRolledBackTurn } from "../workspace-scene/createWorkspaceTurnActions";
import {
  CHECKPOINT_EXPIRED_DESCRIPTION,
  CHECKPOINT_EXPIRED_LABEL,
  TURN_CHECKPOINT_UNAVAILABLE_TITLE,
} from "@shared/turn-checkpoint";
import type { ChatMessage, SubagentTrace } from "@shared/contracts";
import { MessageOrigin } from "./MessageOrigin";
import { WatcherWakeRequest } from "./WatcherWakeRequest";
import { DelegatedCompletionCard } from "../orchestration/delegated-completion-card";
import { DuoComparisonRequest } from "./DuoComparisonRequest";
import { WATCHER_NOTE_TITLE } from "../../utils/watcherLinks";
import { formatFullDateTime, formatMessageTime } from "../../lib/format";
import { finalAnswerIdentityLabel } from "../../utils/finalAnswerIdentity";
import { sessionRecoveryDetail } from "../../utils/sessionRecovery";
import { markTestStreamingStage } from "../../utils/testStreamingTrace";
import { STOP_REPEAT_LATCH_MS } from "../../utils/composerPrimaryAction";
import {
  collapsedUserRequestPreview,
  shouldCollapseUserRequest,
} from "../../utils/userRequestPresentation";
import {
  activeAgentPresentation,
  buildTurnExecutionStream,
  isQuietSettledTurn,
  type ActiveAgentPhase,
  type ResponseTurn,
} from "../../utils/responseTimeline";
import { ApprovalCard, InputRequestCard } from "../AgentRequestCard";
import { messageContextMenu } from "./messageContextMenu";
import { useTaskCreator } from "../tasks/taskCreation";
import { ResponseMarkdown } from "../ResponseMarkdown";
import { AssistantCitationSource } from "../citations/AssistantCitationSource";
import { UserMessageText, userMessageSegments } from "../citations/UserMessageText";
import { TooltipButton } from "../TooltipButton";
import { ContextCompactionIcon } from "../ContextCompactionIcon";
import { AgentPixelGrid } from "../AgentPixelGrid";
import { WorkingOrb } from "../working-indicator/WorkingOrb";
import { useWorkingIndicator } from "../working-indicator/WorkingIndicatorContext";
import {
  orbMotionForPhase,
  resolveOrbMotion,
  usesOrbs,
  workingOrbSyncKey,
} from "../working-indicator/orbMotion";
import { usePublishLiveAgentPhase } from "../working-indicator/liveAgentPhases";
import { MessageAgentCall } from "./MessageAgentCall";
import { SubagentCallList } from "./SubagentCallBlock";
import { SecretRequestList } from "./SecretRequestCard";
import { customAgentsById, partitionSubagentCalls } from "../../utils/response-timeline/subagentCalls";
import type { DelegatedWork } from "../../utils/response-timeline/subagentGroups";
import type { TurnDelegatedTask } from "../../utils/turnAgentStatus";
import { SubagentGroup } from "./SubagentGroup";
import { ObservedAgentsDetails } from "../orchestration/observed-agents-details";
import { UnlinkedSubagentRows } from "./SubagentActivityRow";
import {
  createSubagentActivityStore,
  SubagentActivityContext,
} from "./subagentActivityContext";
import { unlinkedSubagentTraces } from "../../utils/subagentTraceRows";
import { useFreshRequest } from "./useFreshRequest";
import { SentMessageAttachmentList } from "../SentMessageAttachmentList";
import {
  LiveElapsed,
  WorkLog,
} from "./activity";
import { ContextCompactionActivityMarker } from "./ContextCompactionRow";
import { ProviderSilenceNote } from "./ProviderSilenceNote";
import {
  ChangedFilesSummary,
  shouldShowChangedFilesSummary,
} from "./changedFiles";
import { TurnMetadata } from "./metadata";
import type { ResponseTimelineProps } from "./types";
import type { TurnFoldControl } from "./TurnFold";
import "./ConversationContextProvenance.css";
import { TooltipText } from "../TooltipText";

const SentContextPreview = lazy(async () => ({
  default: (await import("../composer/ComposerConversationContextCards")).ConversationContextPreviewCard,
}));

/** Lets each tool row of this turn find the delegated task it started. */
export function TurnSubagentActivities({
  subagents,
  children,
}: {
  subagents: readonly SubagentTrace[];
  children: React.ReactNode;
}): React.JSX.Element {
  const [store] = useState(() => createSubagentActivityStore(subagents));
  useLayoutEffect(() => store.publish(subagents), [store, subagents]);
  return <SubagentActivityContext.Provider value={store}>{children}</SubagentActivityContext.Provider>;
}

export function AgentPixelLoader({
  animated,
  phase,
  conversationId,
}: {
  animated: boolean;
  phase: ActiveAgentPhase;
  conversationId: string;
}): React.JSX.Element {
  const indicator = useWorkingIndicator();
  if (usesOrbs(indicator)) {
    const motion = resolveOrbMotion(indicator, orbMotionForPhase(phase));
    return (
      <WorkingOrb
        size={16}
        design={motion.design}
        pace={motion.pace}
        syncKey={workingOrbSyncKey(conversationId)}
      />
    );
  }
  if (phase === "compacting") return <ContextCompactionIcon />;
  return <AgentPixelGrid animated={animated} phase={phase} />;
}

export function UserRequestLayer({
  turn,
  props,
  onBeforeToggle,
  onAfterToggle,
}: {
  turn: ResponseTurn;
  props: ResponseTimelineProps;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}): React.JSX.Element {
  const taskCreator = useTaskCreator();
  const segments = useMemo(() => userMessageSegments(turn.userMessage.content), [turn.userMessage.content]);
  const isDocumentLike = segments.text.length + segments.citations.reduce((total, { text }) => total + text.length, 0) >= 280;
  const collapsible = shouldCollapseUserRequest(segments.text);
  const [expanded, setExpanded] = useState(false);
  const [openPacketId, setOpenPacketId] = useState<string | null>(null);
  const fresh = useFreshRequest(turn.userMessage.conversationId, turn.userMessage.content);
  const rolledBack = useTurnRolledBack(turn.agentTurn.id);
  const turnCheckpoint = turn.checkpoint && !revertsRolledBackTurn(turn.checkpoint, turn.agentTurn, rolledBack)
    ? turn.checkpoint
    : null;
  const collapsedText = collapsible && !expanded
    ? collapsedUserRequestPreview(segments.text)
    : undefined;
  const toggleExpanded = (): void => {
    onBeforeToggle?.();
    setExpanded((current) => !current);
    window.requestAnimationFrame(() => onAfterToggle?.());
  };
  const togglePacket = (packetId: string): void => {
    onBeforeToggle?.();
    setOpenPacketId((current) => current === packetId ? null : packetId);
    window.requestAnimationFrame(() => onAfterToggle?.());
  };
  const onContextCommand = props.onConversationContextCommand;
  const contextPackets = props.contextPackets?.filter(
    ({ consumedMessageId }) => consumedMessageId === turn.userMessage.id,
  ) ?? [];
  const sessionRecovery = turn.providerChanged ? null : sessionRecoveryDetail(turn.agentTurn);
  if (turn.watcherWake) return <WatcherWakeRequest turn={turn} onBeforeToggle={onBeforeToggle} onAfterToggle={onAfterToggle} />;
  if (turn.userMessage.delegatedCompletion) {
    return <DelegatedCompletionCard message={turn.userMessage} turnId={turn.id} onBeforeToggle={onBeforeToggle} onAfterToggle={onAfterToggle} />;
  }
  const watcherNote = turn.userMessage.role === "user" ? turn.userMessage.watcherNote : undefined;
  const checkpointExpired = Boolean(turnCheckpoint?.expiredAt);
  const revertDisabled = props.checkpointRestoreDisabled || checkpointExpired;
  const requestMeta = (turn.userMessage.privateConnectDeviceId || watcherNote || turnCheckpoint || turn.extraCheckpoints.length > 0 || turn.checkpointUnavailableReason !== null) && (
    <div className="message-meta">
      <MessageOrigin message={turn.userMessage} />
      {turnCheckpoint && (
        <TooltipButton
          className="message-revert"
          data-checkpoint-expired={checkpointExpired ? "true" : undefined}
          aria-label={checkpointExpired ? `Revert (${CHECKPOINT_EXPIRED_LABEL.toLowerCase()})` : undefined}
          tooltip={checkpointExpired
            ? CHECKPOINT_EXPIRED_DESCRIPTION
            : props.checkpointRestoreDisabled
              ? "Stop the active run before restoring a checkpoint"
              : "Restore the project to before this turn"}
          disabled={revertDisabled}
          onClick={() => {
            if (!checkpointExpired) props.onRevertCheckpoint(turnCheckpoint);
          }}
        >
          <RotateCcw size={14} aria-hidden="true" />
          {checkpointExpired ? CHECKPOINT_EXPIRED_LABEL : "Revert"}
        </TooltipButton>
      )}
      {turn.extraCheckpoints.map((checkpoint) => {
        const extraExpired = Boolean(checkpoint.expiredAt);
        return (
          <TooltipButton
            key={checkpoint.id}
            className="message-revert"
            data-checkpoint-expired={extraExpired ? "true" : undefined}
            aria-label={extraExpired ? `${checkpoint.label} (${CHECKPOINT_EXPIRED_LABEL.toLowerCase()})` : `Restore checkpoint: ${checkpoint.label}`}
            tooltip={extraExpired
              ? CHECKPOINT_EXPIRED_DESCRIPTION
              : props.checkpointRestoreDisabled
                ? "Stop the active run before restoring a checkpoint"
                : "Restore the project to this checkpoint"}
            disabled={props.checkpointRestoreDisabled || extraExpired}
            onClick={() => {
              if (!extraExpired) props.onRevertCheckpoint(checkpoint);
            }}
          >
            <RotateCcw size={14} aria-hidden="true" />
            {extraExpired ? CHECKPOINT_EXPIRED_LABEL : checkpoint.label}
          </TooltipButton>
        );
      })}
      {turn.checkpointUnavailableReason !== null && <TooltipText className="message-checkpoint-missing" tooltip={turn.checkpointUnavailableReason || TURN_CHECKPOINT_UNAVAILABLE_TITLE}>{TURN_CHECKPOINT_UNAVAILABLE_TITLE}{turn.checkpointUnavailableReason && <span className="visually-hidden">: {turn.checkpointUnavailableReason}</span>}</TooltipText>}
    </div>
  );
  const sessionRecoveryNotice = sessionRecovery && (
    <div className="sent-context" aria-label="Provider session">
      <span data-session-recovery="">
        <MessagesSquare size={14} aria-hidden="true" />
        <span>
          <strong>New provider session</strong>
          <small title={sessionRecovery}>{sessionRecovery}</small>
        </span>
      </span>
    </div>
  );
  if (turn.userMessage.duoComparison) return <DuoComparisonRequest turn={turn} brief={turn.userMessage.duoComparison} meta={requestMeta} footer={sessionRecoveryNotice} onBeforeToggle={onBeforeToggle} onAfterToggle={onAfterToggle} />;
  return (
    <article
      className={clsx("message is-user turn-user-request", isDocumentLike && "is-document-like")}
      aria-label={watcherNote ? WATCHER_NOTE_TITLE : "Your request"}
      data-request-layout={isDocumentLike ? "document" : "content"}
      data-turn-layer="user-request"
      data-fresh={fresh || undefined}
      data-turn-request-context={turn.id}
      data-turn-jump-target="request"
      data-message-search-id={turn.userMessage.id}
      tabIndex={-1}
      {...messageContextMenu(turn.userMessage, turn.userMessage.content, taskCreator)}
    >
      {requestMeta}
      {turn.userMessage.customAgentCall && <MessageAgentCall attribution={turn.userMessage.customAgentCall} />}
      <div
        className={clsx("message-body", collapsible && !expanded && "is-collapsed")}
        data-request-content={collapsible ? "collapsible" : "complete"}
      >
        <UserMessageText content={turn.userMessage.content} collapsedText={collapsedText} />
      </div>
      {collapsible && (
        <button
          type="button"
          className="turn-user-request-expand"
          aria-expanded={expanded}
          onClick={toggleExpanded}
        >
          {expanded ? "Show less" : "Show full message"}
        </button>
      )}
      <SentMessageAttachmentList
        attachments={turn.userMessage.attachments}
        label="Request attachments"
      />
      {sessionRecoveryNotice}
      {contextPackets.length > 0 && (
        <div className="sent-context" aria-label="Shared chat context">
          {contextPackets.map((packet) => {
            const own = isOwnConversationContext(packet);
            const count = `${packet.messageCount} ${packet.messageCount === 1 ? "message" : "messages"}${packet.droppedMessageCount > 0 ? ` · ${packet.droppedMessageCount} omitted` : ""}`;
            const receipt = (
              <>
                <MessagesSquare size={14} aria-hidden="true" />
                <span>
                  <strong>
                    {own ? "Earlier messages from this chat" : `Context from ${packet.sourceConversationTitle}`}
                  </strong>
                  <small>
                    {packet.sourceState === "deleted"
                      ? "Source deleted"
                      : own
                        ? count
                        : `${packet.sourceProjectName} · ${count}${packet.workspaceRelation === "different-workspace" ? " · different workspace" : ""}`}
                  </small>
                </span>
              </>
            );
            return onContextCommand ? (
              <button
                key={packet.id}
                type="button"
                data-source-state={packet.sourceState}
                aria-expanded={openPacketId === packet.id}
                onClick={() => togglePacket(packet.id)}
              >
                {receipt}
              </button>
            ) : (
              <span key={packet.id} data-source-state={packet.sourceState}>
                {receipt}
              </span>
            );
          })}
        </div>
      )}
      {onContextCommand && openPacketId && contextPackets.some(({ id }) => id === openPacketId) && (
        <Suspense fallback={null}>
          <SentContextPreview
            key={openPacketId}
            packetId={openPacketId}
            targetConversationId={props.conversationId}
            onCommand={onContextCommand}
            onDismiss={() => togglePacket(openPacketId)}
          />
        </Suspense>
      )}
    </article>
  );
}

export function AgentExecutionLayer({
  turn,
  props,
  subagents,
  delegatedTasks,
  providerLabel,
  reasoningContent,
  liveContent,
  heldFollowUpIds,
  timerStart,
  completionAnnouncement,
  fold,
  agentsInFold,
  onBeforeToggle,
  onAfterToggle,
}: {
  turn: ResponseTurn;
  props: ResponseTimelineProps;
  subagents: SubagentTrace[];
  delegatedTasks: readonly TurnDelegatedTask[];
  providerLabel: string;
  reasoningContent: string;
  liveContent: string;
  heldFollowUpIds: string[];
  timerStart: string;
  completionAnnouncement: string;
  fold: TurnFoldControl | null;
  agentsInFold: boolean;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}): React.JSX.Element {
  const runState = agentRunStateForTurn(turn.agentTurn);
  const stopping = runState === "cancelling";
  const shellTurn = props.latestTurnSummary?.conversationId === props.conversationId
    && props.latestTurnSummary.turn.id === turn.id
    ? props.latestTurnSummary.turn
    : null;
  const providerActivityAt = runState === "starting" || runState === "running"
    || runState === "delegated" || runState === "retrying"
    ? shellTurn?.providerActivityAt ?? null
    : null;
  const stopPressedAtRef = useRef(Number.NEGATIVE_INFINITY);
  const pressStop = (): void => {
    const pressedAt = Date.now();
    if (pressedAt - stopPressedAtRef.current < STOP_REPEAT_LATCH_MS) return;
    stopPressedAtRef.current = pressedAt;
    props.onStop();
  };
  const consolidatesSettledWork = isQuietSettledTurn(turn, fold?.visible ?? false);
  const settledCompactions = useMemo(
    () => turn.isActive
      ? []
      : buildTurnExecutionStream(turn, { includeCompactions: true })
        .flatMap((entry) => entry.kind === "compaction" ? [entry] : []),
    [turn],
  );
  const activePresentation = activeAgentPresentation({
    turn,
    providerLabel,
    streamingChannel: props.streamingChannel ?? null,
  });
  usePublishLiveAgentPhase(turn.isActive
    ? { conversationId: props.conversationId, turnId: turn.id, phase: activePresentation.phase }
    : null);
  const agentsById = useMemo(() => customAgentsById(props.customAgents), [props.customAgents]);
  const callAttribution = turn.userMessage.customAgentCall;
  const subagentCalls = useMemo(
    () => partitionSubagentCalls(subagents, agentsById, callAttribution, props.turns),
    [agentsById, callAttribution, props.turns, subagents],
  );
  const unlinkedSubagents = useMemo(() => unlinkedSubagentTraces(
    subagentCalls.remaining,
    new Set([...turn.activities, ...turn.importantActivities].map(({ id }) => id)),
  ), [subagentCalls.remaining, turn.activities, turn.importantActivities]);
  const groupInFold = agentsInFold && !turn.isActive && !consolidatesSettledWork;
  // Each task sits where it started in the work log. Only a quiet settled
  // turn, which draws no work log, keeps its tasks below the work instead.
  const delegated = useMemo<DelegatedWork>(() => ({
    calls: subagentCalls.entries,
    traces: subagentCalls.remaining,
    compact: unlinkedSubagents,
    tasks: delegatedTasks,
    foldable: groupInFold,
  }), [delegatedTasks, groupInFold, subagentCalls, unlinkedSubagents]);
  // Observed native children of the turn's subagents, once per turn: below the
  // work log, inside a settled fold's region when the agents fold with the work
  // (kept mounted there, so it keeps its state), or below a quiet settled turn.
  const observedDetails = subagents.length > 0
    ? (
      <ObservedAgentsDetails
        conversationId={props.conversationId}
        turnId={turn.id}
        turnIndex={turn.index}
        onBeforeToggle={onBeforeToggle}
        onAfterToggle={onAfterToggle}
      />
    )
    : null;
  const observedDetailsInFold = groupInFold && fold?.visible === true;
  const delegatedWork = (
    <>
      <UnlinkedSubagentRows
        traces={unlinkedSubagents}
        onBeforeToggle={onBeforeToggle}
        onAfterToggle={onAfterToggle}
      />
      <SubagentGroup
        conversationId={props.conversationId}
        turnId={turn.id}
        subagents={subagentCalls.remaining}
        tasks={delegatedTasks}
        onOpenSurface={props.onOpenSurface}
        onBeforeToggle={onBeforeToggle}
        onAfterToggle={onAfterToggle}
      />
      {observedDetails}
    </>
  );
  return (
    <section
      className={clsx(
        "agent-run-flow turn-agent-execution",
        consolidatesSettledWork && "is-quiet-settled",
      )}
      aria-label={`${providerLabel} activity`}
      data-turn-layer="agent-execution"
    >
      {turn.isActive ? (
        <div
          className="turn-execution-rail is-live"
          data-active-work-region=""
          data-active-work-state={runState}
          data-active-agent-phase={activePresentation.phase}
          data-work-identity-source="persisted-model-selection"
        >
          <header className="turn-working-state">
            <span className="turn-working-status" role="status" aria-live="polite" aria-atomic="true">
              <AgentPixelLoader
                animated={activePresentation.animated}
                phase={activePresentation.phase}
                conversationId={props.conversationId}
              />
              <span className="turn-working-copy">
                <strong className={activePresentation.detail ? "visually-hidden" : undefined}>
                  {activePresentation.label}
                </strong>
                {activePresentation.detail && (
                  <small className="turn-working-detail" aria-hidden="true">
                    {activePresentation.detail}
                  </small>
                )}
              </span>
            </span>
            <span className="turn-working-elapsed" aria-live="off">
              <span className="turn-working-separator" aria-hidden="true">·</span>
              <LiveElapsed
                startedAt={timerStart}
                excludedMs={turn.agentTurn.suspendedDurationMs}
              />
              {providerActivityAt && <ProviderSilenceNote activityAt={providerActivityAt} />}
            </span>
            <button
              type="button"
              className="turn-stop-action"
              aria-label={`Stop ${providerLabel} run`}
              aria-busy={stopping || undefined}
              onClick={pressStop}
            >
              <span>{stopping ? "Stopping" : "Stop"}</span>
            </button>
          </header>
          <WorkLog
            key="work-log"
            turn={turn}
            autoCollapse={props.autoCollapseWorkLog}
            reasoningContent={reasoningContent}
            reasoningStreaming={props.streamingChannel === "reasoning"}
            liveContent={liveContent}
            liveContentStreaming={props.streamingChannel === "text"}
            heldFollowUpIds={heldFollowUpIds}
            delegated={delegated}
            showThinking={props.showThinking}
            projectRoot={props.projectRoot}
            projectBaseRoot={props.projectBaseRoot}
            projectId={props.projectId}
            conversationId={props.conversationId}
            defaultCodeWrap={props.defaultCodeWrap}
            onOpenProjectFile={props.onOpenTurnFile}
            onPreviewMedia={props.onPreviewMedia}
            onBeforeToggle={onBeforeToggle}
            onAfterToggle={onAfterToggle}
          />
          {observedDetails}
        </div>
      ) : !consolidatesSettledWork ? (
        <div
          className="turn-execution-rail is-settled"
          data-turn-fold={fold?.visible ? fold.open ? "open" : "closed" : undefined}
        >
          <WorkLog
            key="work-log"
            turn={turn}
            autoCollapse={props.autoCollapseWorkLog}
            reasoningContent={reasoningContent}
            reasoningStreaming={false}
            liveContent=""
            liveContentStreaming={false}
            delegated={delegated}
            showThinking={props.showThinking}
            projectRoot={props.projectRoot}
            projectBaseRoot={props.projectBaseRoot}
            projectId={props.projectId}
            conversationId={props.conversationId}
            defaultCodeWrap={props.defaultCodeWrap}
            onOpenProjectFile={props.onOpenTurnFile}
            onPreviewMedia={props.onPreviewMedia}
            onBeforeToggle={onBeforeToggle}
            onAfterToggle={onAfterToggle}
            fold={fold}
            foldedDetails={observedDetailsInFold ? observedDetails : null}
          />
          {!observedDetailsInFold && observedDetails}
        </div>
      ) : null}
      {settledCompactions.map((entry) => (
        <ContextCompactionActivityMarker key={entry.id} activities={entry.activities} />
      ))}
      {!turn.isActive && consolidatesSettledWork && (
        <SubagentCallList entries={subagentCalls.entries} onBeforeToggle={onBeforeToggle} onAfterToggle={onAfterToggle} />
      )}
      {!turn.isActive && consolidatesSettledWork && <SecretRequestList messages={turn.secretRequests} />}
      {!turn.isActive && consolidatesSettledWork && delegatedWork}
      <span
        className="visually-hidden"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-turn-completion-announcement=""
      >
        {completionAnnouncement}
      </span>
      {turn.approvals.map((request) => <ApprovalCard key={request.id} request={request} onRespond={props.onRespondToApproval} />)}
      {turn.inputRequests.map((request) => <InputRequestCard key={request.id} request={request} onRespond={props.onRespondToInput} />)}
      {turn.systemMessages.map((message) => (
        <article
          className="message is-system turn-system-notice"
          aria-label="Agent system notice"
          data-turn-work-notice=""
          key={message.id}
        >
          {props.showTimestamps && (
            <div className="message-meta">
              <TooltipText tooltip={formatFullDateTime(message.createdAt)}><time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time></TooltipText>
            </div>
          )}
          <div className="message-body">{message.content}</div>
        </article>
      ))}
    </section>
  );
}

export interface FinalAnswerPresentation {
  content: string;
  terminalAnswer: ChatMessage;
}

export function resolveFinalAnswerPresentation(
  turn: Pick<ResponseTurn, "isActive" | "terminalAssistantMessage">,
): FinalAnswerPresentation | null {
  if (turn.isActive) return null;
  const terminalAnswer = turn.terminalAssistantMessage;
  if (!terminalAnswer?.content) return null;
  return {
    content: terminalAnswer.content,
    terminalAnswer,
  };
}

export function FinalAnswerDocument({
  turn,
  props,
}: {
  turn: ResponseTurn;
  props: ResponseTimelineProps;
}): React.JSX.Element | null {
  const presentation = resolveFinalAnswerPresentation(turn);
  const taskCreator = useTaskCreator();
  useLayoutEffect(() => {
    if (presentation?.content.includes("STREAM_PROVIDER_COMPLETE_")) {
      const sampleNumber = presentation.content.match(
        /STREAM_PROVIDER_COMPLETE_(\d+)_/u,
      )?.[1];
      if (sampleNumber) {
        markTestStreamingStage(`final-markdown-commit:${sampleNumber}`);
      }
    }
  }, [presentation?.content]);
  if (!presentation) return null;

  return (
    <article
      className="message is-assistant turn-final-answer-document is-final-answer"
      aria-label="Final assistant answer"
      data-answer-phase="persisted"
      data-terminal-answer-id={presentation.terminalAnswer.id}
      data-turn-jump-target="final"
      data-turn-layer="final-answer"
      tabIndex={-1}
      {...messageContextMenu(presentation.terminalAnswer, presentation.content, taskCreator)}
    >
      {turn.providerChanged && (
        <header
          className="final-answer-identity"
          aria-label="Historical answer identity"
          data-identity-source="persisted-model-selection"
        >
          <span data-final-answer-identity="historical-model-selection">
            {finalAnswerIdentityLabel(turn.agentTurn.modelSelection)}
          </span>
        </header>
      )}
      <AssistantCitationSource conversationId={presentation.terminalAnswer.conversationId} messageId={presentation.terminalAnswer.id}>
        <ResponseMarkdown
          content={presentation.content}
          projectRoot={props.projectRoot}
          projectBaseRoot={props.projectBaseRoot}
          projectId={props.projectId}
          conversationId={props.conversationId}
          defaultCodeWrap={props.defaultCodeWrap}
          onOpenProjectFile={props.onOpenTurnFile}
          onPreviewMedia={props.onPreviewMedia}
        />
      </AssistantCitationSource>
    </article>
  );
}

export function SupportingLedgerLayer({
  turn,
  props,
  previousArtifactTurnId,
  previousArtifactCompareExpired = false,
  durationShownAbove = false,
  onBeforeToggle,
  onAfterToggle,
}: {
  turn: ResponseTurn;
  props: ResponseTimelineProps;
  previousArtifactTurnId: string | null;
  previousArtifactCompareExpired?: boolean;
  durationShownAbove?: boolean;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}): React.JSX.Element | null {
  const canFork = useForkActionsAvailable();
  if (turn.isActive) {
    return props.showTimestamps
      ? (
          <section
            className="turn-supporting-ledger"
            aria-label="Supporting turn ledger"
            data-turn-layer="supporting-ledger"
          >
            <TurnMetadata turn={turn} terminalAnswer={null} showTimestamp />
          </section>
        )
      : null;
  }
  const showChangedFiles = props.showChangedFileSummaries
    && turn.gitArtifact !== null
    && shouldShowChangedFilesSummary(turn.gitArtifact);
  const showsFooter = turn.terminalAssistantMessage !== null || turn.agentTurn.status !== "completed"
    || canFork && isAgentTurnTerminalStatus(turn.agentTurn.status);
  if (!showsFooter && !showChangedFiles) return null;

  return (
    <section
      className="turn-supporting-ledger"
      aria-label="Supporting turn ledger"
      data-turn-layer="supporting-ledger"
    >
      {showsFooter && (
        <TurnMetadata
          turn={turn}
          terminalAnswer={turn.terminalAssistantMessage}
          showTimestamp={props.showTimestamps}
          durationShownAbove={durationShownAbove}
          onBeforeToggle={onBeforeToggle}
          onAfterToggle={onAfterToggle}
        />
      )}
      {showChangedFiles && turn.gitArtifact && (
        <ChangedFilesSummary
          artifact={turn.gitArtifact}
          previousTurnId={previousArtifactTurnId}
          previousCompareExpired={previousArtifactCompareExpired}
          props={props}
          onBeforeToggle={onBeforeToggle}
          onAfterToggle={onAfterToggle}
        />
      )}
    </section>
  );
}
