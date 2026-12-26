import { useEffect, useState } from "react";
import { PROVIDER_ACTIVITY_PUBLISH_INTERVAL_MS, type AgentRunState } from "@shared/run-state";

import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { LiveElapsed } from "../LiveElapsed";
import { AgentPixelLoader } from "../working-indicator/AgentPixelLoader";
import { useLiveAgentPhase } from "../working-indicator/liveAgentPhases";
import { StatusItem } from "./StatusSurface";
import {
  runStateExpectsProviderOutput,
  workingPhaseForRunState,
  workingStatusAnimated,
  workingStatusTitle,
} from "./workingPhase";

export const PROVIDER_SILENCE_NOTICE_MS = 3 * 60_000;

function useProviderSilenceMinutes(activityAt: string | null): number | null {
  const [now, setNow] = useState(Date.now());
  const documentVisible = useDocumentVisibility();
  useEffect(() => {
    if (!documentVisible || activityAt === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [activityAt, documentVisible]);
  if (activityAt === null) return null;
  const silentMs = now - Date.parse(activityAt) - PROVIDER_ACTIVITY_PUBLISH_INTERVAL_MS;
  return silentMs >= PROVIDER_SILENCE_NOTICE_MS ? Math.floor(silentMs / 60_000) : null;
}

export function WorkingStatus({
  conversationId,
  turnId,
  runState,
  startedAt,
  excludedMs,
  providerActivityAt,
}: {
  conversationId: string;
  turnId: string;
  runState: AgentRunState;
  startedAt: string;
  excludedMs: number;
  providerActivityAt: string | null;
}): React.JSX.Element {
  const phase = useLiveAgentPhase(conversationId, turnId) ?? workingPhaseForRunState(runState);
  const silentMinutes = useProviderSilenceMinutes(
    runStateExpectsProviderOutput(runState) ? providerActivityAt : null,
  );
  const title = workingStatusTitle(phase);
  return (
    <StatusItem
      id={`working:${turnId}`}
      kind={silentMinutes === null ? "working" : "silent"}
      icon={<AgentPixelLoader animated={workingStatusAnimated(phase)} phase={phase} conversationId={conversationId} />}
      title={title}
      announcement={silentMinutes === null ? title : `${title}. No recent output.`}
      detail={(
        <>
          <LiveElapsed startedAt={startedAt} excludedMs={excludedMs} />
          {silentMinutes !== null && <span className="status-detail-note">No output for {silentMinutes} min</span>}
        </>
      )}
      attributes={{ "data-working-phase": phase }}
    />
  );
}
