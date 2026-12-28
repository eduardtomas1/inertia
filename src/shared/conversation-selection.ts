import { z } from "zod";

import {
  conversationGroupIdSchema,
  conversationGroupNameSchema,
  conversationGroupSchema,
} from "./conversation-group-schemas";

export const CONVERSATION_SELECTION_MAX = 5_000;

const instantSchema = z.string().datetime({ offset: true });

const conversationSelectionAnchorSchema = z.strictObject({
  conversationId: z.string().uuid(),
  side: z.enum(["before", "after"]),
});

export const conversationSelectionChangeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("pin"), pinned: z.boolean() }),
  z.strictObject({ kind: z.literal("settle"), settled: z.boolean() }),
  z.strictObject({ kind: z.literal("snooze"), until: instantSchema.nullable() }),
  z.strictObject({
    kind: z.literal("group"),
    group: conversationGroupSchema.nullable(),
    anchor: conversationSelectionAnchorSchema.nullable(),
  }),
]);

const conversationPlaceSchema = z.strictObject({
  conversationId: z.string().uuid(),
  pinnedAt: instantSchema.nullable(),
  settledAt: instantSchema.nullable(),
  markedUnreadAt: instantSchema.nullable(),
  lastViewedAt: instantSchema.nullable(),
  snoozedUntil: instantSchema.nullable(),
  group: z.strictObject({
    id: conversationGroupIdSchema,
    name: conversationGroupNameSchema,
    order: z.number().finite(),
  }).nullable(),
});

const conversationPlacesSchema = z.array(conversationPlaceSchema)
  .max(CONVERSATION_SELECTION_MAX)
  .refine(
    (places) => new Set(places.map(({ conversationId }) => conversationId)).size === places.length,
    "A chat is listed twice.",
  );

export const conversationSelectionChangePayloadSchema = z.strictObject({
  conversationIds: z.array(z.string().uuid())
    .min(1)
    .max(CONVERSATION_SELECTION_MAX)
    .refine((ids) => new Set(ids).size === ids.length, "A chat is listed twice."),
  change: conversationSelectionChangeSchema,
}).refine(
  ({ conversationIds, change }) => change.kind !== "group"
    || change.anchor === null
    || !conversationIds.includes(change.anchor.conversationId),
  "Chats cannot be placed next to one of themselves.",
);

export const conversationSelectionRestorePayloadSchema = z.strictObject({
  contextUndoId: z.uuid().optional(),
  change: conversationSelectionChangeSchema,
  snoozedWithGroup: instantSchema.nullable(),
  previous: conversationPlacesSchema.min(1),
});

export const conversationSelectionResultSchema = z.strictObject({
  contextUndoId: z.uuid().optional(),
  kind: z.literal("conversation.selection.changed"),
  change: conversationSelectionChangeSchema,
  snoozedWithGroup: instantSchema.nullable(),
  previous: conversationPlacesSchema,
});

export type ConversationSelectionAnchor = z.infer<typeof conversationSelectionAnchorSchema>;
export type ConversationSelectionChange = z.infer<typeof conversationSelectionChangeSchema>;
export type ConversationPlace = z.infer<typeof conversationPlaceSchema>;
export type ConversationSelectionRestore = z.infer<typeof conversationSelectionRestorePayloadSchema>;
export type ConversationSelectionResult = z.infer<typeof conversationSelectionResultSchema>;
