import { describe, expect, it } from "vitest";

import { clientCommandSchema } from "../../src/shared/contracts";
import { serverEventSchema } from "../../src/shared/contracts/server-event-schema";
import {
  combinedReviewFindings, expandReviewers, MAX_REVIEW_FINDINGS, MAX_TEAM_REVIEWERS,
  reviewTeamDraftSchema, reviewTeamReportSchema, sameReviewPin, type ReviewSource,
} from "../../src/shared/review-teams";
import { releaseReport, releaseTeam, reviewFinding, reviewPin, reviewScope, reviewer } from "../support/review-team-fixture";

const requestId = crypto.randomUUID();
const runId = crypto.randomUUID();
const authorityRef = crypto.randomUUID();
const team = { id: releaseTeam.id, revision: releaseTeam.revision };
const repository = { ...reviewScope, authorityRef };
const start = { ...repository, runId, expected: reviewPin, team, expectedClaudeBudgetUsd: null };
const draft = { name: releaseTeam.name, members: releaseTeam.members };
const command = (type: string, payload: unknown) =>
  clientCommandSchema.safeParse({ type: `review.team.${type}`, requestId, payload }).success;
const response = (result: unknown) => serverEventSchema.safeParse({ type: "request.result", requestId, result }).success;

describe("review team contracts", () => {
  it("only accepts narrow, fully scoped command shapes", () => {
    for (const [type, payload] of [
      ["read", reviewScope],
      ["inspect", { ...repository, source: { kind: "branch", base: "refs/heads/main" } }],
      ["save", { ...reviewScope, draft, expected: team }],
      ["delete", { ...reviewScope, expected: team }],
      ["start", start],
      ["cancel", { ...reviewScope, runId }],
      ["draft", { ...repository, runId, findings: [0] }],
    ] as const) {
      expect(command(type, payload)).toBe(true);
      expect(command(type, { ...payload, access: "full" })).toBe(false);
      expect(command(type, { ...payload, conversationId: undefined })).toBe(false);
      for (const repositoryPath of ["../other", "x/../y", "/tmp/repo", "C:/repo", "bad\\path", "./x", "x//y", "x\u0000y"]) {
        expect(command(type, { ...payload, repositoryPath })).toBe(false);
      }
    }
    for (const findings of [[], [-1], [1, 1], [MAX_TEAM_REVIEWERS * MAX_REVIEW_FINDINGS], [1.5], [reviewFinding]]) {
      expect(command("draft", { ...repository, runId, findings })).toBe(false);
    }
    expect(command("start", { ...start, expected: { ...reviewPin, head: "HEAD" } })).toBe(false);
    expect(command("start", { ...start, team: releaseTeam })).toBe(false);
    expect(command("start", { ...start, patch: "supplied by the caller" })).toBe(false);
    expect(command("start", { ...start, expectedClaudeBudgetUsd: 1.99 })).toBe(true);
    expect(command("start", { ...start, expectedClaudeBudgetUsd: 10_001 })).toBe(false);
    expect(command("start", { ...start, expectedClaudeBudgetUsd: undefined })).toBe(false);
    expect(command("inspect", { ...repository, source: { kind: "branch", base: "--stat" } })).toBe(false);
  });

  it("does not accept defaults, write or execution options, injected instructions, or seven reviewers", () => {
    const member = reviewer();
    for (const modelId of ["", "provider-default", "default", "  default  ", "Invisible\nmodel"]) {
      expect(reviewTeamDraftSchema.safeParse({
        ...draft, members: [{ ...member, route: { ...member.route, modelId } }],
      }).success).toBe(false);
    }
    for (const patch of [
      { role: "A\nB" }, { count: 0 }, { count: 1.5 }, { count: 7 }, { role: "" }, { modelLabel: "" }, { backendRevision: -1 },
      { route: { ...member.route, fastMode: true } }, { route: { ...member.route, reasoningEffort: "" } },
      { route: { ...member.route, providerOptions: { access: "full" } } }, { script: "run" }, { grant: "write" },
    ]) expect(reviewTeamDraftSchema.safeParse({ ...draft, members: [{ ...member, ...patch }] }).success).toBe(false);
    expect(reviewTeamDraftSchema.safeParse({ ...draft, members: [{ ...member, count: 4 }, { ...member, count: 3 }] }).success).toBe(false);
    expect(expandReviewers({ ...draft, members: [{ ...member, count: 2 }] }).map(({ name }) => name)).toEqual(["Correctness 1", "Correctness 2"]);
  });

  it("rejects malformed or contradictory result payloads at the renderer boundary", () => {
    const report = releaseReport();
    const state = { kind: "review.team.state", report, activeRunId: null, teams: [releaseTeam], history: [] };
    const inspected = { kind: "review.team.inspection", branches: [], pin: reviewPin, head: reviewPin.head, reason: null };
    expect(response(state)).toBe(true);
    expect(response(inspected)).toBe(true);
    expect(response({ ...inspected, pin: null, reason: "No changes" })).toBe(true);
    expect(response({ ...inspected, pin: null })).toBe(false);
    expect(response({ ...inspected, head: "d".repeat(40) })).toBe(false);
    expect(response({ ...state, report: { ...report, reviewers: [{ status: "running" }] } })).toBe(false);
    expect(reviewTeamReportSchema.safeParse({ ...report, reviewers: [
      { status: "running" }, { status: "completed", reply: { summary: "X", findings: [reviewFinding], hidden: true } },
    ] }).success).toBe(false);
    expect(response({ kind: "review.team.draft", conversationId: reviewScope.conversationId, runId, text: "Verify" })).toBe(true);
    expect(response({ kind: "review.team.draft", conversationId: reviewScope.conversationId, runId, text: "X".repeat(20_001) })).toBe(false);
  });

  it("includes the source, checkout, commit, file count, byte count and content in stale checks", () => {
    const source: ReviewSource = { kind: "branch", base: "refs/heads/release" };
    const baseline = { ...reviewPin, source };
    expect(sameReviewPin(baseline, structuredClone(baseline))).toBe(true);
    for (const candidate of [
      { head: "c".repeat(40) }, { repositoryId: "c".repeat(64) }, { base: null }, { fingerprint: "a".repeat(64) },
      { files: 2 }, { bytes: 42 }, { source: { kind: "commit" } }, { source: { ...source, base: "refs/heads/next" } },
    ] as const) expect(sameReviewPin(baseline, { ...baseline, ...candidate })).toBe(false);
  });

  it("merges only matching evidence, preserves each source and ranks by severity", () => {
    const report = releaseReport();
    report.reviewers = [
      { status: "completed", reply: { summary: "First", findings: [
        { ...reviewFinding, line: 2, severity: "low" }, reviewFinding, reviewFinding,
        { ...reviewFinding, title: "Whitespace is miscounted" },
      ] } },
      { status: "completed", reply: { summary: "Second", findings: [
        { ...reviewFinding, severity: "high" },
        { ...reviewFinding, title: "Empty   input throws!", detail: "More evidence", severity: "high" },
        { ...reviewFinding, path: "other.ts", severity: "high" },
        { ...reviewFinding, detail: "An independent explanation." },
      ] } },
    ];
    const original = structuredClone(report);
    expect(combinedReviewFindings(report)).toMatchObject([
      { title: reviewFinding.title, severity: "high", detail: reviewFinding.detail, sources: [0, 1] },
      { title: "Empty   input throws!", severity: "high", detail: "More evidence", sources: [1] },
      { path: "other.ts", sources: [1] },
      { title: "Whitespace is miscounted", sources: [0] },
      { detail: "An independent explanation.", sources: [1] },
      { line: 2, sources: [0] },
    ]);
    expect(report).toEqual(original);
  });
});
