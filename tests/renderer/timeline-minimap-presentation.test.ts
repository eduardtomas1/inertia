import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const css = readFileSync(
  new URL("../../src/renderer/src/styles.css", import.meta.url),
  "utf8",
).replace(/\r\n?/gu, "\n");

describe("timeline minimap presentation", () => {
  it("shows the full-size index persistently and reveals it on hover in tight gutters", () => {
    const track = css.slice(css.indexOf(".timeline-minimap-track {"), css.indexOf("}", css.indexOf(".timeline-minimap-track {")));
    expect(track).not.toMatch(/opacity/u);
    expect(css).toContain('.timeline-minimap[data-persistent="false"]:not(:hover, :focus-within)');
    expect(css).toContain("transition: opacity 150ms, transform 150ms");
    expect(css).not.toMatch(/\.timeline-minimap:is\(:hover, :focus-within\) \.timeline-minimap-track/u);
  });

  it("retains visible keyboard focus in forced colors", () => {
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*?\.timeline-minimap button:focus-visible\s*\{[^}]*outline:\s*1px solid Highlight;/u);
  });

  it("draws the hover preview on the popover base without a kicker, heavy title or slide", () => {
    const preview = css.slice(css.indexOf(".timeline-minimap-preview {"), css.indexOf("}", css.indexOf(".timeline-minimap-preview {")));
    expect(preview).toContain("border-radius: 12px");
    expect(css).not.toContain('content: "Turn " attr(data-turn)');
    expect(css).toMatch(/\.timeline-minimap-preview > strong \{[^}]*font-weight: 500;[^}]*text-overflow: ellipsis;/u);
    expect(css).toMatch(/\.timeline-minimap-preview-summary \{[^}]*-webkit-line-clamp: 3;/u);
    expect(css).toMatch(/@keyframes timeline-minimap-preview-in \{\n  from \{\n    opacity: 0;\n  \}\n\}/u);
    expect(css).toMatch(/\.timeline-minimap button:focus-visible \{\n  outline: 2px solid var\(--focus-ring\);/u);
  });
});
