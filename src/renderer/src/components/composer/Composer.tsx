import { isMaximumReasoning } from "../../utils/maxReasoning";
import "./ComposerSurface.css";
import { memo, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import type { ChatAttachment, PromptPreset } from "@shared/contracts";
import { chatAttachmentKind } from "@shared/attachments";
import { MAX_CHAT_MESSAGE_CHARS } from "../../../../shared/diff-review";
import { modelSelectionUsesFastMode, providerIdForHarness, routeSupportsNativeFastModeIdentity, withModelSelectionFastMode } from "../../../../shared/model-routing";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { useStableActions } from "../../hooks/useStableController";
import { resolveComposerRouteState } from "../../utils/composerRouteState";
import {
  buildComposerModelRoutes,
  selectedModelSearchRoute,
  type ComposerModelRoute,
} from "../../utils/modelChooserRoutes";
import { buildComposerTurnRequest } from "../../utils/requestContext";
import { providerBackendName } from "../../utils/providerBackendName";
import { providerRouteLabel } from "../../utils/providerHandoff";
import {
  COMPOSER_ACTION_STALE_FALLBACK_MS,
  composerFollowUpState,
  resolveHarnessSteeringCapabilities,
  composerPrimaryActionState,
} from "../../utils/composerPrimaryAction";
import { composerHarnessLabel } from "./config";
import {
  addPromptStashEntry,
  advanceRecurringPrompt,
  persistPromptStashUpdate,
  PROMPT_STASH_CHANGED_EVENT,
  promptStashRouteMatches,
  promptStashRestoreBlockedReason,
  removePromptStashEntry,
  readPromptStash,
  setPromptStashRecurrence,
  type PromptStashEntry,
} from "../../utils/promptStash";
import { ComposerInputZone } from "./ComposerInputZone";
import { composerPlaceholder } from "./composerPlaceholder";
import { ComposerToolbar } from "./ComposerToolbar";
import type { ComposerProps } from "./types";
import { useRuntimeQueueSummary } from "./runtimeQueueEvents";
import { resumeRuntimeQueue } from "./runtimeQueueClient";
import { useQueuedMessageEdit } from "./useQueuedMessageEdit";
import { useComposerMenus } from "./useComposerMenus";
import { parseCompactComposerCommand } from "../../utils/composerCommands";
import { useComposerSnapshots } from "./useComposerSnapshots";
import { useComposerPreviewAnnotations } from "./useComposerPreviewAnnotations";
import { useComposerAttachmentReattach } from "./useComposerAttachmentReattach";
import { useComposerCompaction } from "./useComposerCompaction";
import { composerAttachmentActions, DOCUMENT_FOLLOW_UP_UNSUPPORTED } from "./composerAttachmentActions";
import { composerQueueHandoff } from "./composerQueueHandoff";
import { useComposerStopAction } from "./useComposerStopAction";
import { focusWasLost } from "../../utils/composerFocusRestore";
import { insertComposerSkillToken } from "../../utils/composerSkillToken";
import { ComposerConversationContextPreview, ComposerConversationContextRequestCard, ComposerConversationContextStrip, useComposerConversationContext } from "./useComposerConversationContext";
import { useComposerDetachmentOwnership } from "./useComposerDetachmentOwnership";
import { useComposerPrefill } from "./useComposerPrefill";
import { useComposerPromptStash } from "./useComposerPromptStash";
import { useComposerPromptHistory } from "./useComposerPromptHistory";
import { useComposerEditRestore } from "./useComposerEditRestore";
import { useComposerSkillCompletion } from "./useComposerSkillCompletion";
import { useComposerAgentCall } from "./useComposerAgentCall";
import { harnessImageInputUnavailableReason } from "../../../../shared/provider";
import { clearPersistedComposerDraft, persistComposerDraft, readComposerDraft } from "../../utils/composerDraftPersistence";
import { keepComposerDraftAttachments, takeComposerDraftAttachments } from "../../utils/composerDraftAttachments";
import { ComposerRouteStatus } from "./ComposerRouteStatus";
import { ComposerBannerDock } from "./ComposerBannerDock";
import { AttachmentImportStatus, CompactionStatus, ComposerErrorStatus, RouteCheckStatus } from "./ComposerStatusItems";
import { StatusSurface, StatusSurfaceBoundary } from "../status-surface/StatusSurface";
import { DEFAULT_COMPACT_ON_RETURN } from "@shared/compact-on-return";
import { useCompactOnReturn } from "./useCompactOnReturn";
import { CompactOnReturnFailure } from "./CompactOnReturnFailure";
import { composeComposerCitations } from "../../utils/composerCitations";
import { useComposerCitations } from "./useComposerCitations";
import { lazySurface } from "../lazySurface";
import { failedComposerSurface } from "./composerSurfaceFailure";
import type { DictationHandle } from "../dictation/DictationControl";
const DictationControl = lazySurface(async () => ({ default: (await import("../dictation/DictationControl")).DictationControl }), failedComposerSurface("Dictation"));
/*
 * The resume surface only matters once /resume runs, and the composer sits in
 * the entry chunk. Loading it on demand keeps the picker and its list rendering
 * out of first paint.
 */
const ChatResumeControl = lazySurface(async () => ({ default: (await import("../ChatResumeControl")).ChatResumeControl }), failedComposerSurface("The chat list"));
const ChatGoalControl = lazySurface(async () => ({ default: (await import("../ChatGoalControl")).ChatGoalControl }), failedComposerSurface("The goal panel", ({ open }) => open));
export const DRAFT_PERSISTENCE_DELAY_MS = 275;
// The first non-empty edit is synchronous. During uninterrupted typing, a
// force-terminated renderer can lose at most this much newer draft history;
// ordinary lifecycle boundaries still flush the exact pending owner/value.
export const DRAFT_PERSISTENCE_MAX_WAIT_MS = 1_000;
const EMPTY_BACKEND_PROFILES: NonNullable<ComposerProps["backendProfiles"]> = [];
const EMPTY_PROMPT_HISTORY: NonNullable<ComposerProps["promptHistory"]> = [];
const EMPTY_CONTEXT_SOURCES: NonNullable<ComposerProps["contextSources"]> = [];
const EMPTY_CONTEXT_PACKETS: NonNullable<ComposerProps["contextPackets"]> = [];
const EMPTY_PROMPT_PRESETS: NonNullable<ComposerProps["promptPresets"]> = [];
const ignorePromptPresetMutation = (): Promise<void> => Promise.resolve();
const unavailableCompaction = (): Promise<never> =>
  Promise.reject(new Error("Compaction unavailable."));

export const Composer = memo(function Composer({
  conversation,
  checkoutBranch,
  showCheckoutContext = true,
  scratchWorkspace = false,
  newChatProjectPicker,
  newChatCheckout = false,
  timelineQueueHost = null,
  providers,
  actions,
  disabled,
  sending,
  running,
  backendProfiles = EMPTY_BACKEND_PROFILES,
  latestTurn = null,
  promptHistory = EMPTY_PROMPT_HISTORY,
  latestTurnSummary = null,
  queuedTurnAuthoritative = true,
  mentionResults,
  usage,
  usageDisplayMode,
  skills,
  skillsCapability,
  skillsLoading, skillsError,
  conversationContextHandoffEnabled = true,
  agentContextRequestEnabled = conversationContextHandoffEnabled, promptContext,
  contextSources = EMPTY_CONTEXT_SOURCES, contextPackets = EMPTY_CONTEXT_PACKETS, hasVisibleHistory = false,
  agentContextRequest = null, onConversationContextCommand,
  onQueueCommand,
  onLimitResetCommand,
  previewContextUrl,
  providerIdentityLabels,
  goal,
  onSend,
  onCompact = unavailableCompaction,
  compaction: shellCompaction = null,
  compactOnReturnSetting = DEFAULT_COMPACT_ON_RETURN,
  onCompactAndSend,
  onListSkills, onListProviderCommands, promptPresets = EMPTY_PROMPT_PRESETS, promptPresetsEnabled = true, customAgents, onOpenCustomAgentSettings,
  promptStashEnabled = true,
  onPromptPresetCommand = ignorePromptPresetMutation,
  onUpdateConversation,
  onChooseAttachments,
  onImportAttachments,
  onReleaseAttachment,
  onRunAction,
  onMentionQuery,
  onConnectProvider,
  onRefreshProvider,
  onOpenProviderSetup,
  onOpenBackendSetup,
  onProbeBackendProfile,
  onUsageDisplayModeChange,
  onOpenResume,
  resumeOptions,
  onResumeConversation,
  onStop,
  onClearPromptContext,
  hasPendingQuestionOrApproval = false,
  questionWaiting = false,
}: ComposerProps & { hasPendingQuestionOrApproval?: boolean; questionWaiting?: boolean }): React.JSX.Element {
  const latestKnownTurn = latestTurnSummary ?? latestTurn;
  const [message, setMessage] = useState(
    () => readComposerDraft(conversation.id),
  );
  const conversationIdRef = useRef(conversation.id);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dictationRef = useRef<DictationHandle>(null);
  const dictationHost = useRef<HTMLDivElement>(null);
  const [dictating, setDictating] = useState(false);
  const citations = useComposerCitations(message, { disabled, conversationIdRef, textareaRef });
  const { messageText, reset: resetCitations } = citations;
  const [promptStash, setPromptStash] = useComposerPromptStash(
    promptStashEnabled,
    conversation.id,
  );
  const draftValueRef = useRef(message);
  const pendingDraftRef = useRef<{
    conversationId: string;
    value: string;
  } | null>(null);
  const draftPersistenceTimerRef = useRef<number | null>(null);
  const draftPersistenceMaxWaitTimerRef = useRef<number | null>(null);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]); const [pendingAttachmentIds, setPendingAttachmentIds] = useState<ReadonlySet<string>>(() => new Set()); const pendingAttachmentIdsRef = useRef(new Set<string>());
  const [attachmentImporting, setAttachmentImporting] = useState(false); const attachmentImportingRef = useRef(false); const attachmentImportSequenceRef = useRef(0);
  const [submitting, setSubmitting] = useState(false);
  const conversationContext = useComposerConversationContext({ conversationId: conversation.id, workspaceKey: `${conversation.projectId}\0${conversation.worktreePath ?? ""}`, conversationTitle: conversation.title, contextSources, contextPackets, hasVisibleHistory, enabled: conversationContextHandoffEnabled, latestTurnCompletedAt: latestKnownTurn?.completedAt ?? null, paused: running || submitting || sending, onCommand: onConversationContextCommand });
  const { contextPacketIds } = conversationContext;
  const attachmentsRef = useRef<ChatAttachment[]>([]);
  const reattachedSourcesRef = useRef(new Map<string, string>());
  const shownAttachmentsRef = useRef(attachments);
  shownAttachmentsRef.current = attachments;
  const submittingRef = useRef(false);
  const queueingRef = useRef(false);
  const queueOwnedAttachmentIdsRef = useRef(new Set<string>());
  const editingQueuedRef = useRef(false);
  const [queueHost, setQueueHost] = useState<HTMLElement | null>(null);
  const [editBannerHost, setEditBannerHost] = useState<HTMLElement | null>(null);
  const queueSummary = useRuntimeQueueSummary(conversation.id);
  const submissionReleaseTimerRef = useRef<number | null>(null);
  const { stopping, resuming, stopClaimRef, stop, resume } = useComposerStopAction({
    conversationId: conversation.id, running, held: queueSummary.held, onStop,
    cancelling: latestKnownTurn?.runState?.state === "cancelling",
    onResume: onQueueCommand ? async () => { await resumeRuntimeQueue(onQueueCommand, conversation.id); } : undefined,
  });
  const mountedRef = useRef(true);
  const attachmentAuthorityKey = `${conversation.id}\0${running ? "1" : "0"}\0${latestKnownTurn?.id ?? ""}\0${latestKnownTurn?.harnessId ?? ""}`; const attachmentAuthorityRef = useRef({ key: attachmentAuthorityKey, conversationId: conversation.id });
  const submissionSequenceRef = useRef(0);
  const activeSubmissionsRef = useRef(new Map<string, number>());
  const editorRevisionSequenceRef = useRef(0);
  const editorRevisionsRef = useRef(new Map<string, number>());
  const promptContextsRef = useRef(new Map([
    [conversation.id, promptContext ?? null],
  ]));
  const releaseAttachmentRef = useRef(onReleaseAttachment);
  const [fileReferences, setFileReferences] = useState<string[]>([]);
  const [previewContextSelected, setPreviewContextSelected] = useState(false);
  const selectedPreviewUrlRef = useRef<string | null>(null);
  const [dismissedPreviews, setDismissedPreviews] = useState<ReadonlySet<string>>(() => new Set());
  const previewContextKey = `${conversation.id}\0${previewContextUrl ?? ""}`;
  const visiblePreviewContextUrl = previewContextUrl && !dismissedPreviews.has(previewContextKey)
    ? previewContextUrl : null;
  const [routeRepairing, setRouteRepairing] = useState(false);
  const [conversationUpdatePending, setConversationUpdatePending] = useState(false);
  const [conversationUpdateError, setConversationUpdateError] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [commandSurface, setCommandSurface] = useState<"goal" | "resume" | null>(null);
  const conversationUpdateSequenceRef = useRef(0);
  const menuController = useComposerMenus();
  const { menu, dismissMenu } = menuController;
  useNativePreviewSuspension(menu !== null || conversationContext.previewPacketId !== null || conversationContext.confirmation !== null || agentContextRequest !== null);
  const composerRef = useRef<HTMLElement>(null);
  const focusInput = useCallback(() => textareaRef.current?.focus(), []);
  const skillCompletion = useComposerSkillCompletion(skills, messageText, menu === "skills");
  const { setMenuTrigger } = menuController;
  useLayoutEffect(() => {
    setMenuTrigger("skills", textareaRef.current);
    return () => setMenuTrigger("skills", null);
  }, [setMenuTrigger]);
  const slashMatch = /^\/([\w.:-]*)$/u.exec(message.trim());
  const dismissCommandSurface = useCallback((
    reason: "action" | "escape" | "outside" | "owner-change",
  ) => {
    setCommandSurface(null);
    if (reason === "action" || reason === "escape") {
      window.requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }, []);

  conversationIdRef.current = conversation.id;
  useLayoutEffect(() => { attachmentAuthorityRef.current = { key: attachmentAuthorityKey, conversationId: conversation.id }; return () => { if (attachmentAuthorityRef.current.key === attachmentAuthorityKey) attachmentAuthorityRef.current = { key: "", conversationId: "" }; }; }, [attachmentAuthorityKey, conversation.id]);

  const flushDraftPersistence = useCallback((): void => {
    if (draftPersistenceTimerRef.current !== null) {
      window.clearTimeout(draftPersistenceTimerRef.current);
      draftPersistenceTimerRef.current = null;
    }
    if (draftPersistenceMaxWaitTimerRef.current !== null) {
      window.clearTimeout(draftPersistenceMaxWaitTimerRef.current);
      draftPersistenceMaxWaitTimerRef.current = null;
    }
    const pending = pendingDraftRef.current;
    pendingDraftRef.current = null;
    if (!pending) return;
    persistComposerDraft(pending.conversationId, pending.value);
  }, []);

  const scheduleDraftPersistence = useCallback((
    conversationId: string,
    value: string,
  ): void => {
    if (draftPersistenceTimerRef.current !== null) {
      window.clearTimeout(draftPersistenceTimerRef.current);
    }
    pendingDraftRef.current = { conversationId, value };
    draftPersistenceTimerRef.current = window.setTimeout(
      flushDraftPersistence,
      DRAFT_PERSISTENCE_DELAY_MS,
    );
    if (draftPersistenceMaxWaitTimerRef.current === null) {
      draftPersistenceMaxWaitTimerRef.current = window.setTimeout(
        flushDraftPersistence,
        DRAFT_PERSISTENCE_MAX_WAIT_MS,
      );
    }
  }, [flushDraftPersistence]);

  const persistDraftChange = useCallback((
    conversationId: string,
    previous: string,
    next: string,
  ): void => {
    if (!previous && next) {
      // Make the first recoverable character durable immediately. Later edits
      // coalesce for 275 ms, with a one-second maximum loss window while the
      // user types continuously.
      pendingDraftRef.current = { conversationId, value: next };
      flushDraftPersistence();
      return;
    }
    scheduleDraftPersistence(conversationId, next);
  }, [flushDraftPersistence, scheduleDraftPersistence]);

  useComposerDetachmentOwnership({
    conversationId: conversation.id,
    flushDraftPersistence,
    readDraft: () => draftValueRef.current,
    readState: () => ({
      attachmentCount: attachmentsRef.current.length,
      conversationContextPending: conversationContextHandoffEnabled && (conversationContext.draftContextPackets.length > 0 || conversationContext.previewPacketId !== null || agentContextRequest !== null),
      fileReferenceCount: fileReferences.length,
      mutationInFlight: dictating || attachmentImportingRef.current || submittingRef.current
        || stopClaimRef.current !== null
        || routeRepairing
        || conversationUpdatePending,
      previewContextSelected: selectedPreviewUrlRef.current !== null,
      promptContextSelected: Boolean(promptContext),
    }),
  });

  const markEditorChanged = (conversationId = conversation.id): void => {
    editorRevisionSequenceRef.current += 1;
    editorRevisionsRef.current.set(
      conversationId,
      editorRevisionSequenceRef.current,
    );
  };

  releaseAttachmentRef.current = onReleaseAttachment;

  useEffect(() => {
    const nextPromptContext = promptContext ?? null;
    const previousPromptContext = promptContextsRef.current.get(conversation.id);
    if (
      promptContextsRef.current.has(conversation.id)
      && previousPromptContext !== nextPromptContext
    ) {
      editorRevisionSequenceRef.current += 1;
      editorRevisionsRef.current.set(
        conversation.id,
        editorRevisionSequenceRef.current,
      );
    }
    promptContextsRef.current.set(conversation.id, nextPromptContext);
  }, [conversation.id, promptContext]);

  useEffect(() => {
    if (!previewContextSelected) return;
    const next = visiblePreviewContextUrl;
    if (selectedPreviewUrlRef.current === next) return;
    selectedPreviewUrlRef.current = next;
    editorRevisionSequenceRef.current += 1;
    editorRevisionsRef.current.set(
      conversation.id,
      editorRevisionSequenceRef.current,
    );
    if (!next) setPreviewContextSelected(false);
  }, [conversation.id, previewContextSelected, visiblePreviewContextUrl]);

  useEffect(() => {
    flushDraftPersistence();
    attachmentImportSequenceRef.current += 1; attachmentImportingRef.current = false; setAttachmentImporting(false);
    if (submissionReleaseTimerRef.current !== null) {
      window.clearTimeout(submissionReleaseTimerRef.current);
      submissionReleaseTimerRef.current = null;
    }
    submittingRef.current = false;
    setSubmitting(false);
    const nextDraft = readComposerDraft(conversation.id);
    draftValueRef.current = nextDraft;
    setMessage(nextDraft);
    resetCitations();
    const ownerId = conversation.id;
    const restored = takeComposerDraftAttachments(ownerId);
    attachmentsRef.current = restored;
    setAttachments(restored); pendingAttachmentIdsRef.current = new Set(); setPendingAttachmentIds(new Set());
    setFileReferences([]);
    selectedPreviewUrlRef.current = null;
    setPreviewContextSelected(false);
    setRouteRepairing(false);
    conversationUpdateSequenceRef.current += 1;
    setConversationUpdatePending(false);
    setConversationUpdateError(null);
    setAttachmentError(null);
    dismissMenu("context-change");
    const queueOwned = queueOwnedAttachmentIdsRef.current;
    const editingQueued = editingQueuedRef;
    return () => {
      const unsent = editingQueued.current ? [] : attachmentsRef.current.filter(({ id }) =>
        !pendingAttachmentIdsRef.current.has(id) && !queueOwned.has(id));
      attachmentsRef.current = [];
      keepComposerDraftAttachments(ownerId, unsent, (id) => releaseAttachmentRef.current(id));
    };
  }, [
    conversation.id,
    dismissMenu,
    flushDraftPersistence,
    resetCitations,
  ]);

  useComposerPrefill({
    conversation, flushDraftPersistence,
    groupDraftBusy: disabled || submitting || sending || conversationUpdatePending || routeRepairing,
    conversationIdRef, draftValueRef, markEditorChanged, persistDraftChange, setMessage, textareaRef,
    skipDraftPersistenceRef: editingQueuedRef,
    receiveCitation: (citation, sourceAnchor) => citations.receiveCitation(citation, sourceAnchor),
  });

  const dismissMenuForRun = useEffectEvent(() => {
    if (menu !== "presets" && menu !== "stash") dismissMenu("context-change");
  });
  useEffect(() => {
    if (running) {
      dismissMenuForRun();
      if (submissionReleaseTimerRef.current !== null) {
        window.clearTimeout(submissionReleaseTimerRef.current);
        submissionReleaseTimerRef.current = null;
      }
      submittingRef.current = false;
      setSubmitting(false);
      return;
    }
  }, [running]);

  useEffect(() => () => {
    if (submissionReleaseTimerRef.current !== null) window.clearTimeout(submissionReleaseTimerRef.current);
  }, []);

  useEffect(() => {
    const flushBeforeUnload = (): void => {
      flushDraftPersistence();
      const unsent = attachmentsRef.current;
      attachmentsRef.current = [];
      for (const attachment of unsent) {
        void releaseAttachmentRef.current(attachment.id);
      }
    };
    window.addEventListener("beforeunload", flushBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", flushBeforeUnload);
      flushDraftPersistence();
    };
  }, [flushDraftPersistence]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyMessage = (next: string): void => {
    const previous = draftValueRef.current;
    if (next === previous) return;
    markEditorChanged(); draftValueRef.current = next;
    if (!editingQueuedRef.current) persistDraftChange(conversation.id, previous, next);
    if (compactNotice) clearCompactNotice(); setMessage(next);
  };

  const draftHasExtras = (): boolean => attachmentsRef.current.length > 0 || pendingAttachmentIdsRef.current.size > 0 || attachmentImportingRef.current || Boolean(promptContext) || selectedPreviewUrlRef.current !== null || fileReferences.length > 0 || contextPacketIds.length > 0;
  const promptHistoryController = useComposerPromptHistory({
    conversationId: conversation.id, entries: promptHistory, latestTurn: latestKnownTurn, message,
    onApplyMessage: applyMessage, readEditorRevision: () => editorRevisionsRef.current.get(conversation.id) ?? 0,
    canRestoreStoppedPrompt: () => draftValueRef.current.length === 0 && !submittingRef.current && !draftHasExtras(), textareaRef,
  });
  useComposerEditRestore({ conversationId: conversation.id, restoreText: promptHistoryController.restoreEdit,
    draft: () => ({ text: draftValueRef.current.trim().length > 0, extras: draftHasExtras() }) });
  const updateMessage = promptHistoryController.replaceMessage;
  const updateMessageText = citations.updateMessageText;
  const agentCall = useComposerAgentCall({ conversationId: conversation.id, providerId: conversation.providerId, message: messageText, customAgents, replaceMessage: updateMessageText, textareaRef, onOpenSettings: onOpenCustomAgentSettings });

  const addFileReference = (path: string): void => {
    if (editingQueuedRef.current || fileReferences.includes(path)) return;
    markEditorChanged(); setFileReferences([...fileReferences, path]);
  };

  const clearPromptContext = (): void => { if (promptContext) { markEditorChanged(); promptContextsRef.current.set(conversation.id, null); onClearPromptContext?.(); } };

  const togglePreviewContext = (): void => {
    markEditorChanged();
    const next = selectedPreviewUrlRef.current ? null : visiblePreviewContextUrl;
    selectedPreviewUrlRef.current = next;
    setPreviewContextSelected(Boolean(next));
  };

  const dismissPreviewContext = (): void => {
    if (!visiblePreviewContextUrl) return;
    setDismissedPreviews((previous) => new Set(previous).add(previewContextKey));
    if (selectedPreviewUrlRef.current) {
      markEditorChanged();
      selectedPreviewUrlRef.current = null;
      setPreviewContextSelected(false);
    }
    textareaRef.current?.focus();
  };

  const submit = (): Promise<void> => submitWith(undefined);
  const submitWith = async (historyOverride: "compact" | "full" | undefined): Promise<void> => {
    if (dictating) return;
    if (attachmentImportingRef.current || conversationContext.isReferencing()) return;
    const compactCommand = parseCompactComposerCommand(message);
    if (compactCommand) {
      await compact(compactCommand);
      return;
    }
    if (stopAndSendTurnId) {
      await queueCurrentMessage(stopAndSendTurnId);
      return;
    }
    if (documentBlocksFollowUp) {
      if (queueAcceptsDocuments) await queueCurrentMessage();
      else setAttachmentError(DOCUMENT_FOLLOW_UP_UNSUPPORTED);
      return;
    }
    if (running && contextPacketIds.length > 0) {
      setAttachmentError("Follow-ups while the agent is working cannot include a referenced chat. Send this after the turn ends, or remove the reference.");
      return;
    }
    const call = agentCall.resolveSubmit(messageText, running);
    if (call.kind === "hold") { if (call.error) setAttachmentError(call.error); return; }
    const request = running
      ? {
          visibleContent: message.trim(),
          context: undefined,
        }
      : buildComposerTurnRequest(
          composeComposerCitations(citations.draft.citations, call.content),
          attachments,
          promptContext,
          fileReferences,
          selectedPreviewUrlRef.current,
          contextPacketIds,
          call.agentId,
        );
    if ((!canSend && followUpState !== "ready") || submittingRef.current || stopClaimRef.current || stopping) return;
    const compactAndSend = !running && onCompactAndSend !== undefined && (
      historyOverride === "compact" || (historyOverride === undefined && compactOnReturn.active)
    );
    flushDraftPersistence();
    const submittedAttachments = [...attachmentsRef.current];
    const submittedConversationId = conversation.id;
    const submittedDraft = message;
    const submittedPromptContext = promptContext;
    const submittedPreviewUrl = selectedPreviewUrlRef.current;
    const submittedRevision =
      editorRevisionsRef.current.get(submittedConversationId) ?? 0;
    const submissionSequence = submissionSequenceRef.current + 1;
    submissionSequenceRef.current = submissionSequence;
    activeSubmissionsRef.current.set(
      submittedConversationId,
      submissionSequence,
    );
    // Submitted files must remain registered while the provider reads them.
    // Removing them from the unsent ref prevents an unmount from releasing
    // their temporary copies after the server has accepted the turn.
    attachmentsRef.current = [];
    submittingRef.current = true;
    setSubmitting(true);
    compactOnReturn.begin(submittedConversationId, compactAndSend);
    const restoreSubmission = (): boolean => {
      const ownsSubmission =
        activeSubmissionsRef.current.get(submittedConversationId)
        === submissionSequence;
      if (ownsSubmission) {
        activeSubmissionsRef.current.delete(submittedConversationId);
      }
      const showsSubmittedConversation = mountedRef.current
        && conversationIdRef.current === submittedConversationId;
      const ownsCurrentComposer = ownsSubmission && showsSubmittedConversation;
      const editorUnchanged =
        (editorRevisionsRef.current.get(submittedConversationId) ?? 0)
          === submittedRevision
        && promptContextsRef.current.get(submittedConversationId)
          === (submittedPromptContext ?? null)
        && selectedPreviewUrlRef.current === submittedPreviewUrl;
      const restoresSubmission = ownsCurrentComposer && editorUnchanged;
      const shownIds = new Set(shownAttachmentsRef.current.map(({ id }) => id));
      const retained = !showsSubmittedConversation ? [] : restoresSubmission
        ? submittedAttachments
        : submittedAttachments.filter(({ id }) => shownIds.has(id));
      if (!showsSubmittedConversation && ownsSubmission) {
        keepComposerDraftAttachments(submittedConversationId, submittedAttachments, (id) => releaseAttachmentRef.current(id));
        return false;
      }
      const retainedIds = new Set(retained.map(({ id }) => id));
      if (restoresSubmission) setMessage(submittedDraft);
      if (retained.length > 0) {
        attachmentsRef.current = [...retained, ...attachmentsRef.current];
        setAttachments((current) => [
          ...retained,
          ...current.filter(({ id }) => !retainedIds.has(id)),
        ]);
      }
      for (const attachment of submittedAttachments) {
        if (!retainedIds.has(attachment.id)) {
          void releaseAttachmentRef.current(attachment.id);
        }
      }
      // The workspace-level toast presents the failure; the current composer
      // keeps failed attachments available for retry when it is still mounted.
      if (ownsCurrentComposer) {
        submittingRef.current = false;
        setSubmitting(false);
        textareaRef.current?.focus();
      }
      return ownsCurrentComposer;
    };
    try {
      if (compactAndSend) {
        const result = await onCompactAndSend(
          request.visibleContent,
          submittedAttachments,
          request.context,
        );
        if (result.outcome === "compaction-failed") {
          if (restoreSubmission()) compactOnReturn.fail(submittedConversationId, result.message);
          return;
        }
      } else {
        await onSend(
          running ? request.visibleContent || attachmentFallback : request.visibleContent,
          submittedAttachments,
          request.context,
        );
      }
      const ownsSubmission =
        activeSubmissionsRef.current.get(submittedConversationId)
        === submissionSequence;
      if (!ownsSubmission) return;
      activeSubmissionsRef.current.delete(submittedConversationId);
      const editorUnchanged =
        (editorRevisionsRef.current.get(submittedConversationId) ?? 0)
          === submittedRevision
        && promptContextsRef.current.get(submittedConversationId)
          === (submittedPromptContext ?? null)
        && selectedPreviewUrlRef.current === submittedPreviewUrl;
      if (editorUnchanged) {
        clearPersistedComposerDraft(submittedConversationId, submittedDraft);
      }
      agentCall.clearSent(submittedConversationId, request.context?.calledAgent?.agentId);
      if (!mountedRef.current || conversationIdRef.current !== submittedConversationId) return;
      const acceptedIds = new Set(submittedAttachments.map(({ id }) => id));
      setAttachments((current) => current.filter(({ id }) => !acceptedIds.has(id)));
      if (editorUnchanged) {
        promptHistoryController.reset(""); draftValueRef.current = "";
        setMessage("");
        setAttachmentError(null);
        setFileReferences([]);
        selectedPreviewUrlRef.current = null;
        setPreviewContextSelected(false);
        promptContextsRef.current.set(submittedConversationId, null);
        onClearPromptContext?.();
      }
      compactOnReturn.reset();
      textareaRef.current?.focus();
      if (running) {
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }
      submissionReleaseTimerRef.current = window.setTimeout(() => {
        submissionReleaseTimerRef.current = null;
        submittingRef.current = false;
        if (mountedRef.current && conversationIdRef.current === submittedConversationId) {
          setSubmitting(false);
        }
      }, COMPOSER_ACTION_STALE_FALLBACK_MS);
    } catch (error) {
      if (restoreSubmission() && compactAndSend) {
        compactOnReturn.fail(
          submittedConversationId,
          error instanceof Error ? error.message : "Compaction did not start. Nothing was sent.",
        );
      }
    } finally {
      compactOnReturn.end(submittedConversationId);
    }
  };

  const imageInputUnavailableReason = harnessImageInputUnavailableReason(conversation.modelSelection.harnessId);
  const { adoptAttachments, chooseAttachments, importAttachments, reattachAttachment, removeAttachment } =
    composerAttachmentActions({
      attachmentAuthorityRef,
      attachmentAuthorityKey,
      attachmentImportSequenceRef,
      attachmentImportingRef,
      attachmentsRef, pendingAttachmentIdsRef,
      blocked: disabled || sending,
      conversationId: conversation.id,
      markEditorChanged,
      mountedRef,
      onChooseAttachments,
      onImportAttachments,
      releaseAttachmentRef,
      running, imageInputUnavailableReason,
      documentsWhileRunning: Boolean(onQueueCommand),
      transferringAttachmentIdsRef: queueOwnedAttachmentIdsRef,
      setAttachments,
      setAttachmentImporting, setPendingAttachmentIds,
      setAttachmentError,
      submittingRef,
      reattachedSourcesRef,
    });

  const routeState = useMemo(() => resolveComposerRouteState({
    conversationProviderId: conversation.providerId,
    selection: conversation.modelSelection,
    providers,
    profiles: backendProfiles,
  }), [
    backendProfiles,
    conversation.modelSelection,
    conversation.providerId,
    providers,
  ]);
  const selectedProvider = routeState.provider;
  const selectedBackendProfile = routeState.profile;
  const selectedModel = routeState.model;
  const selectedReasoning = conversation.modelSelection.reasoningEffort
    ?? selectedModel?.defaultReasoningEffort
    ?? "";
  const selectedFastMode = modelSelectionUsesFastMode(conversation.modelSelection);
  const routeReadiness = routeState.readiness;
  const selectedIdentityLabel = selectedBackendProfile
    ? `${composerHarnessLabel(selectedBackendProfile.harnessId)} · ${selectedBackendProfile.displayName} · ${selectedModel?.label ?? conversation.modelSelection.modelId}`
    : selectedProvider
      ? `${providerIdentityLabels?.[selectedProvider.id] ?? selectedProvider.label} · ${selectedModel?.label ?? conversation.modelSelection.modelId}`
      : conversation.modelSelection.backendProfileDisplayName;
  useComposerSnapshots(conversation.id, adoptAttachments, textareaRef);
  useComposerPreviewAnnotations(conversation.id, adoptAttachments, setAttachmentError, textareaRef);
  useComposerAttachmentReattach(conversation.id, reattachAttachment);
  const attachmentFallback = running
    ? "Please inspect the attached image."
    : "Please inspect the attached file.";
  const composedLength = (message.trim() || (attachments.length > 0 ? attachmentFallback : selectedPreviewUrlRef.current ? "Please inspect the current preview." : contextPacketIds.length > 0 ? "Please use the selected chat context." : "Please review the selected diff context.")).length;
  const typedMessageLimit = MAX_CHAT_MESSAGE_CHARS;
  const messageFits = composedLength <= MAX_CHAT_MESSAGE_CHARS;
  const draftHasContent = Boolean(message.trim()) || attachments.length > 0 || Boolean(promptContext) || previewContextSelected || contextPacketIds.length > 0;
  const sendBlocked = dictating || !messageFits || !routeReadiness.ready || disabled || attachmentImporting || conversationContext.referencing || conversationUpdatePending;
  const sendEligible = draftHasContent && !sendBlocked;
  const compaction = shellCompaction ?? conversation.compaction ?? null;
  const shellCompacting = compaction?.state === "compacting";
  const queuedEdit = useQueuedMessageEdit({
    conversationId: conversation.id, providers, message, attachments, fileReferences, promptContext,
    previewContextSelected, contextPacketIds, calledAgentId: agentCall.calledAgentId, attachmentFallback,
    hasPendingQuestionOrApproval, disabled, submitting, sending, conversationUpdatePending, onQueueCommand,
    refs: { attachmentsRef, draftValueRef, isEditingRef: editingQueuedRef, queueOwnedAttachmentIdsRef, releaseAttachmentRef, selectedPreviewUrlRef, textareaRef },
    setMessage, setAttachments, setFileReferences, setPreviewContextSelected, setAttachmentError,
    flushDraftPersistence, markEditorChanged, visiblePreviewContextUrl,
  });
  citations.connect({ replaceMessage: updateMessage, submit: queuedEdit.isEditing ? queuedEdit.save : submit });
  const handleRemoveAttachment = (attachment: ChatAttachment): void => {
    if (!queuedEdit.handleRemoveAttachment(attachment)) removeAttachment(attachment);
  };
  const resumeEligible = !dictating && !running && !submitting && !sending && !shellCompacting && !draftHasContent
    && !queuedEdit.isEditing && !hasPendingQuestionOrApproval && queueSummary.canResume;
  const primaryAction = composerPrimaryActionState({
    sendEligible, submitting, sending: sending || shellCompacting, running, stopping, resuming, resumeEligible,
  });
  const canSend = primaryAction === "send-ready";
  const compactOnReturn = useCompactOnReturn({
    conversationId: conversation.id, selection: conversation.modelSelection, profile: selectedBackendProfile,
    provider: selectedProvider, usage, compaction, setting: compactOnReturnSetting,
    available: onCompactAndSend !== undefined && Boolean(conversation.providerSessionId),
    providerHandoffPending: Boolean(latestKnownTurn && latestKnownTurn.providerId !== conversation.providerId),
    latestTurn: latestKnownTurn, message, running, sendable: canSend,
  });
  const attachmentsAreImages = attachments.every(({ mimeType }) => chatAttachmentKind(mimeType) === "image");
  const { compactNotice, clearCompactNotice, compact, compactUnavailableReason } = useComposerCompaction({
    conversationId: conversation.id, providerId: conversation.providerId, message, canSend, running,
    blocked: attachments.length > 0 || Boolean(promptContext) || previewContextSelected || fileReferences.length > 0
      || contextPacketIds.length > 0 || conversationContext.referencing,
    flushDraftPersistence, conversationIdRef, mountedRef, submittingRef, editorRevisions: editorRevisionsRef,
    draftValueRef, textareaRef, clearMessage: () => { promptHistoryController.reset(""); setMessage(""); }, setSubmitting, onCompact,
  });
  const activeTurnProvider = providers.find(({ id }) => id === (latestKnownTurn?.providerId ?? conversation.providerId));
  const steerCapabilities = resolveHarnessSteeringCapabilities(latestKnownTurn?.harnessId ?? null, activeTurnProvider?.capabilityContract);
  const followUpState = composerFollowUpState({
    running, stopping, harnessId: latestKnownTurn?.harnessId ?? null,
    capabilityContract: activeTurnProvider?.capabilityContract,
    hasAttachments: attachments.length > 0, compacting: shellCompacting,
    hasDraft: Boolean(message.trim()) || attachments.length > 0,
    textOnly: attachmentsAreImages && !promptContext && !agentCall.calledAgentId && !previewContextSelected
      && fileReferences.length === 0 && messageFits && !conversationContext.referencing && !disabled,
    submitting, sending,
  });
  const queueAcceptsDocuments = Boolean(onQueueCommand);
  const queueBlocked = (!attachmentsAreImages && !queueAcceptsDocuments) || Boolean(promptContext) || Boolean(agentCall.calledAgentId) || agentCall.invocationPending || previewContextSelected
    || fileReferences.length > 0 || contextPacketIds.length > 0;
  const canQueue = running && sendEligible && !queueBlocked && !submitting && !sending && !queuedEdit.isEditing;
  const documentBlocksFollowUp = running && !attachmentsAreImages;
  const stopAndSendTurnId = followUpState === "stop-and-send" && canQueue && onQueueCommand ? latestKnownTurn?.id ?? null : null;
  const visiblePrimaryAction = primaryAction === "stop-ready" && stopAndSendTurnId ? "stop-and-send" : primaryAction;
  const stopAndKeepFocus = async (): Promise<void> => {
    const origin = document.activeElement;
    if (await stop() && focusWasLost(origin)) textareaRef.current?.focus();
  };
  const resumeAndKeepFocus = async (): Promise<void> => {
    const origin = document.activeElement;
    if (await resume() && focusWasLost(origin)) textareaRef.current?.focus();
  };
  const { queueCurrentMessage } = composerQueueHandoff({
    conversationId: conversation.id, message, attachmentFallback, onQueueCommand, canQueue, documentBlocksFollowUp,
    editBlocked: { draft: false, busy: false },
    refs: { attachmentsRef, conversationIdRef, draftValueRef, mountedRef, pendingAttachmentIdsRef, queueingRef, queueOwnedAttachmentIdsRef, releaseAttachmentRef, textareaRef },
    setAttachments, setAttachmentError, setPendingAttachmentIds, setMessage, setQueueEditPending: () => undefined,
    isReferencing: conversationContext.isReferencing,
    flushDraftPersistence, markEditorChanged, resetHistory: promptHistoryController.reset, updateMessage, reattachAttachment,
  });
  const runRouteRepair = async (): Promise<void> => {
    if (routeReadiness.ready || !routeReadiness.action || routeRepairing) return;
    const action = routeReadiness.action;
    if (action === "install") {
      onOpenProviderSetup(conversation.providerId);
      return;
    }
    if (action === "connect") {
      onConnectProvider(conversation.providerId);
      return;
    }
    if (action === "add-key") {
      if (selectedBackendProfile) onOpenBackendSetup(selectedBackendProfile.id);
      return;
    }
    if (action === "configure") {
      if (selectedBackendProfile) onOpenBackendSetup(selectedBackendProfile.id);
      return;
    }
    setRouteRepairing(true);
    try {
      if (action === "probe" && selectedBackendProfile) {
        await onProbeBackendProfile(
          selectedBackendProfile.id,
          [conversation.modelSelection.modelId],
        );
      } else {
        onRefreshProvider(conversation.providerId);
      }
    } finally {
      if (mountedRef.current) setRouteRepairing(false);
    }
  };
  const submissionPending = !running && (submitting || sending);
  const followUpPending = followUpState === "pending";
  const reasoningLabel = selectedModel?.reasoningOptions.find(({ value }) => value === selectedReasoning)?.label ?? "Provider default";
  const updateConversation = async (
    update: Parameters<ComposerProps["onUpdateConversation"]>[0],
  ): Promise<void> => {
    const sequence = conversationUpdateSequenceRef.current + 1;
    conversationUpdateSequenceRef.current = sequence;
    setConversationUpdatePending(true);
    setConversationUpdateError(null);
    try {
      await onUpdateConversation(update);
    } catch (error) {
      if (mountedRef.current && conversationUpdateSequenceRef.current === sequence) {
        setConversationUpdateError(
          error instanceof Error
            ? error.message
            : "The conversation setting could not be updated.",
        );
      }
      throw error;
    } finally {
      if (mountedRef.current && conversationUpdateSequenceRef.current === sequence) {
        setConversationUpdatePending(false);
      }
    }
  };
  const updateReasoningEffort = async (
    reasoningEffort: string,
  ): Promise<void> => {
    await updateConversation({
      modelSelection: {
        ...conversation.modelSelection,
        reasoningEffort,
      },
    });
  };
  const updateFastMode = async (enabled: boolean): Promise<void> => {
    const providerValue = enabled
      ? selectedModel?.fastMode?.providerValue ?? null
      : null;
    if (enabled && !providerValue) {
      throw new Error("Fast mode is unavailable.");
    }
    const modelSelection = withModelSelectionFastMode(
      conversation.modelSelection,
      providerValue,
    );
    if (
      JSON.stringify(modelSelection.providerOptions)
      === JSON.stringify(conversation.modelSelection.providerOptions)
    ) return;
    await updateConversation({ modelSelection });
  };
  const modelRoutes = useMemo(() => buildComposerModelRoutes(
    providers,
    backendProfiles,
    conversation.modelSelection,
    providerIdentityLabels,
  ), [backendProfiles, conversation.modelSelection, providerIdentityLabels, providers]);
  const selectedModelRoute = useMemo(() => selectedModelSearchRoute(
    modelRoutes,
    conversation.modelSelection,
  ), [conversation.modelSelection, modelRoutes]);
  const chooseModelRoute = async (route: ComposerModelRoute): Promise<void> => {
    const providerId = route.providerId
      ?? providerIdForHarness(route.selection.harnessId);
    await updateConversation({
      ...(providerId ? { providerId } : {}),
      modelSelection: route.selection,
      ...(route.configuration && {
        accessMode: route.configuration.accessMode,
        interactionMode: route.configuration.interactionMode,
      }),
    });
  };
  // Derived from durable facts so it survives reloads, other windows, and
  // every send path: the next turn hands this chat to the chat's provider.
  const providerHandoffPending = Boolean(latestKnownTurn && latestKnownTurn.providerId !== conversation.providerId);
  const handoffNotice = providerHandoffPending
    ? `Next message starts a new ${providerRouteLabel(
      conversation.providerId,
      providerBackendName(conversation.providerId, conversation.modelSelection),
      providerIdentityLabels,
    )} session with this chat's earlier messages as context.`
    : null;
  const updatePromptStash = (
    update: (current: readonly PromptStashEntry[]) => PromptStashEntry[],
  ): boolean => {
    if (!promptStashEnabled) return false;
    const next = persistPromptStashUpdate(
      window.localStorage,
      readPromptStash(window.localStorage, conversation.id),
      update,
      conversation.id,
    );
    if (!next) return false;
    setPromptStash(next);
    window.dispatchEvent(new Event(PROMPT_STASH_CHANGED_EVENT));
    return true;
  };
  const currentPromptStashRoute = {
    harnessId: conversation.modelSelection.harnessId,
    backendProfileId: conversation.modelSelection.backendProfileId,
    modelId: conversation.modelSelection.modelId,
    reasoningEffort: conversation.modelSelection.reasoningEffort,
    ...((selectedModel?.fastMode || selectedFastMode)
      && routeSupportsNativeFastModeIdentity(conversation.modelSelection)
      ? { fastMode: selectedFastMode }
      : {}),
  };
  const stashCurrentPrompt = (): void => {
    if (!message.trim() || attachments.length > 0) return;
    const persisted = updatePromptStash((current) => addPromptStashEntry(
      current,
      message,
      currentPromptStashRoute,
    ));
    if (!persisted) return;
    updateMessage("");
    textareaRef.current?.focus();
  };
  const restoreStashedPrompt = (entry: PromptStashEntry): void => {
    if (
      attachments.length > 0
      || !readPromptStash(window.localStorage, conversation.id).some((saved) => saved.id === entry.id && saved.content === entry.content)
      || !promptStashRouteMatches(
        conversation.modelSelection,
        entry.route,
      )
    ) return;
    const persisted = updatePromptStash((current) => {
      const withoutRestored = advanceRecurringPrompt(current, entry.id);
      return message.trim()
        ? addPromptStashEntry(
            withoutRestored,
            message,
            currentPromptStashRoute,
          )
        : withoutRestored;
    });
    if (!persisted) return;
    updateMessage(entry.content);
    textareaRef.current?.focus();
  };
  const applyPromptPreset = async (preset: PromptPreset): Promise<boolean> => {
    const textarea = textareaRef.current;
    const { insertPromptPreset } = await import("../../utils/promptPresets");
    const insertion = insertPromptPreset(
      messageText,
      preset.body,
      textarea?.selectionStart ?? messageText.length,
      textarea?.selectionEnd ?? messageText.length,
    );
    if (!insertion) return false;
    updateMessageText(insertion.value);
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(
        insertion.selectionStart,
        insertion.selectionEnd,
      );
    });
    return true;
  };
  const insertSkill = (skill: (typeof skills)[number]): void => {
    const textarea = textareaRef.current;
    const insertion = insertComposerSkillToken(
      messageText,
      skill.name,
      textarea?.selectionStart ?? messageText.length,
      textarea?.selectionEnd ?? messageText.length,
    );
    skillCompletion.markSkillAccepted(insertion.value, insertion.selectionStart);
    if (insertion.inserted) updateMessageText(insertion.value);
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(
        insertion.selectionStart,
        insertion.selectionEnd,
      );
    });
  };
  const conversationProvider = providers.find(({ id }) => id === conversation.providerId);
  const promptRestoreBlockedReason = useCallback((entry: PromptStashEntry) => (
    attachments.length > 0
      ? "Remove attachments before restoring another prompt"
      : promptStashRestoreBlockedReason(conversation.modelSelection, entry.route)
  ), [attachments.length, conversation.modelSelection]);
  const toolbarActions = useStableActions({
    insertTranscript: (value: string) => {
      const next = citations.textChanged(value);
      if (next.length > MAX_CHAT_MESSAGE_CHARS) return false;
      promptHistoryController.onMessageChange(next);
      return true;
    },
    chooseAttachments, insertSkill, applyPromptPreset, stashCurrentPrompt, restoreStashedPrompt,
    removeStashedPrompt: (entryId: string) => updatePromptStash((current) => removePromptStashEntry(current, entryId)),
    setPromptRecurrence: (entryId: string, recurrence: PromptStashEntry["recurrence"]) =>
      updatePromptStash((current) => setPromptStashRecurrence(current, entryId, recurrence)),
    chooseModelRoute, updateReasoningEffort, updateFastMode, updateConversation,
    sendQueued: (content: string, queuedAttachments: ChatAttachment[]) => onSend(content, queuedAttachments, undefined),
    submit, stopAndKeepFocus, resumeAndKeepFocus,
  });
  const canStashPrompt = Boolean(message.trim()) && attachments.length === 0;
  const dictationDisabled = disabled || sending || submitting || queuedEdit.saving || conversationUpdatePending;
  const editId = queuedEdit.queueEdit.editingId;
  useLayoutEffect(() => { dictationRef.current?.checkDraft(messageText); }, [messageText]);
  const dictation = useMemo(() => typeof window.inertia?.dictation === "function" && (
    <Suspense fallback={null}>
      <DictationControl key={conversation.id + ":" + editId} ref={dictationRef}
        editor={textareaRef} host={dictationHost} disabled={dictationDisabled}
        onActiveChange={setDictating} onInsert={toolbarActions.insertTranscript} />
    </Suspense>
  ), [conversation.id, editId, dictationDisabled, toolbarActions]);
  const promptStashBlockedReason = attachments.length > 0
    ? "Remove attachments before stashing text"
    : message.trim() ? null : "Type a prompt to stash";
  const openModelChooser = (): void => {
    const chip = composerRef.current?.querySelector<HTMLButtonElement>(".selected-model-chip");
    if (chip?.getAttribute("aria-expanded") !== "true") chip?.click();
  };
  const compactionNotice = compactOnReturn.notice(compactNotice);
  return (
    <StatusSurfaceBoundary scope={conversation.id}>
    <div className="composer-shell">
      <ComposerRouteStatus conversation={conversation} latestTurn={latestTurn} latestTurnSummary={latestTurnSummary}
        selectedBackendProfile={selectedBackendProfile} conversationProvider={conversationProvider}
        providerHandoffPending={providerHandoffPending} disabled={disabled} running={running}
        onOpenBackendSetup={onOpenBackendSetup} onLimitResetCommand={onLimitResetCommand} onContinueElsewhere={openModelChooser} />
      {compactOnReturn.failure && <CompactOnReturnFailure message={compactOnReturn.failure} disabled={submissionPending || running}
        onSendWithoutCompacting={() => void submitWith("full")} onTryAgain={() => void submitWith("compact")} />}
      {attachmentError && <ComposerErrorStatus id="composer-message" title="Check your message" message={attachmentError}
        onDismiss={() => setAttachmentError(null)} />}
      {conversationUpdateError && <ComposerErrorStatus id="composer-setting" title="Setting not changed" message={conversationUpdateError}
        onDismiss={() => setConversationUpdateError(null)} />}
      {attachmentImporting && <AttachmentImportStatus />}
      {!routeReadiness.ready && routeReadiness.transient && !disabled && <RouteCheckStatus title={routeReadiness.title} />}
      {compactionNotice && <CompactionStatus notice={compactionNotice} onDismiss={clearCompactNotice} />}
      <StatusSurface onReturnFocus={focusInput} />
      <section
        ref={composerRef}
        className={clsx(
          "composer",
          (menu || slashMatch || commandSurface || agentCall.menuVisible) && "has-open-menu",
        )}
        aria-label="Message composer"
        aria-busy={submissionPending || followUpPending || attachmentImporting || running || stopping || resuming || conversationUpdatePending}
        data-maximum-reasoning={isMaximumReasoning(selectedModel, selectedReasoning) ? "true" : undefined}
        data-primary-action={primaryAction}
        data-disabled={disabled || conversationUpdatePending}
        onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
        onDrop={(event) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); void importAttachments([...event.dataTransfer.files]); }}
      >
        {goal && (
          <ComposerBannerDock>
            <Suspense fallback={null}><ChatGoalControl {...goal} open={commandSurface === "goal"} onDismiss={dismissCommandSurface} /></Suspense>
          </ComposerBannerDock>
        )}
        <div className="composer-queue-slot" ref={setQueueHost} />
        <span className="composer-surface" aria-hidden="true" />
        <span className="composer-ultra-glow" aria-hidden="true" />
        <div className="composer-edit-banner-slot" ref={setEditBannerHost} />
        <div className="composer-dictation-slot" ref={dictationHost} />
        {commandSurface === "resume" && resumeOptions && resumeOptions.length > 0 && (
          <Suspense fallback={null}>
            <ChatResumeControl
              options={resumeOptions}
              open
              onDismiss={dismissCommandSurface}
              onResume={(resumeConversationId) => {
                onResumeConversation?.(resumeConversationId);
                onOpenResume();
              }}
            />
          </Suspense>
        )}
        <ComposerInputZone
          contextCards={<>{agentContextRequestEnabled && (
            <ComposerConversationContextRequestCard request={agentContextRequest} sources={contextSources} onCommand={onConversationContextCommand} onClosed={() => textareaRef.current?.focus()} />
          )}{conversationContextHandoffEnabled && (
            <>
              <ComposerConversationContextStrip controller={conversationContext} disabled={submissionPending || running} onConfirmationClosed={() => requestAnimationFrame(() => textareaRef.current?.focus())} />
              <ComposerConversationContextPreview controller={conversationContext} targetConversationId={conversation.id} onCommand={onConversationContextCommand} />
            </>
          )}</>}
          routeReadiness={routeReadiness} routeRepairing={routeRepairing}
          disabled={disabled || conversationUpdatePending || queuedEdit.saving}
          onRunRouteRepair={runRouteRepair} promptContext={promptContext} onClearPromptContext={clearPromptContext}
          previewContextUrl={visiblePreviewContextUrl} previewContextSelected={previewContextSelected}
          onTogglePreviewContext={togglePreviewContext} onDismissPreviewContext={dismissPreviewContext}
          attachments={attachments} attachmentsDisabled={attachmentImporting || submitting || queuedEdit.saving}
          pendingAttachmentIds={pendingAttachmentIds} onRemoveAttachment={handleRemoveAttachment}
          textareaRef={textareaRef} message={messageText}
          reservedCharacters={message.length - messageText.length}
          citationChips={citations.renderChips(queuedEdit.isEditing)}
          onMessageChange={(text) => {
            dictationRef.current?.editing(text);
            promptHistoryController.onMessageChange(citations.textChanged(text));
          }} onNavigatePromptHistory={promptHistoryController.navigate}
          onDictationKey={(event) => dictationRef.current?.handleKey(event) ?? false}
          onImportAttachments={importAttachments} onSubmit={submit} canQueue={canQueue}
          onQueue={() => void queueCurrentMessage()}
          editingQueued={queuedEdit.isEditing} onSaveEdit={queuedEdit.save} onCancelEdit={queuedEdit.cancel}
          canResume={primaryAction === "resume-ready"} onResume={resumeAndKeepFocus}
          running={running}
          placeholder={composerPlaceholder({ disabled, running, queueBlocked, questionWaiting, hasHistory: hasVisibleHistory || latestKnownTurn !== null, skillsAvailable: Boolean(skillsCapability?.available),
            stopsBeforeSending: running && Boolean(onQueueCommand) && !steerCapabilities.canSteer && steerCapabilities.canInterrupt })}
          submissionPending={submissionPending}
          followUpPending={followUpPending}
          typedMessageLimit={typedMessageLimit}
          messageFits={messageFits}
          onMentionQuery={onMentionQuery}
          conversationId={conversation.id}
          mentionResults={mentionResults}
          chatSuggestions={conversationContext.chatSuggestions} thisChatTitle={conversationContext.thisChatTitle}
          onAddFileReference={addFileReference}
          onReferenceChat={conversationContext.referenceChat} onReferenceThisChat={conversationContext.referenceThisChat}
          {...skillCompletion}
          acceptSkill={insertSkill}
          dismissSkills={() => dismissMenu("context-change")}
          slashMatch={slashMatch} agentCall={agentCall} providerCommandSource={{ load: onListProviderCommands, conversation }}
          onCompactCommand={() => void compact({ kind: "compact" })}
          compactUnavailableReason={compactUnavailableReason}
          handoffNotice={handoffNotice}
          goalAvailable={Boolean(goal)}
          onOpenGoal={() => {
            updateMessage("");
            setCommandSurface("goal");
          }}
          onOpenResume={() => {
            updateMessage("");
            // Only the in-chat picker can offer a choice. With nothing
            // resumable to choose between, fall back to opening the terminal so
            // its own banner explains why.
            if (resumeOptions && resumeOptions.length > 0) setCommandSurface("resume");
            else onOpenResume();
          }}
          onUpdateConversation={updateConversation}
        />
        <ComposerToolbar
          dictation={dictation}
          actions={actions} disabled={disabled} running={running}
          attachmentCount={attachments.length} attachmentDisabled={disabled || sending || submitting || attachmentImporting}
          onChooseAttachments={toolbarActions.chooseAttachments}
          imageInputUnavailableReason={imageInputUnavailableReason} onRunAction={onRunAction}
          skills={skills} skillsCapability={skillsCapability} skillsLoading={skillsLoading} skillsError={skillsError}
          skillQuery={skillCompletion.skillQuery} skillListboxId={skillCompletion.skillListboxId}
          activeSkillId={skillCompletion.activeSkill?.id ?? null} onListSkills={onListSkills} onInsertSkill={toolbarActions.insertSkill}
          promptPresets={promptPresets} promptPresetsEnabled={promptPresetsEnabled} promptStashEnabled={promptStashEnabled}
          currentPrompt={menu === "presets" ? messageText : ""} onApplyPromptPreset={toolbarActions.applyPromptPreset}
          onPromptPresetCommand={onPromptPresetCommand} promptStash={promptStash}
          canStashPrompt={canStashPrompt} promptStashBlockedReason={promptStashBlockedReason}
          promptRestoreBlockedReason={promptRestoreBlockedReason}
          onStashPrompt={toolbarActions.stashCurrentPrompt} onRestorePrompt={toolbarActions.restoreStashedPrompt}
          onRemoveStashedPrompt={toolbarActions.removeStashedPrompt} onSetPromptRecurrence={toolbarActions.setPromptRecurrence}
          modelRoutes={modelRoutes} selectedModelRoute={selectedModelRoute} onChooseModelRoute={toolbarActions.chooseModelRoute}
          selectedModel={selectedModel} selectedReasoning={selectedReasoning} reasoningLabel={reasoningLabel}
          selectedFastMode={selectedFastMode} onUpdateReasoningEffort={toolbarActions.updateReasoningEffort}
          onUpdateFastMode={toolbarActions.updateFastMode} conversation={conversation}
          checkoutBranch={checkoutBranch} showCheckoutContext={showCheckoutContext} scratchWorkspace={scratchWorkspace}
          newChatProjectPicker={newChatProjectPicker} newChatCheckout={newChatCheckout} onUpdateConversation={toolbarActions.updateConversation}
          conversationUpdatePending={conversationUpdatePending}
          menuController={menuController} selectedProvider={selectedProvider} selectedBackendProfile={selectedBackendProfile}
          selectedIdentityLabel={selectedIdentityLabel} usage={usage} usageDisplayMode={usageDisplayMode}
          latestTurn={latestTurn} onUsageDisplayModeChange={onUsageDisplayModeChange}
          primaryAction={visiblePrimaryAction} compactOnReturn={compactOnReturn.action}
          compacting={compactOnReturn.compactingOnReturn} promptCache={compactOnReturn.promptCache}
          canSendQueuedNow={!disabled && !sending && !shellCompacting && !attachmentImporting
            && (!running || (!stopping && !submitting && steerCapabilities.canSteer))}
          canSteer={steerCapabilities.canSteer} canInterrupt={steerCapabilities.canInterrupt}
          hasPendingQuestionOrApproval={hasPendingQuestionOrApproval}
          resuming={resuming} onResume={toolbarActions.resumeAndKeepFocus} providers={providers}
          queueHost={timelineQueueHost ?? queueHost} editBannerHost={editBannerHost}
          queuedTurnId={latestKnownTurn?.id ?? null} queuedTurnStatus={latestKnownTurn?.status ?? null}
          queuedTurnAuthoritative={queuedTurnAuthoritative}
          onSendQueued={toolbarActions.sendQueued}
          onQueueCommand={onQueueCommand} queueEdit={queuedEdit.queueEdit}
          onReleaseAttachment={onReleaseAttachment} onSubmit={toolbarActions.submit} onStop={toolbarActions.stopAndKeepFocus}
          onFocusInput={focusInput} awaitingInput={!draftHasContent && !sendBlocked}
        />
      </section>
    </div>
    </StatusSurfaceBoundary>
  );
});
