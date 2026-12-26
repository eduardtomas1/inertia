import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ChevronDown, CornerUpLeft, ListChecks, MessageCircleQuestion, Plus, ShieldAlert, Square, Users } from "lucide-react";
import type { ArchivedDelegatedChild } from "@shared/contracts";
import type { ConversationDelegation, DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { isContextMenuKey } from "../../utils/contextMenu";
import { subscribeLiveElapsed } from "../SubagentElapsed";
import { TooltipButton } from "../TooltipButton";
import { LoadingMark } from "../ui";
import { DelegatedAgentHoverCard } from "./DelegatedAgentHoverCard";
import { DelegatedAgentIcon } from "./DelegatedAgentIcon";
import { DelegatedAgentMenu, type DelegatedAgentMenuAnchor } from "./DelegatedAgentMenu";
import {
  availableDelegatedAgentTarget,
  delegatedAgentClickIntent,
  isDelegatedAgentAlternateKey,
  resolveDelegatedAgentOpenTarget,
  useDelegatedAgentOpenTarget,
} from "./delegated-agent-open-target";
import type { DelegatedAgentOpenIntent, DelegatedAgentOpenTarget, OpenDelegatedAgent } from "./delegated-agents-contract";
import type { OpenNativeAgent } from "../native-agents/native-agents-contract";
import type { NativeAgentSource } from "../native-agents/nativeAgentsModel";
import { nativeAgentRows } from "../native-agents/nativeAgentRows";
import {
  DELEGATED_AGENTS_INITIAL_COUNT,
  DELEGATED_AGENTS_PAGE_COUNT,
  delegatedAgentElapsedMs,
  delegatedAgentGroups,
  delegatedAgentStatusLabel,
  delegatedTasksByChild,
  formatDelegatedAgentElapsed,
  hasDelegatedAgentLineage,
  isActiveDelegatedAgent,
  nextDelegatedAgentsVisibleCount,
  type DelegatedAgentEntry,
  type DelegatedAgentShell,
} from "./delegated-agents-model";
import {
  delegatedTaskCounts,
  type DelegatedAgentCommandType,
  type DelegationCommandRunner,
  type DelegationSurface,
} from "./delegation-model";
import { useDelegatedAgentCommands, type DelegatedAgentCommands } from "./useDelegatedAgentCommands";
import "./delegated-agents.css";
import { lazySurface } from "../lazySurface";
import { failedNotice } from "../surfaceFailure";

export interface DelegatedAgentsLineageProps {
  conversationId: string;
  conversations: readonly DelegatedAgentShell[];
  openAgent: OpenDelegatedAgent;
  delegation?: ConversationDelegation | undefined;
  run?: DelegationCommandRunner | undefined;
  panelUnavailableReason?: string | undefined;
  allowedCommands?: readonly DelegatedAgentCommandType[] | undefined;
  archivedChildren?: readonly ArchivedDelegatedChild[] | undefined;
  nativeAgents?: NativeAgentSource | undefined;
  openNativeAgent?: OpenNativeAgent | undefined;
  showParent?: boolean;
}

const NO_ARCHIVED_CHILDREN: readonly ArchivedDelegatedChild[] = [];

const DelegatedTasksManager = lazySurface(async () => ({ default: (await import("./delegation-panel")).DelegatedTasksManager }), failedNotice("Delegated tasks"));

const HOVER_DELAY_MS = 200;
export const ARCHIVED_AGENT_MAIN_VIEW_REASON = "Archived chats open read-only in the side panel.";
export const NATIVE_AGENT_MAIN_VIEW_REASON = "Agents the provider runs on its own open in the side panel.";
export const NATIVE_AGENT_PANEL_UNAVAILABLE_REASON = "This chat has no side panel to open the agent in.";
const HOVER_HANDOFF_MS = 120;

interface LineageContext {
  parentConversationId: string;
  tasks: Map<string, DelegatedTaskSummary>;
  commands: DelegatedAgentCommands;
  panelUnavailableReason: string | undefined;
  nativeUnavailableReason: string | undefined;
  resolve: (intent: DelegatedAgentOpenIntent) => DelegatedAgentOpenTarget;
  open: (row: DelegatedAgentEntry, intent: DelegatedAgentOpenIntent) => void;
  openAvailable: (row: DelegatedAgentEntry, intent: DelegatedAgentOpenIntent) => void;
  isHovered: (row: DelegatedAgentEntry) => boolean;
  dismissHover: () => void;
  release: (row: DelegatedAgentEntry) => void;
  stop: (row: DelegatedAgentEntry) => void;
  hover: (row: DelegatedAgentEntry, element: HTMLElement | null) => void;
  menu: (row: DelegatedAgentEntry, element: HTMLElement, anchor: DelegatedAgentMenuAnchor) => void;
  hoverCardId: (row: DelegatedAgentEntry) => string | undefined;
}

function AgentElapsed({ row }: { row: DelegatedAgentEntry }): React.JSX.Element {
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

function userWaiting(row: DelegatedAgentEntry): "approval" | "input" | null {
  return row.waitingFor === "approval" || row.waitingFor === "input" ? row.waitingFor : null;
}

function showsElapsed(row: DelegatedAgentEntry): boolean {
  return row.status !== "failed" && userWaiting(row) === null && delegatedAgentElapsedMs(row, Date.now()) !== null;
}

function AgentTrailing({ row }: { row: DelegatedAgentEntry }): React.JSX.Element {
  if (row.status === "failed") return <span className="delegated-agent-trailing is-failed">Failed</span>;
  const waiting = userWaiting(row);
  if (waiting) {
    return (
      <span className="delegated-agent-trailing is-waiting" data-waiting-for={waiting}>
        {waiting === "approval" ? <ShieldAlert size={14} aria-hidden="true" /> : <MessageCircleQuestion size={14} aria-hidden="true" />}
        {waiting === "approval" ? "Approval" : "Input"}
      </span>
    );
  }
  if (!showsElapsed(row)) return <span className="delegated-agent-trailing">{delegatedAgentStatusLabel(row.status)}</span>;
  return <AgentElapsed row={row} />;
}

function unavailableReason(row: DelegatedAgentEntry, context: LineageContext): string | undefined {
  if (row.native) return context.nativeUnavailableReason;
  return row.archived || context.resolve("primary") === "panel" ? context.panelUnavailableReason : undefined;
}

export function agentStopKey(row: DelegatedAgentEntry): string {
  if (row.native) return `agent.subagent.stop:${row.native.traceId}`;
  if (row.taskId) return `delegation.task.cancel:${row.taskId}`;
  return `agent.stop:${row.childConversationId}`;
}

function canStopRow(row: DelegatedAgentEntry, commands: DelegatedAgentCommands): boolean {
  if (row.native) return row.native.canStop && isActiveDelegatedAgent(row.status) && commands.can("agent.subagent.stop");
  if (row.taskId) return commands.can("delegation.task.cancel") && isActiveDelegatedAgent(row.status);
  return commands.can("agent.stop") && isActiveDelegatedAgent(row.status);
}

function AgentRow({ row, context }: { row: DelegatedAgentEntry; context: LineageContext }): React.JSX.Element {
  const rowRef = useRef<HTMLButtonElement>(null);
  const reasonId = useId();
  const contextRef = useRef(context);
  contextRef.current = context;
  const rowIdentity = useRef(row);
  rowIdentity.current = row;
  useEffect(() => () => contextRef.current.release(rowIdentity.current), []);
  const reason = unavailableReason(row, context);
  const blocked = Boolean(reason);
  const stoppable = canStopRow(row, context.commands);
  const stopping = context.commands.busy === agentStopKey(row);
  const openMenu = (anchor: DelegatedAgentMenuAnchor): void => {
    if (rowRef.current) context.menu(row, rowRef.current, anchor);
  };
  const open = (event: MouseEvent<HTMLButtonElement>): void => {
    context.open(row, delegatedAgentClickIntent(event));
  };
  const describedBy = [context.hoverCardId(row), blocked ? reasonId : undefined].filter(Boolean).join(" ") || undefined;
  return (
    <li className="delegated-agent-item" data-stoppable={stoppable || undefined}>
      <button
        ref={rowRef}
        type="button"
        className="delegated-agent-row"
        data-agent-status={row.status}
        data-waiting-for={userWaiting(row) ?? undefined}
        data-child-conversation-id={row.native ? undefined : row.childConversationId}
        data-native-agent-id={row.native?.traceId}
        aria-disabled={blocked || undefined}
        aria-describedby={describedBy}
        aria-haspopup="menu"
        aria-description="Right-click or press Shift+F10 for agent actions."
        onClick={open}
        onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
        onAuxClick={(event) => { if (event.button === 1) open(event); }}
        onPointerEnter={(event) => context.hover(row, event.currentTarget)}
        onPointerLeave={() => context.hover(row, null)}
        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) context.hover(row, event.currentTarget); }}
        onBlur={() => context.hover(row, null)}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          openMenu({ x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
          if (isContextMenuKey(event)) {
            event.preventDefault();
            const box = event.currentTarget.getBoundingClientRect();
            openMenu({ x: box.left + 10, y: box.bottom });
            return;
          }
          if (event.key === "Escape" && context.isHovered(row)) {
            event.preventDefault();
            event.stopPropagation();
            context.dismissHover();
            return;
          }
          if (!isDelegatedAgentAlternateKey(event)) return;
          event.preventDefault();
          context.open(row, "alternate");
        }}
      >
        <span className="delegated-agent-icon">
          <DelegatedAgentIcon providerId={row.providerId} size={16} />
          <span className="delegated-agent-dot" aria-hidden="true" />
        </span>
        <span className="delegated-agent-title">{row.title}</span>
        {showsElapsed(row) && <span className="visually-hidden">{delegatedAgentStatusLabel(row.status)}</span>}
        <AgentTrailing row={row} />
        {blocked && <span id={reasonId} className="visually-hidden">{reason}</span>}
      </button>
      {stoppable && (
        <TooltipButton
          type="button"
          className="delegated-agent-stop"
          tooltip="Stop subagent"
          aria-label={`Stop subagent ${row.title}`}
          aria-busy={stopping || undefined}
          data-stopping={stopping || undefined}
          disabled={context.commands.busy !== null}
          onClick={() => context.stop(row)}
        >
          {stopping ? <LoadingMark size={14} aria-hidden="true" /> : <Square size={14} aria-hidden="true" />}
        </TooltipButton>
      )}
    </li>
  );
}

function AgentList({ rows, label, context, paging }: {
  rows: readonly DelegatedAgentEntry[];
  label: string;
  context: LineageContext;
  paging?: [number, (count: number) => void];
}): React.JSX.Element {
  const listRef = useRef<HTMLUListElement>(null);
  const ownPaging = useState(DELEGATED_AGENTS_INITIAL_COUNT);
  const [visibleCount, setVisibleCount] = paging ?? ownPaging;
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
        {visible.map((row) => <AgentRow key={row.childConversationId} row={row} context={context} />)}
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

function PreviousAgents({ rows, context }: { rows: readonly DelegatedAgentEntry[]; context: LineageContext }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const paging = useState(DELEGATED_AGENTS_INITIAL_COUNT);
  const failed = rows.filter(({ status }) => status === "failed").length;
  return (
    <div className="delegated-agents-group" data-expanded={expanded}>
      <button
        type="button"
        className="delegated-agents-group-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        <Users size={16} className="delegated-agents-group-icon" aria-hidden="true" />
        <span className="delegated-agents-group-label">Previous agents</span>
        {failed > 0 && <span className="delegated-agents-group-failed">{`${failed} failed`}</span>}
        {!expanded && <span className="delegated-agents-group-count">{rows.length}</span>}
        <ChevronDown size={16} className="delegated-agents-group-chevron" aria-hidden="true" />
      </button>
      {expanded && <AgentList rows={rows} label="Previous agents" context={context} paging={paging} />}
    </div>
  );
}

function DelegatedTasksEntry({ surface }: { surface: DelegationSurface }): React.JSX.Element | null {
  const [expanded, setExpanded] = useState(false);
  const descriptionId = useId();
  const { total, label, description } = delegatedTaskCounts(surface.delegation);
  if (total === 0) return null;
  return (
    <div className="delegated-agents-group delegated-tasks-entry" data-expanded={expanded}>
      <button
        type="button"
        className="delegated-agents-group-toggle"
        aria-expanded={expanded}
        aria-describedby={description ? descriptionId : undefined}
        onClick={() => setExpanded((open) => !open)}
      >
        <ListChecks size={16} className="delegated-agents-group-icon" aria-hidden="true" />
        <span className="delegated-agents-group-label">Delegated tasks</span>
        <span className="delegated-agents-group-count">{label}</span>
        {description && <span id={descriptionId} className="visually-hidden">{description}</span>}
        <ChevronDown size={16} className="delegated-agents-group-chevron" aria-hidden="true" />
      </button>
      {expanded && (
        <Suspense fallback={<p role="status" className="delegated-agents-loading">Loading delegated tasks…</p>}>
          <DelegatedTasksManager surface={surface} />
        </Suspense>
      )}
    </div>
  );
}

export function DelegatedAgentsLineage({
  conversationId,
  conversations,
  openAgent,
  delegation,
  run,
  panelUnavailableReason,
  allowedCommands,
  archivedChildren = NO_ARCHIVED_CHILDREN,
  nativeAgents,
  openNativeAgent,
  showParent = true,
}: DelegatedAgentsLineageProps): React.JSX.Element | null {
  const headingId = useId();
  const hoverIdPrefix = useId();
  const preference = useDelegatedAgentOpenTarget();
  const commands = useDelegatedAgentCommands(run, allowedCommands);
  const nativeRows = useMemo(() => nativeAgentRows(nativeAgents), [nativeAgents]);
  const groups = useMemo(() => delegatedAgentGroups(conversations, conversationId, archivedChildren, nativeRows, delegation),
    [archivedChildren, conversationId, conversations, delegation, nativeRows]);
  const tasks = useMemo(() => delegatedTasksByChild(delegation), [delegation]);
  const [hovered, setHovered] = useState<{ id: string; element: HTMLElement } | null>(null);
  const [menu, setMenu] = useState<{ id: string; element: HTMLElement; anchor: DelegatedAgentMenuAnchor } | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const pendingHoverRef = useRef<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const hoveredRef = useRef(hovered);
  hoveredRef.current = hovered;
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menu !== null;

  const clearHoverTimer = useCallback(() => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
    pendingHoverRef.current = null;
  }, []);
  useEffect(() => clearHoverTimer, [clearHoverTimer]);

  useEffect(() => {
    clearHoverTimer();
    setHovered(null);
    setMenu(null);
  }, [clearHoverTimer, conversationId]);

  const resolve = useCallback((intent: DelegatedAgentOpenIntent) => resolveDelegatedAgentOpenTarget(intent, preference), [preference]);
  const openTarget = useCallback((childConversationId: string, target: DelegatedAgentOpenTarget, report = true): boolean => {
    if (target === "panel" && panelUnavailableReason) return false;
    setOpenError(null);
    const opened: unknown = openAgent(childConversationId, target);
    if (opened === false) {
      if (report) setOpenError("That agent's chat could not be opened. It may be archived or deleted.");
      return false;
    }
    return true;
  }, [openAgent, panelUnavailableReason]);
  const nativeUnavailableReason = openNativeAgent ? undefined : NATIVE_AGENT_PANEL_UNAVAILABLE_REASON;
  const openNative = useCallback((row: DelegatedAgentEntry): void => {
    const native = row.native;
    if (!native || !openNativeAgent) return;
    setOpenError(null);
    if (!openNativeAgent({ ownerConversationId: native.ownerConversationId, traceId: native.traceId })) {
      setOpenError("That agent could not be opened. It may no longer be available.");
    }
  }, [openNativeAgent]);

  const context = useMemo<LineageContext>(() => ({
    parentConversationId: conversationId,
    tasks,
    commands,
    panelUnavailableReason,
    nativeUnavailableReason,
    resolve,
    open: (row, intent) => {
      clearHoverTimer();
      setHovered(null);
      if (row.native) openNative(row);
      else openTarget(row.childConversationId, row.archived ? "panel" : resolve(intent));
    },
    openAvailable: (row, intent) => {
      clearHoverTimer();
      setHovered(null);
      if (row.native) openNative(row);
      else openTarget(row.childConversationId, row.archived ? "panel"
        : availableDelegatedAgentTarget(intent, preference, Boolean(panelUnavailableReason)));
    },
    isHovered: (row) => hoveredRef.current?.id === row.childConversationId,
    dismissHover: () => {
      clearHoverTimer();
      setHovered(null);
    },
    release: (row) => {
      if (pendingHoverRef.current === row.childConversationId) clearHoverTimer();
      if (hoveredRef.current?.id !== row.childConversationId) return;
      clearHoverTimer();
      hoveredRef.current = null;
      setHovered(null);
    },
    stop: (row) => {
      if (row.native) {
        void commands.perform(agentStopKey(row), {
          type: "agent.subagent.stop",
          payload: { conversationId: row.native.ownerConversationId, traceId: row.native.traceId },
        }, "The subagent could not be stopped.");
        return;
      }
      if (row.taskId) {
        void commands.perform(agentStopKey(row), {
          type: "delegation.task.cancel",
          payload: { taskId: row.taskId },
        }, "The agent could not be stopped.");
        return;
      }
      void commands.perform(agentStopKey(row), {
        type: "agent.stop",
        payload: { conversationId: row.childConversationId, ...(row.turnId ? { expectedTurnId: row.turnId } : {}) },
      }, "The agent could not be stopped.");
    },
    hover: (row, element) => {
      clearHoverTimer();
      if (menuOpenRef.current) return;
      if (!element) {
        if (hoveredRef.current?.id !== row.childConversationId) return;
        hoverTimer.current = window.setTimeout(() => setHovered(null), HOVER_HANDOFF_MS);
        return;
      }
      const show = (): void => {
        pendingHoverRef.current = null;
        hoverTimer.current = null;
        if (element.isConnected) setHovered({ id: row.childConversationId, element });
      };
      if (hoveredRef.current) show();
      else {
        pendingHoverRef.current = row.childConversationId;
        hoverTimer.current = window.setTimeout(show, HOVER_DELAY_MS);
      }
    },
    menu: (row, element, anchor) => {
      clearHoverTimer();
      setHovered(null);
      setMenu({ id: row.childConversationId, element, anchor });
    },
    hoverCardId: (row) => hovered?.id === row.childConversationId ? `${hoverIdPrefix}-hover` : undefined,
  }), [clearHoverTimer, commands, conversationId, hoverIdPrefix, hovered, nativeUnavailableReason, openNative, openTarget, panelUnavailableReason, preference, resolve, tasks]);

  const allRows = useMemo(() => [...groups.active, ...groups.previous], [groups]);
  const hoveredRow = hovered ? allRows.find(({ childConversationId }) => childConversationId === hovered.id) : undefined;
  const menuRow = menu ? allRows.find(({ childConversationId }) => childConversationId === menu.id) : undefined;
  const menuStateRef = useRef(menu);
  menuStateRef.current = menu;
  const closeMenu = useCallback((restoreFocus: boolean) => {
    const current = menuStateRef.current;
    menuOpenRef.current = false;
    setMenu(null);
    if (restoreFocus && current?.element.isConnected) current.element.focus({ preventScroll: true });
  }, []);

  const surface = useMemo<DelegationSurface>(() => ({
    conversationId,
    delegation,
    conversations,
    run,
    allowedCommands,
    openConversation: (childConversationId) => openTarget(childConversationId,
      availableDelegatedAgentTarget("primary", preference, Boolean(panelUnavailableReason)), false),
  }), [allowedCommands, conversationId, conversations, delegation, openTarget, panelUnavailableReason, preference, run]);

  const hasTasks = delegatedTaskCounts(delegation).total > 0;
  const parent = showParent ? groups.parent : null;
  if (!hasDelegatedAgentLineage({ ...groups, parent }) && !hasTasks) return null;
  const running = groups.active.filter(({ status }) => status === "running").length;
  const showHeading = parent !== null || groups.active.length > 0;
  const title = running > 0 ? `Lineage · ${running} running` : "Lineage";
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
            <TooltipButton
              type="button"
              className="delegated-agent-row"
              tooltip={`Delegated by ${parent.title}`}
              onClick={() => openAgent(parent.conversationId, "main")}
            >
              <span className="delegated-agent-icon"><CornerUpLeft size={16} aria-hidden="true" /></span>
              <span className="delegated-agent-title">{`Delegated by ${parent.title}`}</span>
            </TooltipButton>
          </li>
        </ul>
      )}
      {groups.active.length > 0 && <AgentList key={`${conversationId}:active`} rows={groups.active} label="Active agents" context={context} />}
      {groups.previous.length > 0 && <PreviousAgents key={`${conversationId}:previous`} rows={groups.previous} context={context} />}
      {hasTasks && <DelegatedTasksEntry key={`${conversationId}:tasks`} surface={surface} />}
      {(commands.error ?? openError) && (
        <p role="alert" className="delegated-agents-notice">
          <span>{commands.error ?? openError}</span>
          <button type="button" className="delegated-agents-notice-dismiss" onClick={() => {
            commands.clearError();
            setOpenError(null);
          }}>Dismiss</button>
        </p>
      )}
      {hoveredRow && hovered && hovered.element.isConnected && (
        <DelegatedAgentHoverCard
          id={`${hoverIdPrefix}-hover`}
          row={hoveredRow}
          anchor={hovered.element}
          task={hoveredRow.native ? undefined : tasks.get(hoveredRow.childConversationId)}
          note={unavailableReason(hoveredRow, context) ?? null}
        />
      )}
      {menuRow && menu && (
        <DelegatedAgentMenu
          row={menuRow}
          task={menuRow.native ? undefined : tasks.get(menuRow.childConversationId)}
          anchor={menu.anchor}
          parentConversationId={conversationId}
          panelUnavailableReason={menuRow.native ? nativeUnavailableReason : panelUnavailableReason}
          mainUnavailableReason={menuRow.native ? NATIVE_AGENT_MAIN_VIEW_REASON : menuRow.archived ? ARCHIVED_AGENT_MAIN_VIEW_REASON : undefined}
          stoppable={canStopRow(menuRow, commands)}
          commands={commands}
          onOpen={(target) => target === "primary" ? context.openAvailable(menuRow, target) : context.open(menuRow, target)}
          onStop={() => context.stop(menuRow)}
          onClose={closeMenu}
        />
      )}
    </section>
  );
}
