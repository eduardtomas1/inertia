import { memo, Suspense, useCallback, useContext, useEffect, useId, useMemo, useRef } from "react";
import {
  ChevronDown,
  Ellipsis,
  Play,
  Wrench,
} from "lucide-react";
import clsx from "clsx";
import type {
  AgentTurn,
  AgentSkillSummary,
  AgentWorkflowSkillsCapability,
  Conversation,
  ModelBackendProfileView,
  ProjectAction,
  ProviderInfo,
  PromptPreset,
  ThreadUsageSnapshot,
  UsageDisplayMode,
} from "@shared/contracts";
import {
  modelSelectionUsesFastMode,
  routeSupportsNativeFastModeIdentity,
} from "../../../../shared/model-routing";
import type { ComposerModelRoute } from "../../utils/modelChooserRoutes";
import type { ModelSearchRoute } from "../../utils/modelSearch";
import {
  contextUsageQualityForTurn,
  usageQuotaSourceForSelection,
} from "../../utils/usageDisplay";
import { CheckoutBranchControlContext } from "../CheckoutBranchControl";
import type { CheckoutBranchMenuOpener } from "../checkoutBranchChip";
import { setComposerToolsOpen, useComposerToolsOpen } from "../../hooks/useComposerToolsOpen";
import { ModelChooser } from "../ModelChooser";
import { IconButton } from "../ui";
import { UsageIndicator } from "../UsageIndicator";
import { chatUsageModelNames } from "../../utils/usageWindowSelection";
import { menuId } from "./config";
import {
  ComposerSettings,
  type ComposerSettingsModel,
} from "./ComposerSettings";
import {
  ComposerAttachActions,
  ComposerMessageActions,
  type ComposerMessageActionsProps,
} from "./ComposerEntryActions";
import { ComposerContextStrip } from "./ComposerContextStrip";
import type { ComposerMenuController } from "./useComposerMenus";
import { useComposerChipFolding } from "./useComposerChipFolding";
import type { NewChatProjectPicker, PromptPresetCommandRunner } from "./types";
import type { PromptStashEntry } from "../../utils/promptStash";
import type { PromptCacheFacts } from "@shared/compact-on-return";
import { lazySurface } from "../lazySurface";
import { failedControl } from "../surfaceFailure";
import { failedComposerSurface } from "./composerSurfaceFailure";

const PromptStashMenu = lazySurface(async () => ({
  default: (await import("./PromptStashMenu")).PromptStashMenu,
}), failedControl("Scratch prompts"));
const PromptPresetMenu = lazySurface(async () => ({
  default: (await import("./PromptPresetMenu")).PromptPresetMenu,
}), failedControl("Prompt presets"));
const ComposerSkillsMenu = lazySurface(async () => ({
  default: (await import("./ComposerSkillsMenu")).ComposerSkillsMenu,
}), failedComposerSurface("Skills", ({ completion }) => typeof completion === "string"));
const ComposerMoreMenu = lazySurface(async () => ({
  default: (await import("./ComposerMoreMenu")).ComposerMoreMenu,
}), failedControl("More options"));

const COMPOSER_TOOL_MENUS: ReadonlySet<string> = new Set(["presets", "stash", "action"]);

export function composerCheckoutStrip({
  showCheckoutContext,
  scratchWorkspace,
  newChatProjectPicker,
  worktreePath,
  repository,
}: {
  showCheckoutContext: boolean;
  scratchWorkspace: boolean;
  newChatProjectPicker: boolean;
  worktreePath: string | null;
  repository: boolean;
}): "hidden" | "branch" | "context" {
  if (!showCheckoutContext) return "hidden";
  if (newChatProjectPicker) return "context";
  if (scratchWorkspace) return "hidden";
  if (worktreePath) return "context";
  return repository ? "branch" : "hidden";
}

export function composerCheckoutBranch(
  conversation: Pick<Conversation, "branch" | "worktreePath">,
  checkoutBranch: string | null | undefined,
): string | null {
  const liveBranch = checkoutBranch === null ? "Detached HEAD" : checkoutBranch;
  return (conversation.worktreePath
    ? conversation.branch ?? liveBranch
    : liveBranch ?? conversation.branch) ?? null;
}

export interface ComposerToolbarProps extends Omit<ComposerMessageActionsProps, "conversationId"> {
  actions: ProjectAction[];
  disabled: boolean;
  running: boolean;
  attachmentCount: number;
  attachmentDisabled: boolean;
  onChooseAttachments: () => Promise<void>;
  imageInputUnavailableReason: string | null;
  onRunAction: (action: ProjectAction) => void;
  skills: readonly AgentSkillSummary[];
  skillsCapability: AgentWorkflowSkillsCapability | null;
  skillsLoading: boolean;
  skillsError: string | null;
  skillQuery: string | null;
  skillListboxId: string;
  activeSkillId: string | null;
  onListSkills: (forceReload?: boolean) => Promise<void>;
  onInsertSkill: (skill: AgentSkillSummary) => void;
  promptPresets: readonly PromptPreset[];
  promptPresetsEnabled: boolean;
  promptStashEnabled: boolean;
  currentPrompt: string;
  onApplyPromptPreset: (preset: PromptPreset) => Promise<boolean>;
  onPromptPresetCommand: PromptPresetCommandRunner;
  promptStash: readonly PromptStashEntry[];
  canStashPrompt: boolean;
  promptStashBlockedReason: string | null;
  promptRestoreBlockedReason: (entry: PromptStashEntry) => string | null;
  onStashPrompt: () => void;
  onRestorePrompt: (entry: PromptStashEntry) => void;
  onRemoveStashedPrompt: (entryId: string) => void;
  onSetPromptRecurrence: (
    entryId: string,
    recurrence: PromptStashEntry["recurrence"],
  ) => void;
  modelRoutes: ComposerModelRoute[];
  selectedModelRoute: ModelSearchRoute;
  onChooseModelRoute: (route: ComposerModelRoute) => Promise<void>;
  selectedModel: ComposerSettingsModel | undefined;
  selectedReasoning: string;
  reasoningLabel: string;
  selectedFastMode: boolean;
  onUpdateReasoningEffort: (reasoningEffort: string) => Promise<void>;
  onUpdateFastMode: (enabled: boolean) => Promise<void>;
  conversation: Conversation;
  checkoutBranch?: string | null;
  showCheckoutContext: boolean;
  scratchWorkspace?: boolean;
  newChatProjectPicker?: NewChatProjectPicker;
  newChatCheckout?: boolean;
  onUpdateConversation: (
    update: Partial<Pick<
      Conversation,
      "reasoningEffort" | "interactionMode" | "accessMode" | "modelSelection"
    >>,
  ) => Promise<void>;
  conversationUpdatePending: boolean;
  menuController: ComposerMenuController;
  selectedProvider: ProviderInfo | undefined;
  selectedBackendProfile: ModelBackendProfileView | undefined;
  selectedIdentityLabel: string;
  usage: ThreadUsageSnapshot | null;
  usageDisplayMode: UsageDisplayMode;
  latestTurn: AgentTurn | null;
  onUsageDisplayModeChange: (mode: UsageDisplayMode) => void;
  promptCache?: Pick<PromptCacheFacts, "lastRequestStartedAt" | "lifetimeMs" | "source"> | null;
}

export const ComposerToolbar = memo(function ComposerToolbar({
  actions,
  disabled,
  running,
  attachmentCount,
  attachmentDisabled,
  onChooseAttachments,
  imageInputUnavailableReason,
  onRunAction,
  skills,
  skillsCapability,
  skillsLoading,
  skillsError,
  skillQuery,
  skillListboxId,
  activeSkillId,
  onListSkills,
  onInsertSkill,
  promptPresets,
  promptPresetsEnabled,
  promptStashEnabled,
  currentPrompt,
  onApplyPromptPreset,
  onPromptPresetCommand,
  promptStash,
  canStashPrompt,
  promptStashBlockedReason,
  promptRestoreBlockedReason,
  onStashPrompt,
  onRestorePrompt,
  onRemoveStashedPrompt,
  onSetPromptRecurrence,
  modelRoutes,
  selectedModelRoute,
  onChooseModelRoute,
  selectedModel,
  selectedReasoning,
  reasoningLabel,
  selectedFastMode,
  onUpdateReasoningEffort,
  onUpdateFastMode,
  conversation,
  checkoutBranch,
  showCheckoutContext,
  scratchWorkspace = false,
  newChatProjectPicker,
  newChatCheckout = false,
  onUpdateConversation,
  conversationUpdatePending,
  menuController,
  selectedProvider,
  selectedBackendProfile,
  selectedIdentityLabel,
  usage,
  usageDisplayMode,
  latestTurn,
  onUsageDisplayModeChange,
  promptCache = null,
  onQueueCommand,
  canSteer,
  onFocusInput,
  ...messageActions
}: ComposerToolbarProps): React.JSX.Element {
  const visibleCheckoutBranch = composerCheckoutBranch(
    conversation,
    checkoutBranch,
  );
  const {
    menu,
    toggleMenu,
    dismissMenu,
    setMenuTrigger,
    setMenuPopover,
    handleComposerMenuNavigation,
    handleComposerMenuTriggerKeyDown,
  } = menuController;
  const checkoutModel = useContext(CheckoutBranchControlContext);
  const checkoutGitStatus = checkoutModel?.gitStatus ?? null;
  const checkoutStrip = composerCheckoutStrip({
    showCheckoutContext,
    scratchWorkspace,
    newChatProjectPicker: Boolean(newChatProjectPicker) || newChatCheckout,
    worktreePath: conversation.worktreePath,
    repository: checkoutGitStatus
      ? checkoutGitStatus.isRepository
      : Boolean(checkoutModel?.project.repositoryRoot),
  });
  const railRef = useRef<HTMLDivElement>(null);
  const branchMenuRef = useRef<CheckoutBranchMenuOpener | null>(null);
  const showBranch = checkoutStrip !== "hidden" && !scratchWorkspace && visibleCheckoutBranch !== null;
  const worktree = Boolean(conversation.worktreePath);
  const { folded, exhausted } = useComposerChipFolding(railRef);
  const moreTrigger = useCallback(
    (): HTMLButtonElement | null =>
      railRef.current?.querySelector<HTMLButtonElement>(".composer-more-trigger") ?? null,
    [],
  );
  const modelChooserConfiguration = useMemo(() => ({
    accessMode: conversation.accessMode,
    interactionMode: conversation.interactionMode,
    fastMode: selectedFastMode,
  }), [conversation.accessMode, conversation.interactionMode, selectedFastMode]);
  const handleModelChooserOpenChange = useCallback((open: boolean) => {
    if (open) dismissMenu("context-change");
  }, [dismissMenu]);
  useEffect(() => {
    const more = moreTrigger();
    const moreShown = Boolean(more?.getClientRects().length);
    const active = document.activeElement;
    const focusHidden = active instanceof HTMLElement
      && Boolean(railRef.current?.contains(active))
      && active.getClientRects().length === 0;
    if ((menu === "reasoning" || menu === "speed") && folded.has(menu)) dismissMenu("context-change");
    if (menu === "more" && !moreShown) {
      dismissMenu("context-change");
      if (focusHidden || active === document.body) onFocusInput?.();
    } else if (focusHidden) {
      if (moreShown) more?.focus({ preventScroll: true });
      else onFocusInput?.();
    }
  }, [dismissMenu, folded, menu, moreTrigger, onFocusInput]);
  const settingsProps = {
    selectedModel,
    selectedReasoning,
    reasoningLabel,
    selectedFastMode,
    conversation,
    disabled,
    running,
    menuController,
    onUpdateReasoningEffort,
    onUpdateFastMode,
    onUpdateConversation,
    conversationUpdatePending,
  };
  const toolsId = useId();
  const toolsOpen = useComposerToolsOpen();
  const toolsVisible = toolsOpen || (menu !== null && COMPOSER_TOOL_MENUS.has(menu));
  const hasTools = promptPresetsEnabled || promptStashEnabled || actions.length > 0;
  return (
    <div
      className="composer-toolbar"
      role="group"
      aria-label="Composer controls"
    >
      <div ref={railRef} className="composer-primary-rail">
        <div
          className="composer-options"
          role="group"
          aria-label="Model and run settings"
          data-fold-exhausted={exhausted ? "true" : undefined}
        >
          <ModelChooser
            routes={modelRoutes}
            selectedRoute={selectedModelRoute}
            configuration={modelChooserConfiguration}
            disabled={disabled || conversationUpdatePending}
            closeSignal={menu}
            onOpenChange={handleModelChooserOpenChange}
            onSelect={onChooseModelRoute}
          />
          <ComposerSettings {...settingsProps} part="model" folded={folded} />
          <Suspense fallback={null}>
            <ComposerMoreMenu
              actions={actions}
              selectedModel={selectedModel}
              selectedReasoning={selectedReasoning}
              reasoningLabel={reasoningLabel}
              selectedFastMode={selectedFastMode}
              disabled={disabled}
              running={running}
              menuController={menuController}
              onRunAction={onRunAction}
              onUpdateReasoningEffort={onUpdateReasoningEffort}
              onUpdateFastMode={onUpdateFastMode}
              conversationUpdatePending={conversationUpdatePending}
              folded={folded}
            />
          </Suspense>
        </div>
        <Suspense fallback={null}>
          <ComposerSkillsMenu
            skills={skills}
            capability={skillsCapability}
            loading={skillsLoading}
            error={skillsError}
            completion={skillQuery}
            listboxId={skillListboxId}
            activeSkillId={activeSkillId}
            disabled={disabled}
            running={running}
            menuController={menuController}
            onList={onListSkills}
            onInsert={onInsertSkill}
          />
        </Suspense>
        <div
          className="composer-actions"
          role="group"
          aria-label="Usage"
        >
        {selectedProvider ? (
          <UsageIndicator
            providerId={selectedProvider.id}
            usage={usage}
            rateLimits={selectedProvider.rateLimits}
            rateLimitState={selectedProvider.metadataState.rateLimits}
            quotaSource={usageQuotaSourceForSelection(
              conversation.modelSelection,
              selectedBackendProfile,
            )}
            modelNames={chatUsageModelNames(conversation.modelSelection, selectedProvider)}
            mode={usageDisplayMode}
            providerLabel={selectedIdentityLabel}
            contextQuality={contextUsageQualityForTurn(
              usage,
              latestTurn?.id ?? null,
            )}
            promptCache={promptCache}
            onModeChange={onUsageDisplayModeChange}
          />
        ) : null}
        </div>
        {hasTools && <IconButton
          label="More tools"
          className="composer-tools-toggle"
          aria-expanded={toolsVisible}
          aria-controls={toolsId}
          onClick={() => {
            const next = !toolsVisible;
            if (!next && menu !== null && COMPOSER_TOOL_MENUS.has(menu)) dismissMenu("context-change");
            setComposerToolsOpen(next);
          }}
        >
          <Ellipsis size={16} />
        </IconButton>}
        <div id={toolsId} className="composer-more-tools" hidden={!hasTools || !toolsVisible}>
        <div
          className="composer-tools"
          role="group"
          aria-label="Add context"
        >
        {promptPresetsEnabled && (
          <Suspense fallback={null}>
            <PromptPresetMenu
              presets={promptPresets}
              currentMessage={currentPrompt}
              currentRoute={{
                harnessId: conversation.modelSelection.harnessId,
                backendProfileId: conversation.modelSelection.backendProfileId,
                modelId: conversation.modelSelection.modelId,
                reasoningEffort: conversation.modelSelection.reasoningEffort,
                ...((selectedModel?.fastMode || selectedFastMode)
                  && routeSupportsNativeFastModeIdentity(
                    conversation.modelSelection,
                  )
                  ? {
                      fastMode: modelSelectionUsesFastMode(
                        conversation.modelSelection,
                      ),
                    }
                  : {}),
              }}
              menuController={menuController}
              onApply={onApplyPromptPreset}
              onCommand={onPromptPresetCommand}
            />
          </Suspense>
        )}
        {promptStashEnabled && (
          <Suspense fallback={null}>
            <PromptStashMenu
              entries={promptStash}
              canStash={canStashPrompt}
              blockedReason={promptStashBlockedReason}
              restoreBlockedReason={promptRestoreBlockedReason}
              menuController={menuController}
              onStash={onStashPrompt}
              onRestore={onRestorePrompt}
              onRemove={onRemoveStashedPrompt}
              onSetRecurrence={onSetPromptRecurrence}
            />
          </Suspense>
        )}
        {actions.length > 0 ? (
          <div className="popover-anchor composer-action-control">
            <button
              ref={(node) => setMenuTrigger("action", node)}
              type="button"
              className={clsx(
                "composer-pill",
                menu === "action" && "is-active",
              )}
              aria-label="Open project actions"
              aria-haspopup="menu"
              aria-controls={menuId("action")}
              aria-expanded={menu === "action"}
              onClick={() => toggleMenu("action")}
              onKeyDown={(event) =>
                handleComposerMenuTriggerKeyDown("action", event)}
            >
              <Wrench size={14} />
              <span>Actions</span>
              <ChevronDown size={14} />
            </button>
            {menu === "action" && (
              <div
                ref={(node) => setMenuPopover("action", node)}
                id={menuId("action")}
                className="composer-popover action-popover"
                role="menu"
                aria-label="Project actions"
                onKeyDown={handleComposerMenuNavigation}
              >
                {actions.map((action) => (
                  <button
                    type="button"
                    role="menuitem"
                    key={action.id}
                    onClick={() => {
                      dismissMenu("selection");
                      onRunAction(action);
                    }}
                  >
                    <Play size={16} />
                    <span>
                      <strong>{action.label}</strong>
                      <small>{action.command}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}
        </div>
        </div>
        <ComposerAttachActions
          conversationId={conversation.id}
          running={running}
          queues={Boolean(onQueueCommand)}
          canSteer={canSteer}
          latestHarnessId={latestTurn?.harnessId ?? null}
          imageInputUnavailableReason={imageInputUnavailableReason}
          attachmentCount={attachmentCount}
          attachmentDisabled={attachmentDisabled}
          onChooseAttachments={onChooseAttachments}
        />
      </div>
      <ComposerMessageActions
        {...messageActions}
        conversationId={conversation.id}
        running={running}
        canSteer={canSteer}
        onQueueCommand={onQueueCommand}
        onFocusInput={onFocusInput}
      />
      <ComposerContextStrip
        settings={settingsProps}
        checkoutStrip={checkoutStrip}
        newChatProjectPicker={newChatProjectPicker}
        branch={showBranch ? visibleCheckoutBranch : null}
        worktree={worktree}
        branchMenuRef={branchMenuRef}
        fallbackAnchor={moreTrigger}
      />
    </div>
  );
});
