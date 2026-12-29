import { fixtureCaptureWriterSource } from "./portable-provider-fixture";

export const COMPACTION_REQUEST_TIMESTAMP = 4242;

export const OPEN_CODE_REVIEW_SCENARIOS = [
  "review-model", "review-provider-change", "review-variant-change", "review-model-switch", "review-partial-switch",
  "review-dropped-effort", "review-cleared-effort", "review-ambiguous-model", "review-default-effort",
] as const;

type LifecycleScenario =
  | "resume"
  | "resume-queued-steer"
  | "resume-queued-steer-without-work"
  | "resume-stuck-steer"
  | "resume-refused-steer"
  | "resume-dropped-steer"
  | "resume-admitted-stuck-steer"
  | "steer-answer-open"
  | "steer-answer-ended"
  | "steer-answer-unfinished"
  | "early-permission-follow-up"
  | "idle-before-prompt-receipt"
  | "status-idle-before-prompt-receipt"
  | "idle-after-admission"
  | typeof OPEN_CODE_REVIEW_SCENARIOS[number]
  | "out-of-order-parts"
  | "out-of-order-buffer-overflow"
  | "snapshot-ordering"
  | "session-titles"
  | "next-events"
  | "assistant-error"
  | "unowned-session-error"
  | "external-interactions"
  | "v2-local-interaction-race"
  | "session-deleted"
  | "message-role-mutation"
  | "compact"
  | "compact-stale"
  | "compact-equal-timestamp"
  | "compact-auto"
  | "compact-wrong-message"
  | "compact-replacement-start"
  | "compact-reversed-time"
  | "compact-malformed-timestamp"
  | "compact-missing-message"
  | "cancel"
  | "stuck-cancel"
  | "oversized"
  | "utf8-oversized"
  | "event-flood"
  | "descendant-liveness"
  | "inactive-descendant"
  | "unrelated-liveness"
  | "descendant-cancel"
  | "subagent-traces"
  | "subagent-overflow"
  | "subagent-long-child"
  | "subagent-concurrent-children"
  | "slow"
  | "endless"
  | "server-exit"
  | "event-stream-drop"
  | "unterminated-event"
  | "slow-cancel-ack"
  | "no-image";
export function lifecycleServerSource(
  root: string,
  capturePath: string,
  scenario: LifecycleScenario,
  eventSubscriptionDelayMs = 0,
  sessionReadId = "opencode-lifecycle-session",
): string {
  return `
const http = require("node:http");
const fs = require("node:fs");
const args = process.argv.slice(2);
let port = Number(args.find((arg) => arg.startsWith("--port="))?.slice(7));
const scenario = ${JSON.stringify(scenario)};
const captured = [];
const sessionID = "opencode-lifecycle-session";
let events;
let markEventsReady;
const eventsReady = new Promise((resolve) => { markEventsReady = resolve; });
let followUpReceiptSent = false;
let followUpPromptID;
let initialPromptID;
const save = () => ${fixtureCaptureWriterSource(capturePath)}({ port, captured });
const sendEvent = (event) => events?.write("data: " + JSON.stringify(event) + "\\n\\n");
const session = { id: sessionID, slug: "fixture", projectID: "project", directory: ${JSON.stringify(root)}, title: "Fixture", version: "1.18.4", model: { id: "model-a", providerID: "fake" }, time: { created: Date.now(), updated: Date.now() } };
const model = { id: "model-a", providerID: "fake", api: { id: "fake", url: "http://fake", npm: "fake" }, name: "Model A", capabilities: { temperature: true, reasoning: true, attachment: true, toolcall: true, input: { text: true, audio: false, image: scenario !== "no-image", video: false, pdf: false }, output: { text: true, audio: false, image: false, video: false, pdf: false }, interleaved: true }, cost: { input: 0, output: 0, cache: { read: 0, write: 0 } }, limit: { context: 200000, output: 32000 }, status: "active", options: {}, headers: {}, release_date: "2026-01-01" };
const json = (res, value, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(status === 204 ? undefined : JSON.stringify(value)); };
if (scenario.startsWith("review-")) model.variants = { high: {} };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let body = "";
  req.on("data", (chunk) => body += chunk);
  req.on("end", async () => {
    const parsed = body ? JSON.parse(body) : undefined;
    captured.push({ method: req.method, path: url.pathname, body: parsed }); save();
    if (req.method === "GET" && url.pathname === "/global/health") return json(res, { healthy: true, version: "1.18.4" });
    if (req.method === "GET" && url.pathname === "/provider") return json(res, { all: [{ id: "fake", name: "Fake", source: "config", env: [], options: {}, models: { "model-a": model } }], default: { fake: "model-a" }, connected: ["fake"] });
    if (req.method === "GET" && url.pathname === "/agent") return json(res, []);
    if (req.method === "POST" && url.pathname === "/session") return json(res, session);
    if (url.pathname === "/session/" + sessionID && req.method === "GET") return json(res, { ...session, id: ${JSON.stringify(sessionReadId)} });
    if (url.pathname === "/session/" + sessionID && req.method !== "GET") return json(res, session);
    if (req.method === "GET" && /^\\/session\\/[^/]+$/.test(url.pathname)) return json(res, { name: "NotFoundError", data: { message: "Session not found: " + url.pathname.slice(9) } }, 404);
    if (req.method === "GET" && url.pathname === "/event") {
      const openEvents = () => {
        events = res;
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.flushHeaders();
        markEventsReady();
      };
      if (${eventSubscriptionDelayMs} > 0) return setTimeout(openEvents, ${eventSubscriptionDelayMs});
      return openEvents();
    }
    if (req.method === "POST" && url.pathname === "/session/" + sessionID + "/prompt_async") {
      if (scenario === "slow-cancel-ack") fs.writeFileSync(${JSON.stringify(capturePath)} + ".prompt", "");
      if (scenario === "v2-local-interaction-race") {
        json(res, undefined, 204);
        setTimeout(() => {
          sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "v2-owned-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
          sendEvent({ type: "permission.v2.asked", properties: { id: "foreign-permission", sessionID, action: "edit", resources: ["foreign.ts"], source: { type: "tool", messageID: "foreign-assistant", callID: "foreign-call" } } });
          const permission = { type: "permission.v2.asked", properties: { id: "owned-permission", sessionID, action: "edit", resources: ["src/app.ts"], source: { type: "tool", messageID: "v2-owned-assistant", callID: "owned-call" } } };
          sendEvent(permission);
          sendEvent(permission);
        }, 10);
        return;
      }
      if (["idle-before-prompt-receipt", "status-idle-before-prompt-receipt"].includes(scenario)) {
        setTimeout(() => sendEvent(scenario === "idle-before-prompt-receipt"
          ? { type: "session.idle", properties: { sessionID } }
          : { type: "session.status", properties: { sessionID, status: { type: "idle" } } }), 10);
        setTimeout(() => json(res, undefined, 204), 50);
        setTimeout(() => {
          sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "fresh-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
          sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "fresh-text", sessionID, messageID: "fresh-assistant", type: "text", text: "Fresh response" } } });
          sendEvent(scenario === "idle-before-prompt-receipt"
            ? { type: "session.status", properties: { sessionID, status: { type: "idle" } } }
            : { type: "session.idle", properties: { sessionID } });
        }, 75);
        return;
      }
      if (scenario === "subagent-long-child" || scenario === "subagent-concurrent-children") {
        json(res, undefined, 204);
        await eventsReady;
        const children = scenario === "subagent-long-child" ? 1 : 9;
        const steps = scenario === "subagent-long-child" ? 2_100 : 230;
        const childID = (index) => "opencode-step-child-" + index;
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "root-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
        for (let index = 0; index < children; index += 1) {
          sendEvent({ type: "session.created", properties: { sessionID: childID(index), info: { ...session, id: childID(index), parentID: sessionID, title: "Step child " + index } } });
        }
        let step = 0;
        const tick = () => {
          for (let burst = 0; burst < 50 && step < steps; burst += 1, step += 1) {
            for (let index = 0; index < children; index += 1) {
              sendEvent({ type: "message.updated", properties: { sessionID: childID(index), info: { id: childID(index) + "-message-" + step, sessionID: childID(index), role: "assistant", providerID: "fake", modelID: "model-a", tokens: { input: 10, output: 1, reasoning: 0, cache: { read: 0, write: 0 } } } } });
            }
          }
          if (step < steps) return setTimeout(tick, 5);
          for (let index = 0; index < children; index += 1) {
            sendEvent({ type: "message.part.updated", properties: { sessionID: childID(index), part: { id: childID(index) + "-text", sessionID: childID(index), messageID: childID(index) + "-message-" + (steps - 1), type: "text", text: "Child " + index + " finished." } } });
            sendEvent({ type: "session.idle", properties: { sessionID: childID(index) } });
          }
          setTimeout(() => {
            sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "root-text", sessionID, messageID: "root-assistant", type: "text", text: "Parent finished after long delegated work" } } });
            sendEvent({ type: "session.idle", properties: { sessionID } });
          }, 20);
        };
        setTimeout(tick, 10);
        return;
      }
      if (scenario === "subagent-traces" || scenario === "subagent-overflow") {
        json(res, undefined, 204);
        await eventsReady;
        const childID = "opencode-child-session";
        const grandchildID = "opencode-grandchild-session";
        const failingID = "opencode-failing-session";
        const at = (delay, event) => setTimeout(() => sendEvent(event), delay);
        const assistant = (id, sessionID, tokens) => ({ type: "message.updated", properties: { sessionID, info: { id, parentID: id + "-prompt", sessionID, role: "assistant", providerID: "fake", modelID: "model-a", ...(tokens ? { tokens } : {}) } } });
        const part = (sessionID, part) => ({ type: "message.part.updated", properties: { sessionID, part: { sessionID, ...part } } });
        at(10, { type: "message.updated", properties: { sessionID, info: { id: "root-assistant", parentID: parsed.messageID, sessionID, role: "assistant", tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } } } } });
        if (scenario === "subagent-overflow") {
          for (let index = 0; index < 256; index += 1) {
            const id = "opencode-overflow-" + index;
            at(20, { type: "session.created", properties: { sessionID: id, info: { ...session, id, parentID: sessionID, title: "Overflow " + index } } });
          }
          return;
        }
        at(20, { type: "session.created", properties: { sessionID: childID, info: { ...session, id: childID, parentID: sessionID, title: "Inspect parser (@explore subagent)" } } });
        at(30, part(sessionID, { id: "root-task", messageID: "root-assistant", type: "tool", callID: "root-task-call", tool: "task", state: { status: "running", input: { description: "Inspect parser", prompt: "Read the parser and report", subagent_type: "explore" }, title: "Inspect parser", metadata: { sessionId: childID } } }));
        at(40, assistant("child-assistant", childID, { input: 100, output: 20, reasoning: 5, cache: { read: 30, write: 10 } }));
        at(50, part(childID, { id: "child-read", messageID: "child-assistant", type: "tool", callID: "child-read-call", tool: "read", state: { status: "running", input: { filePath: "src/parser.ts" }, title: "Read src/parser.ts" } }));
        at(60, part(childID, { id: "child-read", messageID: "child-assistant", type: "tool", callID: "child-read-call", tool: "read", state: { status: "completed", input: { filePath: "src/parser.ts" }, output: "ok", title: "Read src/parser.ts" } }));
        at(70, { type: "session.created", properties: { info: { ...session, id: grandchildID, parentID: childID, title: "Check grammar (@general subagent)" } } });
        at(80, part(childID, { id: "child-task", messageID: "child-assistant", type: "tool", callID: "child-task-call", tool: "task", state: { status: "running", input: { description: "Check grammar", prompt: "Validate the grammar file" }, title: "Check grammar", metadata: { sessionId: grandchildID } } }));
        at(90, assistant("grandchild-assistant", grandchildID, { total: 50, input: 30, output: 15, reasoning: 0, cache: { read: 5, write: 0 } }));
        at(100, part(grandchildID, { id: "grandchild-grep", messageID: "grandchild-assistant", type: "tool", callID: "grandchild-grep-call", tool: "grep", state: { status: "running", input: { pattern: "rule" }, title: "Search grammar rules" } }));
        at(110, part(grandchildID, { id: "grandchild-text", messageID: "grandchild-assistant", type: "text", text: "Grammar is valid." }));
        at(120, { type: "session.idle", properties: { sessionID: grandchildID } });
        at(130, { type: "session.created", properties: { sessionID: failingID, info: { ...session, id: failingID, parentID: sessionID, title: "Run benchmarks (@general subagent)" } } });
        at(140, assistant("failing-assistant", failingID));
        at(150, { type: "message.updated", properties: { sessionID: failingID, info: { id: "malformed-assistant", sessionID: failingID, role: "assistant", tokens: "many", providerID: 7 } } });
        at(160, { type: "session.error", properties: { sessionID: failingID, error: { name: "APIError", data: { message: "Delegated model request failed." } } } });
        at(170, part(childID, { id: "child-text", messageID: "child-assistant", type: "text", text: "Parser reviewed; grammar is valid." }));
        at(180, { type: "session.status", properties: { sessionID: childID, status: { type: "idle" } } });
        at(200, part(sessionID, { id: "root-text", messageID: "root-assistant", type: "text", text: "Parent resumed after delegated work" }));
        at(210, { type: "session.idle", properties: { sessionID } });
        return;
      }
      if (["descendant-liveness", "inactive-descendant", "unrelated-liveness", "descendant-cancel"].includes(scenario)) {
        json(res, undefined, 204);
        // The SDK opens its SSE request lazily. Start the timeline only once
        // its writer exists, so early ancestry evidence cannot be dropped.
        await eventsReady;
        const childID = "opencode-child-session";
        const grandchildID = "opencode-grandchild-session";
        setTimeout(() => sendEvent({
          type: "message.updated",
          properties: {
            sessionID,
            info: {
              id: "root-assistant",
              parentID: parsed.messageID,
              sessionID,
              role: "assistant",
            },
          },
        }), 10);
        if (scenario === "unrelated-liveness") {
          setInterval(() => sendEvent({
            type: "message.updated",
            properties: {
              sessionID: "unrelated-session",
              info: {
                id: "unrelated-assistant",
                parentID: "unrelated-prompt",
                sessionID: "unrelated-session",
                role: "assistant",
              },
            },
          }), 80);
          return;
        }
        setTimeout(() => sendEvent({
          id: "child-created",
          type: "session.created",
          properties: {
            sessionID: childID,
            info: { ...session, id: childID, parentID: sessionID },
          },
        }), 30);
        if (scenario === "inactive-descendant") {
          let inactiveEvent = 0;
          setInterval(() => {
            inactiveEvent += 1;
            sendEvent({
              id: "child-idle-" + inactiveEvent,
              type: "session.idle",
              properties: { sessionID: childID },
            });
            sendEvent({
              id: "child-metadata-" + inactiveEvent,
              type: "session.updated",
              properties: {
                info: { ...session, id: childID, parentID: sessionID },
              },
            });
            sendEvent({
              id: "child-unknown-" + inactiveEvent,
              type: "session.telemetry",
              properties: { sessionID: childID },
            });
            sendEvent({
              id: "child-malformed-work-" + inactiveEvent,
              type: "session.next.text.delta",
              properties: { sessionID: childID, timestamp: Date.now() },
            });
          }, 80);
          return;
        }
        if (scenario === "descendant-cancel") {
          setTimeout(() => sendEvent({ type: "session.idle", properties: { sessionID } }), 50);
          let childEvent = 0;
          setInterval(() => sendEvent({
            id: "child-work-" + (++childEvent),
            type: "message.updated",
            properties: {
              sessionID: childID,
              info: {
                id: "child-assistant",
                parentID: "child-prompt",
                sessionID: childID,
                role: "assistant",
                tokens: { output: childEvent },
              },
            },
          }), 80);
          return;
        }
        setTimeout(() => sendEvent({
          id: "grandchild-created",
          type: "session.created",
          properties: {
            info: { ...session, id: grandchildID, parentID: childID },
          },
        }), 80);
        for (const delay of [400, 800, 1_200, 1_600, 2_000, 2_400]) {
          setTimeout(() => sendEvent({
            id: "grandchild-work-" + delay,
            type: "message.part.updated",
            properties: {
              sessionID: grandchildID,
              part: {
                id: "private-child-text-" + delay,
                sessionID: grandchildID,
                messageID: "private-child-assistant",
                type: "text",
                text: "Private descendant output must not project",
              },
            },
          }), delay);
        }
        setTimeout(() => sendEvent({
          type: "session.idle",
          properties: { sessionID: grandchildID },
        }), 2_500);
        setTimeout(() => sendEvent({ type: "session.status", properties: { sessionID: childID, status: { type: "idle" } } }), 2_520);
        setTimeout(() => {
          sendEvent({
            type: "message.part.updated",
            properties: {
              sessionID,
              part: {
                id: "root-text",
                sessionID,
                messageID: "root-assistant",
                type: "text",
                text: "Parent resumed after descendant completion",
              },
            },
          });
          sendEvent({ type: "session.idle", properties: { sessionID } });
        }, 2_600);
        return;
      }
      if (scenario === "early-permission-follow-up") {
        json(res, undefined, 204);
        setTimeout(() => {
          sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "initial-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
          sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "initial-text", sessionID, messageID: "initial-assistant", type: "text", text: "Initial response" } } });
        }, 5);
        return;
      }
      json(res, undefined, 204);
      if (scenario.startsWith("steer-answer-")) initialPromptID = parsed.messageID;
      if (scenario.startsWith("steer-answer-")) setTimeout(() => {
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "answer", parentID: parsed.messageID, sessionID, role: "assistant", time: { created: Date.now() } } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "answer-text", sessionID, messageID: "answer", type: "text", text: "Answer to the fir" } } });
        if (scenario === "steer-answer-ended") sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "answer", parentID: parsed.messageID, sessionID, role: "assistant", time: { created: Date.now(), completed: Date.now() } } } });
      }, 10);
      if (scenario.startsWith("review-")) {
        setTimeout(() => {
          const messageID = "review-answer";
          const route = { providerID: "fake", id: "model-a", variant: "high" };
          const info = {
            id: messageID, sessionID, parentID: parsed.messageID, role: "assistant", modelID: route.id,
            providerID: scenario === "review-provider-change" ? "other" : route.providerID,
            variant: scenario === "review-variant-change" ? "low" : scenario === "review-cleared-effort" ? null : route.variant,
          };
          sendEvent({ type: "message.updated", properties: { sessionID, info: { ...info, id: "foreign", parentID: "elsewhere", providerID: "other" } } });
          sendEvent({ type: "message.updated", properties: { sessionID, info } });
          const change = {
            "review-model-switch": { ...route, id: "alternate" },
            "review-partial-switch": { id: "alternate" },
            "review-dropped-effort": { ...route, variant: undefined },
            "review-ambiguous-model": { ...route, modelID: "different" },
          }[scenario];
          if (change) sendEvent({ type: "session.next.model.switched", properties: { sessionID, messageID, model: change } });
          sendEvent({ type: "session.next.step.started", properties: { sessionID, assistantMessageID: messageID, model: route } });
          sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "review", sessionID, messageID, type: "text", text: "Done" } } });
          sendEvent({ type: "session.idle", properties: { sessionID } });
        }, 10);
        return;
      }
      if (scenario === "idle-after-admission") {
        setTimeout(() => {
          sendEvent({ type: "session.next.prompt.admitted", properties: { timestamp: Date.now(), sessionID, messageID: parsed.messageID, prompt: { text: "Continue", files: [] }, delivery: "queue" } });
          sendEvent({ type: "session.idle", properties: { sessionID } });
        }, 10);
        setTimeout(() => {
          sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "admitted-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
          sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "admitted-text", sessionID, messageID: "admitted-assistant", type: "text", text: "Admitted response" } } });
          sendEvent({ type: "session.idle", properties: { sessionID } });
        }, 30);
      }
      if (scenario === "out-of-order-parts") setTimeout(() => {
        sendEvent({ type: "message.part.delta", properties: { sessionID, messageID: "ordered-assistant", partID: "ordered-text", field: "text", delta: " world" } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "ordered-text", sessionID, messageID: "ordered-assistant", type: "text", text: "Hello world" } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "ordered-tool", sessionID, messageID: "ordered-assistant", type: "tool", callID: "ordered-call", tool: "read", state: { status: "completed", input: { path: "README.md" }, output: "ok", title: "Read file" } } } });
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "ordered-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "ordered-tool", sessionID, messageID: "ordered-assistant", type: "tool", callID: "ordered-call", tool: "read", state: { status: "completed", input: { path: "README.md" }, output: "ok", title: "Read file" } } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "ordered-text", sessionID, messageID: "ordered-assistant", type: "text", text: "Hello world" } } });
        sendEvent({ type: "message.part.delta", properties: { sessionID, messageID: "ordered-assistant", partID: "ordered-text", field: "text", delta: "!" } });
        sendEvent({ type: "message.part.removed", properties: { sessionID, messageID: "ordered-assistant", partID: "ordered-text" } });
        sendEvent({ type: "message.part.removed", properties: { sessionID, messageID: "ordered-assistant", partID: "ordered-text" } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "ordered-text", sessionID, messageID: "ordered-assistant", type: "text", text: " Again" } } });
        sendEvent({ type: "session.status", properties: { sessionID, status: { type: "idle" } } });
      }, 10);
      if (scenario === "out-of-order-buffer-overflow") setTimeout(() => {
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "buffered-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
        sendEvent({ type: "message.part.delta", properties: { sessionID, messageID: "buffered-assistant", partID: "buffered-text", field: "text", delta: "x".repeat(256 * 1024 + 1) } });
      }, 10);
      if (scenario === "session-titles") setTimeout(() => {
        sendEvent({ type: "session.updated", properties: { sessionID, info: { ...session, title: "New session - 2026-10-13T10:00:00.000Z" } } });
        sendEvent({ type: "session.updated", properties: { sessionID: "child-session", info: { ...session, id: "child-session", parentID: sessionID, title: "Child task title" } } });
        sendEvent({ type: "session.updated", properties: { sessionID: "foreign-session", info: { ...session, id: "foreign-session", title: "Foreign title" } } });
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "titled-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "titled-text", sessionID, messageID: "titled-assistant", type: "text", text: "Done" } } });
        sendEvent({ type: "session.updated", properties: { sessionID, info: { ...session, title: "Login redirect loop" } } });
        sendEvent({ type: "session.status", properties: { sessionID, status: { type: "idle" } } });
      }, 10);
      if (scenario === "snapshot-ordering") setTimeout(() => {
        sendEvent({ type: "message.part.delta", properties: { sessionID, messageID: "snapshot-assistant", partID: "snapshot-first", field: "text", delta: " stale delta" } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "snapshot-first", sessionID, messageID: "snapshot-assistant", type: "text", text: "Authoritative snapshot" } } });
        sendEvent({ type: "message.part.delta", properties: { sessionID, messageID: "snapshot-assistant", partID: "snapshot-first", field: "metadata", delta: " must not leak" } });
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "snapshot-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "delta-second", sessionID, messageID: "snapshot-assistant", type: "text", text: " then snapshot" } } });
        sendEvent({ type: "message.part.delta", properties: { sessionID, messageID: "snapshot-assistant", partID: "delta-second", field: "text", delta: " plus delta" } });
        sendEvent({ type: "session.status", properties: { sessionID, status: { type: "idle" } } });
      }, 10);
      if (scenario === "next-events") setTimeout(() => {
        sendEvent({ type: "session.next.prompt.admitted", properties: { timestamp: Date.now(), sessionID, messageID: parsed.messageID, prompt: { text: "Continue", files: [] }, delivery: "queue" } });
        sendEvent({ type: "session.status", properties: { sessionID, status: { type: "busy" } } });
        sendEvent({ type: "session.next.agent.switched", properties: { timestamp: Date.now(), sessionID, messageID: parsed.messageID, agent: "plan" } });
        sendEvent({ type: "session.status", properties: { sessionID, status: { type: "busy" } } });
        sendEvent({ type: "session.next.step.started", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", agent: "review", model: { providerID: "fake", modelID: "model-a" } } });
        sendEvent({ type: "session.next.agent.switched", properties: { timestamp: Date.now(), sessionID, messageID: "next-assistant", agent: "review" } });
        sendEvent({ type: "session.next.model.switched", properties: { timestamp: Date.now(), sessionID, messageID: "next-assistant", model: { providerID: "fake", modelID: "model-a" } } });
        sendEvent({ type: "session.next.step.failed", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", error: { type: "unknown", message: "Transient upstream failure" } } });
        sendEvent({ type: "session.next.retried", properties: { timestamp: Date.now(), sessionID, attempt: 2, error: { message: "Transient upstream failure", statusCode: 503, isRetryable: true } } });
        sendEvent({ type: "session.status", properties: { sessionID, status: { type: "retry", attempt: 2, message: "Waiting before retry", next: Date.now() + 1000 } } });
        sendEvent({ type: "session.next.step.started", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", agent: "review", model: { providerID: "fake", modelID: "model-a" } } });
        sendEvent({ type: "session.next.text.started", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", textID: "next-text" } });
        sendEvent({ type: "session.next.text.delta", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", textID: "next-text", delta: "Next response" } });
        sendEvent({ type: "session.next.text.ended", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", textID: "next-text", text: "Next response" } });
        sendEvent({ type: "session.next.reasoning.delta", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", reasoningID: "next-reasoning", delta: "Checked" } });
        sendEvent({ type: "session.next.reasoning.ended", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", reasoningID: "next-reasoning", text: "Checked" } });
        sendEvent({ type: "session.next.shell.started", properties: { timestamp: Date.now(), sessionID, messageID: "next-assistant", callID: "shell-call", command: "npm test" } });
        sendEvent({ type: "session.next.shell.ended", properties: { timestamp: Date.now(), sessionID, callID: "shell-call", output: "ok" } });
        sendEvent({ type: "session.next.tool.called", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", callID: "tool-call", tool: "read", input: { path: "README.md" }, provider: { executed: true } } });
        sendEvent({ type: "session.next.tool.progress", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", callID: "tool-call", structured: {}, content: [{ type: "text", text: "Reading README.md" }] } });
        sendEvent({ type: "session.next.tool.success", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", callID: "tool-call", structured: {}, content: [], result: "done", provider: { executed: true } } });
        sendEvent({ type: "session.next.step.ended", properties: { timestamp: Date.now(), sessionID, assistantMessageID: "next-assistant", finish: "stop", cost: 0, tokens: { input: 4, output: 2, reasoning: 1, cache: { read: 3, write: 0 } } } });
        sendEvent({ type: "session.status", properties: { sessionID, status: { type: "idle" } } });
      }, 10);
      if (scenario === "assistant-error") setTimeout(() => {
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "failed-assistant", parentID: parsed.messageID, sessionID, role: "assistant", error: { name: "ProviderAuthError", data: { providerID: "fake", message: "The selected OpenCode provider needs authentication." } } } } });
        sendEvent({ type: "session.status", properties: { sessionID, status: { type: "idle" } } });
      }, 10);
      if (scenario === "unowned-session-error") setTimeout(() => {
        sendEvent({ type: "session.error", properties: { error: { name: "APIError", data: { message: "OpenCode upstream request failed.", statusCode: 503, isRetryable: false } } } });
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "foreign-assistant", parentID: "foreign-prompt", sessionID, role: "assistant", error: { name: "APIError", data: { message: "Foreign assistant failed." } } } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "foreign-text", sessionID, messageID: "foreign-assistant", type: "text", text: "Must not leak" } } });
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "owned-assistant", parentID: parsed.messageID, sessionID, role: "assistant" } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "owned-text", sessionID, messageID: "owned-assistant", type: "text", text: "Owned response" } } });
        sendEvent({ type: "session.idle", properties: { sessionID } });
      }, 10);
      if (scenario === "external-interactions") setTimeout(() => {
        sendEvent({ type: "permission.v2.asked", properties: { id: "external-permission", sessionID, action: "edit", resources: ["src/app.ts"], metadata: {} } });
        sendEvent({ type: "permission.v2.replied", properties: { sessionID, requestID: "external-permission", reply: "reject" } });
        sendEvent({ type: "question.v2.asked", properties: { id: "external-question", sessionID, questions: [{ header: "Scope", question: "Continue?", options: [{ label: "Yes", description: "Continue" }], custom: false }] } });
        sendEvent({ type: "question.v2.rejected", properties: { sessionID, requestID: "external-question" } });
        sendEvent({ type: "session.idle", properties: { sessionID } });
      }, 10);
      if (scenario === "session-deleted") setTimeout(() => {
        sendEvent({ type: "session.deleted", properties: { info: session } });
      }, 10);
      if (scenario === "message-role-mutation") setTimeout(() => {
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "mutating-text", sessionID, messageID: "mutating-message", type: "text", text: "Must not leak" } } });
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "mutating-message", sessionID, role: "user" } } });
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "mutating-message", parentID: parsed.messageID, sessionID, role: "assistant" } } });
      }, 10);
      if (["resume", "resume-queued-steer", "resume-queued-steer-without-work", "resume-stuck-steer", "resume-refused-steer", "resume-dropped-steer", "resume-admitted-stuck-steer"].includes(scenario)) setTimeout(() => {
        sendEvent({ type: "session.idle", properties: { sessionID: "stale-session" } });
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "assistant", parentID: parsed.messageID, sessionID, role: "assistant", tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } } } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "text", sessionID, messageID: "assistant", type: "text", text: "Resumed OpenCode response" } } });
        sendEvent({ type: "session.idle", properties: { sessionID } });
      }, 10);
      if (scenario === "oversized") setTimeout(() => sendEvent({ type: "message.updated", properties: { sessionID, payload: "x".repeat(1024 * 1024 + 1) } }), 10);
      if (scenario === "utf8-oversized") setTimeout(() => sendEvent({ type: "message.updated", properties: { sessionID, payload: "é".repeat(600 * 1024) } }), 10);
      if (scenario === "event-flood") setTimeout(() => {
        for (let index = 0; index < 2050; index += 1) {
          sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "assistant-" + index, parentID: parsed.messageID, sessionID, role: "assistant" } } });
        }
        sendEvent({ type: "session.idle", properties: { sessionID } });
      }, 10);
      if (scenario === "slow") setTimeout(() => {
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "too-late", sessionID, role: "assistant" } } });
      }, 10_000);
      if (scenario === "server-exit") setTimeout(() => process.exit(3), 20);
      if (scenario === "event-stream-drop") setTimeout(() => events?.destroy(), 20);
      if (scenario === "unterminated-event") setTimeout(() => events?.write("data: " + "x".repeat(3 * 1024 * 1024)), 20);
      if (scenario === "endless") setInterval(() => {
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "heartbeat", sessionID, role: "assistant" } } });
      }, 50);
      return;
    }
    if (
      scenario === "v2-local-interaction-race"
      && req.method === "POST"
      && url.pathname === "/api/session/" + sessionID + "/permission/owned-permission/reply"
    ) {
      sendEvent({ type: "permission.v2.replied", properties: { sessionID, requestID: "owned-permission", reply: "once" } });
      sendEvent({ type: "question.v2.asked", properties: { id: "foreign-question", sessionID, questions: [{ header: "Foreign", question: "Ignore?", options: [{ label: "Yes", description: "Ignore" }] }], tool: { messageID: "foreign-assistant", callID: "foreign-question-call" } } });
      const question = { type: "question.v2.asked", properties: { id: "owned-question", sessionID, questions: [{ header: "Scope", question: "Which scope?", options: [{ label: "Focused", description: "Only this package" }] }], tool: { messageID: "v2-owned-assistant", callID: "owned-question-call" } } };
      sendEvent(question);
      sendEvent(question);
      return json(res, { error: "already answered through SSE" }, 404);
    }
    if (
      scenario === "v2-local-interaction-race"
      && req.method === "POST"
      && url.pathname === "/api/session/" + sessionID + "/question/owned-question/reply"
    ) {
      sendEvent({ type: "question.v2.replied", properties: { sessionID, requestID: "owned-question", answers: [["Focused"]] } });
      sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "v2-text", sessionID, messageID: "v2-owned-assistant", type: "text", text: "V2 interaction response" } } });
      sendEvent({ type: "session.idle", properties: { sessionID } });
      return json(res, { error: "already answered through SSE" }, 404);
    }
    if (req.method === "POST" && url.pathname === "/api/session/" + sessionID + "/prompt") {
      if (scenario === "resume-stuck-steer") return;
      if (scenario === "resume-refused-steer") return setTimeout(() => json(res, { name: "SteerRejected", data: { message: "Session is not accepting steering." } }, 409), 50);
      if (scenario === "resume-dropped-steer") return setTimeout(() => req.socket.destroy(), 50);
      if (scenario.startsWith("steer-answer-")) {
        json(res, { data: { admittedSeq: 2, id: parsed.id, sessionID, prompt: parsed.prompt, delivery: parsed.delivery, timeCreated: Date.now() } });
        return setTimeout(() => {
          if (scenario !== "steer-answer-ended") {
            sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "answer-text", sessionID, messageID: "answer", type: "text", text: "Answer to the first task." } } });
          }
          if (scenario === "steer-answer-open") {
            sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "answer", parentID: initialPromptID, sessionID, role: "assistant", time: { created: Date.now(), completed: Date.now() } } } });
          }
          sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "reply", parentID: parsed.id, sessionID, role: "assistant", time: { created: Date.now() } } } });
          sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "reply-text", sessionID, messageID: "reply", type: "text", text: "Renamed it." } } });
          sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "reply", parentID: parsed.id, sessionID, role: "assistant", time: { created: Date.now(), completed: Date.now() } } } });
          sendEvent({ type: "session.idle", properties: { sessionID } });
        }, 200);
      }
      if (scenario === "early-permission-follow-up") {
        followUpPromptID = parsed.id;
        sendEvent({ type: "permission.asked", properties: { id: "steer-early", sessionID, permission: "bash", patterns: ["npm test"], metadata: {} } });
        return setTimeout(() => {
          followUpReceiptSent = true;
          json(res, { data: {
            admittedSeq: 2,
            id: parsed.id,
            sessionID,
            prompt: parsed.prompt,
            delivery: parsed.delivery,
            timeCreated: Date.now(),
          } });
        }, 50);
      }
      setTimeout(() => json(res, { data: {
        admittedSeq: 2,
        id: parsed.id,
        sessionID,
        prompt: parsed.prompt,
        delivery: scenario.startsWith("resume-queued-steer") ? "queue" : parsed.delivery,
        timeCreated: Date.now(),
      } }), 50);
      if (scenario === "resume") setTimeout(() => {
        sendEvent({ type: "session.idle", properties: { sessionID } });
      }, 60);
      if (scenario === "resume" || scenario === "resume-queued-steer") setTimeout(() => {
        sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "follow-up-assistant", parentID: parsed.id, sessionID, role: "assistant", tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } } } } });
        sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "follow-up-text", sessionID, messageID: "follow-up-assistant", type: "text", text: "Follow-up OpenCode response" } } });
        sendEvent({ type: "session.idle", properties: { sessionID } });
      }, 75);
      return;
    }
    if (req.method === "POST" && url.pathname === "/permission/steer-early/reply") {
      if (!followUpReceiptSent) return json(res, { error: "permission preceded steer receipt" }, 409);
      json(res, true);
      sendEvent({ type: "message.updated", properties: { sessionID, info: { id: "follow-up-assistant", parentID: followUpPromptID, sessionID, role: "assistant" } } });
      sendEvent({ type: "message.part.updated", properties: { sessionID, part: { id: "follow-up-text", sessionID, messageID: "follow-up-assistant", type: "text", text: "Follow-up response" } } });
      return sendEvent({ type: "session.idle", properties: { sessionID } });
    }
    if (req.method === "POST" && url.pathname === "/api/session/" + sessionID + "/compact") {
      const timestamp = ${COMPACTION_REQUEST_TIMESTAMP};
      json(res, undefined, 204);
      if (scenario === "compact") setTimeout(() => {
        sendEvent({ id: "compact-1", type: "session.next.compaction.started", properties: { timestamp: Date.now(), sessionID, messageID: "summary-1", reason: "manual" } });
        sendEvent({ id: "compact-2", type: "session.next.compaction.ended", properties: { timestamp: Date.now(), sessionID, messageID: "summary-1", reason: "manual", text: "Summary", recent: "" } });
      }, 10);
      if (scenario === "compact-stale") setTimeout(() => {
        sendEvent({ id: "compact-stale-1", type: "session.next.compaction.started", properties: { timestamp: timestamp - 1, sessionID, messageID: "stale-summary", reason: "manual" } });
        sendEvent({ id: "compact-stale-2", type: "session.next.compaction.ended", properties: { timestamp: timestamp - 1, sessionID, messageID: "stale-summary", reason: "manual", text: "Stale", recent: "" } });
      }, 10);
      if (scenario === "compact-equal-timestamp") setTimeout(() => {
        sendEvent({ id: "compact-equal-1", type: "session.next.compaction.started", properties: { timestamp, sessionID, messageID: "equal-summary", reason: "manual" } });
        sendEvent({ id: "compact-equal-2", type: "session.next.compaction.ended", properties: { timestamp, sessionID, messageID: "equal-summary", reason: "manual", text: "Equal", recent: "" } });
      }, 10);
      if (scenario === "compact-auto") setTimeout(() => {
        sendEvent({ id: "compact-auto-1", type: "session.next.compaction.started", properties: { timestamp, sessionID, messageID: "auto-summary", reason: "auto" } });
        sendEvent({ id: "compact-auto-2", type: "session.next.compaction.ended", properties: { timestamp, sessionID, messageID: "auto-summary", reason: "auto", text: "Automatic", recent: "" } });
      }, 10);
      if (scenario === "compact-wrong-message") setTimeout(() => {
        sendEvent({ id: "compact-wrong-1", type: "session.next.compaction.started", properties: { timestamp, sessionID, messageID: "requested-summary", reason: "manual" } });
        sendEvent({ id: "compact-wrong-2", type: "session.next.compaction.ended", properties: { timestamp, sessionID, messageID: "different-summary", reason: "manual", text: "Wrong", recent: "" } });
      }, 10);
      if (scenario === "compact-replacement-start") setTimeout(() => {
        sendEvent({ id: "compact-replacement-1", type: "session.next.compaction.started", properties: { timestamp, sessionID, messageID: "requested-summary", reason: "manual" } });
        sendEvent({ id: "compact-replacement-2", type: "session.next.compaction.started", properties: { timestamp: timestamp + 1, sessionID, messageID: "replacement-summary", reason: "manual" } });
        sendEvent({ id: "compact-replacement-3", type: "session.next.compaction.ended", properties: { timestamp: timestamp + 2, sessionID, messageID: "replacement-summary", reason: "manual", text: "Replacement", recent: "" } });
      }, 10);
      if (scenario === "compact-reversed-time") setTimeout(() => {
        sendEvent({ id: "compact-reversed-1", type: "session.next.compaction.started", properties: { timestamp: timestamp + 2, sessionID, messageID: "reversed-summary", reason: "manual" } });
        sendEvent({ id: "compact-reversed-2", type: "session.next.compaction.ended", properties: { timestamp: timestamp + 1, sessionID, messageID: "reversed-summary", reason: "manual", text: "Reversed", recent: "" } });
      }, 10);
      if (scenario === "compact-malformed-timestamp") setTimeout(() => {
        sendEvent({ id: "compact-malformed-1", type: "session.next.compaction.started", properties: { timestamp: "later", sessionID, messageID: "malformed-summary", reason: "manual" } });
        sendEvent({ id: "compact-malformed-2", type: "session.next.compaction.ended", properties: { timestamp: "later", sessionID, messageID: "malformed-summary", reason: "manual", text: "Malformed", recent: "" } });
      }, 10);
      if (scenario === "compact-missing-message") setTimeout(() => {
        sendEvent({ id: "compact-missing-1", type: "session.next.compaction.started", properties: { timestamp, sessionID, reason: "manual" } });
        sendEvent({ id: "compact-missing-2", type: "session.next.compaction.ended", properties: { timestamp, sessionID, reason: "manual", text: "Missing", recent: "" } });
      }, 10);
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/session/" + sessionID + "/interrupt") {
      return json(res, undefined, 204);
    }
    if (req.method === "POST" && url.pathname === "/session/" + sessionID + "/abort") {
      if (scenario === "stuck-cancel") return;
      if (scenario === "slow-cancel-ack") return setTimeout(() => json(res, true), 300);
      json(res, true);
      if (scenario === "cancel") return;
      return setTimeout(() => sendEvent({ type: "session.idle", properties: { sessionID } }), 10);
    }
    return json(res, { error: "not found" }, 404);
  });
});
server.listen(port, "127.0.0.1", () => {
  const address = server.address();
  port = typeof address === "object" && address ? address.port : 0;
  save();
  console.log("opencode server listening on http://127.0.0.1:" + port);
});
`;
}

