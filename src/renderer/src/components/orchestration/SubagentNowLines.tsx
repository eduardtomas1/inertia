import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { CircleDashed, MessageCircle, ShieldQuestion } from "lucide-react";
import type { DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { delegationTaskRows } from "./delegation-model";
import { useDelegationSurface } from "./delegation-surface";
import { useDelegatedAgentOpenerContext } from "./delegated-agent-opener";
import { delegatedAgentClickIntent } from "./delegated-agent-open-target";
import { useDelegatedAgentCommands } from "./useDelegatedAgentCommands";
import { subscribeLiveElapsed } from "../SubagentElapsed";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { formatElapsed } from "../../utils/responseTimeline";
import { subagentCardDetail, type TurnDelegatedTask } from "../../utils/turnAgentStatus";
import "./subagent-now-lines.css";

type NowTask = DelegatedTaskSummary & Pick<TurnDelegatedTask, "progress">;

const STOP_REFUSAL = "Inertia could not stop the subagent.";

function taskProgress(task: NowTask): string | null {
  return subagentCardDetail(task.progress?.trim() || null);
}

function workTitle(running: readonly NowTask[]): string {
  const [only] = running;
  if (running.length === 1 && only) return `${only.needsAction ? "Waiting" : "Running"} · ${only.title}`;
  return `Running ${running.length} subagents`;
}

function newestProgress(running: readonly NowTask[]): { task: NowTask; progress: string } | null {
  let newest: { task: NowTask; progress: string } | null = null;
  for (const task of running) {
    const progress = taskProgress(task);
    if (progress && (!newest || task.updatedAt.localeCompare(newest.task.updatedAt, "en") > 0)) newest = { task, progress };
  }
  return newest;
}

function NowElapsed({ startedAt }: { startedAt: string }): React.JSX.Element | null {
  const textRef = useRef<HTMLSpanElement>(null);
  const documentVisible = useDocumentVisibility();
  const started = Date.parse(startedAt);
  useEffect(() => {
    if (!Number.isFinite(started) || !documentVisible) return;
    return subscribeLiveElapsed(() => {
      if (textRef.current) textRef.current.textContent = formatElapsed(Math.max(1_000, Date.now() - started));
    });
  }, [documentVisible, started]);
  if (!Number.isFinite(started)) return null;
  return <span ref={textRef} className="subagent-now-elapsed">{formatElapsed(Math.max(1_000, Date.now() - started))}</span>;
}

export function SubagentNowLines({ parentWorking, parentAwaitingUser }: {
  parentWorking: boolean;
  parentAwaitingUser: boolean;
}): React.JSX.Element | null {
  const surface = useDelegationSurface();
  const openAgent = useDelegatedAgentOpenerContext();
  const commands = useDelegatedAgentCommands(surface?.run);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const detailsId = useId();
  const running = useMemo(
    () => (delegationTaskRows(surface?.delegation) as NowTask[]).filter(({ status }) => status === "running").reverse(),
    [surface?.delegation],
  );
  const waiting = running.filter(({ needsAction }) => Boolean(needsAction));
  const showWork = !parentWorking && running.length > 0;
  const showAttention = waiting.length > 0 && !parentAwaitingUser;
  if (!showWork && !showAttention) return null;
  const open = (task: NowTask, event?: React.MouseEvent): void => {
    openAgent?.(task.childConversationId, event ? delegatedAgentClickIntent(event) : "primary");
  };
  const nameButton = (task: NowTask): React.JSX.Element => openAgent
    ? <button type="button" className="subagent-now-inline is-muted" onClick={(event) => open(task, event)}>{task.title}</button>
    : <span>{task.title}</span>;
  const stopAll = async (): Promise<void> => {
    setStopping(true);
    try {
      for (const task of running) {
        await commands.perform(`delegation.task.cancel:${task.taskId}`,
          { type: "delegation.task.cancel", payload: { taskId: task.taskId } }, STOP_REFUSAL);
      }
    } finally {
      setStopping(false);
    }
  };
  const [only] = running.length === 1 ? running : [];
  const newest = only ? null : newestProgress(running);
  const workDetail = only ? taskProgress(only)
    : newest ? `${newest.task.title}: ${newest.progress}` : running.map(({ title }) => title).join(", ");
  const firstWaiting = waiting[0];
  return (
    <div className="subagent-now" data-subagent-now="">
      {showAttention && firstWaiting && (
        <div className="subagent-now-line" role="alert" data-subagent-now-line="attention">
          <span className="subagent-now-icon is-info" aria-hidden="true">
            {firstWaiting.needsAction?.kind === "approval" ? <ShieldQuestion size={14} /> : <MessageCircle size={14} />}
          </span>
          <span className="subagent-now-copy">
            Subagent waiting
            {" "}
            <span className="subagent-now-detail">
              {waiting.map((task, index) => (
                <Fragment key={task.taskId}>
                  {index > 0 ? " " : null}
                  <span className="subagent-now-name">{nameButton(task)}{index < waiting.length - 1 ? "," : null}</span>
                </Fragment>
              ))}
            </span>
          </span>
          {openAgent && (
            <span className="subagent-now-actions">
              <button type="button" className="subagent-now-inline" onClick={(event) => open(firstWaiting, event)}>
                {firstWaiting.needsAction?.kind === "approval" ? "Open approval" : "Open question"}
              </button>
            </span>
          )}
        </div>
      )}
      {showWork && (
        <div className="subagent-now-line" data-subagent-now-line="work">
          <span className="subagent-now-icon" aria-hidden="true"><CircleDashed size={14} /></span>
          <span className="subagent-now-copy">
            {workTitle(running)}
            {workDetail && <>{" "}<span className="subagent-now-detail">{workDetail}</span></>}
          </span>
          <span className="subagent-now-actions">
            {only && <NowElapsed startedAt={only.createdAt} />}
            <button type="button" className="subagent-now-inline" aria-expanded={detailsOpen} aria-controls={detailsId}
              onClick={() => setDetailsOpen((current) => !current)}>
              Details
            </button>
            <button type="button" className="subagent-now-inline" disabled={stopping || !commands.can("delegation.task.cancel")}
              onClick={() => void stopAll()}>
              {stopping ? "Stopping..." : "Stop"}
            </button>
          </span>
        </div>
      )}
      {showWork && commands.error && <p className="subagent-now-error" role="alert">{commands.error}</p>}
      {showWork && detailsOpen && (
        <ul id={detailsId} className="subagent-now-details" aria-label="Running subagents">
          {running.map((task) => (
            <li key={task.taskId} className="subagent-now-task">
              <span className="subagent-now-task-title">{nameButton(task)}</span>
              <span className="subagent-now-task-detail">{taskProgress(task) ?? (task.needsAction ? "Waiting" : "Running")}</span>
              <NowElapsed startedAt={task.createdAt} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
