import { join } from "node:path";

import { RuntimeStore } from "../../../src/server/database";

export function addContextUsage(store: RuntimeStore, conversationId: string): void {
  store.upsertUsage({
    conversationId,
    usedTokens: 34_000,
    totalProcessedTokens: 34_000,
    totalProcessedScope: "session",
    maxTokens: 100_000,
    inputTokens: 30_000,
    cachedInputTokens: 0,
    cacheWriteInputTokens: null,
    outputTokens: 4_000,
    reasoningOutputTokens: null,
    compactsAutomatically: null,
  });
}

export function seedContextUsage(testDirectory: string, workspaceDirectory: string): void {
  const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory, {
    recoverInterruptedRuns: false,
  });
  try {
    const conversationId = store.shellSnapshot().activeConversationId;
    if (!conversationId) throw new Error("The context usage fixture has no active conversation.");
    addContextUsage(store, conversationId);
  } finally {
    store.close();
  }
}
