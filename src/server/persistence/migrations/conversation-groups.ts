import type { DatabaseMigrationDefinition } from "./catalog";

export const CONVERSATION_GROUPS_SCHEMA_VERSION = 138;

export const conversationGroupsMigration: DatabaseMigrationDefinition = {
  name: "PersistConversationGroups",
  up: `
    ALTER TABLE conversations ADD COLUMN group_id TEXT
      CHECK (group_id IS NULL
        OR (length(group_id) BETWEEN 1 AND 64 AND group_id NOT GLOB '*[^A-Za-z0-9_-]*'));
    ALTER TABLE conversations ADD COLUMN group_name TEXT
      CHECK ((group_name IS NULL) = (group_id IS NULL)
        AND (group_name IS NULL OR length(group_name) BETWEEN 1 AND 80));
    ALTER TABLE conversations ADD COLUMN group_order REAL
      CHECK ((group_order IS NULL) = (group_id IS NULL));

    CREATE INDEX conversations_group_idx ON conversations(group_id, group_order)
      WHERE group_id IS NOT NULL;
  `,
};
