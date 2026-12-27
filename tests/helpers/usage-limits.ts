import type { ThreadUsageSnapshot } from "../../src/shared/contracts";
import type { UsageAccount } from "../../src/shared/provider-usage-limits";
export function usageAccount(update: Partial<UsageAccount> = {}): UsageAccount {
  const now = new Date().toISOString();
  return { id: "native:codex", providerId: "codex", providerLabel: "Codex", label: "Codex account", email: "fixture@example.test", plan: "pro", identityKey: "account-a", sources: ["This computer"], status: "ready", detail: null, updatedAt: now, checkedAt: now,
    windows: [{ id: "codex:primary", label: "Codex usage", remainingPercent: 60, windowMinutes: 300, resetsAt: new Date(Date.now() + 7200000).toISOString() }],
    credits: { availableCount: 2, nextCreditId: "test-credit-a", expiresAt: null }, canReset: true, ...update };
}

export function threadUsage(update: Partial<ThreadUsageSnapshot> = {}): ThreadUsageSnapshot {
  return {
    conversationId: "conversation",
    turnId: null,
    usedTokens: 50,
    totalProcessedTokens: 500,
    totalProcessedScope: "thread",
    maxTokens: 100,
    inputTokens: 40,
    cachedInputTokens: 10,
    cacheWriteInputTokens: null,
    outputTokens: 10,
    reasoningOutputTokens: 2,
    compactsAutomatically: null,
    updatedAt: "2026-07-22T10:00:00.000Z",
    ...update,
  };
}
