import { z } from "zod";

import { PROJECT_COLOR_NAMES, type ProjectColorName } from "./project-colors";

export const MAX_PROJECT_PROFILES = 24;
export const MAX_PROJECT_PROFILE_NAME_CHARS = 40;
export const MAX_PROJECT_PROFILE_PROJECTS = 500;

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

export function nextProjectProfileName(profiles: readonly Pick<ProjectProfile, "name">[]): string {
  const taken = new Set(profiles.map(({ name }) => name.trim().toLocaleLowerCase("en")));
  for (let ordinal = 1; ; ordinal += 1) {
    const candidate = `Profile ${ordinal}`;
    if (!taken.has(candidate.toLocaleLowerCase("en"))) return candidate;
  }
}

export function nextProjectProfileColor(
  profiles: readonly Pick<ProjectProfile, "color">[],
): ProjectColorName {
  const uses = new Map<ProjectColorName, number>(PROJECT_COLOR_NAMES.map((name) => [name, 0]));
  for (const { color } of profiles) uses.set(color, (uses.get(color) ?? 0) + 1);
  const fewest = Math.min(...uses.values());
  return PROJECT_COLOR_NAMES.find((name) => uses.get(name) === fewest) ?? PROJECT_COLOR_NAMES[0];
}

export function projectProfileInitial(name: string): string {
  const glyph = Array.from(name.normalize("NFKC").trim())[0];
  if (!glyph) return "?";
  return Array.from(glyph.toLocaleUpperCase())[0] ?? glyph;
}
