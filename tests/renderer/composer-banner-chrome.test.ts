import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { declarationsFor, parseCssRules, readRendererCss } from "./css-rules";

const status = readRendererCss("components/status-surface/StatusSurface.css");
const base = readRendererCss("styles.css");
const dock = readRendererCss("components/composer/ComposerBannerDock.css");
const rules = parseCssRules([base, dock, status].join("\n"));

describe("composer banner chrome", () => {
  it("gives every status action one look: a neutral fill, an ink primary and a quiet text action", () => {
    const action = declarationsFor(rules, ".status-action");
    expect(action.get("border")).toBe("0");
    expect(action.get("color")).toBe("var(--text-muted)");
    expect(action.get("background")).toBe("var(--fill-strong)");
    expect(action.get("height")).toBe("calc(var(--status-row-height) - 6px)");
    expect(action.has("font-size")).toBe(false);
    const primary = declarationsFor(rules, '.status-action[data-emphasis="primary"]');
    expect([primary.get("color"), primary.get("background")]).toEqual(["var(--ink-fill-text)", "var(--ink-fill)"]);
    expect(declarationsFor(rules, '.status-action[data-emphasis="primary"]:hover:not(:disabled, [aria-disabled="true"])').get("background"))
      .toBe("var(--ink-fill-hover)");
    expect(declarationsFor(rules, '.status-action[data-emphasis="quiet"]').get("background")).toBe("transparent");
    expect(declarationsFor(rules, '.status-action:is(:disabled, [aria-disabled="true"])').get("opacity")).toBe("var(--disabled-opacity)");
    expect(status).not.toMatch(/var\(--accent/u);
    const maintenance = declarationsFor(rules, ".provider-maintenance-actions > button:not(.icon-button)");
    expect(maintenance.get("border")).toBe("1px solid var(--line)");
    expect(maintenance.get("background")).toBe("transparent");
    expect(maintenance.get("font-size")).toBe("var(--text-xs)");
    expect(maintenance.get("min-height")).toBe("24px");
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

  it("outlines the goal dock with the composer's soft line and keeps every notice out of it", () => {
    const shell = declarationsFor(rules, ".composer-banner-dock");
    expect(shell.get("border")).toBe("1px solid var(--line-soft)");
    expect(shell.get("border-bottom")).toBe("0");
    expect(shell.get("margin")).toBe("0 var(--composer-drawer-inset)");
    expect(dock).not.toMatch(/pending-input-notice|limit-reset|composer-banner-slot|is-detached/u);
    expect(base).not.toMatch(/\.pending-input-notice|\.limit-reset|\.composer-limit-warning|\.composer-route-control-error/u);
  });

  it("keeps quota notices in the shared toast stack without a fixed fallback or dead palette selectors", () => {
    const stack = declarationsFor(rules, ".provider-quota-notices");
    expect(stack.get("position")).toBe("relative");
    expect(base).not.toContain(".provider-quota-notices.is-stacked");
    expect(base).not.toMatch(/\.palette-actions/u);
    expect(readFileSync(new URL("../../src/renderer/src/components/CommandPalette.tsx", import.meta.url), "utf8")).toContain('className="palette-footer"');
  });
});
