import type WebSocket from "ws";

import type { ServerEvent } from "../../../shared/contracts";
import type { ErpBuildPolicyService } from "../../erp/erp-build-policy-service";
import type { RuntimeStore } from "../../database";
import {
  defineRuntimeCommandHandler,
  type RuntimeCommandHandler,
} from "./command-router";

export interface ErpBuildCommandDependencies {
  store: Pick<RuntimeStore, "conversation">;
  erpBuildPolicies: Pick<ErpBuildPolicyService, "state" | "set">;
  send(socket: WebSocket, event: ServerEvent): void;
}

/** Reads and sets a chat's Etendo/Openbravo build policy. */
export function createErpBuildCommandHandler(
  dependencies: ErpBuildCommandDependencies,
): RuntimeCommandHandler {
  return defineRuntimeCommandHandler([
    "conversation.erp-builds.get",
    "conversation.erp-builds.set",
  ], async (socket, command) => {
    switch (command.type) {
      case "conversation.erp-builds.get":
      case "conversation.erp-builds.set": {
        const { conversationId } = command.payload;
        // Throws for an unknown conversation before any read or write.
        dependencies.store.conversation(conversationId);
        const state = command.type === "conversation.erp-builds.set"
          ? dependencies.erpBuildPolicies.set(conversationId, command.payload.policy)
          : dependencies.erpBuildPolicies.state(conversationId, { fresh: command.payload.fresh === true });
        dependencies.send(socket, {
          type: "request.result",
          requestId: command.requestId,
          result: { kind: "conversation.erp-builds", state },
        });
        return "handled";
      }
      default:
        return "not-handled";
    }
  });
}
