import {
  isErpBuildPolicy,
  type ErpBuildControlState,
  type ErpBuildPolicy,
  type ErpWorkspaceKind,
} from "../../shared/erp-build-policy";
import type { ConversationErpBuildPolicyRepository } from "../persistence/conversation-erp-build-policy-repository";
import { matchErpBuildCommand, type ErpBuildCommandMatch } from "./erp-build-command-matcher";
import { ErpWorkspaceDetector } from "./erp-workspace-detection";

export const ERP_BUILD_INSTRUCTION_LABEL = "erp-build-actions";

const EXAMPLES: Readonly<Record<ErpWorkspaceKind, string>> = {
  etendo: "`./gradlew update.database`, `./gradlew smartbuild`, `./gradlew compile.complete.deploy`, `./gradlew export.database`, `./gradlew install`",
  openbravo: "`ant update.database`, `ant smartbuild`, `ant compile.complete.deploy`, `ant export.database`, `ant install.source`, `ant core.lib`, `ant wad.lib`, `ant trl.lib`",
};

export function erpBuildInstructionText(policy: ErpBuildPolicy, kind: ErpWorkspaceKind | null): string {
  const environment = kind === "etendo" ? "Etendo" : kind === "openbravo" ? "Openbravo" : "Etendo/Openbravo";
  const examples = EXAMPLES[kind ?? "etendo"] + (kind === null ? `, or ${EXAMPLES.openbravo}` : "");
  return policy === "user-runs"
    ? [
        `This workspace is an ${environment} ERP environment. In this chat the user runs ERP database update, compile, build and deploy actions themselves.`,
        `Do not run them (for example ${examples}, deploy.context, or create.database), directly, through a script you write, or through another tool, and do not work around a refusal.`,
        "When your changes need one, finish the rest of the work, then tell the user exactly which command to run, from which directory, and why (for example, application dictionary or database model changes need update.database; Java, WAD or XML window changes need smartbuild or compile.complete.deploy).",
      ].join(" ")
    : [
        `This workspace is an ${environment} ERP environment. In this chat the user wants you to run ERP database update, compile, build and deploy actions (for example ${examples}) yourself when your changes need them.`,
        "Say which action you run and why, wait for it to finish, and report failures with the relevant output. Any earlier instruction in this chat to leave these actions to the user no longer applies.",
      ].join(" ");
}

export function erpBuildCommandRefusal(match: ErpBuildCommandMatch): string {
  const action = match.tasks.length > 0 ? match.tasks.join(", ") : "an ERP build action";
  return [
    `Inertia did not run this command: it runs ${action}, and in this chat the user runs Etendo/Openbravo build, database update and deploy actions themselves ("Tell me what to run").`,
    "Do not retry it or work around this with a script or another tool. Finish your other work, then tell the user exactly which command to run, from which directory, and why.",
  ].join(" ");
}

export interface ErpBuildPolicyStore {
  readonly erpBuildPolicies: Pick<ConversationErpBuildPolicyRepository, "resolve" | "set">;
  conversationPath(conversationId: string): string;
}

/**
 * Resolves a chat's ERP build policy from its saved choice (or its parent
 * chat's) and its workspace. The policy applies when the workspace is an ERP
 * environment, or when the chat carries an explicit choice: a choice the user
 * made keeps applying even if a marker file later disappears.
 */
export class ErpBuildPolicyService {
  private readonly detector: ErpWorkspaceDetector;
  private readonly now: () => Date;

  constructor(
    private readonly store: ErpBuildPolicyStore,
    options: { detector?: ErpWorkspaceDetector; now?: () => Date } = {},
  ) {
    this.detector = options.detector ?? new ErpWorkspaceDetector();
    this.now = options.now ?? (() => new Date());
  }

  state(conversationId: string, options: { fresh?: boolean } = {}): ErpBuildControlState {
    const resolved = this.store.erpBuildPolicies.resolve(conversationId);
    let workspace: ErpWorkspaceKind | null = null;
    try {
      workspace = this.detector.detectAt(this.store.conversationPath(conversationId), options)?.kind ?? null;
    } catch {
      workspace = null;
    }
    return {
      conversationId,
      workspace,
      policy: resolved.policy,
      source: resolved.source,
      applies: workspace !== null || resolved.source !== "default",
    };
  }

  set(conversationId: string, policy: ErpBuildPolicy): ErpBuildControlState {
    if (!isErpBuildPolicy(policy)) throw new Error("The ERP build policy is invalid.");
    this.store.erpBuildPolicies.set(conversationId, policy, this.now().toISOString());
    return this.state(conversationId, { fresh: true });
  }

  /** True when matching commands must be refused for this chat right now. */
  guardActive(conversationId: string): boolean {
    const state = this.state(conversationId);
    return state.applies && state.policy === "user-runs";
  }

  /** The refusal for `command` in this chat, or null when it may run. */
  refusal(conversationId: string, command: unknown): string | null {
    const match = matchErpBuildCommand(command);
    return match && this.guardActive(conversationId) ? erpBuildCommandRefusal(match) : null;
  }
}

/**
 * Remembers, per chat, which policy the provider session was told about after
 * each turn, so the instruction is sent again only when the policy changed,
 * the session is new, or the session may have lost it. Memory only: after a
 * restart the instruction is sent once more.
 */
export class ErpBuildInstructionDeliveries {
  private readonly delivered = new Map<string, { turnId: string; policy: ErpBuildPolicy }>();

  constructor(private readonly limit = 1_024) {}

  record(conversationId: string, turnId: string, policy: ErpBuildPolicy): void {
    this.delivered.delete(conversationId);
    this.delivered.set(conversationId, { turnId, policy });
    while (this.delivered.size > this.limit) this.delivered.delete(this.delivered.keys().next().value!);
  }

  /**
   * Whether the instruction must be sent with this turn. `sessionHeldLatestTurn`
   * is true only when the turn resumes the session the latest turn completed
   * on, without a compaction since.
   */
  due(input: {
    conversationId: string;
    policy: ErpBuildPolicy;
    latestTurnId: string | null;
    sessionHeldLatestTurn: boolean;
  }): boolean {
    if (!input.sessionHeldLatestTurn || input.latestTurnId === null) return true;
    const delivered = this.delivered.get(input.conversationId);
    return delivered?.turnId !== input.latestTurnId || delivered.policy !== input.policy;
  }
}
