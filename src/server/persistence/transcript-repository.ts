import { readContinuationHistory, type ContinuationHistory } from "./continuation-history";
import type { ContinuationRouteFilter } from "./conversation-context-source";
import { contextBlockPromptBytes, providerHandoffBlockBytes, providerHandoffFilesBlock } from "./provider-handoff-files";
import type { MessageSearchTarget } from "../../shared/message-search";
import { isContextCompaction } from "../../shared/context-compaction";
import { isHtmlRenderReference } from "../../shared/html-render";
import { isSecretRequestReference } from "../../shared/agent-secrets";
import { isSendToUserContent } from "../../shared/send-to-user";
import { isMessageOriginDeviceId } from "../../shared/contracts/chat-message-schema";
import { watcherNoteAttributionSchema, type WatcherNoteAttribution } from "../../shared/watcher";
import { delegatedCompletionAttributionSchema, type DelegatedCompletionAttribution } from "../../shared/orchestration-delegation";
import { DUO_COMPARISON_BRIEF_MAX_BYTES, duoComparisonBriefSchema, type DuoComparisonBrief } from "../../shared/duo-comparison-brief";
import { customAgentCallAttributionSchema, type CustomAgentCallAttribution } from "../../shared/custom-agents";
import { AGENT_TURN_STATUSES, isAgentTurnTerminalStatus } from "../../shared/turn-lifecycle";
import { randomUUID } from "node:crypto";
import { pruneTerminalQueuedMessages } from "./queued-message-repository";
import { pendingMissedRunAttachmentSql } from "../orchestration-v2/missed-run-attachments";

import type {
  ChatAttachment,
  ChatMessage,
} from "../../shared/contracts";
import {
  agentTurnFromRow,
  messageFromRow,
  parseStoredAttachments as parseAttachments,
  rendererSafeAttachments,
  requireTimestamp,
} from "./codecs";
import type { PersistenceContext } from "./context";
import { RecordNotFoundError } from "./errors";
import { AgentSecretRequestRepository } from "./agent-secret-request-repository";
import { cachedStatement } from "./statement-cache";
import type { MessageRow } from "./rows";
import {
  appendMessageContentChunks,
  MESSAGE_PROJECTION_COLUMNS,
  replaceMessageContent,
} from "./stream-text-storage";
import type { CreateMessageOptions } from "./types";
import { listedConversationSql } from "./conversation-lineage";

type TranscriptPersistenceContext = Pick<
  PersistenceContext,
  | "assertAgentTurnIdentity"
  | "database"
  | "requireAgentTurn"
  | "requireConversation"
  | "touchProject"
>;

function projectAttachments(
  rows: ReadonlyArray<Pick<MessageRow, "attachments_json">>,
): ChatAttachment[] {
  return rows.flatMap((row) => rendererSafeAttachments(
    parseAttachments(row.attachments_json),
  ));
}

function validWatcherNote(role: ChatMessage["role"], note: WatcherNoteAttribution): WatcherNoteAttribution {
  const parsed = watcherNoteAttributionSchema.safeParse(note);
  if (role !== "user" || !parsed.success) throw new Error("Invalid watcher note attribution.");
  return parsed.data;
}

function validDelegatedCompletion(role: ChatMessage["role"], attribution: DelegatedCompletionAttribution,
  conversationId: string, watcherNote: WatcherNoteAttribution | undefined): DelegatedCompletionAttribution {
  const parsed = delegatedCompletionAttributionSchema.safeParse(attribution);
  if (role !== "user" || watcherNote !== undefined || !parsed.success || parsed.data.parentConversationId !== conversationId) {
    throw new Error("Invalid delegated result attribution.");
  }
  return parsed.data;
}

function validDuoComparison(role: ChatMessage["role"], turnId: string | null, brief: DuoComparisonBrief): DuoComparisonBrief {
  const parsed = duoComparisonBriefSchema.safeParse(brief);
  if (role !== "user" || turnId !== null || !parsed.success
    || Buffer.byteLength(JSON.stringify(parsed.data)) > DUO_COMPARISON_BRIEF_MAX_BYTES) throw new Error("Invalid Duo comparison brief.");
  return parsed.data;
}

function validCustomAgentCall(role: ChatMessage["role"], call: CustomAgentCallAttribution): CustomAgentCallAttribution {
  const parsed = customAgentCallAttributionSchema.safeParse(call);
  if (role !== "user" || !parsed.success) throw new Error("Invalid custom agent attribution.");
  return parsed.data;
}

export class TranscriptRepository {
  readonly secretRequests: AgentSecretRequestRepository;

  constructor(private readonly context: TranscriptPersistenceContext) {
    this.secretRequests = new AgentSecretRequestRepository(context.database, {
      assertAgentTurnIdentity: (conversationId, runId, turnId) =>
        context.assertAgentTurnIdentity(conversationId, runId, turnId),
      createMessage: (...input) => this.createMessage(...input),
      message: (messageId) => this.message(messageId),
    });
  }

  continuationHistory(
    conversationId: string,
    capacityBytes: number,
    capturedAt: string,
    excludedMessageId?: string,
    route?: ContinuationRouteFilter,
  ): ReturnType<typeof readContinuationHistory> {
    const history = readContinuationHistory(
      this.context.database,
      conversationId,
      capacityBytes,
      capturedAt,
      excludedMessageId,
      route,
    );
    return history && route ? this.withChangedFiles(history, conversationId, capacityBytes, route) : history;
  }

  referencedContinuationHistory(
    conversationId: string,
    capacityBytes: number,
    route: ContinuationRouteFilter,
    delivered: Pick<ContinuationHistory, "messageCount" | "omittedMessageCount">,
  ): ContinuationHistory {
    return this.withChangedFiles({ blocks: [], ...delivered }, conversationId, capacityBytes, route);
  }

  private withChangedFiles(
    history: ContinuationHistory,
    conversationId: string,
    capacityBytes: number,
    route: ContinuationRouteFilter,
  ): ContinuationHistory {
    if (history.messageCount === 0) return history;
    const files = providerHandoffFilesBlock(this.context.database, conversationId, route);
    if (!files) return history;
    const usedBytes = history.blocks.reduce((total, block) => total + (block.optional
      ? providerHandoffBlockBytes(block)
      : contextBlockPromptBytes(block)), 0);
    return usedBytes + providerHandoffBlockBytes(files) <= capacityBytes
      ? { ...history, blocks: [...history.blocks, files] }
      : history;
  }

  createMessage(
    conversationId: string,
    content: string,
    role: ChatMessage["role"] = "user",
    attachments: ChatAttachment[] = [],
    turnId: string | null = null,
    createdAt?: string,
    options: CreateMessageOptions = {},
  ): ChatMessage {
    return this.createMessageWithId(
      randomUUID(),
      conversationId,
      content,
      role,
      attachments,
      turnId,
      createdAt,
      options,
    );
  }

  createRecoveredMessage(
    id: string,
    conversationId: string,
    content: string,
    role: ChatMessage["role"],
    createdAt: string,
    attachments: ChatAttachment[] = [],
  ): ChatMessage {
    return this.createMessageWithId(
      id,
      conversationId,
      content,
      role,
      attachments,
      null,
      createdAt,
      { activateConversation: false },
    );
  }

  private createMessageWithId(
    id: string,
    conversationId: string,
    content: string,
    role: ChatMessage["role"],
    attachments: ChatAttachment[],
    turnId: string | null,
    createdAt: string | undefined,
    options: CreateMessageOptions,
  ): ChatMessage {
    const conversation = this.context.requireConversation(conversationId);
    if (turnId) {
      const turn = agentTurnFromRow(this.context.requireAgentTurn(turnId));
      if (turn.conversationId !== conversationId) throw new Error("The message turn belongs to a different conversation.");
      if (role === "user" && turn.userMessageId) {
        throw new Error("Create the user message before creating its agent turn.");
      }
    }
    const now = createdAt === undefined
      ? new Date().toISOString()
      : requireTimestamp(createdAt, "Message creation time");
    if (options.compaction && (role !== "system" || turnId !== null || !isContextCompaction(options.compaction))) throw new Error("Invalid compaction receipt.");
    if (options.htmlRender && (role !== "system" || turnId === null || !isHtmlRenderReference(options.htmlRender))) throw new Error("Invalid rendered page reference.");
    if (options.secretRequest && (role !== "system" || turnId === null || !isSecretRequestReference(options.secretRequest))) throw new Error("Invalid secret request reference.");
    if (options.sentToUser !== undefined && (options.sentToUser !== true || role !== "system" || turnId === null
      || options.htmlRender || options.secretRequest || !isSendToUserContent(content))) throw new Error("Invalid message to the user.");
    if (options.privateConnectDeviceId !== undefined
      && (role !== "user" || !isMessageOriginDeviceId(options.privateConnectDeviceId))) throw new Error("Invalid remote message origin.");
    const watcherNote = options.watcherNote === undefined ? undefined : validWatcherNote(role, options.watcherNote);
    const duoComparison = options.duoComparison === undefined ? undefined : validDuoComparison(role, turnId, options.duoComparison);
    const delegatedCompletion = options.delegatedCompletion === undefined ? undefined
      : validDelegatedCompletion(role, options.delegatedCompletion, conversationId, watcherNote);
    const message: ChatMessage = { id, conversationId, turnId, role, content, attachments, createdAt: now, ...(options.compaction ? { compaction: options.compaction } : {}), ...(options.htmlRender ? { htmlRender: { ...options.htmlRender } } : {}), ...(options.secretRequest ? { secretRequest: { ...options.secretRequest } } : {}), ...(options.sentToUser ? { sentToUser: true as const } : {}) };
    if (options.privateConnectDeviceId !== undefined) message.privateConnectDeviceId = options.privateConnectDeviceId;
    if (watcherNote) message.watcherNote = watcherNote;
    if (duoComparison) message.duoComparison = duoComparison;
    if (delegatedCompletion) message.delegatedCompletion = delegatedCompletion;
    const customAgentCall = options.customAgentCall === undefined ? undefined : validCustomAgentCall(role, options.customAgentCall);
    if (customAgentCall) message.customAgentCall = customAgentCall;
    const persistedAttachments = rendererSafeAttachments(attachments);
    this.context.database.transaction(() => {
      cachedStatement(this.context.database, `INSERT INTO messages (id, conversation_id, turn_id, role, content, attachments_json, created_at, compaction_json, html_render_json, private_connect_device_id, watcher_note_json, duo_comparison_json, custom_agent_call_json, secret_request_json, sent_to_user, delegated_completion_json) VALUES (@id, @conversationId, @turnId, @role, @content, @attachmentsJson, @createdAt, @compactionJson, @htmlRenderJson, @privateConnectDeviceId, @watcherNoteJson, @duoComparisonJson, @customAgentCallJson, @secretRequestJson, @sentToUserFlag, @delegatedCompletionJson)`).run({ ...message, attachmentsJson: JSON.stringify(persistedAttachments), compactionJson: options.compaction ? JSON.stringify(options.compaction) : null, htmlRenderJson: message.htmlRender ? JSON.stringify(message.htmlRender) : null, privateConnectDeviceId: options.privateConnectDeviceId ?? null, watcherNoteJson: watcherNote ? JSON.stringify(watcherNote) : null, duoComparisonJson: duoComparison ? JSON.stringify(duoComparison) : null, customAgentCallJson: customAgentCall ? JSON.stringify(customAgentCall) : null, secretRequestJson: message.secretRequest ? JSON.stringify(message.secretRequest) : null, sentToUserFlag: message.sentToUser ? 1 : 0, delegatedCompletionJson: delegatedCompletion ? JSON.stringify(delegatedCompletion) : null });
      if (options.touchConversation !== false) {
        cachedStatement(this.context.database, `
          UPDATE conversations
          SET updated_at = ?, settled_at = NULL,
              last_viewed_at = CASE WHEN ? = 'user' THEN ? ELSE last_viewed_at END
          WHERE id = ?
        `).run(now, role, now, conversationId);
        this.context.touchProject(conversation.project_id, now);
      }
      if (role === "user" && options.activateConversation !== false) {
        cachedStatement(this.context.database, "UPDATE app_state SET active_project_id = ?, active_conversation_id = ? WHERE id = 1")
          .run(conversation.project_id, conversationId);
      }
    })();
    return {
      ...message,
      attachments: persistedAttachments,
    };
  }

  /**
   * Persists a parent follow-up only after the active harness acknowledged it.
   * The turn may have settled during that acknowledgement race; retaining the
   * accepted input is more truthful than either dropping it or persisting it
   * before the harness has accepted it. Message ordering uses submission time;
   * transcript and project freshness use the later acknowledgement time.
   */
  createAcknowledgedFollowUpMessage(
    conversationId: string,
    turnId: string,
    content: string,
    createdAt?: string,
    acknowledgedAt?: string,
    attachments: readonly ChatAttachment[] = [],
    queuedMessageId?: string,
    options: { watcherNote?: WatcherNoteAttribution; delegatedCompletion?: DelegatedCompletionAttribution } = {},
  ): ChatMessage {
    const conversation = this.context.requireConversation(conversationId);
    const watcherNote = options.watcherNote === undefined ? undefined : validWatcherNote("user", options.watcherNote);
    const delegatedCompletion = options.delegatedCompletion === undefined ? undefined
      : validDelegatedCompletion("user", options.delegatedCompletion, conversationId, watcherNote);
    const turn = agentTurnFromRow(this.context.requireAgentTurn(turnId));
    if (turn.conversationId !== conversationId) {
      throw new Error("The follow-up turn belongs to a different conversation.");
    }
    const submittedAt = createdAt === undefined
      ? new Date().toISOString()
      : requireTimestamp(createdAt, "Follow-up creation time");
    const freshnessAt = acknowledgedAt === undefined
      ? submittedAt
      : requireTimestamp(acknowledgedAt, "Follow-up acknowledgement time");
    const message: ChatMessage = {
      id: randomUUID(),
      conversationId,
      turnId,
      role: "user",
      content,
      attachments: rendererSafeAttachments(attachments),
      createdAt: submittedAt,
      ...(watcherNote ? { watcherNote } : {}),
      ...(delegatedCompletion ? { delegatedCompletion } : {}),
    };
    this.context.database.transaction(() => {
      cachedStatement(this.context.database, `
        INSERT INTO messages (
          id, conversation_id, turn_id, role, content,
          attachments_json, created_at, watcher_note_json, delegated_completion_json
        ) VALUES (@id, @conversationId, @turnId, 'user', @content, @attachmentsJson, @createdAt, @watcherNoteJson,
          @delegatedCompletionJson)
      `).run({
        ...message,
        attachmentsJson: JSON.stringify(message.attachments),
        watcherNoteJson: watcherNote ? JSON.stringify(watcherNote) : null,
        delegatedCompletionJson: delegatedCompletion ? JSON.stringify(delegatedCompletion) : null,
      });
      cachedStatement(this.context.database, `
        UPDATE conversations
        SET updated_at = MAX(updated_at, ?),
          last_viewed_at = MAX(last_viewed_at, ?)
        WHERE id = ?
      `).run(freshnessAt, freshnessAt, conversationId);
      this.context.touchProject(conversation.project_id, freshnessAt);
      if (queuedMessageId) {
        cachedStatement(this.context.database, `
          UPDATE queued_messages SET state = 'accepted', turn_id = ?, user_message_id = ?, error = NULL,
            content = '', attachments_json = '[]', route_identity = ''
          WHERE id = ? AND conversation_id = ? AND state = 'dispatching'
        `).run(turnId, message.id, queuedMessageId, conversationId);
        pruneTerminalQueuedMessages(this.context.database, conversationId);
      }
    })();
    return message;
  }

  updateMessageContent(messageId: string, content: string): void {
    if (replaceMessageContent(this.context.database, messageId, content) === 0) {
      throw new RecordNotFoundError("Message not found.");
    }
  }

  replaceAssistantMessagesForTurnSnapshot(
    turnId: string,
    retainedMessageId: string | null,
    content: string,
    after: string | null = null,
  ): void {
    if (!retainedMessageId && content) {
      throw new Error("A non-empty assistant snapshot requires a message.");
    }
    this.context.database.transaction(() => {
      const turn = this.context.requireAgentTurn(turnId);
      if (retainedMessageId) {
        const retained = cachedStatement(this.context.database, `
          SELECT id, turn_id, role, created_at
          FROM messages
          WHERE id = ?
        `).get(retainedMessageId) as Pick<
          MessageRow,
          "id" | "turn_id" | "role" | "created_at"
        > | undefined;
        if (
          !retained
          || retained.turn_id !== turnId
          || retained.role !== "assistant"
          || (after !== null && Date.parse(retained.created_at) <= Date.parse(after))
        ) {
          throw new Error(
            "The retained assistant message does not belong to this turn.",
          );
        }
        if (replaceMessageContent(
          this.context.database,
          retainedMessageId,
          content,
        ) !== 1) {
          throw new RecordNotFoundError("Message not found.");
        }
      }
      cachedStatement(this.context.database, `
        DELETE FROM messages
        WHERE conversation_id = ? AND turn_id = ?
          AND role = 'assistant'
          AND (? IS NULL OR id <> ?)
          AND (? IS NULL OR created_at > ?)
      `).run(turn.conversation_id, turnId, retainedMessageId, retainedMessageId, after, after);
    })();
  }

  /**
   * Deletes one assistant message of the turn (an open segment the provider emptied) and returns the turn's latest
   * remaining assistant message, so an emptied segment never becomes the turn's terminal message.
   */
  deleteAssistantMessage(turnId: string, messageId: string): string | null {
    return this.context.database.transaction(() => {
      this.context.database.prepare("DELETE FROM messages WHERE id = ? AND turn_id = ? AND role = 'assistant'").run(messageId, turnId);
      const latest = this.context.database.prepare(`SELECT id FROM messages WHERE turn_id = ? AND role = 'assistant'
        ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(turnId) as { id: string } | undefined;
      return latest?.id ?? null;
    })();
  }

  appendMessageContent(messageId: string, delta: string): void {
    if (!delta) return;
    if (!appendMessageContentChunks(this.context.database, messageId, delta)) {
      throw new RecordNotFoundError("Message not found.");
    }
  }

  attachments(conversationId?: string): ChatAttachment[] {
    const rows = (conversationId === undefined
      ? cachedStatement(this.context.database, `
          SELECT messages.attachments_json
          FROM messages
          WHERE messages.attachments_json <> '[]'
          ORDER BY messages.created_at ASC, messages.id ASC
        `).all()
      : cachedStatement(this.context.database, `
          SELECT messages.attachments_json
          FROM messages
          WHERE messages.conversation_id = ?
          ORDER BY messages.created_at ASC, messages.id ASC
        `).all(conversationId)) as Array<Pick<MessageRow, "attachments_json">>;
    return projectAttachments(rows);
  }

  /**
   * Attachments eviction may delete, oldest first. Never one of a chat with a run in flight, nor an image a run its
   * provider never received still owes the next prompt (`pendingMissedRunAttachmentSql`).
   */
  evictableAttachmentIds(conversationIds?: ReadonlySet<string>): string[] {
    const rows = cachedStatement(this.context.database, `
      SELECT messages.conversation_id, messages.attachments_json, (EXISTS (
        SELECT 1 FROM agent_turns
        WHERE agent_turns.conversation_id = messages.conversation_id
          AND agent_turns.status IN (SELECT value FROM json_each(?))
      ) OR (messages.role = 'user' AND messages.turn_id IS NOT NULL
        AND ${pendingMissedRunAttachmentSql("messages")})) AS active
      FROM messages
      WHERE messages.attachments_json <> '[]'
      ORDER BY messages.created_at ASC, messages.id ASC
    `).all(JSON.stringify(AGENT_TURN_STATUSES.filter((status) => !isAgentTurnTerminalStatus(status)))) as Array<
      Pick<MessageRow, "conversation_id" | "attachments_json"> & { active: number }>;
    const active = new Set(projectAttachments(rows.filter((row) => row.active === 1
      || (conversationIds !== undefined && !conversationIds.has(row.conversation_id)))).map(({ id }) => id));
    return [...new Set(projectAttachments(rows).map(({ id }) => id))].filter((id) => !active.has(id));
  }

  /**
   * Chats with a message that carries any of the attachments. Cleanup also
   * counts chats whose attachment list cannot be read, so it never deletes a
   * file one of them might use; an ownership check passes includeUnreadable:
   * false so an unreadable list grants nothing.
   */
  attachmentConversationIds(
    attachmentIds: readonly string[],
    { includeUnreadable = true }: { includeUnreadable?: boolean } = {},
  ): string[] {
    if (attachmentIds.length === 0) return [];
    const rows = cachedStatement(this.context.database, `
      SELECT DISTINCT messages.conversation_id
      FROM messages
      WHERE messages.attachments_json <> '[]'
        AND (
          (@includeUnreadable = 1 AND json_valid(messages.attachments_json) = 0)
          OR EXISTS (
            SELECT 1
            FROM json_tree(CASE
              WHEN json_valid(messages.attachments_json)
                THEN messages.attachments_json
              ELSE '[]'
            END) AS node
            WHERE node.atom IN (SELECT value FROM json_each(@ids))
          )
        )
    `).all({
      ids: JSON.stringify([...new Set(attachmentIds)]),
      includeUnreadable: includeUnreadable ? 1 : 0,
    }) as Array<Pick<MessageRow, "conversation_id">>;
    return rows.map(({ conversation_id }) => conversation_id);
  }

  referencedAttachmentIds(candidateIds: readonly string[]): Set<string> {
    const candidates = new Set(candidateIds);
    if (candidates.size === 0) return new Set();
    const rows = cachedStatement(this.context.database, `
      SELECT messages.attachments_json
      FROM messages
      WHERE messages.attachments_json <> '[]'
        AND (
          json_valid(messages.attachments_json) = 0
          OR EXISTS (
            SELECT 1
            FROM json_tree(CASE
              WHEN json_valid(messages.attachments_json)
                THEN messages.attachments_json
              ELSE '[]'
            END) AS node
            WHERE node.atom IN (SELECT value FROM json_each(?))
          )
        )
    `).all(JSON.stringify([...candidates])) as Array<Pick<MessageRow, "attachments_json">>;
    return new Set(projectAttachments(rows)
      .map(({ id }) => id)
      .filter((id) => candidates.has(id)));
  }

  messageSearchTarget(messageId: string): MessageSearchTarget | null {
    // Identity-only lookup: revealing a hit must never reconstruct a transcript
    // on the runtime's main thread. Repeat the search eligibility check here.
    return cachedStatement(this.context.database, `
      SELECT c.project_id AS projectId, m.conversation_id AS conversationId,
        m.turn_id AS turnId, m.id AS messageId
      FROM messages m JOIN conversations c ON c.id = m.conversation_id
      LEFT JOIN agent_turns t ON t.id = m.turn_id AND t.conversation_id = c.id
      WHERE m.id = ? AND c.archived_at IS NULL AND ${listedConversationSql("c")} AND (
        m.role = 'user' OR (m.role = 'assistant' AND t.terminal_assistant_message_id = m.id)
        OR (m.role = 'system' AND t.id IS NOT NULL AND (m.html_render_json IS NOT NULL OR m.sent_to_user = 1))
      )
    `).get(messageId) as MessageSearchTarget | undefined ?? null;
  }

  assistantCitationTarget(messageId: string): MessageSearchTarget | null {
    return cachedStatement(this.context.database, `
      SELECT c.project_id AS projectId, m.conversation_id AS conversationId,
        m.turn_id AS turnId, m.id AS messageId
      FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = ? AND c.archived_at IS NULL
        AND (m.role = 'assistant' OR (m.role = 'system' AND m.sent_to_user = 1))
    `).get(messageId) as MessageSearchTarget | undefined ?? null;
  }

  message(messageId: string): ChatMessage {
    const row = cachedStatement(this.context.database, `
      SELECT ${MESSAGE_PROJECTION_COLUMNS}
      FROM messages
      WHERE messages.id = ?
    `).get(messageId) as MessageRow | undefined;
    if (!row) throw new RecordNotFoundError("Message not found.");
    return messageFromRow(row);
  }
}
