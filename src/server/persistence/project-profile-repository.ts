import type Database from "better-sqlite3";

import {
  MAX_PROJECT_PROFILE_PROJECTS,
  MAX_PROJECT_PROFILES,
  projectProfileDraftSchema,
  projectProfileSchema,
  type ProjectProfile,
  type ProjectProfileDraft,
} from "../../shared/project-profiles";

import { cachedStatement } from "./statement-cache";

interface ProjectProfileRow {
  id: string;
  name: string;
  color: string;
  position: number;
  created_at: string;
  updated_at: string;
}

interface ProjectProfileMemberRow {
  profile_id: string;
  project_id: string;
}

export class ProjectProfileRepositoryError extends Error {}

function parseDraft(input: ProjectProfileDraft): ProjectProfileDraft {
  const parsed = projectProfileDraftSchema.safeParse(input);
  if (!parsed.success) {
    throw new ProjectProfileRepositoryError(
      parsed.error.issues[0]?.message ?? "The profile is invalid.",
    );
  }
  return parsed.data;
}

export class ProjectProfileRepository {
  constructor(
    private readonly database: Database.Database,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  list(): ProjectProfile[] {
    const rows = cachedStatement(this.database, `
      SELECT id, name, color, position, created_at, updated_at
      FROM project_profiles
      ORDER BY position ASC, id ASC
    `).all() as ProjectProfileRow[];
    if (rows.length === 0) return [];
    const members = new Map<string, string[]>();
    for (const member of cachedStatement(this.database, `
      SELECT profile_id, project_id
      FROM project_profile_projects
      ORDER BY profile_id ASC, position ASC, project_id ASC
    `).all() as ProjectProfileMemberRow[]) {
      const projectIds = members.get(member.profile_id);
      if (projectIds) projectIds.push(member.project_id);
      else members.set(member.profile_id, [member.project_id]);
    }
    return rows.map((row) => projectProfileSchema.parse({
      id: row.id,
      name: row.name,
      color: row.color,
      projectIds: members.get(row.id) ?? [],
      position: row.position,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  create(profileId: string, input: ProjectProfileDraft): ProjectProfile {
    const draft = parseDraft(input);
    return this.database.transaction(() => {
      const current = this.list();
      if (current.length >= MAX_PROJECT_PROFILES) {
        throw new ProjectProfileRepositoryError(
          `Profiles are limited to ${MAX_PROJECT_PROFILES}.`,
        );
      }
      if (current.some(({ id }) => id === profileId)) {
        throw new ProjectProfileRepositoryError("That profile already exists.");
      }
      this.assertProjectsExist(draft.projectIds);
      const timestamp = this.now();
      const profile = projectProfileSchema.parse({
        ...draft,
        id: profileId,
        position: current.length,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      cachedStatement(this.database, `
        INSERT INTO project_profiles (id, name, color, position, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(profile.id, profile.name, profile.color, profile.position, timestamp, timestamp);
      this.writeMembers(profile.id, profile.projectIds);
      return profile;
    })();
  }

  update(
    profileId: string,
    update: Partial<Pick<ProjectProfileDraft, "name" | "color">>,
  ): ProjectProfile {
    return this.database.transaction(() => {
      const existing = this.require(profileId);
      const draft = parseDraft({
        name: update.name ?? existing.name,
        color: update.color ?? existing.color,
        projectIds: existing.projectIds,
      });
      const next = projectProfileSchema.parse({
        ...existing,
        ...draft,
        updatedAt: this.now(),
      });
      cachedStatement(this.database, `
        UPDATE project_profiles SET name = ?, color = ?, updated_at = ? WHERE id = ?
      `).run(next.name, next.color, next.updatedAt, profileId);
      return next;
    })();
  }

  addProject(profileId: string, projectId: string): void {
    this.database.transaction(() => {
      const { projectIds } = this.require(profileId);
      if (projectIds.includes(projectId)) return;
      if (projectIds.length >= MAX_PROJECT_PROFILE_PROJECTS) {
        throw new ProjectProfileRepositoryError(
          `A profile is limited to ${MAX_PROJECT_PROFILE_PROJECTS} projects.`,
        );
      }
      this.assertProjectsExist([projectId]);
      this.replaceMembers(profileId, [...projectIds, projectId]);
    })();
  }

  removeProject(profileId: string, projectId: string): void {
    this.database.transaction(() => {
      const { projectIds } = this.require(profileId);
      if (!projectIds.includes(projectId)) return;
      this.replaceMembers(profileId, projectIds.filter((candidate) => candidate !== projectId));
    })();
  }

  delete(profileId: string): void {
    this.database.transaction(() => {
      this.require(profileId);
      cachedStatement(this.database, "DELETE FROM project_profiles WHERE id = ?").run(profileId);
      this.writePositions(this.list().map(({ id }) => id));
    })();
  }

  move(profileId: string, offset: 1 | -1): void {
    this.database.transaction(() => {
      this.require(profileId);
      const order = this.list().map(({ id }) => id);
      const index = order.indexOf(profileId);
      const target = index + offset;
      if (target < 0 || target >= order.length) return;
      [order[index], order[target]] = [order[target]!, order[index]!];
      this.writePositions(order);
    })();
  }

  private require(profileId: string): ProjectProfile {
    const profile = this.list().find(({ id }) => id === profileId);
    if (!profile) throw new ProjectProfileRepositoryError("The profile no longer exists.");
    return profile;
  }

  private assertProjectsExist(projectIds: readonly string[]): void {
    const exists = cachedStatement(this.database, "SELECT 1 FROM projects WHERE id = ?");
    if (projectIds.some((projectId) => exists.get(projectId) === undefined)) {
      throw new ProjectProfileRepositoryError("A project in this profile no longer exists.");
    }
  }

  private replaceMembers(profileId: string, projectIds: readonly string[]): void {
    cachedStatement(
      this.database,
      "DELETE FROM project_profile_projects WHERE profile_id = ?",
    ).run(profileId);
    this.writeMembers(profileId, projectIds);
    cachedStatement(
      this.database,
      "UPDATE project_profiles SET updated_at = ? WHERE id = ?",
    ).run(this.now(), profileId);
  }

  private writeMembers(profileId: string, projectIds: readonly string[]): void {
    const insert = cachedStatement(this.database, `
      INSERT INTO project_profile_projects (profile_id, project_id, position)
      VALUES (?, ?, ?)
    `);
    projectIds.forEach((projectId, position) => insert.run(profileId, projectId, position));
  }

  private writePositions(profileIds: readonly string[]): void {
    const update = cachedStatement(
      this.database,
      "UPDATE project_profiles SET position = ? WHERE id = ?",
    );
    profileIds.forEach((id, position) => update.run(position, id));
  }
}
