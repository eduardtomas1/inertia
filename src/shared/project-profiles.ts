import { z } from "zod";

import { PROJECT_COLOR_NAMES } from "./project-colors";
import {
  MAX_PROJECT_PROFILE_NAME_CHARS,
  MAX_PROJECT_PROFILE_PROJECTS,
  MAX_PROJECT_PROFILES,
} from "./project-profile-defaults";

export * from "./project-profile-defaults";

const timestampSchema = z.string().datetime({ offset: true });

export const projectProfileNameSchema = z.string()
  .trim()
  .min(1)
  .max(MAX_PROJECT_PROFILE_NAME_CHARS)
  .refine(
    (value) => !/[\0\r\n]/u.test(value),
    "Profile names must stay on one line.",
  );

export const projectProfileColorSchema = z.enum(PROJECT_COLOR_NAMES);

export const projectProfileProjectIdsSchema = z.array(z.string().uuid())
  .max(MAX_PROJECT_PROFILE_PROJECTS)
  .refine(
    (values) => new Set(values).size === values.length,
    "A profile cannot list the same project twice.",
  );

export const projectProfileDraftSchema = z.object({
  name: projectProfileNameSchema,
  color: projectProfileColorSchema,
  projectIds: projectProfileProjectIdsSchema,
}).strict();

export const projectProfileSchema = projectProfileDraftSchema.extend({
  id: z.string().uuid(),
  position: z.number().int().min(0).max(MAX_PROJECT_PROFILES - 1),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
}).strict();

export type ProjectProfileDraft = z.infer<typeof projectProfileDraftSchema>;
export type ProjectProfile = z.infer<typeof projectProfileSchema>;

export function projectProfileCollectionCoherent(
  value: unknown,
  projectIds: ReadonlySet<unknown>,
): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_PROJECT_PROFILES) return false;
  const parsed = value.map((entry) => projectProfileSchema.safeParse(entry));
  const profiles = parsed.flatMap((result) => result.success ? [result.data] : []);
  return profiles.length === value.length
    && new Set(profiles.map(({ id }) => id)).size === profiles.length
    && profiles.every(({ position }, index) => position === index)
    && profiles.every((profile) => profile.projectIds.every((id) => projectIds.has(id)));
}
