import type { LimitResetCommandRunner } from "./limitResetClient";
import type {
  AgentSkillSummary,
  AgentWorkflowSkillsCapability,
  AgentTurn,
  AgentConversationContextRequest,
  ChatAttachment,
  Conversation,
  ConversationCompactAndSendResult,
  ConversationContextPacketSummary,
  ConversationLatestTurnSummary,
  MessageSendAcceptance,
  ModelBackendProfileView,
  Project,
  ProjectAction,
  ProviderId,
  ProviderInfo,
  PromptPreset,
  ThreadUsageSnapshot,
  TurnRequestContext,
  UsageDisplayMode,
  WorkspaceEntry,
} from "@shared/contracts";
import type { CustomAgent } from "@shared/custom-agents";
import type { QueueCommandRunner } from "./runtimeQueueClient";
import type { CompactOnReturnSetting, ConversationCompactionState } from "@shared/compact-on-return";
import type { ProviderIdentityLabels } from "@shared/provider-identities";
import type { AttachmentPickerMode } from "@shared/desktop";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import type { ComposerAttachmentImportLease } from "../../utils/composerAttachments";
import type { ChatGoalControlProps } from "../ChatGoalControl";
import type { ComposerQuestion } from "./useComposerQuestion";
import type { ProviderTerminalResumeOption } from "../providerResumeOptions";
import type {
  ConversationContextCommandRunner,
  ConversationContextSourceOption,
} from "../conversation-context/types";

export interface ComposerProps {
  conversation: Conversation & { compaction?: ConversationCompactionState };
  question?: ComposerQuestion | null;
  checkoutBranch?: string | null;
  showCheckoutContext?: boolean;
  scratchWorkspace?: boolean;
  newChatProjectPicker?: NewChatProjectPicker;
  newChatCheckout?: boolean;
  timelineQueueHost?: HTMLElement | null;
  providers: ProviderInfo[];
  actions: ProjectAction[];
  disabled: boolean;
  sending: boolean;
  running: boolean;
  backendProfiles?: ModelBackendProfileView[];
  latestTurn?: AgentTurn | null;
  promptHistory?: readonly ComposerPromptHistoryEntry[];
  latestTurnSummary?: ConversationLatestTurnSummary | null;
  queuedTurnAuthoritative?: boolean;
  mentionResults: WorkspaceEntry[];
  usage: ThreadUsageSnapshot | null;
  usageDisplayMode: UsageDisplayMode;
  skills: AgentSkillSummary[];
  skillsCapability: AgentWorkflowSkillsCapability | null;
  skillsLoading: boolean;
  skillsError: string | null;
  promptPresetsEnabled?: boolean;
  promptStashEnabled?: boolean;
  conversationContextHandoffEnabled?: boolean;
  agentContextRequestEnabled?: boolean;
  promptContext?: string | null;
  contextSources?: readonly ConversationContextSourceOption[];
  contextPackets?: readonly ConversationContextPacketSummary[];
  hasVisibleHistory?: boolean;
  agentContextRequest?: AgentConversationContextRequest | null;
  onConversationContextCommand?: ConversationContextCommandRunner;
  onQueueCommand?: QueueCommandRunner;
  onLimitResetCommand?: LimitResetCommandRunner;
  previewContextUrl?: string | null;
  providerIdentityLabels?: ProviderIdentityLabels;
  goal?: ChatGoalControlProps | null;
  onSend: (
    message: string,
    attachments: ChatAttachment[],
    context?: TurnRequestContext,
  ) => Promise<MessageSendAcceptance | null | void>;
  onCompact?: (instruction?: string) => Promise<{
    message: string;
    instructionForwarded: boolean;
  }>;
  compaction?: ConversationCompactionState | null;
  compactOnReturnSetting?: CompactOnReturnSetting;
  onCompactAndSend?: (
    message: string,
    attachments: ChatAttachment[],
    context?: TurnRequestContext,
  ) => Promise<ConversationCompactAndSendResult>;
  onListSkills: (forceReload?: boolean) => Promise<void>;
  onListProviderCommands?: import("../../hooks/useAgentWorkflows").ProviderCommandsLoader;
  promptPresets?: readonly PromptPreset[];
  onPromptPresetCommand?: PromptPresetCommandRunner;
  customAgents?: readonly CustomAgent[];
  onOpenCustomAgentSettings?: () => void;
  onUpdateConversation: (
    update: Partial<Pick<
      Conversation,
      | "providerId"
      | "modelSelection"
      | "model"
      | "reasoningEffort"
      | "interactionMode"
      | "accessMode"
    >>,
  ) => Promise<void>;
  onChooseAttachments: (
    mode?: AttachmentPickerMode,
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
  onUsageDisplayModeChange: (mode: UsageDisplayMode) => void;
  onOpenResume: () => void;
  resumeOptions?: readonly ProviderTerminalResumeOption[];
  onResumeConversation?: (conversationId: string) => void;
  onStop: () => Promise<void>;
  onClearPromptContext?: () => void;
}

export interface ComposerPromptHistoryEntry {
  id: string;
  content: string;
}

export interface NewChatProjectPicker {
  projects: readonly Project[];
  selectedProject: Project;
  disabled: boolean;
  onChange: (project: Project | null) => void;
}

export interface ComposerQueuedPrompt {
  id: string;
  content: string;
  createdAt: string;
  attachments: ChatAttachment[];
  /**
   * Set when a send was dispatched but its outcome never arrived (the socket
   * dropped or the window reloaded mid-request). The runtime may already hold
   * that turn, so only an explicit "Send now" retries it.
   */
  dispatchedAt?: string;
}

export type PromptPresetCommand = Extract<
  CommandWithoutId,
  { type: `prompt-preset.${string}` }
>;
export type PromptPresetCommandRunner = (
  key: PromptPresetCommand["type"],
  command: PromptPresetCommand,
) => Promise<unknown>;

export type ComposerMenu =
  | "reasoning"
  | "speed"
  | "mode"
  | "access"
  | "erp"
  | "action"
  | "skills"
  | "presets"
  | "stash"
  | "more";
export type MoreSection = "actions" | "reasoning" | "speed";
