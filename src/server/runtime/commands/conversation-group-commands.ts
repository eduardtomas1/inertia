import type { RuntimeStore } from "../../database";
import { ConversationGroupConflictError } from "../../persistence/conversation-group-repository";
import { RuntimeRequestError } from "../../runtime-errors";
import { defineRuntimeCommandHandler, type RuntimeCommandHandler } from "./command-router";

export function createConversationGroupCommandHandler(input: {
  store: Pick<RuntimeStore, "conversationGroups">;
}): RuntimeCommandHandler {
  const groups = input.store.conversationGroups;
  return defineRuntimeCommandHandler([
    "conversation.group.set",
    "conversation.group.rename",
    "conversation.group.dissolve",
  ], async (_socket, command) => {
    switch (command.type) {
      case "conversation.group.set":
        try {
          groups.set(command.payload);
        } catch (error) {
          if (error instanceof ConversationGroupConflictError) throw new RuntimeRequestError(error.message);
          throw error;
        }
        return "mutation";
      case "conversation.group.rename":
        groups.rename(command.payload.groupId, command.payload.name);
        return "mutation";
      case "conversation.group.dissolve":
        groups.dissolve(command.payload.groupId);
        return "mutation";
      default:
        return "not-handled";
    }
  });
}
