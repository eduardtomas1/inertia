import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { ProviderId } from "../../src/shared/provider";

function css(path: string): string {
  return readFileSync(`src/renderer/src/${path}`, "utf8").replace(/\r\n?/gu, "\n");
}

function block(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {\n`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf("\n}", start));
}

// Typed as a record so a new provider fails to compile here until it has a colour.
const PROVIDERS: Record<ProviderId, true> = {
  codex: true, claude: true, cursor: true, kimi: true, opencode: true, antigravity: true, grok: true, pi: true,
};

describe("visual CSS contracts", () => {
  it("keeps decorative project marks out of the palette row label rule", () => {
    const styles = css("styles.css");
    expect(styles).toContain('.palette-group button > span:not([aria-hidden="true"]) {');
    expect(styles).not.toMatch(/\n\.palette-group button > span \{/u);
  });

  it("gives every provider its own Daily work series colour", () => {
    const daily = css("components/DailyWorkDialog.css");
    for (const provider of Object.keys(PROVIDERS)) {
      expect(daily, provider).toContain(
        `.daily-work-provider-summary[data-provider="${provider}"] { --daily-work-provider-series: var(--daily-work-series-${provider}); }`,
      );
      expect(daily, provider).toMatch(new RegExp(`--daily-work-series-${provider}: `, "u"));
    }
  });

  it("hides the watcher dock's real elements behind a maximised tools panel", () => {
    const maximize = css("components/WorkspacePanelMaximize.css");
    const dock = readFileSync("src/renderer/src/components/watcher/WatcherDock.tsx", "utf8");
    const handle = readFileSync("src/renderer/src/components/watcher/WatcherDockHandle.tsx", "utf8");
    // Only the dock frame, its handle and its scrim are children of the panes the rules target.
    expect(dock).toContain('"watcher-dock-frame"');
    expect(dock).toContain('className="watcher-dock-scrim"');
    expect(handle).toContain('className="watcher-dock-handle"');
    expect(maximize.match(/\.watcher-dock-frame, \.watcher-dock-handle, \.watcher-dock-scrim/gu)).toHaveLength(2);
    expect(maximize).not.toMatch(/\.watcher-dock(?:-resize-handle)?[,)]/u);
  });

  it("shrinks a thread row's branch first, then its project name, never its status", () => {
    expect(block(css("sidebar-work-index.css"), ".activity-thread-project-meta")).toContain("flex: 0 1 auto;");
    // A weight of 100 still took up to 1.8px from the name, which is enough to add an ellipsis.
    expect(block(css("sidebar-work-index.css"), ".activity-thread-branch-meta")).toContain("flex: 0 100000 auto;");
  });

  it("wraps the sidebar footer instead of pushing buttons past the sidebar", () => {
    const footer = block(css("components/sidebar/workspace-navigation.css"), ".sidebar-footer");
    expect(footer).toContain("flex-wrap: wrap;");
  });
});
