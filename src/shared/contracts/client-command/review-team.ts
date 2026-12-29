import { z } from "zod";

import { isValidClaudeTurnBudgetUsd } from "../../project-preferences";
import {
  MAX_REVIEW_FINDINGS, MAX_TEAM_REVIEWERS,
  reviewPinSchema, reviewSourceSchema, reviewTeamDraftSchema, reviewTeamRefSchema,
} from "../../review-teams";
import { requestBase, workspaceDirectoryPathSchema } from "./common";

const id = z.string().uuid();
const scope = {
  projectId: id,
  conversationId: id,
  repositoryPath: workspaceDirectoryPathSchema.refine((value) =>
    value === "." || (!value.includes("\\") && value.trim() === value && !/^[a-z]:/iu.test(value)
      && !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value)
      && value.split("/").every((part) => part && part !== "."))),
};
const repository = { ...scope, authorityRef: id };
const findingCount = MAX_REVIEW_FINDINGS * MAX_TEAM_REVIEWERS;

export const reviewTeamCommandSchemas = [
  z.strictObject({
    ...requestBase, type: z.literal("review.team.read"),
    payload: z.strictObject({ ...scope, runId: id.optional() }),
  }),
  z.strictObject({
    ...requestBase, type: z.literal("review.team.save"),
    payload: z.strictObject({ ...scope, draft: reviewTeamDraftSchema, expected: reviewTeamRefSchema.optional() }),
  }),
  z.strictObject({
    ...requestBase, type: z.literal("review.team.delete"),
    payload: z.strictObject({ ...scope, expected: reviewTeamRefSchema }),
  }),
  z.strictObject({
    ...requestBase, type: z.literal("review.team.inspect"),
    payload: z.strictObject({ ...repository, source: reviewSourceSchema }),
  }),
  z.strictObject({
    ...requestBase, type: z.literal("review.team.start"),
    payload: z.strictObject({
      ...repository, runId: id, team: reviewTeamRefSchema, expected: reviewPinSchema,
      expectedClaudeBudgetUsd: z.number().refine(isValidClaudeTurnBudgetUsd).nullable(),
    }),
  }),
  z.strictObject({
    ...requestBase, type: z.literal("review.team.cancel"),
    payload: z.strictObject({ ...scope, runId: id }),
  }),
  z.strictObject({
    ...requestBase, type: z.literal("review.team.draft"),
    payload: z.strictObject({
      ...repository, runId: id,
      findings: z.array(z.number().int().min(0).max(findingCount - 1)).min(1).max(findingCount)
        .refine((indexes) => new Set(indexes).size === indexes.length),
    }),
  }),
] as const;
