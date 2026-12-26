import type { AgentHarnessEmitter } from "./agent-harness";

interface AcpTokenTotals {
  totalTokens: number | null;
  inputTokens: number | null;
  cachedReadTokens: number | null;
  cachedWriteTokens: number | null;
  outputTokens: number | null;
  thoughtTokens: number | null;
}

const NO_TOTALS: AcpTokenTotals = {
  totalTokens: null,
  inputTokens: null,
  cachedReadTokens: null,
  cachedWriteTokens: null,
  outputTokens: null,
  thoughtTokens: null,
};

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function tokenTotals(value: Record<string, unknown>): AcpTokenTotals {
  return {
    totalTokens: tokenCount(value.totalTokens),
    inputTokens: tokenCount(value.inputTokens),
    cachedReadTokens: tokenCount(value.cachedReadTokens),
    cachedWriteTokens: tokenCount(value.cachedWriteTokens),
    outputTokens: tokenCount(value.outputTokens),
    thoughtTokens: tokenCount(value.thoughtTokens),
  };
}

export class AcpUsageProjection {
  private usedTokens: number | null = null;
  private maxTokens: number | null = null;

  constructor(
    private readonly providerName: string,
    private readonly emitter: AgentHarnessEmitter,
  ) {}

  observeContextWindow(update: { used: unknown; size: unknown }): void {
    const usedTokens = tokenCount(update.used);
    const maxTokens = tokenCount(update.size);
    if (usedTokens === null || maxTokens === null) {
      throw new Error(`${this.providerName} ACP sent a malformed usage update.`);
    }
    if (usedTokens > maxTokens) return;
    this.usedTokens = usedTokens;
    this.maxTokens = maxTokens;
    this.emit(NO_TOTALS);
  }

  observePromptResponse(usage: unknown): void {
    const reported = record(usage);
    if (reported) this.emit(tokenTotals(reported));
  }

  private emit(totals: AcpTokenTotals): void {
    this.emitter.capability("usage-tokens", true);
    this.emitter.rich({
      type: "usage",
      usage: {
        usedTokens: this.usedTokens,
        totalProcessedTokens: totals.totalTokens,
        totalProcessedScope: "session",
        maxTokens: this.maxTokens,
        inputTokens: totals.inputTokens,
        cachedInputTokens: totals.cachedReadTokens,
        cacheWriteInputTokens: totals.cachedWriteTokens,
        outputTokens: totals.outputTokens,
        reasoningOutputTokens: totals.thoughtTokens,
        compactsAutomatically: null,
      },
    });
  }
}
