import { z } from "zod";

import { promptPresetRouteSchema } from "./prompt-presets";

export const MAX_REVIEW_TEAMS = 16;
export const MAX_TEAM_REVIEWERS = 6;
export const MAX_TEAM_REVIEW_FILES = 100;
export const MAX_TEAM_REVIEW_BYTES = 128 * 1024;
export const MAX_REVIEW_FINDINGS = 12;
export const TEAM_REVIEW_TIMEOUT_MS = 3 * 60_000;

const line = (max: number) => z.string().trim().min(1).max(max)
  .refine((value) => !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(value));
const id = z.string().uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const commit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u);
const teamName = line(80);
export function exactReviewModel(id: string): boolean {
  return id.length > 0 && id === id.trim() && !/^(?:provider-)?default$/iu.test(id);
}
const routeSchema = promptPresetRouteSchema.refine((value) =>
  value.fastMode === undefined && exactReviewModel(value.modelId) && value.reasoningEffort?.trim() !== "",
"Choose an exact model and a supported effort.");

export const reviewTeamMemberSchema = z.strictObject({
  role: line(100),
  count: z.number().int().min(1).max(MAX_TEAM_REVIEWERS),
  route: routeSchema,
  modelLabel: line(300),
  backendRevision: z.number().int().nonnegative(),
  backendUpdatedAt: z.string().datetime().optional(),
});
export type ReviewTeamMember = z.infer<typeof reviewTeamMemberSchema>;

export function reviewerCount(members: readonly ReviewTeamMember[]): number {
  return members.reduce((count, member) => count + member.count, 0);
}

const membersSchema = z.array(reviewTeamMemberSchema).min(1).max(MAX_TEAM_REVIEWERS)
  .refine((members) => reviewerCount(members) <= MAX_TEAM_REVIEWERS, "A team can have at most six reviewers.")
  .refine((members) => new TextEncoder().encode(JSON.stringify(members)).length <= 16_384, "The team is too large to save.");
export const reviewTeamDraftSchema = z.strictObject({ name: teamName, members: membersSchema });
export const reviewTeamRefSchema = z.strictObject({ id, revision: z.number().int().positive() });
export const reviewTeamSchema = reviewTeamDraftSchema.extend(reviewTeamRefSchema.shape);
export type ReviewTeamDraft = z.infer<typeof reviewTeamDraftSchema>;
export type ReviewTeamRef = z.infer<typeof reviewTeamRefSchema>;
export type ReviewTeam = z.infer<typeof reviewTeamSchema>;

const branch = line(1_024).refine((value) => /^refs\/(?:heads|remotes)\/.+/u.test(value));
export const reviewSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("changes") }),
  z.strictObject({ kind: z.literal("commit") }),
  z.strictObject({ kind: z.literal("branch"), base: branch }),
]);
export type ReviewSource = z.infer<typeof reviewSourceSchema>;

export const reviewPinSchema = z.strictObject({
  source: reviewSourceSchema,
  repositoryId: digest,
  head: commit,
  base: commit.nullable(),
  fingerprint: digest,
  files: z.number().int().min(1).max(MAX_TEAM_REVIEW_FILES),
  bytes: z.number().int().min(1).max(MAX_TEAM_REVIEW_BYTES),
});
export type ReviewPin = z.infer<typeof reviewPinSchema>;

export function sameReviewPin(left: ReviewPin, right: ReviewPin): boolean {
  return left.repositoryId === right.repositoryId && left.head === right.head
    && left.base === right.base && left.fingerprint === right.fingerprint
    && left.files === right.files && left.bytes === right.bytes && left.source.kind === right.source.kind
    && (left.source.kind !== "branch" || (right.source.kind === "branch" && left.source.base === right.source.base));
}

const findingSchema = z.strictObject({
  path: line(4_096).refine((path) => !path.startsWith("/") && !path.split("/").includes("..")),
  line: z.number().int().positive().nullable(),
  severity: z.enum(["high", "medium", "low"]),
  title: line(180),
  detail: line(1_000),
});
export type ReviewFinding = z.infer<typeof findingSchema>;
export const reviewerReplySchema = z.strictObject({
  summary: line(600),
  findings: z.array(findingSchema).max(MAX_REVIEW_FINDINGS),
});
const reviewerSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("running") }),
  z.strictObject({
    status: z.literal("completed"), reply: reviewerReplySchema, modelReported: z.literal(true).optional(),
    rejectedFindings: z.number().int().positive().max(MAX_REVIEW_FINDINGS).optional(),
  }),
  z.strictObject({ status: z.enum(["failed", "cancelled"]), message: line(500) }),
]);
export type ReviewerReport = z.infer<typeof reviewerSchema>;

export const reviewTeamReportSchema = z.strictObject({
  id,
  projectId: id,
  conversationId: id,
  repositoryPath: line(4_096),
  team: reviewTeamSchema,
  pin: reviewPinSchema,
  startedAt: z.iso.datetime(),
  reviewers: z.array(reviewerSchema).min(1).max(MAX_TEAM_REVIEWERS),
}).refine((report) => report.reviewers.length === reviewerCount(report.team.members))
  .refine((report) => new TextEncoder().encode(JSON.stringify(report)).length <= 262_144);
export type ReviewTeamReport = z.infer<typeof reviewTeamReportSchema>;

export const reviewTeamStateSchema = z.strictObject({
  kind: z.literal("review.team.state"),
  teams: z.array(reviewTeamSchema).max(MAX_REVIEW_TEAMS),
  report: reviewTeamReportSchema.nullable(),
  history: z.array(z.strictObject({ id, teamName, head: commit, startedAt: z.iso.datetime() })).max(5),
  activeRunId: id.nullable(),
});
export type ReviewTeamState = z.infer<typeof reviewTeamStateSchema>;
export const reviewTeamInspectionSchema = z.strictObject({
  kind: z.literal("review.team.inspection"),
  head: commit.nullable(),
  branches: z.array(branch).max(1_000),
  paths: z.array(line(4_096)).max(MAX_TEAM_REVIEW_FILES).optional(),
  pin: reviewPinSchema.nullable(),
  reason: line(500).nullable(),
}).refine((result) => Boolean(result.pin) !== Boolean(result.reason)
  && (!result.pin || result.pin.head === result.head));
export type ReviewTeamInspection = z.infer<typeof reviewTeamInspectionSchema>;
export const reviewTeamWriterDraftSchema = z.strictObject({
  kind: z.literal("review.team.draft"),
  conversationId: id,
  runId: id,
  text: z.string().min(1).max(20_000),
});
export type ReviewTeamResult = ReviewTeamState | ReviewTeamInspection | z.infer<typeof reviewTeamWriterDraftSchema>;

export function expandReviewers(team: ReviewTeamDraft): Array<{ member: ReviewTeamMember; name: string }> {
  return team.members.flatMap((member) => Array.from({ length: member.count }, (_, index) => ({
    member,
    name: member.count > 1 ? member.role + " " + (index + 1) : member.role,
  })));
}

export interface CombinedFinding extends ReviewFinding {
  sources: number[];
}

const severityRank = { high: 0, medium: 1, low: 2 };

export function combinedReviewFindings(report: ReviewTeamReport): CombinedFinding[] {
  const found = new Map<string, CombinedFinding>();
  report.reviewers.forEach((reviewer, index) => {
    if (reviewer.status !== "completed") return;
    for (const finding of reviewer.reply.findings) {
      const key = JSON.stringify([finding.path, finding.line, finding.title, finding.detail]);
      const previous = found.get(key);
      if (!previous) {
        found.set(key, { ...finding, sources: [index] });
        continue;
      }
      if (!previous.sources.includes(index)) previous.sources.push(index);
      if (severityRank[finding.severity] < severityRank[previous.severity]) {
        previous.severity = finding.severity;
      }
    }
  });
  return [...found.values()].sort((a, b) => severityRank[a.severity] - severityRank[b.severity]
    || b.sources.length - a.sources.length);
}
