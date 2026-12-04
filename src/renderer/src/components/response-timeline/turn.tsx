import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import clsx from "clsx";
import type { SubagentTrace } from "@shared/contracts";
import { activeWorkIdentityLabel } from "../../utils/finalAnswerIdentity";
import {
  subagentGroupFoldable,
  turnAgentStatus,
} from "../../utils/turnAgentStatus";
import {
  answerTailCommentary,
  shouldFoldSettledTurn,
  turnFoldLabel,
  turnHasFoldableWork,
  type ResponseTurn,
  type TurnExecutionStreamEntry,
} from "../../utils/responseTimeline";
import {
  liveSegmentContinuation,
  trackLiveTextFollowUps,
  type LiveTextFollowUps,
} from "../../utils/response-timeline/execution";
import { layeredHtmlRenders } from "../../utils/response-timeline/model";
import { CommentaryRow } from "./activity";
import {
  AgentExecutionLayer,
  FinalAnswerDocument,
  SupportingLedgerLayer,
  TurnSubagentActivities,
  UserRequestLayer,
} from "./layers";
import { HtmlRenderTurnScopeProvider, TurnHtmlRenders } from "./html-render";
import { SubagentCallContext } from "./subagentCallContext";
import { transcriptSubagentCallMemory } from "./subagentCallMemory";
import { SecretRequestContext } from "./secretRequestContext";
import {
  customAgentsById,
  partitionSubagentCalls,
  sameSubagentCallsForTurn,
} from "../../utils/response-timeline/subagentCalls";
import { turnCompletionAnnouncement } from "./metadata";
import { useTurnRolledBack } from "../orchestration/fork-surface";
import { useTurnDelegatedTasks } from "./subagent-trace-store";
import type { TurnFoldControl } from "./TurnFold";
import { setTurnFoldOpen, useTurnFoldOpen } from "./turn-fold-store";
import { UserRequestMeta } from "./UserRequestMeta";
import type { EditFromHereTarget } from "./EditFromHereAction";
import { editFromHereDisabledReason, retainedTurnBefore, useTurnEditSurface } from "./turnEditSurface";
import { isAgentTurnTerminalStatus } from "@shared/turn-lifecycle";
import type { ResponseTimelineProps } from "./types";

const TURN_SETTLEMENT_TRANSITION_MS = 200;
const NO_HELD_FOLLOW_UPS: string[] = [];
const NO_CUSTOM_AGENTS = customAgentsById(undefined);

type CommentaryEntry = Extract<TurnExecutionStreamEntry, { kind: "commentary" }>;

function TurnAnswerTail({
  entries,
  props,
}: {
  entries: CommentaryEntry[];
  props: ResponseTimelineProps;
}): React.JSX.Element | null {
  if (entries.length === 0) return null;
  return (
    <div className="turn-answer-tail" data-turn-layer="answer-tail">
      {entries.map((entry) => (
        <CommentaryRow
          key={entry.id}
          entry={entry}
          projectRoot={props.projectRoot}
          projectBaseRoot={props.projectBaseRoot}
          projectId={props.projectId}
          conversationId={props.conversationId}
          defaultCodeWrap={props.defaultCodeWrap}
          onOpenProjectFile={props.onOpenTurnFile}
          onPreviewMedia={props.onPreviewMedia}
        />
      ))}
    </div>
  );
}

const NO_SUBAGENTS: SubagentTrace[] = [];

function TurnTimelineComponent({
  turn,
  props,
  previousArtifactTurnId,
  previousArtifactCompareExpired = false,
  subagents,
  onBeforeToggle,
  onAfterToggle,
}: {
  turn: ResponseTurn;
  props: ResponseTimelineProps;
  previousArtifactTurnId: string | null;
  previousArtifactCompareExpired?: boolean;
  subagents?: SubagentTrace[];
  onBeforeToggle?: (turnId: string) => void;
  onAfterToggle?: (turnId: string) => void;
}): React.JSX.Element {
  const liveText = turn.isActive && !turn.terminalAssistantMessage
    ? props.streamingText
    : "";
  const continuedText = liveSegmentContinuation(turn, liveText);
  const continuesSegment = continuedText !== null;
  const liveTurn = useMemo(() => continuesSegment
    ? { ...turn, commentaryMessages: turn.commentaryMessages.slice(0, -1) }
    : turn, [continuesSegment, turn]);
  const streamedText = continuedText ?? liveText;
  const streamedTextLive = props.streamingChannel === "text";
  const tailCommentary = useMemo(() => answerTailCommentary(liveTurn), [liveTurn]);
  const layeredRenders = useMemo(() => ({ htmlRenders: layeredHtmlRenders(turn) }), [turn]);
  const railTurn = useMemo(() => tailCommentary?.length
    ? {
        ...liveTurn,
        commentaryMessages: liveTurn.commentaryMessages.filter((message) =>
          !tailCommentary.includes(message)),
      }
    : liveTurn, [liveTurn, tailCommentary]);
  const liveContent = tailCommentary ? "" : streamedText;
  const liveTextOpen = turn.isActive && Boolean(streamedText);
  const liveTextFollowUps = useRef<LiveTextFollowUps | null>(null);
  const heldFollowUpIds = useMemo(() => {
    liveTextFollowUps.current = liveTextOpen
      ? trackLiveTextFollowUps(liveTextFollowUps.current, liveTurn)
      : null;
    return liveTextFollowUps.current?.held ?? NO_HELD_FOLLOW_UPS;
  }, [liveTextOpen, liveTurn]);
  const tailEntries = useMemo<CommentaryEntry[]>(() => {
    if (!tailCommentary) return [];
    const saved = tailCommentary.map((message): CommentaryEntry => ({
      kind: "commentary",
      id: message.id,
      createdAt: message.createdAt,
      message,
      content: message.content,
      streaming: false,
      answer: true,
    }));
    return streamedText
      ? [...saved, {
          kind: "commentary",
          id: `live-commentary:${turn.id}`,
          createdAt: turn.agentTurn.updatedAt,
          message: null,
          content: streamedText,
          streaming: streamedTextLive,
          answer: true,
        }]
      : saved;
  }, [
    streamedText,
    streamedTextLive,
    tailCommentary,
    turn.agentTurn.updatedAt,
    turn.id,
  ]);
  const answerTailVisible = tailEntries.length > 0;
  const answerTailWasVisible = useRef(false);
  const reasoningContent = turn.isActive
    ? props.streamingReasoning || turn.reasoning?.content || ""
    : turn.reasoning?.content || "";
  const providerLabel = activeWorkIdentityLabel(
    turn.agentTurn.modelSelection,
    props.providerIdentityLabels,
  );
  const timerStart = turn.startedAt ?? turn.requestedAt;
  const omitted = props.omittedTurnIds?.includes(turn.id) ?? false;
  const wasActive = useRef(turn.isActive);
  const [completionAnnouncement, setCompletionAnnouncement] = useState("");
  const [settlingTransition, setSettlingTransition] = useState<{
    revealAnswer: boolean;
  } | null>(null);
  const isSettling = settlingTransition !== null;
  const isRevealingSettledAnswer = settlingTransition?.revealAnswer ?? false;
  const handleBeforeToggle = useCallback(
    () => onBeforeToggle?.(turn.id),
    [onBeforeToggle, turn.id],
  );
  const handleAfterToggle = useCallback(
    () => onAfterToggle?.(turn.id),
    [onAfterToggle, turn.id],
  );
  const callContext = useMemo(() => ({
    autoCollapse: props.autoCollapseWorkLog,
    projectRoot: props.projectRoot,
    projectBaseRoot: props.projectBaseRoot,
    projectId: props.projectId,
    conversationId: props.conversationId,
    defaultCodeWrap: props.defaultCodeWrap,
    onOpenProjectFile: props.onOpenTurnFile,
    onPreviewMedia: props.onPreviewMedia,
    onStopSubagent: props.onStopSubagent,
    onOpenSurface: props.onOpenSurface,
    memory: transcriptSubagentCallMemory,
  }), [
    props.autoCollapseWorkLog,
    props.conversationId,
    props.defaultCodeWrap,
    props.onOpenSurface,
    props.onOpenTurnFile,
    props.onPreviewMedia,
    props.onStopSubagent,
    props.projectBaseRoot,
    props.projectId,
    props.projectRoot,
  ]);
  const foldOpen = useTurnFoldOpen(turn.id, !props.autoCollapseWorkLog);
  const groupedSubagents = useMemo(
    () => partitionSubagentCalls(subagents ?? NO_SUBAGENTS, NO_CUSTOM_AGENTS, undefined, props.turns).remaining,
    [props.turns, subagents],
  );
  const delegatedTasks = useTurnDelegatedTasks(turn.id);
  const agentStatus = turnAgentStatus(groupedSubagents, delegatedTasks);
  const agentsLive = (agentStatus?.live ?? 0) + (agentStatus?.held ?? 0) > 0;
  const [agentsHeldOutside, setAgentsHeldOutside] = useState(agentsLive);
  if (agentsLive && !agentsHeldOutside) setAgentsHeldOutside(true);
  const agentsFoldable = !agentsHeldOutside && subagentGroupFoldable(agentStatus);
  const folds = shouldFoldSettledTurn(turn);
  const foldVisible = folds && (
    agentsFoldable || turnHasFoldableWork(turn, { showThinking: props.showThinking })
  );
  const fold = useMemo<TurnFoldControl | null>(() => folds
    ? {
        visible: foldVisible,
        open: foldOpen,
        status: turn.agentTurn.status,
        label: turnFoldLabel(turn),
        startedAt: turn.startedAt ?? turn.requestedAt,
        showTimes: props.showTimestamps,
        onToggle: () => {
          handleBeforeToggle();
          setTurnFoldOpen(turn.id, !foldOpen);
          window.requestAnimationFrame(handleAfterToggle);
        },
      }
    : null, [
    foldOpen,
    foldVisible,
    folds,
    handleAfterToggle,
    handleBeforeToggle,
    props.showTimestamps,
    turn,
  ]);

  const secretContext = useMemo(() => ({
    conversationId: props.conversationId,
    onCommand: props.onSecretRequestCommand,
  }), [props.conversationId, props.onSecretRequestCommand]);

  useLayoutEffect(() => {
    if (turn.isActive) answerTailWasVisible.current = answerTailVisible;
  }, [answerTailVisible, turn.isActive]);
  useLayoutEffect(() => {
    const announcement = turnCompletionAnnouncement(wasActive.current, turn, providerLabel);
    if (announcement) {
      setCompletionAnnouncement(announcement);
      setSettlingTransition({
        // Task 12 deliberately never renders a final document while active.
        // A terminal row already present in the settlement snapshot is still
        // newly visible and receives the restrained document reveal.
        revealAnswer: Boolean(turn.terminalAssistantMessage?.content)
          && !answerTailWasVisible.current,
      });
    } else if (
      settlingTransition
      && !settlingTransition.revealAnswer
      && !answerTailWasVisible.current
      && !turn.isActive
      && turn.terminalAssistantMessage?.content
    ) {
      // Keep a short persistence gap inside the same transition window without
      // promoting transient prose or restarting the completion timer.
      setSettlingTransition({ revealAnswer: true });
    }
    wasActive.current = turn.isActive;
  }, [
    providerLabel,
    settlingTransition,
    turn,
    turn.isActive,
  ]);
  useEffect(() => {
    if (!isSettling) return;
    const timer = window.setTimeout(
      () => setSettlingTransition(null),
      TURN_SETTLEMENT_TRANSITION_MS,
    );
    return () => window.clearTimeout(timer);
  }, [isSettling]);

  const rolledBack = useTurnRolledBack(turn.agentTurn.id);
  const editSurface = useTurnEditSurface();
  const latestTurn = props.turns.at(-1)?.id === turn.agentTurn.id;
  const editable = editSurface !== null && !turn.isActive && !turn.watcherWake
    && !turn.userMessage.delegatedCompletion && !turn.userMessage.duoComparison
    && isAgentTurnTerminalStatus(turn.agentTurn.status) && turn.userMessage.content.trim() !== "";
  const retainedTurnId = editable ? retainedTurnBefore(props.turns, turn.agentTurn.id, editSurface.rolledBack) : null;
  const editTarget = useMemo<EditFromHereTarget | null>(() => editable
    ? {
        retainedTurnId,
        messageId: turn.userMessage.id,
        prompt: turn.userMessage.content,
        attachments: turn.userMessage.attachments,
        turnIndex: turn.index,
        rolledBack: rolledBack || editSurface.rolledBack.has(turn.agentTurn.id),
        disabledReason: editFromHereDisabledReason(editSurface, retainedTurnId, props.checkpointRestoreDisabled),
      }
    : null, [editSurface, editable, props.checkpointRestoreDisabled, retainedTurnId, rolledBack, turn.agentTurn.id, turn.index, turn.userMessage.attachments, turn.userMessage.content, turn.userMessage.id]);
  return (
    <section
      className={clsx(
        "response-turn",
        turn.isActive && "is-active",
        isSettling && "is-settling",
        isRevealingSettledAnswer && "is-revealing-settled-answer",
        rolledBack && "is-rolled-back",
      )}
      aria-label={`Turn ${turn.index}`}
      data-completion-transition={isSettling ? "active-to-settled" : undefined}
      data-response-row-id={turn.id}
      data-turn-id={turn.id}
      data-latest-turn={latestTurn || undefined}
      data-turn-association={turn.agentTurn.association}
      data-turn-git-artifact-slot={turn.id}
      tabIndex={-1}
    >
      <UserRequestLayer
        turn={turn}
        props={props}
        onBeforeToggle={handleBeforeToggle}
        onAfterToggle={handleAfterToggle}
      />
      {!turn.watcherWake && !turn.userMessage.duoComparison && (
        <UserRequestMeta
          content={turn.userMessage.content}
          createdAt={turn.userMessage.createdAt}
          showTime={props.showTimestamps}
          edit={editTarget}
        />
      )}

      {omitted ? (
        <p className="response-turn-omitted" role="note">
          This turn is too large to display. Your history is saved.
        </p>
      ) : (
        <HtmlRenderTurnScopeProvider>
          <TurnSubagentActivities subagents={subagents ?? NO_SUBAGENTS}>
            <SubagentCallContext.Provider value={callContext}>
              <SecretRequestContext.Provider value={secretContext}>
                <AgentExecutionLayer
                  turn={railTurn}
                  props={props}
                  subagents={subagents ?? NO_SUBAGENTS}
                  delegatedTasks={delegatedTasks}
                  providerLabel={providerLabel}
                  reasoningContent={reasoningContent}
                  liveContent={liveContent}
                  heldFollowUpIds={heldFollowUpIds}
                  timerStart={timerStart}
                  completionAnnouncement={completionAnnouncement}
                  fold={fold}
                  agentsInFold={foldVisible && agentsFoldable}
                  onBeforeToggle={handleBeforeToggle}
                  onAfterToggle={handleAfterToggle}
                />
              </SecretRequestContext.Provider>
            </SubagentCallContext.Provider>

            <TurnHtmlRenders turn={layeredRenders} />

            <TurnAnswerTail entries={tailEntries} props={props} />

            <FinalAnswerDocument
              turn={turn}
              props={props}
            />

            <SupportingLedgerLayer
              turn={turn}
              props={props}
              previousArtifactTurnId={previousArtifactTurnId}
              previousArtifactCompareExpired={previousArtifactCompareExpired}
              durationShownAbove={foldVisible}
              onBeforeToggle={handleBeforeToggle}
              onAfterToggle={handleAfterToggle}
            />
          </TurnSubagentActivities>
        </HtmlRenderTurnScopeProvider>
      )}
    </section>
  );
}

export function sameTurnTimelineProps(
  previous: {
    turn: ResponseTurn;
    props: ResponseTimelineProps;
    previousArtifactTurnId: string | null;
    previousArtifactCompareExpired?: boolean;
    subagents?: SubagentTrace[];
    onBeforeToggle?: (turnId: string) => void;
    onAfterToggle?: (turnId: string) => void;
  },
  next: {
    turn: ResponseTurn;
    props: ResponseTimelineProps;
    previousArtifactTurnId: string | null;
    previousArtifactCompareExpired?: boolean;
    subagents?: SubagentTrace[];
    onBeforeToggle?: (turnId: string) => void;
    onAfterToggle?: (turnId: string) => void;
  },
): boolean {
  const left = previous.props;
  const right = next.props;
  return previous.turn === next.turn
    && previous.previousArtifactTurnId === next.previousArtifactTurnId
    && Boolean(previous.previousArtifactCompareExpired) === Boolean(next.previousArtifactCompareExpired)
    && sameSubagentCallsForTurn(previous.subagents, next.subagents, left.customAgents, right.customAgents)
    && previous.onBeforeToggle === next.onBeforeToggle
    && previous.onAfterToggle === next.onAfterToggle
    && left.providerIdentityLabels === right.providerIdentityLabels
    && left.projectRoot === right.projectRoot
    && left.projectBaseRoot === right.projectBaseRoot
    && left.projectId === right.projectId
    && left.conversationId === right.conversationId
    && left.showTimestamps === right.showTimestamps
    && left.showThinking === right.showThinking
    && left.defaultCodeWrap === right.defaultCodeWrap
    && left.autoCollapseWorkLog === right.autoCollapseWorkLog
    && left.showChangedFileSummaries === right.showChangedFileSummaries
    && left.checkpointRestoreDisabled === right.checkpointRestoreDisabled
    && left.onRespondToApproval === right.onRespondToApproval
    && left.onRespondToInput === right.onRespondToInput
    && left.onSecretRequestCommand === right.onSecretRequestCommand
    && left.onRevertCheckpoint === right.onRevertCheckpoint
    && left.onOpenTurnDiff === right.onOpenTurnDiff
    && left.onCompareTurnArtifacts === right.onCompareTurnArtifacts
    && left.onOpenTurnFile === right.onOpenTurnFile
    && left.onPreviewMedia === right.onPreviewMedia
    && left.onStop === right.onStop
    && left.onStopSubagent === right.onStopSubagent
    && left.onOpenSurface === right.onOpenSurface
    && left.onConversationContextCommand === right.onConversationContextCommand
    && left.turns === right.turns
    && left.contextPackets === right.contextPackets
    && left.omittedTurnIds === right.omittedTurnIds
    && (!next.turn.isActive || (
      left.streamingText === right.streamingText
      && left.streamingReasoning === right.streamingReasoning
      && left.streamingChannel === right.streamingChannel
    ));
}

export const TurnTimeline = memo(TurnTimelineComponent, sameTurnTimelineProps);
