import { groupContextDraftResultSchema, groupContextResultSchema } from "../conversation-group-context-schemas";
import { conversationGroupRosterSchema, conversationGroupSchema } from "../conversation-group-schemas";
import { recordWithStrings, type UnknownRecord } from "./server-event-fields";

export const conversationGroupResultValidators = {
  "conversation.group.context": (value: UnknownRecord) => groupContextResultSchema.safeParse(value).success,
  "conversation.group.context.draft": (value: UnknownRecord) => groupContextDraftResultSchema.safeParse(value).success,
  "conversation.group.changed": (value: UnknownRecord) => (
    value.snoozed === null || recordWithStrings(value.snoozed, "conversationId", "groupId", "until")
  )
    && (value.previous === null || conversationGroupRosterSchema.safeParse(value.previous).success)
    && (value.current === null || conversationGroupSchema.safeParse(value.current).success),
};
