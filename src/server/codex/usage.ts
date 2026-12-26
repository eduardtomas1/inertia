import type { CodexUsageSnapshot } from "./types";
import { PROMPT_CACHE_LIFETIMES_MS, type PromptCacheFacts } from "../../shared/compact-on-return";
import { plainObjectOrNull } from "../../shared/plain-object";

function nonNegativeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function parseCodexTokenUsage(value: unknown): CodexUsageSnapshot | undefined {
  const usage = plainObjectOrNull(value);
  const last = plainObjectOrNull(usage?.last);
  const total = plainObjectOrNull(usage?.total);
  const usedTokens = nonNegativeNumber(last?.totalTokens);
  const totalProcessedTokens = nonNegativeNumber(total?.totalTokens);
  const maxTokens = nonNegativeNumber(usage?.modelContextWindow);
  if (usedTokens === null && totalProcessedTokens === null && maxTokens === null) return undefined;
  return {
    usedTokens,
    totalProcessedTokens,
    totalProcessedScope: "thread",
    maxTokens,
    inputTokens: nonNegativeNumber(last?.inputTokens),
    cachedInputTokens: nonNegativeNumber(last?.cachedInputTokens),
    cacheWriteInputTokens: nonNegativeNumber(last?.cacheWriteInputTokens),
    outputTokens: nonNegativeNumber(last?.outputTokens),
    reasoningOutputTokens: nonNegativeNumber(last?.reasoningOutputTokens),
    compactsAutomatically: null,
  };
}

export function createCodexPromptCacheClock(now: () => Date = () => new Date()): {
  attach(usage: CodexUsageSnapshot): CodexUsageSnapshot & { promptCache: PromptCacheFacts };
} {
  return {
    attach(usage) {
      return {
        ...usage,
        promptCache: {
          lastRequestStartedAt: now().toISOString(),
          lifetimeMs: PROMPT_CACHE_LIFETIMES_MS.openai,
          source: "assumed",
        },
      };
    },
  };
}
