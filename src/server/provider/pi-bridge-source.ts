/** Loaded by Pi's own extension loader; imports resolve against the user's Pi 1.x install. */
export const PI_BRIDGE_SOURCE = String.raw`
import { Type } from "typebox";
import { createBashToolDefinition, createPowerShellToolDefinition } from "@earendil-works/pi-coding-agent";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

export default async function inertiaPiBridge(pi) {
  const ownPath = resolve(fileURLToPath(import.meta.url));
  const endpoint = process.env.INERTIA_PI_MCP_URL;
  const token = process.env.INERTIA_PI_MCP_TOKEN;
  const ready = process.env.INERTIA_PI_READY;
  const mode = process.env.INERTIA_PI_ACCESS;
  const nativeTools = process.env.INERTIA_PI_NATIVE_TOOLS === "1";
  const instructions = process.env.INERTIA_PI_INSTRUCTIONS || "";
  const toolEnvironment = JSON.parse(process.env.INERTIA_PI_TOOL_ENV || "{}");
  for (const key of Object.keys(process.env)) if (key.startsWith("INERTIA_PI_")) delete process.env[key];
  const prefix = "mcp__inertia__";
  const hostNames = new Set();
  const directHostNames = new Set();
  const readOnly = new Set(["read", "grep", "find", "ls"]);
  const edits = new Set(["edit", "write"]);
  let sequence = 0;
  let catalogLoaded = false;
  let proxyActive = false;
  let toolSearchActive = false;
  let loading;
  const proxyLine = "Other Inertia tools load on demand: call \x60inertia_tool_search\x60 with what you need, then \x60inertia_tool_call({name, arguments})\x60.";
  const ownedTool = (name) => pi.getAllTools().some((tool) => tool.name === name &&
    typeof tool.sourceInfo?.path === "string" && resolve(tool.sourceInfo.path) === ownPath);
  const builtin = (name) => pi.getAllTools().some((tool) => tool.name === name &&
    tool.sourceInfo?.source === "builtin");
  const rpc = async (method, params, signal) => {
    if (!endpoint || !token) throw new Error("Inertia host-tool connection is unavailable.");
    const url = new URL(endpoint);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("Invalid Inertia host-tool endpoint.");
    const id = ++sequence;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), method === "tools/call" ? 300000 : 10000);
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json", authorization: "Bearer " + token },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      });
      if (!response.ok || !response.body) throw new Error("Inertia host-tool request failed.");
      const reader = response.body.getReader();
      const chunks = []; let bytes = 0;
      try {
        while (true) {
          const part = await reader.read(); if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > 16 * 1024 * 1024) { controller.abort(); throw new Error("Inertia host-tool result exceeded its limit."); }
          chunks.push(part.value);
        }
      } finally { reader.releaseLock(); }
      const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (result.id !== id || result.error) throw new Error("Inertia host-tool response was rejected.");
      return result.result;
    } finally { clearTimeout(timer); }
  };
  const invokeHost = async (toolName, params, signal) => {
    const called = await rpc("tools/call", { name: toolName, arguments: params || {} }, signal);
    const content = Array.isArray(called?.content) ? called.content.filter((part) =>
      part?.type === "text" && typeof part.text === "string" ||
      part?.type === "image" && typeof part.data === "string" && typeof part.mimeType === "string") : [];
    return { content: content.length ? content : [{ type: "text", text: "No model-visible output." }],
      details: { server: "inertia", tool: toolName }, isError: called?.isError === true };
  };
  const registerHostTool = (tool, exposure) => {
    const name = prefix + tool.name;
    hostNames.add(name);
    if (exposure === "direct") directHostNames.add(name);
    pi.registerTool({
      name, label: tool.name, description: tool.description || tool.name,
      parameters: Type.Unsafe({ ...tool.inputSchema, type: "object", properties: tool.inputSchema?.properties || {} }),
      exposure,
      execute: (_id, params, signal) => invokeHost(tool.name, params, signal),
    });
  };
  const start = async (ctx) => {
    if (catalogLoaded || !endpoint) return;
    loading ??= (async () => {
      await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "inertia-pi", version: "1" } }, ctx.signal);
      const result = await rpc("tools/list", { includeExposureMeta: true }, ctx.signal);
      if (!Array.isArray(result?.tools) || result.tools.length > 128) throw new Error("Invalid Inertia tool catalog.");
      const validTools = [];
      for (const tool of result.tools) {
        if (typeof tool.name !== "string" || !/^[a-zA-Z0-9_.-]{1,128}$/.test(tool.name)) throw new Error("Invalid Inertia tool identity.");
        validTools.push(tool);
      }
      const hasDeferred = validTools.some((tool) => tool._meta?.["inertia/exposure"] === "deferred");
      if (hasDeferred && builtin("tool_search")) {
        const active = pi.getActiveTools();
        if (!active.includes("tool_search")) pi.setActiveTools([...active, "tool_search"]);
        toolSearchActive = pi.getActiveTools().includes("tool_search");
      }
      const hasBuiltinToolSearch = toolSearchActive;
      if (!hasBuiltinToolSearch && hasDeferred) {
        proxyActive = true;
        for (const tool of validTools) {
          if (tool._meta?.["inertia/exposure"] !== "deferred") registerHostTool(tool, "direct");
        }
        const searchName = prefix + "inertia_tool_search";
        hostNames.add(searchName);
        directHostNames.add(searchName);
        pi.registerTool({
          name: searchName, label: "inertia_tool_search",
          description: "Search on-demand Inertia tools by name or keyword to inspect their schemas before calling inertia_tool_call.",
          parameters: Type.Unsafe({ type: "object", additionalProperties: false, properties: { query: { type: "string", minLength: 1, maxLength: 200 }, limit: { type: "integer", minimum: 1, maximum: 10 } }, required: ["query"] }),
          exposure: "direct",
          async execute(_id, params) {
            const query = typeof params?.query === "string" ? params.query.trim() : "";
            const limitValid = params?.limit === undefined || typeof params.limit === "number" && Number.isInteger(params.limit) && params.limit >= 1 && params.limit <= 10;
            if (!query || query.length > 200 || !limitValid) return { content: [{ type: "text", text: JSON.stringify({ error: { code: "invalid_arguments", message: "inertia_tool_search requires a non-empty query (at most 200 characters) and optional limit (1-10)." } }) }], details: { server: "inertia", tool: "inertia_tool_search" }, isError: true };
            const limit = params?.limit === undefined ? 10 : params.limit;
            const terms = query.toLowerCase().split(/[^a-z0-9_]+/u).filter(Boolean);
            if (terms.some((term) => term === "remind" || term === "reminder" || term === "reminders")) terms.push("inertia_schedule_task");
            const matched = validTools
              .filter((tool) => tool.name !== "inertia_tool_search" && tool.name !== "inertia_tool_call")
              .map((tool, index) => {
                const name = tool.name.toLowerCase();
                const desc = (tool.description || "").toLowerCase();
                let score = 0;
                for (const term of terms) {
                  if (term === name) score += 100;
                  else if (name.includes(term)) score += 3;
                  else if (desc.includes(term)) score += 1;
                }
                return { tool, score, index };
              })
              .filter((entry) => entry.score > 0)
              .sort((a, b) => b.score - a.score || a.index - b.index)
              .slice(0, limit)
              .map((entry) => entry.tool);
            const results = [];
            for (const tool of matched) {
              const full = { name: tool.name, description: tool.description || tool.name, inputSchema: tool.inputSchema };
              if (Buffer.byteLength(JSON.stringify({ tools: [...results, full] }), "utf8") <= 8000) { results.push(full); continue; }
              const compact = { name: tool.name, description: tool.description || tool.name };
              if (Buffer.byteLength(JSON.stringify({ tools: [...results, compact] }), "utf8") <= 8000) { results.push(compact); continue; }
              if (results.length === 0) results.push({ name: tool.name, description: (tool.description || tool.name).slice(0, 200) + " (Truncated: exceeds response budget.)" });
              break;
            }
            return { content: [{ type: "text", text: JSON.stringify({ tools: results }) }], details: { server: "inertia", tool: "inertia_tool_search" }, isError: false };
          },
        });
        const callName = prefix + "inertia_tool_call";
        hostNames.add(callName);
        directHostNames.add(callName);
        pi.registerTool({
          name: callName, label: "inertia_tool_call",
          description: "Invoke an on-demand Inertia tool by exact name (find schemas with inertia_tool_search first).",
          parameters: Type.Unsafe({ type: "object", additionalProperties: false, properties: { name: { type: "string", minLength: 1, maxLength: 128 }, arguments: { type: "object" } }, required: ["name"] }),
          exposure: "direct",
          async execute(_id, params, signal) {
            const target = typeof params?.name === "string" ? params.name.trim() : "";
            const args = params?.arguments;
            if (!target || target.length > 128 || args !== undefined && (typeof args !== "object" || args === null || Array.isArray(args))) return { content: [{ type: "text", text: JSON.stringify({ error: { code: "invalid_arguments", message: "inertia_tool_call requires a tool name and an optional arguments object." } }) }], details: { server: "inertia", tool: "inertia_tool_call" }, isError: true };
            if (target === "inertia_tool_search" || target === "inertia_tool_call") return { content: [{ type: "text", text: JSON.stringify({ error: { code: "invalid_arguments", message: "Cannot invoke '" + target + "' via inertia_tool_call." } }) }], details: { server: "inertia", tool: "inertia_tool_call" }, isError: true };
            return await invokeHost(target, args || {}, signal);
          },
        });
      } else {
        for (const tool of validTools) {
          const exposure = tool._meta?.["inertia/exposure"] === "deferred" && hasBuiltinToolSearch ? "deferred" : "direct";
          registerHostTool(tool, exposure);
        }
      }
      catalogLoaded = true;
    })();
    await loading;
  };
  if (nativeTools && mode !== "read-only") {
    pi.registerTool(createBashToolDefinition(process.cwd(), { exposeSessionEnvironment: true,
      spawnHook: (context) => ({ ...context, env: { ...toolEnvironment } }) }));
    if (process.platform === "win32") pi.registerTool(createPowerShellToolDefinition(process.cwd(), {
      exposeSessionEnvironment: true, spawnHook: (context) => ({ ...context, env: { ...toolEnvironment } }),
    }));
  }
  pi.on("tool_call", async (event, ctx) => {
    if (hostNames.has(event.toolName) && ownedTool(event.toolName)) return;
    if (toolSearchActive && event.toolName === "tool_search" && builtin("tool_search")) return;
    if (!nativeTools || mode === "read-only") {
      if (nativeTools && readOnly.has(event.toolName) && builtin(event.toolName)) return;
      return { block: true, reason: "This Inertia turn does not authorize this native tool." };
    }
    if (mode === "full") return;
    if (readOnly.has(event.toolName) && builtin(event.toolName)) return;
    if (mode === "auto-edit" && edits.has(event.toolName) && builtin(event.toolName)) return;
    const payload = JSON.stringify({ tool: event.toolName, input: event.input });
    if (payload.length > 32768) return { block: true, reason: "Tool approval request exceeds its limit." };
    const approved = await ctx.ui.confirm("Inertia tool approval:" + ready, payload, { signal: ctx.signal });
    if (!approved) return { block: true, reason: "The tool was declined in Inertia." };
  });
  const reconcile = () => {
    const keepToolSearch = toolSearchActive && builtin("tool_search");
    const allowed = pi.getActiveTools().filter((name) => hostNames.has(name) && ownedTool(name)
      || keepToolSearch && name === "tool_search"
      || nativeTools && (mode !== "read-only" || readOnly.has(name) && builtin(name)));
    for (const name of directHostNames) if (ownedTool(name) && !allowed.includes(name)) allowed.push(name);
    if (keepToolSearch && !allowed.includes("tool_search")) allowed.push("tool_search");
    pi.setActiveTools(allowed);
  };
  pi.on("session_start", async (_event, ctx) => {
    await start(ctx); reconcile();
    ctx.ui.notify("inertia-ready:" + ready, "info");
  });
  pi.on("session_tree", () => reconcile());
  pi.on("model_select", () => reconcile());
  pi.on("before_agent_start", (event) => {
    reconcile();
    const effectiveInstructions = proxyActive
      ? (instructions.includes(proxyLine)
        ? instructions
        : instructions.includes("Other Inertia tools load through tool search.")
          ? instructions.replace("Other Inertia tools load through tool search.", proxyLine)
          : (instructions ? instructions + "\n\n" + proxyLine : proxyLine))
      : instructions;
    if (!effectiveInstructions) return;
    if (event.systemPromptOptions?.sections && event.systemPromptOptions.forceSystemPrompt === undefined) {
      event.systemPromptOptions.sections.inertia = effectiveInstructions; return;
    }
    return { systemPrompt: event.systemPrompt + "\n\n" + effectiveInstructions };
  });
}
`;
