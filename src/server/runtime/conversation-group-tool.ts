import { z } from "zod";

import type { Conversation } from "../../shared/contracts";
import {
  CONVERSATION_GROUP_ID_PATTERN,
  CONVERSATION_GROUP_NAME_MAX_LENGTH,
  type ConversationGroup,
} from "../../shared/conversation-groups";
import { conversationGroupSchema } from "../../shared/conversation-group-schemas";
import { isListedConversation } from "../../shared/conversation-listing";
import type { RuntimeStore } from "../database";
import type { ProviderHostToolDefinition } from "../provider/contracts";
import { idSchema, jsonObjectPreprocess, SINGLE_LINE_PATTERN } from "./agent-thread-schemas";
import { neutralizeUntrustedAgentText } from "./untrusted-agent-text";

export const GROUP_CONVERSATION_TOOL_NAME = "inertia_group_conversation";

export const groupConversationSchema = z.object({
  conversationId: idSchema.optional(),
  group: jsonObjectPreprocess(conversationGroupSchema.nullable()),
}).strict();

export const GROUP_CONVERSATION_TOOL_DEFINITION: ProviderHostToolDefinition = {
  name: GROUP_CONVERSATION_TOOL_NAME,
  description: "Put a top-level chat of this project in a sidebar group, or take it out with `group: null`. Join a group with its `id` from inertia_list_conversations, or start one with a new id and a short topic name. Take a chat out of its group before moving it. Removals that would delete saved group notes or assignments require a sidebar action.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      conversationId: { type: "string", format: "uuid", description: "Defaults to this chat." },
      group: {
        type: ["object", "null"],
        additionalProperties: false,
        properties: {
          id: { type: "string", pattern: CONVERSATION_GROUP_ID_PATTERN },
          name: { type: "string", minLength: 1, maxLength: CONVERSATION_GROUP_NAME_MAX_LENGTH, pattern: SINGLE_LINE_PATTERN },
        },
        required: ["id", "name"],
      },
    },
    required: ["group"],
  },
  inputValidator: groupConversationSchema,
  readOnly: false,
  destructive: false,
  idempotent: true,
};

export function agentVisibleConversationGroup(
  conversation: Pick<Conversation, "group">,
): { group?: ConversationGroup } {
  const group = conversation.group;
  return group ? { group: { id: group.id, name: neutralizeUntrustedAgentText(group.name) } } : {};
}

export interface AgentGroupChange {
  conversationId: string;
  group: ConversationGroup | null;
  changedConversationIds: string[];
}

export function groupConversationForAgent(
  store: Pick<RuntimeStore, "conversationGroups">,
  target: Conversation,
  requested: ConversationGroup | null,
): AgentGroupChange {
  if (!isListedConversation(target) || target.archivedAt !== null) {
    throw new Error("conversationId: only top-level chats shown in the sidebar can be grouped.");
  }
  const currentGroupId = target.group?.id ?? null;
  if (requested === null) {
    return {
      conversationId: target.id,
      group: null,
      changedConversationIds: store.conversationGroups.set({
        conversationId: target.id,
        group: null,
        expectedGroupId: currentGroupId,
      }, "agent").changed,
    };
  }
  if (currentGroupId !== null && currentGroupId !== requested.id) {
    throw new Error("That chat is already in another group. Take it out with `group: null` first, then add it to this one.");
  }
  if (store.conversationGroups.existsOnlyOutside(requested.id, target.projectId)) {
    throw new Error("group.id: that id is already used outside this project. Choose another id.");
  }
  const group = store.conversationGroups.stored(requested);
  return {
    conversationId: target.id,
    group: { id: group.id, name: neutralizeUntrustedAgentText(group.name) },
    changedConversationIds: store.conversationGroups.set({
      conversationId: target.id,
      group,
      expectedGroupId: currentGroupId,
    }).changed,
  };
}
