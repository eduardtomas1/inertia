import type Database from "better-sqlite3";

import {
  worktreeSetupApprovalSchema,
  worktreeSetupStatusSchema,
  type WorktreeSetupApproval,
  type WorktreeSetupFailure,
  type WorktreeSetupStatus,
} from "../../shared/worktree-setup";
import { WorkspacePathAuthority } from "../workspace-path-authority";
import { serializeWorktreeFilesystemReceipt } from "../worktree-filesystem-identity";
import type { ConversationRow, ProjectRow } from "./rows";
import { cachedStatement } from "./statement-cache";
import type { StoredConversationWorktreeOwnership } from "./types";

export const WORKTREE_SETUP_STATUS_SQL = `
  CASE WHEN conversations.worktree_path IS NOT NULL THEN (
    SELECT json_object('digest', setup_digest, 'attempt', setup_attempt,
      'state', setup_state, 'failure', setup_failure)
    FROM conversation_worktree_ownership INDEXED BY conversation_worktree_setup_incomplete_idx
    WHERE conversation_id = conversations.id AND owns_worktree = 1
      AND creation_state = 'created' AND setup_state IN ('pending', 'running', 'failed')
  ) END AS worktree_setup_json`;

export function projectSetupField(row: ProjectRow): { worktreeSetup?: WorktreeSetupApproval } {
  if (!row.worktree_setup_json) return {};
  try {
    const approval = worktreeSetupApprovalSchema.safeParse(JSON.parse(row.worktree_setup_json));
    return approval.success ? { worktreeSetup: approval.data } : {};
  } catch {
    return {};
  }
}

export function conversationSetupField(row: ConversationRow): { worktreeSetup?: WorktreeSetupStatus } {
  if (!row.worktree_setup_json) return {};
  const status = worktreeSetupStatusSchema.safeParse(JSON.parse(row.worktree_setup_json));
  return status.success ? { worktreeSetup: status.data } : {};
}

export interface WorktreeSetupTicket {
  projectId: string;
  conversationId: string;
  digest: string;
  attempt: number;
}

export class WorktreeSetupRepository {
  constructor(private readonly database: Database.Database) {}

  blocksRemoval(conversationId: string): boolean {
    return Boolean(cachedStatement(this.database, `
      SELECT 1 FROM conversation_worktree_ownership
      WHERE conversation_id = ? AND owns_worktree = 1 AND creation_state = 'created'
        AND (setup_state IN ('pending', 'running') OR setup_failure = 'cleanup')
    `).get(conversationId));
  }

  configure(projectId: string, expectedUpdatedAt: string, approval: WorktreeSetupApproval | null): boolean {
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(expectedUpdatedAt) + 1)).toISOString();
    return cachedStatement(this.database, `
      UPDATE projects SET worktree_setup_json = ?, updated_at = ?
      WHERE id = ? AND updated_at = ? AND workspace_kind IS NULL
    `).run(approval ? JSON.stringify(approval) : null, updatedAt, projectId, expectedUpdatedAt).changes === 1;
  }

  status(projectId: string, conversationId: string): WorktreeSetupStatus | undefined {
    const row = cachedStatement(this.database, `
      SELECT ${WORKTREE_SETUP_STATUS_SQL} FROM conversations
      WHERE id = ? AND project_id = ?
    `).get(conversationId, projectId) as ConversationRow | undefined;
    return row && conversationSetupField(row).worktreeSetup;
  }

  target(ticket: WorktreeSetupTicket, token: string, state: "running" | "failed" = "running"): string {
    const row = cachedStatement(this.database, `
      SELECT conversations.*, ownership.worktree_id FROM conversations
      JOIN conversation_worktree_ownership AS ownership ON ownership.conversation_id = conversations.id
      WHERE conversations.id = ? AND conversations.project_id = ?
        AND ownership.owns_worktree = 1 AND ownership.creation_state = 'created'
        AND conversations.worktree_path = ownership.path AND conversations.branch = ownership.branch
        AND ownership.ownership_token = ? AND ownership.setup_digest = ?
        AND ownership.setup_attempt = ? AND ownership.setup_state = ?
    `).get(ticket.conversationId, ticket.projectId, token, ticket.digest, ticket.attempt, state) as (ConversationRow & { worktree_id: string }) | undefined;
    const project = cachedStatement(this.database, "SELECT * FROM projects WHERE id = ?")
      .get(ticket.projectId) as ProjectRow | undefined;
    if (!row || !project) throw new Error("The setup target changed.");
    return new WorkspacePathAuthority(this.database).resolveSetupCheckout(row, project, row.worktree_id);
  }

  startUpdated(
    held: WorktreeSetupTicket,
    receipt: Extract<StoredConversationWorktreeOwnership, { creationState: "created" }>,
    approval: WorktreeSetupApproval,
    projectUpdatedAt: string,
    acknowledgedCleanup: boolean,
  ): boolean {
    if (held.digest === approval.digest || receipt.conversationId !== held.conversationId) return false;
    return cachedStatement(this.database, `
      UPDATE conversation_worktree_ownership AS ownership
      SET setup_state = 'running', setup_digest = @approvedDigest, setup_attempt = setup_attempt + 1, setup_failure = NULL
      WHERE conversation_id = @conversationId AND setup_digest = @heldDigest AND setup_attempt = @attempt
        AND setup_state = 'failed' AND (setup_failure IS NOT 'cleanup' OR @acknowledgedCleanup = 1)
        AND owns_worktree = 1 AND creation_state = 'created' AND ownership_token = @token
        AND path = @path AND branch = @branch AND branch_head = @head AND worktree_id = @worktreeId
        AND repository_identity = @repositoryIdentity AND filesystem_identity_json = @filesystemReceipt
        AND EXISTS (
          SELECT 1 FROM conversations AS chat JOIN projects AS project ON project.id = chat.project_id
          WHERE chat.id = ownership.conversation_id AND chat.project_id = @projectId
            AND chat.worktree_path = ownership.path AND chat.branch = ownership.branch
            AND project.workspace_kind IS NULL AND project.status = 'ready' AND project.updated_at = @projectUpdatedAt
            AND json_extract(project.worktree_setup_json, '$.digest') = @approvedDigest
            AND json_extract(project.worktree_setup_json, '$.actionId') = @actionId
            AND json_extract(project.worktree_setup_json, '$.executable') = @executable
            AND json_extract(project.worktree_setup_json, '$.includeAgents') = @includeAgents
        )
    `).run({
      conversationId: held.conversationId, projectId: held.projectId, heldDigest: held.digest, attempt: held.attempt,
      approvedDigest: approval.digest, actionId: approval.actionId, executable: approval.executable,
      includeAgents: Number(approval.includeAgents), projectUpdatedAt, acknowledgedCleanup: Number(acknowledgedCleanup),
      token: receipt.ownershipToken, path: receipt.path, branch: receipt.branch, head: receipt.branchHead,
      worktreeId: receipt.worktreeId, repositoryIdentity: receipt.repositoryIdentity,
      filesystemReceipt: serializeWorktreeFilesystemReceipt(receipt.filesystemReceipt),
    }).changes === 1;
  }

  transition(
    ticket: WorktreeSetupTicket,
    token: string,
    from: WorktreeSetupStatus["state"],
    to: "running" | "failed" | "succeeded" | "skipped",
    failure: WorktreeSetupFailure | null = null,
  ): boolean {
    return cachedStatement(this.database, `
      UPDATE conversation_worktree_ownership
      SET setup_state = ?, setup_failure = ?, setup_attempt = setup_attempt + ?
      WHERE conversation_id = ? AND ownership_token = ? AND owns_worktree = 1
        AND creation_state = 'created' AND setup_digest = ? AND setup_attempt = ?
        AND setup_state = ? AND EXISTS (
          SELECT 1 FROM conversations WHERE id = conversation_id AND project_id = ?
        )
    `).run(
      to, failure, to === "running" ? 1 : 0, ticket.conversationId, token,
      ticket.digest, ticket.attempt, from, ticket.projectId,
    ).changes === 1;
  }
}
