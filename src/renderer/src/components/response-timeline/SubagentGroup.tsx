import { memo, useContext, useEffect, useId, useMemo, useRef } from "react";
import { ChevronRight } from "lucide-react";
import clsx from "clsx";
import type { SubagentTrace } from "@shared/contracts";
import { isListedAgentTrace } from "@shared/listed-agent-traces";
import { useDelegatedAgentOpenerContext, useNativeAgentOpenerContext } from "../orchestration/delegated-agent-opener";
import { delegatedAgentClickIntent, isDelegatedAgentAlternateKey } from "../orchestration/delegated-agent-open-target";
import type { DelegatedAgentOpenIntent } from "../orchestration/delegated-agents-contract";
import type { WorkspacePanelTab } from "../workspacePanelTypes";
import { requestBackgroundTaskReveal } from "../../utils/backgroundTaskReveal";
import { subagentReportedElapsedMs } from "../../utils/subagentDisclosure";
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
  subagentGroupSettledDone,
  subagentGroupSpan,
  subagentRowDetail,
  subagentRowName,
  subagentStatusWord,
  subagentTone,
  turnAgentStatus,
  turnAgentStatusParts,
  turnAgentStatusText,
  type SubagentGroupSpan,
  type SubagentTone,
  type TurnDelegatedTask,
} from "../../utils/turnAgentStatus";
import type { SubagentGroupEntry } from "../../utils/response-timeline/subagentGroups";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { ProviderBrandIcon } from "../ProviderBrandIcon";
import { SubagentElapsed, subscribeLiveElapsed } from "../SubagentElapsed";
import { useLatestTurnSubagents } from "./subagent-trace-store";
import { UnlinkedSubagentRows } from "./SubagentActivityRow";
import { SubagentCallContext } from "./subagentCallContext";
import { setSubagentGroupOpen, useSubagentGroupOpen } from "./turn-fold-store";
import "./SubagentGroup.css";

const MAX_AVATARS = 3;
const NO_TASKS: readonly TurnDelegatedTask[] = [];

type DelegatedTaskOpener = (childConversationId: string, intent?: DelegatedAgentOpenIntent) => void;

type SubagentGroupRow =
  | { kind: "trace"; key: string; trace: SubagentTrace }
  | { kind: "task"; key: string; task: TurnDelegatedTask };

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
      <ProviderBrandIcon providerId={providerId} size={16} decorative />
      {status && (
        <>
          <span className="subagent-avatar-dot" aria-hidden="true" />
          <span className="visually-hidden">{status.word}</span>
        </>
      )}
    </span>
  );
}

function SubagentGroupElapsed({
  traces,
  tasks,
}: {
  traces: readonly SubagentTrace[];
  tasks: readonly TurnDelegatedTask[];
}): React.JSX.Element | null {
  const span = useMemo(() => subagentGroupSpan(traces, tasks), [tasks, traces]);
  return <SpanElapsed span={span} className="subagent-group-elapsed" />;
}

function DelegatedTaskElapsed({ task }: { task: TurnDelegatedTask }): React.JSX.Element | null {
  const span = useMemo(() => delegatedTaskSpan(task), [task]);
  return <SpanElapsed span={span} className="subagent-elapsed" />;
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

type SubagentRowDestination = "panel" | "background";

function SubagentRow({
  trace,
  onOpen,
  destination,
}: {
  trace: SubagentTrace;
  onOpen?: ((trace: SubagentTrace) => void) | undefined;
  destination: SubagentRowDestination | null;
}): React.JSX.Element {
  const detailId = useId();
  const name = subagentRowName(trace);
  const detail = subagentRowDetail(trace);
  const content = (
    <>
      <SubagentAvatar providerId={trace.providerId} status={{ tone: subagentTone(trace), word: subagentStatusWord(trace) }} />
      <span className="subagent-group-agent-copy">
        <span className="subagent-group-agent-name">{name}</span>
        {detail && <span id={detailId} className="subagent-group-agent-detail">{detail}</span>}
      </span>
      <SubagentRowElapsed trace={trace} />
      {onOpen && destination && <ChevronRight size={14} className="subagent-group-agent-chevron" aria-hidden="true" />}
    </>
  );
  if (!onOpen || !destination) {
    return (
      <div className="subagent-group-agent" data-subagent-tone={subagentTone(trace)}>
        {content}
      </div>
    );
  }
  return (
    <button
      ref={keepFocusInTurnOnRemoval}
      type="button"
      className="subagent-group-agent"
      data-subagent-tone={subagentTone(trace)}
      aria-label={`Open ${name} in ${destination === "panel" ? "side panel" : "Background tasks"}, ${subagentStatusWord(trace)}`}
      aria-describedby={detail ? detailId : undefined}
      data-background-task-origin={destination === "background" ? "" : undefined}
      data-native-agent-origin={destination === "panel" ? "" : undefined}
      onClick={() => onOpen(trace)}
    >
      {content}
    </button>
  );
}

function DelegatedTaskRow({
  task,
  onOpen,
}: {
  task: TurnDelegatedTask;
  onOpen: DelegatedTaskOpener | null;
}): React.JSX.Element {
  const detailId = useId();
  const tone = delegatedTaskTone(task);
  const word = delegatedTaskStatusWord(task);
  const baseDetail = delegatedTaskRowDetail(task);
  const detail = task.status === "running" && task.workState === "waiting_for_children"
    ? [word, baseDetail].filter(Boolean).join(" · ")
    : baseDetail;
  const content = (
    <>
      <SubagentAvatar providerId={task.route.providerId} status={{ tone, word }} />
      <span className="subagent-group-agent-copy">
        <span className="subagent-group-agent-name">{task.title}</span>
        {detail && <span id={detailId} className="subagent-group-agent-detail">{detail}</span>}
      </span>
      <DelegatedTaskElapsed task={task} />
      {onOpen && <ChevronRight size={14} className="subagent-group-agent-chevron" aria-hidden="true" />}
    </>
  );
  if (!onOpen) {
    return (
      <div className="subagent-group-agent" data-subagent-tone={tone} data-delegated-task="">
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
      data-delegated-task=""
      aria-label={`Open agent for ${task.title}, ${word}`}
      aria-describedby={detail ? detailId : undefined}
      onClick={(event) => onOpen(task.childConversationId, delegatedAgentClickIntent(event))}
      onMouseDown={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
      onAuxClick={(event) => {
        if (event.button === 1) onOpen(task.childConversationId, "alternate");
      }}
      onKeyDown={(event) => {
        if (!isDelegatedAgentAlternateKey(event)) return;
        event.preventDefault();
        onOpen(task.childConversationId, "alternate");
      }}
    >
      {content}
    </button>
  );
}

interface SubagentGroupProps {
  conversationId: string;
  turnId: string;
  /** Keeps the open choice for one of a turn's groups; defaults to the turn. */
  groupId?: string;
  subagents: readonly SubagentTrace[];
  tasks?: readonly TurnDelegatedTask[];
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
  onOpenSurface,
  onBeforeToggle,
  onAfterToggle,
}: SubagentGroupProps): React.JSX.Element | null {
  const panelId = useId();
  const open = useSubagentGroupOpen(groupId);
  const subagents = useLatestTurnSubagents(turnId, renderedSubagents, open);
  const openNativeAgent = useNativeAgentOpenerContext();
  const openDelegatedAgent = useDelegatedAgentOpenerContext();
  const rows = useMemo(() => subagentGroupRows(subagents, tasks), [subagents, tasks]);
  const status = turnAgentStatus(subagents, tasks);
  if (!status) return null;
  const count = subagentCountLabel(status);
  const statusText = turnAgentStatusText(status);
  const hidden = status.total - MAX_AVATARS;
  const toggle = (): void => {
    onBeforeToggle?.();
    setSubagentGroupOpen(groupId, !open);
    if (onAfterToggle) window.requestAnimationFrame(onAfterToggle);
  };
  const destination = (trace: SubagentTrace): SubagentRowDestination | null =>
    openNativeAgent && isListedAgentTrace(trace) ? "panel" : onOpenSurface ? "background" : null;
  const openTrace = (trace: SubagentTrace): void => {
    if (destination(trace) === "panel" && openNativeAgent?.({ ownerConversationId: trace.conversationId, traceId: trace.id })) return;
    if (!onOpenSurface) return;
    requestBackgroundTaskReveal({ conversationId, turnId, traceId: trace.id });
    onOpenSurface("agents");
  };
  return (
    <div
      ref={keepFocusInTurnOnRemoval}
      className={clsx("subagent-group", subagentGroupSettledDone(status) && "is-idle")}
      data-subagent-group={status.live > 0 ? "live" : "settled"}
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
          <span className="subagent-group-status">
            {turnAgentStatusParts(status).map((part, index) => (
              <span key={part.tone} data-tone={part.tone}>
                {index > 0 && " · "}
                {part.text}
              </span>
            ))}
          </span>
        </span>
        <SubagentGroupElapsed traces={subagents} tasks={tasks} />
        <ChevronRight size={14} className="subagent-group-chevron" aria-hidden="true" />
      </button>
      <div id={panelId} className="subagent-group-panel" hidden={!open}>
        {open && (
          <ul className="subagent-group-list" aria-label="Subagents">
            {rows.map((row) => (
              <li key={row.key}>
                {row.kind === "trace"
                  ? <SubagentRow trace={row.trace} onOpen={openTrace} destination={destination(row.trace)} />
                  : <DelegatedTaskRow task={row.task} onOpen={openDelegatedAgent} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function sameSubagentGroupProps(previous: SubagentGroupProps, next: SubagentGroupProps): boolean {
  return previous.conversationId === next.conversationId
    && previous.turnId === next.turnId
    && previous.groupId === next.groupId
    && previous.onOpenSurface === next.onOpenSurface
    && previous.onBeforeToggle === next.onBeforeToggle
    && previous.onAfterToggle === next.onAfterToggle
    && sameSubagentPanelTraces(previous.subagents, next.subagents)
    && sameDelegatedTasks(previous.tasks, next.tasks);
}

export const SubagentGroup = memo(SubagentGroupComponent, sameSubagentGroupProps);

interface SubagentGroupBlockProps {
  entry: SubagentGroupEntry;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}

/** The delegated tasks a turn started at one point of its transcript, drawn in that place. */
export function SubagentGroupBlock({
  entry,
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
        onOpenSurface={onOpenSurface}
        onBeforeToggle={onBeforeToggle}
        onAfterToggle={onAfterToggle}
      />
    </div>
  );
}
