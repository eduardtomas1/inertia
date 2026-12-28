import { useCallback, useRef } from "react";
import type { AppSnapshot, ServerEvent } from "@shared/contracts";

import type { CommandRunner, CommandWithoutId } from "../lib/runtimeCommands";
import { preparesNewWorktree } from "../lib/newConversation";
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
  const preparing = useRef(new Map<string, Promise<ServerEvent>>());
  const create = useCallback((key: string, command: CommandWithoutId) => {
    if (command.type !== "conversation.create") return run(key, command);
    const project = snapshot?.projects.find(({ id }) => id === command.payload.projectId);
    if (!preparesNewWorktree(project, command.payload)) return run(key, command);
    const draftConversationId = command.payload.draftConversationId ?? crypto.randomUUID();
    const request = run(key, { ...command, payload: { ...command.payload, draftConversationId } }).then((event) => {
      if (event.type === "request.error") throw new Error(event.message);
      if (event.type !== "request.ok" && (event.type !== "request.result" || event.result.kind !== "conversation.created"
        || event.result.conversationId !== draftConversationId)) throw new Error("Could not verify the new worktree chat.");
      return event;
    });
    preparing.current.set(draftConversationId, request);
    return request.finally(() => preparing.current.delete(draftConversationId));
  }, [run, snapshot?.projects]);
  const conversationCreateQueue = useAuthoritativeConversationCreateQueue(create, snapshot, enqueue);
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
    const generation = activate ? ++selectionGenerationRef.current : null;
    const creation = preparing.current.get(args[0]);
    if (creation) {
      return creation.then((event) => {
        if (event.type === "request.result" && event.result.kind === "conversation.created"
          && event.result.worktreeSetupFailed) throw new Error("Finish worktree setup before sending this message.");
        if (generation !== selectionGenerationRef.current) {
          return sendMessageToConversation(args[0], args[1], args[2], args[3], false);
        }
        return enqueue(() => sendMessageToConversation(...args));
      });
    }
    if (!activate) return sendMessageToConversation(...args);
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
