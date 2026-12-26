import { useCallback, useRef } from "react";
import type { AppSnapshot } from "@shared/contracts";

import type { CommandRunner, CommandWithoutId } from "../lib/runtimeCommands";
import type { AppRuntimeActions } from "./useAppRuntimeActions";
import {
  useAsyncOperationQueue,
  useAuthoritativeConversationCreateQueue,
  useWorkspaceAuthorityCommandQueue,
} from "./useConversationSelectionQueue";

export function commandMayChangeWorkspaceAuthority(
  command: CommandWithoutId,
): boolean {
  switch (command.type) {
    case "project.create":
    case "project.select":
    case "project.remove":
    case "conversation.select":
    case "conversation.archive":
    case "conversation.delete":
      return true;
    case "conversation.create":
      return command.payload.activate !== false;
    default:
      return false;
  }
}

export function useWorkspaceAuthority(
  { run, sendMessageToConversation }: Pick<AppRuntimeActions, "run" | "sendMessageToConversation">,
  snapshot: AppSnapshot | null,
) {
  const selectionGenerationRef = useRef(0);
  const enqueue = useAsyncOperationQueue();
  const selectionCommandQueue = useWorkspaceAuthorityCommandQueue(run, snapshot, enqueue);
  const conversationCreateQueue = useAuthoritativeConversationCreateQueue(run, snapshot, enqueue);
  const runUserCommand = useCallback<CommandRunner>((key, command, options) => {
    if (!commandMayChangeWorkspaceAuthority(command)) {
      return run(key, command, options);
    }
    selectionGenerationRef.current += 1;
    return selectionCommandQueue(key, command);
  }, [run, selectionCommandQueue]);
  const sendMessage = useCallback((
    ...args: Parameters<typeof sendMessageToConversation>
  ): ReturnType<typeof sendMessageToConversation> => {
    const activate = args[4] !== false;
    if (!activate) return sendMessageToConversation(...args);
    selectionGenerationRef.current += 1;
    return enqueue(
      () => sendMessageToConversation(...args),
    );
  }, [enqueue, sendMessageToConversation]);
  const selectConversationCommand = useCallback((
    key: string,
    conversationId: string,
    isCurrent?: () => boolean,
  ) => selectionCommandQueue(key, {
    type: "conversation.select",
    payload: { conversationId },
  }, isCurrent), [selectionCommandQueue]);
  return {
    selectionGenerationRef,
    selectionCommandQueue,
    conversationCreateQueue,
    runUserCommand,
    sendMessage,
    selectConversationCommand,
  };
}

export type WorkspaceAuthority = ReturnType<typeof useWorkspaceAuthority>;
