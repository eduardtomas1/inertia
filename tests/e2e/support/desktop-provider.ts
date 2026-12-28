export const desktopAppServer = String.raw`
const readline = require("node:readline");
const fs = require("node:fs");
const send = (payload) => process.stdout.write(JSON.stringify(payload) + "\n");
if (process.argv[2] === "--help") {
  process.stdout.write("Usage: codex app-server [OPTIONS] - Run the app server\n");
  process.exit(0);
}
const threadId = "desktop-fixture";
let sequence = 0, call = 0, turnId, step, firstId, selected, refreshes;
const notify = (method, params) => send({ method, params: { threadId, turnId, ...params } });
const invoke = (tool, args) => {
  const id = "desktop-call-" + ++call;
  send({ id, method: "item/tool/call", params: { threadId, turnId, callId: id, tool: "inertia_desktop_" + tool, arguments: args } });
};
const done = (text) => {
  const id = turnId + "-message";
  notify("item/agentMessage/delta", { itemId: id, delta: text });
  notify("item/completed", { item: { id, type: "agentMessage", text } });
  notify("turn/completed", { turn: { id: turnId, status: "completed", items: [], error: null } });
};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, result } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  if (method === "initialize") return reply({ userAgent: "desktop-fixture" });
  if (method === "model/list") return reply({ data: [{
    model: "fixture", displayName: "Desktop QA", isDefault: true, description: "Test provider",
    inputModalities: ["text", "image"], defaultReasoningEffort: "medium",
    supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "Default" }],
  }], nextCursor: null });
  if (method === "account/rateLimits/read") return reply({ rateLimits: null, rateLimitsByLimitId: null });
  if (method === "thread/goal/get") return reply({ goal: null });
  if (method === "thread/start" || method === "thread/resume") {
    return reply({ thread: { id: threadId }, cwd: process.cwd(), model: "fixture", serviceTier: null, initialTurnsPage: null });
  }
  if (method === "turn/start") {
    turnId = "desktop-turn-" + ++sequence;
    refreshes = 0;
    const turn = { id: turnId, status: "inProgress", items: [], error: null };
    reply({ turn });
    notify("turn/started", { turn });
    if (fs.existsSync(".git/selected-window.json")) {
      selected = JSON.parse(fs.readFileSync(".git/selected-window.json", "utf8"));
      step = -1;
      return invoke("windows", { pid: selected.pid });
    }
    step = 0;
    return invoke("observe", { control: true });
  }
  if (id !== undefined && method) return reply({});
  if (!result || id !== "desktop-call-" + call) return;
  notify("serverRequest/resolved", { requestId: id });
  const text = result.contentItems?.[0]?.text ?? "{}";
  let payload;
  try { payload = JSON.parse(text); } catch { return done("Invalid response"); }
  if (!result.success) {
    if (payload.error?.code === "desktop_stale" && [1, 2, 4, 5].includes(step) && ++refreshes <= 4) {
      step = step === 2 ? 3 : step - 1;
      return invoke("observe", {});
    }
    if (payload.error?.code === "desktop_denied") return done("I left the window unshared.");
    return done("Stopped with " + (payload.error?.code ?? "unexpected error"));
  }
  if (step === -1) {
    const workshop = payload.untrustedWindows?.find((window) => window.title === selected.title);
    if (!workshop) return done("No test window");
    if (workshop.active) return done("Fixture already active");
    step++;
    return invoke("observe", selected);
  }
  if (step === 6 && payload.stopped) return done("Verified registration and released the window.");
  const { observationId, untrustedWindowContent: nodes } = payload;
  if (!nodes || /fixture-private|Access password/i.test(text)) return done("Unexpected private content");
  const image = result.contentItems.find((item) => item.imageUrl?.startsWith("data:image/png;base64,"));
  if (!payload.screenshot || !image) return done("Missing pixels");
  const field = nodes.find((node) => node.action === "setValue" && node.label === "Display name");
  const preview = nodes.find((node) => node.label === "Preview" && node.ref);
  if (step === 0 && field) {
    firstId = observationId;
    step++;
    return invoke("type", { observationId, ref: field.ref, text: "Ada" });
  }
  if (step === 1 && preview) {
    if (payload.valueMatched !== true) return done("Could not verify the display name");
    fs.writeFileSync(".git/observed.png", Buffer.from(image.imageUrl.split(",")[1], "base64"));
    step++;
    return invoke("click", { observationId: firstId, ref: preview.ref });
  }
  if (step === 3 && preview) {
    step++;
    const { x, y, width, height } = preview.bounds;
    return invoke("click", { observationId, point: { x: x + Math.floor(width / 2), y: y + Math.floor(height / 2) } });
  }
  const submit = nodes.find((node) => node.label === "Submit" && node.ref);
  if (step === 4 && submit && nodes.some((node) => node.label === "Ready for Ada")) {
    step++;
    return invoke("click", { observationId, ref: submit.ref });
  }
  if (step === 5 && nodes.some((node) => node.label === "Registered Ada")) {
    step++;
    return invoke("stop", {});
  }
  done("Unexpected window state " + step);
});
`;
