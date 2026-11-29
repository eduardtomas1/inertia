import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Bot, ChevronDown, CornerUpLeft, Plus } from "lucide-react";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { ProviderBrandIcon } from "../ProviderBrandIcon";
import { subscribeLiveElapsed } from "../SubagentElapsed";
import type { DelegatedAgentOpenIntent, DelegatedAgentRow, OpenDelegatedAgent } from "./delegated-agents-contract";
import {
  DELEGATED_AGENTS_INITIAL_COUNT,
  DELEGATED_AGENTS_PAGE_COUNT,
  delegatedAgentElapsedMs,
  delegatedAgentGroups,
  delegatedAgentStatusLabel,
  formatDelegatedAgentElapsed,
  hasDelegatedAgentLineage,
  isActiveDelegatedAgent,
  nextDelegatedAgentsVisibleCount,
  type DelegatedAgentShell,
} from "./delegated-agents-model";
import "./delegated-agents.css";

export interface DelegatedAgentsLineageProps {
  conversationId: string;
  conversations: readonly DelegatedAgentShell[];
  openAgent: OpenDelegatedAgent;
}

function primaryModifier(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return typeof navigator !== "undefined" && navigator.platform.includes("Mac") ? event.metaKey : event.ctrlKey;
}

export function delegatedAgentClickIntent(event: { button: number; metaKey: boolean; ctrlKey: boolean }): DelegatedAgentOpenIntent {
  return event.button === 1 || primaryModifier(event) ? "alternate" : "primary";
}

function AgentElapsed({ row }: { row: DelegatedAgentRow }): React.JSX.Element {
  const textRef = useRef<HTMLSpanElement>(null);
  const visible = useDocumentVisibility();
  const live = isActiveDelegatedAgent(row.status);
  useEffect(() => {
    if (!live || !visible) return;
    return subscribeLiveElapsed(() => {
      const elapsed = delegatedAgentElapsedMs(row, Date.now());
      if (textRef.current && elapsed !== null) textRef.current.textContent = formatDelegatedAgentElapsed(elapsed);
    });
  }, [live, row, visible]);
  const elapsed = delegatedAgentElapsedMs(row, Date.now());
  return <span ref={textRef} className="delegated-agent-trailing">{elapsed === null ? "" : formatDelegatedAgentElapsed(elapsed)}</span>;
}

function AgentTrailing({ row }: { row: DelegatedAgentRow }): React.JSX.Element {
  if (row.status === "failed") return <span className="delegated-agent-trailing is-failed">Failed</span>;
  if (delegatedAgentElapsedMs(row, Date.now()) === null) {
    return <span className="delegated-agent-trailing">{delegatedAgentStatusLabel(row.status)}</span>;
  }
  return <AgentElapsed row={row} />;
}

function AgentRow({ row, openAgent }: { row: DelegatedAgentRow; openAgent: OpenDelegatedAgent }): React.JSX.Element {
  const open = (event: MouseEvent<HTMLButtonElement>): void => {
    openAgent(row.childConversationId, delegatedAgentClickIntent(event));
  };
  return (
    <li className="delegated-agent-item">
      <button
        type="button"
        className="delegated-agent-row"
        data-agent-status={row.status}
        data-child-conversation-id={row.childConversationId}
        onClick={open}
        onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
        onAuxClick={(event) => { if (event.button === 1) open(event); }}
        onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
          if (event.key !== "Enter" || !primaryModifier(event)) return;
          event.preventDefault();
          openAgent(row.childConversationId, "alternate");
        }}
      >
        <span className="delegated-agent-icon">
          <ProviderBrandIcon providerId={row.providerId} size={16} decorative />
          <span className="delegated-agent-dot" aria-hidden="true" />
        </span>
        <span className="delegated-agent-title">{row.title}</span>
        <span className="visually-hidden">{delegatedAgentStatusLabel(row.status)}</span>
        <AgentTrailing row={row} />
      </button>
    </li>
  );
}

function AgentList({ rows, label, openAgent }: { rows: readonly DelegatedAgentRow[]; label: string; openAgent: OpenDelegatedAgent }): React.JSX.Element {
  const listRef = useRef<HTMLUListElement>(null);
  const [visibleCount, setVisibleCount] = useState(DELEGATED_AGENTS_INITIAL_COUNT);
  const [focusList, setFocusList] = useState(false);
  const visible = rows.slice(0, visibleCount);
  const hidden = rows.length - visible.length;
  useEffect(() => {
    if (!focusList) return;
    setFocusList(false);
    listRef.current?.focus({ preventScroll: true });
  }, [focusList]);
  return (
    <>
      <ul ref={listRef} className="delegated-agent-list" tabIndex={-1} aria-label={label}>
        {visible.map((row) => <AgentRow key={row.childConversationId} row={row} openAgent={openAgent} />)}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          className="delegated-agent-more"
          onClick={() => {
            const next = nextDelegatedAgentsVisibleCount(visibleCount, rows.length);
            setVisibleCount(next);
            if (next >= rows.length) setFocusList(true);
          }}
        >
          <Plus size={16} aria-hidden="true" />
          <span>{`Show ${Math.min(hidden, DELEGATED_AGENTS_PAGE_COUNT)} more`}</span>
        </button>
      )}
    </>
  );
}

function PreviousAgents({ rows, openAgent }: { rows: readonly DelegatedAgentRow[]; openAgent: OpenDelegatedAgent }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const failed = rows.filter(({ status }) => status === "failed").length;
  return (
    <div className="delegated-agents-group" data-expanded={expanded}>
      <button
        type="button"
        className="delegated-agents-group-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        <Bot size={16} className="delegated-agents-group-icon" aria-hidden="true" />
        <span className="delegated-agents-group-label">Previous agents</span>
        {failed > 0 && <span className="delegated-agents-group-failed">{`${failed} failed`}</span>}
        {!expanded && <span className="delegated-agents-group-count">{rows.length}</span>}
        <ChevronDown size={16} className="delegated-agents-group-chevron" aria-hidden="true" />
      </button>
      {expanded && <AgentList rows={rows} label="Previous agents" openAgent={openAgent} />}
    </div>
  );
}

export function DelegatedAgentsLineage({ conversationId, conversations, openAgent }: DelegatedAgentsLineageProps): React.JSX.Element | null {
  const headingId = useId();
  const groups = useMemo(() => delegatedAgentGroups(conversations, conversationId), [conversationId, conversations]);
  if (!hasDelegatedAgentLineage(groups)) return null;
  const running = groups.active.length;
  const showHeading = groups.parent !== null || running > 0;
  const title = running > 0 ? `Lineage · ${running} running` : "Lineage";
  const parent = groups.parent;
  return (
    <section
      className="chat-details-section delegated-agents"
      {...(showHeading ? { "aria-labelledby": headingId } : { "aria-label": "Lineage" })}
    >
      {showHeading && (
        <div className="chat-details-section-heading">
          <h3 id={headingId}>{title}</h3>
        </div>
      )}
      {parent && (
        <ul className="delegated-agent-list" aria-label="Related chats">
          <li className="delegated-agent-item">
            <button
              type="button"
              className="delegated-agent-row"
              onClick={() => openAgent(parent.conversationId, "main")}
            >
              <span className="delegated-agent-icon"><CornerUpLeft size={16} aria-hidden="true" /></span>
              <span className="delegated-agent-title">{`Delegated by ${parent.title}`}</span>
            </button>
          </li>
        </ul>
      )}
      {running > 0 && <AgentList rows={groups.active} label="Active agents" openAgent={openAgent} />}
      {groups.previous.length > 0 && <PreviousAgents rows={groups.previous} openAgent={openAgent} />}
    </section>
  );
}
