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

function reportedTotals(value: unknown): AcpTokenTotals | null {
  const reported = record(value);
  const totalTokens = tokenCount(reported?.totalTokens);
  if (!reported || totalTokens === null) return null;
  return {
    totalTokens,
    inputTokens: tokenCount(reported.inputTokens),
    cachedReadTokens: tokenCount(reported.cachedReadTokens),
    cachedWriteTokens: tokenCount(reported.cachedWriteTokens),
    outputTokens: tokenCount(reported.outputTokens),
    thoughtTokens: tokenCount(reported.thoughtTokens),
  };
}

export class AcpUsageProjection {
  private usedTokens: number | null = null;
  private maxTokens: number | null = null;
  private sessionTotals = NO_TOTALS;
  private sessionTotalsReported = false;

  constructor(
    private readonly providerName: string,
    private readonly emitter: AgentHarnessEmitter,
  ) {}

  observeContextWindow(update: { used: unknown; size: unknown; cumulativeUsage?: unknown }): void {
    const usedTokens = tokenCount(update.used);
    const maxTokens = tokenCount(update.size);
    if (usedTokens === null || maxTokens === null) {
      throw new Error(`${this.providerName} ACP sent a malformed usage update.`);
    }
    const windowReported = usedTokens <= maxTokens;
    if (windowReported) {
      this.usedTokens = usedTokens;
      this.maxTokens = maxTokens;
    }
    const totalsReported = this.acceptSessionTotals(update.cumulativeUsage);
    if (windowReported || totalsReported) this.emit();
  }

  observePromptResponse(usage: unknown): void {
    const totals = this.sessionTotalsReported ? null : reportedTotals(usage);
    if (!totals) return;
    this.sessionTotals = totals;
    this.emit();
  }

  private acceptSessionTotals(cumulativeUsage: unknown): boolean {
    if (cumulativeUsage === null) {
      this.sessionTotals = NO_TOTALS;
      this.sessionTotalsReported = true;
      return true;
    }
    const totals = reportedTotals(cumulativeUsage);
    if (!totals) return false;
    this.sessionTotals = totals;
    this.sessionTotalsReported = true;
    return true;
  }

  private emit(): void {
    const totals = this.sessionTotals;
    if (this.usedTokens === null && totals.totalTokens === null) return;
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
