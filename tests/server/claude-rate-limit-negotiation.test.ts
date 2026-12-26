import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";

import type { AgentHarnessEmitter } from "../../src/server/provider/agent-harness";
import { ClaudeMessageProjector } from "../../src/server/provider/claude-message-projector";
import { ClaudeUsageLedger } from "../../src/server/provider/claude-usage";

const rateLimitEvent = {
  type: "rate_limit_event",
  session_id: "33333333-3333-4333-8333-333333333333",
  rate_limit_info: {
    status: "allowed",
    rateLimitType: "five_hour",
    utilization: 0.3,
    resetsAt: 1_893_456_000,
  },
} as unknown as SDKMessage;

function projector(usesNativeAnthropic: boolean): { calls: string[]; projector: ClaudeMessageProjector } {
  const calls: string[] = [];
  const emitter = {
    capability: (capabilityId: string, available: boolean) => {
      calls.push(`capability:${capabilityId}:${available}`);
    },
    rich: (event: { type: string }) => {
      calls.push(`rich:${event.type}`);
    },
  } as unknown as AgentHarnessEmitter;
  return {
    calls,
    projector: new ClaudeMessageProjector({
      emitter,
      text: {} as never,
      usesNativeAnthropic,
      usage: new ClaudeUsageLedger(false),
      contextUsage: () => null,
      acceptContextUsage: () => undefined,
      refreshContextUsage: () => undefined,
    }),
  };
}

describe("Claude rate-limit negotiation", () => {
  it("announces rate limits before every rate-limit metadata", () => {
    const { calls, projector: claude } = projector(true);
    claude.observe(rateLimitEvent, false);
    claude.observe(rateLimitEvent, false);
    // Re-announcing is idempotent for the run coordinator's negotiated set.
    expect(calls).toEqual([
      "capability:rate-limits:true",
      "rich:metadata",
      "capability:rate-limits:true",
      "rich:metadata",
    ]);
  });

  it("reports both unified windows from a current Claude Code event while the turn runs", () => {
    const reported: unknown[] = [];
    const emitter = {
      capability: () => undefined,
      rich: (event: { type: string; metadata?: { rateLimits?: unknown[] } }) => {
        if (event.type === "metadata") reported.push(...(event.metadata?.rateLimits ?? []));
      },
    } as unknown as AgentHarnessEmitter;
    const claude = new ClaudeMessageProjector({
      emitter,
      text: {} as never,
      usesNativeAnthropic: true,
      usage: new ClaudeUsageLedger(false),
      contextUsage: () => null,
      acceptContextUsage: () => undefined,
      refreshContextUsage: () => undefined,
    });
    claude.observe({
      type: "rate_limit_event",
      session_id: "33333333-3333-4333-8333-333333333333",
      rate_limit_info: {
        status: "allowed",
        rateLimitType: "five_hour",
        unifiedWindows: {
          five_hour: { utilization: 0.18, resetsAt: 1_792_417_800 },
          seven_day: { utilization: 0.28, resetsAt: 1_792_854_000 },
        },
      },
    } as unknown as SDKMessage, false);
    expect(reported).toEqual([
      expect.objectContaining({ id: "claude:five_hour", usedPercent: expect.closeTo(18) }),
      expect.objectContaining({ id: "claude:seven_day", usedPercent: expect.closeTo(28) }),
    ]);
  });

  it("neither announces nor reports rate limits for a non-native backend", () => {
    const { calls, projector: claude } = projector(false);
    claude.observe(rateLimitEvent, false);
    expect(calls).toEqual([]);
  });

  it("ignores a native rate-limit event without limit information", () => {
    const { calls, projector: claude } = projector(true);
    expect(() => claude.observe({
      type: "rate_limit_event",
      session_id: "33333333-3333-4333-8333-333333333333",
    } as unknown as SDKMessage, false)).not.toThrow();
    expect(claude.rateLimitRejected).toBe(false);
    expect(calls).toEqual([]);
  });

  function usageLimitRetry(usageLimit: unknown): SDKMessage {
    return {
      type: "system",
      subtype: "api_retry",
      attempt: 1,
      max_retries: 10,
      retry_delay_ms: 500,
      error_status: 429,
      error: "rate_limit",
      usage_limit: usageLimit,
      uuid: "44444444-4444-4444-8444-444444444444",
      session_id: "33333333-3333-4333-8333-333333333333",
    } as unknown as SDKMessage;
  }

  function reportedLimits(usesNativeAnthropic: boolean, usageLimit: unknown): unknown[] {
    const reported: unknown[] = [];
    const emitter = {
      capability: () => undefined,
      status: () => undefined,
      activity: () => undefined,
      rich: (event: { type: string; metadata?: { rateLimits?: unknown[] } }) => {
        if (event.type === "metadata") reported.push(...(event.metadata?.rateLimits ?? []));
      },
    } as unknown as AgentHarnessEmitter;
    new ClaudeMessageProjector({
      emitter,
      text: {} as never,
      usesNativeAnthropic,
      usage: new ClaudeUsageLedger(false),
      contextUsage: () => null,
      acceptContextUsage: () => undefined,
      refreshContextUsage: () => undefined,
    }).observe(usageLimitRetry(usageLimit), false);
    return reported;
  }

  it("reports the limit a retry waits for as used up until its reset, without a rate-limit event", () => {
    expect(reportedLimits(true, { rate_limit_type: "five_hour", resets_at: 1_893_456_000 })).toEqual([
      expect.objectContaining({
        id: "claude:five_hour",
        usedPercent: 100,
        remainingPercent: 0,
        resetsAt: "2030-01-01T00:00:00.000Z",
      }),
    ]);
  });

  it.each([
    ["no limit name", { resets_at: 1_893_456_000 }],
    ["a malformed limit name", { rate_limit_type: "five hour", resets_at: 1_893_456_000 }],
    ["no reset time", { rate_limit_type: "five_hour" }],
    ["a malformed reset time", { rate_limit_type: "five_hour", resets_at: "soon" }],
  ])("reports no limit for a usage limit wait with %s", (_name, usageLimit) => {
    expect(reportedLimits(true, usageLimit)).toEqual([]);
  });

  it("reports no limit from a usage limit wait on an API key route", () => {
    expect(reportedLimits(false, { rate_limit_type: "five_hour", resets_at: 1_893_456_000 })).toEqual([]);
  });
});
