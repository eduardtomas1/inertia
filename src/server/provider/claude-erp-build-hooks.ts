import type {
  HookCallback,
  HookCallbackMatcher,
  HookEvent,
} from "@anthropic-ai/claude-agent-sdk";

import { matchErpBuildCommand } from "../erp/erp-build-command-matcher";
import { erpBuildCommandRefusal } from "../erp/erp-build-policy-service";
import {
  CLAUDE_CREDENTIAL_COMMAND_HOOK_MATCHER,
  CLAUDE_SHELL_COMMAND_TOOLS,
} from "./claude-credential-commands";

type ClaudeHooks = Partial<Record<HookEvent, HookCallbackMatcher[]>>;

/**
 * Refuses Etendo/Openbravo build, database update and deploy commands before
 * Claude Code runs them. PreToolUse hooks run in every permission mode,
 * including bypassPermissions, so this does not depend on an approval prompt.
 */
const claudeErpBuildCommandHook: HookCallback = async (input) => {
  if (
    input.hook_event_name !== "PreToolUse"
    || !CLAUDE_SHELL_COMMAND_TOOLS.has(input.tool_name)
  ) return {};
  const toolInput = input.tool_input;
  const command = typeof toolInput === "object" && toolInput !== null
    ? (toolInput as Record<string, unknown>).command
    : undefined;
  const match = matchErpBuildCommand(command);
  if (!match) return {};
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: erpBuildCommandRefusal(match),
    },
  };
};

export function claudeErpBuildCommandHooks(): ClaudeHooks {
  return {
    PreToolUse: [{
      matcher: CLAUDE_CREDENTIAL_COMMAND_HOOK_MATCHER,
      hooks: [claudeErpBuildCommandHook],
    }],
  };
}

/** Combines hook maps; matchers for the same event all run. */
export function mergeClaudeHooks(...maps: readonly (ClaudeHooks | undefined)[]): ClaudeHooks | undefined {
  const merged: ClaudeHooks = {};
  for (const map of maps) {
    if (!map) continue;
    for (const [event, matchers] of Object.entries(map) as [HookEvent, HookCallbackMatcher[]][]) {
      merged[event] = [...(merged[event] ?? []), ...matchers];
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}
