import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  annotateExposure,
  SUBAGENT_WITHHELD_TOOL_NAMES,
  withDeferredProxy,
} from "../../src/server/provider/host-tool-exposure";
import {
  claudeAdvertisedSurface,
  codexAdvertisedSurface,
  createSurfaceRuntime,
  httpMcpAdvertisedSurface,
  type AdvertisedSurface,
} from "../helpers/agent-tool-surface";

const BUDGET_PATH = resolve("tests/fixtures/agent-surface-budget.json");
const UPDATE_FLAG = "INERTIA_UPDATE_AGENT_SURFACE_BUDGET";
const REBASELINE = `${UPDATE_FLAG}=1 npm test -- tests/server/agent-surface-budget.test.ts`;
const PROVIDERS = ["claude", "codex", "cursorKimi", "opencode"] as const;

type Provider = (typeof PROVIDERS)[number];
type Variant = "withBrowser" | "withoutBrowser" | "withCad" | "withDesktop" | "subagent";

interface SurfaceBudget {
  rebaseline: string;
  unit: string;
  tools: Record<string, Partial<Record<Provider, number>>>;
  instructions: Record<string, number>;
  totals: Record<Provider, Record<Variant, number>>;
}

const bytes = (value: string): number => Buffer.byteLength(value, "utf8");

function eagerlyLoadedTools(
  provider: Provider,
  tools: AdvertisedSurface["tools"],
): AdvertisedSurface["tools"] {
  if (provider === "claude") {
    return tools.filter((tool) => (tool._meta as Record<string, unknown> | undefined)?.["anthropic/alwaysLoad"] === true);
  }
  if (provider === "codex") {
    return tools.filter((tool) => tool.deferLoading !== true);
  }
  return tools;
}

async function measureVariant(browser: boolean, cadAccess = false, subagent = false, desktopAccess = false) {
  const runtime = await createSurfaceRuntime({
    ...(browser ? { browser: { perform: async () => ({ ok: false, code: "unavailable", message: "Not used." }) } } : {}),
    cadAccess,
    desktopAccess,
    desktop: { perform: async () => ({ ok: false, code: "unavailable" }), close: () => undefined },
    subagent,
  });
  try {
    const annotated = annotateExposure(runtime.bridge);
    const proxied = withDeferredProxy(runtime.bridge);
    const surfaces: Record<Provider, AdvertisedSurface> = {
      claude: await claudeAdvertisedSurface(annotated),
      codex: await codexAdvertisedSurface(annotated),
      cursorKimi: await httpMcpAdvertisedSurface(proxied, {}),
      opencode: await httpMcpAdvertisedSurface(proxied, { destructiveHints: true }),
    };
    return { surfaces, hidden: runtime.manager.capabilityOfferForTurn(runtime.source).instructions };
  } finally {
    await runtime.close();
  }
}

async function measure(): Promise<{ budget: SurfaceBudget; subagentSurfaces: Record<Provider, AdvertisedSurface> }> {
  const variants = {
    withBrowser: await measureVariant(true),
    withoutBrowser: await measureVariant(false),
    withCad: await measureVariant(true, true),
    withDesktop: await measureVariant(true, true, false, true),
    subagent: await measureVariant(true, false, true),
  };
  const tools: SurfaceBudget["tools"] = {};
  for (const provider of PROVIDERS) {
    for (const tool of variants.withDesktop.surfaces[provider].tools) {
      tools[tool.name] = { ...tools[tool.name], [provider]: bytes(JSON.stringify(tool)) };
    }
  }
  const instructions: SurfaceBudget["instructions"] = {};
  for (const instruction of variants.withDesktop.hidden) instructions[instruction.label] = bytes(instruction.text);
  const subagentOrchestration = variants.subagent.hidden.find(({ label }) => label === "inertia-orchestration");
  if (subagentOrchestration) instructions["inertia-orchestration:subagent"] = bytes(subagentOrchestration.text);
  instructions["mcp-initialize:claude"] = bytes(variants.withBrowser.surfaces.claude.instructions ?? "");
  instructions["mcp-initialize:http"] = bytes(variants.withBrowser.surfaces.cursorKimi.instructions ?? "");
  const totals = {} as SurfaceBudget["totals"];
  for (const provider of PROVIDERS) {
    const total = (variant: Variant): number => {
      const { surfaces, hidden } = variants[variant];
      return eagerlyLoadedTools(provider, surfaces[provider].tools)
        .reduce((sum, tool) => sum + bytes(JSON.stringify(tool)), 0)
        + bytes(surfaces[provider].instructions ?? "")
        + hidden.reduce((sum, instruction) => sum + bytes(instruction.text), 0);
    };
    totals[provider] = {
      withBrowser: total("withBrowser"),
      withoutBrowser: total("withoutBrowser"),
      withCad: total("withCad"),
      withDesktop: total("withDesktop"),
      subagent: total("subagent"),
    };
  }
  return {
    budget: { rebaseline: REBASELINE, unit: "UTF-8 bytes", tools, instructions, totals },
    subagentSurfaces: variants.subagent.surfaces,
  };
}

function flatten(value: unknown, prefix = ""): Map<string, number> {
  const result = new Map<string, number>();
  if (typeof value === "number") return result.set(prefix, value);
  if (value === null || typeof value !== "object") return result;
  for (const [key, child] of Object.entries(value)) {
    for (const entry of flatten(child, prefix ? `${prefix}.${key}` : key)) result.set(...entry);
  }
  return result;
}

function table(measured: Map<string, number>, committed: Map<string, number>): string {
  const width = Math.max(...[...measured.keys()].map((key) => key.length));
  return [...measured].map(([key, value]) => {
    const previous = committed.get(key);
    const delta = previous === undefined ? "new" : value - previous === 0 ? "" : `${value - previous > 0 ? "+" : ""}${value - previous}`;
    return `${key.padEnd(width)}  ${String(value).padStart(7)}  ${delta}`;
  }).join("\n");
}

function committedBudget(): Map<string, number> {
  try {
    return flatten(JSON.parse(readFileSync(BUDGET_PATH, "utf8")));
  } catch {
    return new Map();
  }
}

describe(
  "agent surface byte budget: every tool entry and instruction an agent sees stays at or under tests/fixtures/agent-surface-budget.json",
  () => {
    it(
      "measures Claude (in-process MCP tools/list plus its initialize instructions), Codex (thread/start dynamicTools), "
        + "Cursor and Kimi (HTTP MCP tools/list plus initialize instructions), and OpenCode (the same HTTP MCP with destructive hints); "
        + "totals include hidden instructions with and without Browser, with CAD enabled, and with all three optional packs enabled (withDesktop)",
      async () => {
        const { budget, subagentSurfaces } = await measure();
        for (const provider of PROVIDERS) {
          const advertisedNames = subagentSurfaces[provider].tools.map(({ name }) => name);
          for (const withheld of SUBAGENT_WITHHELD_TOOL_NAMES) {
            expect(advertisedNames, `${provider} subagent surface must omit ${withheld}`).not.toContain(withheld);
          }
        }
        const measured = flatten(budget);
        const committed = committedBudget();
        if (process.env[UPDATE_FLAG] === "1") {
          writeFileSync(BUDGET_PATH, `${JSON.stringify(budget, null, 2)}\n`);
          process.stdout.write(`Agent surface budget rewritten (${BUDGET_PATH}):\n${table(measured, committed)}\n`);
          return;
        }
        const growth = [...measured].flatMap(([key, value]) => {
          const limit = committed.get(key);
          if (limit === undefined) return [`${key} is ${value} bytes and has no committed budget`];
          return value > limit ? [`${key} grew from ${limit} to ${value} bytes (+${value - limit})`] : [];
        });
        expect(growth, `The agent-visible surface grew. Shrink it, or re-baseline deliberately with: ${REBASELINE}`)
          .toEqual([]);
      },
    );
  },
);
