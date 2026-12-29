import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

import {
  MAX_REVIEW_TEAMS, reviewTeamDraftSchema, reviewTeamReportSchema, reviewTeamSchema,
  type ReviewTeam, type ReviewTeamDraft, type ReviewTeamRef, type ReviewTeamReport, type ReviewTeamState,
} from "../../shared/review-teams";
import { cachedStatement } from "./statement-cache";

export type ReviewTeamScope = Pick<ReviewTeamReport, "projectId" | "conversationId" | "repositoryPath">;
export class ReviewTeamStorageError extends Error {}

interface TeamRow {
  id: string;
  name: string;
  revision: number;
  members_json: string;
}

function storedTeam({ members_json, ...team }: TeamRow): ReviewTeam | null {
  try {
    return reviewTeamSchema.parse({ ...team, members: JSON.parse(members_json) as unknown });
  } catch {
    return null;
  }
}

function interruptedReport(report: ReviewTeamReport): ReviewTeamReport {
  return {
    ...report,
    reviewers: report.reviewers.map((reviewer) => reviewer.status === "running"
      ? { status: "failed", message: "The runtime stopped before this reviewer finished. Run the review again." }
      : reviewer),
  };
}

export class ReviewTeamRepository {
  private readonly reports = new Map<string, ReviewTeamReport | null>();

  constructor(private readonly database: Database.Database) {}

  private teamRows(projectId: string): TeamRow[] {
    return cachedStatement(this.database, `
      SELECT id, name, revision, members_json FROM review_teams WHERE project_id = ? ORDER BY name
    `).all(projectId) as TeamRow[];
  }

  list(projectId: string): ReviewTeam[] {
    return this.teamRows(projectId).flatMap((row) => storedTeam(row) ?? []);
  }

  requireTeam(projectId: string, expected: ReviewTeamRef): ReviewTeam {
    const row = cachedStatement(this.database, `
      SELECT id, name, revision, members_json FROM review_teams WHERE project_id = ? AND id = ? AND revision = ?
    `).get(projectId, expected.id, expected.revision) as TeamRow | undefined;
    const team = row && storedTeam(row);
    if (!team) {
      throw new ReviewTeamStorageError("This team changed or was deleted. Reload the teams and try again.");
    }
    return team;
  }

  save(projectId: string, input: ReviewTeamDraft, expected?: ReviewTeamRef): ReviewTeam {
    const draft = reviewTeamDraftSchema.parse(input);
    return this.database.transaction(() => {
      const current = this.teamRows(projectId);
      if (expected) this.requireTeam(projectId, expected);
      if (!expected && current.length >= MAX_REVIEW_TEAMS) {
        throw new ReviewTeamStorageError("A project can have up to 16 review teams.");
      }
      if (current.some((team) => team.id !== expected?.id && typeof team.name === "string" && team.name.toLowerCase() === draft.name.toLowerCase())) {
        throw new ReviewTeamStorageError("Choose a different name. This project already has a team with that name.");
      }
      const team = { ...draft, id: expected?.id ?? randomUUID(), revision: (expected?.revision ?? 0) + 1 };
      const members = JSON.stringify(team.members);
      if (expected) {
        cachedStatement(this.database, `
          UPDATE review_teams SET name = ?, members_json = ?, revision = ?
          WHERE id = ? AND project_id = ? AND revision = ?
        `).run(team.name, members, team.revision, team.id, projectId, expected.revision);
      } else {
        cachedStatement(this.database, `
          INSERT INTO review_teams (id, project_id, name, revision, members_json) VALUES (?, ?, ?, ?, ?)
        `).run(team.id, projectId, team.name, team.revision, members);
      }
      return team;
    }).immediate();
  }

  delete(projectId: string, expected: ReviewTeamRef): void {
    const result = cachedStatement(this.database,
      "DELETE FROM review_teams WHERE id = ? AND project_id = ? AND revision = ?",
    ).run(expected.id, projectId, expected.revision);
    if (result.changes !== 1) throw new ReviewTeamStorageError("This team changed or was deleted. Reload the teams and try again.");
  }

  begin(report: ReviewTeamReport): void {
    const checked = reviewTeamReportSchema.parse(report);
    const result = cachedStatement(this.database, `
      INSERT INTO review_team_runs (id, conversation_id, repository_path, report_json)
      SELECT ?, id, ?, ? FROM conversations WHERE id = ? AND project_id = ?
      ON CONFLICT(id) DO NOTHING
    `).run(checked.id, checked.repositoryPath, JSON.stringify(checked), checked.conversationId, checked.projectId);
    if (result.changes !== 1) throw new ReviewTeamStorageError("That review already started or its chat is unavailable.");
  }

  update(report: ReviewTeamReport): void {
    const checked = reviewTeamReportSchema.parse(report);
    const result = cachedStatement(this.database, `
      UPDATE review_team_runs SET report_json = ?
      WHERE id = ? AND conversation_id = ? AND repository_path = ?
    `).run(JSON.stringify(checked), checked.id, checked.conversationId, checked.repositoryPath);
    if (result.changes !== 1) throw new ReviewTeamStorageError("The review report is no longer available.");
  }

  private parseReport(raw: string): ReviewTeamReport | null {
    const cached = this.reports.get(raw);
    if (cached !== undefined) return cached;
    let report: ReviewTeamReport | null;
    try {
      report = reviewTeamReportSchema.parse(JSON.parse(raw) as unknown);
    } catch {
      report = null;
    }
    if (this.reports.size >= 5) this.reports.delete(this.reports.keys().next().value!);
    this.reports.set(raw, report);
    return report;
  }

  recoverInterrupted(): void {
    const rows = this.database.prepare(`
      SELECT id, conversation_id, repository_path, report_json FROM review_team_runs
      WHERE instr(report_json, '"status":"running"') > 0
    `).all() as Array<{ id: string; conversation_id: string; repository_path: string; report_json: string }>;
    for (const row of rows) {
      const report = this.parseReport(row.report_json);
      if (report?.id === row.id && report.conversationId === row.conversation_id && report.repositoryPath === row.repository_path) {
        this.update(interruptedReport(report));
      }
    }
  }

  hasRunningReports(): boolean {
    return Boolean(this.database.prepare(`
      SELECT 1 FROM review_team_runs WHERE instr(report_json, '"status":"running"') > 0 LIMIT 1
    `).get());
  }

  read(scope: ReviewTeamScope, activeRunId: string | null, runId?: string): ReviewTeamState {
    const rows = cachedStatement(this.database, `
      SELECT id, report_json FROM review_team_runs
      WHERE conversation_id = ? AND repository_path = ? ORDER BY rowid DESC LIMIT 5
    `).all(scope.conversationId, scope.repositoryPath) as Array<{ id: string; report_json: string }>;
    const history: ReviewTeamState["history"] = [];
    let report: ReviewTeamReport | null = null;
    for (const row of rows) {
      const item = this.parseReport(row.report_json);
      if (!item || item.id !== row.id || item.projectId !== scope.projectId
        || item.conversationId !== scope.conversationId || item.repositoryPath !== scope.repositoryPath) continue;
      history.push({ id: item.id, teamName: item.team.name, startedAt: item.startedAt, head: item.pin.head });
      if (report || (runId && item.id !== runId)) continue;
      report = structuredClone(item.id === activeRunId ? item : interruptedReport(item));
    }
    return { kind: "review.team.state", teams: this.list(scope.projectId), history, activeRunId, report };
  }
}
