import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

import { claudeUsageLimitWait } from "./claude-message-projector-support";

export const CLAUDE_RETRY_BUDGET_MS = 10 * 60 * 1_000;
export const CLAUDE_USAGE_LIMIT_WAIT_MS = 14 * 60 * 1_000;
export const CLAUDE_USAGE_LIMIT_RESET_GRACE_MS = 2 * 60 * 1_000;
export const CLAUDE_RETRY_BUDGET_EXCEEDED_MESSAGE =
  "Claude exceeded the retry time limit without making progress.";
export const CLAUDE_USAGE_LIMIT_WAIT_MESSAGE =
  "Claude reached an account usage limit. Try again after it resets.";

export interface ClaudeRetryEnd {
  message: string;
  terminalEvent: "system/retry-budget-exceeded" | "system/usage-limit-wait";
  usageLimited: boolean;
}

type ClaudeApiRetryMessage = Extract<SDKMessage, { type: "system"; subtype: "api_retry" }>;

function isRetry(message: SDKMessage): boolean {
  return message.type === "system" && (
    message.subtype === "api_retry"
    || (message.subtype === "control_request_progress" && message.status === "api_retry")
  );
}

function isSubstantiveProgress(message: SDKMessage): boolean {
  if (message.type === "assistant" || message.type === "stream_event"
    || message.type === "result" || message.type === "tool_progress"
    || message.type === "tool_use_summary" || message.type === "user") {
    return true;
  }
  return message.type === "system" && (
    message.subtype === "compact_boundary"
    || message.subtype === "status"
    || message.subtype === "model_refusal_fallback"
  );
}

function retryDelayMs(message: ClaudeApiRetryMessage): number {
  const delay: unknown = message.retry_delay_ms;
  return typeof delay === "number" && Number.isFinite(delay) && delay > 0 ? delay : 0;
}

export class ClaudeRetryBudget {
  private startedAt: number | null = null;
  private deadlineAt: number | null = null;
  private waitsForUsageLimit = false;

  constructor(
    private readonly budgetMs: number,
    private readonly now: () => number,
  ) {}

  get deadline(): number | null {
    return this.deadlineAt;
  }

  observe(message: SDKMessage): ClaudeRetryEnd | null {
    if (!isRetry(message)) {
      if (isSubstantiveProgress(message)) {
        this.startedAt = null;
        this.deadlineAt = null;
        this.waitsForUsageLimit = false;
      }
      return null;
    }
    const now = this.now();
    const startedAt = this.startedAt ??= now;
    const budgetDeadline = startedAt + this.budgetMs;
    if (message.type === "system" && message.subtype === "api_retry") {
      const wait = claudeUsageLimitWait(message);
      this.waitsForUsageLimit = wait !== null;
      if (wait?.resetsAt) {
        const resumesAt = Math.max(Date.parse(wait.resetsAt), now + retryDelayMs(message));
        const deadline = resumesAt + CLAUDE_USAGE_LIMIT_RESET_GRACE_MS;
        if (deadline > startedAt + CLAUDE_USAGE_LIMIT_WAIT_MS) return this.end();
        this.deadlineAt = deadline;
      } else {
        this.deadlineAt = Math.max(this.deadlineAt ?? budgetDeadline, budgetDeadline);
      }
    }
    this.deadlineAt ??= budgetDeadline;
    return now >= this.deadlineAt ? this.end() : null;
  }

  end(): ClaudeRetryEnd {
    return this.waitsForUsageLimit
      ? { message: CLAUDE_USAGE_LIMIT_WAIT_MESSAGE, terminalEvent: "system/usage-limit-wait", usageLimited: true }
      : { message: CLAUDE_RETRY_BUDGET_EXCEEDED_MESSAGE, terminalEvent: "system/retry-budget-exceeded", usageLimited: false };
  }
}
