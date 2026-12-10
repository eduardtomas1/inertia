import type { AccessMode, InteractionMode } from "./contracts/app";
import type { ErpBuildPolicy, ErpWorkspaceKind } from "./erp-build-policy-contract";

export * from "./erp-build-policy-contract";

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
