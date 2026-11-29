import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, Circle, CircleDashed, CircleSlash, CircleX } from "lucide-react";
import type { DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { agentRequestProviderName } from "../../utils/agentInput";
import { ProviderBrandIcon } from "../ProviderBrandIcon";
import { subscribeLiveElapsed } from "../SubagentElapsed";
import type { DelegatedAgentStatus } from "./delegated-agents-contract";
import {
  delegatedAgentElapsedMs,
  formatDelegatedAgentElapsedLong,
  isActiveDelegatedAgent,
  type DelegatedAgentEntry,
} from "./delegated-agents-model";
import { taskChip } from "./delegation-model";

const STATUS_WORDS: Record<DelegatedAgentStatus, string> = {
  running: "running", waiting: "waiting", completed: "completed", failed: "failed", stopped: "stopped", idle: "idle",
};

function StatusIcon({ status }: { status: DelegatedAgentStatus }): React.JSX.Element {
  if (status === "completed") return <Check size={14} aria-hidden="true" />;
  if (status === "failed") return <CircleX size={14} aria-hidden="true" />;
  if (status === "stopped") return <CircleSlash size={14} aria-hidden="true" />;
  if (status === "idle") return <Circle size={14} aria-hidden="true" />;
  return <CircleDashed size={14} aria-hidden="true" />;
}

function LongElapsed({ row }: { row: DelegatedAgentEntry }): React.JSX.Element | null {
  const textRef = useRef<HTMLSpanElement>(null);
  const visible = useDocumentVisibility();
  const live = isActiveDelegatedAgent(row.status);
  useEffect(() => {
    if (!live || !visible) return;
    return subscribeLiveElapsed(() => {
      const elapsed = delegatedAgentElapsedMs(row, Date.now());
      if (textRef.current && elapsed !== null) textRef.current.textContent = formatDelegatedAgentElapsedLong(elapsed);
    });
  }, [live, row, visible]);
  const elapsed = delegatedAgentElapsedMs(row, Date.now());
  return elapsed === null ? null : <span ref={textRef} className="delegated-agent-hover-elapsed">{formatDelegatedAgentElapsedLong(elapsed)}</span>;
}

export function DelegatedAgentHoverCard({ id, row, anchor, task, note }: {
  id: string;
  row: DelegatedAgentEntry;
  anchor: HTMLElement;
  task: DelegatedTaskSummary | undefined;
  note: string | null;
}): React.JSX.Element {
  const cardRef = useRef<HTMLDivElement>(null);
  useNativePreviewSuspension(true);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const surface = anchor.closest<HTMLElement>(".chat-details-card") ?? anchor;
    const rowBox = anchor.getBoundingClientRect();
    const surfaceBox = surface.getBoundingClientRect();
    const height = card.offsetHeight;
    const top = Math.max(8, Math.min(rowBox.top + rowBox.height / 2 - height / 2, window.innerHeight - height - 8));
    card.style.top = `${top}px`;
    card.style.right = `${Math.max(8, window.innerWidth - surfaceBox.left + 8)}px`;
  }, [anchor, row]);
  const model = row.modelLabel;
  const chip = task?.status === "running" && task.needsAction ? taskChip(task).label : null;
  return createPortal(
    <div
      ref={cardRef}
      id={id}
      role="tooltip"
      className="delegated-agent-hover-card"
      data-chat-details-layer
      style={{ position: "fixed", top: 0, right: 0 } as CSSProperties}
    >
      <strong className="delegated-agent-hover-title">{row.title}</strong>
      <span className="delegated-agent-hover-meta">
        <ProviderBrandIcon providerId={row.providerId} size={14} decorative />
        <span>{model ? `${agentRequestProviderName(row.providerId)} · ${model}` : agentRequestProviderName(row.providerId)}</span>
      </span>
      <span className="delegated-agent-hover-status" data-agent-status={row.status}>
        <StatusIcon status={row.status} />
        <span>{STATUS_WORDS[row.status]}</span>
        <LongElapsed row={row} />
      </span>
      {chip && <span className="delegated-agent-hover-note">{chip}</span>}
      {note && <span className="delegated-agent-hover-note">{note}</span>}
    </div>,
    document.body,
  );
}
