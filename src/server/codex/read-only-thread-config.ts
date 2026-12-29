import { type JsonObject } from "./protocol";
import { plainObjectOrNull } from "../../shared/plain-object";

export const CODEX_WATCHER_DISABLED_CONFIG_KEYS = [
  "cloud.skills.enabled",
  "features.apps",
  // Codex still reads the legacy connectors key as an alias for apps.
  "features.connectors",
  "features.enable_fanout",
  "features.hooks",
  "features.image_generation",
  "features.memories",
  "features.multi_agent",
  "features.multi_agent_v2",
  "features.plugins",
  "features.request_permissions_tool",
  "features.standalone_web_search",
  "features.tool_suggest",
  "tools.experimental_request_user_input.enabled",
] as const;

export function disabledCodexMcpServers(config: JsonObject): JsonObject {
  const servers = plainObjectOrNull(plainObjectOrNull(config.config)?.mcp_servers) ?? {};
  return Object.fromEntries(Object.keys(servers).map((name) => [name, { enabled: false }]));
}

export function codexWatcherThreadConfig(config: JsonObject): JsonObject {
  return {
    ...Object.fromEntries(CODEX_WATCHER_DISABLED_CONFIG_KEYS.map((key) => [key, false])),
    web_search: "disabled",
    default_permissions: ":read-only",
    mcp_servers: disabledCodexMcpServers(config),
  };
}

const DISABLED_TOOL_FEATURES = [
  "features.code_mode",
  "features.code_mode_only",
  "features.context_management",
  "features.current_time_reminder",
  "features.deferred_executor",
  "features.goals",
  "features.shell_snapshot",
  "features.shell_tool",
  "features.token_budget",
  "features.unified_exec",
  "features.view_image",
  "skills.include_instructions",
  "tools.update_plan.enabled",
];

export function codexToolFreeThreadOptions(config: JsonObject) {
  return {
    runtimeWorkspaceRoots: [],
    ephemeral: true,
    environments: [],
    dynamicTools: [],
    selectedCapabilityRoots: [],
    config: {
      ...codexWatcherThreadConfig(config),
      ...Object.fromEntries(DISABLED_TOOL_FEATURES.map((key) => [key, false])),
    },
  };
}

export function isIsolatedCodexThread(opened: JsonObject): boolean {
  return plainObjectOrNull(opened.thread)?.ephemeral === true
    && plainObjectOrNull(opened.sandbox)?.type === "readOnly";
}
