import { useRef, useState } from "react";
import { CloudCog, CodeXml, Ellipsis, Gauge, GitBranch, Plus, Shield, type LucideIcon } from "lucide-react";
import { ACCESS_MODE_LABELS, INTERACTION_MODE_LABELS } from "@shared/access-labels";
import type { AgentApprovalRequest } from "@shared/contracts";

import { useComposerLabelRoom } from "../../composer/useComposerLabelRoom";
import { InertiaMorphIcon } from "../../motion/InertiaMorphIcon";
import { arrowUpMorphIcon, squareMorphIcon } from "../../motion/lucideMorphData";
import { ApprovalStatus } from "../../status-surface/ApprovalStatus";
import { StatusSurface, StatusSurfaceProvider } from "../../status-surface/StatusSurface";
import { WorkingStatus } from "../../status-surface/WorkingStatus";
import { IconButton } from "../../ui";
import { ContextRing } from "../../UsageIndicator";
import { VignetteStage } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";
import "../../composer/ComposerFooter.css";
import "../../composer/ComposerSurface.css";
import "../../composer/SendButton.css";

type ComposerScene = "rest" | "working" | "approval" | "resumed";

const CONVERSATION_ID = "whats-new:composer";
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

export const COMPOSER_TIMELINE: VignetteTimeline<ComposerScene> = {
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
  icon: LucideIcon;
  value: string;
}): React.JSX.Element {
  return (
    <div className={control}>
      <button type="button" className="composer-pill composer-setting-trigger composer-chip" data-composer-setting={name}>
        <Icon className="composer-setting-icon" size={14} />
        <span className="composer-setting-value">{value}</span>
      </button>
    </div>
  );
}

export function ComposerVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(COMPOSER_TIMELINE, playing);
  const [startedAt] = useState(() => new Date(Date.now() - WORKED_MS).toISOString());
  const toolbarRef = useRef<HTMLDivElement>(null);
  useComposerLabelRoom(toolbarRef, BRANCH);
  const running = scene !== "rest";
  const sendState = running ? "stop" : "send";
  return (
    <VignetteStage name="composer" scene={scene}>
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
            <div className="composer-entry">
              <div className="composer-attach-actions">
                <IconButton label="Attach"><Plus size={16} /></IconButton>
              </div>
              <div className="composer-input-zone">
                <textarea rows={1} readOnly placeholder="Follow up." />
              </div>
              <div className="composer-input-actions">
                <button
                  type="button"
                  className={`icon-button send-button${running ? " stop-button" : ""}`}
                  data-motion-state={sendState}
                  aria-disabled={!running || undefined}
                >
                  <InertiaMorphIcon
                    className="composer-send-motion-icon"
                    icon={running ? squareMorphIcon : arrowUpMorphIcon}
                    iconState={sendState}
                    size={16}
                  />
                </button>
              </div>
            </div>
            <div ref={toolbarRef} className="composer-toolbar">
              <div className="composer-context-rail">
                <div className="composer-checkout-context" data-checkout-context="branch">
                  <div className="composer-branch-control">
                    <span className="composer-checkout-branch composer-chip">
                      <GitBranch className="composer-setting-icon" size={14} />
                      <code translate="no">{BRANCH}</code>
                    </span>
                  </div>
                </div>
                <div className="composer-setting-family">
                  <Setting name="mode" control="composer-setting-control composer-mode-control" icon={CodeXml} value={INTERACTION_MODE_LABELS.build} />
                </div>
              </div>
              <div className="composer-primary-rail">
                <div className="composer-options">
                  <div className="model-chooser-anchor">
                    <button type="button" className="selected-model-chip">
                      <span className="selected-model-chip-glyph"><CloudCog size={14} /></span>
                      <span className="selected-model-chip-label">Local model</span>
                    </button>
                  </div>
                  <div className="composer-setting-family">
                    <Setting name="reasoning" control="composer-setting-control composer-reasoning-control" icon={Gauge} value="High" />
                  </div>
                  <div className="composer-setting-family composer-run-settings">
                    <Setting name="access" control="composer-setting-control composer-access-control" icon={Shield} value={ACCESS_MODE_LABELS.supervised} />
                  </div>
                </div>
                <div className="composer-actions">
                  <button type="button" className="composer-pill composer-chip usage-popover-trigger">
                    <ContextRing context={CONTEXT} quotaRefreshing={false} />
                    <span className="usage-popover-trigger-value">{CONTEXT.valueLabel}</span>
                  </button>
                </div>
              </div>
              <div className="composer-tools-rail">
                <IconButton label="More tools" className="composer-tools-toggle"><Ellipsis size={14} /></IconButton>
              </div>
            </div>
          </section>
        </StatusSurfaceProvider>
      </div>
    </VignetteStage>
  );
}
