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
const invoke = (next, tool, args) => {
  step = next;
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
      return invoke("discovered", "windows", { pid: selected.pid });
    }
    return invoke("initial", "observe", { control: true });
  }
  if (id !== undefined && method) return reply({});
  if (!result || id !== "desktop-call-" + call) return;
  notify("serverRequest/resolved", { requestId: id });
  const text = result.contentItems?.[0]?.text ?? "{}";
  let payload;
  try { payload = JSON.parse(text); } catch { return done("Invalid response"); }
  if (!result.success) {
    const retry = {
      typed: "initial", stale: "preview", focused: "preview", tabbed: "focused",
      previewed: "preview", registered: "previewed", scrolled: "registered",
    }[step];
    if (payload.error?.code === "desktop_stale" && retry && ++refreshes <= 4) return invoke(retry, "observe", {});
    if (payload.error?.code === "desktop_denied") return done("I left the window unshared.");
    return done("Stopped with " + (payload.error?.code ?? "unexpected error") + (selected ? " at " + step : ""));
  }
  if (step === "discovered") {
    const workshop = payload.untrustedWindows?.find((window) => window.title === selected.title);
    if (!workshop) return done("No test window");
    if (workshop.active) return done("Fixture already active");
    return invoke("initial", "observe", selected);
  }
  if (step === "stopped" && payload.stopped) return done("Verified registration and released the window.");
  const { observationId, untrustedWindowContent: nodes } = payload;
  if (!nodes || /fixture-private|Access password/i.test(text)) return done("Unexpected private content");
  const image = result.contentItems.find((item) => item.imageUrl?.startsWith("data:image/png;base64,"));
  if (!payload.screenshot || !image) return done("Missing pixels");
  const field = nodes.find((node) => node.action === "setValue" && node.label === "Display name");
  const preview = nodes.find((node) => node.label === "Preview" && node.ref);
  if (step === "initial" && !field && ++refreshes <= 3) return setTimeout(() => invoke("initial", "observe", {}), 250);
  if (step === "initial" && field) {
    firstId = observationId;
    return invoke("typed", "type", { observationId, ref: field.ref, text: "Ada" });
  }
  if (step === "typed" && preview) {
    if (payload.valueMatched !== true) return done("Could not verify the display name");
    fs.writeFileSync(".git/observed.png", Buffer.from(image.imageUrl.split(",")[1], "base64"));
    return invoke("stale", "click", { observationId: firstId, ref: preview.ref });
  }
  if (step === "preview" && preview) {
    if (selected) return field ? invoke("focused", "click", { observationId, ref: field.ref }) : done("Missing display name");
    const { x, y, width, height } = preview.bounds;
    return invoke("previewed", "click", { observationId, point: { x: x + Math.floor(width / 2), y: y + Math.floor(height / 2) } });
  }
  if (step === "focused" && field?.focused) return invoke("tabbed", "keypress", { observationId, key: "Tab" });
  if (step === "tabbed" && preview?.focused) return invoke("previewed", "keypress", { observationId, key: "Enter" });
  const submit = nodes.find((node) => node.label === "Submit" && node.ref);
  if (step === "previewed" && submit && nodes.some((node) => node.label === "Ready for Ada")) {
    return invoke("registered", "click", { observationId, ref: submit.ref });
  }
  const bottom = nodes.find((node) => node.label === "More events" && node.ref);
  if (step === "registered" && nodes.some((node) => node.label === "Registered Ada")) {
    if (!selected) return invoke("stopped", "stop", {});
    if (bottom?.action === "scrollIntoView") return invoke("scrolled", "scroll", { observationId, ref: bottom.ref });
  }
  if (step === "scrolled" && bottom?.action === "press") return invoke("stopped", "stop", {});
  done("Unexpected window state " + step + " with " + nodes.filter((node) => node.ref).length + " controls");
});
`;
