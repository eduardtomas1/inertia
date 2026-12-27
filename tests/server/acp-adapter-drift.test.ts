// @inertia-test-suite portable
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAntigravityAcpHarness } from "../../src/server/provider/antigravity-acp-harness";
import { createCursorAcpHarness } from "../../src/server/provider/cursor-acp-harness";
import { createGrokAcpHarness } from "../../src/server/provider/grok-acp-harness";
import { createKimiAcpHarness } from "../../src/server/provider/kimi-acp-harness";
import type { AgentHarnessCallbacks } from "../../src/server/provider/agent-harness";
import { portableFixtureRoot, portableNodeExecutable, removePortableFixture,
  waitFor, writeNodeFlagExecutable, writeNodeSubcommand } from "../helpers/portable-provider-fixture";
import { nativeProviderRunInput } from "./model-route-fixture";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(removePortableFixture)); });

type AcpDriftProvider = "cursor" | "kimi" | "grok" | "antigravity";

const AGENT_NAMES: Record<AcpDriftProvider, string> = {
  cursor: "Cursor",
  kimi: "Kimi Code",
  grok: "Grok",
  antigravity: "Antigravity ACP Server",
};

function driftHarness(providerId: AcpDriftProvider) {
  if (providerId === "cursor") return createCursorAcpHarness({ controlRpcTimeoutMs: 5_000 });
  if (providerId === "kimi") return createKimiAcpHarness({ controlRpcTimeoutMs: 5_000 });
  if (providerId === "antigravity") return createAntigravityAcpHarness({ controlRpcTimeoutMs: 5_000 });
  return createGrokAcpHarness({ controlRpcTimeoutMs: 5_000 });
}

function fixture(
  providerId: AcpDriftProvider,
  stalledMethod?: string,
  update?: object | object[],
  replay?: object,
  exitMidPrompt = false,
  promptResult: object = { stopReason: "end_turn" },
) {
  const root = portableFixtureRoot(`${providerId} adapter drift`);
  roots.push(root);
  const marker = join(root, "requests.jsonl");
  const source = `
const fs = require("node:fs");
const frame = (value) => JSON.stringify(value) + "\\n";
const send = (value) => process.stdout.write(frame(value));
const sessionId = "drift-session";
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  fs.appendFileSync(${JSON.stringify(marker)}, JSON.stringify(message) + "\\n");
  if (message.method === ${JSON.stringify(stalledMethod ?? "never")}) return;
  if (message.method === "initialize") return send({ jsonrpc: "2.0", id: message.id, result: {
    protocolVersion: 1, agentCapabilities: { loadSession: true },
    ${providerId === "grok" ? `authMethods: [{ id: "cached_token", name: "Saved login" }],` : ""}
    agentInfo: { name: ${JSON.stringify(AGENT_NAMES[providerId])}, version: "test" }
  } });
  if (message.method === "authenticate" || message.method === "session/set_mode") {
    return send({ jsonrpc: "2.0", id: message.id, result: {} });
  }
  if (message.method === "session/load") {
    const replay = ${JSON.stringify(replay ?? null)};
    if (replay) send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: replay } });
    return send({ jsonrpc: "2.0", id: message.id, result: {
      modes: ${providerId === "antigravity"
        ? `{ currentModeId: "default", availableModes: [{ id: "default", name: "Default" }] }`
        : `{ currentModeId: "build", availableModes: [{ id: "build", name: "Build" }] }`}, configOptions: []
    } });
  }
  if (message.method === "session/prompt") {
    const updates = [${JSON.stringify(update ?? null)}].flat().filter(Boolean);
    let burst = updates.map((value) => frame({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: value } })).join("");
    if (${JSON.stringify(exitMidPrompt)}) return process.stdout.end(burst, () => process.exit(0));
    burst += frame({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: {
      sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done" }
    } } });
    burst += frame({ jsonrpc: "2.0", id: message.id, result: ${JSON.stringify(promptResult)} });
    return process.stdout.write(burst);
  }
});
`;
  let command: string;
  if (providerId === "grok") {
    command = writeNodeFlagExecutable(root, "grok", source);
  } else {
    command = portableNodeExecutable(root, `${providerId}-drift`);
    writeNodeSubcommand(root, "acp", source);
  }
  const harness = driftHarness(providerId);
  return { marker, start: (callbacks: AgentHarnessCallbacks = {}) => harness.start({ executable: command, environment: process.env, callbacks, providerNativeToolsAvailable: false, input: nativeProviderRunInput({
    providerId, conversationId: "drift-test", cwd: root, prompt: "Test",
    sessionId: "drift-session", interactionMode: "build", access: "supervised",
  }) }) };
}

describe.each(["cursor", "kimi", "grok", "antigravity"] as const)("%s ACP drift regressions", (providerId) => {
  it.each(["initialize", "session/load"])("cancels a resumed session stalled at %s", async (method) => {
    const { start, marker } = fixture(providerId, method);
    const run = start();
    const result = run.result;
    try {
      await waitFor(`stalled ${method}`, () => existsSync(marker) && readFileSync(marker, "utf8").includes(JSON.stringify(method)));
      run.cancel(false);
      await expect(Promise.race([result, new Promise((resolve) => {
        const timer = setTimeout(() => resolve("still running"), 4_000); timer.unref();
      })])).resolves.toMatchObject({ status: "cancelled", cleanupConfirmed: true });
      expect(readFileSync(marker, "utf8")).not.toContain('"session/cancel"');
    } finally {
      run.cancel(true);
      await result;
    }
  });

  it.each([
    { used: 1.5, size: 1000 }, { used: 1, size: -1 },
  ])("drops a usage update the ACP schema rejects ($used / $size) and completes the turn", async (usage) => {
    const { start } = fixture(providerId, undefined, { sessionUpdate: "usage_update", ...usage });
    const events: string[] = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "extension" && "event" in event) events.push(event.event.type);
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(events).not.toContain("usage");
  });

  it("rejects a usage update beyond the safe integer range", async () => {
    const { start } = fixture(providerId, undefined, {
      sessionUpdate: "usage_update", used: 2 ** 53, size: 2 ** 54,
    });
    const result = await start().result;
    expect(result).toMatchObject({ status: "failed", cleanupConfirmed: true });
    expect(JSON.stringify(result.failure)).toMatch(/malformed usage update/iu);
  });

  it("ignores a usage update whose used tokens exceed the context size and completes the turn", async () => {
    const { start } = fixture(providerId, undefined, [
      { sessionUpdate: "usage_update", used: 1001, size: 1000 },
      { sessionUpdate: "usage_update", used: 10, size: 1000 },
    ]);
    const usage: Array<number | null> = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "extension" && "event" in event && event.event.type === "usage") {
        usage.push(event.event.usage.usedTokens);
      }
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(usage).toEqual([10]);
  });

  it("reads the session token total from usage updates and keeps it over the prompt response usage", async () => {
    const { start } = fixture(providerId, undefined, [
      { sessionUpdate: "usage_update", used: 10, size: 1000, cumulativeUsage: {
        totalTokens: 900, inputTokens: 700, outputTokens: 200, thoughtTokens: 50, cachedReadTokens: 300, cachedWriteTokens: 40,
        models: [{ modelId: "fixture-model", totalTokens: 900 }],
      } },
      { sessionUpdate: "usage_update", used: 20, size: 1000, cumulativeUsage: { totalTokens: "950" } },
      { sessionUpdate: "usage_update", used: 30, size: 1000 },
    ], undefined, false, { stopReason: "end_turn", usage: { totalTokens: 350 } });
    const usage: object[] = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "extension" && "event" in event && event.event.type === "usage") usage.push(event.event.usage);
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(usage).toHaveLength(3);
    expect(usage.at(-1)).toEqual({
      usedTokens: 30, maxTokens: 1000, totalProcessedTokens: 900, totalProcessedScope: "session",
      inputTokens: 700, cachedInputTokens: 300, cacheWriteInputTokens: 40, outputTokens: 200,
      reasoningOutputTokens: 50, compactsAutomatically: null,
    });
  });

  it("keeps the token totals an agent reports on its prompt response", async () => {
    const { start } = fixture(providerId, undefined, { sessionUpdate: "usage_update", used: 321, size: 200_000 }, undefined, false, {
      stopReason: "end_turn",
      usage: { totalTokens: 350, inputTokens: 320, outputTokens: 30, thoughtTokens: 5, cachedReadTokens: 20, cachedWriteTokens: 0.5 },
    });
    const usage: object[] = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "extension" && "event" in event && event.event.type === "usage") usage.push(event.event.usage);
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(usage.at(-1)).toEqual({
      usedTokens: 321, maxTokens: 200_000, totalProcessedTokens: 350, totalProcessedScope: "session",
      inputTokens: 320, cachedInputTokens: 20, cacheWriteInputTokens: null, outputTokens: 30,
      reasoningOutputTokens: 5, compactsAutomatically: null,
    });
  });

  it.each([
    { usage: "350" }, { usage: [350] }, { usage: { totalTokens: -1 } }, { usage: { totalTokens: 2 ** 53 } },
  ])("reports no usage for a malformed prompt response usage and completes the turn", async (reported) => {
    const { start } = fixture(providerId, undefined, undefined, undefined, false, { stopReason: "end_turn", ...reported });
    const usageEvents: unknown[] = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "extension" && "event" in event && event.event.type === "usage") {
        usageEvents.push(event.event.usage);
      }
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(usageEvents).toEqual([]);
  });

  it("keeps the context window when the prompt response usage is malformed", async () => {
    const { start } = fixture(
      providerId,
      undefined,
      { sessionUpdate: "usage_update", used: 10, size: 1000 },
      undefined,
      false,
      { stopReason: "end_turn", usage: { totalTokens: -1 } },
    );
    const usageEvents: Array<{ usedTokens: number | null; maxTokens: number | null; totalProcessedTokens: number | null }> = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "extension" && "event" in event && event.event.type === "usage") {
        const { usedTokens, maxTokens, totalProcessedTokens } = event.event.usage;
        usageEvents.push({ usedTokens, maxTokens, totalProcessedTokens });
      }
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(usageEvents).toEqual([{ usedTokens: 10, maxTokens: 1000, totalProcessedTokens: null }]);
  });

  it("ignores a session update kind newer than the pinned ACP schema", async () => {
    const { start } = fixture(providerId, undefined, [
      { sessionUpdate: "future_kind_from_newer_agent", value: 1 },
    ], { sessionUpdate: "future_replay_kind", value: 2 });
    const result = await start().result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(result.error).toBeUndefined();
  });

  it("ignores unnegotiated ACP 2.8 prompt suggestions and session cursors and completes the turn", async () => {
    const { start, marker } = fixture(providerId, undefined, [
      { sessionUpdate: "prompt_suggestions_update", suggestions: [{ prompt: [{ type: "text", text: "Run the tests" }] }] },
      { sessionUpdate: "cursor_update", cursorId: "cursor-1", anchor: { type: "agent_message", messageId: "message-1", position: "after" } },
    ]);
    const events: string[] = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "extension" && "event" in event) events.push(event.event.type);
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(result.error).toBeUndefined();
    expect(events).toEqual([]);
    const requests = readFileSync(marker, "utf8").trim().split("\n").map((line) => (
      JSON.parse(line) as { method: string; params?: { clientCapabilities?: object } }
    ));
    const capabilities = requests.find((request) => request.method === "initialize")?.params?.clientCapabilities;
    expect(capabilities).not.toHaveProperty("session.promptSuggestions");
    expect(capabilities).not.toHaveProperty("session.cursors");
  });

  it("ignores unnegotiated ACP 2.16 per-call token usage and completes the turn", async () => {
    const { start, marker } = fixture(providerId, undefined, [
      { sessionUpdate: "token_usage", usage: { totalTokens: 120, inputTokens: 100, outputTokens: 20 }, model: "fixture-model" },
    ]);
    const events: string[] = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "extension" && "event" in event) events.push(event.event.type);
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(events).toEqual([]);
    const requests = readFileSync(marker, "utf8").trim().split("\n").map((line) => (
      JSON.parse(line) as { method: string; params?: { clientCapabilities?: object } }
    ));
    expect(requests.find((request) => request.method === "initialize")?.params?.clientCapabilities)
      .not.toHaveProperty("session.tokenUsage");
  });

  it("drops a pre-2.8 file plan the ACP schema rejects, shows a markdown plan that names its file, and completes the turn", async () => {
    const { start } = fixture(providerId, undefined, [
      { sessionUpdate: "plan_update", plan: { type: "file", planId: "plan-1", uri: "file:///work/PLAN.md" } },
      { sessionUpdate: "plan_update", plan: { type: "markdown", planId: "plan-1", content: "Ship the fix.", path: "/work/PLAN.md" } },
    ]);
    const explanations: Array<string | null> = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "extension" && "event" in event && event.event.type === "plan") {
        explanations.push(event.event.explanation);
      }
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(explanations).toEqual(["Ship the fix."]);
  });

  it("projects the updates an agent sent before it exited mid-prompt and fails the turn once", async () => {
    const { start } = fixture(providerId, undefined, [
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Partial" } },
      { sessionUpdate: "plan_update", plan: { type: "markdown", planId: "plan-1", content: "Half done." } },
    ], undefined, true);
    const events: string[] = [];
    let settled = false;
    let lateEvents = 0;
    const result = await start({ onEvent: (event) => {
      if (settled) lateEvents += 1;
      if (event.type === "text") events.push(`text:${event.text}`);
      if (event.type === "extension" && "event" in event && event.event.type === "plan") {
        events.push(`plan:${event.event.explanation}`);
      }
    } }).result;
    settled = true;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.status).toBe("failed");
    expect(["process-exit", "transport-closed"]).toContain(result.failure?.reason);
    expect(events).toEqual(["text:Partial", "plan:Half done."]);
    expect(lateEvents).toBe(0);
  });

  it("keeps ACP session references out of tool output and completes the turn", async () => {
    const { start } = fixture(providerId, undefined, {
      sessionUpdate: "tool_call", toolCallId: "tool-with-reference", title: "Delegate", kind: "other", status: "completed",
      content: [
        { type: "session", sessionId: "child-session" },
        { type: "session", sessionId: 42 },
        { type: "content", content: { type: "text", text: "Delegated" } },
      ],
    });
    const details: string[] = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "activity" && event.activityId?.endsWith("tool-with-reference")) details.push(event.detail ?? "");
    } }).result;
    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(details).toEqual(["Output:\nDelegated"]);
  });

  it.each([
    { sessionUpdate: "agent_message_chunk", content: { type: "future_content" } },
  ])("still rejects a malformed session update $sessionUpdate", async (update) => {
    const { start } = fixture(providerId, undefined, [update]);
    const result = await start().result;
    expect(result).toMatchObject({ status: "failed", cleanupConfirmed: true });
    expect(result.failure?.reason).toBe("malformed-protocol");
  });

  it.runIf(providerId === "kimi")("shows negotiated notices as activity and keeps them out of the answer", async () => {
    const { start, marker } = fixture(providerId, undefined, [
      {
        sessionUpdate: "notice",
        severity: "warning",
        title: "Model request failed; retrying (attempt 2)",
        description: "in 4s · APIConnectionError · 503 · upstream unavailable",
      },
      { sessionUpdate: "notice", severity: "warning", title: "Tool approval review unavailable", description: null },
      { sessionUpdate: "notice", severity: "error", title: "Fixture error\nSecond line" },
      { sessionUpdate: "notice", severity: "future_severity", title: "Fixture advisory", _meta: { source: "fixture" } },
    ]);
    const activities: Array<{ kind: string; phase: string; label: string; detail?: string }> = [];
    const result = await start({ onEvent: (event) => {
      if (event.type === "activity" && event.label.startsWith("Kimi Code ")) {
        activities.push({ kind: event.kind, phase: event.phase, label: event.label, ...(event.detail ? { detail: event.detail } : {}) });
      }
    } }).result;

    expect(result).toMatchObject({ status: "completed", text: "Done", cleanupConfirmed: true });
    expect(activities).toEqual([
      {
        kind: "system",
        phase: "info",
        label: "Kimi Code warning: Model request failed; retrying (attempt 2)",
        detail: "in 4s · APIConnectionError · 503 · upstream unavailable",
      },
      { kind: "system", phase: "info", label: "Kimi Code warning: Tool approval review unavailable" },
      { kind: "system", phase: "failed", label: "Kimi Code error: Fixture error Second line" },
      { kind: "system", phase: "info", label: "Kimi Code notice: Fixture advisory" },
    ]);
    const requests = readFileSync(marker, "utf8").trim().split("\n").map((line) => (
      JSON.parse(line) as { method: string; params?: { clientCapabilities?: object } }
    ));
    expect(requests.find((request) => request.method === "initialize")?.params?.clientCapabilities)
      .toHaveProperty("session.notices", {});
  });

  it.runIf(providerId === "kimi").each([
    ["no title", { severity: "warning" }],
    ["an empty title", { severity: "warning", title: "" }],
    ["no severity", { title: "Fixture advisory" }],
    ["a severity with a control character", { severity: "warn\u0000ing", title: "Fixture advisory" }],
    ["a description that is not text", { severity: "warning", title: "Fixture advisory", description: 7 }],
  ])("rejects a negotiated notice with %s and confirms cleanup", async (_name, notice) => {
    const { start } = fixture(providerId, undefined, { sessionUpdate: "notice", ...notice });
    const result = await start().result;
    expect(result).toMatchObject({ status: "failed", cleanupConfirmed: true });
    expect(result.failure?.reason).toBe("malformed-protocol");
  });

  it.runIf(providerId !== "kimi")("rejects an unnegotiated ACP 1.5 notice and confirms cleanup", async () => {
    const { start, marker } = fixture(providerId, undefined, {
      sessionUpdate: "notice", severity: "warning", title: "Fixture advisory",
    });
    const result = await start().result;
    expect(result).toMatchObject({ status: "failed", cleanupConfirmed: true });
    expect(result.failure?.reason).toBe("malformed-protocol");
    expect(JSON.stringify(result.failure)).toMatch(/malformed session update envelope/iu);
    const requests = readFileSync(marker, "utf8").trim().split("\n").map((line) => (
      JSON.parse(line) as { method: string; params?: { clientCapabilities?: object } }
    ));
    expect(requests.find((request) => request.method === "initialize")?.params?.clientCapabilities)
      .not.toHaveProperty("session.notices");
  });

  it.each([
    { sessionUpdate: "subagent_update", sessionId: "child-session", title: "Fixture child" },
  ])("rejects an unnegotiated ACP 1.7 $sessionUpdate and confirms cleanup", async (update) => {
    const { start, marker } = fixture(providerId, undefined, update);
    const result = await start().result;
    expect(result).toMatchObject({ status: "failed", cleanupConfirmed: true });
    expect(result.failure?.reason).toBe("malformed-protocol");
    const requests = readFileSync(marker, "utf8").trim().split("\n").map((line) => (
      JSON.parse(line) as { method: string; params?: { clientCapabilities?: object } }
    ));
    expect(requests.find((request) => request.method === "initialize")?.params?.clientCapabilities)
      .not.toHaveProperty("subagents");
  });

  it("rejects a tool identity containing NUL", async () => {
    const { start } = fixture(providerId, undefined, {
      sessionUpdate: "tool_call", toolCallId: "tool\0other", title: "Test tool", kind: "read", status: "completed",
    });
    expect(await start().result).toMatchObject({ status: "failed", cleanupConfirmed: true });
  });
});
