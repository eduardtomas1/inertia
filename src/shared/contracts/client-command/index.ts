import { z } from "zod";
import { issueReportCommandSchemas } from "./issue-report";
import { cliConversationCommandSchemas } from "./cli-conversations";

import { agentCommandSchemas } from "./agent";
import {
  appCommandSchemas,
  configurationCommandSchemas,
} from "./app";
import { gitCommandSchemas, gitHistoryCommandSchemas } from "./git";
import { workspaceCommandSchemas } from "./workspace";
import { terminalLinkCommandSchemas } from "./terminal-links";
import { promptPresetCommandSchema } from "./prompt-presets";
import { customAgentCommandSchemas } from "./custom-agents";
import { projectProfileCommandSchemas } from "./project-profiles";
import { secretRequestCommandSchemas } from "./secret-requests";
import { todoCommandSchemas } from "./todos";
import { libraryCommandSchemas } from "./library";
import { updatesCommandSchemas } from "./updates";
import { watcherCommandSchemas } from "./watcher";
import { forkCommandSchemas } from "./forks";
import { cursorSdkCommandSchemas } from "./cursor-sdk";
import { delegationCommandSchemas } from "./delegation";
import { observedChildCommandSchemas } from "./observed-children";
import { worktreeCommandSchemas } from "./worktrees";
import { scheduledTaskCommandSchemas } from "./scheduled-tasks";

export const clientCommandSchema = z.discriminatedUnion("type", [
  ...appCommandSchemas,
  ...issueReportCommandSchemas,
  ...cliConversationCommandSchemas,
  ...agentCommandSchemas,
  ...configurationCommandSchemas,
  ...promptPresetCommandSchema.options,
  ...customAgentCommandSchemas,
  ...projectProfileCommandSchemas,
  ...secretRequestCommandSchemas,
  ...todoCommandSchemas,
  ...libraryCommandSchemas,
  ...updatesCommandSchemas,
  ...watcherCommandSchemas,
  ...forkCommandSchemas,
  ...cursorSdkCommandSchemas,
  ...delegationCommandSchemas,
  ...observedChildCommandSchemas,
  ...gitCommandSchemas,
  ...gitHistoryCommandSchemas,
  ...workspaceCommandSchemas,
  ...terminalLinkCommandSchemas,
  ...worktreeCommandSchemas,
  ...scheduledTaskCommandSchemas,
]);

export type ClientCommand = z.infer<typeof clientCommandSchema>;
