import type { DatabaseMigrationDefinition } from "./catalog";

export const WORKTREE_SETUP_SCHEMA_VERSION = 143;

export const worktreeSetupMigration: DatabaseMigrationDefinition = {
  name: "PersistWorktreeSetup",
  up: `
    ALTER TABLE projects ADD COLUMN worktree_setup_json TEXT
      CHECK (worktree_setup_json IS NULL OR (
        length(CAST(worktree_setup_json AS BLOB)) BETWEEN 1 AND 32768
        AND json_valid(worktree_setup_json)
      ));
    ALTER TABLE conversation_worktree_ownership ADD COLUMN setup_digest TEXT
      CHECK (setup_digest IS NULL OR length(setup_digest) = 64);
    ALTER TABLE conversation_worktree_ownership ADD COLUMN setup_attempt INTEGER NOT NULL DEFAULT 0
      CHECK (setup_attempt >= 0);
    ALTER TABLE conversation_worktree_ownership ADD COLUMN setup_state TEXT
      CHECK (setup_state IS NULL OR setup_state IN ('pending', 'running', 'failed', 'succeeded', 'skipped'));
    ALTER TABLE conversation_worktree_ownership ADD COLUMN setup_failure TEXT
      CHECK (setup_failure IS NULL OR length(setup_failure) BETWEEN 1 AND 64);
    CREATE INDEX conversation_worktree_setup_incomplete_idx
      ON conversation_worktree_ownership (conversation_id, setup_digest, setup_attempt, setup_state, setup_failure)
      WHERE owns_worktree = 1 AND creation_state = 'created' AND setup_state IN ('pending', 'running', 'failed');
  `,
};
