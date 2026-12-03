import { memo, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import clsx from "clsx";
import type { SubagentTrace } from "@shared/contracts";
import type { ProviderId } from "@shared/provider";
import type { DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { isListedAgentTrace } from "@shared/listed-agent-traces";
import { useDelegatedAgentOpenerContext, useNativeAgentOpenerContext } from "../orchestration/delegated-agent-opener";
import { delegatedAgentClickIntent, isDelegatedAgentAlternateKey } from "../orchestration/delegated-agent-open-target";
import type { DelegatedAgentOpenIntent, DelegatedAgentStatus } from "../orchestration/delegated-agents-contract";
import type { DelegatedAgentEntry } from "../orchestration/delegated-agents-model";
import { DelegatedAgentHoverCard } from "../orchestration/DelegatedAgentHoverCard";
import type { WorkspacePanelTab } from "../workspacePanelTypes";
import { requestBackgroundTaskReveal } from "../../utils/backgroundTaskReveal";
import { subagentReportedElapsedMs } from "../../utils/subagentDisclosure";
import { subagentModelLabel } from "../../utils/subagentTaskPresentation";
import { formatElapsed } from "../../utils/responseTimeline";
import {
  delegatedTaskRowDetail,
  delegatedTaskSpan,
  delegatedTaskStatusWord,
  delegatedTaskTone,
  sameDelegatedTasks,
  sameSubagentPanelTraces,
  subagentCountLabel,
  subagentGroupElapsedMs,
  subagentGroupSpan,
  subagentGroupWorking,
  subagentRowDetail,
  subagentRowName,
  subagentStatusWord,
  subagentTone,
  turnAgentStatus,
  turnAgentStatusText,
  type SubagentGroupSpan,
  type SubagentTone,
  type TurnDelegatedTask,
} from "../../utils/turnAgentStatus";
import { waitingOnSubagentsLabel, type SubagentGroupEntry } from "../../utils/response-timeline/subagentGroups";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { ProviderBrandIcon } from "../ProviderBrandIcon";
import { SubagentElapsed, subscribeLiveElapsed } from "../SubagentElapsed";
import { useLatestTurnSubagents } from "./subagent-trace-store";
import { UnlinkedSubagentRows } from "./SubagentActivityRow";
import { SubagentCallContext } from "./subagentCallContext";
import { setSubagentGroupOpen, useSubagentGroupOpen } from "./turn-fold-store";
import "../orchestration/delegated-agents.css";
import "./SubagentGroup.css";

const MAX_AVATARS = 3;
const HOVER_DELAY_MS = 200;
const NO_TASKS: readonly TurnDelegatedTask[] = [];

type DelegatedTaskOpener = (childConversationId: string, intent?: DelegatedAgentOpenIntent) => void;

type SubagentGroupRow =
  | { kind: "trace"; key: string; trace: SubagentTrace }
  | { kind: "task"; key: string; task: TurnDelegatedTask };

const TONE_STATUS: Record<SubagentTone, DelegatedAgentStatus> = {
  working: "running",
  waiting: "waiting",
  queued: "running",
  remote: "running",
  done: "completed",
  failed: "failed",
  review: "failed",
  stopped: "stopped",
};

function subagentGroupRows(traces: readonly SubagentTrace[], tasks: readonly TurnDelegatedTask[]): SubagentGroupRow[] {
  const rows: SubagentGroupRow[] = [];
  let next = 0;
  const tasksBefore = (time: number): void => {
    while (next < tasks.length && Date.parse(tasks[next]!.createdAt) < time) {
      const task = tasks[next]!;
      rows.push({ kind: "task", key: `task:${task.taskId}`, task });
      next += 1;
    }
  };
  for (const trace of traces) {
    tasksBefore(Date.parse(trace.createdAt));
    rows.push({ kind: "trace", key: `trace:${trace.id}`, trace });
  }
  for (const task of tasks.slice(next)) rows.push({ kind: "task", key: `task:${task.taskId}`, task });
  return rows;
}

function taskHoverEntry(task: TurnDelegatedTask): DelegatedAgentEntry {
  const waiting = task.status === "running" && task.needsAction ? task.needsAction.kind : null;
  return {
    childConversationId: task.childConversationId,
    title: task.title,
    providerId: task.route.providerId as ProviderId,
    modelLabel: task.route.modelId === "provider-default" ? null : task.route.modelId,
    status: TONE_STATUS[delegatedTaskTone(task)],
    createdAt: task.createdAt,
    startedAt: task.createdAt,
    completedAt: task.status === "running" ? null : task.finishedAt ?? task.updatedAt,
    taskId: task.taskId,
    workState: task.workState,
    archived: false,
    waitingFor: waiting === "approval" ? "approval" : waiting === "question" ? "input" : null,
    turnId: null,
    reasoningEffort: task.route.reasoningEffort ?? null,
    fast: false,
    branch: null,
    worktreePath: null,
  };
}

function traceHoverEntry(trace: SubagentTrace): DelegatedAgentEntry {
  return {
    childConversationId: trace.id,
    title: subagentRowName(trace),
    providerId: trace.providerId,
    modelLabel: subagentModelLabel(trace),
    status: TONE_STATUS[subagentTone(trace)],
    createdAt: trace.createdAt,
    startedAt: trace.createdAt,
    completedAt: trace.isLive ? null : trace.updatedAt,
    native: { ownerConversationId: trace.conversationId, traceId: trace.id, canStop: false, preview: trace.isLive ? null : subagentRowDetail(trace) },
    archived: false,
    waitingFor: null,
    turnId: null,
    reasoningEffort: null,
    fast: false,
    branch: null,
    worktreePath: null,
  };
}

function hoverTask(task: TurnDelegatedTask): DelegatedTaskSummary | undefined {
  return "delivery" in task ? task as DelegatedTaskSummary : undefined;
}

function focusFoldToggleAfterRemoval(turn: HTMLElement): void {
  queueMicrotask(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    if (!turn.isConnected) return;
    const toggle = turn.querySelector<HTMLElement>(".turn-fold-toggle");
    (toggle ?? turn).focus({ preventScroll: true });
  });
}

function keepFocusInTurnOnRemoval(node: HTMLElement | null): (() => void) | undefined {
  if (!node) return undefined;
  return () => {
    if (!node.contains(document.activeElement)) return;
    const turn = node.closest<HTMLElement>("[data-turn-id]");
    if (turn) focusFoldToggleAfterRemoval(turn);
  };
}

function SubagentAvatar({
  providerId,
  status,
}: {
  providerId: string;
  status?: { tone: SubagentTone; word: string };
}): React.JSX.Element {
  return (
    <span className="subagent-avatar" data-subagent-tone={status?.tone}>
      <ProviderBrandIcon providerId={providerId} size={14} decorative />
      {status && (
        <>
          <span className="subagent-avatar-dot" aria-hidden="true" />
          <span className="visually-hidden">{status.word}</span>
        </>
      )}
    </span>
  );
}

function SpanElapsed({
  span,
  className,
}: {
  span: SubagentGroupSpan | null;
  className: string;
}): React.JSX.Element | null {
  const textRef = useRef<HTMLSpanElement>(null);
  const documentVisible = useDocumentVisibility();
  const startedAt = span?.startedAt ?? null;
  const live = span !== null && span.endedAt === null;
  useEffect(() => {
    if (startedAt === null || !live || !documentVisible) return;
    return subscribeLiveElapsed(() => {
      if (textRef.current) {
        textRef.current.textContent = formatElapsed(
          subagentGroupElapsedMs({ startedAt, endedAt: null }, Date.now()),
        );
      }
    });
  }, [documentVisible, live, startedAt]);
  if (!span) return null;
  return (
    <span key={live ? "live" : "settled"} ref={textRef} className={className}>
      {formatElapsed(subagentGroupElapsedMs(span, Date.now()))}
    </span>
  );
}

function SubagentRowElapsed({ trace }: { trace: SubagentTrace }): React.JSX.Element | null {
  if (trace.isLive) return <SubagentElapsed trace={trace} />;
  const elapsed = subagentReportedElapsedMs(trace, Date.now());
  return elapsed === null ? null : <span className="subagent-elapsed">{formatElapsed(elapsed)}</span>;
}

interface RowHover {
  show: (key: string, entry: DelegatedAgentEntry, task: DelegatedTaskSummary | undefined, element: HTMLElement) => void;
  hide: (key: string) => void;
}

function useRowHover(): [RowHover, React.JSX.Element | null] {
  const id = useId();
  const timer = useRef<number | null>(null);
  const [shown, setShown] = useState<{ key: string; entry: DelegatedAgentEntry; task: DelegatedTaskSummary | undefined; element: HTMLElement } | null>(null);
  const clear = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => clear, [clear]);
  const hover = useMemo<RowHover>(() => ({
    show: (key, entry, task, element) => {
      clear();
      timer.current = window.setTimeout(() => {
        timer.current = null;
        if (element.isConnected) setShown({ key, entry, task, element });
      }, HOVER_DELAY_MS);
    },
    hide: (key) => {
      clear();
      setShown((current) => current?.key === key ? null : current);
    },
  }), [clear]);
  const card = shown && shown.element.isConnected
    ? <DelegatedAgentHoverCard id={`${id}-hover`} row={shown.entry} anchor={shown.element} task={shown.task} note={null} />
    : null;
  return [hover, card];
}

interface MemberRowProps {
  rowKey: string;
  providerId: string;
  title: string;
  tone: SubagentTone;
  word: string;
  detail: string | null;
  elapsed: React.ReactNode;
  label: string;
  hover: RowHover;
  hoverEntry: () => DelegatedAgentEntry;
  hoverTaskSummary?: DelegatedTaskSummary | undefined;
  open: ((intent: DelegatedAgentOpenIntent) => void) | null;
  alternate: boolean;
  origin?: "panel" | "background" | null;
}

function SubagentMemberRow({
  rowKey,
  providerId,
  title,
  tone,
  word,
  detail,
  elapsed,
  label,
  hover,
  hoverEntry,
  hoverTaskSummary,
  open,
  alternate,
  origin = null,
}: MemberRowProps): React.JSX.Element {
  const detailId = useId();
  const failed = tone === "failed" || tone === "review";
  const content = (
    <>
      <SubagentAvatar providerId={providerId} status={{ tone, word }} />
      <span className="subagent-group-agent-copy">
        <span className="subagent-group-agent-name">{title}</span>
        <span id={detailId} className="subagent-group-agent-detail" data-failed={failed || undefined}>{detail ?? word}</span>
      </span>
      {detail !== null && tone !== "done" && (
        <span className="subagent-group-agent-status" data-failed={failed || undefined}>{word}</span>
      )}
      {elapsed}
      {open && <ChevronRight size={14} className="subagent-group-agent-chevron" aria-hidden="true" />}
    </>
  );
  const hoverHandlers = {
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) => hover.show(rowKey, hoverEntry(), hoverTaskSummary, event.currentTarget),
    onPointerLeave: () => hover.hide(rowKey),
  };
  if (!open) {
    return (
      <div className="subagent-group-agent" data-subagent-tone={tone} data-subagent-member={rowKey} {...hoverHandlers}>
        {content}
      </div>
    );
  }
  return (
    <button
      ref={keepFocusInTurnOnRemoval}
      type="button"
      className="subagent-group-agent"
      data-subagent-tone={tone}
      data-subagent-member={rowKey}
      data-delegated-task={alternate ? "" : undefined}
      data-background-task-origin={origin === "background" ? "" : undefined}
      data-native-agent-origin={origin === "panel" ? "" : undefined}
      aria-label={label}
      aria-describedby={detailId}
      onClick={(event) => open(alternate ? delegatedAgentClickIntent(event) : "primary")}
      onMouseDown={alternate ? (event) => {
        if (event.button === 1) event.preventDefault();
      } : undefined}
      onAuxClick={alternate ? (event) => {
        if (event.button === 1) open("alternate");
      } : undefined}
      onKeyDown={alternate ? (event) => {
        if (!isDelegatedAgentAlternateKey(event)) return;
        event.preventDefault();
        open("alternate");
      } : undefined}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) hover.show(rowKey, hoverEntry(), hoverTaskSummary, event.currentTarget);
      }}
      onBlur={() => hover.hide(rowKey)}
      {...hoverHandlers}
    >
      {content}
    </button>
  );
}

type SubagentRowDestination = "panel" | "background";

function TraceRow({
  trace,
  hover,
  onOpen,
  destination,
}: {
  trace: SubagentTrace;
  hover: RowHover;
  onOpen?: ((trace: SubagentTrace) => void) | undefined;
  destination: SubagentRowDestination | null;
}): React.JSX.Element {
  const name = subagentRowName(trace);
  const word = subagentStatusWord(trace);
  return (
    <SubagentMemberRow
      rowKey={`trace:${trace.id}`}
      providerId={trace.providerId}
      title={name}
      tone={subagentTone(trace)}
      word={word}
      detail={subagentRowDetail(trace)}
      elapsed={<SubagentRowElapsed trace={trace} />}
      label={`Open ${name} in ${destination === "panel" ? "side panel" : "Background tasks"}, ${word}`}
      hover={hover}
      hoverEntry={() => traceHoverEntry(trace)}
      open={onOpen && destination ? () => onOpen(trace) : null}
      alternate={false}
      origin={destination}
    />
  );
}

function TaskRow({
  task,
  hover,
  onOpen,
}: {
  task: TurnDelegatedTask;
  hover: RowHover;
  onOpen: DelegatedTaskOpener | null;
}): React.JSX.Element {
  const word = delegatedTaskStatusWord(task);
  const span = useMemo(() => delegatedTaskSpan(task), [task]);
  return (
    <SubagentMemberRow
      rowKey={`task:${task.taskId}`}
      providerId={task.route.providerId}
      title={task.title}
      tone={delegatedTaskTone(task)}
      word={word}
      detail={delegatedTaskRowDetail(task)}
      elapsed={<SpanElapsed span={span} className="subagent-elapsed" />}
      label={`Open agent for ${task.title}, ${word}`}
      hover={hover}
      hoverEntry={() => taskHoverEntry(task)}
      hoverTaskSummary={hoverTask(task)}
      open={onOpen ? (intent) => onOpen(task.childConversationId, intent) : null}
      alternate
    />
  );
}

interface SubagentGroupProps {
  conversationId: string;
  turnId: string;
  /** Keeps the open choice for one of a turn's groups; defaults to the turn. */
  groupId?: string;
  subagents: readonly SubagentTrace[];
  tasks?: readonly TurnDelegatedTask[];
  /** How many running subagents the live turn is parked on, shown under the group. */
  waitingOn?: number;
  onOpenSurface?: (surface: WorkspacePanelTab) => void;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}

function SubagentGroupComponent({
  conversationId,
  turnId,
  groupId = turnId,
  subagents: renderedSubagents,
  tasks = NO_TASKS,
  waitingOn = 0,
  onOpenSurface,
  onBeforeToggle,
  onAfterToggle,
}: SubagentGroupProps): React.JSX.Element | null {
  const panelId = useId();
  const open = useSubagentGroupOpen(groupId);
  const subagents = useLatestTurnSubagents(turnId, renderedSubagents, open || renderedSubagents.length + tasks.length === 1);
  const openNativeAgent = useNativeAgentOpenerContext();
  const openDelegatedAgent = useDelegatedAgentOpenerContext();
  const [hover, hoverCard] = useRowHover();
  const rows = useMemo(() => subagentGroupRows(subagents, tasks), [subagents, tasks]);
  const span = useMemo(() => subagentGroupSpan(subagents, tasks), [subagents, tasks]);
  const status = turnAgentStatus(subagents, tasks);
  if (!status) return null;
  const destination = (trace: SubagentTrace): SubagentRowDestination | null =>
    openNativeAgent && isListedAgentTrace(trace) ? "panel" : onOpenSurface ? "background" : null;
  const openTrace = (trace: SubagentTrace): void => {
    if (destination(trace) === "panel" && openNativeAgent?.({ ownerConversationId: trace.conversationId, traceId: trace.id })) return;
    if (!onOpenSurface) return;
    requestBackgroundTaskReveal({ conversationId, turnId, traceId: trace.id });
    onOpenSurface("agents");
  };
  const renderRow = (row: SubagentGroupRow): React.JSX.Element => row.kind === "trace"
    ? <TraceRow trace={row.trace} hover={hover} onOpen={openTrace} destination={destination(row.trace)} />
    : <TaskRow task={row.task} hover={hover} onOpen={openDelegatedAgent} />;
  const waiting = waitingOn > 0 && (
    <p className="subagent-group-waiting" role="status">{waitingOnSubagentsLabel(waitingOn)}</p>
  );
  if (rows.length === 1) {
    return (
      <div
        ref={keepFocusInTurnOnRemoval}
        className="subagent-group is-single"
        data-subagent-group={subagentGroupWorking(status) > 0 ? "live" : "settled"}
      >
        {renderRow(rows[0]!)}
        {waiting}
        {hoverCard}
      </div>
    );
  }
  const count = subagentCountLabel(status);
  const statusText = turnAgentStatusText(status);
  const active = subagentGroupWorking(status) > 0;
  const tone = active ? "working" : status.failed + status.review > 0 ? "failed" : null;
  const hidden = rows.length - MAX_AVATARS;
  const toggle = (): void => {
    onBeforeToggle?.();
    setSubagentGroupOpen(groupId, !open);
    if (onAfterToggle) window.requestAnimationFrame(onAfterToggle);
  };
  return (
    <div
      ref={keepFocusInTurnOnRemoval}
      className={clsx("subagent-group", !active && "is-idle")}
      data-subagent-group={active ? "live" : "settled"}
    >
      <button
        type="button"
        className="subagent-group-row"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${count}, ${statusText}`}
        onClick={toggle}
      >
        <span className="subagent-group-avatars" aria-hidden="true">
          {rows.slice(0, MAX_AVATARS).map((row) => (
            <SubagentAvatar key={row.key} providerId={row.kind === "trace" ? row.trace.providerId : row.task.route.providerId} />
          ))}
          {hidden > 0 && <span className="subagent-avatar is-overflow">{`+${hidden}`}</span>}
        </span>
        <span className="subagent-group-copy">
          <span className="subagent-group-title">{count}</span>
          <span className="subagent-group-status" data-tone={tone ?? undefined}>{statusText}</span>
        </span>
        <SpanElapsed span={span} className="subagent-group-elapsed" />
        <ChevronDown size={14} className="subagent-group-chevron" aria-hidden="true" />
      </button>
      <div id={panelId} className="subagent-group-panel" hidden={!open}>
        {open && (
          <ul className="subagent-group-list" aria-label="Subagents">
            {rows.map((row) => <li key={row.key}>{renderRow(row)}</li>)}
          </ul>
        )}
      </div>
      {waiting}
      {hoverCard}
    </div>
  );
}

function sameSubagentGroupProps(previous: SubagentGroupProps, next: SubagentGroupProps): boolean {
  return previous.conversationId === next.conversationId
    && previous.turnId === next.turnId
    && previous.groupId === next.groupId
    && previous.waitingOn === next.waitingOn
    && previous.onOpenSurface === next.onOpenSurface
    && previous.onBeforeToggle === next.onBeforeToggle
    && previous.onAfterToggle === next.onAfterToggle
    && sameSubagentPanelTraces(previous.subagents, next.subagents)
    && sameDelegatedTasks(previous.tasks, next.tasks);
}

export const SubagentGroup = memo(SubagentGroupComponent, sameSubagentGroupProps);

interface SubagentGroupBlockProps {
  entry: SubagentGroupEntry;
  waitingOn?: number;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}

/** The delegated tasks a turn started at one point of its transcript, drawn in that place. */
export function SubagentGroupBlock({
  entry,
  waitingOn,
  onBeforeToggle,
  onAfterToggle,
}: SubagentGroupBlockProps): React.JSX.Element {
  const { conversationId, onOpenSurface } = useContext(SubagentCallContext);
  return (
    <div data-subagent-group-block={entry.id}>
      <UnlinkedSubagentRows traces={entry.compact} onBeforeToggle={onBeforeToggle} onAfterToggle={onAfterToggle} />
      <SubagentGroup
        conversationId={conversationId}
        turnId={entry.turnId}
        groupId={entry.id}
        subagents={entry.traces}
        tasks={entry.tasks}
        waitingOn={waitingOn}
        onOpenSurface={onOpenSurface}
        onBeforeToggle={onBeforeToggle}
        onAfterToggle={onAfterToggle}
      />
    </div>
  );
}
