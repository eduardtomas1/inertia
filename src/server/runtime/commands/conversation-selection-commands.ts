import type WebSocket from "ws";

import type { ServerEvent } from "../../../shared/contracts";
import type { RuntimeStore } from "../../database";
import { GroupContextRefusal } from "../../persistence/conversation-group-context-repository";
import { ConversationGroupRefusal } from "../../persistence/conversation-group-repository";
import { ConversationSelectionRefusal } from "../../persistence/conversation-selection-repository";
import { RuntimeRequestError } from "../../runtime-errors";
import { defineRuntimeCommandHandler, type RuntimeCommandHandler } from "./command-router";

export function createConversationSelectionCommandHandler(input: {
  store: Pick<RuntimeStore, "conversationSelection" | "hasActiveWorkspaceRunForConversation">;
  providerTerminalResumes: { isActive(conversationId: string): boolean };
  send(socket: WebSocket, event: ServerEvent): void;
  broadcastSnapshot(): void;
}): RuntimeCommandHandler {
  const { store, providerTerminalResumes } = input;
  const busy = (conversationId: string): boolean => providerTerminalResumes.isActive(conversationId)
    || store.hasActiveWorkspaceRunForConversation(conversationId);
  return defineRuntimeCommandHandler([
    "conversation.selection.change",
    "conversation.selection.restore",
  ], async (socket, command) => {
    try {
      if (command.type === "conversation.selection.restore") {
        const { change, previous } = command.payload;
        const undoesReopen = change.kind === "settle" && !change.settled;
        store.conversationSelection.restore({
          ...command.payload,
          previous: undoesReopen ? previous.filter(({ conversationId }) => !busy(conversationId)) : previous,
        });
        return "mutation";
      }
      if (command.type !== "conversation.selection.change") return "not-handled";
      const { conversationIds, change } = command.payload;
      const write = store.conversationSelection.change(conversationIds, change, busy);
      if (write.previous.length > 0) input.broadcastSnapshot();
      input.send(socket, {
        type: "request.result",
        requestId: command.requestId,
        result: { kind: "conversation.selection.changed", change, ...write },
      });
      return "handled";
    } catch (error) {
      if (error instanceof ConversationSelectionRefusal || error instanceof ConversationGroupRefusal || error instanceof GroupContextRefusal) {
        throw new RuntimeRequestError(error.message);
      }
      throw error;
    }
  });
}
