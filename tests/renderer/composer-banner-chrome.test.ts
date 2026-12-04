import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { declarationsFor, parseCssRules, readRendererCss } from "./css-rules";

const banner = readRendererCss("components/composer/LimitResetBanner.css");
const base = readRendererCss("styles.css");
const dock = readRendererCss("components/composer/ComposerBannerDock.css");
const rules = parseCssRules([base, dock, banner].join("\n"));

describe("composer banner chrome", () => {
  it("gives every banner action the same quiet secondary look", () => {
    const limit = declarationsFor(rules, ".limit-reset-action.secondary-button");
    const maintenance = declarationsFor(rules, ".provider-maintenance-actions > button:not(.icon-button)");
    for (const action of [limit, maintenance]) {
      expect(action.get("border")).toBe("1px solid var(--line)");
      expect(action.get("background")).toBe("transparent");
    }
    expect(limit.get("font-size")).toBe("var(--text-sm)");
    expect(limit.get("min-height")).toBe("calc(var(--control-height-small) - 4px)");
    expect(maintenance.get("font-size")).toBe("var(--text-xs)");
    expect(maintenance.get("min-height")).toBe("24px");
    expect(declarationsFor(rules, '.limit-reset-action.secondary-button:hover:not([aria-disabled="true"])').get("background"))
      .toBe("var(--fill)");
    expect(banner).toContain("transform: scale(0.97)");
  });

  it("keeps maintenance and quota notices off the accent with readable sizes", () => {
    expect(declarationsFor(rules, ".provider-maintenance-notice > svg").get("color")).toBe("var(--text-muted)");
    expect(declarationsFor(rules, ".provider-maintenance-notice").has("border-left")).toBe(false);
    expect(declarationsFor(rules, ".provider-maintenance-notice small").get("font-size")).toBe("inherit");
    const quota = declarationsFor(rules, ".provider-quota-notice");
    expect(quota.get("grid-template-columns")).toBe("16px minmax(0, 1fr) var(--control-height)");
    expect(quota.get("min-height")).toBe("48px");
    expect(declarationsFor(rules, ".provider-quota-notice strong").get("font-weight")).toBe("500");
  });

  it("outlines the banner dock, and every banner in it, with the composer's soft line", () => {
    const shell = declarationsFor(rules, ".composer-banner-dock");
    expect(shell.get("border")).toBe("1px solid var(--line-soft)");
    expect(shell.get("border-bottom")).toBe("0");
    expect(shell.get("margin")).toBe("0 var(--composer-drawer-inset)");
    expect(declarationsFor(rules, ".limit-reset").has("border")).toBe(false);
  });

  it("keeps quota notices in the shared toast stack without a fixed fallback or dead palette selectors", () => {
    const stack = declarationsFor(rules, ".provider-quota-notices");
    expect(stack.get("position")).toBe("relative");
    expect(base).not.toContain(".provider-quota-notices.is-stacked");
    expect(base).not.toMatch(/\.palette-actions/u);
    expect(readFileSync(new URL("../../src/renderer/src/components/CommandPalette.tsx", import.meta.url), "utf8")).toContain('className="palette-footer"');
  });
});
