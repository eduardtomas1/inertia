import { parseAttachmentStorageGiB } from "../../shared/attachment-storage";
import { parsePreferredEditor } from "../../shared/editors";
import { TURN_FAILURE_KINDS, type TurnFailureKind } from "../../shared/turn-lifecycle";
import { snapshotSourceSchema } from "../../shared/snapshot-schemas";
import { previewAnnotationSchema } from "../../shared/preview-annotation";
import { parseProjectPreferences } from "../../shared/project-preference-parsing";
import { conversationSetupField, projectSetupField } from "./worktree-setup-repository";
import { isContextCompaction } from "../../shared/context-compaction";
import type { ConversationGroupMembership } from "../../shared/conversation-groups";
import { isHtmlRenderReference } from "../../shared/html-render";
import { isSecretRequestReference } from "../../shared/agent-secrets";
import { isMessageOriginDeviceId } from "../../shared/contracts/chat-message-schema";
import { watcherNoteAttributionSchema, type WatcherNoteAttribution } from "../../shared/watcher";
import { delegatedCompletionAttributionSchema, type DelegatedCompletionAttribution } from "../../shared/orchestration-delegation";
import { duoComparisonBriefFromJson } from "../../shared/duo-comparison-brief";
import { customAgentCallAttributionSchema, type CustomAgentCallAttribution } from "../../shared/custom-agents";
import {
  AGENT_RUN_STATES,
  type AgentActivity,
  type AgentGoal,
  type AgentPlan,
  type AgentReasoning,
  type AgentTurn,
  type AgentTurnUsageSnapshot,
  type AppSettings,
  type ChatAttachment,
  type ChatMessage,
  type CheckpointSummary,
  type ContinuationIdentity,
  type Conversation,
  type ConversationLatestTurnSummary,
  type ConversationShell,
  type ModelSelection,
  type Project,
  type ProviderId,
  type SubagentTaskUsage,
  type SubagentTrace,
  type ThreadUsageSnapshot,
  type WorkspaceRun,
} from "../../shared/contracts";
import {
  CHAT_ATTACHMENT_MIME_TYPES,
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_CHAT_ATTACHMENT_TOTAL_BYTES,
  attachmentLimitError,
  ACCEPTED_ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_BYTES,
  chatAttachmentMimeTypeForName,
  storedAttachmentTypeMatchesName,
} from "../../shared/attachments";
import {
  isContinuationReasonCode,
  isTurnSessionRecovery,
  officiallyAllowsModelSwitchWithinSession,
} from "../../shared/continuation-policy";
import { parseProviderIdentityLabels } from "../../shared/provider-identities";
import { parseAppKeybindings } from "../../shared/keybindings";
import { parseWorkingIndicatorJson } from "../../shared/working-indicator";
import { parseCompletionSoundJson } from "../../shared/completion-sound";
import { DEFAULT_QUOTA_WARNINGS, isQuotaWarningThreshold } from "../../shared/quota-warnings";
import {
  continuationIdentityForSelection,
  continuationIdentityMatchesRoute,
  currentKnownHarnessIdSchema,
  providerIdForHarness,
  modelSelectionSchema,
  nativeBackendProfile,
  providerNativeBackendProfile,
  providerNativeModelSelection,
  resolveHarnessBackendCompatibility,
} from "../../shared/model-routing";
import { providerTimestamp, validatePromptCacheFacts, validateProviderUsage, validateSubagentTaskUsage } from "../provider/usage-values";
import {
  COMPACT_ON_RETURN_SETTINGS,
  DEFAULT_CLAUDE_AUTO_COMPACT_WINDOW,
  DEFAULT_CODEX_AUTO_COMPACT_LIMIT,
  DEFAULT_COMPACT_ON_RETURN,
  validAutoCompactTokenCount,
  type CompactOnReturnSetting,
} from "../../shared/compact-on-return";
import {
  boundedSubagentCount,
  boundedSubagentLabel,
  MAX_SUBAGENT_ACTIVITY_ID_CHARS,
  MAX_SUBAGENT_COMMAND_CHARS,
  MAX_SUBAGENT_DESCRIPTION_CHARS,
  MAX_SUBAGENT_DURATION_MS,
  MAX_SUBAGENT_PROGRESS_CHARS,
  MAX_SUBAGENT_RESULT_CHARS,
  MAX_SUBAGENT_TOOL_USE_COUNT,
  subagentTaskStepsFromJson,
} from "../provider/subagent-trace";
import { SERVER_EVENT_OPTIONS } from "../../shared/contracts/server-event-discriminants";
import {
  parseCachedContinuationIdentityJson,
  parseCachedModelSelectionJson,
} from "./codec-parse-cache";
import { parseWorktreeFilesystemReceipt } from "../worktree-filesystem-identity";
import type {
  ActivityRow,
  AgentPlanRow,
  AgentGoalRow,
  AgentReasoningRow,
  AgentTurnRow,
  CheckpointRow,
  ConversationRow,
  ConversationWorktreeOwnershipRow,
  MessageRow,
  ProjectRow,
  StateRow,
  SubagentTraceRow,
  ThreadUsageRow,
  WorkspaceRunRow,
} from "./rows";
import type { StoredConversationWorktreeOwnership } from "./types";

export function projectFromRow(row: ProjectRow): Project {
  return {
    ...(row.workspace_kind === "scratch" ? { workspaceKind: "scratch" as const } : {}),
    preferences: parseProjectPreferences(row.preferences_json),
    ...projectSetupField(row),
    id: row.id,
    name: row.name,
    path: row.path,
    normalizedPath: row.normalized_path || row.path,
    repositoryIdentity: row.repository_identity,
    repositoryRoot: row.repository_root,
    repositoryRelativePath: row.repository_relative_path || ".",
    groupingMode: row.grouping_mode,
    gitRepositoryLimit: row.git_repository_limit,
    color: row.color,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function legacyModelSelection(input: {
  providerId: ProviderId;
  harnessId: string;
  backendProfileId: string;
  model: string;
  modelAlias: string | null;
  reasoningEffort: string;
  configurationRevision: number;
}): ModelSelection {
  const native = nativeBackendProfile(input.providerId);
  const nativeProfile = input.backendProfileId === native.id;
  const backendProfileDisplayName = nativeProfile
    ? native.displayName
    : `Unavailable backend (${input.backendProfileId})`.slice(0, 200);
  return modelSelectionSchema.parse({
    harnessId: input.harnessId,
    backendProfileId: input.backendProfileId,
    backendProfileDisplayName,
    modelId: input.model || "provider-default",
    alias: input.modelAlias || null,
    reasoningEffort: input.reasoningEffort || null,
    contextWindowOverride: null,
    providerOptions: {},
    capabilities: [],
    backendConfigurationRevision: input.configurationRevision,
  });
}

/** Current-provider companion; the schema-24 helper above is lineage-pinned. */
export function providerModelSelectionFromLegacyFields(input: {
  providerId: ProviderId;
  harnessId: string;
  backendProfileId: string;
  model: string;
  modelAlias: string | null;
  reasoningEffort: string;
  configurationRevision: number;
}): ModelSelection {
  const native = providerNativeBackendProfile(input.providerId);
  const nativeProfile = input.backendProfileId === native.id;
  const backendProfileDisplayName = nativeProfile
    ? native.displayName
    : `Unavailable backend (${input.backendProfileId})`.slice(0, 200);
  return modelSelectionSchema.parse({
    harnessId: input.harnessId,
    backendProfileId: input.backendProfileId,
    backendProfileDisplayName,
    modelId: input.model || "provider-default",
    alias: input.modelAlias || null,
    reasoningEffort: input.reasoningEffort || null,
    contextWindowOverride: null,
    providerOptions: {},
    capabilities: [],
    backendConfigurationRevision: input.configurationRevision,
  });
}

export function parseModelSelection(
  value: string | null,
  fallback: () => ModelSelection,
): ModelSelection {
  if (value !== null) {
    const parsed = parseCachedModelSelectionJson(value);
    if (parsed) return parsed;
  }
  return fallback();
}

function legacyNativeContinuationIdentity(
  selection: ModelSelection,
): ContinuationIdentity | null {
  const providerId = providerIdForHarness(selection.harnessId);
  const harnessId = currentKnownHarnessIdSchema.safeParse(selection.harnessId);
  if (!providerId || !harnessId.success) return null;
  const native = providerNativeBackendProfile(providerId);
  if (native.id !== selection.backendProfileId) return null;
  const compatibility = resolveHarnessBackendCompatibility(
    harnessId.data,
    native,
  );
  return continuationIdentityForSelection(
    selection,
    native.endpointIdentity,
    !officiallyAllowsModelSwitchWithinSession(compatibility),
  );
}

function parseConversationContinuationIdentity(
  value: string | null,
  selection: ModelSelection,
): ContinuationIdentity | null {
  if (value !== null) {
    return parseCachedContinuationIdentityJson(value);
  }
  return legacyNativeContinuationIdentity(selection);
}

function projectedConversation(conversation: Conversation): Conversation {
  const identity = conversation.continuationIdentity;
  return identity && !continuationIdentityMatchesRoute(identity, conversation.modelSelection)
    ? { ...conversation, continuationIdentity: null }
    : conversation;
}

export function parseAgentTurnContinuationIdentity(
  value: string | null,
  selection: ModelSelection,
): ContinuationIdentity {
  const parsed = parseConversationContinuationIdentity(value, selection);
  if (parsed && parsed.modelIdentity !== null && parsed.modelIdentity !== selection.modelId
    && continuationIdentityMatchesRoute({ ...parsed, modelIdentity: null }, selection)) {
    return { ...parsed, modelIdentity: null };
  }
  if (parsed) return parsed;
  throw new Error(
    "An agent turn requires a valid, explicit continuation identity.",
  );
}

function conversationGroupFromRow(row: ConversationRow): { group?: ConversationGroupMembership } {
  return row.group_id && row.group_name
    ? { group: { id: row.group_id, name: row.group_name, order: row.group_order ?? 0 } }
    : {};
}

export function conversationFromRow(row: ConversationRow): Conversation {
  const modelSelection = parseModelSelection(
    row.model_selection_json,
    () => providerNativeModelSelection({
      providerId: row.provider_id,
      modelId: row.model || "provider-default",
      alias: row.model || null,
      reasoningEffort: row.reasoning_effort || null,
    }),
  );
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    providerId: row.provider_id,
    modelSelection,
    continuationIdentity: row.provider_session_id
      ? parseConversationContinuationIdentity(
        row.continuation_identity_json,
        modelSelection,
      )
      : null,
    model: row.model,
    reasoningEffort: row.reasoning_effort,
    interactionMode: row.interaction_mode,
    accessMode: row.access_mode,
    status: row.status,
    attentionKind: row.attention_kind,
    branch: row.branch,
    worktreePath: row.worktree_path,
    ...conversationSetupField(row),
    providerSessionId: row.provider_session_id,
    archivedAt: row.archived_at,
    settledAt: row.settled_at,
    completedAt: row.completed_at,
    lastViewedAt: row.last_viewed_at,
    markedUnreadAt: row.marked_unread_at ?? null,
    pinnedAt: row.pinned_at,
    snoozedUntil: row.snoozed_until,
    parentConversationId: row.parent_conversation_id ?? null,
    relationshipToParent: row.relationship_to_parent === "subagent" ? "subagent" : null,
    ...conversationGroupFromRow(row),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function conversationWorktreeOwnershipFromRow(
  row: ConversationWorktreeOwnershipRow,
): StoredConversationWorktreeOwnership {
  const base = {
    conversationId: row.conversation_id,
    path: row.path,
    branch: row.branch,
  };
  if (row.owns_worktree === 0 && row.creation_state === "external") {
    return {
      ...base,
      ownsWorktree: false,
      creationState: "external",
      ownershipToken: null,
      worktreeId: null,
      repositoryIdentity: null,
      filesystemReceipt: null,
      branchHead: null,
    };
  }
  if (
    row.owns_worktree === 1
    && row.creation_state === "creating"
    && row.branch !== null
    && row.ownership_token !== null
  ) {
    return {
      ...base,
      branch: row.branch,
      ownsWorktree: true,
      creationState: "creating",
      ownershipToken: row.ownership_token,
      worktreeId: null,
      repositoryIdentity: null,
      filesystemReceipt: null,
      branchHead: null,
    };
  }
  const filesystemReceipt = parseWorktreeFilesystemReceipt(
    row.filesystem_identity_json,
  );
  if (
    row.owns_worktree !== 1
    || row.creation_state !== "created"
    || row.branch === null
    || row.ownership_token === null
    || row.worktree_id === null
    || row.repository_identity === null
    || filesystemReceipt === null
    || row.branch_head === null
  ) {
    throw new Error("The conversation worktree ownership receipt is invalid.");
  }
  return {
    ...base,
    branch: row.branch,
    ownsWorktree: true,
    creationState: "created",
    ownershipToken: row.ownership_token,
    worktreeId: row.worktree_id,
    repositoryIdentity: row.repository_identity,
    filesystemReceipt,
    branchHead: row.branch_head,
  };
}

export function latestTurnSummaryFromRow(
  row: AgentTurnRow & { usage_limited?: number; failure_kind?: string | null },
): ConversationLatestTurnSummary {
  const modelSelection = parseModelSelection(
    row.model_selection_json,
    () => providerModelSelectionFromLegacyFields({
      providerId: row.provider_id,
      harnessId: row.harness_id,
      backendProfileId: row.backend_profile_id,
      model: row.model,
      modelAlias: row.model_alias,
      reasoningEffort: row.reasoning_effort,
      configurationRevision: row.configuration_revision,
    }),
  );
  return {
    id: row.id,
    runId: row.run_id,
    status: row.status,
    runState: {
      state: AGENT_RUN_STATES.includes(row.run_state)
        ? row.run_state
        : row.status,
      providerState: row.provider_state,
      revision: Number.isSafeInteger(row.run_state_revision)
        && row.run_state_revision >= 0
        ? row.run_state_revision
        : 0,
    },
    providerId: row.provider_id,
    harnessId: modelSelection.harnessId,
    backendProfileId: modelSelection.backendProfileId,
    modelSelection,
    continuationIdentity: parseAgentTurnContinuationIdentity(
      row.continuation_identity_json,
      modelSelection,
    ),
    continuationReasonCode: persistedContinuationReasonCode(
      row.continuation_reason_code,
    ),
    model: modelSelection.modelId,
    reasoningEffort: modelSelection.reasoningEffort ?? "",
    requestedAt: row.requested_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    terminalReason: row.terminal_reason,
    updatedAt: row.updated_at,
    ...(row.usage_limited === 1 ? { usageLimited: true } : {}),
    ...(isTurnFailureKind(row.failure_kind) ? { failureKind: row.failure_kind } : {}),
    interactionMode: row.interaction_mode,
  };
}

function conversationTurnSummary(
  turn: AgentTurn | ConversationLatestTurnSummary | null,
  usageLimited: boolean,
): ConversationLatestTurnSummary | null {
  if (!turn) return null;
  if (!("userMessageId" in turn)) {
    return usageLimited && !turn.usageLimited ? { ...turn, usageLimited: true } : turn;
  }
  return {
    id: turn.id,
    runId: turn.runId,
    status: turn.status,
    runState: turn.runState,
    providerId: turn.providerId,
    harnessId: turn.harnessId,
    backendProfileId: turn.backendProfileId,
    modelSelection: turn.modelSelection,
    continuationIdentity: turn.continuationIdentity,
    continuationReasonCode: turn.continuationReasonCode ?? null,
    model: turn.model,
    reasoningEffort: turn.reasoningEffort,
    requestedAt: turn.requestedAt,
    startedAt: turn.startedAt,
    completedAt: turn.completedAt,
    terminalReason: turn.terminalReason,
    updatedAt: turn.updatedAt,
    ...(usageLimited ? { usageLimited: true } : {}),
    ...(turn.failureKind ? { failureKind: turn.failureKind } : {}),
    interactionMode: turn.interactionMode,
  };
}

function isTurnFailureKind(value: unknown): value is TurnFailureKind {
  return typeof value === "string" && (TURN_FAILURE_KINDS as readonly string[]).includes(value);
}

export function conversationDetailFromRow(
  row: ConversationRow & { has_history: number },
): Conversation {
  return {
    ...projectedConversation(conversationFromRow(row)),
    hasHistory: row.has_history === 1,
  };
}

export function conversationShellFromRow(
  row: ConversationRow & { has_history: number },
  latestTurn: AgentTurn | ConversationLatestTurnSummary | null,
  latestTurnUsageLimited = false,
): ConversationShell {
  const conversation = projectedConversation(conversationFromRow(row));
  const delegatedParentId = row.relationship_to_parent === "subagent" ? row.parent_conversation_id : null;
  return {
    id: conversation.id,
    projectId: conversation.projectId,
    title: conversation.title,
    providerId: conversation.providerId,
    modelSelection: conversation.modelSelection,
    continuationIdentity: conversation.continuationIdentity,
    model: conversation.model,
    reasoningEffort: conversation.reasoningEffort,
    interactionMode: conversation.interactionMode,
    accessMode: conversation.accessMode,
    status: conversation.status,
    attentionKind: conversation.attentionKind,
    branch: conversation.branch,
    worktreePath: conversation.worktreePath,
    ...(conversation.worktreeSetup ? { worktreeSetup: conversation.worktreeSetup } : {}),
    providerSessionId: conversation.providerSessionId,
    archivedAt: conversation.archivedAt,
    settledAt: conversation.settledAt,
    completedAt: conversation.completedAt,
    lastViewedAt: conversation.lastViewedAt,
    markedUnreadAt: conversation.markedUnreadAt ?? null,
    pinnedAt: conversation.pinnedAt,
    snoozedUntil: conversation.snoozedUntil,
    hasHistory: row.has_history === 1,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    latestTurn: conversationTurnSummary(latestTurn, latestTurnUsageLimited),
    pendingApproval: false,
    pendingInput: false,
    ...(delegatedParentId ? { delegatedFrom: { parentConversationId: delegatedParentId } } : {}),
    ...(row.relationship_to_parent === "subagent" ? { relationshipToParent: "subagent" as const } : {}),
    ...(conversation.group ? { group: conversation.group } : {}),
  };
}

function providerIdentityLabelsFromJson(value: string): AppSettings["providerIdentityLabels"] {
  try {
    return parseProviderIdentityLabels(JSON.parse(value) as unknown);
  } catch {
    return {};
  }
}

function keybindingsFromJson(value: string): AppSettings["keybindings"] {
  try {
    return parseAppKeybindings(JSON.parse(value) as unknown);
  } catch {
    return parseAppKeybindings(null);
  }
}

export function settingsFromState(state: StateRow): AppSettings {
  return {
    attachmentStorageGiB: parseAttachmentStorageGiB(state.attachment_storage_gib),
    autoRemoveOldAttachments: state.auto_remove_old_attachments === 1,
    theme: state.theme,
    colorTheme: state.color_theme,
    lightColorTheme: state.light_color_theme ?? state.color_theme,
    darkColorTheme: state.dark_color_theme ?? state.color_theme,
    lightCustomColor: state.light_custom_color ?? null,
    darkCustomColor: state.dark_custom_color ?? null,
    mutedCustomColors: state.muted_custom_colors === 1,
    compactSidebar: state.compact_sidebar === 1,
    showTimestamps: state.show_timestamps === 1,
    terminalFontSize: state.terminal_font_size,
    defaultProvider: state.default_provider,
    defaultModel: state.default_model,
    defaultAccessMode: state.default_access_mode,
    newThreadMode: state.new_thread_mode,
    wrapDiffs: state.wrap_diffs === 1,
    ignoreWhitespace: state.ignore_whitespace === 1,
    showThinking: state.show_thinking === 1,
    usageDisplayMode: state.usage_display_mode,
    interfaceScale: state.interface_scale,
    responseDensity: state.response_density,
    defaultCodeWrap: state.default_code_wrap === 1,
    autoCollapseWorkLog: state.auto_collapse_work_log === 1,
    showChangedFileSummaries: state.show_changed_file_summaries === 1,
    autoScrollToFinalAnswer: state.auto_scroll_to_final_answer === 1,
    projectGrouping: state.project_grouping,
    autoOpenPlan: state.auto_open_plan === 1,
    confirmDestructiveActions: state.confirm_destructive_actions === 1,
    desktopNotifications: state.desktop_notifications === 1,
    notifyOnlyInBackground: state.notify_only_in_background === 1,
    compactOnReturn: compactOnReturnFromState(state.compact_on_return),
    compactBeforeCacheExpires: state.compact_before_cache_expires === 1,
    claudeAutoCompactWindow: autoCompactTokensFromState(state.claude_auto_compact_window, DEFAULT_CLAUDE_AUTO_COMPACT_WINDOW),
    codexAutoCompactTokenLimit: autoCompactTokensFromState(state.codex_auto_compact_token_limit, DEFAULT_CODEX_AUTO_COMPACT_LIMIT),
    delegationAutomaticWakes: state.delegation_automatic_wakes !== 0,
    quotaWarnings: {
      enabled: state.quota_warnings_enabled !== 0,
      firstThreshold: isQuotaWarningThreshold(state.quota_warning_threshold)
        ? state.quota_warning_threshold
        : DEFAULT_QUOTA_WARNINGS.firstThreshold,
    },
    providerIdentityLabels: providerIdentityLabelsFromJson(
      state.provider_identity_labels_json,
    ),
    keybindings: keybindingsFromJson(state.keybindings_json),
    defaultReasoningEffort: state.default_reasoning_effort,
    defaultInteractionMode: state.default_interaction_mode,
    codexBinaryPath: state.codex_binary_path,
    discordReleaseRepositoryUrl: state.discord_release_repository_url ?? "",
    preferredEditor: parsePreferredEditor(state.preferred_editor),
    workingIndicator: parseWorkingIndicatorJson(state.working_indicator_json),
    completionSound: parseCompletionSoundJson(state.completion_sound_json),
  };
}

export function requireTimestamp(value: string, label: string): string {
  const timestamp = providerTimestamp(value);
  if (!timestamp) throw new Error(`${label} must be a valid ISO timestamp.`);
  return timestamp;
}

export function requiredTurnString(
  value: string,
  label: string,
  maximum: number,
): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > maximum) {
    throw new Error(`${label} must contain between 1 and ${maximum} characters.`);
  }
  return normalized;
}

export function optionalTurnString(
  value: string | null | undefined,
  label: string,
  maximum: number,
): string | null {
  if (value === null || value === undefined) return null;
  return requiredTurnString(value, label, maximum);
}

export function normalizeAgentTurnUsage(
  usage: AgentTurnUsageSnapshot,
): AgentTurnUsageSnapshot {
  return {
    ...validateProviderUsage(usage),
    // Legacy snapshots have no durable session provenance and must never be
    // promoted to a cumulative resume boundary.
    providerSessionBound: usage.providerSessionBound === true,
    capturedAt: requireTimestamp(usage.capturedAt, "Turn usage capture time"),
  };
}

export function parseAgentTurnUsage(
  value: string | null,
): AgentTurnUsageSnapshot | null {
  if (value === null) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      !parsed
      || typeof parsed !== "object"
      || !("capturedAt" in parsed)
      || typeof parsed.capturedAt !== "string"
    ) {
      return null;
    }
    return normalizeAgentTurnUsage(parsed as AgentTurnUsageSnapshot);
  } catch {
    return null;
  }
}

function persistedContinuationReasonCode(
  value: unknown,
): AgentTurn["continuationReasonCode"] {
  if (value === null || value === undefined) return null;
  if (isContinuationReasonCode(value)) return value;
  throw new Error("The persisted turn continuation reason is invalid.");
}

function persistedSessionRecovery(value: string | null): AgentTurn["sessionRecovery"] {
  if (typeof value !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  // The rejected-resume marker is ledger bookkeeping (`recordRejectedResume`), not part of the record.
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) && "resumeRejected" in parsed) {
    const { resumeRejected: _marker, ...record } = parsed as Record<string, unknown>;
    parsed = record;
  }
  return isTurnSessionRecovery(parsed) ? parsed : null;
}

export function agentTurnFromRow(
  row: AgentTurnRow & { usage_limited?: number; failure_kind?: string | null },
): AgentTurn {
  const modelSelection = parseModelSelection(
    row.model_selection_json,
    () => providerModelSelectionFromLegacyFields({
      providerId: row.provider_id,
      harnessId: row.harness_id,
      backendProfileId: row.backend_profile_id,
      model: row.model,
      modelAlias: row.model_alias,
      reasoningEffort: row.reasoning_effort,
      configurationRevision: row.configuration_revision,
    }),
  );
  return {
    id: row.id,
    conversationId: row.conversation_id,
    runId: row.run_id,
    userMessageId: row.user_message_id,
    terminalAssistantMessageId: row.terminal_assistant_message_id,
    providerId: row.provider_id,
    modelSelection,
    continuationIdentity: parseAgentTurnContinuationIdentity(
      row.continuation_identity_json,
      modelSelection,
    ),
    continuationReasonCode: persistedContinuationReasonCode(
      row.continuation_reason_code,
    ),
    sessionRecovery: persistedSessionRecovery(row.session_recovery_json),
    harnessId: modelSelection.harnessId,
    backendProfileId: modelSelection.backendProfileId,
    model: modelSelection.modelId,
    modelAlias: modelSelection.alias,
    reasoningEffort: modelSelection.reasoningEffort ?? "",
    interactionMode: row.interaction_mode,
    accessMode: row.access_mode,
    providerSessionBefore: row.provider_session_before,
    providerSessionAfter: row.provider_session_after,
    requestedAt: row.requested_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    suspendedDurationMs: row.suspended_duration_ms,
    status: row.status,
    runState: {
      state: AGENT_RUN_STATES.includes(row.run_state)
        ? row.run_state
        : row.status,
      providerState: row.provider_state,
      revision: Number.isSafeInteger(row.run_state_revision)
        && row.run_state_revision >= 0
        ? row.run_state_revision
        : 0,
    },
    terminalReason: row.terminal_reason,
    checkpointId: row.checkpoint_id,
    usageAtStart: parseAgentTurnUsage(row.usage_start_json),
    usageAtCompletion: parseAgentTurnUsage(row.usage_completion_json),
    configurationRevision: modelSelection.backendConfigurationRevision,
    association: row.association,
    ...(row.origin === "cli-import" ? { origin: "cli-import" as const } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.usage_limited === 1 ? { usageLimited: true as const } : {}),
    ...(isTurnFailureKind(row.failure_kind) ? { failureKind: row.failure_kind } : {}),
  };
}

function isPersistedChatAttachment(
  attachment: unknown,
): attachment is ChatAttachment {
  return typeof attachment === "object"
    && attachment !== null
    && !Array.isArray(attachment)
    && "id" in attachment
    && typeof attachment.id === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
      .test(attachment.id)
    && "name" in attachment
    && typeof attachment.name === "string"
    && attachment.name.length >= 1
    && attachment.name.length <= 255
    && !/[\0-\x1f\x7f]/u.test(attachment.name)
    && !/[\\/]/u.test(attachment.name)
    && chatAttachmentMimeTypeForName(attachment.name)
      === ("mimeType" in attachment ? attachment.mimeType : null)
    && "path" in attachment
    && typeof attachment.path === "string"
    && attachment.path.length >= 1
    && attachment.path.length <= 4_096
    && !attachment.path.includes("\0")
    && "mimeType" in attachment
    && typeof attachment.mimeType === "string"
    && (CHAT_ATTACHMENT_MIME_TYPES as readonly string[])
      .includes(attachment.mimeType)
    && "size" in attachment
    && typeof attachment.size === "number"
    && Number.isSafeInteger(attachment.size)
    && attachment.size >= 1
    && attachment.size <= MAX_CHAT_ATTACHMENT_BYTES;
}

export function parseAttachments(value: string): ChatAttachment[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const attachments: ChatAttachment[] = [];
    const ids = new Set<string>();
    let totalBytes = 0;
    for (const attachment of parsed) {
      if (
        !isPersistedChatAttachment(attachment)
        || ids.has(attachment.id)
        || attachments.length >= MAX_CHAT_ATTACHMENTS
        || totalBytes + attachment.size > MAX_CHAT_ATTACHMENT_TOTAL_BYTES
      ) continue;
      attachments.push({
        id: attachment.id,
        name: attachment.name,
        path: attachment.path,
        mimeType: attachment.mimeType,
        size: attachment.size,
      });
      ids.add(attachment.id);
      totalBytes += attachment.size;
    }
    return attachments;
  } catch {
    return [];
  }
}

export function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

export function parseJsonArray(value: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Live stored-attachment identity. It mirrors the frozen check above but
 * resolves names through the live import lookup, so plain-text names accepted
 * after migration 56 read back; the frozen parser stays byte-identical for
 * that migration's replay.
 */
function isStoredChatAttachment(
  attachment: unknown,
): attachment is ChatAttachment & { snapshot?: unknown } {
  if (typeof attachment !== "object" || attachment === null || Array.isArray(attachment)) return false;
  const candidate = attachment as Record<string, unknown>;
  return typeof candidate.id === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(candidate.id)
    && typeof candidate.name === "string"
    && candidate.name.length >= 1
    && candidate.name.length <= 255
    && !/[\0-\x1f\x7f]/u.test(candidate.name)
    && !/[\\/]/u.test(candidate.name)
    && typeof candidate.mimeType === "string"
    && (ACCEPTED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(candidate.mimeType)
    && storedAttachmentTypeMatchesName(candidate.name, candidate.mimeType)
    && typeof candidate.path === "string"
    && candidate.path.length >= 1
    && candidate.path.length <= 4_096
    && !candidate.path.includes("\0")
    && typeof candidate.size === "number"
    && Number.isSafeInteger(candidate.size)
    && candidate.size >= 1
    && candidate.size <= MAX_ATTACHMENT_BYTES;
}

/** Live projection of stored attachments, with snapshot sources, beside migration 56's frozen parser. */
export function parseStoredAttachments(value: string): ChatAttachment[] {
  const attachments: ChatAttachment[] = [];
  const ids = new Set<string>();
  for (const attachment of parseJsonArray(value)) {
    if (
      !isStoredChatAttachment(attachment)
      || ids.has(attachment.id)
      || attachmentLimitError([...attachments, attachment]) !== null
    ) continue;
    const snapshot = snapshotSourceSchema.safeParse(attachment.snapshot);
    const previewAnnotation = previewAnnotationSchema.safeParse(attachment.previewAnnotation);
    attachments.push({
      id: attachment.id,
      name: attachment.name,
      path: attachment.path,
      mimeType: attachment.mimeType,
      size: attachment.size,
      ...(snapshot.success ? { snapshot: snapshot.data } : {}),
      ...(previewAnnotation.success ? { previewAnnotation: previewAnnotation.data } : {}),
    });
    ids.add(attachment.id);
  }
  return attachments;
}

export function rendererSafeAttachments(
  attachments: readonly ChatAttachment[],
): ChatAttachment[] {
  return attachments.map((attachment) => ({
    ...attachment,
    path: attachment.id,
  }));
}

export function watcherNoteFromJson(value: string | null | undefined): WatcherNoteAttribution | undefined {
  if (!value) return undefined;
  try {
    const parsed = watcherNoteAttributionSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function delegatedCompletionFromJson(value: string | null | undefined): DelegatedCompletionAttribution | undefined {
  if (!value) return undefined;
  try {
    const parsed = delegatedCompletionAttributionSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function customAgentCallFromJson(value: string | null | undefined): CustomAgentCallAttribution | undefined {
  if (!value) return undefined;
  try {
    const parsed = customAgentCallAttributionSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function messageFromRow(row: MessageRow): ChatMessage {
  const customAgentCall = row.role === "user" ? customAgentCallFromJson(row.custom_agent_call_json) : undefined;
  const watcherNote = row.role === "user" ? watcherNoteFromJson(row.watcher_note_json) : undefined;
  const delegatedCompletion = row.role === "user" && !watcherNote ? delegatedCompletionFromJson(row.delegated_completion_json) : undefined;
  const duoComparison = row.role === "user" ? duoComparisonBriefFromJson(row.duo_comparison_json) : undefined;
  let compaction: unknown;
  try { compaction = row.compaction_json ? JSON.parse(row.compaction_json) : undefined; } catch { /* Older or malformed optional metadata stays unprojected. */ }
  let htmlRender: unknown;
  try { htmlRender = row.role === "system" && row.html_render_json ? JSON.parse(row.html_render_json) : undefined; } catch { /* Malformed optional metadata stays unprojected. */ }
  let secretRequest: unknown;
  try { secretRequest = row.role === "system" && row.secret_request_json ? JSON.parse(row.secret_request_json) : undefined; } catch { secretRequest = undefined; }
  return {
    ...(row.role === "user" && isMessageOriginDeviceId(row.private_connect_device_id)
      ? { privateConnectDeviceId: row.private_connect_device_id } : {}),
    ...(watcherNote ? { watcherNote } : {}),
    ...(delegatedCompletion ? { delegatedCompletion } : {}),
    ...(duoComparison ? { duoComparison } : {}),
    ...(customAgentCall ? { customAgentCall } : {}),
    ...(row.role === "system" && row.turn_id === null && isContextCompaction(compaction) ? { compaction } : {}),
    ...(row.role === "system" && row.turn_id !== null && isHtmlRenderReference(htmlRender) ? { htmlRender } : {}),
    ...(row.role === "system" && row.turn_id !== null && isSecretRequestReference(secretRequest) ? { secretRequest } : {}),
    ...(row.role === "system" && row.turn_id !== null && row.sent_to_user === 1 && htmlRender === undefined && secretRequest === undefined
      ? { sentToUser: true as const } : {}),
    id: row.id,
    conversationId: row.conversation_id,
    turnId: row.turn_id,
    role: row.role,
    content: row.content,
    attachments: rendererSafeAttachments(
      parseStoredAttachments(row.attachments_json),
    ),
    createdAt: row.created_at,
  };
}

export function activityFromRow(row: ActivityRow): AgentActivity {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    runId: row.run_id,
    turnId: row.turn_id,
    kind: row.kind,
    title: row.title,
    detail: row.detail,
    status: row.status,
    createdAt: row.created_at,
  };
}

export function subagentTraceFromRow(row: SubagentTraceRow): SubagentTrace {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    runId: row.run_id,
    turnId: row.turn_id,
    providerId: row.provider_id,
    providerTaskId: row.provider_task_id,
    providerAgentId: row.provider_agent_id,
    parentTraceId: row.parent_trace_id,
    parentProviderAgentId: row.parent_provider_agent_id,
    parentProviderToolUseId: row.parent_provider_tool_use_id,
    providerToolUseId: row.provider_tool_use_id,
    providerRole: row.provider_role,
    providerName: row.provider_name,
    ...(row.custom_agent_id && customAgentCallAttributionSchema.shape.agentId.safeParse(row.custom_agent_id).success ? { customAgentId: row.custom_agent_id } : {}),
    providerStatus: row.provider_status,
    status: row.status,
    isLive: row.is_live === 1,
    description: boundedSubagentLabel(row.description, MAX_SUBAGENT_DESCRIPTION_CHARS),
    progress: boundedSubagentLabel(row.progress, MAX_SUBAGENT_PROGRESS_CHARS),
    result: boundedSubagentLabel(row.result, MAX_SUBAGENT_RESULT_CHARS),
    model: boundedSubagentLabel(row.model),
    activity: boundedSubagentLabel(row.activity),
    usage: subagentTaskUsageFromJson(row.usage_json),
    toolUseCount: boundedSubagentCount(row.tool_use_count, MAX_SUBAGENT_TOOL_USE_COUNT),
    durationMs: boundedSubagentCount(row.duration_ms, MAX_SUBAGENT_DURATION_MS),
    modelSource: row.model_source && SERVER_EVENT_OPTIONS.subagentModelSources.includes(row.model_source)
      ? row.model_source
      : null,
    taskKind: SERVER_EVENT_OPTIONS.subagentTaskKinds.includes(row.task_kind) ? row.task_kind : "agent",
    background: row.background === null || row.background === undefined ? null : row.background === 1,
    command: boundedSubagentLabel(row.command, MAX_SUBAGENT_COMMAND_CHARS),
    effort: row.effort && SERVER_EVENT_OPTIONS.subagentTaskEfforts.includes(row.effort) ? row.effort : null,
    activityId: row.activity_id && row.activity_id.length <= MAX_SUBAGENT_ACTIVITY_ID_CHARS ? row.activity_id : null,
    steps: subagentTaskStepsFromJson(row.steps_json),
    sequence: row.sequence,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function subagentTaskUsageFromJson(value: string | null): SubagentTaskUsage | null {
  if (value === null) return null;
  try {
    return validateSubagentTaskUsage(JSON.parse(value));
  } catch {
    return null;
  }
}

export function agentGoalFromRow(row: AgentGoalRow): AgentGoal {
  return {
    conversationId: row.conversation_id,
    source: row.source,
    providerSessionId: row.provider_session_id,
    objective: row.objective,
    status: row.status,
    tokenBudget: row.token_budget,
    tokensUsed: row.tokens_used,
    timeUsedSeconds: row.time_used_seconds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    synchronizedAt: row.synchronized_at,
  };
}

export function checkpointFromRow(row: CheckpointRow): CheckpointSummary {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    turnId: row.turn_id,
    ref: row.ref,
    label: row.label,
    turnIndex: row.turn_index,
    filesChanged: row.files_changed,
    insertions: row.insertions,
    deletions: row.deletions,
    createdAt: row.created_at,
    ...(row.expired_at ? { expiredAt: row.expired_at } : {}),
  };
}

export function planFromRow(row: AgentPlanRow): AgentPlan {
  let steps: AgentPlan["steps"] = [];
  try {
    const parsed: unknown = JSON.parse(row.steps_json);
    if (Array.isArray(parsed)) {
      steps = parsed.flatMap((value) => {
        if (!value || typeof value !== "object") return [];
        const step = "step" in value && typeof value.step === "string"
          ? value.step
          : undefined;
        const status = "status" in value && (
          value.status === "pending"
          || value.status === "inProgress"
          || value.status === "completed"
          || value.status === "cancelled"
        )
          ? value.status
          : undefined;
        return step && status ? [{ step, status }] : [];
      }).slice(0, 50);
    }
  } catch {
    // A malformed legacy plan is represented as empty rather than breaking startup.
  }
  return {
    conversationId: row.conversation_id,
    runId: row.run_id,
    turnId: row.turn_id,
    explanation: row.explanation,
    steps,
  };
}

export function reasoningFromRow(row: AgentReasoningRow): AgentReasoning {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    runId: row.run_id,
    turnId: row.turn_id,
    content: row.content,
    status: row.status,
    createdAt: row.created_at,
  };
}

export function usageFromRow(row: ThreadUsageRow): ThreadUsageSnapshot {
  return {
    conversationId: row.conversation_id,
    turnId: row.turn_id,
    usedTokens: row.used_tokens,
    totalProcessedTokens: row.total_processed_tokens,
    totalProcessedScope: row.total_processed_scope,
    maxTokens: row.max_tokens,
    inputTokens: row.input_tokens,
    cachedInputTokens: row.cached_input_tokens,
    cacheWriteInputTokens: row.cache_write_input_tokens,
    outputTokens: row.output_tokens,
    reasoningOutputTokens: row.reasoning_output_tokens,
    compactsAutomatically: row.compacts_automatically === null
      ? null
      : row.compacts_automatically === 1,
    ...promptCacheFromRow(row),
    updatedAt: row.updated_at,
  };
}

function promptCacheFromRow(row: ThreadUsageRow): Pick<ThreadUsageSnapshot, "promptCache"> {
  if (!row.prompt_cache_source) return {};
  const promptCache = validatePromptCacheFacts({
    lastRequestStartedAt: row.last_request_started_at ?? null,
    lifetimeMs: row.prompt_cache_lifetime_ms ?? null,
    source: row.prompt_cache_source,
  });
  return promptCache ? { promptCache } : {};
}

function autoCompactTokensFromState(value: number | null | undefined, fallback: number): number | null {
  if (value === undefined) return fallback;
  return validAutoCompactTokenCount(value) ? value : fallback;
}

function compactOnReturnFromState(value: string | undefined): CompactOnReturnSetting {
  return COMPACT_ON_RETURN_SETTINGS.includes(value as CompactOnReturnSetting)
    ? value as CompactOnReturnSetting
    : DEFAULT_COMPACT_ON_RETURN;
}

export function workspaceRunFromRow(row: WorkspaceRunRow): WorkspaceRun {
  return {
    id: row.id,
    kind: row.kind,
    projectId: row.project_id,
    conversationId: row.conversation_id,
    actionId: row.action_id,
    label: row.label,
    detail: row.detail,
    status: row.status,
    // Compatibility for pre-attention fixtures while the v20 migration is
    // pending. Failures and waits fail open; other legacy rows stay quiet.
    attentionState: row.attention_state
      ?? (
        row.status === "failed" || row.status === "waiting"
          ? "unseen"
          : "acknowledged"
      ),
    canStop: false,
    port: row.port,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}
