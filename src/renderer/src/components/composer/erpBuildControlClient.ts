import { createContext } from "react";

import type { ServerEvent } from "@shared/contracts";
import type { ErpBuildControlState, ErpBuildPolicy } from "@shared/erp-build-policy-contract";
import type { CommandWithoutId } from "../../lib/runtimeCommands";

/** Reads and sets a chat's Etendo/Openbravo build policy through the runtime. */
export interface ErpBuildControlClient {
  /** `fresh` re-reads the workspace markers; otherwise a recent detection is reused. */
  read(conversationId: string, options?: { fresh?: boolean }): Promise<ErpBuildControlState>;
  set(conversationId: string, policy: ErpBuildPolicy): Promise<ErpBuildControlState>;
}

export const ErpBuildControlContext = createContext<ErpBuildControlClient | null>(null);

export const ERP_BUILD_CONTROL_FAILED = "The ERP build setting could not be saved. Try again.";

function stateFrom(event: ServerEvent, conversationId: string): ErpBuildControlState {
  if (
    event.type !== "request.result"
    || event.result.kind !== "conversation.erp-builds"
    || event.result.state.conversationId !== conversationId
  ) {
    throw new Error(ERP_BUILD_CONTROL_FAILED);
  }
  return event.result.state;
}

export function createErpBuildControlClient(
  request: (command: CommandWithoutId) => Promise<ServerEvent>,
): ErpBuildControlClient {
  return {
    read: async (conversationId, options = {}) => stateFrom(
      await request({
        type: "conversation.erp-builds.get",
        payload: { conversationId, ...(options.fresh ? { fresh: true as const } : {}) },
      }),
      conversationId,
    ),
    set: async (conversationId, policy) => stateFrom(
      await request({ type: "conversation.erp-builds.set", payload: { conversationId, policy } }),
      conversationId,
    ),
  };
}
