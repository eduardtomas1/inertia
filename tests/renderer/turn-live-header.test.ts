import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const header = readFileSync("src/renderer/src/components/response-timeline/TurnLiveHeader.css", "utf8");
const lane = readFileSync("src/renderer/src/components/response-timeline/TurnLane.css", "utf8");
const base = readFileSync("src/renderer/src/styles.css", "utf8");

describe("live turn header", () => {
  it("draws the bottom live line quietly, with tokens only and motion fallbacks", () => {
    expect(header).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu);
    expect(header).not.toMatch(/(?:transition|animation):[^;]*height/u);
    expect(header).toMatch(/\.turn-working-live-line \{[^}]*color: var\(--text-faint\);/u);
    expect(header).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.turn-working-live-line \{\s*animation: none;/u);
    expect(header).toContain("@media (forced-colors: active)");
  });

  it("keeps live commentary muted so the final answer is the only full-ink text", () => {
    expect(base).toMatch(/\.turn-commentary-row \.response-markdown \{\s*color: var\(--text-muted\);/u);
    expect(base).not.toContain(".turn-stop-action");
  });

  it("starts a settled fold on the same line the live header used", () => {
    expect(lane).toMatch(/\.turn-execution-rail\.is-live \{\s*padding: 2px 0 5px;/u);
    expect(lane).toMatch(/\.response-turn:not\(\.is-active\) \.turn-execution-rail\.is-settled\[data-turn-fold\] \{\s*padding-top: 2px;/u);
  });
});
