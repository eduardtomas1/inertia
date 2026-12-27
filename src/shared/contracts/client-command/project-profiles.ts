import { z } from "zod";

import {
  projectProfileColorSchema,
  projectProfileNameSchema,
  projectProfileProjectIdsSchema,
} from "../../project-profiles";
import { requestBase } from "./common";

const projectMembershipPayload = z.object({
  profileId: z.string().uuid(),
  projectId: z.string().uuid(),
}).strict();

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
    }).strict().refine(
      ({ name, color }) => name !== undefined || color !== undefined,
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
    type: z.literal("project-profile.project.add"),
    payload: projectMembershipPayload,
  }).strict(),
  z.object({
    ...requestBase,
    type: z.literal("project-profile.project.remove"),
    payload: projectMembershipPayload,
  }).strict(),
  z.object({
    ...requestBase,
    type: z.literal("project-profile.move"),
    payload: z.object({
      profileId: z.string().uuid(),
      offset: z.union([z.literal(-1), z.literal(1)]),
    }).strict(),
  }).strict(),
] as const;
