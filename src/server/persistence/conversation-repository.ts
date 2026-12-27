import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import type { Conversation } from "../../shared/contracts";
import { officiallyAllowsModelSwitchWithinSession } from "../../shared/continuation-policy";
import {
  continuationIdentityForSelection,
  currentKnownHarnessIdSchema,
  providerIdForHarness,
  modelSelectionSchema,
  providerNativeBackendProfile,
  providerNativeModelSelection,
  resolveHarnessBackendCompatibility,
  versionedContinuationIdentitySchema,
} from "../../shared/model-routing";
import { assertConversationProvider } from "./conversation-provider-policy";
import { conversationFromRow } from "./codecs";
import type { PersistenceContext } from "./context";
import type { ConversationRow } from "./rows";
import type { NewConversationOptions } from "./types";
import { releaseProviderRecoveryRecords } from "./provider-run-ownership-repository";
import { cachedStatement } from "./statement-cache";
import { WorkspacePathAuthority } from "../workspace-path-authority";
import { QUICK_TITLE_SCANNED_CHARS, quickConversationTitle } from "../runtime/conversation-title";
import { assertNativeControlIdle } from "../orchestration-v2/native-control-fence";
import { purgeOrchestrationThread } from "../orchestration-v2/thread-retention";

export interface SettledConversationState {
  conversationId: string;
  settledAt: string | null;
  markedUnreadAt: string | null;
  lastViewedAt: string | null;
  snoozedUntil: string | null;
}

type ConversationPersistenceContext = Pick<
  PersistenceContext,
  | "database"
  | "requireConversation"
  | "requireProject"
  | "selectProject"
  | "state"
  | "touchProject"
>;

export class ConversationRepository {
  private readonly pathAuthority: WorkspacePathAuthority;

  constructor(private readonly context: ConversationPersistenceContext) {
    this.pathAuthority = new WorkspacePathAuthority(context.database);
  }

  create(
    projectId: string,
    title: string,
    options: NewConversationOptions = {},
  ): Conversation {
    this.context.requireProject(projectId);
    const state = this.context.state();
    const now = new Date().toISOString();
    const legacyProviderId = options.providerId ?? state.default_provider;
    const modelSelection = options.modelSelection
      ? modelSelectionSchema.parse(options.modelSelection)
      : providerNativeModelSelection({
        providerId: legacyProviderId,
        modelId: options.model || state.default_model || "provider-default",
        alias: options.model || state.default_model || null,
        reasoningEffort: options.reasoningEffort ?? state.default_reasoning_effort,
      });
    const providerId = providerIdForHarness(modelSelection.harnessId);
    if (!providerId) throw new Error("The selected harness is unavailable in this build.");
    if (options.providerId && options.providerId !== providerId) {
      throw new Error("The legacy provider and model selection harness do not match.");
    }
    const conversation: Conversation = {
      id: options.id ?? randomUUID(), projectId, title,
      providerId,
      modelSelection,
      continuationIdentity: null,
      model: modelSelection.modelId === "provider-default" ? "" : modelSelection.modelId,
      reasoningEffort: modelSelection.reasoningEffort ?? "",
      interactionMode: options.interactionMode ?? state.default_interaction_mode,
      accessMode: options.accessMode ?? state.default_access_mode,
      status: "idle",
      attentionKind: null,
      branch: options.branch ?? null,
      worktreePath: options.worktreePath ?? null,
      providerSessionId: null,
      archivedAt: null,
      settledAt: null,
      completedAt: null,
      lastViewedAt: now,
      pinnedAt: null,
      snoozedUntil: null,
      parentConversationId: options.lineage?.parentConversationId ?? null,
      relationshipToParent: options.lineage?.relationshipToParent ?? null,
      createdAt: now,
      updatedAt: now,
    };
    const modelSelectionJson = JSON.stringify(modelSelection);
    this.context.database.transaction(() => {
      cachedStatement(this.context.database, `
        INSERT INTO conversations (
          id, project_id, title, provider_id, model_selection_json, continuation_identity_json,
          model, reasoning_effort, interaction_mode,
          access_mode, status, attention_kind, branch, worktree_path, provider_session_id,
          archived_at, settled_at, completed_at, last_viewed_at, pinned_at, snoozed_until,
          parent_conversation_id, relationship_to_parent,
          created_at, updated_at
        ) VALUES (
          @id, @projectId, @title, @providerId, @modelSelectionJson, NULL,
          @model, @reasoningEffort, @interactionMode,
          @accessMode, @status, @attentionKind, @branch, @worktreePath, @providerSessionId,
          @archivedAt, @settledAt, @completedAt, @lastViewedAt, @pinnedAt, @snoozedUntil,
          @parentConversationId, @relationshipToParent,
          @createdAt, @updatedAt
        )
      `).run({ ...conversation, modelSelectionJson });
      if (conversation.worktreePath !== null) {
        cachedStatement(this.context.database, `
          INSERT INTO conversation_worktree_ownership (
            conversation_id, path, branch, owns_worktree, creation_state
          ) VALUES (?, ?, ?, 0, 'external')
        `).run(
          conversation.id,
          conversation.worktreePath,
          conversation.branch,
        );
        this.pathAuthority.enrollConversation(
          conversation.id,
          conversation.projectId,
          conversation.worktreePath,
        );
      }
      this.context.touchProject(projectId, now);
      if (options.activate !== false) {
        cachedStatement(
          this.context.database,
          "UPDATE app_state SET active_project_id = ?, active_conversation_id = ? WHERE id = 1",
        ).run(projectId, conversation.id);
      }
    })();
    return conversation;
  }

  select(conversationId: string): void {
    const conversation = this.context.requireConversation(conversationId);
    const completedTime = conversation.completed_at ? Date.parse(conversation.completed_at) : 0;
    const now = new Date(Math.max(
      Date.now(),
      Number.isFinite(completedTime) ? completedTime : 0,
    )).toISOString();
    this.context.database.transaction(() => {
      // This timestamp remains a legacy transcript-visit marker. Canonical
      // run attention is changed only by the explicit attention commands.
      cachedStatement(this.context.database, "UPDATE conversations SET last_viewed_at = ?, marked_unread_at = NULL WHERE id = ?")
        .run(now, conversationId);
      cachedStatement(this.context.database, "UPDATE app_state SET active_project_id = ?, active_conversation_id = ? WHERE id = 1")
        .run(conversation.project_id, conversationId);
    })();
  }

  hasMessages(conversationId: string): boolean {
    this.context.requireConversation(conversationId);
    return cachedStatement(this.context.database, "SELECT 1 FROM messages WHERE conversation_id = ? LIMIT 1").get(conversationId) !== undefined;
  }

  markUnread(conversationId: string): void {
    this.context.requireConversation(conversationId);
    cachedStatement(this.context.database, "UPDATE conversations SET marked_unread_at = ? WHERE id = ?")
      .run(new Date().toISOString(), conversationId);
  }

  /** Uses the latest user message, locally; never launches a provider turn. */
  regenerateTitle(conversationId: string): void {
    const conversation = this.context.requireConversation(conversationId);
    if (conversation.status === "running" || conversation.status === "needs-input") {
      throw new Error("Wait for active work to finish before regenerating the title.");
    }
    const message = cachedStatement(this.context.database, `
      SELECT substr(content, 1, ?) AS content FROM messages
      WHERE conversation_id = ? AND role = 'user'
      ORDER BY created_at DESC, id DESC LIMIT 1
    `).get(QUICK_TITLE_SCANNED_CHARS, conversationId) as { content: string } | undefined;
    const content = message?.content ?? "";
    const title = quickConversationTitle(content)
      || Array.from(content.slice(0, 512).replace(/\s+/gu, " ").trim()).slice(0, 64).join("");
    if (!title) throw new Error("Send a text message before regenerating this thread's title.");
    this.update(conversationId, { title });
  }

  lockTitle(conversationId: string): void {
    this.context.requireConversation(conversationId);
    cachedStatement(this.context.database, "INSERT OR IGNORE INTO conversation_title_locks (conversation_id) VALUES (?)")
      .run(conversationId);
  }

  titleLocked(conversationId: string): boolean {
    return cachedStatement(this.context.database, "SELECT 1 FROM conversation_title_locks WHERE conversation_id = ?")
      .get(conversationId) !== undefined;
  }

  firstUserMessage(conversationId: string, maxChars: number): { id: string; content: string } | null {
    this.context.requireConversation(conversationId);
    const message = cachedStatement(this.context.database, `
      SELECT id, substr(content, 1, ?) AS content FROM messages
      WHERE conversation_id = ? AND role = 'user'
      ORDER BY created_at ASC, id ASC LIMIT 1
    `).get(maxChars, conversationId) as { id: string; content: string } | undefined;
    return message ?? null;
  }

  hasTurns(conversationId: string): boolean {
    this.context.requireConversation(conversationId);
    return cachedStatement(
      this.context.database,
      "SELECT 1 FROM agent_turns WHERE conversation_id = ? LIMIT 1",
    ).get(conversationId) !== undefined;
  }

  assertProvider(conversationId: string, providerId: Conversation["providerId"]): void {
    assertConversationProvider(this.context, conversationId, providerId);
  }

  update(
    conversationId: string,
    update: Partial<Pick<Conversation, "title" | "providerId" | "modelSelection" | "continuationIdentity" | "model" | "reasoningEffort" | "interactionMode" | "accessMode" | "branch" | "worktreePath" | "providerSessionId" | "status" | "attentionKind" | "pinnedAt" | "snoozedUntil">>,
  ): Conversation {
    const current = conversationFromRow(this.context.requireConversation(conversationId));
    if (["providerId", "modelSelection", "continuationIdentity", "model", "reasoningEffort", "interactionMode", "accessMode",
      "branch", "worktreePath", "providerSessionId"].some((key) => Object.hasOwn(update, key))) {
      assertNativeControlIdle(this.context.database, conversationId);
    }
    const requestedProviderId = update.providerId ?? current.providerId;
    const legacySelectionChanged = update.providerId !== undefined
      || update.model !== undefined
      || update.reasoningEffort !== undefined;
    const modelSelection = update.modelSelection
      ? modelSelectionSchema.parse(update.modelSelection)
      : legacySelectionChanged
        ? providerNativeModelSelection({
          providerId: requestedProviderId,
          modelId: update.model ?? (
            update.providerId && update.providerId !== current.providerId
              ? "provider-default"
              : current.modelSelection.modelId
          ),
          alias: update.model ?? (
            update.providerId && update.providerId !== current.providerId
              ? null
              : current.modelSelection.alias
          ),
          reasoningEffort: update.reasoningEffort ?? (
            update.providerId && update.providerId !== current.providerId
              ? null
              : current.modelSelection.reasoningEffort
          ),
          providerOptions: update.providerId
            && update.providerId !== current.providerId
            ? {}
            : current.modelSelection.providerOptions,
        })
        : current.modelSelection;
    const selectedProviderId = providerIdForHarness(modelSelection.harnessId);
    if (!selectedProviderId) throw new Error("The selected harness is unavailable in this build.");
    if (update.providerId && update.providerId !== selectedProviderId) {
      throw new Error("The legacy provider and model selection harness do not match.");
    }
    const continuationBoundaryChanged = (
      modelSelection.harnessId !== current.modelSelection.harnessId
      || modelSelection.backendProfileId !== current.modelSelection.backendProfileId
      || modelSelection.backendConfigurationRevision
        !== current.modelSelection.backendConfigurationRevision
    );
    const statusChanged = update.status !== undefined && update.status !== current.status;
    const currentUpdatedTime = Date.parse(current.updatedAt);
    const eventTime = update.status === "completed" && statusChanged
      ? Math.max(Date.now(), Number.isFinite(currentUpdatedTime) ? currentUpdatedTime + 1 : 0)
      : Date.now();
    const now = new Date(eventTime).toISOString();
    const restoresSession = continuationBoundaryChanged && typeof update.providerSessionId === "string";
    const next = {
      ...current,
      ...update,
      providerId: selectedProviderId,
      modelSelection,
      providerSessionId: continuationBoundaryChanged && !restoresSession
        ? null
        : update.providerSessionId === undefined
          ? current.providerSessionId
          : update.providerSessionId,
      continuationIdentity: continuationBoundaryChanged
        ? restoresSession ? update.continuationIdentity ?? null : null
        : update.providerSessionId === null
          ? null
          : (update.continuationIdentity ?? current.continuationIdentity),
      model: modelSelection.modelId === "provider-default" ? "" : modelSelection.modelId,
      reasoningEffort: modelSelection.reasoningEffort ?? "",
      attentionKind: update.status && update.status !== "needs-input"
        ? null
        : (update.attentionKind ?? current.attentionKind),
      settledAt: update.status === "running" ? null : current.settledAt,
      completedAt: update.status === "completed" && statusChanged ? now : current.completedAt,
      lastViewedAt: current.lastViewedAt,
      updatedAt: now,
    };
    if (next.providerSessionId && !next.continuationIdentity) {
      const native = providerNativeBackendProfile(selectedProviderId);
      const harnessId = currentKnownHarnessIdSchema.safeParse(modelSelection.harnessId);
      if (!harnessId.success || native.id !== modelSelection.backendProfileId) {
        throw new Error(
          "A custom or historical provider session requires an explicit continuation identity.",
        );
      }
      const compatibility = resolveHarnessBackendCompatibility(
        harnessId.data,
        native,
      );
      next.continuationIdentity = continuationIdentityForSelection(
        modelSelection,
        native.endpointIdentity,
        !officiallyAllowsModelSwitchWithinSession(compatibility),
      );
    }
    const modelSelectionJson = JSON.stringify(modelSelection);
    const continuationIdentityJson = next.continuationIdentity
      ? JSON.stringify(versionedContinuationIdentitySchema.parse(next.continuationIdentity))
      : null;
    cachedStatement(this.context.database, `
      UPDATE conversations SET
        title = @title, provider_id = @providerId,
        model_selection_json = @modelSelectionJson,
        continuation_identity_json = @continuationIdentityJson,
        model = @model,
        reasoning_effort = @reasoningEffort, interaction_mode = @interactionMode,
        access_mode = @accessMode, branch = @branch, worktree_path = @worktreePath,
        provider_session_id = @providerSessionId, status = @status,
        attention_kind = @attentionKind, settled_at = @settledAt,
        completed_at = @completedAt, last_viewed_at = @lastViewedAt,
        pinned_at = @pinnedAt, snoozed_until = @snoozedUntil,
        updated_at = @updatedAt
      WHERE id = @id
    `).run({ ...next, modelSelectionJson, continuationIdentityJson });
    this.context.touchProject(current.projectId, next.updatedAt);
    return next;
  }

  settle(conversationId: string, settled: boolean): Conversation {
    const current = conversationFromRow(this.context.requireConversation(conversationId));
    if (settled && (current.status === "running" || current.status === "needs-input")) {
      throw new Error("Active threads cannot be settled while the agent is working or waiting for you.");
    }
    const now = new Date().toISOString();
    const next: Conversation = {
      ...current,
      ...(settled
        ? { settledAt: now, markedUnreadAt: null, lastViewedAt: now, snoozedUntil: null }
        : { settledAt: null }),
      updatedAt: now,
    };
    cachedStatement(this.context.database, `
      UPDATE conversations SET
        settled_at = ?, marked_unread_at = ?, last_viewed_at = ?, snoozed_until = ?, updated_at = ?
      WHERE id = ?
    `).run(
      next.settledAt,
      next.markedUnreadAt ?? null,
      next.lastViewedAt,
      next.snoozedUntil ?? null,
      next.updatedAt,
      conversationId,
    );
    this.context.touchProject(current.projectId, now);
    return next;
  }

  restoreSettled(states: readonly SettledConversationState[]): void {
    const database = this.context.database;
    database.transaction(() => {
      const now = new Date().toISOString();
      const find = cachedStatement(database, "SELECT project_id, settled_at, status, archived_at FROM conversations WHERE id = ?");
      const reopen = cachedStatement(database, `
        UPDATE conversations SET
          marked_unread_at = CASE WHEN last_viewed_at IS settled_at THEN COALESCE(marked_unread_at, ?) ELSE marked_unread_at END,
          last_viewed_at = CASE WHEN last_viewed_at IS settled_at THEN ? ELSE last_viewed_at END,
          snoozed_until = COALESCE(snoozed_until, ?),
          settled_at = NULL,
          updated_at = ?
        WHERE id = ?
      `);
      const settle = cachedStatement(database, `
        UPDATE conversations SET settled_at = ?, snoozed_until = NULL, updated_at = ? WHERE id = ?
      `);
      for (const { conversationId, settledAt, markedUnreadAt, lastViewedAt, snoozedUntil } of states) {
        const current = find.get(conversationId) as
          | Pick<ConversationRow, "project_id" | "settled_at" | "status" | "archived_at">
          | undefined;
        if (!current || current.archived_at !== null || (current.settled_at === null) === (settledAt === null)) continue;
        if (settledAt === null) reopen.run(markedUnreadAt, lastViewedAt, snoozedUntil, now, conversationId);
        else if (current.status === "running" || current.status === "needs-input") continue;
        else settle.run(settledAt, now, conversationId);
        this.context.touchProject(current.project_id, now);
      }
    })();
  }

  archive(conversationId: string, archived: boolean): void {
    assertNativeControlIdle(this.context.database, conversationId);
    const conversation = this.context.requireConversation(conversationId);
    const archivedAt = archived ? new Date().toISOString() : null;
    cachedStatement(this.context.database, "UPDATE conversations SET archived_at = ?, updated_at = ? WHERE id = ?").run(archivedAt, new Date().toISOString(), conversationId);
    const state = this.context.state();
    if (archived && state.active_conversation_id === conversationId) {
      this.context.selectProject(conversation.project_id);
    }
  }

  subagentSubtreeIds(rootConversationId: string): string[] {
    return (cachedStatement(this.context.database, `
      WITH RECURSIVE subtree(id, depth) AS (
        SELECT id, 1
        FROM conversations
        WHERE parent_conversation_id = ? AND relationship_to_parent = 'subagent'
        UNION ALL
        SELECT c.id, s.depth + 1
        FROM conversations c
        JOIN subtree s ON c.parent_conversation_id = s.id
        WHERE c.relationship_to_parent = 'subagent' AND s.depth < 64
      )
      SELECT id FROM subtree
      ORDER BY depth DESC, id ASC
    `).pluck().all(rootConversationId) as string[]);
  }

  orphanedSubagentIds(): string[] {
    return (cachedStatement(this.context.database, `
      SELECT id FROM conversations
      WHERE relationship_to_parent = 'subagent' AND parent_conversation_id IS NULL
      ORDER BY created_at ASC, id ASC
    `).pluck().all() as string[]);
  }

  delete(
    conversationId: string,
    recoveryRecords: readonly { turnId: string; runId: string }[] = [],
  ): void {
    assertNativeControlIdle(this.context.database, conversationId);
    const conversation = this.context.requireConversation(conversationId);
    this.context.database.transaction(() => {
      releaseProviderRecoveryRecords(this.context.database, recoveryRecords);
      if (
        cachedStatement(
          this.context.database,
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'scheduled_tasks'",
        ).get()
      ) {
        cachedStatement(
          this.context.database,
          "DELETE FROM scheduled_tasks WHERE bound_conversation_id = ?",
        ).run(conversationId);
      }
      purgeOrchestrationThread(this.context.database, conversationId);
      cachedStatement(this.context.database, "DELETE FROM html_renders WHERE conversation_id = ?").run(conversationId);
      cachedStatement(this.context.database, "DELETE FROM conversations WHERE id = ?").run(conversationId);
    })();
    if (this.context.state().active_conversation_id === null) {
      this.context.selectProject(conversation.project_id);
    }
  }

  bindScratchFolder(conversationId: string, path: string): Conversation {
    assertNativeControlIdle(this.context.database, conversationId);
    const row = this.context.requireConversation(conversationId);
    if (this.context.requireProject(row.project_id).workspace_kind !== "scratch") {
      throw new Error("Only chats without a project have their own managed folder.");
    }
    const folder = resolve(path);
    this.context.database.transaction(() => {
      cachedStatement(this.context.database, "UPDATE conversations SET worktree_path = ?, branch = NULL WHERE id = ?")
        .run(folder, conversationId);
      cachedStatement(this.context.database, "DELETE FROM conversation_worktree_ownership WHERE conversation_id = ?")
        .run(conversationId);
      cachedStatement(this.context.database, `
        INSERT INTO conversation_worktree_ownership (
          conversation_id, path, branch, owns_worktree, creation_state
        ) VALUES (?, ?, NULL, 0, 'external')
      `).run(conversationId, folder);
      this.pathAuthority.reenrollConversation(conversationId, row.project_id, folder);
    })();
    return this.get(conversationId);
  }

  get(conversationId: string): Conversation {
    return conversationFromRow(this.context.requireConversation(conversationId));
  }

  path(conversationId: string): string {
    const conversation = this.context.requireConversation(conversationId);
    return this.pathAuthority.resolveConversation(
      conversation,
      this.context.requireProject(conversation.project_id),
    );
  }
}
