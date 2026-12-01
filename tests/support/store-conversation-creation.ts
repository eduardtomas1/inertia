import type { RuntimeStore } from "../../src/server/database";
import type { Conversation } from "../../src/shared/contracts";

type CreatePayload = Parameters<RuntimeStore["createConversation"]>[2] & { projectId: string; title: string };

export function storeConversationCreation(store: RuntimeStore) {
  return {
    create: async (payload: CreatePayload, _requestId?: string, inserted?: (conversation: Conversation) => void) => {
      const conversation = store.createConversation(payload.projectId, payload.title, { ...payload, activate: false });
      inserted?.(conversation);
      return conversation;
    },
  };
}
