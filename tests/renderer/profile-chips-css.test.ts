import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = readFileSync("src/renderer/src/components/sidebar/profile-chips.css", "utf8").replace(/\r\n?/gu, "\n");

function block(selector: string, source = styles): string {
  const start = source.indexOf(`${selector} {\n`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf("\n}", start));
}

function media(query: string): string {
  const start = styles.indexOf(`@media (${query}) {\n`);
  expect(start, query).toBeGreaterThanOrEqual(0);
  return styles.slice(start, styles.indexOf("\n}\n", start));
}

describe("profile chip styles", () => {
  it("draws the active ring and the status dot without changing the chip's box", () => {
    const chip = block(".profile-chip,\n.profile-avatar");
    expect(chip).toContain("width: 24px;");
    expect(chip).toContain("height: 24px;");
    expect(chip).toContain("flex: 0 0 24px;");
    const base = block(".profile-chip");
    expect(base).toContain("border: 0;");
    expect(base).toContain("box-shadow: inset 0 0 0 2px transparent;");
    const ring = block(".profile-chip.is-active");
    expect(ring.split("\n").slice(1).map((line) => line.trim())).toEqual(["box-shadow: inset 0 0 0 2px var(--profile-ring);"]);
    const dot = block(".profile-chip-dot");
    expect(dot).toContain("position: absolute;");
    expect(dot).toContain("box-shadow: 0 0 0 2px var(--surface);");
    expect(dot).not.toMatch(/transition|animation/u);
  });

  it("cross-fades the ring in 100ms and colours the dot from the status tokens", () => {
    expect(block(".profile-chip")).toContain("box-shadow 100ms var(--ease-fade)");
    for (const [signal, token] of [["approval", "--status-approval"], ["input", "--status-input"], ["failed", "--status-failed"], ["unread", "--accent"]]) {
      expect(styles).toContain(`.profile-chip[data-profile-signal="${signal}"] > .profile-chip-dot { background: var(${token}); }`);
    }
    expect(block(".profile-chip-dot")).toContain("background: var(--status-working);");
  });

  it("scrolls a long run of chips sideways inside the footer and keeps the add button in view", () => {
    const row = block(".sidebar-profile-row");
    expect(row).toContain("min-width: 0;");
    expect(row).toContain("order: -1;");
    expect(row).not.toMatch(/overflow|flex-wrap/u);
    const chips = block(".sidebar-profile-chips");
    expect(chips).toContain("overflow-x: auto;");
    expect(chips).toContain("scrollbar-width: none;");
    expect(chips).toContain("min-width: 0;");
    expect(chips).toContain("flex: 0 1 auto;");
    expect(chips).not.toContain("flex-wrap");
    expect(block(".profile-chip,\n.profile-avatar")).toContain("flex: 0 0 24px;");
  });

  it("leaves room inside the scrolling chips for the focus ring and the status dot", () => {
    const chips = block(".sidebar-profile-chips");
    expect(chips).toContain("margin: -4px;");
    expect(chips).toContain("padding: 4px;");
    expect(chips).toContain("scroll-padding-inline: 20px;");
  });

  it("fades the chips at an edge only while more of them lie beyond it", () => {
    const chips = block(".sidebar-profile-chips");
    expect(chips).toContain("black var(--profile-chips-fade-start)");
    expect(chips).toContain("black calc(100% - var(--profile-chips-fade-end))");
    for (const edge of ["start", "end"]) {
      const property = styles.slice(styles.indexOf(`@property --profile-chips-fade-${edge} {`));
      expect(property.slice(0, property.indexOf("}"))).toContain("initial-value: 0px;");
    }
    const driven = styles.slice(styles.indexOf("@supports (animation-timeline: scroll(self inline)) {"));
    expect(driven.slice(0, driven.indexOf("\n}\n"))).toContain("animation-timeline: scroll(self inline), scroll(self inline);");
    expect(media("forced-colors: active")).toContain("mask-image: none;");
  });

  it("draws the editor's colour swatches from a stylesheet that loads with them", () => {
    const component = readFileSync("src/renderer/src/components/ColorSwatchGroup.tsx", "utf8");
    const swatches = readFileSync("src/renderer/src/components/ColorSwatchGroup.css", "utf8").replace(/\r\n?/gu, "\n");
    expect(component).toContain('import "./ColorSwatchGroup.css";');
    expect(block(".project-swatch-fill", swatches)).toContain("background: var(--project-tint);");
    expect(block(".project-swatches > .project-swatch", swatches)).toContain("--project-tint: var(--project-tint-light);");
    expect(swatches).toContain(':root[data-theme="dark"] .project-swatches > .project-swatch { --project-tint: var(--project-tint-dark); }');
    expect(readFileSync("src/renderer/src/components/ProjectAppearanceControls.css", "utf8")).not.toContain(".project-swatch");
    expect(styles).not.toContain(".project-swatch");
  });

  it("shows the editor's name and project list without caption headings", () => {
    expect(styles).not.toMatch(/\.profile-editor-(?:heading|field|label)\b/u);
    expect(block(".profile-editor-name")).toContain("height: var(--control-height);");
  });

  it("keeps the label pill out of the way of the pointer and times it to the spec", () => {
    const pill = block(".profile-label-pill");
    expect(pill).toContain("pointer-events: none;");
    expect(pill).toContain("height: 38px;");
    expect(pill).toContain("animation: profile-pill-in 200ms var(--ease-out-soft) both;");
    expect(block(".profile-label-pill.is-leaving")).toContain("animation: profile-pill-out 200ms var(--ease-fade) both;");
  });

  it("stops the list taking the pointer while it follows a swipe", () => {
    expect(block(".sidebar[data-profile-swiping] .project-list")).toContain("pointer-events: none;");
  });

  it("drops motion for reduced motion and keeps states visible in forced colours", () => {
    const reduced = media("prefers-reduced-motion: reduce");
    expect(reduced).toContain("transition: none;");
    expect(reduced).toContain(".profile-label-pill.is-leaving");
    expect(reduced).toContain("animation: none;");
    const forced = media("forced-colors: active");
    expect(forced).toContain("border: 2px solid Highlight;");
    expect(forced).toContain("forced-color-adjust: none;");
  });

  it("uses theme tokens for every colour", () => {
    expect(styles).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/iu);
  });
});
