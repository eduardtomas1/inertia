import type { DatabaseMigrationDefinition } from "./catalog";

export const CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION = 136;

export const conversationSubagentLineageMigration: DatabaseMigrationDefinition = {
  name: "PersistConversationSubagentLineage",
  up: `
    ALTER TABLE conversations ADD COLUMN parent_conversation_id TEXT
      REFERENCES conversations(id) ON DELETE SET NULL
      CHECK (parent_conversation_id IS NULL
        OR (length(parent_conversation_id) BETWEEN 1 AND 256 AND parent_conversation_id <> id));
    ALTER TABLE conversations ADD COLUMN relationship_to_parent TEXT
      CHECK (relationship_to_parent IS NULL OR relationship_to_parent = 'subagent');

    UPDATE conversations SET relationship_to_parent = 'subagent', parent_conversation_id = (
      SELECT dt.parent_conversation_id FROM delegated_tasks dt WHERE dt.child_conversation_id = conversations.id
      ORDER BY CASE dt.kind WHEN 'original' THEN 0 ELSE 1 END, dt.created_at, dt.task_id LIMIT 1)
    WHERE EXISTS (SELECT 1 FROM delegated_tasks dt WHERE dt.child_conversation_id = conversations.id);

    UPDATE conversations SET relationship_to_parent = 'subagent', parent_conversation_id = (
      SELECT op.source_conversation_id FROM agent_thread_operations op
      WHERE op.child_conversation_id = conversations.id AND op.tool_name = 'inertia_delegate_task'
        AND op.source_conversation_id IN (SELECT id FROM conversations) AND op.source_conversation_id <> conversations.id
      ORDER BY op.created_at, op.id LIMIT 1)
    WHERE relationship_to_parent IS NULL AND EXISTS (
      SELECT 1 FROM agent_thread_operations op
      WHERE op.child_conversation_id = conversations.id AND op.tool_name = 'inertia_delegate_task'
        AND op.source_conversation_id IN (SELECT id FROM conversations) AND op.source_conversation_id <> conversations.id);

    CREATE INDEX conversations_parent_idx ON conversations(parent_conversation_id, updated_at DESC)
      WHERE parent_conversation_id IS NOT NULL;

    CREATE TRIGGER conversations_lineage_paired BEFORE INSERT ON conversations
    WHEN (NEW.relationship_to_parent IS NULL) <> (NEW.parent_conversation_id IS NULL)
    BEGIN SELECT RAISE(ABORT, 'conversation lineage must name its parent'); END;

    CREATE TRIGGER conversations_lineage_immutable BEFORE UPDATE OF relationship_to_parent, parent_conversation_id ON conversations
    WHEN NEW.relationship_to_parent IS NOT OLD.relationship_to_parent
      OR (NEW.parent_conversation_id IS NOT NULL AND NEW.parent_conversation_id IS NOT OLD.parent_conversation_id)
    BEGIN SELECT RAISE(ABORT, 'conversation lineage is immutable'); END;

    ALTER TABLE delegated_tasks ADD COLUMN cancel_requested_run_id TEXT
      CHECK (cancel_requested_run_id IS NULL OR length(cancel_requested_run_id) BETWEEN 1 AND 256);
    ALTER TABLE delegated_tasks ADD COLUMN cancel_requested_at TEXT;
    ALTER TABLE agent_turns ADD COLUMN executed_model TEXT
      CHECK (executed_model IS NULL OR length(executed_model) BETWEEN 1 AND 256);
  `,
};
