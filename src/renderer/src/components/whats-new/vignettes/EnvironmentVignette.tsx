import { Ellipsis, FileDiff, Folder, GitBranch, GitCommitHorizontal, Laptop, Plus } from "lucide-react";

import type { ContextCompactionControl } from "../../../utils/contextCompactionControl";
import type { EnvironmentUsageSummary } from "../../../utils/environmentSummary";
import { IconButton } from "../../ui";
import { ChatDetailsMeters } from "../../workspace-header/details/ChatDetailsMeters";
import { VignetteStage } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";
import "../../workspace-header/details/ChatDetailsCard.css";

type EnvironmentScene = "card" | "early" | "midway" | "late";

const HOUR_MS = 3_600_000;
const SESSION_RESET = new Date(Date.now() + 3 * HOUR_MS).toISOString();
const WEEKLY_RESET = new Date(Date.now() + 96 * HOUR_MS).toISOString();
const nothing = (): void => undefined;
const COMPACTION: ContextCompactionControl = { state: "ready", reason: null, run: () => Promise.resolve({ message: "" }) };

function usage(sessionLeft: number, weeklyLeft: number, contextLeft: number): EnvironmentUsageSummary {
  return {
    providerId: null,
    providerLabel: "Usage",
    modelNames: [],
    context: { quality: "current", remainingPercent: contextLeft, valueLabel: "", accessibleLabel: "", updatedAt: null },
    quota: {
      freshness: "current",
      source: "selected-route",
      updatedAt: null,
      limits: [
        { id: "session", label: "Session", remainingPercent: sessionLeft, windowMinutes: 300, resetsAt: SESSION_RESET },
        { id: "weekly", label: "Weekly", remainingPercent: weeklyLeft, windowMinutes: 10_080, resetsAt: WEEKLY_RESET },
      ],
    },
  };
}

const USAGE: Record<EnvironmentScene, EnvironmentUsageSummary | null> = {
  card: null,
  early: usage(94, 97, 91),
  midway: usage(78, 93, 66),
  late: usage(62, 89, 42),
};

export const ENVIRONMENT_TIMELINE: VignetteTimeline<EnvironmentScene> = {
  scenes: [
    ["card", 1_000],
    ["early", 1_300],
    ["midway", 1_500],
    ["late", 2_600],
  ],
  still: "late",
};

export function EnvironmentVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(ENVIRONMENT_TIMELINE, playing);
  const summary = USAGE[scene];
  return (
    <VignetteStage name="environment" scene={scene}>
      <div className="chat-details-card">
        <div className="chat-details-scroll">
          <section className="chat-details-section chat-details-header">
            <div className="chat-details-row is-static">
              <Laptop size={16} className="chat-details-row-icon" />
              <span className="chat-details-row-label">storefront</span>
              <IconButton label="Open folder" className="chat-details-row-action"><Folder size={16} /></IconButton>
            </div>
          </section>
          <div className="chat-details-section">
            <section className="chat-details-rows">
              <div className="chat-details-row-group">
                <button type="button" className="chat-details-row">
                  <GitBranch size={16} className="chat-details-row-icon" />
                  <span className="chat-details-row-label">main</span>
                  <span className="chat-details-row-trailing">↑2</span>
                </button>
                <IconButton label="Commit" className="chat-details-row-action"><GitCommitHorizontal size={16} /></IconButton>
                <IconButton label="More Git actions" className="chat-details-row-action"><Ellipsis size={16} /></IconButton>
              </div>
              <button type="button" className="chat-details-row" data-chat-details-changes="Uncommitted">
                <FileDiff size={16} className="chat-details-row-icon" />
                <span className="chat-details-row-label">Changes</span>
                <span className="chat-details-row-stat">
                  <span className="stat-additions">+16</span>
                  <span className="stat-deletions">−1</span>
                </span>
              </button>
            </section>
            <button type="button" className="chat-details-row is-muted">
              <Plus size={16} className="chat-details-row-icon" />
              <span className="chat-details-row-label">Add action</span>
            </button>
          </div>
          <ChatDetailsMeters usage={summary && { summary, onOpen: nothing, compaction: COMPACTION }} />
        </div>
      </div>
    </VignetteStage>
  );
}
