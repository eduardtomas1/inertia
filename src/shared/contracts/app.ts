import type {
  ModelBackendDefault,
  ModelBackendProfileView,
} from "../backend-profile-settings";
import type {
  ContinuationIdentity,
  ModelSelection,
} from "../model-routing";
import type { ContinuationReasonCode } from "../continuation-policy";
import type { ConversationGroupMembership } from "../conversation-groups";
import type {
  ProviderMaintenanceOperation,
  ProviderMaintenanceStatus,
} from "../provider-maintenance";
import type { RuntimeLifecycleDiagnosticSnapshot } from "../lifecycle-diagnostics";
import type { ProviderId } from "../provider";
import type { ProviderIdentityLabels } from "../provider-identities";
import {
  DEFAULT_APP_KEYBINDINGS,
  type AppKeybindings,
} from "../keybindings";
import {
  DEFAULT_WORKING_INDICATOR,
  type WorkingIndicatorSettings,
} from "../working-indicator";
import {
  DEFAULT_COMPLETION_SOUND,
  type CompletionSoundSettings,
} from "../completion-sound";
import { DEFAULT_QUOTA_WARNINGS, type QuotaWarningSettings } from "../quota-warnings";
import {
  DEFAULT_CLAUDE_AUTO_COMPACT_WINDOW,
  DEFAULT_CODEX_AUTO_COMPACT_LIMIT,
  DEFAULT_COMPACT_BEFORE_CACHE_EXPIRES,
  DEFAULT_COMPACT_ON_RETURN,
  type CompactOnReturnSetting,
  type ConversationCompactionState,
} from "../compact-on-return";
import {
  DEFAULT_PREFERRED_EDITOR,
  type PreferredEditor,
} from "../editor-ids";
import type { AgentTurnStatus } from "../turn-lifecycle";
import type { AgentRunStateSnapshot } from "../run-state";
import type { PromptPreset } from "../prompt-presets";
import type { Todo } from "../todos";
import type { LibrarySnapshot } from "../library";
import type { WatcherLinkView } from "../watcher";

export type { ProviderId } from "../provider";

export type ThemePreference = "system" | "light" | "dark";
export const COLOR_THEME_IDS = ["inertia", "grove", "ocean", "ember", "iris", "graphite", "blossom", "lagoon", "saffron"] as const;
export type ColorThemeId = (typeof COLOR_THEME_IDS)[number];
export type ProjectStatus = "ready" | "working" | "attention";
export type MessageRole = "user" | "assistant" | "system";
export type ProviderInstallState = "checking" | "installed" | "not-installed" | "unresponsive" | "recovery-required" | "error";
export type ProviderAuthState = "checking" | "authenticated" | "unauthenticated" | "configured" | "unknown" | "error";
export type InteractionMode = "build" | "plan";
export type AccessMode = "supervised" | "auto-edit" | "full";
export type ThreadStatus = "idle" | "running" | "needs-input" | "completed" | "failed";
export type AgentApprovalDecision = "approve" | "deny" | "cancel";
export type ResponseDensity = "compact" | "default" | "comfortable";
export type InterfaceScale = "compact" | "default" | "comfortable" | "large";
export type UsageDisplayMode = "expanded" | "compact" | "hidden";
export type ProjectGroupingMode = "repository" | "repository-path" | "separate";
export type ThreadAttentionKind = "approval" | "input";
export type AttentionState = "unseen" | "seen" | "acknowledged" | "dismissed";

export interface ConversationLatestTurnSummary {
  id: string;
  runId: string;
  status: AgentTurnStatus;
  /** Optional only for legacy snapshots. */
  runState?: AgentRunStateSnapshot;
  providerId: ProviderId;
  harnessId: ContinuationIdentity["harnessId"];
  backendProfileId: ModelSelection["backendProfileId"];
  modelSelection: ModelSelection;
  continuationIdentity: ContinuationIdentity;
  /** Optional only for turns persisted before continuation evidence existed. */
  continuationReasonCode?: ContinuationReasonCode | null;
  model: string;
  reasoningEffort: string;
  requestedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  terminalReason: string | null;
  updatedAt: string;
  usageLimited?: boolean;
  failureKind?: import("../turn-lifecycle").TurnFailureKind;
  /** The mode the turn was sent in. Optional only for legacy snapshots. */
  interactionMode?: InteractionMode;
  providerActivityAt?: string;
}

export interface ProviderReasoningOption {
  value: string;
  label: string;
  description: string;
}

export interface ProviderFastMode {
  /** Exact provider-native value persisted in ModelSelection.providerOptions. */
  providerValue: string;
  label: string;
  description: string;
  isDefault: boolean;
}

export interface ProviderModel {
  id: string;
  label: string;
  description: string;
  isDefault: boolean;
  inputModalities: Array<"text" | "image">;
  reasoningOptions: ProviderReasoningOption[];
  defaultReasoningEffort: string;
  /** Missing is accepted only for metadata cached before Fast mode shipped. */
  fastMode?: ProviderFastMode | null;
  reasoningObserved?: boolean;
}

export interface ProviderRateLimit {
  id: string;
  label: string;
  usedPercent: number;
  remainingPercent: number;
  windowMinutes: number | null;
  resetsAt: string | null;
}

export type ProviderMetadataFreshness = "unavailable" | "fresh" | "stale";
export type ProviderMetadataProvenance = "provider" | "session" | "persistent-cache";

export interface ProviderMetadataFieldState {
  freshness: ProviderMetadataFreshness;
  provenance: ProviderMetadataProvenance | null;
  updatedAt: string | null;
  lastAttemptedAt: string | null;
  refreshing: boolean;
}

export interface ProviderMetadataState {
  models: ProviderMetadataFieldState;
  rateLimits: ProviderMetadataFieldState;
}

/**
 * Sanitized capability evidence for the exact provider installation currently
 * selected by the runtime. Digests are safe contract identities; executable
 * paths, installation digests, tokens, and probe payloads stay server-only.
 */
export interface ProviderCapabilityContractView {
  schemaVersion: 1;
  harnessId: ContinuationIdentity["harnessId"];
  manifestDigest: string;
  installationVerified: boolean;
  installedVersion: string | null;
  currentlyAvailableCount: number;
  declaredCapabilityCount: number;
  hostToolBridgeAvailable: boolean;
  capabilities?: Array<{
    id: string;
    state: "available" | "installation-unverified" | "configuration-required"
      | "negotiation-required" | "unsupported";
  }>;
}

export interface ProviderUpdateRequirement {
  installedVersion: string;
  minimumVersion: string;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  command: string;
  available: boolean;
  version: string | null;
  /** Resolved provider executable selected after discovery. */
  executable?: string | null;
  installState: ProviderInstallState;
  authState: ProviderAuthState;
  accountKind?: import("../provider").ProviderAccountKind;
  canRun: boolean;
  updateRequired?: ProviderUpdateRequirement;
  statusMessage: string | null;
  models: ProviderModel[];
  rateLimits: ProviderRateLimit[];
  metadataState: ProviderMetadataState;
  /** Capability truth bound to the current executable/version when verified. */
  capabilityContract?: ProviderCapabilityContractView;
  /** Present after the runtime has checked this exact installed CLI. */
  maintenance?: ProviderMaintenanceStatus;
  /** Truthful runtime support for host-owned top-level chat lifecycle tools. */
  agentThreadManagement?: {
    state: "supported" | "unavailable";
    detail: string;
  };
}

export interface AppSettings {
  attachmentStorageGiB: import("../attachment-storage").AttachmentStorageGiB;
  autoRemoveOldAttachments: boolean;
  theme: ThemePreference;
  colorTheme: ColorThemeId;
  /** Legacy snapshots fall back to colorTheme for both appearances. */
  lightColorTheme?: ColorThemeId;
  darkColorTheme?: ColorThemeId;
  lightCustomColor?: string | null;
  darkCustomColor?: string | null;
  mutedCustomColors?: boolean;
  compactSidebar: boolean;
  showTimestamps: boolean;
  terminalFontSize: number;
  defaultProvider: ProviderId;
  defaultModel: string;
  defaultAccessMode: AccessMode;
  newThreadMode: "local" | "worktree";
  wrapDiffs: boolean;
  ignoreWhitespace: boolean;
  showThinking: boolean;
  usageDisplayMode: UsageDisplayMode;
  interfaceScale: InterfaceScale;
  responseDensity: ResponseDensity;
  defaultCodeWrap: boolean;
  autoCollapseWorkLog: boolean;
  showChangedFileSummaries: boolean;
  autoScrollToFinalAnswer: boolean;
  projectGrouping: ProjectGroupingMode;
  autoOpenPlan: boolean;
  confirmDestructiveActions: boolean;
  desktopNotifications: boolean;
  notifyOnlyInBackground: boolean;
  quotaWarnings: QuotaWarningSettings;
  compactOnReturn: CompactOnReturnSetting;
  compactBeforeCacheExpires: boolean;
  claudeAutoCompactWindow: number | null;
  codexAutoCompactTokenLimit: number | null;
  delegationAutomaticWakes: boolean;
  /** Local display aliases only; provider authentication remains provider-owned. */
  providerIdentityLabels: ProviderIdentityLabels;
  /** App-local Cmd/Ctrl chords; the primary modifier is never remapped. */
  keybindings: AppKeybindings;
  workingIndicator: WorkingIndicatorSettings;
  completionSound: CompletionSoundSettings;
  defaultReasoningEffort: string;
  defaultInteractionMode: InteractionMode;
  /** Empty uses automatic discovery; otherwise an explicitly validated Codex binary or shim. */
  codexBinaryPath: string;
  /** Public GitHub or GitLab repository URL used to load releases for Discord announcements. */
  discordReleaseRepositoryUrl: string;
  preferredEditor: PreferredEditor;
}

export type AppSettingsUpdate = Omit<Partial<AppSettings>, "workingIndicator" | "completionSound" | "quotaWarnings"> & {
  workingIndicator?: Partial<WorkingIndicatorSettings>;
  completionSound?: Partial<CompletionSoundSettings>;
  quotaWarnings?: Partial<QuotaWarningSettings>;
};

export interface Project {
  workspaceKind?: "scratch";
  /** Optional only for snapshots created before project defaults shipped. */
  preferences?: import("../project-preferences").ProjectPreferences;
  worktreeSetup?: import("../worktree-setup").WorktreeSetupApproval;
  id: string;
  name: string;
  path: string;
  normalizedPath: string;
  repositoryIdentity: string | null;
  repositoryRoot: string | null;
  repositoryRelativePath: string;
  groupingMode: ProjectGroupingMode | null;
  /** Maximum nested Git roots shown for this project during workspace discovery. */
  gitRepositoryLimit: number;
  color: string;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Conversation {
  pullRequestFollow?: import("../pull-request-follow").PullRequestFollow;
  id: string;
  projectId: string;
  title: string;
  providerId: ProviderId;
  /** Canonical harness/backend/model configuration for the next turn. */
  modelSelection: ModelSelection;
  continuationIdentity: ContinuationIdentity | null;
  /** @deprecated Read-only compatibility projection of modelSelection.modelId. */
  model: string;
  reasoningEffort: string;
  interactionMode: InteractionMode;
  accessMode: AccessMode;
  status: ThreadStatus;
  attentionKind: ThreadAttentionKind | null;
  branch: string | null;
  worktreePath: string | null;
  worktreeSetup?: import("../worktree-setup").WorktreeSetupStatus;
  providerSessionId: string | null;
  archivedAt: string | null;
  settledAt: string | null;
  completedAt: string | null;
  lastViewedAt: string | null;
  /** Explicit reminder, independent of provider completion or run attention. */
  markedUnreadAt?: string | null;
  /** Optional only for snapshots created before thread organization shipped. */
  pinnedAt?: string | null;
  /** Optional only for snapshots created before thread organization shipped. */
  snoozedUntil?: string | null;
  hasHistory?: boolean;
  parentConversationId?: string | null;
  relationshipToParent?: "subagent" | null;
  group?: ConversationGroupMembership | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Lightweight navigation metadata. Shells are safe to keep for every
 * conversation because they never contain transcript, reasoning, plan, or
 * artifact payloads.
 */
export interface ConversationDelegatedFrom {
  parentConversationId: string;
}

export type ConversationShell = Conversation & {
  latestTurn: ConversationLatestTurnSummary | null;
  pendingApproval: boolean;
  pendingInput: boolean;
  pendingUserInput?: boolean;
  compaction?: ConversationCompactionState;
  delegatedFrom?: ConversationDelegatedFrom | null;
};

export interface WorkspaceRun {
  id: string;
  kind: "agent" | "check" | "service" | "source-control";
  projectId: string;
  conversationId: string | null;
  /** Stable package-script identity for safely validated retry/rerun actions. */
  actionId: string | null;
  label: string;
  detail: string | null;
  status: "running" | "waiting" | "succeeded" | "failed" | "cancelled";
  /** Durable user disposition; independent from the run lifecycle and thread settlement. */
  attentionState: AttentionState;
  /** Ephemeral runtime capability. False after a restart or when no owned process exists. */
  canStop: boolean;
  port: number | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface RuntimeSyncCursor {
  runtimeGeneration: string;
  latestSequence: number;
}

export type ArchivedConversationRef = Pick<Conversation, "id" | "projectId" | "title" | "providerId"> & {
  archivedAt: string;
  relationshipToParent?: "subagent";
};

export interface ArchivedDelegatedChild {
  id: string;
  projectId: string;
  title: string;
  providerId: ProviderId;
  modelLabel: string | null;
  createdAt: string;
  archivedAt: string;
  delegatedFrom: ConversationDelegatedFrom;
  latestTurn: { status: AgentTurnStatus; startedAt: string | null; completedAt: string | null } | null;
  referenced?: true;
}

export interface AppSnapshot {
  projects: Project[];
  conversations: ConversationShell[];
  archivedConversationRefs?: ArchivedConversationRef[];
  archivedDelegatedChildren?: ArchivedDelegatedChild[];
  archivedConversationCount?: number;
  runs: WorkspaceRun[];
  providers: ProviderInfo[];
  /**
   * Bounded active provider updates used to restore progress and cancellation
   * after a full renderer synchronization. Historical operations remain
   * event-driven and are intentionally excluded.
   */
  maintenanceOperations?: ProviderMaintenanceOperation[];
  /** Safe backend configuration only; credential values and references are forbidden. */
  backendProfiles?: ModelBackendProfileView[];
  backendDefaults?: ModelBackendDefault[];
  /** Automatic full-database backup status; absent from legacy fixtures. */
  databaseBackup?: DatabaseBackupStatus;
  settings: AppSettings;
  /** Present on authoritative snapshots; optional only for legacy fixtures. */
  promptPresets?: PromptPreset[];
  customAgents?: import("../custom-agents").CustomAgent[];
  projectProfiles?: import("../project-profiles").ProjectProfile[];
  todos?: Todo[];
  library?: LibrarySnapshot;
  watchers?: WatcherLinkView[];
  activeProjectId: string | null;
  activeConversationId: string | null;
  /** Present on authoritative runtime snapshots; optional for legacy fixtures. */
  sync?: RuntimeSyncCursor;
  /** Sanitized, bounded lifecycle evidence for UI status and support reports. */
  lifecycleDiagnostics?: RuntimeLifecycleDiagnosticSnapshot;
}

export interface DatabaseBackupStatus {
  lastValidatedAt: string | null;
}

export const defaultSettings: AppSettings = {
  attachmentStorageGiB: 16,
  autoRemoveOldAttachments: false,
  theme: "system",
  colorTheme: "inertia",
  mutedCustomColors: false,
  compactSidebar: false,
  showTimestamps: true,
  terminalFontSize: 13,
  defaultProvider: "codex",
  defaultModel: "",
  defaultAccessMode: "supervised",
  newThreadMode: "local",
  wrapDiffs: true,
  ignoreWhitespace: false,
  showThinking: true,
  usageDisplayMode: "compact",
  interfaceScale: "default",
  responseDensity: "default",
  defaultCodeWrap: false,
  autoCollapseWorkLog: true,
  showChangedFileSummaries: true,
  autoScrollToFinalAnswer: true,
  projectGrouping: "separate",
  autoOpenPlan: false,
  confirmDestructiveActions: true,
  desktopNotifications: true,
  notifyOnlyInBackground: false,
  quotaWarnings: { ...DEFAULT_QUOTA_WARNINGS },
  compactOnReturn: DEFAULT_COMPACT_ON_RETURN,
  compactBeforeCacheExpires: DEFAULT_COMPACT_BEFORE_CACHE_EXPIRES,
  claudeAutoCompactWindow: DEFAULT_CLAUDE_AUTO_COMPACT_WINDOW,
  codexAutoCompactTokenLimit: DEFAULT_CODEX_AUTO_COMPACT_LIMIT,
  delegationAutomaticWakes: true,
  providerIdentityLabels: {},
  keybindings: DEFAULT_APP_KEYBINDINGS,
  workingIndicator: { ...DEFAULT_WORKING_INDICATOR },
  completionSound: { ...DEFAULT_COMPLETION_SOUND, library: [] },
  defaultReasoningEffort: "",
  defaultInteractionMode: "build",
  codexBinaryPath: "",
  discordReleaseRepositoryUrl: "",
  preferredEditor: DEFAULT_PREFERRED_EDITOR,
};
