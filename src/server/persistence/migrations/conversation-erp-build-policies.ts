import type { DatabaseMigrationDefinition } from "./catalog";

export const CONVERSATION_ERP_BUILD_POLICIES_SCHEMA_VERSION = 137;

/**
 * Per-conversation choice of who runs Etendo/Openbravo build, database update
 * and deploy actions. A conversation without a row uses its parent chat's
 * choice, then the default, so no existing chat needs a backfill.
 */
export const conversationErpBuildPoliciesMigration: DatabaseMigrationDefinition = {
  name: "PersistConversationErpBuildPolicies",
  up: `
    CREATE TABLE IF NOT EXISTS conversation_erp_build_policies (
      conversation_id TEXT PRIMARY KEY NOT NULL
        REFERENCES conversations(id) ON DELETE CASCADE
        CHECK (length(conversation_id) BETWEEN 1 AND 256),
      policy TEXT NOT NULL CHECK (policy IN ('agent-runs', 'user-runs')),
      updated_at TEXT NOT NULL CHECK (length(updated_at) BETWEEN 1 AND 64)
    );
  `,
};
