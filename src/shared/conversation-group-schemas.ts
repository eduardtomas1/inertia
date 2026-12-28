import { z } from "zod";

import {
  CONVERSATION_GROUP_ID_PATTERN,
  CONVERSATION_GROUP_MEMBERS_MAX,
  CONVERSATION_GROUP_NAME_MAX_LENGTH,
} from "./conversation-groups";

const CONTROL_CHARACTERS = /\p{Cc}/u;

export const conversationGroupIdSchema = z.string().regex(new RegExp(CONVERSATION_GROUP_ID_PATTERN, "u"));

export const conversationGroupNameSchema = z.string()
  .trim()
  .min(1)
  .refine((value) => [...value].length <= CONVERSATION_GROUP_NAME_MAX_LENGTH, "Group names have at most 80 characters.")
  .refine((value) => !CONTROL_CHARACTERS.test(value), "Group names stay on one line.");

export const conversationGroupSchema = z.strictObject({
  id: conversationGroupIdSchema,
  name: conversationGroupNameSchema,
});

export const conversationGroupRosterSchema = z.strictObject({
  group: conversationGroupSchema,
  contextUndoId: z.uuid().optional(),
  members: z.array(z.strictObject({ conversationId: z.string().min(1), order: z.number().finite() }))
    .min(1)
    .max(CONVERSATION_GROUP_MEMBERS_MAX),
});
