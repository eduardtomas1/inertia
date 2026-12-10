/**
 * The small, text-free part of the per-chat ERP build policy: the values,
 * the state the runtime returns and its validators. Command and event
 * contracts and the composer's eager gate import only this module, so the
 * labels, instruction text and enforcement notes in `erp-build-policy` load
 * with the control's lazy chunk (renderer) or the runtime (server).
 */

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
