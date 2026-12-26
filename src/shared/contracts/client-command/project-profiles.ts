import { z } from "zod";

import {
  MAX_PROJECT_PROFILES,
  projectProfileColorSchema,
  projectProfileNameSchema,
  projectProfileProjectIdsSchema,
} from "../../project-profiles";
import { requestBase } from "./common";

const profileIdsSchema = z.array(z.string().uuid()).max(MAX_PROJECT_PROFILES)
  .refine(
    (values) => new Set(values).size === values.length,
    "Profile order cannot contain duplicate identities.",
  );

export const projectProfileCommandSchemas = [
  z.object({
    ...requestBase,
    type: z.literal("project-profile.create"),
    payload: z.object({
      profileId: z.string().uuid(),
      name: projectProfileNameSchema,
      color: projectProfileColorSchema,
      projectIds: projectProfileProjectIdsSchema,
    }).strict(),
  }).strict(),
  z.object({
    ...requestBase,
    type: z.literal("project-profile.update"),
    payload: z.object({
      profileId: z.string().uuid(),
      name: projectProfileNameSchema.optional(),
      color: projectProfileColorSchema.optional(),
      projectIds: projectProfileProjectIdsSchema.optional(),
    }).strict().refine(
      ({ name, color, projectIds }) => (
        name !== undefined || color !== undefined || projectIds !== undefined
      ),
      "A profile update must change at least one field.",
    ),
  }).strict(),
  z.object({
    ...requestBase,
    type: z.literal("project-profile.delete"),
    payload: z.object({ profileId: z.string().uuid() }).strict(),
  }).strict(),
  z.object({
    ...requestBase,
    type: z.literal("project-profile.reorder"),
    payload: z.object({ profileIds: profileIdsSchema }).strict(),
  }).strict(),
] as const;
