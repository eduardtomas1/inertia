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

  it("gives up a thread row's Watcher word, then its title, on the first line and its branch, then its context, on the second, never the dot, the age or the project mark", () => {
    const index = css("sidebar-work-index.css");
    const row = block(index, ".activity-thread-select");
    expect(row).toContain("overflow: hidden;");
    expect(row).toContain("min-width: 0;");
    expect(block(index, ".activity-thread-topline,\n.activity-thread-meta,\n.activity-thread-context")).toContain("min-width: 0;");

    expect(block(index, ".activity-thread-dot,\n.activity-thread-mark")).toContain("flex: 0 0 var(--thread-mark-slot);");
    expect(block(index, ".activity-thread-time")).toContain("flex: 0 0 auto;");
    expect(block(
      index,
      ".activity-thread-topline > :is(.conversation-pin, .conversation-detached-mark, .conversation-split-mark),\n.activity-thread-provider",
    )).toContain("flex: 0 0 auto;");
    const watcher = block(index, ".thread-watcher-mark");
    for (const rule of ["min-width: 0;", "flex: 0 100000 auto;", "overflow: hidden;", "text-overflow: ellipsis;", "white-space: nowrap;"]) {
      expect(watcher, rule).toContain(rule);
    }
    expect(block(css("components/sidebar/SidebarSubagentBadge.css"), ".sidebar-subagent-badge")).toContain("flex: 0 0 auto;");

    const title = block(index, ".activity-thread-title");
    for (const rule of ["min-width: 20px;", "flex: 1 1 64px;", "overflow: hidden;", "white-space: nowrap;"]) {
      expect(title, rule).toContain(rule);
    }
    const context = block(index, ".activity-thread-context-text");
    for (const rule of ["min-width: 0;", "flex: 0 1 auto;", "overflow: hidden;", "text-overflow: ellipsis;", "white-space: nowrap;"]) {
      expect(context, rule).toContain(rule);
    }
    const branch = block(index, ".activity-thread-branch");
    for (const rule of ["min-width: 0;", "flex: 0 100000 auto;", "overflow: hidden;"]) {
      expect(branch, rule).toContain(rule);
    }
    expect(block(index, ".activity-thread-branch > span")).toContain("text-overflow: ellipsis;");
    expect(index).not.toMatch(/\.activity-thread-(?:context-text|branch|title)[^{]*\{[^}]*flex-shrink: 0/u);
  });

  it("keeps a dialog's own heading and button rules off the real components in its demonstrations", () => {
    const tour = css("components/whats-new/WhatsNew.css");
    const guide = css("components/welcome-guide/WelcomeGuide.css");
    expect(block(tour, ".whats-new h2:not(:where(.vg-stage *))")).toContain("font-size: var(--text-xl);");
    expect(block(tour, ".whats-new button:not(:where(.vg-stage *))")).toContain("font: inherit;");
    expect(block(guide, ".welcome-guide h2:not(:where(.welcome-demo *))")).toContain("font-size: var(--text-xl);");
    expect(block(guide, ".welcome-guide button:not(:where(.welcome-demo *))")).toContain("font: inherit;");
    for (const sheet of [tour, guide]) {
      expect(sheet).not.toMatch(/^\.(?:whats-new|welcome-guide) (?:h[1-6]|button|svg|span|div) \{/mu);
    }
  });

  it("shortens a long chat title in a tour action instead of running the text under the picture", () => {
    const tour = css("components/whats-new/WhatsNew.css");
    expect(block(tour, ".whats-new-copy")).toContain("grid-template-columns: minmax(0, 1fr);");
    expect(block(tour, ".whats-new-action")).toContain("max-width: 100%;");
    expect(block(tour, ".whats-new-action > span")).toContain("text-overflow: ellipsis;");
  });

  it("wraps the sidebar footer instead of pushing buttons past the sidebar", () => {
    const footer = block(css("components/sidebar/workspace-navigation.css"), ".sidebar-footer");
    expect(footer).toContain("flex-wrap: wrap;");
  });
});
