import type { AccessMode, InteractionMode } from "./contracts/app";

/**
 * Who runs Etendo/Openbravo database update, compile and deploy actions in a
 * chat: the user ("user-runs", the default) or the agent ("agent-runs").
 *
 * "user-runs" is the default because these actions change shared state that
 * is slow or impossible to undo from the chat: update.database rewrites the
 * environment's database, compile.complete.deploy rebuilds and redeploys the
 * application and can take many minutes, and install/create.database recreate
 * the database. An unexpected run costs more than one extra step for the user.
 */
export const ERP_BUILD_POLICIES = ["user-runs", "agent-runs"] as const;
export type ErpBuildPolicy = (typeof ERP_BUILD_POLICIES)[number];
export const DEFAULT_ERP_BUILD_POLICY: ErpBuildPolicy = "user-runs";

export const ERP_WORKSPACE_KINDS = ["etendo", "openbravo"] as const;
export type ErpWorkspaceKind = (typeof ERP_WORKSPACE_KINDS)[number];

/** Where a chat's effective policy comes from. */
export const ERP_BUILD_POLICY_SOURCES = ["conversation", "parent", "default"] as const;
export type ErpBuildPolicySource = (typeof ERP_BUILD_POLICY_SOURCES)[number];

export interface ErpBuildControlState {
  conversationId: string;
  /** The ERP environment detected at the chat's workspace root, if any. */
  workspace: ErpWorkspaceKind | null;
  policy: ErpBuildPolicy;
  source: ErpBuildPolicySource;
  /**
   * Whether the policy applies to this chat: its workspace is an ERP
   * environment, or someone chose a policy for it (or a parent chat).
   */
  applies: boolean;
}

export function isErpBuildPolicy(value: unknown): value is ErpBuildPolicy {
  return typeof value === "string" && (ERP_BUILD_POLICIES as readonly string[]).includes(value);
}

export function isErpBuildControlState(value: unknown): value is ErpBuildControlState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>;
  return Object.keys(state).sort().join(",") === "applies,conversationId,policy,source,workspace"
    && typeof state.conversationId === "string"
    && state.conversationId.length > 0
    && state.conversationId.length <= 256
    && (state.workspace === null
      || (ERP_WORKSPACE_KINDS as readonly unknown[]).includes(state.workspace))
    && isErpBuildPolicy(state.policy)
    && (ERP_BUILD_POLICY_SOURCES as readonly unknown[]).includes(state.source)
    && typeof state.applies === "boolean";
}

export const ERP_BUILD_POLICY_LABELS: Readonly<Record<ErpBuildPolicy, string>> = {
  "user-runs": "Tell me what to run",
  "agent-runs": "Agent runs ERP builds",
};

export const ERP_WORKSPACE_LABELS: Readonly<Record<ErpWorkspaceKind, string>> = {
  etendo: "Etendo",
  openbravo: "Openbravo",
};

/**
 * How Inertia holds an agent to "Tell me what to run":
 * - "blocked": Inertia sees every shell command the provider asks to run and
 *   refuses matching ERP actions (best effort: a script the agent writes and
 *   then runs cannot be recognized);
 * - "no-shell": the route cannot run shell commands in this mode;
 * - "instruction-only": the provider runs commands without asking Inertia, so
 *   only the instruction to the agent applies.
 */
export type ErpBuildEnforcement = "blocked" | "no-shell" | "instruction-only";

export function erpBuildEnforcement(
  harnessId: string,
  access: AccessMode,
  interactionMode: InteractionMode,
): ErpBuildEnforcement {
  switch (harnessId) {
    case "claude-agent-sdk":
    case "cursor-acp":
    case "kimi-acp":
      return "blocked";
    case "grok-acp":
    case "antigravity-acp":
      // Full access launches these providers with their own auto-approve
      // flag, so their commands never reach Inertia.
      return access === "full" && interactionMode !== "plan" ? "instruction-only" : "blocked";
    case "codex-app-server":
    case "opencode-sdk":
      // Full access sets an approval policy that never asks.
      return access === "full" ? "instruction-only" : "blocked";
    case "cursor-sdk":
      return access === "full" && interactionMode !== "plan" ? "instruction-only" : "no-shell";
    default:
      return "instruction-only";
  }
}

export function erpBuildEnforcementText(
  providerName: string,
  enforcement: ErpBuildEnforcement,
): string {
  switch (enforcement) {
    case "blocked":
      return `Inertia also refuses these commands when ${providerName} asks to run them. Commands put together at run time (from variables, loops, scripts, xargs, make or npm, or python -c) are not recognized, which is why the agent is also told the rule.`;
    case "no-shell":
      return `${providerName} cannot run shell commands in this mode.`;
    case "instruction-only":
      return `${providerName} runs commands in this mode without asking Inertia, so this relies on the agent following the instruction. Use another access mode to have Inertia refuse them.`;
  }
}

export function erpBuildPolicyDescription(policy: ErpBuildPolicy): string {
  return policy === "user-runs"
    ? "The agent tells you which update.database, smartbuild or deploy action to run"
    : "The agent runs update.database, smartbuild and deploy actions when its changes need them";
}
