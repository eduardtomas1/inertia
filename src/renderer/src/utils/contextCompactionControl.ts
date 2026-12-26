import type { Conversation } from "@shared/contracts";
import type { ConversationCompactionState } from "@shared/compact-on-return";
import { explicitCompactionUnavailableReason } from "@shared/provider";

export interface ContextCompactionControl {
  state: "ready" | "compacting" | "blocked";
  reason: string | null;
  run: () => Promise<{ message: string }>;
}

export function contextCompactionControl(
  conversation: Pick<Conversation, "providerId" | "providerSessionId" | "status" | "archivedAt"> | null | undefined,
  compaction: Pick<ConversationCompactionState, "state"> | null,
  run: ContextCompactionControl["run"],
): ContextCompactionControl | null {
  if (!conversation || conversation.archivedAt !== null) return null;
  if (explicitCompactionUnavailableReason(conversation.providerId)) return null;
  if (compaction?.state === "compacting") return { state: "compacting", reason: null, run };
  if (conversation.status === "running" || conversation.status === "needs-input") {
    return { state: "blocked", reason: "Wait for the current provider turn to finish.", run };
  }
  if (!conversation.providerSessionId) {
    return { state: "blocked", reason: "Nothing to compact yet. Send a message first.", run };
  }
  return { state: "ready", reason: null, run };
}
