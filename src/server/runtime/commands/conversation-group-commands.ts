import type WebSocket from "ws";

import type { ClientCommand, ServerEvent } from "../../../shared/contracts";
import type { RuntimeStore } from "../../database";
import { GroupContextRefusal } from "../../persistence/conversation-group-context-repository";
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
    "conversation.group.context.get",
    "conversation.group.context.save",
    "conversation.group.context.draft",
    "conversation.group.set",
    "conversation.group.rename",
    "conversation.group.dissolve",
    "conversation.group.restore",
    "conversation.group.move",
  ], async (socket, command, authority = { kind: "main" }) => {
    try {
      switch (command.type) {
        case "conversation.group.context.get":
        case "conversation.group.context.save":
        case "conversation.group.context.draft": {
          if (authority.kind !== "main") throw new RuntimeRequestError("Open the group brief in the main window.");
          const result = command.type === "conversation.group.context.get" ? groups.context.get(command.payload)
            : command.type === "conversation.group.context.save" ? groups.context.save(command.payload)
            : groups.context.draft(command.payload);
          input.send(socket, { type: "request.result", requestId: command.requestId, result });
          return "handled";
        }
        case "conversation.group.set":
          return report(socket, command, groups.set(command.payload));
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
    } catch (error) {
      if (error instanceof ConversationGroupRefusal || error instanceof GroupContextRefusal) throw new RuntimeRequestError(error.message);
      throw error;
    }
  });
}
