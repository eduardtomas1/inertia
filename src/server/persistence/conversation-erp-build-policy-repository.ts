import type Database from "better-sqlite3";

import {
  DEFAULT_ERP_BUILD_POLICY,
  isErpBuildPolicy,
  type ErpBuildPolicy,
  type ErpBuildPolicySource,
} from "../../shared/erp-build-policy";

/** Subagent chains are shallow; the bound only stops a corrupted cycle. */
export const MAX_ERP_BUILD_POLICY_ANCESTORS = 16;

export interface ResolvedErpBuildPolicy {
  policy: ErpBuildPolicy;
  source: ErpBuildPolicySource;
}

/**
 * Per-conversation ERP build policy. A chat without its own choice inherits
 * the nearest parent chat's choice (subagents work for their parent), then the
 * default.
 */
export class ConversationErpBuildPolicyRepository {
  constructor(private readonly database: () => Database.Database) {}

  resolve(conversationId: string): ResolvedErpBuildPolicy {
    const row = this.database().prepare(`
      WITH RECURSIVE chain(id, depth) AS (
        SELECT id, 0 FROM conversations WHERE id = ?
        UNION ALL
        SELECT c.parent_conversation_id, chain.depth + 1
        FROM chain JOIN conversations c ON c.id = chain.id
        WHERE c.parent_conversation_id IS NOT NULL AND chain.depth < ?
      )
      SELECT p.policy AS policy, chain.depth AS depth
      FROM chain JOIN conversation_erp_build_policies p ON p.conversation_id = chain.id
      ORDER BY chain.depth LIMIT 1
    `).get(conversationId, MAX_ERP_BUILD_POLICY_ANCESTORS) as { policy: unknown; depth: number } | undefined;
    if (!row || !isErpBuildPolicy(row.policy)) {
      return { policy: DEFAULT_ERP_BUILD_POLICY, source: "default" };
    }
    return { policy: row.policy, source: row.depth === 0 ? "conversation" : "parent" };
  }

  set(conversationId: string, policy: ErpBuildPolicy, updatedAt: string): void {
    if (!isErpBuildPolicy(policy)) throw new Error("The ERP build policy is invalid.");
    this.database().prepare(`
      INSERT INTO conversation_erp_build_policies (conversation_id, policy, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(conversation_id) DO UPDATE SET policy = excluded.policy, updated_at = excluded.updated_at
    `).run(conversationId, policy, updatedAt);
  }

  /** Gives a fork or copy the source chat's explicit choice, if it has one. */
  copy(sourceConversationId: string, targetConversationId: string, updatedAt: string): void {
    this.database().prepare(`
      INSERT INTO conversation_erp_build_policies (conversation_id, policy, updated_at)
      SELECT ?, policy, ? FROM conversation_erp_build_policies WHERE conversation_id = ?
      ON CONFLICT(conversation_id) DO NOTHING
    `).run(targetConversationId, updatedAt, sourceConversationId);
  }
}
