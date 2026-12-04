import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  ModelSourceRail,
  activateModelSourceRailItem,
  modelSourceRailItemAccessibleLabel,
} from "../../src/renderer/src/components/ModelSourceRail";
import {
  deriveModelSourceRailItems,
  filterModelRoutesBySource,
  isModelSourceRailActivationKey,
  modelSourceFilterId,
  type ModelSourceRailItem,
} from "../../src/renderer/src/utils/modelSourceRail";
import type { ModelSearchRoute } from "../../src/renderer/src/utils/modelSearch";

function route(
  key: string,
  update: Partial<ModelSearchRoute> = {},
): ModelSearchRoute {
  return {
    key,
    harnessId: "codex-app-server",
    harnessLabel: "Codex",
    backendProfileId: "builtin:openai",
    backendProfileName: "OpenAI",
    providerLabel: "Codex",
    modelId: key,
    displayName: key,
    alias: null,
    source: "built-in",
    routeTerms: [],
    selectable: true,
    unavailableReason: null,
    ...update,
  };
}

const routes = [
  route("codex-a"),
  route("codex-b"),
  route("claude-a", {
    harnessId: "claude-agent-sdk",
    harnessLabel: "Claude",
    backendProfileId: "builtin:anthropic",
    backendProfileName: "Anthropic",
    providerLabel: "Claude",
  }),
  route("cursor-a", {
    harnessId: "cursor-acp",
    harnessLabel: "Cursor",
    backendProfileId: "builtin:cursor",
    backendProfileName: "Cursor",
    providerLabel: "Cursor",
  }),
  route("team-a-1", {
    harnessId: "claude-agent-sdk",
    harnessLabel: "Claude",
    backendProfileId: "custom:team-a",
    backendProfileName: "Team gateway",
    providerLabel: "Claude",
    source: "custom",
  }),
  route("team-a-2", {
    harnessId: "claude-agent-sdk",
    harnessLabel: "Claude",
    backendProfileId: "custom:team-a",
    backendProfileName: "Team gateway",
    providerLabel: "Claude",
    source: "custom",
  }),
  route("team-b-1", {
    harnessId: "codex-app-server",
    harnessLabel: "Codex",
    backendProfileId: "custom:team-b",
    backendProfileName: "Team gateway",
    providerLabel: "Codex",
    source: "custom",
  }),
  route("future-a", {
    harnessId: "future-harness",
    harnessLabel: "Future harness",
    backendProfileId: "builtin:future",
    backendProfileName: "Future",
    providerLabel: "Future",
  }),
] satisfies ModelSearchRoute[];

function renderRail(
  items: readonly ModelSourceRailItem[],
  selectedId: string | null = "provider:codex",
): string {
  return renderToStaticMarkup(createElement(ModelSourceRail, {
    items,
    selectedId,
    resultsId: "model-results",
    onFilterChange: () => undefined,
  }));
}

describe("model source rail", () => {
  it("derives useful groups in stable order from real routes", () => {
    const items = deriveModelSourceRailItems(routes, {
      favoriteRouteKeys: ["team-a-1", "removed"],
    });

    expect(items.map(({ label }) => label)).toEqual([
      "Favorites",
      "Codex",
      "Claude",
      "Cursor",
      "Team gateway",
      "Team gateway",
      "Future harness",
    ]);
    expect(items.map(({ routeCount }) => routeCount)).toEqual([
      1, 2, 1, 1, 2, 1, 1,
    ]);
    expect(items[4]?.filter).toEqual({
      kind: "custom",
      harnessId: "claude-agent-sdk",
      backendProfileId: "custom:team-a",
    });
    expect(items[5]?.filter).toEqual({
      kind: "custom",
      harnessId: "codex-app-server",
      backendProfileId: "custom:team-b",
    });
    expect(items[6]?.filter).toEqual({
      kind: "harness",
      harnessId: "future-harness",
    });
  });

  it("hides empty and unresolved groups", () => {
    expect(deriveModelSourceRailItems([], {
      favoriteRouteKeys: ["removed"],
    })).toEqual([]);
    expect(deriveModelSourceRailItems([routes[0]!], {
      favoriteRouteKeys: ["removed"],
    }).map(({ label }) => label)).toEqual(["Codex"]);
  });

  it("never flattens custom routes into their native harness family", () => {
    const claude = filterModelRoutesBySource(routes, {
      kind: "provider",
      providerId: "claude",
    });
    const teamA = filterModelRoutesBySource(routes, {
      kind: "custom",
      harnessId: "claude-agent-sdk",
      backendProfileId: "custom:team-a",
    });

    expect(claude.map(({ key }) => key)).toEqual(["claude-a"]);
    expect(teamA.map(({ key }) => key)).toEqual(["team-a-1", "team-a-2"]);
    expect(teamA[0]).toBe(routes[4]);
  });

  it("filters favorites and all routes without mutating discovery order", () => {
    expect(filterModelRoutesBySource(
      routes,
      { kind: "favorites" },
      ["team-b-1", "codex-a"],
    ).map(({ key }) => key)).toEqual(["codex-a", "team-b-1"]);
    expect(filterModelRoutesBySource(routes, { kind: "all" })).toEqual(routes);
    expect(filterModelRoutesBySource(routes, {
      kind: "harness",
      harnessId: "future-harness",
    }).map(({ key }) => key)).toEqual(["future-a"]);
  });

  it("keeps filter identities stable and collision-safe", () => {
    expect(modelSourceFilterId({ kind: "provider", providerId: "codex" }))
      .toBe("provider:codex");
    expect(modelSourceFilterId({
      kind: "custom",
      harnessId: "claude-agent-sdk",
      backendProfileId: "custom:team/a",
    })).toBe("custom:claude-agent-sdk:custom%3Ateam%2Fa");
  });

  it("activates only plain Enter or Space and routes filter callbacks", () => {
    const filterItem = deriveModelSourceRailItems([routes[0]!])[0]!;
    const onFilterChange = vi.fn();
    const baseEvent = {
      altKey: false,
      ctrlKey: false,
      isComposing: false,
      metaKey: false,
      repeat: false,
      shiftKey: false,
    };

    expect(isModelSourceRailActivationKey({ ...baseEvent, key: "Enter" })).toBe(true);
    expect(isModelSourceRailActivationKey({ ...baseEvent, key: " " })).toBe(true);
    expect(isModelSourceRailActivationKey({
      ...baseEvent,
      key: "Enter",
      ctrlKey: true,
    })).toBe(false);
    expect(activateModelSourceRailItem(filterItem, {
      onFilterChange,
    })).toBe(true);
    expect(onFilterChange).toHaveBeenCalledWith(filterItem.filter, filterItem);
  });

  it("renders an accessible vertical toolbar with a non-color selected marker", () => {
    const items = deriveModelSourceRailItems(routes, {
      favoriteRouteKeys: ["codex-a"],
    });
    const html = renderRail(items, "favorites");

    expect(html).toContain('<nav class="model-source-rail" aria-label="Model sources">');
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('aria-orientation="vertical"');
    expect(html).toContain('aria-controls="model-results"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('class="model-source-rail-item is-selected"');
    expect(html.match(/class="model-source-rail-mark"/gu)).toHaveLength(1);
    expect(html).toContain("--model-source-rail-index:");
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain("<svg");
  });

  it("exposes truthful custom labels, unique profile identity, and recognizable glyphs", () => {
    const items = deriveModelSourceRailItems(routes, {
      favoriteRouteKeys: ["codex-a"],
    });
    const custom = items.find(({ filter }) =>
      filter.kind === "custom"
      && filter.backendProfileId === "custom:team-a")!;

    expect(modelSourceRailItemAccessibleLabel(custom)).toBe(
      "Team gateway, custom backend via Claude, 2 models, profile custom:team-a",
    );

    const html = renderRail(items);
    expect(html).not.toContain("title=");
    expect(html).toContain(
      'aria-label="Team gateway, custom backend via Claude, 2 models, profile custom:team-a"',
    );
    expect(html).toContain(
      'aria-label="Team gateway, custom backend via Codex, 1 model, profile custom:team-b"',
    );
    expect(html).toContain('data-provider-brand="openai"');
    expect(html).toContain('data-provider-brand="anthropic"');
    expect(html).toContain("profile custom:team-a");
    expect(html).toContain("profile custom:team-b");
  });

  it("sizes rail items from the shared control target height", () => {
    const styles = readFileSync(
      new URL("../../src/renderer/src/styles.css", import.meta.url),
      "utf8",
    );
    const block = styles.slice(styles.indexOf("/* Reusable model chooser source rail."));

    expect(block).toContain("var(--ui-control-height)");
  });
});
