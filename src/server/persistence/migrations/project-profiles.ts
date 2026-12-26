import type { DatabaseMigrationDefinition } from "./catalog";

export const PROJECT_PROFILES_SCHEMA_VERSION = 138;

export const projectProfilesMigration: DatabaseMigrationDefinition = {
  name: "PersistProjectProfiles",
  up: `
    CREATE TABLE IF NOT EXISTS project_profiles (
      id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
      name TEXT NOT NULL
        CHECK (
          length(name) BETWEEN 1 AND 40
          AND trim(name) <> ''
          AND instr(name, char(0)) = 0
          AND instr(name, char(10)) = 0
          AND instr(name, char(13)) = 0
        ),
      color TEXT NOT NULL
        CHECK (color IN ('red', 'orange', 'amber', 'green', 'teal', 'blue', 'violet', 'pink')),
      position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 23),
      created_at TEXT NOT NULL CHECK (length(created_at) BETWEEN 20 AND 40),
      updated_at TEXT NOT NULL CHECK (length(updated_at) BETWEEN 20 AND 40)
    );
    CREATE INDEX IF NOT EXISTS project_profiles_position_idx
      ON project_profiles(position ASC, id ASC);
    CREATE TRIGGER IF NOT EXISTS project_profiles_count_limit
      BEFORE INSERT ON project_profiles
      WHEN (SELECT COUNT(*) FROM project_profiles) >= 24
      BEGIN
        SELECT RAISE(ABORT, 'project profile count limit exceeded');
      END;
    CREATE TABLE IF NOT EXISTS project_profile_projects (
      profile_id TEXT NOT NULL
        REFERENCES project_profiles(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL
        REFERENCES projects(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 499),
      PRIMARY KEY (profile_id, project_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS project_profile_projects_project_idx
      ON project_profile_projects(project_id);
  `,
};
