import { appendFileSync } from "node:fs";

import { writeNodeFlagExecutable } from "./portable-provider-fixture";

export const finding = "Empty expressions throw";
export const other = "Whitespace is counted as a token";

export function writeReviewTeamProvider(bin: string, receipts: string, releases?: string): string {
  const executable = writeNodeFlagExecutable(bin, "codex", `
const fs = require("node:fs");
const path = require("node:path");
const FIXTURE_PROCESS_TOKEN = require("node:crypto").randomUUID();
if (process.argv.includes("--version")) { console.log("codex-cli 0.124.0"); process.exit(0); }
if (process.argv.includes("--help")) { console.log("Usage: codex app-server [OPTIONS] - Run the app server"); process.exit(0); }
if (process.argv.includes("login")) { console.log("Logged in using ChatGPT"); process.exit(0); }
const send = value => process.stdout.write(JSON.stringify(value) + "\\n");
const threadId = "review-thread-" + FIXTURE_PROCESS_TOKEN;
const turn = { id: "review-turn-" + FIXTURE_PROCESS_TOKEN, status: "inProgress", items: [], error: null };
const models = ["Atlas", "Comet"].map((displayName, index) => ({
  model: displayName.toLowerCase(), displayName, isDefault: index === 0, inputModalities: ["text"],
  description: "Independent code review", defaultReasoningEffort: "medium",
  supportedReasoningEfforts: [
    { reasoningEffort: "medium", description: "Balanced" },
    { reasoningEffort: "high", description: "Deep reasoning" },
  ],
}));
let thread;
require("node:readline").createInterface({ input: process.stdin }).on("line", async line => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const respond = result => send({ id, result });
  if (method === "initialize") return respond({ userAgent: "review-team-fixture" });
  if (method === "model/list") return respond({ data: models, nextCursor: null });
  if (method === "account/read") return respond({ account: { type: "chatgpt", planType: "plus" } });
  if (method === "account/rateLimits/read") return respond({ rateLimits: null, rateLimitsByLimitId: null });
  if (method === "config/read") return respond({ config: { mcp_servers: { external: { enabled: true } } } });
  if (method === "thread/goal/get") return respond({ goal: null });
  if (method === "thread/start") {
    thread = params;
    return respond({ thread: { id: threadId, ephemeral: thread.ephemeral }, sandbox: { type: "readOnly" },
      model: thread.model, cwd: thread.cwd, serviceTier: null, initialTurnsPage: null });
  }
  if (method !== "turn/start") return respond({});
  const prompt = params.input.filter(item => item.type === "text").map(item => item.text).join("\\n");
  fs.writeFileSync(path.join(${JSON.stringify(receipts)}, FIXTURE_PROCESS_TOKEN + ".json"), JSON.stringify({
    sandbox: thread.sandbox, policy: params.sandboxPolicy, tools: thread.dynamicTools, config: thread.config,
    roots: thread.runtimeWorkspaceRoots, environments: thread.environments, capabilityRoots: thread.selectedCapabilityRoots,
    model: params.model, effort: params.effort, diff: prompt.split("Complete Git diff\\n\\n")[1],
  }));
  respond({ turn });
  send({ method: "turn/started", params: { threadId, turn } });
  const releases = ${JSON.stringify(releases ?? null)};
  if (releases) {
    const deadline = Date.now() + 90000;
    while (!fs.existsSync(path.join(releases, FIXTURE_PROCESS_TOKEN + ".json"))) {
      if (Date.now() >= deadline) {
        return send({ method: "turn/completed", params: { threadId,
          turn: { ...turn, status: "failed", error: { message: "Review fixture release timed out." } } } });
      }
      await new Promise(resolve => setTimeout(resolve, 40));
    }
  }
  const first = params.model === "atlas";
  const text = JSON.stringify({
    summary: "The parser needs a guard before reading the first token.",
    findings: [{
      path: "sample.ts", line: first ? 2 : 3, severity: first ? "high" : "medium",
      title: first ? ${JSON.stringify(finding)} : ${JSON.stringify(other)},
      detail: first ? "When there are no tokens, calling trim on the first token throws."
        : "A blank token increases the count even though the expression is empty.",
    }],
  });
  send({ method: "item/completed", params: { threadId, turnId: turn.id, completedAtMs: Date.now(),
    item: { id: turn.id + "-answer", type: "agentMessage", text, phase: "final_answer" } } });
  send({ method: "turn/completed", params: { threadId, turn: { ...turn, status: "completed" } } });
});
`);
  if (process.platform === "win32") appendFileSync(executable, "if errorlevel 1 set /p waitForTreeTermination=\r\n");
  return executable;
}
