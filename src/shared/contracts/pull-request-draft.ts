import { z } from "zod";

import {
  TEMPLATE_PATHS,
  validTemplateBody,
  type PullRequestDraft,
  type PullRequestSource,
} from "../pull-request-draft";

const gitName = z.string().min(1).max(255).refine((value) =>
  !/^[/-]|[\s\p{Cc}\p{Cf}~^:?*[\]\\]|\.{2}|@\{|[/.]$/u.test(value)
    && value.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".lock")));
const commit = z.string().regex(/^[0-9a-f]{40}$/u);

export const pullRequestSourceSchema = z.object({
  repository: z.string().max(256).regex(/^[A-Za-z0-9_-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/u),
  repositoryId: z.string().min(1).max(256).regex(/^[A-Za-z0-9_=-]+$/u),
  remote: gitName,
  branch: gitName,
  head: commit,
  baseBranch: gitName,
  baseHead: commit,
}).strict().refine(({ branch, baseBranch }) => branch !== baseBranch) satisfies z.ZodType<PullRequestSource>;

export const pullRequestDraftSchema = z.object({
  source: pullRequestSourceSchema,
  template: z.object({
    path: z.string().refine((path) => TEMPLATE_PATHS.includes(path)),
    body: z.string().refine(validTemplateBody),
  }).strict().nullable(),
  templateUnavailable: z.boolean(),
}).strict().refine(({ template, templateUnavailable }) =>
  !template || !templateUnavailable) satisfies z.ZodType<PullRequestDraft>;
