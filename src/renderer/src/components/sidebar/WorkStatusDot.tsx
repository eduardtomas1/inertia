import { useEffect, useLayoutEffect, useReducer, useState, useSyncExternalStore } from "react";
import type { ConversationLatestTurnSummary } from "@shared/contracts/app";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { formatRelativeTime, formatWorkAge } from "../../lib/format";
import type { SidebarThreadStatus } from "../../utils/sidebarModel";
import { activeAgentPhase } from "../../utils/response-timeline/active-state";
import { AgentPixelGrid } from "../AgentPixelGrid";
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
const ELAPSED_REFRESH_MS = 15_000;
const AGE_REFRESH_MS = 60_000;
const MAX_REMEMBERED_DOTS = 1_024;

export type WorkDotKind = "approval" | "input" | "failed" | "limited" | "unread" | "working" | "waiting";

export function workDotKind(status: SidebarThreadStatus, unread: boolean): WorkDotKind | null {
  if (status === "completed" || status === "idle") return unread ? "unread" : null;
  return status;
}

const ageClockListeners = new Set<() => void>();
let ageClockTimer = 0;

function subscribeAgeClock(onChange: () => void): () => void {
  ageClockListeners.add(onChange);
  if (ageClockListeners.size === 1) {
    ageClockTimer = window.setInterval(() => {
      for (const listener of ageClockListeners) listener();
    }, AGE_REFRESH_MS);
  }
  return () => {
    ageClockListeners.delete(onChange);
    if (ageClockListeners.size === 0) window.clearInterval(ageClockTimer);
  };
}

function ageClockMinute(): number {
  return Math.floor(Date.now() / AGE_REFRESH_MS);
}

function subscribeNothing(): () => void {
  return () => undefined;
}

function useAgeClock(active: boolean): void {
  const documentVisible = useDocumentVisibility();
  useSyncExternalStore(active && documentVisible ? subscribeAgeClock : subscribeNothing, ageClockMinute);
}

function useElapsedClock(active: boolean): void {
  const documentVisible = useDocumentVisibility();
  const [, tick] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!active || !documentVisible) return;
    tick();
    const timer = window.setInterval(tick, ELAPSED_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [active, documentVisible]);
}

const lastShownDot = new Map<string, WorkDotKind | null>();

function useDotArrival(conversationId: string, kind: WorkDotKind | null): boolean {
  const [arrived, setArrived] = useState<WorkDotKind | null>(null);
  useLayoutEffect(() => {
    const known = lastShownDot.has(conversationId);
    const previous = lastShownDot.get(conversationId);
    lastShownDot.delete(conversationId);
    lastShownDot.set(conversationId, kind);
    if (lastShownDot.size > MAX_REMEMBERED_DOTS) {
      const oldest = lastShownDot.keys().next().value;
      if (oldest !== undefined) lastShownDot.delete(oldest);
    }
    if (known && previous !== kind) setArrived(kind);
  }, [conversationId, kind]);
  return kind !== null && arrived === kind;
}

export function WorkRowTime({ updatedAt, workingSince }: {
  updatedAt: string;
  workingSince: string | null;
}): React.JSX.Element {
  useElapsedClock(workingSince !== null);
  useAgeClock(workingSince === null);
  const since = workingSince ?? updatedAt;
  return (
    <time className="activity-thread-time" dateTime={since} title={formatRelativeTime(since)}>
      {formatWorkAge(since)}
    </time>
  );
}

export function WorkStatusDot({
  conversationId,
  kind,
  latestTurn = null,
}: {
  conversationId: string;
  kind: WorkDotKind | null;
  latestTurn?: Pick<ConversationLatestTurnSummary, "id" | "status" | "runState"> | null;
}): React.JSX.Element | null {
  const indicator = useWorkingIndicator();
  const working = kind === "working";
  const livePhase = useLiveAgentPhase(conversationId, usesOrbs(indicator) && working ? latestTurn?.id : null);
  const arrived = useDotArrival(conversationId, kind);
  if (kind === null) return null;
  if (!working) {
    return (
      <span className="work-status-mark" data-work-status={kind} data-work-arrival={arrived ? "" : undefined}>
        <span className="work-status-dot" />
      </span>
    );
  }
  return (
    <span className="work-status-mark" data-work-status="working">
      {usesOrbs(indicator) ? (
        <WorkingOrb
          size={12}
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
  );
}
