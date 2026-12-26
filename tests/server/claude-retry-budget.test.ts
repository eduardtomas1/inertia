// @inertia-test-suite portable
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, describe, expect, it } from "vitest";

import { createClaudeAgentSdkHarness } from "../../src/server/provider/claude-agent-sdk-harness";
import {
  CLAUDE_RETRY_BUDGET_EXCEEDED_MESSAGE,
  CLAUDE_RETRY_BUDGET_MS,
  CLAUDE_USAGE_LIMIT_RESET_GRACE_MS,
  CLAUDE_USAGE_LIMIT_WAIT_MESSAGE,
  CLAUDE_USAGE_LIMIT_WAIT_MS,
  ClaudeRetryBudget,
} from "../../src/server/provider/claude-retry-budget";
import {
  CLAUDE_PROTOCOL_SESSION_ID,
  claudeSuccessResult,
  fixtureClaudeQuery,
} from "../helpers/claude-agent-sdk-protocol";
import { portableFixtureRoot, removePortableFixture } from "../helpers/portable-provider-fixture";
import { DEFAULT_SILENT_RETRY_WATCHDOG_MS } from "../../src/server/runtime/turns/turn-timeout-coordinator";
import { nativeProviderRunInput } from "./model-route-fixture";

const MINUTE = 60_000;
const LATEST_AWAITED_RESET_MS = CLAUDE_USAGE_LIMIT_WAIT_MS - CLAUDE_USAGE_LIMIT_RESET_GRACE_MS;
const START = Date.parse("2026-12-26T12:00:00.000Z");
const USAGE_LIMITED = {
  message: CLAUDE_USAGE_LIMIT_WAIT_MESSAGE,
  terminalEvent: "system/usage-limit-wait",
  usageLimited: true,
};
const OUT_OF_RETRIES = {
  message: CLAUDE_RETRY_BUDGET_EXCEEDED_MESSAGE,
  terminalEvent: "system/retry-budget-exceeded",
  usageLimited: false,
};

function apiRetry(fields: Record<string, unknown> = {}): SDKMessage {
  return {
    type: "system",
    subtype: "api_retry",
    attempt: 1,
    max_retries: 10,
    retry_delay_ms: 500,
    error_status: 429,
    error: "rate_limit",
    uuid: "api-retry",
    session_id: CLAUDE_PROTOCOL_SESSION_ID,
    ...fields,
  } as unknown as SDKMessage;
}

function usageLimitRetry(resetsAt: unknown, fields: Record<string, unknown> = {}): SDKMessage {
  return apiRetry({ usage_limit: { rate_limit_type: "five_hour", resets_at: resetsAt }, ...fields });
}

function controlRetry(): SDKMessage {
  return {
    type: "system",
    subtype: "control_request_progress",
    request_id: "control-request",
    status: "api_retry",
    attempt: 1,
    max_retries: 10,
    retry_delay_ms: 500,
    error_status: 529,
    uuid: "control-retry",
    session_id: CLAUDE_PROTOCOL_SESSION_ID,
  } as unknown as SDKMessage;
}

function progress(): SDKMessage {
  return {
    type: "system",
    subtype: "status",
    status: "requesting",
    uuid: "status",
    session_id: CLAUDE_PROTOCOL_SESSION_ID,
  } as unknown as SDKMessage;
}

function seconds(time: number): number {
  return time / 1_000;
}

function budgetAt(start: number): { budget: ClaudeRetryBudget; at: (time: number) => void } {
  let clock = start;
  return {
    budget: new ClaudeRetryBudget(CLAUDE_RETRY_BUDGET_MS, () => clock),
    at: (time) => { clock = time; },
  };
}

describe("Claude retry budget", () => {
  it("ends every wait before the runtime stops a turn that only retries", () => {
    expect(CLAUDE_RETRY_BUDGET_MS).toBeLessThan(CLAUDE_USAGE_LIMIT_WAIT_MS);
    expect(CLAUDE_USAGE_LIMIT_WAIT_MS).toBeLessThan(DEFAULT_SILENT_RETRY_WATCHDOG_MS);
    expect(LATEST_AWAITED_RESET_MS).toBe(12 * MINUTE);
  });

  it("gives ordinary retries ten minutes", () => {
    const { budget, at } = budgetAt(START);

    expect(budget.deadline).toBeNull();
    expect(budget.observe(apiRetry({ error_status: 529, error: "overloaded" }))).toBeNull();
    expect(budget.deadline).toBe(START + CLAUDE_RETRY_BUDGET_MS);
    at(START + CLAUDE_RETRY_BUDGET_MS - 1);
    expect(budget.observe(controlRetry())).toBeNull();
    at(START + CLAUDE_RETRY_BUDGET_MS);
    expect(budget.observe(apiRetry({ error_status: 529, error: "overloaded" }))).toEqual(OUT_OF_RETRIES);
    expect(budget.end()).toEqual(OUT_OF_RETRIES);
  });

  it("starts again after progress", () => {
    const { budget, at } = budgetAt(START);

    budget.observe(usageLimitRetry(seconds(START + MINUTE)));
    at(START + MINUTE);
    expect(budget.observe(progress())).toBeNull();
    expect(budget.deadline).toBeNull();
    at(START + 30 * MINUTE);
    expect(budget.observe(apiRetry())).toBeNull();
    expect(budget.deadline).toBe(START + 30 * MINUTE + CLAUDE_RETRY_BUDGET_MS);
    expect(budget.end()).toEqual(OUT_OF_RETRIES);
  });

  it.each([
    ["four hours away", 4 * 60 * MINUTE],
    ["one second past the latest awaited reset", LATEST_AWAITED_RESET_MS + 1_000],
  ])("ends at the first notice when the limit resets %s", (_name, resetsIn) => {
    const { budget } = budgetAt(START);

    expect(budget.observe(usageLimitRetry(seconds(START + resetsIn)))).toEqual(USAGE_LIMITED);
  });

  it.each([
    ["inside the retry budget", 5 * MINUTE],
    ["just past the retry budget", 11 * MINUTE],
    ["at the latest awaited reset", LATEST_AWAITED_RESET_MS],
  ])("waits until just past a reset %s", (_name, resetsIn) => {
    const { budget, at } = budgetAt(START);
    const deadline = START + resetsIn + CLAUDE_USAGE_LIMIT_RESET_GRACE_MS;

    expect(budget.observe(usageLimitRetry(seconds(START + resetsIn)))).toBeNull();
    expect(budget.deadline).toBe(deadline);
    at(deadline - 1);
    expect(budget.observe(controlRetry())).toBeNull();
    at(deadline);
    expect(budget.observe(controlRetry())).toEqual(USAGE_LIMITED);
  });

  it("waits for Claude's own next attempt when that comes after the reset", () => {
    const { budget } = budgetAt(START);

    expect(budget.observe(usageLimitRetry(seconds(START + MINUTE), { retry_delay_ms: 6 * MINUTE }))).toBeNull();
    expect(budget.deadline).toBe(START + 6 * MINUTE + CLAUDE_USAGE_LIMIT_RESET_GRACE_MS);
  });

  it("ends at the first notice when Claude's next attempt comes too late to wait for", () => {
    const { budget } = budgetAt(START);

    expect(budget.observe(usageLimitRetry(seconds(START + MINUTE), { retry_delay_ms: 6 * 60 * MINUTE })))
      .toEqual(USAGE_LIMITED);
  });

  it("measures the longest wait from the first retry", () => {
    const { budget, at } = budgetAt(START);

    budget.observe(apiRetry({ error_status: 529, error: "overloaded" }));
    at(START + 8 * MINUTE);
    expect(budget.observe(usageLimitRetry(seconds(START + 11 * MINUTE)))).toBeNull();
    at(START + 11 * MINUTE);
    expect(budget.observe(usageLimitRetry(seconds(START + 13 * MINUTE)))).toEqual(USAGE_LIMITED);
  });

  it.each([
    ["no reset time", undefined],
    ["a reset time that is not a time", "soon"],
    ["a reset time that is not finite", Number.NaN],
  ])("keeps the ten-minute budget for a usage limit with %s", (_name, resetsAt) => {
    const { budget, at } = budgetAt(START);

    expect(budget.observe(usageLimitRetry(resetsAt))).toBeNull();
    expect(budget.deadline).toBe(START + CLAUDE_RETRY_BUDGET_MS);
    at(START + CLAUDE_RETRY_BUDGET_MS - 1);
    expect(budget.observe(usageLimitRetry(resetsAt))).toBeNull();
    at(START + CLAUDE_RETRY_BUDGET_MS);
    expect(budget.observe(usageLimitRetry(resetsAt))).toEqual(USAGE_LIMITED);
  });

  it("keeps the usage limit result when a control request retry follows", () => {
    const { budget, at } = budgetAt(START);

    budget.observe(usageLimitRetry(undefined));
    at(START + MINUTE);
    expect(budget.observe(controlRetry())).toBeNull();
    expect(budget.deadline).toBe(START + CLAUDE_RETRY_BUDGET_MS);
    expect(budget.end()).toEqual(USAGE_LIMITED);
    at(START + CLAUDE_RETRY_BUDGET_MS);
    expect(budget.observe(controlRetry())).toEqual(USAGE_LIMITED);
  });

  it("returns to the ordinary result when a later API retry names no usage limit", () => {
    const { budget, at } = budgetAt(START);

    budget.observe(usageLimitRetry(seconds(START + 12 * MINUTE)));
    at(START + 12 * MINUTE + 1_000);
    expect(budget.observe(apiRetry({ error_status: 529, error: "overloaded" }))).toBeNull();
    expect(budget.deadline).toBe(START + 12 * MINUTE + CLAUDE_USAGE_LIMIT_RESET_GRACE_MS);
    expect(budget.end()).toEqual(OUT_OF_RETRIES);
  });

  it("gives an ordinary retry the rest of the budget after an early reset", () => {
    const { budget, at } = budgetAt(START);

    budget.observe(usageLimitRetry(seconds(START + MINUTE)));
    at(START + MINUTE + 1_000);
    expect(budget.observe(apiRetry({ error_status: 529, error: "overloaded" }))).toBeNull();
    expect(budget.deadline).toBe(START + CLAUDE_RETRY_BUDGET_MS);
  });
});

describe("Claude turns that wait for a usage limit", () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map(removePortableFixture));
  });

  function start(
    name: string,
    messages: () => AsyncGenerator<SDKMessage>,
    options: { now?: () => number; retryBudgetMs?: number } = {},
    labels: string[] = [],
  ) {
    const root = portableFixtureRoot(name);
    roots.push(root);
    return createClaudeAgentSdkHarness({
      ...options,
      createQuery: () => fixtureClaudeQuery(messages()),
    }).start({
      input: nativeProviderRunInput({
        providerId: "claude",
        conversationId: name,
        cwd: root,
        prompt: "Hello",
        interactionMode: "build",
        access: "supervised",
      }),
      executable: process.execPath,
      environment: {},
      providerNativeToolsAvailable: true,
      callbacks: { onEvent: (event) => { if (event.type === "activity") labels.push(event.label); } },
    });
  }

  it("ends as usage limited at the first notice of a distant reset", async () => {
    let release!: () => void;
    const stalled = new Promise<void>((resolve) => { release = resolve; });
    const labels: string[] = [];
    const run = start("claude-usage-limit-distant", async function* () {
      yield usageLimitRetry(seconds(START + 4 * 60 * MINUTE));
      await stalled;
    }, { now: () => START }, labels);

    try {
      expect(await run.result).toMatchObject({
        status: "failed",
        error: CLAUDE_USAGE_LIMIT_WAIT_MESSAGE,
        cleanupConfirmed: true,
        failure: {
          reason: "provider-error",
          message: CLAUDE_USAGE_LIMIT_WAIT_MESSAGE,
          terminalEvent: "system/usage-limit-wait",
          usageLimited: true,
        },
      });
      expect(labels).toEqual([
        "Claude is waiting for a usage limit to reset",
        CLAUDE_USAGE_LIMIT_WAIT_MESSAGE,
      ]);
    } finally {
      release();
    }
  });

  it("finishes a turn whose limit resets just past the retry budget", async () => {
    let clock = START;
    const run = start("claude-usage-limit-near", async function* () {
      yield usageLimitRetry(seconds(START + 11 * MINUTE));
      clock = START + 11 * MINUTE;
      yield controlRetry();
      clock = START + 11 * MINUTE + 30_000;
      yield claudeSuccessResult("Done", "completed");
    }, { now: () => clock });

    expect(await run.result).toMatchObject({ status: "completed", text: "Done" });
  });

  it("ends as usage limited when nothing follows a reset", async () => {
    let clock = START;
    const run = start("claude-usage-limit-silent", async function* () {
      yield usageLimitRetry(seconds(START + 5 * MINUTE));
      clock = START + 5 * MINUTE + CLAUDE_USAGE_LIMIT_RESET_GRACE_MS;
      yield controlRetry();
      yield claudeSuccessResult("Too late", "completed");
    }, { now: () => clock });

    expect(await run.result).toMatchObject({
      status: "failed",
      error: CLAUDE_USAGE_LIMIT_WAIT_MESSAGE,
      failure: { terminalEvent: "system/usage-limit-wait", usageLimited: true },
    });
  });

  it("ends a stalled wait with no reset time as usage limited when the budget runs out", async () => {
    let release!: () => void;
    const stalled = new Promise<void>((resolve) => { release = resolve; });
    const run = start("claude-usage-limit-stalled", async function* () {
      yield usageLimitRetry(undefined);
      yield controlRetry();
      await stalled;
    }, { retryBudgetMs: 40 });

    try {
      expect(await run.result).toMatchObject({
        status: "failed",
        error: CLAUDE_USAGE_LIMIT_WAIT_MESSAGE,
        cleanupConfirmed: true,
        failure: { terminalEvent: "system/usage-limit-wait", usageLimited: true },
      });
    } finally {
      release();
    }
  });
});
