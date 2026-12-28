import { z } from "zod";

import {
  GROUP_ASSIGNMENT_BATCH,
  GROUP_ASSIGNMENT_FIELDS,
  GROUP_CONTEXT_MEMBERS_MAX,
  GROUP_DRAFT_LIMIT,
  GROUP_PR_LIMIT,
  validGroupBranch,
  validGroupNote,
  validGroupOwner,
  validGroupPullRequest,
} from "./conversation-group-fields";
import { conversationGroupIdSchema, conversationGroupSchema } from "./conversation-group-schemas";
import { harnessIdSchema, modelBackendProfileIdSchema } from "./model-routing";
import { PROVIDER_IDS } from "./provider";

const revision = z.string().regex(/^[a-f0-9]{64}$/u);
const reference = z.strictObject({ conversationId: z.uuid(), projectId: z.uuid() });
const identity = reference.extend({
  providerId: z.enum(PROVIDER_IDS),
  harnessId: harnessIdSchema,
  backendProfileId: modelBackendProfileIdSchema,
  backendConfigurationRevision: z.number().int().nonnegative(),
});
const notes = {
  brief: z.string().refine(validGroupNote),
  decisions: z.string().refine(validGroupNote),
};
const fields = {
  owner: z.string().refine(validGroupOwner),
  branch: z.string().refine(validGroupBranch),
  pullRequestUrl: z.string().max(GROUP_PR_LIMIT).refine((value) => !value || validGroupPullRequest(value)),
};

function uniqueMembers(members: { conversationId: string }[]): boolean {
  return new Set(members.map(({ conversationId }) => conversationId)).size === members.length;
}

export const groupContextReadSchema = reference.extend({ groupId: conversationGroupIdSchema });
const versioned = groupContextReadSchema.extend({ expectedRevision: revision });
export const groupContextSaveSchema = versioned.extend({
  ...notes,
  changes: z.array(reference.extend(fields)).max(GROUP_ASSIGNMENT_BATCH).refine(uniqueMembers),
});
export const groupContextDraftSchema = versioned.extend({
  target: identity,
  confirmedDestination: z.literal(true),
  selection: z.strictObject({
    brief: z.boolean(),
    decisions: z.boolean(),
    includeTitles: z.boolean().optional(),
    members: z.array(reference.extend({
      fields: z.array(z.enum(GROUP_ASSIGNMENT_FIELDS)).min(1).max(GROUP_ASSIGNMENT_FIELDS.length)
        .refine((values) => new Set(values).size === values.length),
    })).max(GROUP_CONTEXT_MEMBERS_MAX).refine(uniqueMembers),
  }).refine((selection) => selection.brief || selection.decisions || selection.members.length > 0),
});
export const groupContextResultSchema = z.strictObject({
  kind: z.literal("conversation.group.context"),
  group: conversationGroupSchema,
  revision,
  ...notes,
  members: z.array(identity.extend(fields)).min(1).max(GROUP_CONTEXT_MEMBERS_MAX).refine(uniqueMembers),
});
export const groupContextDraftResultSchema = z.strictObject({
  kind: z.literal("conversation.group.context.draft"),
  groupId: conversationGroupIdSchema,
  revision,
  target: identity,
  text: z.string().min(1).max(GROUP_DRAFT_LIMIT),
});

export type GroupContext = z.infer<typeof groupContextResultSchema>;
export type GroupContextRead = z.infer<typeof groupContextReadSchema>;
export type GroupContextSave = z.infer<typeof groupContextSaveSchema>;
export type GroupContextDraft = z.infer<typeof groupContextDraftSchema>;
export type GroupContextDraftResult = z.infer<typeof groupContextDraftResultSchema>;
export type GroupContextSelection = GroupContextDraft["selection"];
export type GroupContextIdentity = GroupContextDraft["target"];
