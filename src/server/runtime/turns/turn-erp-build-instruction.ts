import {
  ERP_BUILD_INSTRUCTION_LABEL,
  erpBuildInstructionText,
  type ErpBuildInstructionDeliveries,
} from "../../erp/erp-build-policy-service";
import type { HiddenProviderInstruction } from "./request-context";
import type { TurnControllerHooks } from "./turn-controller-types";

/** What a turn carries for the chat's Etendo/Openbravo build policy. */
export interface TurnErpBuildInstruction {
  /** Sent with this turn because the provider session may not know the policy. */
  due: readonly HiddenProviderInstruction[];
  /** Added only when a fresh provider session is assembled and it is not already due. */
  freshSession: readonly HiddenProviderInstruction[];
  /** The provider input field that lets harness gates refuse matching commands. */
  providerInput: { erpBuildGuard?: true };
  /** Remembers the policy the adopted turn's session was told about. */
  record(turnId: string): void;
}

const NONE: TurnErpBuildInstruction = { due: [], freshSession: [], providerInput: {}, record: () => undefined };

/**
 * Reads the chat's policy once for the turn. A failed read never blocks the
 * turn; the runtime's live approval check still applies. The instruction is
 * sent again only for a new session, a policy change since the latest turn, or
 * a session the latest turn did not settle on. Watcher turns carry nothing;
 * goal starts and provider commands keep the guard but send no instruction.
 */
export function resolveTurnErpBuildInstruction(input: {
  hooks: Pick<TurnControllerHooks, "erpBuildPolicyForTurn">;
  deliveries: ErpBuildInstructionDeliveries | undefined;
  conversationId: string;
  watcherTurn: boolean;
  instructionAllowed: boolean;
  latestTurnId: string | null;
  /** Read only when an ERP instruction could be sent, so other chats pay nothing for it. */
  sessionHeldLatestTurn: () => boolean;
}): TurnErpBuildInstruction {
  if (input.watcherTurn) return NONE;
  let state;
  try {
    state = input.hooks.erpBuildPolicyForTurn?.({ conversationId: input.conversationId }) ?? null;
  } catch {
    return NONE;
  }
  if (!state?.applies) return NONE;
  const policy = state.policy;
  const providerInput = policy === "user-runs" ? { erpBuildGuard: true as const } : {};
  if (!input.instructionAllowed) return { ...NONE, providerInput };
  const instruction = [{ label: ERP_BUILD_INSTRUCTION_LABEL, text: erpBuildInstructionText(policy, state.workspace) }];
  const due = input.deliveries?.due({
    conversationId: input.conversationId,
    policy,
    latestTurnId: input.latestTurnId,
    sessionHeldLatestTurn: input.latestTurnId !== null && input.sessionHeldLatestTurn(),
  }) ?? true;
  return {
    due: due ? instruction : [],
    freshSession: due ? [] : instruction,
    providerInput,
    record: (turnId) => input.deliveries?.record(input.conversationId, turnId, policy),
  };
}
