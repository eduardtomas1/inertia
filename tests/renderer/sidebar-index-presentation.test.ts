import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const groups = readFileSync(new URL("../../src/renderer/src/components/sidebar/work-groups.css", import.meta.url), "utf8")
  .replace(/\r\n?/gu, "\n");
const css = ["styles.css", "sidebar-work-index.css", "components/sidebar/thread-actions.css"]
  .map((fileName) => readFileSync(
    new URL(`../../src/renderer/src/${fileName}`, import.meta.url),
    "utf8",
  ))
  .join("\n")
  .replace(/\r\n?/gu, "\n");

describe("sidebar index presentation contracts", () => {
  it("keeps a visible keyboard focus outline on Work rows", () => {
    expect(css).toMatch(/^:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus-ring\)/mu);
    expect(css).toMatch(/^:is\([^{]*\.activity-thread-select,[^{]*\):focus-visible\s*\{\s*outline-offset:\s*-2px;/mu);
    expect(css).not.toMatch(/\.activity-thread-select:focus-visible\s*\{[^}]*outline:\s*(?:0|none)/su);
  });

  it("lifts faint metadata to muted text on selected fills, where faint text falls below 4.5:1", () => {
    expect(css).toContain(".activity-thread.is-active :is(.activity-thread-time, .activity-thread-branch, .activity-thread-provider) {\n  color: var(--text-muted);\n}");
    expect(css).toContain(".workspace-panel-tab:is(.is-active, .is-dragging) .workspace-panel-badge {\n  color: var(--text-muted);\n}");
  });

  it("starts the project badge under the title and tints only the group that holds the open chat", () => {
    expect(css).toContain("  padding-left: calc(var(--thread-mark-slot) + 6px);\n");
    expect(groups).toMatch(/\.work-group-toggle \{[^}]*color: var\(--text\);/u);
    expect(groups).toContain(".work-group-heading.is-active :is(.work-group-tree, .work-group-name) {\n  color: color-mix(in srgb, var(--accent) 80%, var(--text));\n}");
    expect(groups).toContain("--work-group-rail-color: color-mix(in srgb, var(--text) 16%, var(--surface));");
    expect(groups).toContain(".work-group-member.is-active-group {\n  --work-group-rail-color: color-mix(in srgb, var(--accent) 45%, var(--surface));\n}");
  });

  it("keeps the inline action hit target stable during press feedback and out of the way of a drag", () => {
    expect(css).not.toContain(".activity-thread-menu-button");
    expect(css).not.toContain(".activity-thread-trailing");
    expect(css).not.toContain(".activity-thread-projectline");
    expect(css).toMatch(/\.thread-inline-actions\s*\{[^}]*position:\s*absolute;[^}]*right:\s*26px;[^}]*bottom:\s*1px;/su);
    expect(css).toMatch(/\.activity-thread\.has-thread-inline-actions:is\(:hover, :has\(:focus-visible\), \.has-open-menu\) \.activity-thread-context \{[^}]*mask-image: linear-gradient\(to right, black calc\(100% - var\(--thread-actions-width\) - 12px\), transparent calc\(100% - var\(--thread-actions-width\)\)\);/u);
    expect(css).not.toMatch(/\.activity-thread-context \{[^}]*padding-right:/u);
    expect(css).toMatch(/\.thread-inline-actions \.icon-button\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;/su);
    expect(css).toMatch(/\.thread-inline-settle\s*\{[^}]*height:\s*24px;[^}]*font-weight:\s*500;/su);
    expect(css).not.toMatch(/\.thread-inline-actions[^{}]*\{[^}]*transform:/su);
    expect(css).toContain(".sidebar.is-chat-dragging .activity-thread-stream {\n  pointer-events: none;\n}");
    expect(css).toContain(".sidebar.is-chat-dragging .thread-inline-actions {\n  display: none;\n}");
  });

  it("stops decorative motion for reduced motion and hidden documents", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.work-status-mark \.agent-pixel-loader\[data-animated="true"\] > span\s*\{[^}]*animation:\s*none;/u);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.work-status-mark\[data-work-arrival\] > \.work-status-dot\s*\{[^}]*animation:\s*none;/u);
    expect(css).toMatch(/\.app-shell\[data-document-visible="false"\] \.agent-pixel-loader > span\s*\{[^}]*animation-play-state:\s*paused;/u);
    expect(css).not.toContain(".activity-thread-state-mark");
    expect(css).not.toContain(".activity-thread-status-label");
    expect(css).not.toContain("will-change:");
  });

  it("loops only the Working glyph and lets every other dot arrive once", () => {
    const orbitRule = css.match(
      /\.agent-pixel-loader\[data-animated="true"\]\[data-rhythm="orbit"\] > span\s*\{([^}]*)\}/u,
    )?.[1] ?? "";
    const arrivalRule = css.match(
      /\.work-status-mark\[data-work-arrival\] > \.work-status-dot\s*\{([^}]*)\}/u,
    )?.[1] ?? "";

    expect(orbitRule).toContain("animation-duration: 950ms");
    // The shorthand would reset animation-play-state and beat the hidden-document pause.
    expect(orbitRule).not.toMatch(/(^|[\s;])animation:/u);
    expect(arrivalRule).toContain("work-status-arrival var(--dur-slow)");
    expect(arrivalRule).not.toContain("infinite");
  });

  it("exposes selected, focus, and status boundaries in forced colors", () => {
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*?\.activity-thread\.is-active[\s\S]*?border-color:\s*Highlight;/u);
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*?\.activity-thread\.is-active :is\(\s*\.activity-thread-select,[\s\S]*?\.work-status-mark\s*\) \{\s*color:\s*HighlightText;/u);
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*?\.activity-thread-select:focus-visible[\s\S]*?outline-color:\s*Highlight;/u);
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*?\.work-status-mark \.agent-pixel-loader > span\s*\{[^}]*background:\s*CanvasText;/u);
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*?\.work-status-dot,\s*\.work-status-mark \.agent-pixel-loader > span\s*\{\s*forced-color-adjust:\s*none;/u);
  });

  it("keeps colour for the dots that need you and lets quiet rows recede", () => {
    for (const [status, token] of [
      ["approval", "status-approval"],
      ["input", "status-input"],
      ["failed", "status-failed"],
      ["limited", "warning"],
      ["unread", "text"],
      ["working", "status-working"],
    ]) {
      expect(css).toContain(`.work-status-mark[data-work-status="${status}"] { color: var(--${token}); }`);
    }
    expect(css).toMatch(/\.work-status-dot \{[^}]*width: 8px;[^}]*height: 8px;[^}]*border-radius: 50%;[^}]*background: currentcolor;/u);
    expect(css).toMatch(/\.work-status-mark\[data-work-status="waiting"\] > \.work-status-dot \{[^}]*border: 1\.5px solid currentcolor;[^}]*background: transparent;/u);
    expect(css).toMatch(/\.activity-thread-title \{[^}]*color: var\(--text\);[^}]*font-weight: 500;/u);
    expect(css).toContain(".activity-thread.is-receded .activity-thread-title {\n  color: color-mix(in srgb, var(--text) 75%, transparent);\n  font-weight: 400;\n}");
    expect(css).toContain(".activity-thread.is-receded:is(:hover, :has(:focus-visible), .has-open-menu) .activity-thread-title {\n  color: var(--text);\n}");
    expect(css).not.toContain(".thread-unread-mark");
    expect(css).not.toMatch(/\.activity-thread\.status-[a-z]+ /u);
  });

  it("marks the selected row with the shared sidebar row ladder and an inset ring that stays inside the clipped list", () => {
    expect(css).toContain(".activity-thread.is-active {\n  background: var(--sidebar-row-active);\n  box-shadow: var(--sidebar-row-ring);\n}");
    expect(css).toContain(".activity-thread:hover {\n  background: var(--sidebar-row-hover);\n}");
    expect(css).toContain("--sidebar-row-ring: inset 0 0 0 1px color-mix(in srgb, var(--line) 70%, transparent);");
    expect(css).toMatch(/:root\[data-theme="dark"\] \{[^}]*--sidebar-row-active: color-mix\(in srgb, var\(--text\) 11%, transparent\);[^}]*--sidebar-row-ring: none;/u);
    expect(css).not.toContain(':root[data-theme="dark"] .activity-thread.is-active');
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*?\.activity-thread\.is-active \{[^}]*background: Highlight;[^}]*box-shadow: none;/u);
  });

  it("tells selected chats from the open chat, with and without system colours", () => {
    expect(css).toMatch(/:root \{[^}]*--sidebar-row-selected: color-mix\(in srgb, var\(--text\) 7%, var\(--surface\)\);/u);
    expect(css).toMatch(/\.activity-thread\.is-active\.is-selected \{\s*background: linear-gradient\(var\(--sidebar-row-selected\) 0 0\), var\(--sidebar-row-active\);/u);
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*?\.activity-thread\.is-selected \{[^}]*outline: 1px solid Highlight;/u);
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*?\.activity-thread\.is-active\.is-selected \{\s*outline-color: HighlightText;/u);
  });
});

