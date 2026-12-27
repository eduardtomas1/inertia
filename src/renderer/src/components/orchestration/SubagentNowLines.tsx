import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { CircleDashed, MessageCircle, ShieldQuestion } from "lucide-react";
import type { DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { delegationTaskRows } from "./delegation-task-rows";
import { useDelegationSurface } from "./delegation-surface";
import { useDelegatedAgentOpenerContext } from "./delegated-agent-opener";
import { delegatedAgentClickIntent } from "./delegated-agent-open-target";
import { useDelegatedAgentCommands } from "./useDelegatedAgentCommands";
import { SubagentDetailsDialog } from "./SubagentDetailsDialog";
import { subscribeLiveElapsed } from "../SubagentElapsed";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { formatElapsed } from "../../utils/responseTimeline";
import "./subagent-now-lines.css";

type NowTask = DelegatedTaskSummary;

const STOP_REFUSAL = "Inertia could not stop the subagent.";

function workTitle(running: readonly NowTask[]): string {
  const [only] = running;
  if (running.length === 1 && only) return `Waiting · ${only.title}`;
  return `Waiting on ${running.length} subagents`;
}

function attentionTitle(waiting: readonly NowTask[]): string {
  const approvals = waiting.filter(({ needsAction }) => needsAction?.kind === "approval").length;
  const need = approvals === 0 ? "input" : approvals === waiting.length ? "approval" : "you";
  return waiting.length === 1 ? `Subagent needs ${need}` : `${waiting.length} subagents need ${need}`;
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
  const [stopError, setStopError] = useState<string | null>(null);
  const running = useMemo(
    () => (delegationTaskRows(surface?.delegation) as NowTask[]).filter(({ status }) => status === "running").reverse(),
    [surface?.delegation],
  );
  const waiting = running.filter(({ needsAction }) => Boolean(needsAction));
  const showWork = !parentWorking && running.length > 0;
  const showAttention = waiting.length > 0 && !parentAwaitingUser;
  if (detailsOpen && !showWork) setDetailsOpen(false);
  if (!showWork && !showAttention) return null;
  const open = (task: NowTask, event?: React.MouseEvent): void => {
    openAgent?.(task.childConversationId, event ? delegatedAgentClickIntent(event) : "primary");
  };
  const nameButton = (task: NowTask): React.JSX.Element => openAgent
    ? <button type="button" className="subagent-now-inline is-muted" onClick={(event) => open(task, event)}>{task.title}</button>
    : <span>{task.title}</span>;
  const stopAll = async (): Promise<void> => {
    setStopping(true);
    setStopError(null);
    let failed = 0;
    try {
      for (const task of running) {
        const stopped = await commands.perform(`delegation.task.cancel:${task.taskId}`,
          { type: "delegation.task.cancel", payload: { taskId: task.taskId } }, STOP_REFUSAL);
        if (!stopped) failed += 1;
      }
    } finally {
      setStopping(false);
      if (failed > 0) setStopError(failed === 1 ? STOP_REFUSAL : `Inertia could not stop ${failed} subagents.`);
    }
  };
  const [only] = running.length === 1 ? running : [];
  const workDetail = only ? null : running.map(({ title }) => title).join(", ");
  const firstWaiting = waiting[0];
  return (
    <div className="subagent-now" data-subagent-now="">
      {showAttention && firstWaiting && (
        <div className="subagent-now-line" role="alert" data-subagent-now-line="attention">
          <span className="subagent-now-icon is-info" aria-hidden="true">
            {firstWaiting.needsAction?.kind === "approval" ? <ShieldQuestion size={14} /> : <MessageCircle size={14} />}
          </span>
          <span className="subagent-now-copy">
            {attentionTitle(waiting)}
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
            <button type="button" className="subagent-now-inline" aria-haspopup="dialog"
              onClick={() => setDetailsOpen(true)}>
              Details
            </button>
            <button type="button" className="subagent-now-inline" disabled={stopping || !commands.can("delegation.task.cancel")}
              onClick={() => void stopAll()}>
              {stopping ? "Stopping..." : "Stop"}
            </button>
          </span>
        </div>
      )}
      {showWork && stopError && <p className="subagent-now-error" role="alert">{stopError}</p>}
      {showWork && detailsOpen && (
        <SubagentDetailsDialog tasks={running} elapsed={(task) => <NowElapsed startedAt={task.createdAt} />}
          onOpen={openAgent ? (task, intent) => openAgent(task.childConversationId, intent) : undefined}
          onClose={() => setDetailsOpen(false)} />
      )}
    </div>
  );
}
