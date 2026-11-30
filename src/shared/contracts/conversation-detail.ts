import type {
  AgentGoal,
} from "./agent-workflows";
import type {
  AgentActivity,
  AgentPlan,
  AgentReasoning,
  AgentTurn,
  ChatMessage,
  CheckpointSummary,
  SubagentTrace,
  ThreadUsageSnapshot,
} from "./agent";
import type {
  Conversation,
  RuntimeSyncCursor,
} from "./app";
import type {
  DiffReviewNote,
  DiffReviewState,
  DiffReviewSummary,
  TurnGitArtifact,
} from "./git";
import type { AgentContextReadSummary, ConversationContextPacketSummary } from "../conversation-context";
import type { ConversationHistoryPage } from "../conversation-history";
import type { ConversationAttachmentGalleryItem } from "../conversation-attachment-gallery";
import type { WatcherWakeSummary } from "../watcher";
import type { ConversationDelegation } from "../orchestration-delegation";

/**
 * Heavy state for one conversation. This is loaded independently from the
 * app shell so transcript growth does not inflate navigation snapshots.
 */
export interface ConversationDetail {
  history?: ConversationHistoryPage;
  attachmentGallery?: ConversationAttachmentGalleryItem[];
  conversation: Conversation;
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
  /** Present on current local-runtime details; absent from legacy projections. */
  contextPackets?: ConversationContextPacketSummary[];
  /** Chats an agent read through the context tool, per turn; absent from legacy projections. */
  contextReads?: AgentContextReadSummary[];
  watcherWakes?: WatcherWakeSummary[];
  rolledBackTurnIds?: string[];
  rollbackRevision?: number;
  delegation?: ConversationDelegation;
  agentTraces?: SubagentTrace[];
}

export type ConversationDetailResult =
  | { kind: "conversation.detail"; conversationId: string; state: "ready"; detail: ConversationDetail; sync?: RuntimeSyncCursor }
  | { kind: "conversation.detail"; conversationId: string; state: "missing"; sync?: RuntimeSyncCursor }
  | { kind: "conversation.detail"; conversationId: string; state: "deleted"; sync?: RuntimeSyncCursor }
  | { kind: "conversation.detail"; conversationId: string; state: "failed"; message: string; sync?: RuntimeSyncCursor };

export type ConversationDetailViewState =
  | { conversationId: string; state: "loading" }
  | ConversationDetailResult;
