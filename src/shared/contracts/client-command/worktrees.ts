import { z } from "zod";

import { requestBase } from "./common";
import { worktreeSetupDigestSchema } from "../../worktree-setup";

const setupResolution = {
  projectId: z.string().uuid(),
  conversationId: z.string().uuid(),
  digest: worktreeSetupDigestSchema,
  attempt: z.number().int().nonnegative(),
  acknowledgedCleanup: z.literal(true).optional(),
};

/** Worktree inventory and cleanup for one project's repository (main window only). */
export const worktreeCommandSchemas = [
  z.strictObject({
    ...requestBase,
    type: z.literal("worktree.setup.preview"),
    payload: z.strictObject({
      projectId: z.string().uuid(),
      expectedUpdatedAt: z.iso.datetime(),
      actionId: z.string().uuid(),
      includeAgents: z.boolean(),
    }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("worktree.setup.configure"),
    payload: z.strictObject({
      projectId: z.string().uuid(),
      expectedUpdatedAt: z.iso.datetime(),
      approval: z.strictObject({
        actionId: z.string().uuid(),
        includeAgents: z.boolean(),
        digest: worktreeSetupDigestSchema,
      }).nullable(),
    }),
  }),
  z.strictObject({
    ...requestBase,
    type: z.literal("worktree.setup.resolve"),
    payload: z.union([
      z.strictObject({ ...setupResolution, decision: z.enum(["retry", "skip", "cancel"]) }),
      z.strictObject({
        ...setupResolution,
        decision: z.literal("update"),
        approvedDigest: worktreeSetupDigestSchema,
      }).refine(({ digest, approvedDigest }) => digest !== approvedDigest),
    ]),
  }),
  z.object({
    ...requestBase,
    type: z.literal("worktree.list"),
    payload: z.object({ projectId: z.string().uuid() }).strict(),
  }).strict(),
  z.object({
    ...requestBase,
    type: z.literal("worktree.remove"),
    payload: z.object({
      projectId: z.string().uuid(),
      path: z.string().min(1).max(4_096).refine(
        (path) => !/[\0\r\n]/u.test(path),
        "Invalid worktree path.",
      ),
    }).strict(),
  }).strict(),
  z.object({
    ...requestBase,
    type: z.literal("worktree.prune"),
    payload: z.object({ projectId: z.string().uuid() }).strict(),
  }).strict(),
] as const;
