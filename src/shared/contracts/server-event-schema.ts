import { cliConversationPreviewSchema, cliConversationScanSchema } from "../cli-conversations";
import { isAssistantCitation } from "../assistant-citations";
import { serverEventBoundary } from "./server-event-boundary";
import { isAttachmentStorageResult, validAttachmentStorageSettings } from "../attachment-storage";
import { isPreferredEditor } from "../editor-ids";
import { isDatabaseStorageResult } from "../database-storage";
import { authoritativeRunState } from "./run-state-schema";
import { conversationHistoryCursorSchema } from "../conversation-history";
import { conversationGroupResultValidators } from "./conversation-group-results-schema";
import { isConversationGroupMembership } from "../conversation-groups";
import { pullRequestFollowSchema } from "../pull-request-follow";
import { conversationSelectionResultSchema } from "../conversation-selection";
import { isConversationAttachmentGallery } from "../conversation-attachment-gallery";
import { usageResultValidators } from "./usage-results-schema";
import { backgroundTasksResult } from "./background-tasks-schema";
import { ARCHIVED_CONVERSATIONS_PAGE_SIZE, archivedConversationsCursorSchema } from "../archived-conversations";
import { MAX_ACTIVITY_DETAIL_READ_CHARS } from "../activity-detail";
import type { RuntimeMutationEvent, ServerEvent } from "./events";
import { gitBranch } from "./git-branch-schema";
import { pullRequestDraftSchema } from "./pull-request-draft";
import { conversationDetailCollectionsCoherent, modelRouteIdentityCoherent, pullRequestCapabilityStateCoherent, runtimeEventScopeMatches, SERVER_EVENT_OPTIONS, snapshotIdentityCollectionsCoherent, todoCollectionCoherent, libraryCoherent, uniqueRecordField, unknownEventType } from "./server-event-discriminants";
import { messageSearchResultSchema, messageSearchTargetSchema } from "../message-search-schema";
import { modelSelectionSchema, versionedContinuationIdentitySchema } from "../model-routing";
import { isContinuationReasonCode, isTurnSessionRecovery } from "../continuation-policy";
import { backendDefault, backendProfile, backendProfileResultValidators, optionalProviderAccountKind, optionalTurnFailureKind } from "./backend-profile-result-schema";
import { AGENT_TURN_STATUSES, type AgentTurnStatus } from "../turn-lifecycle";
import { AGENT_GOAL_STATUSES, PROVIDER_SLASH_COMMAND_LIMITS, PROVIDER_SLASH_COMMAND_NAME } from "./agent-workflows";
import { agentSkill, workflowSkillsCapability } from "./agent-skill-schema";
import { providerMaintenanceProviderIdSchema } from "../provider-maintenance-schemas";
import { providerFastModeField } from "./provider-fast-mode-schema";
import { validatePreMergeConfidence } from "./pre-merge-confidence-schema";
import { reviewTeamResultValidators } from "./review-team-results-schema";
import { COLOR_THEME_IDS } from "./app";
import { projectPreferencesSchema } from "../project-preferences";
import { worktreeSetupApprovalSchema, worktreeSetupStatusSchema } from "../worktree-setup";
import { chatMessageSchema as chatMessage, optionalTerminalAssistantMessageSchema as optionalTerminalAssistantMessage } from "./chat-message-schema";
import { MAX_CONVERSATION_CONTEXT_ATTACHMENTS_PER_MESSAGE, MAX_CONVERSATION_CONTEXT_EXCERPT_BYTES, MAX_CONVERSATION_CONTEXT_MESSAGES, MAX_CONVERSATION_CONTEXT_NOTE_BYTES, MAX_CONVERSATION_CONTEXT_SOURCE_MESSAGES, MAX_CONVERSATION_CONTEXT_TOTAL_BYTES } from "../conversation-context";
import { appKeybindings } from "./app-keybindings-schema"; import { isWorkingIndicatorSettings } from "../working-indicator"; import { isCompletionSoundSettings } from "../completion-sound";
import { validNotificationSettings } from "./notification-settings-schema";
import { validAppearanceSettings } from "./appearance-settings-schema";
import { optionalProviderCapabilityContract, optionalRuntimeLifecycleDiagnostics } from "./runtime-evidence-schema";
import { subagentTrace } from "./subagent-trace-schema";
import { watcherMutationEvent, watcherRequestResultValidators, watcherWakeSummariesCoherent } from "./watcher-schema";
import { validProviderUpdateRequirement } from "./provider-update-requirement-schema";
import { compactOnReturnResultValidators, isConversationCompactionState, isPromptCacheFacts, validCompactOnReturnSetting } from "./compact-on-return-schema";
import { forkHistoryResultSchema } from "../orchestration-forks";
import { conversationRollbackResultSchema, rolledBackTurnIdsCoherent } from "../orchestration-history";
import { mergeBackResultSchema } from "../orchestration-merge-back";
import { conversationDelegationSchema } from "../orchestration-delegation";
import { listedAgentTracesCoherent } from "../listed-agent-traces-schema";
import { observedChildReadResultSchema } from "../observed-child-thread";
import { delegationCancelResultSchema, delegationDeliveryResultSchema, delegationTaskResultSchema } from "./client-command/delegation";
import { cursorSdkLoginEventSchema, cursorSdkStatusResultSchema, cursorSdkModelsResultSchema } from "./cursor-sdk-auth-schema";
import { workspaceToolResultValidators } from "./workspace-tool-results-schema";
import { duoResultValidators } from "./duo-results-schema";
import { scheduledTaskRunSchema, scheduledTaskSchema, MAX_SCHEDULED_TASKS_TOTAL, MAX_SCHEDULED_TASK_RUN_HISTORY } from "../scheduled-tasks";
import { syncCursor } from "./server-event-discriminants";
import { stringField, nonemptyStringField, nullableStringField, booleanField, numberField, integerField, integerFieldAtLeast, nullableNumberField, optionalStringField, optionalNullableStringField, optionalBooleanField, oneOf, recordWithStrings, arrayOf, type UnknownRecord } from "./server-event-fields";
import { MAX_ARCHIVED_DELEGATED_CHILDREN } from "../archived-delegated-children";
import { plainObject } from "../plain-object";
const UTF8_ENCODER = new TextEncoder(); const PROVIDER_IDS = ["codex", "claude", "cursor", "kimi", "opencode", "antigravity", "grok", "pi"] as const; const USAGE_SCOPES = ["thread", "session", "run"] as const; const ACCESS_MODES = ["supervised", "auto-edit", "full"] as const; const WORKSPACE_RELATIONS = ["same-workspace", "different-workspace"] as const; const PROJECT_GROUPING = ["repository", "repository-path", "separate"] as const; const PATCH_STATES = ["none", "available", "truncated", "expired", "failed"] as const; const COMPLETENESS = ["complete", "truncated", "partial", "unavailable"] as const; const INTERACTION_MODES = ["build", "plan"] as const;
const utf8Length = (value: string): number => UTF8_ENCODER.encode(value).byteLength;
function providerId(value: UnknownRecord, key: string): boolean {
  return oneOf(value, key, PROVIDER_IDS);
}
function modelSelection(value: unknown): boolean {
  return modelSelectionSchema.safeParse(value).success;
}
function continuationIdentity(value: unknown): boolean {
  return versionedContinuationIdentitySchema.safeParse(value).success;
}
function optionalContinuationReasonCode(value: UnknownRecord): boolean {
  const reason = value.continuationReasonCode;
  const recovery = value.sessionRecovery;
  return (reason === undefined || reason === null || isContinuationReasonCode(reason)) && (recovery === undefined || recovery === null || isTurnSessionRecovery(recovery));
}
function providerMaintenanceStatus(value: unknown): boolean {
  return recordWithStrings(
    value,
    "providerId",
    "versionStatus",
    "freshness",
    "installMethod",
    "updateAvailability",
    "instructionsUrl",
  )
    && providerMaintenanceProviderIdSchema.safeParse(value.providerId).success
    && oneOf(value, "versionStatus", SERVER_EVENT_OPTIONS.maintenanceVersionStatuses)
    && oneOf(value, "freshness", SERVER_EVENT_OPTIONS.maintenanceFreshness)
    && oneOf(value, "installMethod", SERVER_EVENT_OPTIONS.maintenanceInstallMethods)
    && oneOf(
      value,
      "updateAvailability",
      SERVER_EVENT_OPTIONS.maintenanceUpdateAvailability,
    )
    && nullableStringField(value, "installedVersion")
    && nullableStringField(value, "latestVersion")
    && nullableStringField(value, "checkedAt")
    && nullableStringField(value, "updateLabel")
    && nullableStringField(value, "message")
    && nullableStringField(value, "manualCommand");
}

function providerMaintenanceOperation(value: unknown): boolean {
  return recordWithStrings(value, "id", "providerId", "status", "message")
    && providerMaintenanceProviderIdSchema.safeParse(value.providerId).success
    && oneOf(value, "status", SERVER_EVENT_OPTIONS.maintenanceOperationStatuses)
    && nullableStringField(value, "startedAt")
    && nullableStringField(value, "finishedAt")
    && nullableStringField(value, "beforeVersion")
    && nullableStringField(value, "afterVersion")
    && nullableStringField(value, "targetVersion")
    && nullableStringField(value, "output")
    && booleanField(value, "outputTruncated");
}

function project(value: unknown): boolean {
  return recordWithStrings(
    value,
    "id",
    "name",
    "path",
    "normalizedPath",
    "repositoryRelativePath",
    "color",
    "status",
    "createdAt",
    "updatedAt",
  )
    && oneOf(value, "status", SERVER_EVENT_OPTIONS.projectStatuses)
    && (value.workspaceKind === undefined || value.workspaceKind === "scratch")
    && nullableStringField(value, "repositoryIdentity")
    && nullableStringField(value, "repositoryRoot")
    && (value.groupingMode === null
      || oneOf(value, "groupingMode", PROJECT_GROUPING))
    && integerFieldAtLeast(value, "gitRepositoryLimit", 1)
    && (value.worktreeSetup === undefined || worktreeSetupApprovalSchema.safeParse(value.worktreeSetup).success)
    && (value.preferences === undefined || projectPreferencesSchema.safeParse(value.preferences).success);
}

function latestTurn(value: unknown): boolean {
  return recordWithStrings(
    value,
    "id",
    "runId",
    "status",
    "providerId",
    "harnessId",
    "backendProfileId",
    "model",
    "reasoningEffort",
    "requestedAt",
    "updatedAt",
  )
    && providerId(value, "providerId")
    && oneOf(value, "status", AGENT_TURN_STATUSES)
    && authoritativeRunState(value.runState, value.status as AgentTurnStatus)
    && nullableStringField(value, "startedAt")
    && nullableStringField(value, "completedAt")
    && nullableStringField(value, "terminalReason")
    && optionalContinuationReasonCode(value)
    && modelSelection(value.modelSelection) && continuationIdentity(value.continuationIdentity)
    && modelRouteIdentityCoherent(value)
    && optionalBooleanField(value, "usageLimited")
    && optionalStringField(value, "providerActivityAt")
    && optionalTurnFailureKind(value)
    && (value.interactionMode === undefined || oneOf(value, "interactionMode", INTERACTION_MODES));
}

function conversation(value: unknown): value is UnknownRecord {
  return recordWithStrings(
    value,
    "id",
    "projectId",
    "title",
    "providerId",
    "model",
    "reasoningEffort",
    "interactionMode",
    "accessMode",
    "status",
    "createdAt",
    "updatedAt",
  )
    && providerId(value, "providerId")
    && oneOf(value, "interactionMode", INTERACTION_MODES)
    && oneOf(value, "accessMode", ACCESS_MODES)
    && oneOf(value, "status", ["idle", "running", "needs-input", "completed", "failed"])
    && modelSelection(value.modelSelection)
    && (value.continuationIdentity === null
      || continuationIdentity(value.continuationIdentity))
    && modelRouteIdentityCoherent(value, true)
    && (value.attentionKind === null || oneOf(value, "attentionKind", ["approval", "input"]))
    && nullableStringField(value, "branch")
    && nullableStringField(value, "worktreePath")
    && (value.worktreeSetup === undefined || worktreeSetupStatusSchema.safeParse(value.worktreeSetup).success)
    && nullableStringField(value, "providerSessionId")
    && nullableStringField(value, "archivedAt")
    && nullableStringField(value, "settledAt")
    && nullableStringField(value, "completedAt")
    && nullableStringField(value, "lastViewedAt")
    && ["markedUnreadAt", "pinnedAt", "snoozedUntil", "parentConversationId"].every((key) => value[key] === undefined || nullableStringField(value, key))
    && (value.relationshipToParent === undefined || value.relationshipToParent === null || value.relationshipToParent === "subagent")
    && (value.group === undefined || value.group === null || isConversationGroupMembership(value.group))
    && (value.pullRequestFollow === undefined || (value.archivedAt === null && pullRequestFollowSchema.safeParse(value.pullRequestFollow).success))
    && optionalBooleanField(value, "hasHistory");
}

function conversationShell(value: unknown): boolean {
  return conversation(value)
    && (value.latestTurn === null || latestTurn(value.latestTurn))
    && booleanField(value, "pendingApproval")
    && booleanField(value, "pendingInput")
    && optionalBooleanField(value, "pendingUserInput")
    && (value.compaction === undefined || isConversationCompactionState(value.compaction))
    && (value.relationshipToParent === undefined || value.relationshipToParent === "subagent")
    && (value.delegatedFrom === undefined || value.delegatedFrom === null
      || (plainObject(value.delegatedFrom) && nonemptyStringField(value.delegatedFrom, "parentConversationId")
        && value.delegatedFrom.parentConversationId !== value.id));
}

function workspaceRun(value: unknown): boolean {
  return recordWithStrings(
    value,
    "id",
    "kind",
    "projectId",
    "label",
    "status",
    "attentionState",
    "startedAt",
  )
    && oneOf(value, "kind", ["agent", "check", "service", "source-control"])
    && oneOf(value, "status", ["running", "waiting", "succeeded", "failed", "cancelled"])
    && oneOf(value, "attentionState", ["unseen", "seen", "acknowledged", "dismissed"])
    && nullableStringField(value, "conversationId")
    && nullableStringField(value, "actionId")
    && nullableStringField(value, "detail")
    && nullableNumberField(value, "port")
    && nullableStringField(value, "finishedAt")
    && booleanField(value, "canStop");
}

function providerMetadataField(value: unknown): boolean {
  return recordWithStrings(value, "freshness")
    && oneOf(value, "freshness", SERVER_EVENT_OPTIONS.providerMetadataFreshness)
    && (value.provenance === null
      || oneOf(value, "provenance", SERVER_EVENT_OPTIONS.providerMetadataProvenance))
    && nullableStringField(value, "updatedAt")
    && nullableStringField(value, "lastAttemptedAt")
    && booleanField(value, "refreshing");
}

function providerModel(value: unknown, expectedFastMode: "priority" | "fast" | null): boolean {
  return recordWithStrings(
    value,
    "id",
    "label",
    "description",
    "defaultReasoningEffort",
  )
    && booleanField(value, "isDefault")
    && arrayOf(value.inputModalities, (entry) => entry === "text" || entry === "image")
    && arrayOf(value.reasoningOptions, (entry) =>
      recordWithStrings(entry, "value", "label", "description"))
    && providerFastModeField(value.fastMode, expectedFastMode);
}

function providerRateLimit(value: unknown): boolean {
  return recordWithStrings(value, "id", "label")
    && numberField(value, "usedPercent")
    && numberField(value, "remainingPercent")
    && nullableNumberField(value, "windowMinutes")
    && nullableStringField(value, "resetsAt");
}

function providerInfo(value: unknown): boolean {
  if (!plainObject(value)) return false;
  const expectedFastMode = value.id === "codex" ? "priority"
    : value.id === "claude" ? "fast" : null;
  return recordWithStrings(
    value,
    "id",
    "label",
    "command",
    "installState",
    "authState",
  )
    && providerId(value, "id")
    && oneOf(value, "installState", SERVER_EVENT_OPTIONS.providerInstallStates)
    && oneOf(value, "authState", SERVER_EVENT_OPTIONS.providerAuthStates)
    && booleanField(value, "available")
    && nullableStringField(value, "version")
    && (value.executable === undefined || nullableStringField(value, "executable"))
    && booleanField(value, "canRun") && validProviderUpdateRequirement(value)
    && nullableStringField(value, "statusMessage")
    && arrayOf(value.models, (model) => providerModel(model, expectedFastMode))
    && arrayOf(value.rateLimits, providerRateLimit)
    && uniqueRecordField(value.models as unknown[], "id")
    && uniqueRecordField(value.rateLimits as unknown[], "id")
    && plainObject(value.metadataState)
    && providerMetadataField(value.metadataState.models)
    && providerMetadataField(value.metadataState.rateLimits)
    && optionalProviderCapabilityContract(value.capabilityContract, value.id)
    && (value.agentThreadManagement === undefined || (plainObject(value.agentThreadManagement) && oneOf(value.agentThreadManagement, "state", ["supported", "unavailable"] as const) && stringField(value.agentThreadManagement, "detail")))
    && optionalProviderAccountKind(value)
    && (value.maintenance === undefined
      || (providerMaintenanceStatus(value.maintenance)
        && plainObject(value.maintenance)
        && value.maintenance.providerId === value.id));
}
function appSettings(value: unknown): boolean {
  if (!plainObject(value)) return false;
  const strings = ["defaultModel", "defaultReasoningEffort", "codexBinaryPath", "discordReleaseRepositoryUrl"];
  const enums = {
    theme: ["system", "light", "dark"],
    colorTheme: COLOR_THEME_IDS,
    defaultProvider: PROVIDER_IDS,
    defaultAccessMode: ACCESS_MODES,
    newThreadMode: ["local", "worktree"],
    usageDisplayMode: ["expanded", "compact", "hidden"],
    interfaceScale: ["compact", "default", "comfortable", "large"],
    responseDensity: ["compact", "default", "comfortable"],
    projectGrouping: PROJECT_GROUPING,
    defaultInteractionMode: INTERACTION_MODES,
  } as const;
  const booleans = [
    "compactSidebar", "showTimestamps", "wrapDiffs", "ignoreWhitespace",
    "showThinking", "defaultCodeWrap", "autoCollapseWorkLog",
    "showChangedFileSummaries", "autoScrollToFinalAnswer", "autoOpenPlan",
    "confirmDestructiveActions", "desktopNotifications",
  ];
  return strings.every((key) => stringField(value, key))
    && validAppearanceSettings(value)
    && Object.entries(enums).every(([key, options]) => oneOf(value, key, options))
    && booleans.every((key) => booleanField(value, key))
    && integerField(value, "terminalFontSize")
    && Number(value.terminalFontSize) >= 11
    && Number(value.terminalFontSize) <= 22
    && plainObject(value.providerIdentityLabels)
    && Object.entries(value.providerIdentityLabels).every(([key, label]) => (
      PROVIDER_IDS.includes(key as typeof PROVIDER_IDS[number])
      && typeof label === "string"
      && label.length >= 1
      && label.length <= 48
      && label.trim() === label
      && !/[\0\r\n]/u.test(label)
    ))
    && appKeybindings(value.keybindings)
    && validAttachmentStorageSettings(value)
    && (value.workingIndicator === undefined || isWorkingIndicatorSettings(value.workingIndicator))
    && (value.completionSound === undefined || isCompletionSoundSettings(value.completionSound))
    && (value.preferredEditor === undefined || isPreferredEditor(value.preferredEditor))
    && validNotificationSettings(value) && validCompactOnReturnSetting(value)
    && (value.delegationAutomaticWakes === undefined || typeof value.delegationAutomaticWakes === "boolean");
}
function appSnapshot(value: unknown): boolean {
  if (!(plainObject(value)
    && arrayOf(value.projects, project)
    && arrayOf(value.conversations, conversationShell)
    && (value.archivedConversationRefs === undefined || arrayOf(value.archivedConversationRefs, archivedConversationRef))
    && (value.archivedDelegatedChildren === undefined || (arrayOf(value.archivedDelegatedChildren, archivedDelegatedChild)
      && (value.archivedDelegatedChildren as UnknownRecord[]).filter((child) => child.referenced !== true).length
        <= MAX_ARCHIVED_DELEGATED_CHILDREN))
    && (value.archivedConversationCount === undefined || integerFieldAtLeast(value, "archivedConversationCount"))
    && arrayOf(value.runs, workspaceRun)
    && arrayOf(value.providers, providerInfo)
    && (value.maintenanceOperations === undefined
      || arrayOf(value.maintenanceOperations, providerMaintenanceOperation))
    && (value.backendProfiles === undefined
      || arrayOf(value.backendProfiles, (entry) => backendProfile(entry)))
    && (value.backendDefaults === undefined
      || arrayOf(value.backendDefaults, backendDefault))
    && (value.databaseBackup === undefined
      || (plainObject(value.databaseBackup)
        && nullableStringField(value.databaseBackup, "lastValidatedAt")))
    && optionalRuntimeLifecycleDiagnostics(value.lifecycleDiagnostics)
    && appSettings(value.settings)
    && nullableStringField(value, "activeProjectId")
    && nullableStringField(value, "activeConversationId")
    && (value.sync === undefined || syncCursor(value.sync)))) return false;
  return snapshotIdentityCollectionsCoherent(value);
}

function threadUsage(value: unknown): boolean {
  return recordWithStrings(value, "conversationId", "updatedAt")
    && nullableStringField(value, "turnId")
    && [
      "usedTokens", "totalProcessedTokens", "maxTokens", "inputTokens",
      "cachedInputTokens", "cacheWriteInputTokens", "outputTokens",
      "reasoningOutputTokens",
    ].every((key) => nullableNumberField(value, key))
    && (value.totalProcessedScope === null
      || oneOf(value, "totalProcessedScope", USAGE_SCOPES))
    && (value.compactsAutomatically === null
      || booleanField(value, "compactsAutomatically"))
    && (value.promptCache === undefined || isPromptCacheFacts(value.promptCache));
}

function activity(value: unknown): boolean {
  return recordWithStrings(
    value,
    "id",
    "conversationId",
    "runId",
    "kind",
    "title",
    "status",
    "createdAt",
  )
    && oneOf(value, "kind", SERVER_EVENT_OPTIONS.activityKinds)
    && oneOf(value, "status", SERVER_EVENT_OPTIONS.activityStatuses)
    && nullableStringField(value, "turnId")
    && nullableStringField(value, "detail")
    && (value.detailBytes === undefined || integerFieldAtLeast(value, "detailBytes"))
    && optionalBooleanField(value, "detailTruncated")
    && (value.detailTruncated !== true || (value.detail !== null && value.detailBytes !== undefined));
}

function activityDetailPatch(value: unknown): boolean {
  return value === undefined || (plainObject(value)
    && integerFieldAtLeast(value, "base")
    && integerFieldAtLeast(value, "offset", 1)
    && (value.offset as number) <= (value.base as number));
}

function archivedConversationRef(value: unknown): boolean {
  return recordWithStrings(value, "id", "projectId", "title", "archivedAt") && providerId(value, "providerId")
    && (value.relationshipToParent === undefined || value.relationshipToParent === "subagent");
}

function archivedDelegatedChild(value: unknown): boolean {
  if (!recordWithStrings(value, "id", "projectId", "title", "createdAt", "archivedAt") || !providerId(value, "providerId")) return false;
  const turn = value.latestTurn;
  return nullableStringField(value, "modelLabel")
    && (value.referenced === undefined || value.referenced === true)
    && plainObject(value.delegatedFrom) && nonemptyStringField(value.delegatedFrom, "parentConversationId")
    && value.delegatedFrom.parentConversationId !== value.id
    && (turn === null || (plainObject(turn) && oneOf(turn, "status", AGENT_TURN_STATUSES)
      && nullableStringField(turn, "startedAt") && nullableStringField(turn, "completedAt")));
}

function archivedConversationsPage(value: UnknownRecord): boolean {
  return arrayOf(value.conversations, (entry) => conversation(entry) && typeof entry.archivedAt === "string")
    && (value.conversations as unknown[]).length <= ARCHIVED_CONVERSATIONS_PAGE_SIZE
    && uniqueRecordField(value.conversations as unknown[], "id")
    && integerFieldAtLeast(value, "total")
    && (value.next === null || archivedConversationsCursorSchema.safeParse(value.next).success);
}

function activityDetailReadResult(value: UnknownRecord): boolean {
  return recordWithStrings(value, "conversationId", "activityId")
    && nullableStringField(value, "turnId")
    && nullableStringField(value, "detail")
    && (value.detail === null || (value.detail as string).length <= MAX_ACTIVITY_DETAIL_READ_CHARS);
}

function approvalRequest(value: unknown): boolean {
  return recordWithStrings(
    value,
    "id",
    "providerId",
    "conversationId",
    "runId",
    "turnId",
    "kind",
    "title",
  )
    && providerId(value, "providerId")
    && oneOf(value, "kind", SERVER_EVENT_OPTIONS.approvalKinds)
    && (value.scope === undefined || value.scope === "turn")
    && ["detail", "command", "cwd", "reason"].every((key) =>
      nullableStringField(value, key))
    && (value.networkScope === null
      || (recordWithStrings(value.networkScope, "host", "protocol")
        && oneOf(
          value.networkScope,
          "protocol",
          SERVER_EVENT_OPTIONS.approvalNetworkProtocols,
        )))
    && arrayOf(value.permissionRoots, (entry) =>
      recordWithStrings(entry, "path", "access")
      && oneOf(entry, "access", SERVER_EVENT_OPTIONS.approvalPermissionAccess))
    && arrayOf(value.availableDecisions, (entry) =>
      entry === "approve" || entry === "deny" || entry === "cancel");
}
function conversationContextAttachmentReference(value: unknown): boolean { return recordWithStrings(value, "id", "name", "mimeType") && integerField(value, "size") && (value.size as number) >= 1; }
function conversationContextExcerpt(value: unknown): boolean {
  return recordWithStrings(value, "sourceMessageId", "role", "content", "createdAt") && nullableStringField(value, "sourceTurnId")
    && oneOf(value, "role", ["user", "assistant"]) && booleanField(value, "truncated") && (value.content as string).length > 0
    && utf8Length(value.content as string) <= MAX_CONVERSATION_CONTEXT_EXCERPT_BYTES
    && (value.attachments === undefined || (arrayOf(value.attachments, conversationContextAttachmentReference) && (value.attachments as unknown[]).length <= MAX_CONVERSATION_CONTEXT_ATTACHMENTS_PER_MESSAGE && uniqueRecordField(value.attachments as unknown[], "id")));
}
function conversationContextPacketSummary(value: unknown): value is UnknownRecord {
  return recordWithStrings(value, "id", "sourceConversationId", "targetConversationId", "sourceProjectId", "targetProjectId", "sourceConversationTitle", "sourceProjectName", "sourceWorkspaceLabel", "targetWorkspaceLabel", "workspaceRelation", "createdAt", "sourceState")
    && oneOf(value, "workspaceRelation", WORKSPACE_RELATIONS) && oneOf(value, "sourceState", ["available", "deleted"])
    && nullableStringField(value, "note") && (value.note === null || utf8Length(value.note as string) <= MAX_CONVERSATION_CONTEXT_NOTE_BYTES)
    && nullableStringField(value, "consumedMessageId") && nullableStringField(value, "consumedAt")
    && integerField(value, "messageCount") && (value.messageCount as number) >= 1 && (value.messageCount as number) <= MAX_CONVERSATION_CONTEXT_MESSAGES
    && integerField(value, "characterCount") && (value.characterCount as number) >= 1 && (value.characterCount as number) <= MAX_CONVERSATION_CONTEXT_TOTAL_BYTES && integerField(value, "droppedMessageCount") && (value.droppedMessageCount as number) >= 0;
}
function agentContextReadSummary(value: unknown): boolean {
  return recordWithStrings(value, "targetMessageId", "targetTurnId", "sourceConversationId", "sourceConversationTitle", "sourceState", "access", "firstReadAt", "lastReadAt")
    && oneOf(value, "sourceState", ["available", "deleted"]) && oneOf(value, "access", ["own", "referenced", "approved", "watched", "managed", "project"])
    && booleanField(value, "listedTurns") && arrayOf(value.turnIds, (entry) => typeof entry === "string");
}
function conversationContextPacket(value: unknown): boolean {
  if (!conversationContextPacketSummary(value) || !arrayOf(value.excerpts, conversationContextExcerpt)
    || (value.excerpts as unknown[]).length !== value.messageCount || !uniqueRecordField(value.excerpts as unknown[], "sourceMessageId")
    || (value.omissions !== undefined && !(plainObject(value.omissions) && ["earlierMessages", "intermediateAgentUpdates", "gapIndex"].every((key) => integerFieldAtLeast(value.omissions as UnknownRecord, key)) && ((value.omissions as UnknownRecord).gapIndex as number) <= (value.messageCount as number)))) return false;
  const excerpts = value.excerpts as UnknownRecord[];
  let bytes = 0; let characters = 0;
  for (const excerpt of excerpts) { const content = excerpt.content as string; bytes += utf8Length(content); characters += content.length; }
  return bytes <= MAX_CONVERSATION_CONTEXT_TOTAL_BYTES && characters === value.characterCount;
}
function conversationContextSource(value: unknown): boolean {
  return recordWithStrings(value, "conversationId", "projectId", "conversationTitle", "projectName", "workspaceLabel", "targetConversationId", "targetProjectId", "targetWorkspaceLabel", "workspaceRelation") && oneOf(value, "workspaceRelation", WORKSPACE_RELATIONS)
    && arrayOf(value.messages, conversationContextExcerpt) && (value.messages as unknown[]).length <= MAX_CONVERSATION_CONTEXT_SOURCE_MESSAGES && uniqueRecordField(value.messages as unknown[], "sourceMessageId");
}
function inputRequest(value: unknown): boolean {
  if (!recordWithStrings(value, "id", "providerId", "conversationId", "runId", "turnId") || !providerId(value, "providerId")
    || !nullableNumberField(value, "autoResolutionMs") || !arrayOf(value.questions, (question) => recordWithStrings(question, "id", "header", "question")
      && booleanField(question, "isOther") && booleanField(question, "isSecret") && booleanField(question, "allowMultiple")
      && arrayOf(question.options, (option) => recordWithStrings(option, "id", "label", "description")) && uniqueRecordField(question.options as unknown[], "id"))
    || !uniqueRecordField(value.questions as unknown[], "id")) return false;
  const context = value.conversationContextRequest;
  return context === undefined || (recordWithStrings(context, "requestId", "targetConversationId", "targetTurnId", "createdAt", "expiresAt")
    && nullableStringField(context, "requestedSourceConversationId") && context.requestId === value.id && context.targetConversationId === value.conversationId
    && context.targetTurnId === value.turnId && context.requestedSourceConversationId !== context.targetConversationId
    && Number.isFinite(Date.parse(context.createdAt as string)) && Date.parse(context.expiresAt as string) > Date.parse(context.createdAt as string) && (value.questions as unknown[]).length === 0
    && (context.requestedSource === undefined || agentContextRequestedSource(context.requestedSource, context.requestedSourceConversationId)));
}
function agentContextRequestedSource(value: unknown, requestedSourceConversationId: unknown): boolean {
  return recordWithStrings(value, "conversationId", "conversationTitle", "projectName", "workspaceLabel", "targetWorkspaceLabel", "workspaceRelation")
    && oneOf(value, "workspaceRelation", WORKSPACE_RELATIONS) && typeof requestedSourceConversationId === "string" && value.conversationId === requestedSourceConversationId;
}

function agentPlan(value: unknown): boolean {
  return recordWithStrings(value, "conversationId", "runId")
    && nullableStringField(value, "turnId")
    && nullableStringField(value, "explanation")
    && arrayOf(value.steps, (step) =>
      recordWithStrings(step, "step", "status")
      && oneOf(step, "status", ["pending", "inProgress", "completed", "cancelled"]));
}

function agentGoal(value: unknown): boolean {
  return recordWithStrings(
    value,
    "conversationId",
    "source",
    "objective",
    "status",
    "createdAt",
    "updatedAt",
  )
    && oneOf(value, "source", ["codex-native", "inertia-local"])
    && oneOf(value, "status", AGENT_GOAL_STATUSES)
    && nullableStringField(value, "providerSessionId")
    && nullableNumberField(value, "tokenBudget")
    && nullableNumberField(value, "tokensUsed")
    && nullableNumberField(value, "timeUsedSeconds")
    && nullableStringField(value, "synchronizedAt");
}

function codePointsAtMost(value: unknown, limit: number): boolean {
  return typeof value === "string" && value.length <= limit * 2 && [...value].length <= limit;
}

function providerSlashCommand(value: unknown): boolean {
  return recordWithStrings(value, "name", "description")
    && nullableStringField(value, "argumentHint")
    && PROVIDER_SLASH_COMMAND_NAME.test(value.name as string)
    && codePointsAtMost(value.description, PROVIDER_SLASH_COMMAND_LIMITS.description)
    && (value.argumentHint === null || codePointsAtMost(value.argumentHint, PROVIDER_SLASH_COMMAND_LIMITS.argumentHint));
}

function workflowGoalCapability(value: unknown): boolean {
  if (!recordWithStrings(value, "kind", "label")) return false;
  if (value.kind === "unavailable") {
    return value.available === false && stringField(value, "reason");
  }
  return value.available === true && (value.kind === "codex-native"
    || (value.kind === "inertia-local" && stringField(value, "reason")));
}

function skillDiscovery(value: unknown): boolean {
  return plainObject(value)
    && booleanField(value, "truncated")
    && integerFieldAtLeast(value, "warningCount")
    && nullableStringField(value, "synchronizedAt");
}

function agentWorkflow(value: unknown): boolean {
  if (!recordWithStrings(value, "conversationId", "refreshedAt")) return false;
  const conversationId = value.conversationId;
  return arrayOf(value.goals, agentGoal)
    && uniqueRecordField(value.goals as unknown[], "source")
    && (value.goals as UnknownRecord[]).every((goal) =>
      goal.conversationId === conversationId)
    && workflowGoalCapability(value.goalCapability)
    && arrayOf(value.skills, agentSkill)
    && uniqueRecordField(value.skills as unknown[], "id")
    && (value.skills as UnknownRecord[]).every((skill) =>
      skill.conversationId === conversationId)
    && workflowSkillsCapability(value.skillsCapability)
    && nullableStringField(value, "goalRefreshWarning")
    && skillDiscovery(value.skillDiscovery);
}

function workspaceEntry(value: unknown): boolean {
  return recordWithStrings(value, "path")
    && oneOf(value, "kind", ["file", "directory"]);
}

function workspaceEntriesPage(value: UnknownRecord): boolean {
  return stringField(value, "directory")
    && arrayOf(value.entries, workspaceEntry)
    && booleanField(value, "truncated");
}

function workspaceFile(value: unknown): boolean {
  return recordWithStrings(
    value,
    "path",
    "content",
    "language",
    "contentDigest",
    "modifiedAt",
  )
    && booleanField(value, "truncated")
    && optionalStringField(value, "authorityRef");
}

function projectAction(value: unknown): boolean {
  return recordWithStrings(value, "id", "label", "command")
    && booleanField(value, "preview");
}

function changedFile(value: unknown): boolean {
  return recordWithStrings(value, "path", "status", "indexStatus", "worktreeStatus")
    && integerFieldAtLeast(value, "insertions")
    && integerFieldAtLeast(value, "deletions")
    && booleanField(value, "untracked")
    && booleanField(value, "staged")
    && booleanField(value, "unstaged");
}

function pullRequestCapability(
  value: unknown,
  isRepository: boolean, hasRemote: boolean, branch: string | null,
): boolean {
  return plainObject(value)
    && booleanField(value, "available")
    && nullableStringField(value, "remoteName")
    && (value.forge === null || oneOf(value, "forge", ["github", "gitlab", "bitbucket"]))
    && (value.unavailableReason === null || oneOf(value, "unavailableReason", [
      "no-branch", "no-remotes", "ambiguous-remote", "missing-remote",
      "unsupported-url", "unsupported-forge", "ambiguous-url",
    ]))
    && pullRequestCapabilityStateCoherent(value, isRepository, hasRemote, branch);
}

function gitStatus(value: unknown): boolean {
  return plainObject(value)
    && booleanField(value, "isRepository")
    && optionalBooleanField(value, "truncated")
    && optionalNullableStringField(value, "authorityRef")
    && nullableStringField(value, "root")
    && nullableStringField(value, "branch")
    && nullableStringField(value, "upstream")
    && integerField(value, "ahead")
    && integerField(value, "behind")
    && booleanField(value, "hasRemote")
    && (value.pullRequest === undefined || pullRequestCapability(
      value.pullRequest, value.isRepository as boolean,
      value.hasRemote as boolean, value.branch as string | null,
    ))
    && arrayOf(value.files, changedFile)
    && integerField(value, "insertions")
    && integerField(value, "deletions");
}

function gitDiff(value: unknown): boolean {
  return recordWithStrings(value, "patch")
    && booleanField(value, "truncated")
    && arrayOf(value.files, changedFile)
    && (value.commitReview === undefined || value.commitReview === null || (recordWithStrings(value.commitReview, "authorityRef", "fingerprint")
      && Object.keys(value.commitReview).length === 2 && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value.commitReview.authorityRef as string)
      && /^[0-9a-f]{64}$/u.test(value.commitReview.fingerprint as string)));
}
function workspaceGitRepository(value: unknown): boolean {
  return recordWithStrings(value, "repositoryPath")
    && optionalStringField(value, "workspacePrefix")
    && optionalNullableStringField(value, "authorityRef")
    && oneOf(value, "state", ["ready", "error"])
    && nullableStringField(value, "error")
    && nullableStringField(value, "branch")
    && nullableStringField(value, "upstream")
    && integerField(value, "ahead")
    && integerField(value, "behind")
    && booleanField(value, "hasRemote")
    && (value.pullRequest === undefined || pullRequestCapability(
      value.pullRequest, true, value.hasRemote as boolean, value.branch as string | null,
    ))
    && arrayOf(value.files, changedFile)
    && integerField(value, "insertions")
    && integerField(value, "deletions")
    && booleanField(value, "clean")
    && booleanField(value, "truncated");
}
function workspaceGitStatus(value: unknown): boolean {
  return plainObject(value)
    && arrayOf(value.repositories, workspaceGitRepository)
    && [
      "files", "insertions", "deletions", "scannedDirectories", "skippedDirectories",
      "discoveredRepositories", "repositoryLimit",
    ].every((key) => integerField(value, key) && Number(value[key]) >= 0)
    && booleanField(value, "partial")
    && booleanField(value, "truncated")
    && arrayOf(value.issues, (issue) =>
      recordWithStrings(issue, "repositoryPath", "message"));
}

function workspaceGitDiff(value: unknown): boolean {
  return gitDiff(value)
    && plainObject(value)
    && stringField(value, "repositoryPath")
    && optionalBooleanField(value, "reviewMetadataChanged");
}

function turnGitDiff(value: unknown): boolean {
  return gitDiff(value)
    && recordWithStrings(value, "artifactId", "turnId", "title")
    && oneOf(value, "completeness", COMPLETENESS)
    && oneOf(value, "patchState", PATCH_STATES);
}

function reversalValidation(value: unknown): boolean {
  return recordWithStrings(
    value,
    "diffFingerprint",
    "fileFingerprint",
    "hunkFingerprint",
    "selectionFingerprint",
    "gitStateFingerprint",
  );
}

function reversalPlan(value: unknown): boolean {
  return recordWithStrings(value, "filePath", "hunkId", "hunkHeader")
    && optionalStringField(value, "authorityRef")
    && integerField(value, "selectedLineCount")
    && integerField(value, "changedLineCount")
    && arrayOf(value.affectedLayers, (entry) => entry === "index" || entry === "worktree")
    && reversalValidation(value.validation);
}

function reversalOperation(value: unknown): boolean {
  return recordWithStrings(value, "id", "filePath", "createdAt")
    && optionalStringField(value, "authorityRef")
    && optionalStringField(value, "repositoryPath")
    && integerField(value, "selectedLineCount")
    && arrayOf(value.affectedLayers, (entry) => entry === "index" || entry === "worktree");
}

const REVIEW_CLASSIFICATIONS = [
  "behavior-change", "regression-risk", "security-sensitive", "migration",
  "test-impact", "performance-sensitive", "documentation-only",
] as const;

function reviewClassification(value: unknown): boolean {
  return recordWithStrings(value, "evidence")
    && oneOf(value, "classification", REVIEW_CLASSIFICATIONS);
}

function reviewSummary(value: unknown): boolean {
  return recordWithStrings(
    value,
    "conversationId",
    "fingerprint",
    "providerId",
    "overall",
    "generatedAt",
  )
    && providerId(value, "providerId")
    && nullableStringField(value, "harnessId")
    && nullableStringField(value, "backendProfileId")
    && nullableStringField(value, "model")
    && arrayOf(value.classifications, reviewClassification)
    && arrayOf(value.files, (file) =>
      recordWithStrings(file, "path", "summary")
      && arrayOf(file.classifications, reviewClassification)
      && arrayOf(file.hunks, (hunk) =>
        recordWithStrings(hunk, "hunkId", "summary")
        && arrayOf(hunk.classifications, reviewClassification)));
}

function reviewSelectionAnswer(value: unknown): boolean {
  return recordWithStrings(
    value,
    "conversationId",
    "fingerprint",
    "filePath",
    "hunkId",
    "question",
    "answer",
    "providerId",
    "generatedAt",
  )
    && providerId(value, "providerId")
    && optionalStringField(value, "repositoryPath")
    && integerField(value, "selectedLineCount")
    && modelSelection(value.modelSelection) && modelRouteIdentityCoherent(value);
}

function turnUsage(value: unknown): boolean {
  return recordWithStrings(value, "capturedAt")
    && [
      "usedTokens", "totalProcessedTokens", "maxTokens", "inputTokens",
      "cachedInputTokens", "cacheWriteInputTokens", "outputTokens",
      "reasoningOutputTokens",
    ].every((key) => nullableNumberField(value, key))
    && (value.totalProcessedScope === null
      || oneOf(value, "totalProcessedScope", USAGE_SCOPES))
    && (value.compactsAutomatically === null
      || booleanField(value, "compactsAutomatically"))
    && (!("providerSessionBound" in value) || booleanField(value, "providerSessionBound"));
}

function agentTurn(value: unknown): boolean {
  return recordWithStrings(
    value,
    "id",
    "conversationId",
    "runId",
    "userMessageId",
    "providerId",
    "harnessId",
    "backendProfileId",
    "model",
    "reasoningEffort",
    "interactionMode",
    "accessMode",
    "requestedAt",
    "status",
    "association",
    "createdAt",
    "updatedAt",
  )
    && providerId(value, "providerId")
    && oneOf(value, "interactionMode", SERVER_EVENT_OPTIONS.interactionModes)
    && oneOf(value, "accessMode", SERVER_EVENT_OPTIONS.accessModes)
    && nullableStringField(value, "terminalAssistantMessageId")
    && optionalContinuationReasonCode(value)
    && modelSelection(value.modelSelection) && continuationIdentity(value.continuationIdentity)
    && modelRouteIdentityCoherent(value)
    && nullableStringField(value, "modelAlias")
    && (value.usageLimited === undefined || value.usageLimited === true)
    && optionalTurnFailureKind(value)
    && nullableStringField(value, "providerSessionBefore")
    && nullableStringField(value, "providerSessionAfter")
    && nullableStringField(value, "startedAt")
    && nullableStringField(value, "completedAt")
    && integerFieldAtLeast(value, "suspendedDurationMs")
    && nullableStringField(value, "terminalReason")
    && nullableStringField(value, "checkpointId")
    && oneOf(value, "status", AGENT_TURN_STATUSES)
    && authoritativeRunState(value.runState, value.status as AgentTurnStatus)
    && (value.usageAtStart === null || turnUsage(value.usageAtStart))
    && (value.usageAtCompletion === null || turnUsage(value.usageAtCompletion))
    && integerField(value, "configurationRevision")
    && oneOf(value, "association", ["authoritative", "inferred"]) && (!("origin" in value) || value.origin === "cli-import");
}

function turnGitArtifactFile(value: unknown): boolean {
  return changedFile(value)
    && plainObject(value)
    && nullableStringField(value, "previousPath")
    && booleanField(value, "binary");
}

function turnGitArtifact(value: unknown): boolean {
  return recordWithStrings(value, "id", "turnId", "conversationId", "runId")
    && [
      "repositoryIdentity", "worktreeIdentity", "branch", "beforeCheckpointId",
      "beforeFingerprint", "afterFingerprint", "patchDigest", "capturedAt",
      "terminalAssistantMessageId", "failureReason",
    ].every((key) => nullableStringField(value, key))
    && optionalNullableStringField(value, "absenceReason")
    && (value.absenceReason === undefined
      || value.absenceReason === null
      || value.absenceReason === "not-repository")
    && optionalBooleanField(value, "afterSnapshotExpired")
    && arrayOf(value.files, turnGitArtifactFile)
    && integerField(value, "insertions")
    && integerField(value, "deletions")
    && oneOf(value, "status", ["pending", "ready", "partial", "unavailable", "failed"])
    && oneOf(value, "completeness", COMPLETENESS)
    && oneOf(value, "patchState", PATCH_STATES);
}

function agentReasoning(value: unknown): boolean {
  return recordWithStrings(value, "id", "conversationId", "runId", "content", "createdAt")
    && nullableStringField(value, "turnId")
    && oneOf(value, "status", ["running", "completed", "failed"]);
}

function checkpoint(value: unknown): boolean {
  return recordWithStrings(value, "id", "conversationId", "ref", "label", "createdAt")
    && nullableStringField(value, "turnId")
    && integerField(value, "turnIndex")
    && integerField(value, "filesChanged")
    && integerField(value, "insertions")
    && integerField(value, "deletions")
    && optionalNullableStringField(value, "expiredAt");
}

function reviewState(value: unknown): boolean {
  return recordWithStrings(value, "conversationId", "path", "targetFingerprint", "updatedAt")
    && optionalStringField(value, "repositoryPath")
    && oneOf(value, "scope", ["file", "hunk"])
    && nullableStringField(value, "hunkId")
    && booleanField(value, "reviewed")
    && booleanField(value, "stale");
}

function reviewNote(value: unknown): boolean {
  return recordWithStrings(
    value,
    "id",
    "conversationId",
    "path",
    "targetFingerprint",
    "body",
    "createdAt",
    "updatedAt",
  )
    && optionalStringField(value, "repositoryPath")
    && nullableStringField(value, "hunkId")
    && arrayOf(value.lineIds, (entry) => typeof entry === "string")
    && booleanField(value, "stale");
}

function conversationDetail(
  value: unknown,
  expectedConversationId?: string,
): boolean {
  if (!plainObject(value) || !conversation(value.conversation)) return false;
  const conversationId = value.conversation.id as string;
  return (expectedConversationId === undefined
      || conversationId === expectedConversationId)
    && (value.history === undefined || (plainObject(value.history)
      && (value.history.older === null || conversationHistoryCursorSchema.safeParse(value.history.older).success)))
    && (value.attachmentGallery === undefined || isConversationAttachmentGallery(value.attachmentGallery))
    && arrayOf(value.agentTurns, agentTurn)
    && arrayOf(value.turnGitArtifacts, turnGitArtifact)
    && arrayOf(value.messages, chatMessage)
    && arrayOf(value.activities, activity)
    && arrayOf(value.subagents, subagentTrace)
    && arrayOf(value.reasonings, agentReasoning)
    && arrayOf(value.usage, threadUsage)
    && arrayOf(value.plans, agentPlan)
    && arrayOf(value.goals, agentGoal)
    && arrayOf(value.checkpoints, checkpoint)
    && arrayOf(value.reviewSummaries, reviewSummary)
    && arrayOf(value.reviewStates, reviewState)
    && arrayOf(value.reviewNotes, reviewNote)
    && (value.contextPackets === undefined
      || arrayOf(value.contextPackets, conversationContextPacketSummary))
    && (value.contextReads === undefined || arrayOf(value.contextReads, agentContextReadSummary))
    && rolledBackTurnIdsCoherent(value.rolledBackTurnIds, value.agentTurns)
    && (value.rollbackRevision === undefined
      || (typeof value.rollbackRevision === "number" && Number.isSafeInteger(value.rollbackRevision) && value.rollbackRevision >= 0))
    && watcherWakeSummariesCoherent(value.watcherWakes, value.agentTurns)
    && (value.delegation === undefined || conversationDelegationSchema.safeParse(value.delegation).success)
    && listedAgentTracesCoherent(value.agentTraces, conversationId)
    && conversationDetailCollectionsCoherent(value, conversationId);
}

function runtimeMutationEvent(value: unknown): value is RuntimeMutationEvent {
  if (!plainObject(value) || typeof value.type !== "string") return false;
  const type = value.type as RuntimeMutationEvent["type"];
  switch (type) {
    case "snapshot.updated":
      return appSnapshot(value.snapshot);
    case "conversation.shell.updated": {
      const conversationValue = value.conversation;
      if (!plainObject(conversationValue) || !conversationShell(conversationValue)) {
        return false;
      }
      return arrayOf(value.runs, (entry) =>
        workspaceRun(entry)
        && plainObject(entry)
        && entry.conversationId === conversationValue.id
        && entry.projectId === conversationValue.projectId)
        && uniqueRecordField(value.runs as unknown[], "id");
    }
    case "workspace.git.invalidated":
      return recordWithStrings(value, "requestId", "projectId")
        && nullableStringField(value, "conversationId");
    case "conversation.detail.invalidated": return stringField(value, "conversationId");
    case "conversation.queue.changed": return stringField(value, "conversationId") && integerFieldAtLeast(value, "revision");
    case "todos.updated": return Array.isArray(value.todos) && todoCollectionCoherent(value.todos);
    case "scheduled-tasks.changed": return optionalStringField(value, "projectId");
    case "library.updated": return plainObject(value.library) && libraryCoherent(value.library);
    case "conversation.message.persisted":
    case "agent.commentary.persisted":
      return chatMessage(value.message);
    case "provider.maintenance.updated":
      return arrayOf(value.providers, providerMaintenanceStatus)
        && uniqueRecordField(value.providers as unknown[], "providerId");
    case "provider.maintenance.operation":
      return providerMaintenanceOperation(value.operation);
    case "agent.started": return recordWithStrings(value, "conversationId", "runId", "turnId");
    case "agent.completed": return recordWithStrings(value, "conversationId", "runId", "turnId", "terminalReason")
      && oneOf(value, "status", ["completed", "cancelled"])
      && optionalNullableStringField(value, "terminalAssistantMessageId")
      && optionalTerminalAssistantMessage(value);
    case "agent.text":
    case "agent.reasoning":
      return recordWithStrings(value, "conversationId", "runId", "turnId", "text")
        && (value.replace === undefined || value.replace === true);
    case "agent.text.replaced": return recordWithStrings(value, "conversationId", "runId", "turnId") && optionalStringField(value, "after") && (value.message === null || (chatMessage(value.message) && plainObject(value.message) && value.message.role === "assistant" && value.message.conversationId === value.conversationId && value.message.turnId === value.turnId));
    case "agent.usage":
      return threadUsage(value.usage);
    case "agent.activity":
      return activity(value.activity)
        && activityDetailPatch(value.detailPatch)
        && (value.detailPatch === undefined || (plainObject(value.activity) && value.activity.detail !== null && value.activity.detailTruncated === undefined));
    case "agent.subagent.updated":
      return subagentTrace(value.trace);
    case "agent.approval.requested":
      return approvalRequest(value.request);
    case "agent.approval.resolved":
      return recordWithStrings(
        value,
        "conversationId",
        "runId",
        "turnId",
        "requestId",
        "decision",
      ) && oneOf(value, "decision", ["approve", "deny", "cancel", "cancelled"]);
    case "agent.input.requested":
      return inputRequest(value.request);
    case "agent.input.resolved":
      return recordWithStrings(value, "conversationId", "runId", "turnId", "requestId");
    case "agent.plan.updated":
      return agentPlan(value.plan);
    case "agent.goal.updated":
      return agentGoal(value.goal);
    case "agent.goal.cleared":
      return recordWithStrings(value, "conversationId", "source")
        && oneOf(value, "source", SERVER_EVENT_OPTIONS.goalSources);
    case "agent.failed": return recordWithStrings(value, "conversationId", "runId", "turnId", "terminalReason", "message")
      && oneOf(value, "status", ["failed", "interrupted"])
      && optionalNullableStringField(value, "terminalAssistantMessageId")
      && optionalTerminalAssistantMessage(value);
    case "watcher.link.updated":
    case "watcher.link.removed":
    case "watcher.live":
      return watcherMutationEvent(value);
    default:
      return unknownEventType(type);
  }
}
import { issueReportResult } from "../issue-report";
import { messageQueueResultSchema } from "../queued-messages";
import { updatesRunResultSchema } from "../updates"; import { libraryRequestResultValidators } from "../library";
import { secretRequestResultValidators } from "./secret-request-results";
import { isErpBuildControlState } from "../erp-build-policy-contract";

type RequestResult = Extract<ServerEvent, { type: "request.result" }>["result"];
type RequestResultKind = RequestResult["kind"];
const REQUEST_RESULT_VALIDATORS = {
  "message.queue": (value) => messageQueueResultSchema.safeParse(value).success,
  "conversation.messages.search": (value) => messageSearchResultSchema.safeParse(value).success,
  "attachment.storage": isAttachmentStorageResult,
  "database.storage": isDatabaseStorageResult,
  "support.report": issueReportResult,
  "message.accepted": (value) =>
    recordWithStrings(value, "conversationId", "turnId", "userMessageId")
    && oneOf(value, "disposition", ["new-turn", "follow-up"]),
  "conversation.compacted": (value) => recordWithStrings(value, "conversationId", "providerId", "message") && oneOf(value, "providerId", PROVIDER_IDS) && booleanField(value, "instructionForwarded"),
  ...compactOnReturnResultValidators,
  ...backendProfileResultValidators,
  "provider.maintenance": (value) => arrayOf(value.providers, providerMaintenanceStatus)
    && uniqueRecordField(value.providers as unknown[], "providerId"),
  "provider.maintenance.operation": (value) => providerMaintenanceOperation(value.operation),
  ...usageResultValidators,
  ...workspaceToolResultValidators,
  "updates.run": (value) => updatesRunResultSchema.safeParse(value).success,
  "conversation.background-tasks": (value) => backgroundTasksResult(value, workspaceRun),
  "conversation.archived": archivedConversationsPage,
  "activity.detail": activityDetailReadResult,
  "conversation.created": (value) => stringField(value, "conversationId")
    && (value.worktreeSetupFailed === undefined || value.worktreeSetupFailed === true),
  ...conversationGroupResultValidators,
  "conversation.selection.changed": (value) => conversationSelectionResultSchema.safeParse(value).success,
  "conversation.fork.history": (value) => forkHistoryResultSchema.safeParse(value).success,
  "conversation.rollback": (value) => conversationRollbackResultSchema.safeParse(value).success,
  "conversation.merge-back": (value) => mergeBackResultSchema.safeParse(value).success,
  "delegation.task": (value) => delegationTaskResultSchema.safeParse(value).success,
  "delegation.task.cancel": (value) => delegationCancelResultSchema.safeParse(value).success,
  "delegation.delivery": (value) => delegationDeliveryResultSchema.safeParse(value).success,
  "observed-child.read": (value) => observedChildReadResultSchema.safeParse(value).success,
  "provider.cursor-sdk.status": (value) => cursorSdkStatusResultSchema.safeParse(value).success,
  "provider.cursor-sdk.models": (value) => cursorSdkModelsResultSchema.safeParse(value).success,
  "todo.started": (value) => stringField(value, "conversationId"),
  "conversation.cli.scan": (value) => cliConversationScanSchema.safeParse(value.scan).success, "conversation.cli.preview": (value) => cliConversationPreviewSchema.safeParse(value.preview).success, "conversation.cli.imported": (value) => stringField(value, "conversationId"),
  "conversation.context.packet": (value) => conversationContextPacket(value.packet),
  "conversation.erp-builds": (value) => isErpBuildControlState(value.state),
  "conversation.context.source": (value) =>
    conversationContextSource(value.source),
  "project.created": (value) => stringField(value, "projectId"),
  "git.action": (value) => stringField(value, "message"),
  "external.url": (value) => recordWithStrings(value, "url", "label"),
  "git.branches": (value) => arrayOf(value.branches, gitBranch),
  "git.pr.prepare": (value) => pullRequestDraftSchema.safeParse(value.draft).success,
  "git.pr.confidence": (value) => validatePreMergeConfidence(value.confidence),
  "workspace.entries": (value) => workspaceEntriesPage(value),
  "workspace.file": (value) => workspaceFile(value.file) && booleanField(value, "usedFallback"),
  "project.actions": (value) => arrayOf(value.actions, projectAction)
    && uniqueRecordField(value.actions as unknown[], "id"),
  "agent.workflow": (value) => agentWorkflow(value.workflow),
  "agent.skills": (value) => stringField(value, "conversationId")
    && arrayOf(value.skills, (entry) =>
      agentSkill(entry)
      && plainObject(entry)
      && entry.conversationId === value.conversationId)
    && uniqueRecordField(value.skills as unknown[], "id")
    && skillDiscovery(value.skillDiscovery),
  "agent.commands": (value) => stringField(value, "conversationId")
    && providerId(value, "providerId")
    && Array.isArray(value.commands)
    && value.commands.length <= PROVIDER_SLASH_COMMAND_LIMITS.commands
    && arrayOf(value.commands, providerSlashCommand)
    && uniqueRecordField(value.commands as unknown[], "name"),
  "conversation.detail": (value) => stringField(value, "conversationId")
    && oneOf(value, "state", ["ready", "missing", "deleted", "failed"])
    && (value.sync === undefined || syncCursor(value.sync))
    && (value.state !== "ready"
      || conversationDetail(value.detail, value.conversationId as string))
    && (value.state !== "failed" || stringField(value, "message")),
  ...duoResultValidators,
  ...watcherRequestResultValidators, ...libraryRequestResultValidators,
  ...secretRequestResultValidators,
  "git.status": (value) => gitStatus(value.status),
  "git.workspace.status": (value) => workspaceGitStatus(value.status),
  "git.diff": (value) => gitDiff(value.diff),
  "git.workspace.diff": (value) => workspaceGitDiff(value.diff),
  "git.turn.diff": (value) => turnGitDiff(value.diff),
  "git.reversal.plan": (value) => reversalPlan(value.plan),
  "git.reversal": (value) =>
    gitDiff(value.diff) && reversalOperation(value.operation),
  "review.selection.answer": (value) => reviewSelectionAnswer(value.answer),
  "review.summary": (value) => reviewSummary(value.summary),
  ...reviewTeamResultValidators,
  "scheduled-tasks.list": (value) => Array.isArray(value.tasks) && value.tasks.length <= MAX_SCHEDULED_TASKS_TOTAL
    && arrayOf(value.tasks, (entry) => plainObject(entry) && scheduledTaskSchema.safeParse(entry.task).success
      && Array.isArray(entry.recentRuns) && entry.recentRuns.length <= MAX_SCHEDULED_TASK_RUN_HISTORY
      && arrayOf(entry.recentRuns, (run) => scheduledTaskRunSchema.safeParse(run).success)),
  "scheduled-task": (value) => scheduledTaskSchema.safeParse(value.task).success
    && (value.recentRuns === undefined || (Array.isArray(value.recentRuns) && value.recentRuns.length <= MAX_SCHEDULED_TASK_RUN_HISTORY
      && arrayOf(value.recentRuns, (run) => scheduledTaskRunSchema.safeParse(run).success))),
  "scheduled-task.ran": (value) => scheduledTaskSchema.safeParse(value.task).success
    && (value.run === null || scheduledTaskRunSchema.safeParse(value.run).success)
    && nullableStringField(value, "conversationId"),
} satisfies Record<RequestResultKind, (value: UnknownRecord) => boolean>;
function requestResult(value: unknown): value is RequestResult {
  if (!recordWithStrings(value, "kind")) return false;
  const validator = REQUEST_RESULT_VALIDATORS[value.kind as RequestResultKind];
  return validator?.(value) === true;
}

function isServerEvent(value: unknown): value is ServerEvent {
  if (!plainObject(value) || typeof value.type !== "string") return false;
  const type = value.type as Exclude<ServerEvent["type"], RuntimeMutationEvent["type"]>;
  switch (type) {
    case "provider.cursor-sdk.login.updated":
      return cursorSdkLoginEventSchema.safeParse(value).success;
    case "conversation.message.focus":
      return messageSearchTargetSchema.safeParse(value.target).success
        && (value.citation === undefined || (isAssistantCitation(value.citation)
          && value.citation.conversationId === (value.target as { conversationId: unknown }).conversationId
          && value.citation.messageId === (value.target as { messageId: unknown }).messageId));
    case "server.welcome":
      return value.protocolVersion === 1
        && appSnapshot(value.snapshot)
        && (value.sync === undefined || syncCursor(value.sync));
    case "runtime.resumed":
      return value.protocolVersion === 1 && syncCursor(value.sync);
    case "runtime.sync.completed":
    case "runtime.cursor":
      return syncCursor(value.sync);
    case "runtime.event":
      return syncCursor(value.sync)
        && runtimeMutationEvent(value.event)
        && runtimeEventScopeMatches(value.scope, value.event);
    case "request.ok":
      return stringField(value, "requestId");
    case "request.error":
      return stringField(value, "requestId") && stringField(value, "message")
        && (value.delivery === undefined || value.delivery === "ambiguous")
        && (value.diagnosticId === undefined || (typeof value.diagnosticId === "string"
          && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value.diagnosticId)));
    case "request.result":
      return stringField(value, "requestId") && requestResult(value.result);
    case "terminal.created":
      return stringField(value, "requestId")
        && stringField(value, "terminalId")
        && (
          value.providerResume === undefined
            ? value.providerResumeConversationId === undefined
            : recordWithStrings(
                value.providerResume,
                "providerId",
                "providerLabel",
                "sessionId",
              )
              && oneOf(value.providerResume, "providerId", [
                "codex", "claude", "cursor", "kimi", "opencode", "antigravity", "grok", "pi",
              ])
              && nonemptyStringField(value.providerResume, "providerLabel")
              && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(
                value.providerResume.sessionId as string,
              )
              && nonemptyStringField(value, "providerResumeConversationId")
              && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
                value.providerResumeConversationId as string,
              )
        );
    case "terminal.output":
      return stringField(value, "terminalId") && stringField(value, "data");
    case "terminal.exit":
      return stringField(value, "terminalId") && Number.isInteger(value.exitCode);
    default:
      return unknownEventType(type) || runtimeMutationEvent(value);
  }
}

/**
 * Single runtime-to-client trust boundary. The custom predicate deliberately
 * preserves legacy-compatible extra fields while requiring the discriminants,
 * identities, and renderer-consumed nested state checked below to have their
 * declared runtime shapes.
 */
export const serverEventSchema = serverEventBoundary(isServerEvent);
export const parseServerEvent = serverEventSchema.parse;
