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

  it("scrolls a long row sideways inside the footer instead of widening it", () => {
    const row = block(".sidebar-profile-row");
    expect(row).toContain("overflow-x: auto;");
    expect(row).toContain("scrollbar-width: none;");
    expect(row).toContain("min-width: 0;");
    expect(row).toContain("order: -1;");
    expect(row).not.toContain("flex-wrap");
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
