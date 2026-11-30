import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, CircleDashed, CircleX, Folder, GitBranch, MessageCircleQuestion, ShieldAlert, Terminal } from "lucide-react";
import type { DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { agentRequestProviderName } from "../../utils/agentInput";
import { subscribeLiveElapsed } from "../SubagentElapsed";
import { DelegatedAgentIcon } from "./DelegatedAgentIcon";
import type { DelegatedAgentStatus } from "./delegated-agents-contract";
import {
  delegatedAgentElapsedMs,
  delegatedAgentModelLine,
  delegatedAgentPreview,
  delegatedAgentWorkspace,
  formatDelegatedAgentElapsedLong,
  isActiveDelegatedAgent,
  type DelegatedAgentEntry,
} from "./delegated-agents-model";
import { taskChip } from "./delegation-model";

const HOVER_CARD_GAP = 8;
const VIEWPORT_PADDING = 8;

const STATUS_WORDS: Record<DelegatedAgentStatus, string> = {
  running: "Running", waiting: "Waiting", completed: "Completed", failed: "Failed", stopped: "Stopped", idle: "Idle",
};

function StatusIcon({ status }: { status: DelegatedAgentStatus }): React.JSX.Element {
  if (status === "completed") return <Check size={14} aria-hidden="true" />;
  if (status === "failed") return <CircleX size={14} aria-hidden="true" />;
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

export function placeDelegatedAgentHoverCard(input: {
  rowTop: number;
  rowHeight: number;
  surfaceLeft: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}): { top: number; left: number } {
  const preferred = input.surfaceLeft - HOVER_CARD_GAP - input.width;
  const left = Math.max(VIEWPORT_PADDING, Math.min(preferred, input.viewportWidth - input.width - VIEWPORT_PADDING));
  const centered = input.rowTop + input.rowHeight / 2 - input.height / 2;
  const top = Math.max(VIEWPORT_PADDING, Math.min(centered, input.viewportHeight - input.height - VIEWPORT_PADDING));
  return { top, left };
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
    const place = placeDelegatedAgentHoverCard({
      rowTop: rowBox.top,
      rowHeight: rowBox.height,
      surfaceLeft: surface.getBoundingClientRect().left,
      width: card.offsetWidth,
      height: card.offsetHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    card.style.top = `${place.top}px`;
    card.style.left = `${place.left}px`;
  }, [anchor, row]);
  const progress = task?.status === "running" && isActiveDelegatedAgent(row.status) ? taskChip(task).label : null;
  const workspace = delegatedAgentWorkspace(row);
  const preview = row.native ? row.native.preview
    : isActiveDelegatedAgent(row.status) ? null : delegatedAgentPreview(task?.resultPreview);
  return createPortal(
    <div
      ref={cardRef}
      id={id}
      role="tooltip"
      className="delegated-agent-hover-card"
      data-chat-details-layer
      style={{ position: "fixed", top: 0, left: 0 } as CSSProperties}
    >
      <strong className="delegated-agent-hover-title">{row.title}</strong>
      <span className="delegated-agent-hover-meta">
        <DelegatedAgentIcon providerId={row.providerId} size={14} />
        <span>{delegatedAgentModelLine(row, agentRequestProviderName(row.providerId))}</span>
      </span>
      <span className="delegated-agent-hover-status-line">
        {row.waitingFor === "approval" || row.waitingFor === "input" ? (
          <span className="delegated-agent-hover-status" data-agent-status={row.status} data-waiting-for={row.waitingFor}>
            {row.waitingFor === "approval" ? <ShieldAlert size={14} aria-hidden="true" /> : <MessageCircleQuestion size={14} aria-hidden="true" />}
            {row.waitingFor === "approval" ? "Waiting for your approval" : "Waiting for your input"}
          </span>
        ) : (
          <span className="delegated-agent-hover-status" data-agent-status={row.status}>
            <StatusIcon status={row.status} />
            {STATUS_WORDS[row.status]}
          </span>
        )}
        <LongElapsed row={row} />
      </span>
      {workspace && (
        <span className="delegated-agent-hover-meta">
          {workspace.kind === "branch" ? <GitBranch size={14} aria-hidden="true" /> : <Folder size={14} aria-hidden="true" />}
          <span className="visually-hidden">{workspace.kind === "branch" ? "Branch" : "Folder"}</span>
          <span>{workspace.value}</span>
        </span>
      )}
      {preview && (
        <span className="delegated-agent-hover-meta">
          <Terminal size={14} aria-hidden="true" />
          <span>{preview}</span>
        </span>
      )}
      {progress && (
        <span className="delegated-agent-hover-meta">
          <Terminal size={14} aria-hidden="true" />
          <span>{progress}</span>
        </span>
      )}
      {note && <span className="delegated-agent-hover-note">{note}</span>}
    </div>,
    document.body,
  );
}
