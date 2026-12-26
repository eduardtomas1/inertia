import type WebSocket from "ws";

import type { ClientCommand, ServerEvent } from "../../../shared/contracts";
import type { RuntimeStore } from "../../database";
import {
  ConversationGroupRefusal,
  type ConversationGroupWrite,
} from "../../persistence/conversation-group-repository";
import { RuntimeRequestError } from "../../runtime-errors";
import { defineRuntimeCommandHandler, type RuntimeCommandHandler } from "./command-router";

export function createConversationGroupCommandHandler(input: {
  store: Pick<RuntimeStore, "conversationGroups">;
  send(socket: WebSocket, event: ServerEvent): void;
  broadcastSnapshot(): void;
}): RuntimeCommandHandler {
  const groups = input.store.conversationGroups;
  const report = (socket: WebSocket, command: ClientCommand, write: ConversationGroupWrite): "handled" => {
    if (write.changed.length > 0) input.broadcastSnapshot();
    input.send(socket, {
      type: "request.result",
      requestId: command.requestId,
      result: {
        kind: "conversation.group.changed",
        snoozed: write.snoozed,
        previous: write.previous,
        current: write.current,
      },
    });
    return "handled";
  };
  return defineRuntimeCommandHandler([
    "conversation.group.set",
    "conversation.group.rename",
    "conversation.group.dissolve",
    "conversation.group.restore",
    "conversation.group.move",
  ], async (socket, command) => {
    switch (command.type) {
      case "conversation.group.set":
        try {
          return report(socket, command, groups.set(command.payload));
        } catch (error) {
          if (error instanceof ConversationGroupRefusal) throw new RuntimeRequestError(error.message);
          throw error;
        }
      case "conversation.group.rename":
        return report(socket, command, groups.rename(command.payload.groupId, command.payload.name));
      case "conversation.group.dissolve":
        return report(socket, command, groups.dissolve(command.payload.groupId));
      case "conversation.group.restore":
        return report(socket, command, groups.restore(command.payload.previous, command.payload.leavingGroupId));
      case "conversation.group.move":
        return report(
          socket,
          command,
          groups.step(command.payload.conversationId, command.payload.offset, command.payload.amongConversationIds),
        );
      default:
        return "not-handled";
    }
  });
}
