import { useState } from "react";
import { ArrowUp, ChevronDown, CloudCog, Ellipsis, Gauge, GitBranch, Paperclip, Square, type LucideIcon } from "lucide-react";
import { ACCESS_MODE_LABELS, INTERACTION_MODE_LABELS } from "@shared/access-labels";
import type { AgentApprovalRequest } from "@shared/contracts";

import { ApprovalStatus } from "../../status-surface/ApprovalStatus";
import { StatusSurface, StatusSurfaceProvider } from "../../status-surface/StatusSurface";
import { WorkingStatus } from "../../status-surface/WorkingStatus";
import { IconButton } from "../../ui";
import { ContextRing } from "../../usage/ContextRing";
import { VignetteStage } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";
import { SettingChevron } from "../../composer/SettingChevron";
import "../../composer/ComposerSurface.css";
import "../../composer/ComposerContextStrip.css";
import "../../composer/SendButton.css";

type StatusScene = "rest" | "working" | "approval" | "resumed";

const CONVERSATION_ID = "whats-new:status";
const TURN_ID = "whats-new:turn";
const WORKED_MS = 42_000;
const BRANCH = "main";
const CONTEXT = { quality: "current", remainingPercent: 66, valueLabel: "66%", accessibleLabel: "66% left" } as const;

const APPROVAL = {
  id: "whats-new:approval",
  conversationId: CONVERSATION_ID,
  turnId: TURN_ID,
  kind: "command",
  title: "Publish the staging build",
  detail: null,
  command: "./scripts/publish.sh staging",
  cwd: "~/work/storefront",
  reason: "Uploads the build to the staging site.",
  networkScope: null,
  permissionRoots: [],
  availableDecisions: ["approve", "deny"],
} as unknown as AgentApprovalRequest;

export const STATUS_TIMELINE: VignetteTimeline<StatusScene> = {
  scenes: [
    ["rest", 1_100],
    ["working", 1_900],
    ["approval", 3_200],
    ["resumed", 1_500],
  ],
  still: "approval",
};

const settle = (): Promise<void> => Promise.resolve();

function Setting({ name, control, icon: Icon, value }: {
  name: string;
  control: string;
  icon?: LucideIcon;
  value: string;
}): React.JSX.Element {
  return (
    <div className={control}>
      <button type="button" className="composer-pill composer-setting-trigger composer-chip" data-composer-setting={name}>
        {Icon && <Icon className="composer-setting-icon" size={16} />}
        <span className="composer-setting-value">{value}</span>
        <SettingChevron />
      </button>
    </div>
  );
}

export function StatusVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(STATUS_TIMELINE, playing);
  const [startedAt] = useState(() => new Date(Date.now() - WORKED_MS).toISOString());
  const running = scene !== "rest";
  const SendIcon = running ? Square : ArrowUp;
  return (
    <VignetteStage name="status" scene={scene}>
      <div className="composer-shell">
        <StatusSurfaceProvider scope={CONVERSATION_ID}>
          {running && (
            <WorkingStatus
              conversationId={CONVERSATION_ID}
              turnId={TURN_ID}
              runState="running"
              startedAt={startedAt}
              excludedMs={0}
              providerActivityAt={null}
            />
          )}
          {scene === "approval" && <ApprovalStatus request={APPROVAL} onRespond={settle} />}
          <StatusSurface />
          <section className="composer">
            <span className="composer-surface" />
            <div className="composer-input-zone">
              <textarea rows={1} readOnly placeholder="Follow up." />
            </div>
            <div className="composer-toolbar">
              <div className="composer-primary-rail">
                <div className="composer-options">
                  <div className="model-chooser-anchor">
                    <button type="button" className="selected-model-chip">
                      <span className="selected-model-chip-glyph"><CloudCog size={14} /></span>
                      <span className="selected-model-chip-label">Local model</span>
                      <ChevronDown className="selected-model-chip-chevron" size={14} />
                    </button>
                  </div>
                  <div className="composer-setting-family">
                    <Setting name="reasoning" control="composer-setting-control composer-reasoning-control" icon={Gauge} value="High" />
                  </div>
                </div>
                <div className="composer-actions">
                  <button type="button" className="usage-popover-trigger">
                    <ContextRing context={CONTEXT} quotaRefreshing={false} />
                  </button>
                </div>
                <IconButton label="More tools" className="composer-tools-toggle"><Ellipsis size={16} /></IconButton>
                <div className="composer-attach-actions">
                  <IconButton label="Attach"><Paperclip size={16} /></IconButton>
                </div>
              </div>
              <div className="composer-input-actions">
                <button
                  type="button"
                  className={`icon-button send-button${running ? " stop-button" : ""}`}
                  data-motion-state={running ? "stop" : "send"}
                  aria-disabled={!running || undefined}
                >
                  <SendIcon className="composer-send-motion-icon" size={16} />
                </button>
              </div>
              <div className="composer-context-strip" data-running={running ? "true" : undefined}>
                <div className="composer-setting-family composer-run-settings">
                  <Setting name="access" control="composer-setting-control composer-access-control" value={ACCESS_MODE_LABELS.supervised} />
                  <Setting name="mode" control="composer-setting-control composer-mode-control" value={INTERACTION_MODE_LABELS.build} />
                </div>
                <div className="composer-checkout-context" data-checkout-context="branch">
                  <div className="composer-branch-control">
                    <span className="composer-checkout-branch composer-chip">
                      <GitBranch className="composer-setting-icon" size={16} />
                      <code translate="no">{BRANCH}</code>
                      <SettingChevron />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </StatusSurfaceProvider>
      </div>
    </VignetteStage>
  );
}
