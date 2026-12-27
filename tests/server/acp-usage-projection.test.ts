// @inertia-test-suite portable
import { describe, expect, it } from "vitest";

import { AcpUsageProjection } from "../../src/server/provider/acp-usage-projection";
import {
  createAgentHarnessEmitter,
  type AgentHarnessEvent,
} from "../../src/server/provider/agent-harness";

function projection() {
  const events: AgentHarnessEvent[] = [];
  const usage = new AcpUsageProjection("Fixture", createAgentHarnessEmitter(
    "cursor",
    "acp-usage-projection",
    { onEvent: (event) => events.push(event) },
    "acp-usage-projection-run",
    "acp-usage-projection-turn",
  ));
  const reported = () => events.flatMap((event) => (
    event.type === "extension" && "event" in event && event.event.type === "usage" ? [event.event.usage] : []
  ));
  return { usage, reported };
}

const SESSION_TOTAL = {
  totalTokens: 900, inputTokens: 700, outputTokens: 200, thoughtTokens: 50, cachedReadTokens: 300, cachedWriteTokens: 40,
  models: [{ modelId: "fixture-model", totalTokens: 900 }],
};

describe("ACP usage projection", () => {
  it("reports the session total an agent sends with its context window", () => {
    const { usage, reported } = projection();
    usage.observeContextWindow({ used: 10, size: 1000, cumulativeUsage: SESSION_TOTAL });
    expect(reported()).toEqual([{
      usedTokens: 10, maxTokens: 1000, totalProcessedTokens: 900, totalProcessedScope: "session",
      inputTokens: 700, cachedInputTokens: 300, cacheWriteInputTokens: 40, outputTokens: 200,
      reasoningOutputTokens: 50, compactsAutomatically: null,
    }]);
  });

  it("keeps the session total when a later update omits it and replaces it as a whole when one arrives", () => {
    const { usage, reported } = projection();
    usage.observeContextWindow({ used: 10, size: 1000, cumulativeUsage: SESSION_TOTAL });
    usage.observeContextWindow({ used: 20, size: 1000 });
    usage.observeContextWindow({ used: 30, size: 1000, cumulativeUsage: { totalTokens: 40 } });
    expect(reported().map((entry) => [entry.usedTokens, entry.totalProcessedTokens, entry.inputTokens]))
      .toEqual([[10, 900, 700], [20, 900, 700], [30, 40, null]]);
  });

  it("clears the session total when the agent sends null", () => {
    const { usage, reported } = projection();
    usage.observeContextWindow({ used: 10, size: 1000, cumulativeUsage: SESSION_TOTAL });
    usage.observeContextWindow({ used: 20, size: 1000, cumulativeUsage: null });
    usage.observePromptResponse({ totalTokens: 350 });
    expect(reported().map((entry) => [entry.usedTokens, entry.totalProcessedTokens]))
      .toEqual([[10, 900], [20, null]]);
  });

  it.each([
    "900", 900, [SESSION_TOTAL], {}, { totalTokens: -1 }, { totalTokens: 1.5 }, { totalTokens: 2 ** 53 }, { totalTokens: "900" },
  ])("keeps the previous session total when an update carries a malformed one (%j)", (malformed) => {
    const { usage, reported } = projection();
    usage.observeContextWindow({ used: 10, size: 1000, cumulativeUsage: SESSION_TOTAL });
    usage.observeContextWindow({ used: 20, size: 1000, cumulativeUsage: malformed });
    expect(reported().map((entry) => [entry.usedTokens, entry.totalProcessedTokens]))
      .toEqual([[10, 900], [20, 900]]);
  });

  it("drops a malformed category count without dropping the total", () => {
    const { usage, reported } = projection();
    usage.observeContextWindow({ used: 10, size: 1000, cumulativeUsage: {
      totalTokens: 900, inputTokens: -1, outputTokens: 0.5, thoughtTokens: "50", cachedReadTokens: null, cachedWriteTokens: 2 ** 53,
    } });
    expect(reported()).toEqual([{
      usedTokens: 10, maxTokens: 1000, totalProcessedTokens: 900, totalProcessedScope: "session",
      inputTokens: null, cachedInputTokens: null, cacheWriteInputTokens: null, outputTokens: null,
      reasoningOutputTokens: null, compactsAutomatically: null,
    }]);
  });

  it("reports a session total sent with a context window it cannot use, and keeps the last usable window", () => {
    const { usage, reported } = projection();
    usage.observeContextWindow({ used: 10, size: 1000 });
    usage.observeContextWindow({ used: 2000, size: 1000 });
    usage.observeContextWindow({ used: 2000, size: 1000, cumulativeUsage: SESSION_TOTAL });
    expect(reported().map((entry) => [entry.usedTokens, entry.maxTokens, entry.totalProcessedTokens]))
      .toEqual([[10, 1000, null], [10, 1000, 900]]);
  });

  it("uses the prompt response total only while the agent has sent no session total", () => {
    const legacy = projection();
    legacy.usage.observeContextWindow({ used: 10, size: 1000 });
    legacy.usage.observePromptResponse({ totalTokens: 350, inputTokens: 320 });
    expect(legacy.reported().at(-1)).toMatchObject({ usedTokens: 10, totalProcessedTokens: 350, inputTokens: 320 });

    const current = projection();
    current.usage.observeContextWindow({ used: 10, size: 1000, cumulativeUsage: SESSION_TOTAL });
    current.usage.observePromptResponse({ totalTokens: 350, inputTokens: 320 });
    expect(current.reported()).toHaveLength(1);
    expect(current.reported().at(-1)).toMatchObject({ totalProcessedTokens: 900, inputTokens: 700 });
  });

  it("still uses the prompt response total after an agent that never sends one says it has none", () => {
    const { usage, reported } = projection();
    usage.observeContextWindow({ used: 10, size: 1000, cumulativeUsage: null });
    usage.observePromptResponse({ totalTokens: 350, inputTokens: 320 });
    expect(reported().at(-1)).toMatchObject({ usedTokens: 10, totalProcessedTokens: 350, inputTokens: 320 });
  });

  it.each([
    ["an empty object", {}],
    ["a negative total", { totalTokens: -1 }],
    ["a total beyond the safe integer range", { totalTokens: 2 ** 53 }],
    ["category counts without a total", { inputTokens: 320, outputTokens: 30 }],
    ["text", "350"],
    ["a list", [350]],
  ])("reports nothing for a prompt response usage that is %s", (_name, usage) => {
    const alone = projection();
    alone.usage.observePromptResponse(usage);
    expect(alone.reported()).toEqual([]);

    const afterWindow = projection();
    afterWindow.usage.observeContextWindow({ used: 10, size: 1000 });
    afterWindow.usage.observePromptResponse(usage);
    expect(afterWindow.reported()).toHaveLength(1);
  });

  it("reports nothing when neither a context window nor a total is known", () => {
    const { usage, reported } = projection();
    usage.observeContextWindow({ used: 2000, size: 1000 });
    usage.observeContextWindow({ used: 2000, size: 1000, cumulativeUsage: null });
    usage.observeContextWindow({ used: 2000, size: 1000, cumulativeUsage: { inputTokens: 5 } });
    expect(reported()).toEqual([]);
  });

  it("refuses a context window outside the safe integer range", () => {
    const { usage, reported } = projection();
    expect(() => usage.observeContextWindow({ used: 2 ** 53, size: 2 ** 54, cumulativeUsage: SESSION_TOTAL }))
      .toThrow("Fixture ACP sent a malformed usage update.");
    expect(reported()).toEqual([]);
  });
});
