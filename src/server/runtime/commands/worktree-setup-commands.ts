import type WebSocket from "ws";
import type { ServerEvent } from "../../../shared/contracts";
import { RuntimeRequestError } from "../../runtime-errors";
import type { WorktreeSetupService } from "../worktree-setup-service";
import { defineRuntimeCommandHandler, type RuntimeCommandHandler } from "./command-router";

export function createWorktreeSetupCommandHandler(
  setup: WorktreeSetupService,
  onReady: (conversationId: string) => void,
  send: (socket: WebSocket, event: ServerEvent) => void,
): RuntimeCommandHandler {
  return defineRuntimeCommandHandler([
    "worktree.setup.preview",
    "worktree.setup.configure",
    "worktree.setup.resolve",
  ], async (socket, command, authority) => {
    if (authority?.kind !== "main") throw new RuntimeRequestError("Use the main window to manage worktree setup.");
    switch (command.type) {
      case "worktree.setup.preview":
        send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: { kind: "worktree.setup.preview", approval: await setup.preview(command.payload) },
        });
        return "handled";
      case "worktree.setup.configure":
        await setup.configure(command.payload);
        return "mutation";
      case "worktree.setup.resolve":
        await setup.resolve(command.payload);
        if (command.payload.decision !== "cancel") onReady(command.payload.conversationId);
        return "mutation";
      default:
        return "not-handled";
    }
  });
}
