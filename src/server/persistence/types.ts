import type {
  AccessMode,
  AgentActivity,
  AgentGoal,
  AgentPlan,
  AgentReasoning,
  AgentRunStateSnapshot,
  AgentTurn,
  AgentTurnAssociation,
  AgentTurnStatus,
  AgentTurnTerminalStatus,
  AgentTurnUsageSnapshot,
  AppSnapshot,
  ChatAttachment,
  ChatMessage,
  CheckpointSummary,
  ContinuationIdentity,
  Conversation,
  DiffReviewNote,
  DiffReviewState,
  DiffReviewSummary,
  InteractionMode,
  ModelSelection,
  ProviderId,
  SubagentModelSource,
  SubagentTaskEffort,
  SubagentTaskKind,
  SubagentTaskStep,
  SubagentTaskUsage,
  SubagentTrace,
  SubagentTraceStatus,
  ThreadUsageSnapshot,
  TurnGitArtifact,
  TurnGitArtifactAbsenceReason,
  TurnGitArtifactCompleteness,
  TurnGitArtifactFile,
  TurnGitArtifactStatus,
  TurnGitPatchState,
} from "../../shared/contracts";
import type {
  PersistedModelBackendProfile,
} from "../../shared/backend-profile-settings";
import type {
  BackendCompatibilityProbeResult,
  BackendProbeAdmissionHighWater,
} from "../../shared/backend-probe";
import type { ContinuationReasonCode, TurnSessionRecovery } from "../../shared/continuation-policy";
import type { PersistedTurnExecutionContext } from "../runtime/turns/request-context";
import type { DuoComparisonBrief } from "../../shared/duo-comparison-brief";
import type { ConversationContextDelivery } from "./conversation-context-transport";
import type { WorktreeFilesystemReceipt } from "../worktree-filesystem-identity";
import type { WatcherNoteAttribution } from "../../shared/watcher";

export interface NewConversationOptions {
  /** Privileged preallocation used by atomic multi-conversation workflows. */
  id?: string;
  providerId?: ProviderId;
  modelSelection?: ModelSelection;
  model?: string;
  reasoningEffort?: string;
  interactionMode?: InteractionMode;
  accessMode?: AccessMode;
  activate?: boolean;
  branch?: string | null;
  worktreePath?: string | null;
  lineage?: {
    parentConversationId: string;
    relationshipToParent: "subagent";
  };
}

interface ConversationWorktreeOwnershipBase {
  conversationId: string;
  path: string;
  branch: string | null;
}

export type StoredConversationWorktreeOwnership =
  | ConversationWorktreeOwnershipBase & {
      ownsWorktree: false;
      creationState: "external";
      ownershipToken: null;
      worktreeId: null;
      repositoryIdentity: null;
      filesystemReceipt: null;
      branchHead: null;
    }
  | ConversationWorktreeOwnershipBase & {
      ownsWorktree: true;
      creationState: "creating";
      branch: string;
      ownershipToken: string;
      worktreeId: null;
      repositoryIdentity: null;
      filesystemReceipt: null;
      branchHead: null;
    }
  | ConversationWorktreeOwnershipBase & {
      ownsWorktree: true;
      creationState: "created";
      branch: string;
      ownershipToken: string;
      worktreeId: string;
      repositoryIdentity: string;
      filesystemReceipt: WorktreeFilesystemReceipt;
      branchHead: string;
    };

export interface CreateAgentTurnInput {
  id?: string;
  conversationId: string;
  runId: string;
  userMessageId: string;
  providerId: ProviderId;
  modelSelection?: ModelSelection;
  continuationIdentity?: ContinuationIdentity;
  continuationReasonCode?: ContinuationReasonCode | null;
  sessionRecovery?: TurnSessionRecovery | null;
  /** Legacy database-boundary fields accepted for V0.0.6 compatibility. */
  harnessId?: string;
  backendProfileId?: string;
  model?: string;
  modelAlias?: string | null;
  reasoningEffort: string;
  interactionMode: InteractionMode;
  accessMode: AccessMode;
  providerSessionBefore?: string | null;
  requestedAt?: string;
  usageAtStart?: AgentTurnUsageSnapshot | null;
  configurationRevision: number;
  association: AgentTurnAssociation;
}

export interface AgentTurnLifecycleUpdate {
  status: AgentTurnStatus;
  /** Exact execution state; omitted only by compatibility callers. */
  runState?: AgentRunStateSnapshot;
  terminalAssistantMessageId?: string | null;
  providerSessionAfter?: string | null;
  terminalReason?: string | null;
  checkpointId?: string | null;
  usageAtCompletion?: AgentTurnUsageSnapshot | null;
  startedAt?: string;
  completedAt?: string;
  updatedAt?: string;
}

export interface BeginAgentTurnInput
  extends Omit<CreateAgentTurnInput, "userMessageId" | "requestedAt"> {
  contextHandoff?: import("../../shared/orchestration-backings").PreparedContextHandoff;
  backingRelocation?: import("../../shared/orchestration-backings").PreparedBackingRelocation;
  /** The checkout preparation resolved; admission refuses if the chat moved since. */
  preparedWorkspaceKey?: string;
  nativeContinuation?: {
    rollbackId: string;
    continuation: import("../../shared/orchestration-history").HistoryCursor["continuation"] & object;
  };
  queuedMessageId?: string;
  /**
   * Start on this persisted follow-up message, which its provider accepted but
   * never read, instead of creating one. It moves only out of the ended,
   * retained turn that still owns it.
   */
  adoptedFollowUp?: { messageId: string };
  limitResetPlanId?: string;
  restartContinuationPlanId?: string;
  content: string;
  privateConnectDeviceId?: string;
  watcherNote?: WatcherNoteAttribution;
  delegatedCompletion?: import("../../shared/orchestration-delegation").DelegatedCompletionAttribution;
  duoComparison?: DuoComparisonBrief;
  customAgentCall?: import("../../shared/custom-agents").CustomAgentCallAttribution;
  attachments?: ChatAttachment[];
  activateConversation?: boolean;
  /**
   * True when this turn was admitted with an explicit pinned `modelSelectionOverride`
   * (e.g. a queued item or cross-provider Resume continuation) whose provider may
   * legitimately differ from the live composer's current provider.
   */
  allowProviderSelectionOverride?: boolean;
  /**
   * Exact stale provider session that must be cleared atomically with this
   * fresh turn. A mismatched persisted session aborts the whole transaction.
   */
  providerSessionInvalidation?: {
    expectedSessionId: string;
  };
  executionContext?: PersistedTurnExecutionContext;
  /** Opaque user-authorized chat context claimed atomically with this message. */
  conversationContextPacketIds?: readonly string[];
  conversationContextDeliveries?: readonly ConversationContextDelivery[];
  contextRequestId?: string;
  requestedAt?: string;
}

export interface CreateMessageOptions {
  privateConnectDeviceId?: string;
  watcherNote?: WatcherNoteAttribution;
  delegatedCompletion?: import("../../shared/orchestration-delegation").DelegatedCompletionAttribution;
  duoComparison?: DuoComparisonBrief;
  customAgentCall?: import("../../shared/custom-agents").CustomAgentCallAttribution;
  compaction?: import("../../shared/context-compaction").ContextCompaction;
  /** Turn-scoped system messages only; written with its html_renders row. */
  htmlRender?: import("../../shared/html-render").HtmlRenderReference;
  secretRequest?: import("../../shared/agent-secrets").SecretRequestReference;
  /** Turn-scoped system messages only; written by the sent-to-user repository. */
  sentToUser?: true;
  activateConversation?: boolean;
  touchConversation?: boolean;
}

export interface AgentTurnSettlementUpdate
  extends Omit<AgentTurnLifecycleUpdate, "status"> {
  status: AgentTurnTerminalStatus;
  /**
   * The provider definitely received nothing for this turn. Settlement then
   * returns the handoff, backing and continuation cursors to their state
   * before dispatch instead of treating the delivery as uncertain, and the
   * turn's restored-history notice is dropped (except for a provider-switch
   * restore, which also marks the route handoff).
   *
   * `prompt-dropped`: the provider took the request but dropped the prompt before keeping it in its native
   * history (T3 `promptDropped`; Cursor SDK), so its output delivered nothing either: the turn settles as not
   * delivered (handoff abandoned, backing restored, nothing credited) on a failed, cancelled or interrupted turn,
   * and its run is marked so that a cancelled one still counts as missed. A rollback cursor the harness applied when
   * it opened the session stays applied.
   */
  providerDelivery?: "not-delivered" | "prompt-dropped";
  /** A failed turn's provider failure code, recorded on its V2 run for the next turn's preparation. */
  providerFailureCode?: import("../../shared/orchestration-v2").OrchestrationRunFailureCode;
  /**
   * Why the provider itself stopped a turn that did not fail (a Codex hook), recorded on its V2 run for the
   * delegated result. Bounded and sanitized provider text.
   */
  providerStopReason?: string;
  /**
   * Accepted follow-ups the provider never read. Their messages never count
   * toward this turn's provider coverage, and settlement queues each one by
   * reference to be sent as its own turn.
   */
  unreadFollowUpMessageIds?: readonly string[];
  /** Controller-owned stored projections belong to the same terminal commit. */
  projection?: {
    workspaceRunCreated: boolean;
    detail: string;
    usageLimited?: true;
    failureKind?: import("../../shared/turn-lifecycle").TurnFailureKind;
  };
}

export interface AgentTurnSettlementResult {
  settled: boolean;
  turn: AgentTurn;
  /** The "Stopped by the provider" activity written with the settlement, when the run records a provider stop reason. */
  providerStopNotice?: AgentActivity;
}

export interface StoredTurnGitArtifact extends TurnGitArtifact {
  beforeRef: string | null;
  afterRef: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RetainedCheckpointRecord {
  id: string;
  conversationId: string;
  projectId: string;
  projectWorkspaceKind: string | null;
  projectRepositoryIdentity: string | null;
  projectPath: string;
  worktreePath: string | null;
  archivedAt: string | null;
  turnId: string | null;
  turnStatus: AgentTurn["status"] | null;
  ref: string;
  label: string;
  turnIndex: number;
  createdAt: string;
}

export interface RetainedArtifactRefRecord {
  turnId: string;
  conversationId: string;
  projectId: string;
  projectWorkspaceKind: string | null;
  projectRepositoryIdentity: string | null;
  projectPath: string;
  worktreePath: string | null;
  archivedAt: string | null;
  turnStatus: AgentTurn["status"];
  beforeCheckpointId: string | null;
  beforeRef: string | null;
  afterRef: string | null;
  status: TurnGitArtifactStatus;
  patchState: TurnGitPatchState;
  createdAt: string;
}

export interface ArtifactRefClearUpdate {
  turnId: string;
  clearBeforeRef?: boolean;
  clearAfterRef?: boolean;
}

export interface CreateTurnGitArtifactInput {
  id?: string;
  turnId: string;
  repositoryIdentity?: string | null;
  worktreeIdentity?: string | null;
  branch?: string | null;
  beforeCheckpointId?: string | null;
  beforeRef?: string | null;
  beforeFingerprint?: string | null;
  status?: TurnGitArtifactStatus;
  completeness?: TurnGitArtifactCompleteness;
  failureReason?: string | null;
  absenceReason?: TurnGitArtifactAbsenceReason | null;
  createdAt?: string;
}

export interface CompleteTurnGitArtifactInput {
  afterRef?: string | null;
  afterFingerprint?: string | null;
  files?: TurnGitArtifactFile[];
  insertions?: number;
  deletions?: number;
  status: TurnGitArtifactStatus;
  completeness: TurnGitArtifactCompleteness;
  patchState?: TurnGitPatchState;
  patchDigest?: string | null;
  capturedAt?: string | null;
  terminalAssistantMessageId?: string | null;
  failureReason?: string | null;
  absenceReason?: TurnGitArtifactAbsenceReason | null;
  updatedAt?: string;
}

export interface RuntimeStoreSnapshot extends Omit<AppSnapshot, "conversations"> {
  conversations: Conversation[];
  agentTurns: AgentTurn[];
  turnGitArtifacts: TurnGitArtifact[];
  messages: ChatMessage[];
  activities: AgentActivity[];
  subagents: SubagentTrace[];
  reasonings: AgentReasoning[];
  usage: ThreadUsageSnapshot[];
  plans: AgentPlan[];
  goals: AgentGoal[];
  checkpoints: CheckpointSummary[];
  reviewSummaries: DiffReviewSummary[];
  reviewStates: DiffReviewState[];
  reviewNotes: DiffReviewNote[];
}

export interface UpsertSubagentTraceInput {
  conversationId: string;
  runId: string;
  turnId: string;
  providerId: ProviderId;
  providerTaskId: string | null;
  providerAgentId: string | null;
  parentProviderAgentId: string | null;
  parentProviderToolUseId: string | null;
  providerToolUseId: string | null;
  providerRole: string | null;
  providerName: string | null;
  customAgentId?: string | null;
  providerStatus?: string | null;
  status: SubagentTraceStatus;
  isLive: boolean;
  revived?: boolean;
  description: string | null;
  progress: string | null;
  result: string | null;
  model?: string | null;
  activity?: string | null;
  usage?: SubagentTaskUsage | null;
  toolUseCount?: number | null;
  durationMs?: number | null;
  modelSource?: SubagentModelSource | null;
  taskKind?: SubagentTaskKind | null;
  background?: boolean | null;
  command?: string | null;
  effort?: SubagentTaskEffort | null;
  activityId?: string | null;
  steps?: readonly SubagentTaskStep[] | null;
  sequence: number;
  updatedAt?: string;
}

export interface UpsertSubagentTraceResult {
  trace: SubagentTrace;
  changed: boolean;
}

export interface StoredModelBackendProfile {
  profile: PersistedModelBackendProfile;
  probeResults: readonly BackendCompatibilityProbeResult[];
  probeAdmissionHighWater: readonly BackendProbeAdmissionHighWater[];
  latestProbe: BackendCompatibilityProbeResult | null;
  probeRenewalRequestedAt?: string | null;
  probeKeyCheck?: BackendKeyCheck | null;
}

export interface BackendKeyCheck {
  credentialGeneration: string | null;
  checkedAt: string;
}
