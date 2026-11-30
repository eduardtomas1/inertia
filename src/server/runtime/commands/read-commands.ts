import { createUsageCommandHandler, type UsageCommandDependencies } from "./usage-commands";
import { createBackgroundTaskCommandHandler, type BackgroundTaskCommandDependencies } from "./background-task-commands";
import { createMessageSearchCommandHandler, MessageSearchController } from "./message-search-commands";
import { createConversationReadCommandHandler } from "./conversation-read-commands";
import type { MessageSearchTarget } from "../../../shared/message-search";
import type { AssistantCitation } from "../../../shared/assistant-citations";
import type { RuntimeCommandHandler } from "./command-router";

export function createReadCommandHandlers(input: UsageCommandDependencies & {
  databasePath: string;
  lifetimeSignal: AbortSignal;
  reveal(target: MessageSearchTarget, citation?: AssistantCitation): void;
  canStopWorkspaceRun?: BackgroundTaskCommandDependencies["canStopWorkspaceRun"];
}): RuntimeCommandHandler[] {
  const searches = new MessageSearchController(input.databasePath);
  // Every search remains in the runtime's tracked-command drain until its
  // worker exits. Abort before that drain so shutdown never waits for a scan.
  input.lifetimeSignal.addEventListener("abort", () => { void searches.close(); }, { once: true });
  return [
    createUsageCommandHandler(input),
    createMessageSearchCommandHandler({ ...input, searches }),
    createBackgroundTaskCommandHandler(input),
    createConversationReadCommandHandler(input),
  ];
}
