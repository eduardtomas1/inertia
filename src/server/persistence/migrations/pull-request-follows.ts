import type { DatabaseMigrationDefinition } from "./catalog";

export const PULL_REQUEST_FOLLOWS_SCHEMA_VERSION = 141;

export const pullRequestFollowsMigration: DatabaseMigrationDefinition = {
  name: "PersistPullRequestFollows",
  up: `
    CREATE TABLE pull_request_follows (
      conversation_id TEXT PRIMARY KEY NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      link_id TEXT NOT NULL UNIQUE CHECK (length(link_id) = 36),
      host TEXT NOT NULL CHECK (host = 'github.com'),
      repository TEXT NOT NULL COLLATE NOCASE CHECK (length(repository) BETWEEN 3 AND 256),
      number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 2147483647),
      next_poll_at INTEGER CHECK (next_poll_at IS NULL OR next_poll_at >= 0),
      status_json TEXT NOT NULL CHECK (length(status_json) BETWEEN 2 AND 65536 AND json_valid(status_json))
    );
    CREATE INDEX pull_request_follows_due_idx ON pull_request_follows(next_poll_at, repository, number)
      WHERE next_poll_at IS NOT NULL;
    CREATE INDEX pull_request_follows_identity_idx ON pull_request_follows(host, repository, number);
    CREATE TRIGGER pull_request_follows_detach
      AFTER UPDATE OF archived_at, project_id, worktree_path ON conversations
      WHEN NEW.archived_at IS NOT NULL OR NEW.project_id IS NOT OLD.project_id OR NEW.worktree_path IS NOT OLD.worktree_path
      BEGIN
        DELETE FROM pull_request_follows WHERE conversation_id = OLD.id;
      END;
  `,
};
