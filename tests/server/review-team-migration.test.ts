import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { REVIEW_TEAMS_SCHEMA_VERSION, reviewTeamsMigration } from "../../src/server/persistence/migrations/review-teams";
import { ReviewTeamRepository } from "../../src/server/persistence/review-team-repository";
import { MAX_REVIEW_TEAMS, reviewTeamStateSchema } from "../../src/shared/review-teams";
import { releaseReport, releaseTeam, reviewScope } from "../support/review-team-fixture";

describe("saved review team migration", () => {
  let database: Database.Database;
  let teams: ReviewTeamRepository;
  const { projectId, conversationId } = reviewScope;
  const otherProject = crypto.randomUUID();
  const otherConversation = crypto.randomUUID();
  const draft = { name: releaseTeam.name, members: releaseTeam.members };

  beforeEach(() => {
    database = new Database(":memory:");
    database.pragma("foreign_keys = ON");
    database.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY);
      CREATE TABLE conversations (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE);
    `);
    database.prepare("INSERT INTO projects VALUES (?), (?)").run(projectId, otherProject);
    database.prepare("INSERT INTO conversations VALUES (?, ?), (?, ?)").run(conversationId, projectId, otherConversation, projectId);
    expect(REVIEW_TEAMS_SCHEMA_VERSION).toBe(142);
    expect(reviewTeamsMigration.name).toBe("PersistReviewTeams");
    if (typeof reviewTeamsMigration.up !== "string") throw new Error("Expected SQL migration.");
    database.exec(reviewTeamsMigration.up);
    teams = new ReviewTeamRepository(database);
  });

  afterEach(() => database.close());

  it("upgrades existing projects, shares teams across chats, and detects concurrent edits and deletions", () => {
    expect(teams.list(projectId)).toEqual([]);
    const team = teams.save(projectId, draft);
    expect(teams.read({ ...reviewScope, conversationId: otherConversation }, null).teams).toEqual([team]);
    expect(teams.list(otherProject)).toEqual([]);
    expect(() => teams.save(projectId, { ...draft, name: draft.name.toUpperCase() })).toThrow("different name");
    expect(() => teams.save(otherProject, draft, team)).toThrow("changed");
    const updated = teams.save(projectId, { ...draft, name: "Release blockers" }, team);
    expect(updated).toMatchObject({ id: team.id, name: "Release blockers", revision: 2 });
    expect(() => teams.save(projectId, draft, team)).toThrow("changed");
    expect(() => teams.delete(projectId, team)).toThrow("changed");
    const report = { ...releaseReport(), team: updated };
    teams.begin(report);
    teams.delete(projectId, updated);
    expect(teams.read(reviewScope, null)).toMatchObject({ teams: [], report });
    expect(() => teams.requireTeam(projectId, updated)).toThrow("deleted");
  });

  it("bounds projects, validates counts and rejects malformed or oversized raw records", () => {
    expect(() => teams.save(projectId, { ...draft, members: draft.members.map((member) => ({ ...member, count: 4 })) })).toThrow();
    const insert = database.prepare("INSERT INTO review_teams VALUES (?, ?, ?, 1, ?)");
    for (const invalid of ["[]", "NOT JSON", "{}", JSON.stringify(Array.from({ length: 7 }, () => ({}))), JSON.stringify(["⭐".repeat(8192)])]) {
      expect(() => insert.run(crypto.randomUUID(), projectId, draft.name, invalid)).toThrow();
    }
    for (let index = 0; index < MAX_REVIEW_TEAMS; index++) teams.save(projectId, { ...draft, name: `Group ${index}` });
    expect(() => teams.save(projectId, draft)).toThrow("16");
    expect(() => insert.run(crypto.randomUUID(), projectId, draft.name, JSON.stringify(draft.members))).toThrow("limit");
    expect(teams.save(otherProject, draft)).toMatchObject(draft);
  });

  it("keeps the active report and the four newest predecessors per chat and scopes access by repository", () => {
    const reports = Array.from({ length: 7 }, () => releaseReport());
    const sibling = { ...releaseReport(), conversationId: otherConversation };
    teams.begin(sibling);
    for (const report of reports) teams.begin(report);
    const latest = { ...releaseReport(), repositoryPath: "services/api" };
    latest.reviewers[0] = { status: "running" };
    teams.begin(latest);
    const previous = teams.read(reviewScope, null);
    expect(previous.history.map(({ id }) => id)).toEqual(reports.slice(-4).reverse().map(({ id }) => id));
    expect(teams.read(reviewScope, null, latest.id).report).toBeNull();
    expect(teams.read(reviewScope, null, reports[0]!.id).report).toBeNull();
    expect(teams.read(sibling, null).report).toEqual(sibling);
    expect(teams.read(latest, latest.id).report).toEqual(latest);
    expect(teams.read(latest, null).report?.reviewers).toEqual([
      { status: "failed", message: expect.stringContaining("runtime stopped") }, latest.reviewers[1],
    ]);
    latest.reviewers[0] = { status: "cancelled", message: "Stopped" };
    teams.update(latest);
    expect(reviewTeamStateSchema.parse(teams.read(latest, null)).report).toEqual(latest);
    expect(() => teams.begin(latest)).toThrow("already started");
    expect(() => teams.begin({ ...releaseReport(), projectId: otherProject })).toThrow("unavailable");
    expect(() => teams.update({ ...latest, conversationId: otherConversation })).toThrow("no longer available");
    expect(teams.read({ ...reviewScope, projectId: otherProject }, null).history).toEqual([]);
    expect(teams.read(reviewScope, null).history).toHaveLength(4);
  });

  it("isolates malformed stored teams and reports without exposing unrelated chats", () => {
    const saved = teams.save(projectId, draft);
    const broken = teams.save(projectId, { ...draft, name: "Old preset" });
    database.prepare("UPDATE review_teams SET members_json = '[{}]' WHERE id = ?").run(broken.id);
    expect(teams.list(projectId)).toEqual([saved]);
    expect(() => teams.requireTeam(projectId, broken)).toThrow("changed");
    const report = releaseReport();
    teams.begin(report);
    database.prepare("INSERT INTO review_team_runs VALUES (?, ?, ?, '{}')").run(crypto.randomUUID(), conversationId, ".");
    const first = teams.read(reviewScope, null);
    first.report!.reviewers[0] = { status: "cancelled", message: "Local change" };
    expect(teams.read(reviewScope, null).report).toEqual(report);
    expect(teams.read(reviewScope, null).history).toHaveLength(1);
    expect(teams.read({ ...reviewScope, projectId: otherProject }, null).report).toBeNull();
  });

  it("durably interrupts a running report once while retaining the other completed reviewers", () => {
    const report = releaseReport();
    report.reviewers[0] = { status: "running" };
    teams.begin(report);
    expect(teams.hasRunningReports()).toBe(true);
    teams.recoverInterrupted();
    expect(teams.hasRunningReports()).toBe(false);
    teams.recoverInterrupted();
    expect(new ReviewTeamRepository(database).read(reviewScope, report.id).report?.reviewers).toEqual([
      { status: "failed", message: expect.stringContaining("runtime stopped") }, report.reviewers[1],
    ]);
  });

  it("forgets chat reports on chat deletion and drops project presets on project deletion", () => {
    const team = teams.save(projectId, draft);
    teams.begin(releaseReport());
    database.prepare("DELETE FROM conversations WHERE id = ?").run(conversationId);
    expect(teams.read(reviewScope, null)).toMatchObject({ teams: [team], history: [], report: null });
    database.prepare("DELETE FROM projects WHERE id = ?").run(projectId);
    expect(teams.list(projectId)).toEqual([]);
    expect(database.pragma("foreign_key_check")).toEqual([]);
  });
});
