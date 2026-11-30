import type { Conversation } from "@shared/contracts";

import type { CommandWithoutId } from "./runtimeCommands";

export type ConversationUpdate = Partial<Pick<
  Conversation,
  "providerId" | "modelSelection" | "model" | "reasoningEffort" | "interactionMode" | "accessMode"
>>;

export function conversationUpdateCommand(conversationId: string, update: ConversationUpdate): CommandWithoutId {
  const { modelSelection, ...legacyUpdate } = update;
  return {
    type: "conversation.update",
    payload: {
      conversationId,
      ...legacyUpdate,
      ...(modelSelection
        ? {
            modelSelection: {
              ...modelSelection,
              providerOptions: { ...modelSelection.providerOptions },
              capabilities: modelSelection.capabilities.map((capability) => ({ ...capability })),
            },
          }
        : {}),
    },
  };
}
