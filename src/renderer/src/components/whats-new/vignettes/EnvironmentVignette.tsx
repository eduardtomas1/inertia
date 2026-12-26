import {
  CalendarDays,
  ChevronDown,
  Clock,
  Diff,
  Ellipsis,
  FolderClosed,
  Gauge,
  GitBranch,
  GitCommitHorizontal,
  Laptop,
} from "lucide-react";

import { VignetteMeter, VignetteStage, VignetteSurface } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";

type EnvironmentScene = "checkout" | "session" | "weekly" | "context" | "reset";

const METERS_SHOWN: Record<EnvironmentScene, number> = {
  checkout: 0,
  session: 1,
  weekly: 2,
  context: 3,
  reset: 0,
};

export const ENVIRONMENT_TIMELINE: VignetteTimeline<EnvironmentScene> = {
  scenes: [
    ["checkout", 1_200],
    ["session", 750],
    ["weekly", 750],
    ["context", 2_600],
    ["reset", 480],
  ],
  still: "context",
};

export function EnvironmentVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(ENVIRONMENT_TIMELINE, playing);
  const shown = METERS_SHOWN[scene];
  return (
    <VignetteStage name="environment" scene={scene}>
      <div className="vg-reel">
        <VignetteSurface className="vg-env">
          <span className="vg-env-row is-header">
            <Laptop size={14} />
            <b>This computer</b>
            <ChevronDown size={14} />
          </span>
          <span className="vg-env-row"><FolderClosed size={14} /><span>Local checkout</span></span>
          <span className="vg-env-row">
            <GitBranch size={14} />
            <b>main</b>
            <GitCommitHorizontal size={14} />
            <Ellipsis size={14} />
          </span>
          <span className="vg-env-row">
            <Diff size={14} />
            <span>Changes</span>
            <code className="is-added">+22</code>
            <code>−0</code>
          </span>
          <div className="vg-env-meters" style={{ maxHeight: shown * 30 + (shown > 0 ? 9 : 0) }}>
            <VignetteMeter icon={<Clock size={14} />} label="Session" percent={62} suffix="left" shown={shown >= 1} />
            <VignetteMeter icon={<CalendarDays size={14} />} label="Weekly" percent={39} suffix="left" shown={shown >= 2} />
            <VignetteMeter icon={<Gauge size={14} />} label="Context" percent={16} track shown={shown >= 3} />
          </div>
        </VignetteSurface>
      </div>
    </VignetteStage>
  );
}
