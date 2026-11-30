export const MAX_CONVERSATION_CONTEXT_PACKETS_PER_TURN = 3;
export const MAX_CONVERSATION_CONTEXT_MESSAGES = 2000;
export const MAX_CONVERSATION_CONTEXT_EXCERPT_BYTES = 32 * 1024;
export const MAX_CONVERSATION_CONTEXT_UPDATE_EXCERPT_BYTES = 8 * 1024;
export const MAX_CONVERSATION_CONTEXT_TOTAL_BYTES = 256 * 1024;
export const MAX_CONVERSATION_CONTEXT_EXCERPTS_JSON_BYTES = 640 * 1024;
export const MAX_CONVERSATION_CONTEXT_NOTE_BYTES = 1024;
export const MAX_CONVERSATION_CONTEXT_SOURCE_MESSAGES = 2000;
export const MAX_CONVERSATION_CONTEXT_BLOCK_BYTES = 64 * 1024;
export const MAX_CONVERSATION_CONTEXT_BLOCKS_PER_PACKET = 3;
export const MAX_CONVERSATION_CONTEXT_TURN_BYTES =
  MAX_CONVERSATION_CONTEXT_BLOCK_BYTES * MAX_CONVERSATION_CONTEXT_BLOCKS_PER_PACKET;
export const MAX_CONVERSATION_CONTEXT_ATTACHMENTS_PER_MESSAGE = 8;
export const MAX_CONVERSATION_CONTEXT_SUPPLEMENT_BYTES = 8 * 1024;
export const MAX_CONVERSATION_CONTEXT_SUPPLEMENT_COMMANDS = 64;
export const MAX_CONVERSATION_CONTEXT_SUPPLEMENT_CHECKPOINTS = 64;
export const MAX_CONVERSATION_CONTEXT_SUPPLEMENT_HANDOFFS = 64;
export const MAX_CONVERSATION_CONTEXT_SUPPLEMENT_LABEL_LENGTH = 200;

export type ConversationContextWorkspaceRelation =
  | "same-workspace"
  | "different-workspace";

/** Media stays in its own chat; a packet carries only its durable identity. */
export interface ConversationContextAttachmentReference {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

export type UnfinishedTurnState = "failed" | "cancelled" | "running";

export interface ConversationContextExcerpt {
  sourceMessageId: string;
  sourceTurnId: string | null;
  role: "user" | "assistant";
  content: string;
  truncated: boolean;
  createdAt: string;
  attachments?: ConversationContextAttachmentReference[];
  agent?: string;
  turn?: UnfinishedTurnState;
}

export interface ConversationContextCheckpoint {
  turnId: string;
  fileCount: number;
  truncated: boolean;
}

export interface ConversationContextHandoff {
  turnId: string;
  itemCount: number;
  providerId: string;
  modelId: string;
  session: "new" | "resumed";
}

export interface ConversationContextSupplement {
  files?: string[];
  omittedFiles?: number;
  commands?: string[];
  omittedCommands?: number;
  checkpoints?: ConversationContextCheckpoint[];
  omittedCheckpoints?: number;
  handoffs?: ConversationContextHandoff[];
  omittedHandoffs?: number;
  moved?: string;
}

export interface ConversationContextPacketSummary {
  id: string;
  sourceConversationId: string;
  targetConversationId: string;
  sourceProjectId: string;
  targetProjectId: string;
  sourceConversationTitle: string;
  sourceProjectName: string;
  sourceWorkspaceLabel: string;
  targetWorkspaceLabel: string;
  workspaceRelation: ConversationContextWorkspaceRelation;
  note: string | null;
  messageCount: number;
  characterCount: number;
  droppedMessageCount: number;
  createdAt: string;
  consumedMessageId: string | null;
  consumedAt: string | null;
  sourceState: "available" | "deleted";
}

export interface ConversationContextOmissions {
  earlierMessages: number;
  intermediateAgentUpdates: number;
  gapIndex: number;
}

export interface ConversationContextPacket
  extends ConversationContextPacketSummary {
  excerpts: ConversationContextExcerpt[];
  omissions?: ConversationContextOmissions;
  supplement?: ConversationContextSupplement;
}

export interface ConversationContextSourceTranscript {
  conversationId: string;
  projectId: string;
  conversationTitle: string;
  projectName: string;
  workspaceLabel: string;
  targetConversationId: string;
  targetProjectId: string;
  targetWorkspaceLabel: string;
  workspaceRelation: ConversationContextWorkspaceRelation;
  messages: ConversationContextExcerpt[];
}

/**
 * How a turn may read a chat: its own chat, a chat the user referenced in the
 * turn's message, a chat the user shared through the chooser in this turn, the
 * chat a watcher watches, or a chat this chat directly manages (created with
 * the user's approval).
 */
export type AgentContextReadAccess = "own" | "referenced" | "approved" | "watched" | "managed" | "project";

/** What an agent read from one chat during one turn, through the context tool. */
export interface AgentContextReadSummary {
  targetMessageId: string;
  targetTurnId: string;
  sourceConversationId: string;
  sourceConversationTitle: string;
  sourceState: "available" | "deleted";
  access: AgentContextReadAccess;
  listedTurns: boolean;
  turnIds: string[];
  firstReadAt: string;
  lastReadAt: string;
}

export interface AgentConversationContextRequestedSource {
  conversationId: string;
  conversationTitle: string;
  projectName: string;
  workspaceLabel: string;
  targetWorkspaceLabel: string;
  workspaceRelation: ConversationContextWorkspaceRelation;
}

/** Renderer-safe prompt for a host-owned, user-selected context disclosure. */
export interface AgentConversationContextRequest {
  requestId: string;
  targetConversationId: string;
  targetTurnId: string;
  requestedSourceConversationId: string | null;
  requestedSource?: AgentConversationContextRequestedSource;
  createdAt: string;
  expiresAt: string;
}

/**
 * Privileged materialization carried only after opaque packet IDs have been
 * checked against the destination conversation. Renderers never author this
 * object directly. One packet may span several ordered blocks.
 */
export interface MaterializedConversationContext {
  packetId: string;
  label: string;
  content: string;
  blockIndex: number;
  blockCount: number;
  structured?: true;
}

export function conversationWorkspaceLabel(
  conversation: { branch: string | null; worktreePath: string | null },
): string {
  if (conversation.worktreePath) {
    return conversation.branch
      ? `Isolated worktree · ${conversation.branch}`
      : "Isolated worktree";
  }
  return conversation.branch
    ? `Project checkout · ${conversation.branch}`
    : "Project checkout";
}

export function isOwnConversationContext(
  packet: Pick<ConversationContextPacketSummary, "sourceConversationId" | "targetConversationId">,
): boolean {
  return packet.sourceConversationId === packet.targetConversationId;
}
