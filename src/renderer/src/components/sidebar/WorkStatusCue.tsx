import { useEffect, useLayoutEffect, useReducer, useState, useSyncExternalStore } from "react";
import {
  CircleCheck,
  CircleX,
  Clock,
  Hourglass,
  MessageCircleQuestion,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { formatRelativeTime, formatWorkAge } from "../../lib/format";
import type { SidebarThreadStatus } from "../../utils/sidebarModel";
import { AgentPixelGrid } from "../AgentPixelGrid";
import type { ConversationLatestTurnSummary } from "@shared/contracts/app";
import { activeAgentPhase } from "../../utils/response-timeline/active-state";
import { useLiveAgentPhase } from "../working-indicator/liveAgentPhases";
import { WorkingOrb } from "../working-indicator/WorkingOrb";
import { useWorkingIndicator } from "../working-indicator/WorkingIndicatorContext";
import {
  orbMotionForPhase,
  resolveOrbMotion,
  usesOrbs,
  workingOrbSyncKey,
} from "../working-indicator/orbMotion";

const NO_ACTIVITIES: readonly never[] = [];

export type WorkUnreadMark = "done" | "unread";

type SettledCueStatus = Exclude<SidebarThreadStatus, "idle" | "working">;

const SETTLED_CUE_ICONS: Record<SettledCueStatus, LucideIcon> = {
  approval: ShieldAlert,
  input: MessageCircleQuestion,
  failed: CircleX,
  limited: Clock,
  completed: CircleCheck,
  waiting: Hourglass,
};

/** The label shows whole minutes, so a coarse refresh keeps it current. */
const ELAPSED_REFRESH_MS = 15_000;

const IDLE_REFRESH_MS = 60_000;
const idleClockListeners = new Set<() => void>();
let idleClockTimer = 0;

function subscribeIdleClock(onChange: () => void): () => void {
  idleClockListeners.add(onChange);
  if (idleClockListeners.size === 1) {
    idleClockTimer = window.setInterval(() => {
      for (const listener of idleClockListeners) listener();
    }, IDLE_REFRESH_MS);
  }
  return () => {
    idleClockListeners.delete(onChange);
    if (idleClockListeners.size === 0) window.clearInterval(idleClockTimer);
  };
}

function idleClockMinute(): number {
  return Math.floor(Date.now() / IDLE_REFRESH_MS);
}

function subscribeNothing(): () => void {
  return () => undefined;
}

function useIdleClock(active: boolean): void {
  const documentVisible = useDocumentVisibility();
  useSyncExternalStore(active && documentVisible ? subscribeIdleClock : subscribeNothing, idleClockMinute);
}

/**
 * The status each thread was last shown with. Module scope keeps it across
 * the remounts a virtualized list performs while scrolling, so only a status
 * the user has not seen yet plays its arrival cue, and nothing replays on the
 * first render after launch.
 */
const lastShownStatus = new Map<string, SidebarThreadStatus>();
const MAX_REMEMBERED_STATUSES = 1_024;

function useStatusArrival(conversationId: string, status: SidebarThreadStatus): boolean {
  const [arrivedStatus, setArrivedStatus] = useState<SidebarThreadStatus | null>(null);
  useLayoutEffect(() => {
    const previous = lastShownStatus.get(conversationId);
    lastShownStatus.delete(conversationId);
    lastShownStatus.set(conversationId, status);
    // An evicted row uses first-render semantics when revisited: no false pop.
    if (lastShownStatus.size > MAX_REMEMBERED_STATUSES) {
      const oldest = lastShownStatus.keys().next().value;
      if (oldest !== undefined) lastShownStatus.delete(oldest);
    }
    if (previous !== undefined && previous !== status) setArrivedStatus(status);
  }, [conversationId, status]);
  return arrivedStatus === status;
}

function useCoarseClock(active: boolean): void {
  const documentVisible = useDocumentVisibility();
  const [, tick] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!active || !documentVisible) return;
    tick();
    const timer = window.setInterval(tick, ELAPSED_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [active, documentVisible]);
}

/**
 * The trailing status of a Work row. Only Working moves: it shows the chat's
 * pixel glyph and how long the run has been going. Every other status sits
 * still after one short arrival cue.
 */
export function WorkStatusCue({
  conversationId,
  status,
  label,
  updatedAt,
  workingSince,
  latestTurn = null,
  unreadMark = null,
}: {
  conversationId: string;
  status: SidebarThreadStatus;
  label: string;
  updatedAt: string;
  /** Start of the running workspace run, when the snapshot knows it. */
  workingSince: string | null;
  latestTurn?: Pick<ConversationLatestTurnSummary, "id" | "status" | "runState"> | null;
  unreadMark?: WorkUnreadMark | null;
}): React.JSX.Element {
  const indicator = useWorkingIndicator();
  const livePhase = useLiveAgentPhase(
    conversationId,
    usesOrbs(indicator) && status === "working" ? latestTurn?.id : null,
  );
  const arrived = useStatusArrival(conversationId, status);
  const showsTime = (status === "idle" && unreadMark !== "unread") || (status === "completed" && !unreadMark);
  useCoarseClock(status === "working" && workingSince !== null);
  useIdleClock(showsTime);

  if (status === "idle" && unreadMark === "unread") {
    return (
      <span className="activity-thread-status-label" data-work-unread="">
        <span data-work-status="unread"><span className="work-status-dot" /></span>
        Unread
      </span>
    );
  }

  if (showsTime) {
    return (
      <time dateTime={updatedAt} title={formatRelativeTime(updatedAt)}>
        {formatWorkAge(updatedAt)}
      </time>
    );
  }

  if (status === "working") {
    const elapsed = workingSince ? formatWorkAge(workingSince) : null;
    const showElapsed = elapsed !== null && elapsed !== "now";
    return (
      <span
        className="activity-thread-status-label"
        data-work-elapsed={showElapsed ? "" : undefined}
      >
        <span data-work-status="working">
          {usesOrbs(indicator) ? (
            <WorkingOrb
              size={14}
              syncKey={workingOrbSyncKey(conversationId)}
              {...resolveOrbMotion(indicator, orbMotionForPhase(livePhase ?? (latestTurn
                ? activeAgentPhase({
                    turn: { agentTurn: latestTurn, activities: NO_ACTIVITIES },
                    streamingChannel: null,
                  })
                : "working")))}
            />
          ) : <AgentPixelGrid animated rhythm="orbit" />}
        </span>
        <span className="work-status-word">{label}</span>
        {showElapsed ? (
          <>
            <span className="work-status-separator">·</span>
            <span className="work-status-elapsed">{elapsed}</span>
          </>
        ) : null}
      </span>
    );
  }

  const Icon = SETTLED_CUE_ICONS[status as SettledCueStatus];
  return (
    <span className="activity-thread-status-label" data-work-unread={unreadMark ? "" : undefined}>
      <span data-work-status={status} data-work-arrival={arrived ? "" : undefined}>
        <Icon size={14} />
      </span>
      {status === "completed" && unreadMark === "unread" ? "Unread" : label}
    </span>
  );
}
