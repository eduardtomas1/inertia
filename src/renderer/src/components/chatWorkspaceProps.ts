import type { ReactNode } from "react";
import type {
  AgentActivity,
  AgentSkillSummary,
  AgentWorkflowSkillsCapability,
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentInputRequest,
  AgentPlan,
  AgentReasoning,
  AgentTurn,
  ChatAttachment,
  ConversationCompactAndSendResult,
  ChatMessage,
  CheckpointSummary,
  ConversationLatestTurnSummary,
  Conversation,
  ConversationContextPacketSummary,
  ModelBackendProfileView,
  Project,
  ProjectAction,
  ProviderId,
  ProviderInfo,
  PromptPreset,
  ProviderMaintenanceOperation,
  ProviderMaintenanceStatus,
  ResponseDensity,
  SubagentTrace,
  ThreadUsageSnapshot,
  TurnGitArtifact,
  TurnRequestContext,
  UsageDisplayMode,
  WorkspaceEntry,
} from "@shared/contracts";
import type { CompactOnReturnSetting, ConversationCompactionState } from "@shared/compact-on-return";
import type { WorkspaceMediaPreviewTarget } from "@shared/workspace-media-preview";
import type { ProviderIdentityLabels } from "@shared/provider-identities";
import type { CustomAgent } from "@shared/custom-agents";
import type { WatcherWakeSummary } from "@shared/watcher";
import type { WorkspaceFileLocation } from "../utils/workspaceFileReference";
import type { ComposerAttachmentImportLease } from "../utils/composerAttachments";
import type { StreamingAgentSource } from "../hooks/useStreamingAgentState";
import type { TerminalTurnProjections } from "../utils/terminalTurnProjection";
import type { SecretRequestCommandRunner, SecretRequestMessage } from "../utils/response-timeline/secretRequests";
import type { TranscriptMessageSendAcceptance } from "../utils/transcriptNavigation";
import type { LimitResetCommandRunner } from "./composer/limitResetClient";
import type { QueueCommandRunner } from "./composer/runtimeQueueClient";
import type { ChatGoalControlProps } from "./ChatGoalControl";
import type { WorkspacePanelTab } from "./workspacePanelTypes";
import type { NewChatProjectPicker, PromptPresetCommandRunner } from "./composer/types";
import type { ProviderTerminalResumeOption } from "./providerResumeOptions";
import type { ConversationContextCommandRunner, ConversationContextSourceOption } from "./conversation-context/types";
import type { ForkCommandRunner } from "./orchestration/fork-surface";
import type { OpenDelegatedAgent } from "./orchestration/delegated-agents-contract";
import type { ChatDetailsSource } from "./workspace-header/details/chatDetailsTypes";
import type { OpenNativeAgent } from "./native-agents/native-agents-contract";
import type { DelegationCommandRunner, DelegationSurface } from "./orchestration/delegation-model";

export type ChatWorkspaceProps = {
  embedded?: boolean;
  project: Project | null;
  conversation: Conversation | null;
  newChatProjectPicker?: NewChatProjectPicker;
  checkoutBranch?: string | null;
  showCheckoutContext?: boolean;
  latestTurnSummary: ConversationLatestTurnSummary | null;
  turns: AgentTurn[];
  messages: ChatMessage[];
  activities: AgentActivity[];
  subagents: SubagentTrace[];
  reasonings: AgentReasoning[];
  plans: AgentPlan[];
  checkpoints: CheckpointSummary[];
  turnGitArtifacts: TurnGitArtifact[];
  streaming?: StreamingAgentSource;
  terminalProjections?: TerminalTurnProjections;
  usage: ThreadUsageSnapshot | null;
  skills: AgentSkillSummary[];
  skillsCapability: AgentWorkflowSkillsCapability | null;
  skillsLoading: boolean;
  skillsError: string | null;
  promptPresets?: readonly PromptPreset[];
  promptPresetsEnabled?: boolean;
  customAgents?: readonly CustomAgent[];
  onOpenCustomAgentSettings?: () => void;
  onStopSubagent?: (trace: SubagentTrace) => Promise<void>;
  promptStashEnabled?: boolean;
  conversationContextHandoffEnabled?: boolean;
  agentContextRequestEnabled?: boolean;
  goal?: ChatGoalControlProps | null;
  approvals: AgentApprovalRequest[];
  inputRequests: AgentInputRequest[];
  secretRequest?: SecretRequestMessage | null;
  providers: ProviderInfo[];
  backendProfiles: ModelBackendProfileView[];
  maintenanceStatus: ProviderMaintenanceStatus | null;
  maintenanceOperation: ProviderMaintenanceOperation | null;
  actions: ProjectAction[];
  mentionResults: WorkspaceEntry[];
  showTimestamps: boolean;
  showThinking: boolean;
  usageDisplayMode: UsageDisplayMode;
  responseDensity: ResponseDensity;
  defaultCodeWrap: boolean;
  autoCollapseWorkLog: boolean;
  showChangedFileSummaries: boolean;
  autoScrollToFinalAnswer: boolean;
  promptContext?: string | null;
  contextSources?: readonly ConversationContextSourceOption[];
  contextPackets?: readonly ConversationContextPacketSummary[];
  rolledBackTurnIds?: readonly string[];
  watcherWakes?: readonly WatcherWakeSummary[];
  delegation?: DelegationSurface["delegation"];
  conversations?: DelegationSurface["conversations"];
  onDelegationCommand?: DelegationCommandRunner;
  followedPullRequest?: import("./pull-request-follow/followActions").FollowTarget;
  onOpenConversation?: (conversationId: string) => boolean;
  onConversationContextCommand?: ConversationContextCommandRunner;
  onSecretRequestCommand?: SecretRequestCommandRunner;
  onQueueCommand?: QueueCommandRunner;
  onForkCommand?: ForkCommandRunner;
  onLimitResetCommand?: LimitResetCommandRunner;
  previewContextUrl?: string | null;
  providerIdentityLabels?: ProviderIdentityLabels;
  loading: boolean;
  detailLoading?: boolean;
  history?: { hasOlder: boolean; loading: boolean; error: string | null; loadOlder: () => void;
    online: boolean; omittedTurnIds?: readonly string[] };
  sending: boolean;
  onAddProject: () => void;
  onCreateConversation: () => void;
  onSendMessage: (
    content: string,
    attachments: ChatAttachment[],
    context?: TurnRequestContext,
  ) => Promise<TranscriptMessageSendAcceptance | null>;
  onCompactConversation?: (instruction?: string) => Promise<{
    message: string;
    instructionForwarded: boolean;
  }>;
  compaction?: ConversationCompactionState | null;
  compactOnReturnSetting?: CompactOnReturnSetting;
  onCompactAndSendMessage?: (
    content: string,
    attachments: ChatAttachment[],
    context?: TurnRequestContext,
  ) => Promise<ConversationCompactAndSendResult>;
  onListSkills: (forceReload?: boolean) => Promise<void>;
  onListProviderCommands?: import("../hooks/useAgentWorkflows").ProviderCommandsLoader;
  onPromptPresetCommand?: PromptPresetCommandRunner;
  onRespondToApproval: (request: AgentApprovalRequest, decision: AgentApprovalDecision) => Promise<void>;
  onRespondToInput: (request: AgentInputRequest, answers: Record<string, string[]>) => Promise<void>;
  onUpdateConversation: (update: Partial<Pick<Conversation, "providerId" | "modelSelection" | "model" | "reasoningEffort" | "interactionMode" | "accessMode">>) => Promise<void>;
  onChooseAttachments: (
    mode?: import("@shared/desktop").AttachmentPickerMode,
  ) => Promise<ComposerAttachmentImportLease | null>;
  onImportAttachments: (
    files: File[],
  ) => Promise<ComposerAttachmentImportLease | null>;
  onReleaseAttachment: (id: string) => Promise<void>;
  onRunAction: (action: ProjectAction) => void;
  onMentionQuery: (query: string) => void;
  onConnectProvider: (providerId: ProviderId) => void;
  onRefreshProvider: (providerId: ProviderId) => void;
  onOpenProviderSetup: (providerId: ProviderId) => void;
  onOpenBackendSetup: (profileId: string, panel?: "key" | "models") => void;
  onProbeBackendProfile: (profileId: string, modelIds?: readonly string[]) => Promise<unknown>;
  onRefreshProviderMaintenance: () => Promise<void>;
  onUpdateProvider: () => Promise<void>;
  onCancelProviderUpdate: (operationId: string) => Promise<void>;
  onOpenProviderUpdateInstructions: (url: string) => void;
  onOpenResume: () => void;
  resumeOptions?: readonly ProviderTerminalResumeOption[];
  onResumeConversation?: (conversationId: string) => void;
  onUsageDisplayModeChange: (mode: UsageDisplayMode) => void;
  onStop: () => Promise<void>;
  onOpenSurface?: (surface: WorkspacePanelTab) => void;
  onRevertCheckpoint: (checkpoint: CheckpointSummary) => void;
  onOpenTurnDiff: (turnId: string, path?: string) => void;
  onCompareTurnArtifacts: (earlierTurnId: string, laterTurnId: string) => void;
  onOpenTurnFile: (
    path: string,
    location?: WorkspaceFileLocation,
    literalPath?: boolean,
    headingId?: string,
  ) => void;
  projectBaseRoot?: string;
  onPreviewMedia?: (target: WorkspaceMediaPreviewTarget) => void;
  onClearPromptContext?: () => void;
  onLatestContentVisibilityChange?: (visible: boolean) => void;
  readOnlyBar?: ReactNode;
  statusItems?: ReactNode;
  worktreeSetup?: import("./worktree-setup/SetupRecovery").SetupTarget;
  sidePanel?: boolean;
  delegatedAgentOpener?: { openAgent: OpenDelegatedAgent; openNativeAgent?: OpenNativeAgent | undefined; panelUnavailableReason?: string } | null;
  lineage?: ChatDetailsSource | null;
};
