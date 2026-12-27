import { describe, expect, it } from "vitest";

import { declarationsFor, parseCssRules, readRendererCss } from "./css-rules";

const source = readRendererCss(
  "styles.css",
  "components/composer/ComposerSurface.css",
  "components/composer/ComposerSkillsMenu.css",
  "components/composer/ComposerCommandMenu.css",
  "components/composer/SendButton.css",
  "components/composer/ComposerSendActions.css",
);
const rules = parseCssRules(source);

describe("composer context rows", () => {
  it("draws selection and preview context as plain rows without stripes, dashes or accent text", () => {
    for (const selector of [".composer-context", ".composer-preview-context"]) {
      const row = declarationsFor(rules, selector);
      expect(row.get("border"), selector).toBe("0");
      expect(row.get("color"), selector).toBe("var(--text-muted)");
      expect(row.get("background"), selector).toBe("transparent");
      expect(row.has("border-left"), selector).toBe(false);
    }
    expect(source).not.toMatch(/\.composer-(?:preview-)?context[^{}]*\{[^}]*(?:dashed|--accent-strong)/u);
    expect(declarationsFor(rules, ".composer-preview-context-toggle:hover").get("background")).toBe("var(--fill)");
  });

  it("shows route readiness as status text, not a badge, and leaves attachment progress to the status surface", () => {
    const status = declarationsFor(rules, ".route-readiness-badge");
    expect(status.has("border")).toBe(false);
    expect(status.has("background")).toBe(false);
    expect(status.get("font-weight")).toBe("500");
    expect(source).not.toContain(".provider-status");
  });

  it("keeps the sending glyph still under the turning field and drops icon tiles", () => {
    expect(source).not.toContain("composer-status-dots");
    expect(source).not.toContain("composer-compact-notice");
    const sending = ':is(.composer-shell .composer-input-actions, .status-panel-actions) .send-button[data-motion-state="sending"]';
    expect(declarationsFor(rules, `${sending} .composer-send-motion-icon`).get("animation")).toBe("none");
    expect(declarationsFor(rules, `${sending}::before`).get("animation")).toBe("send-momentum 1600ms linear infinite");
    expect(source).not.toContain("send-button-loading");
  });

  it("leaves the float shadow to the composer surface, not its toolbar rows", () => {
    for (const selector of [".composer-toolbar", ".composer-primary-rail"]) {
      expect(declarationsFor(rules, selector).has("box-shadow"), selector).toBe(false);
    }
  });

  it("selects menu rows with the strong fill and keyboard-active rows the same way", () => {
    expect(declarationsFor(rules, '.composer-popover button[aria-checked="true"]').get("background"))
      .toBe("var(--fill-strong)");
    expect(source).not.toContain(".option-check");
    expect(source).toMatch(/\)\[data-active="true"\]:not\(:disabled, \[aria-disabled="true"\]\) \{\n  background: var\(--fill-strong\);/u);
    const layer = declarationsFor(rules, ".composer-more-layer");
    expect(layer.get("bottom")).toBe("calc(100% + var(--popover-offset))");
    expect(declarationsFor(rules, ".composer-more-drilldown-header").get("border-bottom")).toBe("1px solid var(--line-soft)");
  });

  it("opens the slash menu on the popover base: 4px offset and padding, label-free groups", () => {
    expect(declarationsFor(rules, ".composer-command-layer").get("bottom")).toBe("calc(100% + var(--popover-offset))");
    expect(declarationsFor(rules, ".composer-command-menu").has("padding")).toBe(false);
    expect(declarationsFor(rules, ".composer-command-list").get("padding")).toBe("0");
    expect(declarationsFor(rules, ".composer-command-separator").get("margin")).toBe("4px -4px");
    expect(source).not.toContain("composer-command-group-label");
  });

  it("highlights the keyboard-active skill with the strong fill and keeps skill names off the accent", () => {
    expect(declarationsFor(rules, '.composer-skills-list button[aria-selected="true"]').get("background"))
      .toBe("var(--fill-strong)");
    expect(declarationsFor(rules, ".composer-skills-list code").get("color")).toBe("var(--text)");
    expect(source).not.toMatch(/\.composer-skills[^{}]*\{[^}]*--accent-strong/u);
  });
});
