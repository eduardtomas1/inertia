import type { LimitResetResult } from "../limit-reset";
import type { UpdatesRunResult } from "../updates";
import type { BackgroundTasksResult } from "../background-tasks";
import type { ArchivedConversationsPage } from "../archived-conversations";
import type { ActivityDetailPatch, ActivityDetailReadResult } from "../activity-detail";
import type { UsageLimitsSnapshot, UsageResetConfirmation, UsageResetOutcome } from "../provider-usage-limits";
import type { CliConversationPreview, CliConversationScan } from "../cli-conversations";
import type { MessageQueueResult } from "../queued-messages";
import type {
  WatcherDelivery,
  WatcherFeedItem,
  WatcherLinkView,
  WatcherLivePhase,
  WatcherUsage,
} from "../watcher";
import type {
  AgentGoal,
  AgentWorkflowState,
  AgentSkillSummary,
  ProviderSlashCommand,
} from "./agent-workflows";
import type {
  BackendProfileModelsResult,
  BackendProfileProbeResult,
  ModelBackendDefault,
  ModelBackendProfileDetail,
} from "../backend-profile-settings";
import type {
  ProviderMaintenanceOperation,
  ProviderMaintenanceStatus,
} from "../provider-maintenance";
import type { ProviderTerminalResumeDescriptor } from "../provider-terminal-resume";
import type {
  AgentActivity,
  AgentApprovalRequest,
  AgentInputRequest,
  AgentPlan,
  ChatMessage,
  ConversationCompactAndSendResult,
  ConversationCompactionResult,
  MessageSendAcceptance,
  SubagentTrace,
  ThreadUsageSnapshot,
} from "./agent";
import type {
  AppSnapshot,
  ConversationShell,
  RuntimeSyncCursor,
  WorkspaceRun,
} from "./app";
import type { ConversationDetailResult } from "./conversation-detail";
import type { MessageSearchResult, MessageSearchTarget } from "../message-search";
import type { TerminalPathResolveResult } from "./terminal-links";
import type {
  DuoPendingResult,
  DuoPreparedResult,
  DuoStatusResult,
} from "./duo";
import type {
  DiffReversalOperation,
  DiffReversalPlan,
  DiffReviewSummary,
  DiffSelectionReviewAnswer,
  GitDiffSnapshot,
  GitPreMergeConfidence,
  GitStatusSnapshot,
  TurnGitDiffSnapshot,
  WorkspaceGitDiffSnapshot,
  WorkspaceGitSnapshot,
} from "./git";
import type { GitBlamePage, GitCommitDetail, GitLogPage } from "./git-history";
import type {
  GitBranchInfo,
  ProjectAction,
  WorkspaceContentSearchPage,
  WorkspaceEntriesPage,
  WorkspaceFilePreview,
} from "./workspace";
import type { Todo } from "../todos";
import type { ScheduledTask, ScheduledTaskRun, ScheduledTaskSummary } from "../scheduled-tasks";
import type { LibraryCategory, LibraryPage, LibrarySnapshot, SavedAnswer } from "../library";
import type { UsageDashboard } from "./usage-dashboard";
import type { DailyWorkDashboard } from "./daily-work";
import type {
  ConversationContextPacket,
  ConversationContextSourceTranscript,
} from "../conversation-context";

export const PROTOCOL_VERSION = 1 as const;

export type RuntimeEventScope =
  | { kind: "shell" }
  | { kind: "conversation-detail"; conversationId: string };

/**
 * Renderer-safe authoritative mutations. The runtime transports these inside
 * `runtime.event` frames so reconnect replay and live delivery share the same
 * sequence semantics. They remain valid listener events after the connection
 * layer unwraps a frame.
 */
export type RuntimeMutationEvent =
  | { type: "snapshot.updated"; snapshot: AppSnapshot }
  | {
      type: "conversation.shell.updated";
      conversation: ConversationShell;
      runs: WorkspaceRun[];
    }
  | {
      type: "workspace.git.invalidated";
      requestId: string;
      projectId: string;
      conversationId: string | null;
    }
  | { type: "conversation.detail.invalidated"; conversationId: string }
  | { type: "conversation.queue.changed"; conversationId: string; revision: number }
  | { type: "todos.updated"; todos: Todo[] }
  | { type: "scheduled-tasks.changed"; projectId?: string }
  | { type: "library.updated"; library: LibrarySnapshot }
  | { type: "conversation.message.persisted"; message: ChatMessage }
  | { type: "provider.maintenance.updated"; providers: ProviderMaintenanceStatus[] }
  | { type: "provider.maintenance.operation"; operation: ProviderMaintenanceOperation }
  | { type: "agent.started"; conversationId: string; runId: string; turnId: string }
  /** `replace`: `text` is the open assistant segment's whole text and replaces what streamed in it. */
  | { type: "agent.text"; conversationId: string; runId: string; turnId: string; text: string; replace?: true }
  | {
      type: "agent.text.replaced";
      conversationId: string;
      runId: string;
      turnId: string;
      /** Exact durable assistant projection after an authoritative correction. */
      message: ChatMessage | null;
      after?: string;
    }
  /** `replace` on reasoning: `text` is the turn's whole reasoning so far and replaces what streamed. */
  | { type: "agent.reasoning"; conversationId: string; runId: string; turnId: string; text: string; replace?: true }
  | { type: "agent.commentary.persisted"; message: ChatMessage }
  | { type: "agent.usage"; usage: ThreadUsageSnapshot }
  | { type: "agent.activity"; activity: AgentActivity; detailPatch?: ActivityDetailPatch }
  | { type: "agent.subagent.updated"; trace: SubagentTrace }
  | { type: "agent.approval.requested"; request: AgentApprovalRequest }
  | { type: "agent.approval.resolved"; conversationId: string; runId: string; turnId: string; requestId: string; decision: "approve" | "deny" | "cancel" | "cancelled" }
  | { type: "agent.input.requested"; request: AgentInputRequest }
  | { type: "agent.input.resolved"; conversationId: string; runId: string; turnId: string; requestId: string }
  | { type: "agent.plan.updated"; plan: AgentPlan }
  | { type: "agent.goal.updated"; goal: AgentGoal }
  | { type: "watcher.link.updated"; link: WatcherLinkView }
  | { type: "watcher.link.removed"; linkId: string; watcherConversationId?: string; watchedConversationId?: string | null }
  | {
      type: "watcher.live";
      linkId: string;
      watcherConversationId: string;
      turnId: string;
      phase: WatcherLivePhase;
      label: string | null;
      at: string;
    }
  | {
      type: "agent.goal.cleared";
      conversationId: string;
      source: AgentGoal["source"];
    }
  | {
      type: "agent.completed";
      conversationId: string;
      runId: string;
      turnId: string;
      status: "completed" | "cancelled";
      terminalReason: string;
      /** Exact durable final-answer identity, if this turn owns one. */
      terminalAssistantMessageId?: string | null;
      /** Exact durable final answer, projected atomically with terminal state. */
      terminalAssistantMessage?: ChatMessage | null;
    }
  | {
      type: "agent.failed";
      conversationId: string;
      runId: string;
      turnId: string;
      status: "failed" | "interrupted";
      terminalReason: string;
      message: string;
      /** Exact durable final-answer identity, if this turn owns one. */
      terminalAssistantMessageId?: string | null;
      /** Exact durable final answer, projected atomically with terminal state. */
      terminalAssistantMessage?: ChatMessage | null;
    };

export type RuntimeSequencedFrame =
  | {
      type: "runtime.event";
      sync: RuntimeSyncCursor;
      scope: RuntimeEventScope;
      event: RuntimeMutationEvent;
    }
  | {
      /** Advances a filtered subscription without exposing another detail. */
      type: "runtime.cursor";
      sync: RuntimeSyncCursor;
    };

export type ServerEvent =
  | import("../cursor-sdk-auth").CursorSdkLoginEvent
  | { type: "conversation.message.focus"; target: MessageSearchTarget; citation?: import("../assistant-citations").AssistantCitation }
  | {
      type: "server.welcome";
      protocolVersion: typeof PROTOCOL_VERSION;
      snapshot: AppSnapshot;
      sync?: RuntimeSyncCursor;
    }
  | {
      type: "runtime.resumed";
      protocolVersion: typeof PROTOCOL_VERSION;
      sync: RuntimeSyncCursor;
    }
  | RuntimeSequencedFrame
  | { type: "runtime.sync.completed"; sync: RuntimeSyncCursor }
  | { type: "request.ok"; requestId: string }
  | { type: "request.error"; requestId: string; message: string; diagnosticId?: string; delivery?: "ambiguous" }
  | {
      type: "request.result";
      requestId: string;
      result:
        | import("../cursor-sdk-auth").CursorSdkStatusResult
        | import("../cursor-sdk-auth").CursorSdkModelsResult
        | { kind: "attachment.storage"; storage: import("../attachment-storage").AttachmentStorageStatus; removed?: { records: number; bytes: number } }
        | { kind: "database.storage"; storage: import("../database-storage").DatabaseStorageStatus; compaction?: import("../database-storage").DatabaseCompactionSummary }
        | { kind: "support.report"; report: import("../issue-report").IssueReport | null; github?: import("../issue-report").IssueGitHubState }
        | { kind: "git.status"; status: GitStatusSnapshot }
        | { kind: "git.diff"; diff: GitDiffSnapshot }
        | { kind: "git.workspace.status"; status: WorkspaceGitSnapshot }
        | { kind: "git.workspace.diff"; diff: WorkspaceGitDiffSnapshot }
        | { kind: "git.turn.diff"; diff: TurnGitDiffSnapshot }
        | { kind: "git.reversal.plan"; plan: DiffReversalPlan }
        | { kind: "git.reversal"; diff: GitDiffSnapshot; operation: DiffReversalOperation }
        | { kind: "review.selection.answer"; answer: DiffSelectionReviewAnswer }
        | { kind: "review.summary"; summary: DiffReviewSummary }
        | import("../review-teams").ReviewTeamResult
        | { kind: "git.branches"; branches: GitBranchInfo[] }
        | { kind: "git.pr.prepare"; draft: import("../pull-request-draft").PullRequestDraft }
        | { kind: "git.pr.confidence"; confidence: GitPreMergeConfidence }
        | { kind: "git.log"; page: GitLogPage }
        | { kind: "git.commit.show"; commit: GitCommitDetail }
        | { kind: "git.blame"; blame: GitBlamePage }
        | ({ kind: "workspace.entries" } & WorkspaceEntriesPage)
        | ({ kind: "workspace.search.content" } & WorkspaceContentSearchPage)
        | {
            kind: "workspace.file";
            file: WorkspaceFilePreview;
            usedFallback: boolean;
          }
        | { kind: "project.actions"; actions: ProjectAction[] }
        | { kind: "project.created"; projectId: string }
        | { kind: "conversation.created"; conversationId: string; worktreeSetupFailed?: true }
        | import("../conversation-groups").ConversationGroupChangeResult
        | import("../conversation-group-context-schemas").GroupContext
        | import("../conversation-group-context-schemas").GroupContextDraftResult
        | import("../conversation-selection").ConversationSelectionResult
        | import("../orchestration-forks").ForkHistoryResult
        | import("../orchestration-history").ConversationRollbackResult
        | import("../orchestration-merge-back").MergeBackResult
        | import("./client-command/delegation").DelegationTaskResult
        | import("./client-command/delegation").DelegationCancelResult
        | import("./client-command/delegation").DelegationDeliveryResult
        | import("../observed-child-thread").ObservedChildReadResult
        | { kind: "todo.started"; conversationId: string }
        | { kind: "scheduled-tasks.list"; tasks: ScheduledTaskSummary[] }
        | { kind: "scheduled-task"; task: ScheduledTask; recentRuns?: ScheduledTaskRun[] }
        | { kind: "scheduled-task.ran"; task: ScheduledTask; run: ScheduledTaskRun | null; conversationId: string | null }
        | { kind: "library.category"; category: LibraryCategory }
        | { kind: "library.answer"; savedAnswer: SavedAnswer }
        | { kind: "library.pages"; pages: LibraryPage[] }
        | { kind: "conversation.cli.scan"; scan: CliConversationScan }
        | { kind: "conversation.cli.preview"; preview: CliConversationPreview }
        | { kind: "conversation.cli.imported"; conversationId: string }
        | { kind: "conversation.context.source"; source: ConversationContextSourceTranscript }
        | { kind: "conversation.context.packet"; packet: ConversationContextPacket }
        | { kind: "conversation.erp-builds"; state: import("../erp-build-policy-contract").ErpBuildControlState }
        | MessageSendAcceptance
        | MessageQueueResult
        | LimitResetResult
        | UpdatesRunResult
        | BackgroundTasksResult
        | ArchivedConversationsPage
        | ActivityDetailReadResult
        | ConversationCompactionResult
        | ConversationCompactAndSendResult
        | DuoPreparedResult
        | DuoPendingResult
        | DuoStatusResult
        | { kind: "watcher.link"; link: WatcherLinkView }
        | {
            kind: "watcher.feed";
            linkId: string;
            feedRevision: number;
            items: WatcherFeedItem[];
            next: { beforeSequence: number } | null;
            usage?: WatcherUsage;
          }
        | {
            kind: "watcher.delivery";
            linkId: string;
            wakeId: string;
            delivery: WatcherDelivery;
            queue?: MessageQueueResult;
          }
        | { kind: "backend.profile"; profile: ModelBackendProfileDetail; credentialCleared?: true }
        | BackendProfileProbeResult
        | BackendProfileModelsResult
        | { kind: "backend.default"; value: ModelBackendDefault | null }
        | { kind: "provider.maintenance"; providers: ProviderMaintenanceStatus[] }
        | { kind: "provider.maintenance.operation"; operation: ProviderMaintenanceOperation }
        | { kind: "usage.limits"; snapshot: UsageLimitsSnapshot }
        | { kind: "usage.reset.confirmation"; confirmation: UsageResetConfirmation }
        | { kind: "usage.reset.outcome"; outcome: UsageResetOutcome }
        | { kind: "usage.dashboard"; dashboard: UsageDashboard }
        | { kind: "daily.work"; dashboard: DailyWorkDashboard }
        | { kind: "worktree.list"; list: import("../worktrees").WorktreeList }
        | { kind: "worktree.setup.preview"; approval: import("../worktree-setup").WorktreeSetupApproval }
        | { kind: "worktree.action"; outcome: import("../worktrees").WorktreeActionOutcome }
        | { kind: "agent.workflow"; workflow: AgentWorkflowState }
        | {
            kind: "agent.skills";
            conversationId: string;
            skills: AgentSkillSummary[];
            skillDiscovery: AgentWorkflowState["skillDiscovery"];
          }
        | {
            kind: "agent.commands";
            conversationId: string;
            providerId: import("../provider").ProviderId;
            commands: ProviderSlashCommand[];
          }
        | { kind: "git.action"; message: string }
        | { kind: "external.url"; url: string; label: string }
        | ConversationDetailResult
        | MessageSearchResult
        | TerminalPathResolveResult
        | import("./secret-request-results").SecretRequestCommandResult;
    }
  | RuntimeMutationEvent
  | ({
      type: "terminal.created";
      requestId: string;
      terminalId: string;
    } & (
      | {
          providerResume: ProviderTerminalResumeDescriptor;
          providerResumeConversationId: string;
        }
      | {
          providerResume?: undefined;
          providerResumeConversationId?: undefined;
        }
    ))
  | { type: "terminal.output"; terminalId: string; data: string }
  | { type: "terminal.exit"; terminalId: string; exitCode: number };
