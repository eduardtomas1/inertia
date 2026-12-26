import { randomUUID } from "node:crypto";
import { copyFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import { REQUIRED_TABLES_BY_SCHEMA_VERSION } from "../../src/server/persistence/database-recovery-required-tables";
import { CURRENT_DATABASE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/catalog";
import { PROJECT_PROFILES_SCHEMA_VERSION } from "../../src/server/persistence/migrations/project-profiles";
import { migrateRuntimeDatabase } from "../../src/server/persistence/migrations/runtime-catalog";
import {
  ProjectProfileRepository,
  ProjectProfileRepositoryError,
} from "../../src/server/persistence/project-profile-repository";
import { createProjectProfileCommandHandler } from "../../src/server/runtime/commands/project-profile-commands";
import { publicRuntimeError, userCorrectableRuntimeError } from "../../src/server/runtime-errors";
import type { ClientCommand } from "../../src/shared/contracts";
import { clientCommandSchema } from "../../src/shared/contracts/client-command";
import { MAX_PROJECT_PROFILES } from "../../src/shared/project-profiles";

const stores: RuntimeStore[] = [];
const databases: Database.Database[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  for (const database of databases.splice(0)) database.close();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "inertia-project-profiles-"));
  directories.push(directory);
  return directory;
}

async function openStore() {
  const directory = await temporaryDirectory();
  const workspacePath = join(directory, "workspace");
  await mkdir(workspacePath);
  const store = new RuntimeStore(join(directory, "inertia.sqlite"), workspacePath, { recoverInterruptedRuns: false });
  stores.push(store);
  const project = async (name: string) => {
    const path = join(directory, name);
    await mkdir(path);
    return store.createProject(name, path);
  };
  return { store, project };
}

describe("project profile storage", () => {
  it("keeps profiles in order with their ordered projects and renumbers after a delete", async () => {
    const { store, project } = await openStore();
    const [alpha, beta, gamma] = [await project("alpha"), await project("beta"), await project("gamma")];
    const profiles = store.projectProfiles;
    const work = profiles.create(randomUUID(), { name: "  Work  ", color: "red", projectIds: [beta.id, alpha.id] });
    const home = profiles.create(randomUUID(), { name: "Home", color: "orange", projectIds: [] });
    const lab = profiles.create(randomUUID(), { name: "Lab", color: "teal", projectIds: [gamma.id] });

    expect(work).toMatchObject({ name: "Work", color: "red", projectIds: [beta.id, alpha.id], position: 0 });
    expect(profiles.list().map(({ name, position }) => [name, position])).toEqual([["Work", 0], ["Home", 1], ["Lab", 2]]);

    profiles.update(work.id, { color: "violet" });
    expect(profiles.list()[0]).toMatchObject({ name: "Work", color: "violet", projectIds: [beta.id, alpha.id] });
    profiles.update(home.id, { name: "Personal" });
    expect(profiles.list()[1]).toMatchObject({ name: "Personal", color: "orange", projectIds: [] });

    profiles.move(lab.id, -1);
    profiles.move(lab.id, -1);
    expect(profiles.list().map(({ name, position }) => [name, position])).toEqual([["Lab", 0], ["Work", 1], ["Personal", 2]]);
    profiles.move(lab.id, -1);
    profiles.move(home.id, 1);
    expect(profiles.list().map(({ name, position }) => [name, position])).toEqual([["Lab", 0], ["Work", 1], ["Personal", 2]]);

    profiles.delete(work.id);
    expect(profiles.list().map(({ name, position }) => [name, position])).toEqual([["Lab", 0], ["Personal", 1]]);
    expect(store.shellSnapshot().projectProfiles).toEqual(profiles.list());
  });

  it("lets a project sit in several profiles and drops its memberships when the project is removed", async () => {
    const { store, project } = await openStore();
    const [alpha, beta] = [await project("alpha"), await project("beta")];
    const profiles = store.projectProfiles;
    const first = profiles.create(randomUUID(), { name: "First", color: "red", projectIds: [alpha.id, beta.id] });
    const second = profiles.create(randomUUID(), { name: "Second", color: "blue", projectIds: [beta.id] });

    store.removeProject(beta.id);

    expect(profiles.list().map(({ id, projectIds }) => [id, projectIds])).toEqual([
      [first.id, [alpha.id]],
      [second.id, []],
    ]);
  });

  it("adds and removes one project at a time, so edits made from stale lists all land", async () => {
    const { store, project } = await openStore();
    const [alpha, beta, gamma] = [await project("alpha"), await project("beta"), await project("gamma")];
    const profiles = store.projectProfiles;
    const work = profiles.create(randomUUID(), { name: "Work", color: "red", projectIds: [] });

    profiles.addProject(work.id, alpha.id);
    profiles.addProject(work.id, beta.id);
    profiles.addProject(work.id, alpha.id);
    expect(profiles.list()[0]?.projectIds).toEqual([alpha.id, beta.id]);

    profiles.removeProject(work.id, alpha.id);
    profiles.removeProject(work.id, alpha.id);
    profiles.addProject(work.id, gamma.id);
    profiles.addProject(work.id, alpha.id);
    expect(profiles.list()[0]?.projectIds).toEqual([beta.id, gamma.id, alpha.id]);
    expect(store.shellSnapshot().projectProfiles?.[0]?.projectIds).toEqual([beta.id, gamma.id, alpha.id]);

    expect(() => profiles.addProject(work.id, randomUUID())).toThrow("A project in this profile no longer exists.");
    expect(() => profiles.addProject(randomUUID(), alpha.id)).toThrow("The profile no longer exists.");
    expect(() => profiles.removeProject(randomUUID(), alpha.id)).toThrow("The profile no longer exists.");
    expect(() => profiles.move(randomUUID(), 1)).toThrow("The profile no longer exists.");
  });

  it("refuses unknown projects, duplicate identities and invalid drafts", async () => {
    const { store, project } = await openStore();
    const alpha = await project("alpha");
    const profiles = store.projectProfiles;
    const profileId = randomUUID();
    profiles.create(profileId, { name: "Work", color: "red", projectIds: [alpha.id] });

    expect(() => profiles.create(profileId, { name: "Again", color: "red", projectIds: [] }))
      .toThrow(ProjectProfileRepositoryError);
    expect(() => profiles.create(randomUUID(), { name: "Ghost", color: "red", projectIds: [randomUUID()] }))
      .toThrow("A project in this profile no longer exists.");
    expect(profiles.list()[0]?.projectIds).toEqual([alpha.id]);
    expect(() => profiles.update(profileId, { name: "   " })).toThrow(ProjectProfileRepositoryError);
    expect(() => profiles.update(profileId, { color: "magenta" as never })).toThrow(ProjectProfileRepositoryError);
    expect(() => profiles.update(randomUUID(), { name: "Nobody" })).toThrow("The profile no longer exists.");
    expect(() => profiles.delete(randomUUID())).toThrow("The profile no longer exists.");

    const failure = (() => {
      try { profiles.delete(randomUUID()); } catch (error) { return error; }
      return null;
    })();
    expect(publicRuntimeError(failure)).toBe("The profile no longer exists.");
    expect(userCorrectableRuntimeError(failure)).toBe(true);
  });

  it("stops at the profile limit in the repository and in the table", async () => {
    const { store } = await openStore();
    const profiles = store.projectProfiles;
    for (let index = 0; index < MAX_PROJECT_PROFILES; index += 1) {
      profiles.create(randomUUID(), { name: `Profile ${index + 1}`, color: "green", projectIds: [] });
    }
    expect(() => profiles.create(randomUUID(), { name: "One more", color: "green", projectIds: [] }))
      .toThrow(`Profiles are limited to ${MAX_PROJECT_PROFILES}.`);
    expect(profiles.list()).toHaveLength(MAX_PROJECT_PROFILES);
  });

  it("routes the six commands through the repository as snapshot mutations", async () => {
    const { store, project } = await openStore();
    const alpha = await project("alpha");
    const handler = createProjectProfileCommandHandler({ store });
    const socket = {} as Parameters<typeof handler>[0];
    const run = (command: { type: string; payload: unknown }) =>
      handler(socket, clientCommandSchema.parse({ ...command, requestId: randomUUID() }) as ClientCommand);
    expect(handler.commandTypes).toEqual([
      "project-profile.create",
      "project-profile.update",
      "project-profile.delete",
      "project-profile.project.add",
      "project-profile.project.remove",
      "project-profile.move",
    ]);
    const [first, second] = [randomUUID(), randomUUID()];
    await expect(run({ type: "project-profile.create", payload: { profileId: first, name: "Work", color: "red", projectIds: [alpha.id] } })).resolves.toBe("mutation");
    await expect(run({ type: "project-profile.create", payload: { profileId: second, name: "Home", color: "orange", projectIds: [] } })).resolves.toBe("mutation");
    await expect(run({ type: "project-profile.update", payload: { profileId: second, name: "Personal" } })).resolves.toBe("mutation");
    await expect(run({ type: "project-profile.project.add", payload: { profileId: second, projectId: alpha.id } })).resolves.toBe("mutation");
    await expect(run({ type: "project-profile.project.remove", payload: { profileId: first, projectId: alpha.id } })).resolves.toBe("mutation");
    await expect(run({ type: "project-profile.move", payload: { profileId: second, offset: -1 } })).resolves.toBe("mutation");
    expect(store.projectProfiles.list()).toMatchObject([
      { id: second, name: "Personal", projectIds: [alpha.id], position: 0 },
      { id: first, name: "Work", projectIds: [], position: 1 },
    ]);
    await expect(run({ type: "project-profile.delete", payload: { profileId: first } })).resolves.toBe("mutation");
    expect(store.projectProfiles.list()).toMatchObject([{ id: second, name: "Personal", projectIds: [alpha.id], position: 0 }]);

    expect(clientCommandSchema.safeParse({ requestId: randomUUID(), type: "project-profile.update", payload: { profileId: second } }).success).toBe(false);
    expect(clientCommandSchema.safeParse({ requestId: randomUUID(), type: "project-profile.update", payload: { profileId: second, projectIds: [alpha.id] } }).success).toBe(false);
    expect(clientCommandSchema.safeParse({ requestId: randomUUID(), type: "project-profile.move", payload: { profileId: second, offset: 2 } }).success).toBe(false);
    expect(clientCommandSchema.safeParse({ requestId: randomUUID(), type: "project-profile.create", payload: { profileId: second, name: "Line\nbreak", color: "red", projectIds: [] } }).success).toBe(false);
    expect(clientCommandSchema.safeParse({ requestId: randomUUID(), type: "project-profile.create", payload: { profileId: second, name: "Twice", color: "red", projectIds: [alpha.id, alpha.id] } }).success).toBe(false);
  });
});

describe("PersistProjectProfiles migration", () => {
  async function databaseBeforeProfiles(): Promise<Database.Database> {
    const path = join(await temporaryDirectory(), "runtime.sqlite");
    copyFileSync(resolve("tests/fixtures/database/v0.0.6.sqlite"), path);
    const database = new Database(path);
    databases.push(database);
    database.pragma("foreign_keys = ON");
    migrateRuntimeDatabase(database, PROJECT_PROFILES_SCHEMA_VERSION - 1);
    return database;
  }

  it("upgrades an older database without profiles and enforces the tables' constraints", async () => {
    expect(CURRENT_DATABASE_SCHEMA_VERSION).toBeGreaterThanOrEqual(PROJECT_PROFILES_SCHEMA_VERSION);
    expect(REQUIRED_TABLES_BY_SCHEMA_VERSION).toContainEqual([
      PROJECT_PROFILES_SCHEMA_VERSION,
      ["project_profiles", "project_profile_projects"],
    ]);
    const database = await databaseBeforeProfiles();
    const tables = () => database
      .prepare("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('project_profiles', 'project_profile_projects')")
      .pluck().get();
    expect(tables()).toBe(0);
    const projectsBefore = database.prepare("SELECT COUNT(*) FROM projects").pluck().get();

    migrateRuntimeDatabase(database, PROJECT_PROFILES_SCHEMA_VERSION);

    expect(tables()).toBe(2);
    expect(database.prepare("SELECT COUNT(*) FROM projects").pluck().get()).toBe(projectsBefore);
    const repository = new ProjectProfileRepository(database, () => "2026-12-26T10:00:00.000Z");
    expect(repository.list()).toEqual([]);
    const projectId = database.prepare("SELECT id FROM projects ORDER BY rowid LIMIT 1").pluck().get() as string;
    const profile = repository.create(randomUUID(), { name: "Work", color: "blue", projectIds: [] });
    expect(repository.list()).toEqual([profile]);

    const insertProfile = database.prepare(
      "INSERT INTO project_profiles (id, name, color, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const timestamp = "2026-12-26T10:00:00.000Z";
    expect(() => insertProfile.run(randomUUID(), "Loud", "magenta", 1, timestamp, timestamp)).toThrow(/CHECK/u);
    expect(() => insertProfile.run(randomUUID(), " ", "red", 1, timestamp, timestamp)).toThrow(/CHECK/u);
    expect(() => insertProfile.run(randomUUID(), "Far", "red", MAX_PROJECT_PROFILES, timestamp, timestamp)).toThrow(/CHECK/u);
    const insertMember = database.prepare(
      "INSERT INTO project_profile_projects (profile_id, project_id, position) VALUES (?, ?, ?)",
    );
    insertMember.run(profile.id, projectId, 0);
    expect(() => insertMember.run(profile.id, "no-such-project", 1)).toThrow(/FOREIGN KEY/u);
    expect(() => insertMember.run(randomUUID(), projectId, 0)).toThrow(/FOREIGN KEY/u);
    expect(() => insertMember.run(profile.id, projectId, 1)).toThrow(/UNIQUE|PRIMARY KEY/u);
    expect(database.prepare("SELECT COUNT(*) FROM project_profile_projects").pluck().get()).toBe(1);

    database.prepare("DELETE FROM project_profiles WHERE id = ?").run(profile.id);
    expect(database.prepare("SELECT COUNT(*) FROM project_profile_projects").pluck().get()).toBe(0);
  });
});
