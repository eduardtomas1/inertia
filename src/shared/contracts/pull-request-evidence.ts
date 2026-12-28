import { z } from "zod";

import {
  CAPTURE_KINDS,
  MAX_EVIDENCE_ITEMS,
  MAX_EVIDENCE_URL_LENGTH,
  evidenceError,
  samePullRequestSource,
  samePullRequestTarget,
  type PullRequestEvidence,
} from "../pull-request-draft";
import { pullRequestSourceSchema } from "./pull-request-draft";

export const pullRequestEvidenceSchema = z.strictObject({
  source: pullRequestSourceSchema,
  reviewedSource: pullRequestSourceSchema.optional(),
  links: z.array(z.strictObject({
    kind: z.enum(CAPTURE_KINDS),
    revision: z.enum(["Before", "After"]),
    url: z.string().max(MAX_EVIDENCE_URL_LENGTH),
  })).max(MAX_EVIDENCE_ITEMS),
  measurements: z.array(z.strictObject({
    name: z.string().max(80),
    before: z.string().max(32),
    after: z.string().max(32),
    unit: z.string().max(24),
  })).max(MAX_EVIDENCE_ITEMS),
}).refine(({ source, reviewedSource }) => !reviewedSource
  || samePullRequestTarget(source, reviewedSource) && !samePullRequestSource(source, reviewedSource))
  .refine((value) => !evidenceError(value)) satisfies z.ZodType<PullRequestEvidence>;
