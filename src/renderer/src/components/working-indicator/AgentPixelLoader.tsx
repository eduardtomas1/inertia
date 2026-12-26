import type { ActiveAgentPhase } from "../../utils/response-timeline/active-state";
import { AgentPixelGrid } from "../AgentPixelGrid";
import { ContextCompactionIcon } from "../ContextCompactionIcon";
import { orbMotionForPhase, resolveOrbMotion, usesOrbs, workingOrbSyncKey } from "./orbMotion";
import { useWorkingIndicator } from "./WorkingIndicatorContext";
import { WorkingOrb } from "./WorkingOrb";

export function AgentPixelLoader({
  animated,
  phase,
  conversationId,
}: {
  animated: boolean;
  phase: ActiveAgentPhase;
  conversationId: string;
}): React.JSX.Element {
  const indicator = useWorkingIndicator();
  if (usesOrbs(indicator)) {
    const motion = resolveOrbMotion(indicator, orbMotionForPhase(phase));
    return (
      <WorkingOrb
        size={16}
        design={motion.design}
        pace={motion.pace}
        syncKey={workingOrbSyncKey(conversationId)}
      />
    );
  }
  if (phase === "compacting") return <ContextCompactionIcon />;
  return <AgentPixelGrid animated={animated} phase={phase} />;
}
