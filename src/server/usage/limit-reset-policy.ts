import type { AgentTurn, Conversation } from "../../shared/contracts";
import { providerNativeBackendProfile } from "../../shared/model-routing";
import type { UsageAccount } from "../../shared/provider-usage-limits";
import { usageWindowReach, type UsageWindowReach } from "../../shared/usage-window-reach";
import type { NativeUsageAccount } from "./subscription-io";

export function sameReportedReset(left: string, right: string): boolean {
  return Math.abs(Date.parse(left) - Date.parse(right)) <= 2_000;
}
const MAX_RESET_WAIT_MS = 31 * 86_400_000;
export const MISSED_RESUME_AFTER_MS = 60 * 60_000;
export function matchesFailedNativeTurn(conversation: Conversation, turn: AgentTurn | null): boolean {
  return conversation.archivedAt === null && conversation.settledAt === null && turn?.status === "failed"
    && conversation.providerId === turn.providerId
    && conversation.modelSelection.backendProfileId === providerNativeBackendProfile(conversation.providerId).id
    && conversation.modelSelection.backendProfileId === turn.modelSelection.backendProfileId
    && conversation.modelSelection.harnessId === turn.modelSelection.harnessId
    && (!conversation.model || conversation.model === turn.model)
    && (!conversation.reasoningEffort || conversation.reasoningEffort === turn.reasoningEffort)
    && conversation.interactionMode === turn.interactionMode && conversation.accessMode === turn.accessMode;
}
export function resumeAccountIdentity(account: NativeUsageAccount): string | null {
  return account.credentialFingerprint ?? account.identityKey ?? null;
}
type ResetQuota = { kind: "unknown" } | { kind: "available" } | { kind: "exhausted"; resetsAt: string };
function resumeWindowReach(
  providerId: UsageAccount["providerId"],
  window: UsageAccount["windows"][number],
  model: string,
  alias: string | null,
): UsageWindowReach {
  if (providerId === "claude") return usageWindowReach(window, [model, alias]);
  const accountWide = providerId === "codex"
    ? window.id === "codex:primary" || window.id === "codex:secondary"
    : providerId === "opencode" && model.startsWith("opencode-go/") && /^opencode:go_(rolling|weekly|monthly)$/u.test(window.id);
  return accountWide ? "account" : "unconfirmed";
}
export function resetQuota(account: UsageAccount, model: string, now = Date.now(), alias: string | null = null): ResetQuota {
  const updatedAt = Date.parse(account.updatedAt ?? "");
  if (account.status !== "ready" || !Number.isFinite(updatedAt) || updatedAt > now || now - updatedAt > 180_000) return { kind: "unknown" };
  const windows = account.windows.map((window) => ({ window, reach: resumeWindowReach(account.providerId, window, model, alias) }));
  if (windows.some(({ window, reach }) => window.remainingPercent === 0 && reach === "unconfirmed")) return { kind: "unknown" };
  const relevant = windows.filter(({ reach }) => reach === "account" || reach === "model").map(({ window }) => window);
  if (!relevant.length || relevant.some(({ remainingPercent }) => remainingPercent === null
    || !Number.isFinite(remainingPercent) || remainingPercent < 0 || remainingPercent > 100)) return { kind: "unknown" };
  const exhausted = relevant.filter((window) => window.remainingPercent === 0);
  if (!exhausted.length) return { kind: "available" };
  const resets = exhausted.map(({ resetsAt }) => Date.parse(resetsAt ?? ""));
  if (resets.some((reset) => !Number.isFinite(reset) || reset <= now || reset > now + MAX_RESET_WAIT_MS)) return { kind: "unknown" };
  return { kind: "exhausted", resetsAt: new Date(Math.max(...resets)).toISOString() };
}
