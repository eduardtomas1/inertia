import { z } from "zod";

export const gitHubSlugSchema = z.string().max(256)
  .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u)
  .refine((value) => value.split("/").every((part) => part !== "." && part !== ".."));

export const pullRequestIdentitySchema = z.object({
  host: z.literal("github.com"),
  repository: gitHubSlugSchema,
  number: z.number().int().positive().max(2_147_483_647),
}).strict();

export const pullRequestHeadSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u);
export const followRepositoryPathSchema = z.string().min(1).max(4096).refine((path) =>
  path === "." || (!/^[A-Za-z]:|[\\\0\r\n]/u.test(path)
    && path.split("/").every((part) => part !== "" && part !== "." && part !== "..")));

export const pullRequestFollowStatusSchema = z.object({
  head: pullRequestHeadSchema,
  state: z.enum(["open", "closed", "merged"]),
  required: z.enum(["passed", "none", "pending", "failed", "missing", "unknown"]),
  checkProblems: z.array(z.object({
    name: z.string().min(1).max(240).regex(/^[^\0\r\n]+$/u),
    state: z.enum(["failed", "approval", "missing", "cancelled"]),
  }).strict()).max(5),
  review: z.enum(["approved", "changes-requested", "required", "none", "unknown"]),
  unresolved: z.number().int().min(0).max(100).nullable(),
  conflict: z.boolean().nullable(),
  problem: z.enum(["unavailable", "signed-out", "rate-limited", "incomplete", "head-changed"]).nullable(),
  lastSuccessfulAt: z.string().datetime().nullable(),
  alertId: z.string().uuid().nullable(),
  alertReason: z.string().min(1).max(280).regex(/^[^\0\r\n]+$/u).nullable(),
}).strict();

export const pullRequestFollowSchema = pullRequestIdentitySchema.merge(pullRequestFollowStatusSchema)
  .extend({
    linkId: z.string().uuid(),
    repositoryPath: followRepositoryPathSchema,
    nextPollAt: z.string().datetime().nullable(),
  }).strict()
  .refine((value) => Boolean(value.alertId) === Boolean(value.alertReason))
  .refine((value) => value.state === "open" ? value.nextPollAt !== null : value.nextPollAt === null && value.alertId === null);

export type PullRequestIdentity = z.infer<typeof pullRequestIdentitySchema>;
export type PullRequestFollowStatus = z.infer<typeof pullRequestFollowStatusSchema>;
export type PullRequestFollow = z.infer<typeof pullRequestFollowSchema>;
