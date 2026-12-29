import type { DatabaseMigrationDefinition } from "./catalog";

export const REVIEW_TEAMS_SCHEMA_VERSION = 142;

export const reviewTeamsMigration: DatabaseMigrationDefinition = {
  name: "PersistReviewTeams",
  up: `
    CREATE TABLE review_teams (
      id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) BETWEEN 1 AND 80),
      revision INTEGER NOT NULL CHECK (revision >= 1),
      members_json TEXT NOT NULL CHECK (
        length(CAST(members_json AS BLOB)) <= 16384
        AND json_valid(members_json) AND json_type(members_json) = 'array'
        AND json_array_length(members_json) BETWEEN 1 AND 6
      ),
      UNIQUE (project_id, name)
    );
    CREATE TRIGGER review_teams_limit BEFORE INSERT ON review_teams
      WHEN (SELECT count(*) FROM review_teams WHERE project_id = NEW.project_id) >= 16
      BEGIN
        SELECT RAISE(ABORT, 'Review team limit reached');
      END;

    CREATE TABLE review_team_runs (
      id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      repository_path TEXT NOT NULL CHECK (length(repository_path) BETWEEN 1 AND 4096),
      report_json TEXT NOT NULL CHECK (
        length(CAST(report_json AS BLOB)) <= 262144
        AND json_valid(report_json) AND json_type(report_json) = 'object'
      )
    );
    CREATE INDEX review_team_runs_conversation_idx ON review_team_runs(conversation_id);
    CREATE INDEX review_team_runs_active_idx ON review_team_runs(id)
      WHERE instr(report_json, '"status":"running"') > 0;
    CREATE TRIGGER review_team_runs_retention AFTER INSERT ON review_team_runs
      BEGIN
        DELETE FROM review_team_runs WHERE rowid IN (
          SELECT rowid FROM review_team_runs WHERE conversation_id = NEW.conversation_id
          ORDER BY rowid DESC LIMIT -1 OFFSET 5
        );
      END;
  `,
};
