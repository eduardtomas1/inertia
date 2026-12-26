import { PASTED_TEXT_ATTACHMENT_BYTES } from "@shared/attachments";
import { ComposerErrorStatus } from "./ComposerStatusItems";
import { INTERFACE_LOCALE } from "../../lib/locale";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowLeftRight,
  Check,
  CircleAlert,
  MessageSquarePlus,
  MessagesSquare,
  Plus,
  X,
} from "lucide-react";
import clsx from "clsx";
import { usePhaseLockedAnimations } from "../../hooks/usePhaseLockedAnimations";
import type {
  AgentSkillSummary,
  ChatAttachment,
  Conversation,
  InteractionMode,
  WorkspaceEntry,
} from "@shared/contracts";
import type { ConversationContextSourceOption } from "../conversation-context/types";
import { MAX_CHAT_MESSAGE_CHARS } from "../../../../shared/diff-review";
import type { composerRouteReadiness } from "../../utils/composerReadiness";
import { promptContextDetail } from "../../utils/requestContext";
import {
  composerPromptHistoryDirection,
  handleComposerSuggestionKey,
  shouldSubmitComposerKey,
} from "../../utils/composerKeyboard";
import type { ComposerPromptHistoryDirection } from "./useComposerPromptHistory";
import {
  nextSidebarNavigationIndex,
  type SidebarNavigationKey,
} from "../../utils/sidebarModel";
import { ComposerAttachmentList } from "../ComposerAttachmentList";
import { ContextCompactionIcon } from "../ContextCompactionIcon";
import { TooltipButton } from "../TooltipButton";
import { LoadingMark } from "../ui";
import { useWatcherRunLock } from "../watcher/watcherContext";
import {
  RouteRepairIcon,
  routeRepairLabel,
} from "./config";
import type { ComposerCommandMenuItem } from "./ComposerCommandMenu";
import type { ComposerAgentCall } from "./useComposerAgentCall";
import { useProviderSlashCommands, type ProviderCommandsConversation } from "./useProviderSlashCommands";
import type { ProviderCommandsLoader } from "../../hooks/useAgentWorkflows";

type RouteReadiness = ReturnType<typeof composerRouteReadiness>;

const ComposerCommandMenu = lazy(async () => ({
  default: (await import("./ComposerCommandMenu")).ComposerCommandMenu,
}));
const ComposerAgentCallMenu = lazy(async () => ({
  default: (await import("./ComposerAgentCallMenu")).ComposerAgentCallMenu,
}));
const ComposerCalledAgentChip = lazy(async () => ({
  default: (await import("./ComposerCalledAgentChip")).ComposerCalledAgentChip,
}));

interface ComposerSlashCommand extends ComposerCommandMenuItem {
  action?: () => void;
  mode?: InteractionMode;
  providerCommand?: true;
}

interface ComposerInputZoneProps {
  contextCards?: ReactNode;
  routeReadiness: RouteReadiness;
  routeRepairing: boolean;
  disabled: boolean;
  onRunRouteRepair: () => Promise<void>;
  promptContext?: string | null;
  onClearPromptContext?: () => void;
  previewContextUrl?: string | null;
  previewContextSelected: boolean;
  onTogglePreviewContext: () => void;
  onDismissPreviewContext: () => void;
  attachments: ChatAttachment[];
  attachmentsDisabled?: boolean;
  pendingAttachmentIds?: ReadonlySet<string>;
  onRemoveAttachment: (attachment: ChatAttachment) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  message: string;
  reservedCharacters?: number;
  citationChips?: ReactNode;
  onMessageChange: (message: string) => void;
  onNavigatePromptHistory: (
    direction: ComposerPromptHistoryDirection,
  ) => boolean;
  onImportAttachments: (files: File[]) => Promise<boolean>;
  onSubmit: () => Promise<void>;
  canQueue: boolean;
  onQueue: () => void;
  editingQueued?: boolean;
  onSaveEdit?: () => Promise<void>;
  onCancelEdit?: () => void;
  canResume?: boolean;
  onResume?: () => Promise<unknown>;
  running: boolean;
  placeholder: string;
  submissionPending: boolean;
  followUpPending: boolean;
  typedMessageLimit: number;
  messageFits: boolean;
  conversationId: string;
  onMentionQuery: (query: string) => void;
  mentionResults: WorkspaceEntry[];
  chatSuggestions: readonly ConversationContextSourceOption[];
  thisChatTitle: string | null;
  onAddFileReference: (path: string) => void;
  onReferenceChat: (source: ConversationContextSourceOption) => Promise<boolean>;
  onReferenceThisChat: () => Promise<boolean>;
  onSkillSelectionChange?: (editor: HTMLTextAreaElement) => void;
  skillOpen: boolean;
  activeSkill: AgentSkillSummary | null;
  skillListboxId: string;
  moveSkill: (key: SidebarNavigationKey) => void;
  acceptSkill: (skill: AgentSkillSummary) => void;
  dismissSkills: () => void;
  slashMatch: RegExpExecArray | null;
  providerCommandSource?: {
    load: ProviderCommandsLoader | undefined;
    conversation: ProviderCommandsConversation;
  };
  agentCall?: ComposerAgentCall;
  onCompactCommand: () => void;
  compactUnavailableReason: string | null;
  /** Announces that the next turn hands this chat's history to another provider. */
  handoffNotice?: string | null;
  compactNotice: {
    kind: "working" | "success" | "error";
    message: string;
  } | null;
  goalAvailable: boolean;
  onOpenGoal: () => void;
  onOpenResume: () => void;
  onUpdateConversation: (
    update: Partial<Pick<Conversation, "interactionMode">>,
  ) => Promise<void>;
}

export function ComposerInputZone({
  contextCards,
  routeReadiness,
  routeRepairing,
  disabled,
  onRunRouteRepair,
  promptContext,
  onClearPromptContext,
  previewContextUrl,
  previewContextSelected,
  onTogglePreviewContext,
  onDismissPreviewContext,
  attachments,
  attachmentsDisabled = false,
  pendingAttachmentIds,
  onRemoveAttachment,
  textareaRef,
  message,
  reservedCharacters = 0,
  citationChips,
  onMessageChange,
  onNavigatePromptHistory,
  onImportAttachments,
  onSubmit,
  canQueue,
  onQueue,
  editingQueued = false,
  onSaveEdit,
  onCancelEdit,
  canResume = false,
  onResume,
  running,
  placeholder,
  submissionPending,
  followUpPending,
  typedMessageLimit,
  messageFits,
  conversationId,
  onMentionQuery,
  mentionResults,
  chatSuggestions,
  thisChatTitle,
  onAddFileReference,
  onReferenceChat,
  onReferenceThisChat,
  onSkillSelectionChange,
  skillOpen,
  activeSkill,
  skillListboxId,
  moveSkill,
  acceptSkill,
  dismissSkills,
  slashMatch,
  providerCommandSource,
  agentCall,
  onCompactCommand,
  compactUnavailableReason,
  compactNotice,
  handoffNotice = null,
  goalAvailable,
  onOpenGoal,
  onOpenResume,
  onUpdateConversation,
}: ComposerInputZoneProps): React.JSX.Element {
  const pasteAsText = useRef(false);
  const [pasteError, setPasteError] = useState<{ conversationId: string; message: string } | null>(null);
  if (pasteError && pasteError.conversationId !== conversationId) setPasteError(null);
  const currentDraft = useRef({ conversationId, message });
  currentDraft.current = { conversationId, message };
  const mentionMatch = /(?:^|\s)@([^\s@]{1,200})$/u.exec(message);
  const mentionQueryText = mentionMatch?.[1] ?? "";
  useEffect(() => { onMentionQuery(mentionQueryText); }, [mentionQueryText, onMentionQuery]);
  const runLocked = useWatcherRunLock(conversationId);
  const modeChangesDisabled = disabled || runLocked;
  const slashQuery = slashMatch?.[1].toLowerCase();
  const providerCommands = useProviderSlashCommands({
    load: providerCommandSource?.load,
    conversation: providerCommandSource?.conversation ?? null,
    menuOpen: slashMatch !== null,
  });
  const slashCommands: ComposerSlashCommand[] = slashMatch ? [
    { id: "goal", description: "View or set this chat's goal", section: "built-in", action: onOpenGoal, disabled: disabled || !goalAvailable },
    { id: "plan", description: "Switch this chat into plan mode", section: "built-in", mode: "plan", disabled: modeChangesDisabled },
    { id: "build", description: "Switch this chat back to build mode", section: "built-in", mode: "build", disabled: modeChangesDisabled },
    ...(agentCall ? [{ id: "calling", description: "Call a custom agent", section: "built-in" as const, action: agentCall.openPicker, disabled }] : []),
    { id: "resume", description: "Resume a provider chat from this folder", section: "provider", action: onOpenResume, disabled },
    {
      id: "compact",
      description: compactUnavailableReason
        ? `Unavailable: ${compactUnavailableReason}`
        : "Compact this chat's provider context",
      section: "provider",
      action: onCompactCommand,
      disabled: disabled || running || compactUnavailableReason !== null,
    },
  ] : [];
  if (slashMatch) {
    const inertiaCommandIds = new Set(slashCommands.map(({ id }) => id));
    for (const command of providerCommands) {
      if (inertiaCommandIds.has(command.name.toLowerCase())) continue;
      slashCommands.push({
        id: command.name,
        description: command.description,
        argumentHint: command.argumentHint,
        section: "provider",
        providerCommand: true,
        disabled,
      });
    }
  }
  const matchingSlashCommands = slashMatch
    ? slashCommands.filter(({ id }) =>
        id.toLowerCase().startsWith(slashQuery!))
    : [];
  const selectableSlashCommands = matchingSlashCommands.filter(({ disabled }) => !disabled);
  const [highlightedSlashCommandId, setHighlightedSlashCommandId] = useState<string | null>(null);
  const [dismissedSuggestionValue, setDismissedSuggestionValue] = useState<string | null>(
    null,
  );
  const dismissSuggestions = (): void => setDismissedSuggestionValue(message);
  const activeSlashCommand = selectableSlashCommands.find((item) =>
    item.id === highlightedSlashCommandId)
    ?? selectableSlashCommands[0]
    ?? null;
  const slashMenuVisible = Boolean(
    slashMatch && dismissedSuggestionValue !== message && agentCall?.query == null,
  );
  const slashListboxId = `${skillListboxId}-commands`;
  const agentMenuVisible = agentCall?.menuVisible ?? false;
  const mentionListboxId = `${skillListboxId}-files`;
  const mentionQuery = (mentionMatch?.[1] ?? "").toLowerCase();
  const chatMentionResults = mentionMatch ? chatSuggestions
    .filter(({ conversationTitle, archived }) =>
      !archived && conversationTitle.toLowerCase().includes(mentionQuery))
    .slice(0, 4) : [];
  const thisChatMatches = thisChatTitle !== null && mentionQuery.length > 0 && (
    "this-chat".startsWith(mentionQuery)
    || "this chat".startsWith(mentionQuery)
    || thisChatTitle.toLowerCase().includes(mentionQuery)
  );
  const chatOptionCount = chatMentionResults.length + (thisChatMatches ? 1 : 0);
  const visibleMentionResults = mentionResults.slice(0, 8);
  const mentionOptions = [
    ...(thisChatMatches ? [{ id: "this-chat", kind: "this-chat" as const }] : []),
    ...chatMentionResults.map((source) => ({
      id: `chat:${source.conversationId}`,
      kind: "chat" as const,
      source,
    })),
    ...visibleMentionResults.map((entry) => ({
      id: `file:${entry.path}`,
      kind: "file" as const,
      entry,
    })),
  ];
  const [highlightedMentionId, setHighlightedMentionId] = useState<string | null>(null);
  const activeMention = mentionOptions.find(({ id }) =>
    id === highlightedMentionId) ?? mentionOptions[0] ?? null;
  const mentionMenuVisible = Boolean(
    (!running || editingQueued)
    && mentionMatch
    && mentionOptions.length > 0
    && dismissedSuggestionValue !== message,
  );
  const reviewNoteContext = promptContext?.startsWith("Local review note for ");
  const contextKind = reviewNoteContext ? "review note" : "diff";
  const previewDismissLabel = previewContextSelected
    ? "Remove attached preview" : "Dismiss preview suggestion";
  const suggestionMenuVisible = skillOpen || mentionMenuVisible || slashMenuVisible || agentMenuVisible;
  const compactWorking = compactNotice?.kind === "working";
  const compactError = compactNotice?.kind === "error";
  const compactNoticeRef = usePhaseLockedAnimations<HTMLDivElement>(compactWorking);

  const moveMentionHighlight = (
    key: SidebarNavigationKey,
  ): void => {
    if (mentionOptions.length === 0) return;
    const nextIndex = nextSidebarNavigationIndex(
      mentionOptions.indexOf(activeMention!),
      key,
      mentionOptions.length,
    );
    setHighlightedMentionId(mentionOptions[nextIndex]!.id);
  };
  const acceptMention = (option: (typeof mentionOptions)[number]): void => {
    if (option.kind === "chat" || option.kind === "this-chat") {
      void (option.kind === "chat" ? onReferenceChat(option.source) : onReferenceThisChat()).then((created) => {
        // Completion belongs to the draft that requested this reference. Keep
        // the mention on failure, after navigation, or after further typing.
        if (created && textareaRef.current?.isConnected
          && currentDraft.current.conversationId === conversationId
          && currentDraft.current.message === message && textareaRef.current.value === message) {
          onMessageChange(message.replace(/@[^\s@]*$/u, ""));
        }
        requestAnimationFrame(() => {
          if (currentDraft.current.conversationId === conversationId) textareaRef.current?.focus();
        });
      });
    } else {
      onMessageChange(message.replace(
        /@[^\s@]*$/u,
        `@${option.entry.path}${option.entry.kind === "directory" ? "/" : " "}`,
      ));
      if (option.entry.kind === "file") onAddFileReference(option.entry.path);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  };

  const moveSlashHighlight = (
    key: SidebarNavigationKey,
  ): void => {
    if (selectableSlashCommands.length === 0) return;
    const nextIndex = nextSidebarNavigationIndex(
      selectableSlashCommands.indexOf(activeSlashCommand!),
      key,
      selectableSlashCommands.length,
    );
    setHighlightedSlashCommandId(selectableSlashCommands[nextIndex]!.id);
  };
  const activateSlashCommand = (item: ComposerSlashCommand): void => {
    if (item.disabled) return;
    if (item.providerCommand) {
      const completed = `/${item.id} `;
      setDismissedSuggestionValue(completed);
      onMessageChange(completed);
      requestAnimationFrame(() => textareaRef.current?.focus());
      return;
    }
    dismissSuggestions();
    if (item.action) {
      item.action();
      return;
    }
    if (!item.mode) return;
    void onUpdateConversation({ interactionMode: item.mode }).then(
      () => onMessageChange(""),
      () => undefined,
    );
  };

  const renderMentionOption = (
    option: (typeof mentionOptions)[number],
    index: number,
  ): React.JSX.Element => (
    <button
      key={option.id}
      id={`${mentionListboxId}-${index}`}
      type="button"
      role="option"
      aria-selected={option.id === activeMention?.id}
      onMouseEnter={() => setHighlightedMentionId(option.id)}
      onClick={() => acceptMention(option)}
    >
      {option.kind === "this-chat"
        ? (
          <>
            <span className="composer-suggestion-chat">
              <MessagesSquare size={14} aria-hidden="true" />
              This chat
            </span>
            <small>Earlier messages · {thisChatTitle}</small>
          </>
        )
        : option.kind === "chat"
        ? (
          <>
            <span className="composer-suggestion-chat">
              <MessagesSquare size={14} aria-hidden="true" />
              {option.source.conversationTitle}
            </span>
            <small>
              {option.source.projectName}
              {option.source.workspaceRelation === "different-workspace"
                ? " · different workspace"
                : ""}
            </small>
          </>
        )
        : (
          <>
            <span>{option.entry.path}</span>
            <small>{option.entry.kind}</small>
          </>
        )}
    </button>
  );

  return (
    <>
      <div className="composer-input-zone" data-composer-zone="input"
        onClick={(event) => {
          if (event.target === event.currentTarget) textareaRef.current?.focus();
        }}>
        {contextCards}
        {!routeReadiness.ready && (
          <div
            className="provider-readiness"
            role="status"
            aria-live="polite"
            data-transient={routeReadiness.transient}
            data-route-repair={routeReadiness.action ?? "none"}
          >
            <span className={clsx(
              "route-readiness-badge",
              routeReadiness.transient ? "is-checking" : "is-attention",
            )}>
              {routeReadiness.transient && (
                <LoadingMark size={14} aria-hidden="true" />
              )}
              {routeReadiness.badge}
            </span>
            <span className="provider-readiness-copy">
              <strong>{routeReadiness.title}</strong>
              <small title={routeReadiness.detail}>{routeReadiness.detail}</small>
            </span>
            {routeReadiness.action && (
              <button
                type="button"
                className="secondary-button provider-readiness-action"
                aria-label={`${routeRepairLabel(routeReadiness.action)} — ${routeReadiness.title}`}
                disabled={disabled || routeRepairing}
                onClick={() => {
                  void onRunRouteRepair().catch(() => undefined);
                }}
              >
                <RouteRepairIcon
                  action={routeReadiness.action}
                  pending={routeRepairing}
                />
                {routeRepairing
                  ? routeReadiness.action === "probe"
                    ? "Probing…"
                    : "Refreshing…"
                  : routeRepairLabel(routeReadiness.action)}
              </button>
            )}
          </div>
        )}
        {promptContext && (
          <div
            className="composer-context"
            aria-label={`Selected ${contextKind} context`}
          >
            <MessageSquarePlus size={14} aria-hidden="true" />
            <span>
              <strong>
                {reviewNoteContext
                  ? "Review note "
                  : "Diff selection "}
              </strong>
              <small>{promptContextDetail(promptContext)}</small>
            </span>
            <button
              type="button"
              aria-label={`Remove selected ${contextKind} context`}
              onClick={onClearPromptContext}
            >
              <X size={14} />
            </button>
          </div>
        )}
        {(agentCall?.calledAgent || agentCall?.calledAgentDeleted) && (
          <Suspense fallback={null}>
            <ComposerCalledAgentChip agent={agentCall.calledAgent} delivery={agentCall.delivery} onRemove={agentCall.remove} />
          </Suspense>
        )}
        {previewContextUrl && (
          <div
            className={clsx(
              "composer-preview-context",
              previewContextSelected && "is-selected",
            )}
          >
            <button
              type="button"
              className="composer-preview-context-toggle"
              aria-pressed={previewContextSelected}
              onClick={onTogglePreviewContext}
            >
              {previewContextSelected
                ? <Check size={14} aria-hidden="true" />
                : <Plus size={14} aria-hidden="true" />}
              <span>
                <strong>{previewContextSelected ? "Preview attached" : "Attach current preview"}</strong>
                <small>{previewContextUrl}</small>
              </span>
            </button>
            <TooltipButton
              type="button"
              className="composer-preview-context-dismiss"
              aria-label={previewDismissLabel}
              tooltip={previewDismissLabel}
              onClick={onDismissPreviewContext}
            >
              <X size={14} />
            </TooltipButton>
          </div>
        )}
        <ComposerAttachmentList
          attachments={attachments}
          disabled={attachmentsDisabled}
          pendingAttachmentIds={pendingAttachmentIds}
          onRemove={onRemoveAttachment}
        />
        {handoffNotice && (
          <div className="composer-handoff-notice" role="status">
            <ArrowLeftRight size={14} aria-hidden="true" />
            <span>{handoffNotice}</span>
          </div>
        )}
        {compactNotice && (
          <div
            ref={compactNoticeRef}
            className={clsx(
              "composer-compact-notice",
              `is-${compactNotice.kind}`,
            )}
            role={compactError ? "alert" : "status"}
            aria-live={compactError ? "assertive" : "polite"}
          >
            <span className="composer-compact-notice-icon" aria-hidden="true">
              <ContextCompactionIcon />
            </span>
            <span>{compactNotice.message}</span>
            <span className="composer-compact-notice-state" aria-hidden="true">
              {compactWorking ? null : compactNotice.kind === "success" ? (
                <Check size={14} />
              ) : (
                <CircleAlert size={14} />
              )}
            </span>
          </div>
        )}
        {citationChips}
        <textarea
          ref={textareaRef}
          value={message}
          onFocus={() => {
            void import("./ComposerCommandMenu");
            if (agentCall) void import("./ComposerAgentCallMenu");
          }}
          onSelect={(event) => onSkillSelectionChange?.(event.currentTarget)}
          onChange={(event) => {
            setPasteError(null);
            onMessageChange(event.target.value);
            onSkillSelectionChange?.(event.currentTarget);
          }}
          onPaste={(event) => {
            if (event.clipboardData.files.length > 0) {
              event.preventDefault();
              void onImportAttachments([...event.clipboardData.files]);
              return;
            }
            const text = event.clipboardData.getData("text/plain");
            const exceedsLimit = reservedCharacters + message.length - (event.currentTarget.selectionEnd - event.currentTarget.selectionStart) + text.length > MAX_CHAT_MESSAGE_CHARS;
            setPasteError(null);
            if (!running && !disabled && !attachmentsDisabled && !pasteAsText.current && text && (new TextEncoder().encode(text).byteLength >= PASTED_TEXT_ATTACHMENT_BYTES
              || exceedsLimit)) {
              event.preventDefault();
              const start = event.currentTarget.selectionStart;
              const end = event.currentTarget.selectionEnd;
              const restorePaste = (): void => {
                const current = currentDraft.current;
                if (current.conversationId !== conversationId) return;
                onMessageChange(current.message === message
                  ? message.slice(0, start) + text + message.slice(end)
                  : current.message + "\n" + text);
              };
              void onImportAttachments([new File([text], `pasted-text-${Date.now()}.txt`, { type: "text/plain" })])
                .then((adopted) => { if (!adopted) restorePaste(); }, restorePaste);
            } else if (exceedsLimit) {
              event.preventDefault();
              setPasteError({
                conversationId,
                message: `This paste would exceed the ${MAX_CHAT_MESSAGE_CHARS.toLocaleString(INTERFACE_LOCALE)} character limit, so it was not added. ${pasteAsText.current
                  ? "Paste without Shift to attach it as a file."
                  : running ? "Paste it once the agent finishes to attach it as a file." : "Paste it again once the current attachment is added."}`,
              });
            }
          }}
          onKeyUp={() => { pasteAsText.current = false; }}
          onBlur={() => { pasteAsText.current = false; }}
          onKeyDown={(event) => {
            pasteAsText.current = event.shiftKey;
            if (skillOpen && handleComposerSuggestionKey(
              event,
              dismissSkills,
              moveSkill,
              activeSkill ? () => {
                acceptSkill(activeSkill);
                dismissSkills();
              } : undefined,
            )) return;
            if (mentionMenuVisible && activeMention && handleComposerSuggestionKey(
              event,
              dismissSuggestions,
              moveMentionHighlight,
              () => acceptMention(activeMention),
            )) return;
            if (agentCall?.handleKey(event)) return;
            if (slashMenuVisible && slashMatch && handleComposerSuggestionKey(
              event,
              dismissSuggestions,
              moveSlashHighlight,
              activeSlashCommand
                ? () => activateSlashCommand(activeSlashCommand)
                : undefined,
              false,
            )) return;
            if (
              slashMenuVisible
              && matchingSlashCommands.length > 0
              && shouldSubmitComposerKey(event)
            ) {
              event.preventDefault();
              if (
                activeSlashCommand?.providerCommand
                && activeSlashCommand.id.toLowerCase() === slashQuery
              ) {
                dismissSuggestions();
                void onSubmit();
              } else if (activeSlashCommand) {
                activateSlashCommand(activeSlashCommand);
              } else if (
                slashQuery === "compact"
                && compactUnavailableReason
              ) {
                void onSubmit();
              }
              return;
            }
            if (editingQueued) {
              if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                onCancelEdit?.();
                return;
              }
              if (shouldSubmitComposerKey(event)) {
                event.preventDefault();
                void onSaveEdit?.();
              }
              return;
            }
            const historyDirection = composerPromptHistoryDirection(
              event,
              event.currentTarget,
            );
            if (
              !submissionPending
              && !followUpPending
              && historyDirection
              && onNavigatePromptHistory(historyDirection)
            ) {
              event.preventDefault();
              return;
            }
            if (
              canQueue
              && event.key === "Tab"
              && !event.shiftKey
              && !(event.ctrlKey || event.metaKey || event.altKey)
              && !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              onQueue();
              return;
            }
            if (shouldSubmitComposerKey(event)) {
              event.preventDefault();
              if (canResume && !message.trim()) {
                void onResume?.();
              } else {
                void onSubmit();
              }
            }
          }}
          rows={1}
          maxLength={typedMessageLimit}
          disabled={disabled}
          readOnly={submissionPending || followUpPending}
          role={suggestionMenuVisible ? "combobox" : undefined}
          aria-autocomplete={suggestionMenuVisible ? "list" : undefined}
          aria-expanded={suggestionMenuVisible || undefined}
          aria-controls={skillOpen
            ? skillListboxId
            : mentionMenuVisible ? mentionListboxId
            : agentMenuVisible ? agentCall?.listboxId
            : slashMenuVisible ? slashListboxId : undefined}
          aria-activedescendant={skillOpen && activeSkill
            ? `${skillListboxId}-${activeSkill.id}`
            : mentionMenuVisible && activeMention
              ? `${mentionListboxId}-${mentionOptions.indexOf(activeMention)}`
              : agentMenuVisible ? agentCall?.activeOptionId
              : slashMenuVisible && activeSlashCommand
                ? `${slashListboxId}-${activeSlashCommand.id}`
                : undefined}
          aria-label="Message"
          placeholder={agentCall?.calledAgent
            ? `What should ${agentCall.calledAgent.name} do?`
            : placeholder}
        />
        {!messageFits && (
          <ComposerErrorStatus
            id="composer-length"
            title="Message too long"
            message={`This message exceeds the ${MAX_CHAT_MESSAGE_CHARS.toLocaleString(INTERFACE_LOCALE)} character limit.`}
          />
        )}
        {pasteError && (
          <ComposerErrorStatus
            id="composer-paste"
            title="Could not paste"
            message={pasteError.message}
            onDismiss={() => setPasteError(null)}
          />
        )}
      </div>
      {mentionMenuVisible && (
        <div
          id={mentionListboxId}
          className="composer-suggestion-menu"
          role="listbox"
          aria-label={chatOptionCount > 0
            ? "Chats and project files"
            : "Project files"}
        >
          {chatOptionCount > 0 && (
            <div role="group" aria-label="Reference a chat">
              {mentionOptions.slice(0, chatOptionCount).map((option, offset) => renderMentionOption(option, offset))}
            </div>
          )}
          {mentionOptions.length > chatOptionCount && (
            <div role="group" aria-label="Reference a file">
              {mentionOptions.slice(chatOptionCount).map((option, offset) => renderMentionOption(option, chatOptionCount + offset))}
            </div>
          )}
        </div>
      )}
      {slashMenuVisible && slashMatch && (
        <div className="composer-command-layer">
          <Suspense fallback={null}>
            <ComposerCommandMenu
              listboxId={slashListboxId}
              items={matchingSlashCommands}
              activeItemId={activeSlashCommand?.id ?? null}
              grouped={slashMatch[1] === ""}
              onActiveItemChange={setHighlightedSlashCommandId}
              onSelect={(id) => {
                const item = matchingSlashCommands.find((candidate) =>
                  candidate.id === id);
                if (item) activateSlashCommand(item);
              }}
            />
          </Suspense>
        </div>
      )}
      {agentMenuVisible && agentCall && (
        <div className="composer-command-layer">
          <Suspense fallback={null}>
            <ComposerAgentCallMenu
              listboxId={agentCall.listboxId}
              agents={agentCall.agents}
              query={agentCall.query ?? ""}
              hasAgents={agentCall.hasAgents}
              activeAgentId={agentCall.activeAgentId}
              canOpenSettings={agentCall.canOpenSettings}
              onActiveAgentChange={agentCall.setActiveAgentId}
              onPick={agentCall.pick}
              onOpenSettings={agentCall.openSettings}
            />
          </Suspense>
        </div>
      )}
    </>
  );
}
