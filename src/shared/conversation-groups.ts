import { z } from "zod";

export const CONVERSATION_GROUP_ID_MAX_LENGTH = 64;
export const CONVERSATION_GROUP_NAME_MAX_LENGTH = 80;
export const CONVERSATION_GROUP_ID_PATTERN = "^[A-Za-z0-9_-]{1,64}$";
export const CONVERSATION_GROUP_MEMBERS_MAX = 5_000;
export const DEFAULT_CONVERSATION_GROUP_NAME = "Chat group";

const GROUP_ID = new RegExp(CONVERSATION_GROUP_ID_PATTERN, "u");
const CONTROL_CHARACTERS = /\p{Cc}/u;
const CONTROL_OR_SPACE_RUN = /[\p{Cc}\s]+/gu;
const GROUP_NAME_ORDER = new Intl.Collator("en", { sensitivity: "base", numeric: true });

export interface ConversationGroup {
  id: string;
  name: string;
}

export interface ConversationGroupMembership extends ConversationGroup {
  order: number;
}

export interface ConversationGroupRoster {
  group: ConversationGroup;
  members: { conversationId: string; order: number }[];
}

export interface ConversationGroupSnooze {
  conversationId: string;
  groupId: string;
  until: string;
}

export interface ConversationGroupChangeResult {
  kind: "conversation.group.changed";
  snoozed: ConversationGroupSnooze | null;
  previous: ConversationGroupRoster | null;
  current: ConversationGroup | null;
}

export function isConversationGroupId(value: string): boolean {
  return GROUP_ID.test(value);
}

export function conversationGroupName(raw: string): string | null {
  const name = [...raw.replace(CONTROL_OR_SPACE_RUN, " ").trim()]
    .slice(0, CONVERSATION_GROUP_NAME_MAX_LENGTH)
    .join("")
    .trim();
  return name.length > 0 ? name : null;
}

export function conversationGroupNameFromTitle(title: string): string {
  return conversationGroupName(title) ?? DEFAULT_CONVERSATION_GROUP_NAME;
}

function conversationGroupNameKey(name: string): string {
  return name.normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC");
}

export function sameConversationGroupName(left: string, right: string): boolean {
  return conversationGroupNameKey(left) === conversationGroupNameKey(right);
}

export function compareConversationGroupNames(left: string, right: string): number {
  return GROUP_NAME_ORDER.compare(left, right);
}

export const conversationGroupIdSchema = z.string().regex(GROUP_ID);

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
  members: z.array(z.strictObject({ conversationId: z.string().min(1), order: z.number().finite() }))
    .min(1)
    .max(CONVERSATION_GROUP_MEMBERS_MAX),
});

export function isConversationGroupMembership(value: unknown): value is ConversationGroupMembership {
  if (typeof value !== "object" || value === null) return false;
  const { id, name, order } = value as Record<string, unknown>;
  return typeof id === "string"
    && isConversationGroupId(id)
    && typeof name === "string"
    && name.length > 0
    && typeof order === "number"
    && Number.isFinite(order);
}
