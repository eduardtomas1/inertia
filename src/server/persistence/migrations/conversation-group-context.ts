import type { DatabaseMigrationDefinition } from "./catalog";

export const CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION = 140;

export const conversationGroupContextMigration: DatabaseMigrationDefinition = {
  name: "PersistConversationGroupContext",
  up: `
    CREATE TABLE conversation_group_contexts (
      group_id TEXT PRIMARY KEY NOT NULL CHECK (length(group_id) BETWEEN 1 AND 64 AND group_id NOT GLOB '*[^A-Za-z0-9_-]*'),
      revision TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))) CHECK (length(revision) = 32),
      brief TEXT NOT NULL DEFAULT '' CHECK (length(brief) <= 8000 AND instr(brief, char(0)) = 0),
      decisions TEXT NOT NULL DEFAULT '' CHECK (length(decisions) <= 8000 AND instr(decisions, char(0)) = 0)
    );
    INSERT INTO conversation_group_contexts(group_id)
      SELECT DISTINCT group_id FROM conversations WHERE group_id IS NOT NULL;

    CREATE TABLE conversation_group_assignments (
      conversation_id TEXT PRIMARY KEY NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      group_id TEXT NOT NULL REFERENCES conversation_group_contexts(group_id) ON DELETE CASCADE,
      owner TEXT NOT NULL CHECK (length(owner) <= 120 AND instr(owner, char(0)) = 0),
      branch TEXT NOT NULL CHECK (length(branch) <= 255 AND instr(branch, char(0)) = 0),
      pull_request_url TEXT NOT NULL CHECK (length(pull_request_url) <= 512 AND instr(pull_request_url, char(0)) = 0)
    );
    CREATE INDEX conversation_group_assignments_group_idx ON conversation_group_assignments(group_id);

    CREATE TRIGGER conversation_group_context_insert AFTER INSERT ON conversations
    WHEN NEW.group_id IS NOT NULL BEGIN
      INSERT INTO conversation_group_contexts(group_id) VALUES(NEW.group_id)
        ON CONFLICT(group_id) DO UPDATE SET revision = lower(hex(randomblob(16)));
    END;
    CREATE TRIGGER conversation_group_context_join AFTER UPDATE OF group_id ON conversations
    WHEN NEW.group_id IS NOT NULL AND NEW.group_id IS NOT OLD.group_id BEGIN
      INSERT INTO conversation_group_contexts(group_id) VALUES(NEW.group_id)
        ON CONFLICT(group_id) DO UPDATE SET revision = lower(hex(randomblob(16)));
    END;
    CREATE TRIGGER conversation_group_context_leave AFTER UPDATE OF group_id, project_id ON conversations
    WHEN OLD.group_id IS NOT NULL AND (NEW.group_id IS NOT OLD.group_id OR NEW.project_id IS NOT OLD.project_id) BEGIN
      DELETE FROM conversation_group_assignments WHERE conversation_id = OLD.id;
      DELETE FROM conversation_group_contexts WHERE group_id = OLD.group_id
        AND NOT EXISTS (SELECT 1 FROM conversations WHERE group_id = OLD.group_id);
      UPDATE conversation_group_contexts SET revision = lower(hex(randomblob(16))) WHERE group_id = OLD.group_id;
    END;
    CREATE TRIGGER conversation_group_context_delete AFTER DELETE ON conversations
    WHEN OLD.group_id IS NOT NULL BEGIN
      DELETE FROM conversation_group_contexts WHERE group_id = OLD.group_id
        AND NOT EXISTS (SELECT 1 FROM conversations WHERE group_id = OLD.group_id);
      UPDATE conversation_group_contexts SET revision = lower(hex(randomblob(16))) WHERE group_id = OLD.group_id;
    END;
  `,
};
