import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { captureModalFocus } from "../../utils/modalFocus";
import { DialogShell } from "../DialogShell";
import { delegatedAgentClickIntent } from "./delegated-agent-open-target";
import type { DelegatedAgentOpenIntent } from "./delegated-agents-contract";

function taskState(task: DelegatedTaskSummary): string {
  if (task.needsAction?.kind === "approval") return "Needs approval";
  if (task.needsAction?.kind === "question") return "Needs input";
  return "Running";
}

export function SubagentDetailsDialog({ tasks, elapsed, onOpen, onClose }: {
  tasks: readonly DelegatedTaskSummary[];
  elapsed: (task: DelegatedTaskSummary) => React.ReactNode;
  onOpen?: (task: DelegatedTaskSummary, intent: DelegatedAgentOpenIntent) => void;
  onClose: () => void;
}): React.JSX.Element {
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);
  useNativePreviewSuspension(true);
  useLayoutEffect(() => {
    const restore = captureModalFocus();
    close.current?.focus();
    return restore;
  }, []);
  return createPortal(
    <DialogShell className="subagent-details-dialog" titleId={titleId} title="Background work"
      closeLabel="Close background work" closeRef={close} onClose={onClose} onDismiss={onClose}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}>
      <div className="subagent-details-list">
        {tasks.map((task) => (
          <section key={task.taskId} className="subagent-details-task" aria-label={task.title}>
            <div className="subagent-details-heading">
              <h3>{task.title}</h3>
              <span className="subagent-details-state" data-needs-action={task.needsAction?.kind}>
                {taskState(task)}
                <span aria-hidden="true"> · </span>
                {elapsed(task)}
              </span>
            </div>
            {onOpen && (
              <button type="button" className="secondary-button subagent-details-open"
                onClick={(event) => {
                  const intent = delegatedAgentClickIntent(event);
                  onClose();
                  onOpen(task, intent);
                }}>
                Open subagent
              </button>
            )}
          </section>
        ))}
      </div>
    </DialogShell>, document.body,
  );
}
