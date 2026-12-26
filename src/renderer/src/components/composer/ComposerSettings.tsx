import { accessModeUnavailableReason, effectiveAccessMode } from "@shared/access-modes";
import { Check, CodeXml, Eye, Gauge, ListChecks, Shield, Zap } from "lucide-react";
import clsx from "clsx";
import type {
  Conversation,
  InteractionMode,
} from "@shared/contracts";
import {
  accessOptions,
  menuId,
  RESPONSE_SPEED_LABEL,
} from "./config";
import { TooltipButton } from "../TooltipButton";
import { ComposerResponseSpeedOptions } from "./ComposerResponseSpeedOptions";
import { useWatcherRunLock, WATCHER_RUN_LOCK_LABEL } from "../watcher/watcherContext";
import type { ComposerMenuController } from "./useComposerMenus";
import type { ComposerLabelStep } from "./useComposerLabelRoom";
import { ComposerErpBuildControl } from "./ComposerErpBuildControl";

export interface ComposerSettingsModel {
  reasoningOptions: ReadonlyArray<{
    value: string;
    label: string;
    description: string;
  }>;
  defaultReasoningEffort: string;
  fastMode?: {
    providerValue: string;
    label: string;
    description: string;
    isDefault: boolean;
  } | null;
}

type ComposerSettingsPart = "model" | "access" | "mode";

const PART_LABEL: Record<ComposerSettingsPart, string> = {
  model: "Composer settings",
  access: "Run settings",
  mode: "Work mode settings",
};

interface ComposerSettingsProps {
  selectedModel: ComposerSettingsModel | undefined;
  selectedReasoning: string;
  reasoningLabel: string;
  selectedFastMode: boolean;
  conversation: Conversation;
  disabled: boolean;
  running: boolean;
  menuController: ComposerMenuController;
  onUpdateReasoningEffort: (reasoningEffort: string) => Promise<void>;
  onUpdateFastMode: (enabled: boolean) => Promise<void>;
  onUpdateConversation: (
    update: Partial<Pick<
      Conversation,
      "interactionMode" | "accessMode"
    >>,
  ) => Promise<void>;
  conversationUpdatePending: boolean;
  compact?: ReadonlySet<ComposerLabelStep>;
  part: ComposerSettingsPart;
}

const NOTHING_COMPACT: ReadonlySet<ComposerLabelStep> = new Set();

export function ComposerSettings({
  selectedModel,
  selectedReasoning,
  reasoningLabel,
  selectedFastMode,
  conversation,
  disabled,
  running: _running,
  menuController,
  onUpdateReasoningEffort,
  onUpdateFastMode,
  onUpdateConversation,
  conversationUpdatePending,
  compact = NOTHING_COMPACT,
  part,
}: ComposerSettingsProps): React.JSX.Element | null {
  const {
    menu,
    toggleMenu,
    dismissMenu,
    setMenuTrigger,
    setMenuPopover,
    handleComposerMenuNavigation,
    handleComposerMenuTriggerKeyDown,
  } = menuController;
  const effectiveAccess = effectiveAccessMode(conversation.providerId, conversation.accessMode);
  const access = accessOptions.find(
    (item) => item.value === effectiveAccess,
  ) ?? accessOptions[2]!;
  const fastMode = selectedModel?.fastMode ?? null;
  const showResponseSpeed = fastMode !== null || selectedFastMode;
  const responseSpeedLabel = selectedFastMode
    ? "Fast"
    : "Standard";
  const runLocked = useWatcherRunLock(conversation.id);
  if (part === "access" && runLocked) return null;
  return (
    <div
      className={clsx("composer-setting-family", part === "access" && "composer-run-settings")}
      role="group"
      aria-label={PART_LABEL[part]}
    >
      {part === "model" && selectedModel && selectedModel.reasoningOptions.length > 0 && (
        <div className="popover-anchor composer-setting-control composer-reasoning-control">
          <TooltipButton
            ref={(node) => setMenuTrigger("reasoning", node)}
            type="button"
            className={clsx(
              "composer-pill composer-setting-trigger composer-chip",
              menu === "reasoning" && "is-active",
            )}
            aria-label={`Choose reasoning level. Current level: ${reasoningLabel}.`}
            aria-haspopup="menu"
            aria-controls={menuId("reasoning")}
            aria-expanded={menu === "reasoning"}
            disabled={disabled || conversationUpdatePending}
            tooltip={compact.has("effort") ? `Reasoning: ${reasoningLabel}` : ""}
            describeTooltip={false}
            data-composer-setting="reasoning"
            onClick={() => toggleMenu("reasoning")}
            onKeyDown={(event) => handleComposerMenuTriggerKeyDown("reasoning", event)}
          >
            <Gauge
              className="composer-setting-icon"
              size={14}
              aria-hidden="true"
            />
            <span className="composer-setting-value">{reasoningLabel}</span>
          </TooltipButton>
          {menu === "reasoning" && (
            <div
              ref={(node) => setMenuPopover("reasoning", node)}
              id={menuId("reasoning")}
              className="composer-popover composer-setting-popover option-popover reasoning-popover"
              role="menu"
              aria-label="Reasoning level"
              onKeyDown={handleComposerMenuNavigation}
            >
              {selectedModel.reasoningOptions.map((option) => (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={selectedReasoning === option.value}
                  key={option.value}
                  disabled={conversationUpdatePending}
                  onClick={() => {
                    void onUpdateReasoningEffort(option.value).then(
                      () => dismissMenu("selection"),
                      () => undefined,
                    );
                  }}
                >
                  <span>
                    <strong>
                      {option.label}
                      {option.value === selectedModel.defaultReasoningEffort
                        ? " · Default"
                        : ""}
                    </strong>
                  </span>
                  {selectedReasoning === option.value && <Check className="composer-option-check" size={14} aria-hidden="true" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {part === "model" && showResponseSpeed && (
        <div className="popover-anchor composer-setting-control composer-speed-control">
          <TooltipButton
            ref={(node) => setMenuTrigger("speed", node)}
            type="button"
            className={clsx(
              "composer-pill composer-setting-trigger composer-chip",
              menu === "speed" && "is-active",
            )}
            aria-label={`Choose response speed. Current speed: ${responseSpeedLabel}.`}
            aria-haspopup="menu"
            aria-controls={menuId("speed")}
            aria-expanded={menu === "speed"}
            disabled={disabled || conversationUpdatePending}
            tooltip={compact.has("effort") ? `${RESPONSE_SPEED_LABEL}: ${responseSpeedLabel}` : ""}
            describeTooltip={false}
            data-composer-setting="speed"
            onClick={() => toggleMenu("speed")}
            onKeyDown={(event) => handleComposerMenuTriggerKeyDown("speed", event)}
          >
            <Zap className="composer-setting-icon" size={14} aria-hidden="true" />
            <span className="composer-setting-value">{responseSpeedLabel}</span>
          </TooltipButton>
          {menu === "speed" && (
            <div
              ref={(node) => setMenuPopover("speed", node)}
              id={menuId("speed")}
              className="composer-popover composer-setting-popover option-popover response-speed-popover"
              role="menu"
              aria-label={RESPONSE_SPEED_LABEL}
              onKeyDown={handleComposerMenuNavigation}
            >
              <ComposerResponseSpeedOptions
                fastMode={fastMode}
                selectedFastMode={selectedFastMode}
                pending={conversationUpdatePending}
                onUpdate={onUpdateFastMode}
                onSelected={() => dismissMenu("selection")}
              />
            </div>
          )}
        </div>
      )}
      {part === "mode" && runLocked && (
        <span className="composer-pill composer-chip composer-run-lock" data-composer-setting="run-lock"
          title={compact.has("mode") ? WATCHER_RUN_LOCK_LABEL : undefined}>
          <Eye className="composer-setting-icon" size={14} aria-hidden="true" />
          <span className="composer-setting-value">{WATCHER_RUN_LOCK_LABEL}</span>
        </span>
      )}
      {part === "access" && (
        <>
          <div className="popover-anchor composer-setting-control access-control composer-access-control">
            <TooltipButton
              ref={(node) => setMenuTrigger("access", node)}
              type="button"
              className={clsx(
                "composer-pill composer-setting-trigger composer-chip",
                menu === "access" && "is-active",
              )}
              aria-label={`Choose project access. Current access: ${access.label}.`}
              aria-haspopup="menu"
              aria-controls={menuId("access")}
              aria-expanded={menu === "access"}
              disabled={disabled || conversationUpdatePending}
              tooltip={compact.has("access") ? `Access: ${access.label}` : ""}
              describeTooltip={false}
              data-composer-setting="access"
              onClick={() => toggleMenu("access")}
              onKeyDown={(event) =>
                handleComposerMenuTriggerKeyDown("access", event)}
            >
              <Shield className="composer-setting-icon" size={14} aria-hidden="true" />
              <span className="composer-setting-value">{access.label}</span>
            </TooltipButton>
            {menu === "access" && (
              <div
                ref={(node) => setMenuPopover("access", node)}
                id={menuId("access")}
                className="composer-popover composer-setting-popover access-popover"
                role="menu"
                aria-label="Project access"
                onKeyDown={handleComposerMenuNavigation}
              >
                {accessOptions.map((option) => {
                  const unavailable = accessModeUnavailableReason(conversation.providerId, option.value);
                  return (
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={effectiveAccess === option.value}
                      key={option.value}
                      disabled={conversationUpdatePending || unavailable !== null}
                      onClick={() => {
                        void onUpdateConversation({ accessMode: option.value }).then(
                          () => dismissMenu("selection"),
                          () => undefined,
                        );
                      }}
                    >
                      <span>
                        <strong>{option.label}</strong>
                        <small>{unavailable ?? option.description}</small>
                      </span>
                      {effectiveAccess === option.value && <Check className="composer-option-check" size={14} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <ComposerErpBuildControl
            conversation={conversation}
            compact={compact.has("access")}
            disabled={disabled}
            menuController={menuController}
          />
        </>
      )}
      {part === "mode" && !runLocked && (
        <div className="popover-anchor composer-setting-control composer-mode-control">
          <TooltipButton
            ref={(node) => setMenuTrigger("mode", node)}
            type="button"
            className={clsx(
              "composer-pill composer-setting-trigger composer-chip",
              menu === "mode" && "is-active",
            )}
            aria-label={`Choose work mode. Current mode: ${
              conversation.interactionMode === "build" ? "Build" : "Plan"
            }.`}
            aria-haspopup="menu"
            aria-controls={menuId("mode")}
            aria-expanded={menu === "mode"}
            disabled={disabled || conversationUpdatePending}
            tooltip={compact.has("mode") ? `Work mode: ${conversation.interactionMode === "build" ? "Build" : "Plan"}` : ""}
            describeTooltip={false}
            data-composer-setting="mode"
            onClick={() => toggleMenu("mode")}
            onKeyDown={(event) =>
              handleComposerMenuTriggerKeyDown("mode", event)}
          >
            {conversation.interactionMode === "build"
              ? <CodeXml className="composer-setting-icon" size={14} aria-hidden="true" />
              : <ListChecks className="composer-setting-icon" size={14} aria-hidden="true" />}
            <span className="composer-setting-value">
              {conversation.interactionMode === "build" ? "Build" : "Plan"}
            </span>
          </TooltipButton>
          {menu === "mode" && (
            <div
              ref={(node) => setMenuPopover("mode", node)}
              id={menuId("mode")}
              className="composer-popover composer-setting-popover option-popover composer-mode-popover"
              role="menu"
              aria-label="Work mode"
              onKeyDown={handleComposerMenuNavigation}
            >
              {(["build", "plan"] as InteractionMode[]).map((mode) => (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={conversation.interactionMode === mode}
                  key={mode}
                  disabled={conversationUpdatePending}
                  onClick={() => {
                    void onUpdateConversation({ interactionMode: mode }).then(
                      () => dismissMenu("selection"),
                      () => undefined,
                    );
                  }}
                >
                  <span>
                    <strong>{mode === "build" ? "Build" : "Plan"}</strong>
                    <small>{mode === "build" ? "Work directly in the project" : "Inspect and propose steps first"}</small>
                  </span>
                  {conversation.interactionMode === mode && <Check className="composer-option-check" size={14} aria-hidden="true" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
