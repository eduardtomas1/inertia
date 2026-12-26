import { Window } from "happy-dom";
import { afterAll, describe, expect, it } from "vitest";

import { createCascade } from "./css-cascade";
import { declarationsFor, parseCssRules, readRendererCss } from "./css-rules";

const SUPPORTS = "@supports (backdrop-filter: blur(1px))";
const REDUCED = "@media (prefers-reduced-motion: reduce)";
const OPT_OUT = "@media (prefers-reduced-transparency: reduce), (forced-colors: active)";
const NARROW_SEND = "@container (max-width: 420px)";
const FORCED = "@media (forced-colors: active)";
const styles = readRendererCss("styles.css");
const surface = readRendererCss("components/composer/ComposerSurface.css");
const footer = readRendererCss("components/composer/ComposerFooter.css");
const sendActions = readRendererCss("components/composer/ComposerSendActions.css");
const queueStyles = readRendererCss("components/composer/RuntimeComposerQueuedActions.css");
const tasks = readRendererCss("components/TasksView.css");
const all = [styles, surface, footer, sendActions, queueStyles, tasks].join("\n");
const rules = parseCssRules(all);
const surfaceRules = parseCssRules(surface);
const footerRules = parseCssRules(footer);
const CHIP = ".composer-shell .composer-chip";
const SEND = ".composer-shell .composer-input-actions .send-button";

function whereList(context: string): string[] {
  const rule = rules.find(({ context: ruleContext, selectors }) =>
    ruleContext === context && selectors.length === 1 && selectors[0]!.startsWith(":where("));
  expect(rule, `${context} :where() rule`).toBeDefined();
  return rule!.selectors[0]!.slice(":where(".length, -1).split(",").map((entry) => entry.trim());
}

function keyframeProperties(): Map<string, Set<string>> {
  const frames = new Map<string, Set<string>>();
  const source = all.replace(/\/\*[\s\S]*?\*\//gu, "");
  for (const match of source.matchAll(/@keyframes (?<name>[\w-]+) \{/gu)) {
    let depth = 1;
    let index = match.index + match[0].length;
    for (; index < source.length && depth > 0; index += 1) {
      if (source[index] === "{") depth += 1;
      if (source[index] === "}") depth -= 1;
    }
    const body = source.slice(match.index + match[0].length, index);
    frames.set(match.groups!.name!, new Set([...body.matchAll(/(?<property>[\w-]+)\s*:/gu)].map(({ groups }) => groups!.property!)));
  }
  return frames;
}

function subject(selector: string): string {
  return selector.split(/\s*[\s>+~]\s*(?![^(]*\))/u).at(-1) ?? selector;
}

describe("glass floating layers", () => {
  it("paints the composer surface and its queue solid, with no glass and no backdrop blur", () => {
    const selector = ".composer-shell .composer > .composer-surface";
    const solid = declarationsFor(rules, selector);
    expect([solid.get("background"), solid.get("box-shadow"), solid.get("border-radius")])
      .toEqual(["var(--surface-raised)", "var(--composer-shadow)", "var(--composer-radius)"]);
    expect(declarationsFor(rules, ".composer-queue").get("background")).toBe("var(--surface-raised)");
    for (const layer of [selector, ".composer-queue", ".composer-shell .composer", ".composer"]) {
      for (const rule of rules.filter(({ selectors }) => selectors.includes(layer))) {
        expect(rule.declarations.has("backdrop-filter"), `${rule.context} ${layer}`).toBe(false);
        expect(rule.declarations.get("background") ?? "", `${rule.context} ${layer}`).not.toContain("--glass");
      }
    }
    expect(surface).not.toMatch(/--glass|backdrop-filter/u);
    expect(sendActions).not.toMatch(/--glass|backdrop-filter/u);
    expect(queueStyles).not.toMatch(/--glass|backdrop-filter/u);
  });

  it("puts the palette, dialogs, menus, popovers and toasts on glass and keeps tooltips, the composer, the model chooser and the thread menus solid", () => {
    const list = whereList(SUPPORTS);
    for (const layer of [
      ".command-palette",
      ".dialog-shell",
      ".provider-auth-dialog",
      ".composer-popover",
      ".composer-command-menu",
      ".composer-suggestion-menu",
      ".header-popover",
      ".project-menu",
      ".usage-popover",
      ".error-toast",
      ".database-recovery-notice",
      ".provider-quota-notice",
    ]) expect(list, layer).toContain(layer);
    for (const solid of [".tooltip", ".model-chooser-palette", ".composer", ".composer-surface", ".composer-queue", ".conversation-menu", ".thread-submenu"]) {
      expect(list).not.toContain(solid);
    }
    const glass = rules.find(({ context, selectors }) => context === SUPPORTS && selectors[0]!.startsWith(":where("))!.declarations;
    expect(glass.get("background")).toBe("var(--glass-surface)");
    expect(glass.get("backdrop-filter")).toBe("var(--glass-filter)");
    expect(glass.get("border")).toBe("var(--glass-edge)");
    expect([glass.get("--fill"), glass.get("--fill-strong")]).toEqual(["var(--fill-raised)", "var(--fill-strong-raised)"]);
    const toastFills = declarationsFor(rules, ".tasks-toast", SUPPORTS);
    expect([toastFills.get("--fill"), toastFills.get("--fill-strong")]).toEqual(["var(--fill-raised)", "var(--fill-strong-raised)"]);
    expect(declarationsFor(rules, ".tooltip").get("background")).toBe("var(--surface-raised)");
    expect([...styles.matchAll(/^\s+(?<declaration>(?:-webkit-)?backdrop-filter: [^;{]+;)/gmu)].map((match) => match.groups!.declaration))
      .toEqual(["-webkit-backdrop-filter: blur(6px);", "backdrop-filter: blur(6px);", "backdrop-filter: var(--glass-filter);", "backdrop-filter: none;", "backdrop-filter: blur(4px);", "backdrop-filter: none;"]);
    const toastGlass = declarationsFor(rules, ".tasks-toast", SUPPORTS);
    expect([toastGlass.get("background"), toastGlass.get("backdrop-filter")]).toEqual(["var(--glass-surface)", "var(--glass-filter)"]);
    expect(declarationsFor(rules, ".tasks-toast").get("background")).toBe("var(--surface-raised)");
  });

  it("returns every glass layer to the solid raised surface for reduced transparency and forced colours", () => {
    expect(whereList(OPT_OUT)).toEqual(whereList(SUPPORTS));
    const optOut = rules.find(({ context, selectors }) => context === OPT_OUT && selectors[0]!.startsWith(":where("))!.declarations;
    expect([optOut.get("background"), optOut.get("backdrop-filter")]).toEqual(["var(--surface-raised)", "none"]);
    const toast = declarationsFor(rules, ".tasks-toast", OPT_OUT);
    expect([toast.get("background"), toast.get("backdrop-filter")]).toEqual(["var(--surface-raised)", "none"]);
    for (const [source, glassAt] of [[styles, `${SUPPORTS} {\n  :where(`], [tasks, `${SUPPORTS} {\n  .tasks-toast {`]] as const) {
      expect(source.indexOf(`${OPT_OUT} {`), glassAt).toBeGreaterThan(source.indexOf(glassAt));
      expect(source.indexOf(glassAt)).toBeGreaterThan(0);
    }
  });

  it("declares the glass after the solid surface rules it overrides", () => {
    const glass = styles.indexOf(`${SUPPORTS} {\n  :where(`);
    expect(glass).toBeGreaterThan(0);
    for (const base of [
      ":where(\n  .command-palette,\n  .dialog-shell,",
      ":where(.database-recovery-notice, .error-toast, .provider-quota-notice) {",
      ":where(\n  .composer-command-menu,\n  .composer-popover,",
    ]) {
      expect(styles.indexOf(base), base).toBeGreaterThan(0);
      expect(glass, base).toBeGreaterThan(styles.indexOf(base));
    }
  });

  it("fades the dialog and palette scrims by colour so the glass above them keeps blurring the window", () => {
    const frames = keyframeProperties();
    expect(frames.get("dialog-scrim-in")).toEqual(new Set(["background-color"]));
    expect(frames.get("dialog-scrim-out")).toEqual(new Set(["background-color"]));
    const scrimAnimations = rules.flatMap(({ context, selectors, declarations }) =>
      selectors.filter((selector) => /\.(?:dialog|palette)-backdrop$/u.test(selector) && declarations.has("animation"))
        .map((selector) => [context, selector, declarations.get("animation")!] as const));
    expect(scrimAnimations).toEqual([
      ["@media (prefers-reduced-motion: no-preference)", ".dialog-backdrop", "dialog-scrim-in var(--dur) var(--ease-fade) backwards"],
      ["@media (prefers-reduced-motion: no-preference)", ".dialog-presence.is-closing > .dialog-backdrop", "dialog-scrim-out var(--dur-fast) var(--ease-fade) both"],
      ["", ".palette-backdrop", "dialog-scrim-in var(--dur) var(--ease-fade) both"],
    ]);
  });

  it("never animates the opacity of an element that holds a glass layer", () => {
    const frames = keyframeProperties();
    const hosts = [
      "composer",
      "composer-more-layer",
      "composer-shell",
      "dialog-backdrop",
      "dialog-presence",
      "palette-backdrop",
      "popover-anchor",
      "provider-quota-notices",
      "tasks-toast-region",
    ];
    const checked: string[] = [];
    for (const { selectors, declarations } of rules) {
      const animation = declarations.get("animation") ?? declarations.get("animation-name");
      if (!animation) continue;
      for (const selector of selectors) {
        if (selector.includes("::")) continue;
        const target = subject(selector);
        if (!hosts.some((host) => new RegExp(String.raw`\.${host}(?![\w-])`, "u").test(target))) continue;
        const names = animation.split(/[\s,]+/u).filter((part) => frames.has(part));
        for (const name of names) {
          checked.push(name);
          expect(frames.get(name)!.has("opacity"), `${selector} runs ${name}`).toBe(false);
        }
      }
    }
    expect(checked).toEqual(expect.arrayContaining(["dialog-scrim-in", "dialog-scrim-out"]));
  });

  it("builds glass from existing colour tokens so generated and custom themes need no new colours", () => {
    expect(styles).toMatch(/--glass-surface: color-mix\(in oklab, var\(--surface-raised\) 88%, transparent\);/u);
    expect(styles).toMatch(/:root\[data-theme="dark"\] \{[^}]*--glass-surface: color-mix\(in oklab, var\(--surface-raised\) 92%, transparent\);/u);
    const values = [...styles.matchAll(/--glass-[\w-]+: (?<value>[^;]+);/gu)].map((match) => match.groups!.value!);
    expect(values.length).toBeGreaterThanOrEqual(8);
    for (const value of values) {
      expect(value).not.toMatch(/#[\da-f]{3,8}\b|rgb\(|hsl\(|oklch\(/iu);
    }
  });
});

describe("composer control chips", () => {
  const chipWindow = new Window();
  afterAll(async () => {
    await chipWindow.happyDOM.close();
  });
  const cascadedValue = createCascade([styles, surface, footer, sendActions].join("\n"));

  it("draws every chip 2px apart as a quiet label in the muted colour, with 14px icons and no chevron", () => {
    expect(surface).not.toMatch(/content: "·"/u);
    for (const group of [".composer-shell .composer-options", ".composer-shell .composer-setting-family", ".composer-shell .composer-checkout-context"]) {
      expect(declarationsFor(surfaceRules, group).get("gap"), group).toBe("2px");
    }
    expect(declarationsFor(surfaceRules, `.composer-shell .composer-chip[data-attention="true"]`).get("color"))
      .toBe("var(--warning)");
    const chip = declarationsFor(surfaceRules, CHIP);
    expect([
      chip.get("height"),
      chip.get("border-radius"),
      chip.get("background"),
      chip.get("color"),
      chip.get("font-size"),
      chip.get("font-weight"),
      chip.get("gap"),
      chip.get("padding"),
    ]).toEqual(["var(--composer-footer-height)", "var(--radius-xs)", "transparent", "var(--text-muted)", "var(--text-sm)", "400", "4px", "0 var(--composer-chip-inset)"]);
    expect(declarationsFor(footerRules, ".composer-shell .composer-toolbar").get("--composer-chip-inset")).toBe("6px");
    expect(declarationsFor(surfaceRules, `.composer-shell button.composer-chip:not(:disabled, [aria-expanded="true"]):hover`).get("background"))
      .toBe("var(--fill)");
    expect(declarationsFor(surfaceRules, `.composer-shell button.composer-chip[aria-expanded="true"]`).get("background"))
      .toBe("var(--fill-strong)");
    for (const selector of [
      ".composer-shell .composer-chip .composer-setting-icon",
      ".composer-shell .selected-model-chip-glyph > :is(.provider-brand-icon, svg)",
    ]) {
      const icon = declarationsFor(surfaceRules, selector);
      expect([icon.get("width"), icon.get("height"), icon.get("color")], selector).toEqual(["14px", "14px", "currentcolor"]);
    }
    expect(all).not.toContain("composer-setting-chevron");
    expect(declarationsFor(surfaceRules, ".composer-shell .selected-model-chip-chevron").get("display")).toBe("none");
    expect(declarationsFor(surfaceRules, ".composer-shell .selected-model-chip-label").get("font-weight")).toBe("400");
    expect(declarationsFor(surfaceRules, `.composer-shell button.composer-chip:not(:disabled, [aria-haspopup]):active`).get("scale")).toBe("0.97");
    const model = declarationsFor(surfaceRules, ".composer-shell .selected-model-chip");
    expect([model.get("height"), model.get("color"), model.get("background"), model.get("border-color"), model.get("padding")])
      .toEqual(["var(--composer-footer-height)", "var(--text-muted)", "transparent", "transparent", "0 var(--composer-chip-inset)"]);
    expect(declarationsFor(surfaceRules, `.composer-shell .selected-model-chip:not(:disabled, [aria-expanded="true"]):hover`).get("background"))
      .toBe("var(--fill)");
    expect(declarationsFor(surfaceRules, `.composer-shell .selected-model-chip[aria-expanded="true"]`).get("background"))
      .toBe("var(--fill-strong)");
    for (const rule of footerRules) {
      expect(rule.selectors.join(), "the footer row lays chips out and never repaints them").not.toMatch(/composer-chip|selected-model-chip/u);
    }
  });

  it("keeps an open chip on the strong fill while the pointer rests on it", () => {
    const { document } = chipWindow;
    document.body.innerHTML = [
      '<div class="composer-shell"><div class="composer-toolbar"><div class="composer-checkout-context">',
      '<button type="button" class="composer-checkout-branch checkout-branch-button composer-chip" aria-expanded="false"></button>',
      '</div><div class="composer-setting-family">',
      '<button type="button" class="composer-pill composer-setting-trigger composer-chip" aria-expanded="false"></button>',
      '<button type="button" class="composer-pill composer-setting-trigger composer-chip" aria-expanded="false" disabled></button>',
      "</div></div></div>",
    ].join("");
    const [branch, chip, disabled] = [...document.querySelectorAll("button")];
    const paint = (element: typeof chip, hover: boolean) => [
      cascadedValue(element!, ["background", "background-color"], hover),
      cascadedValue(element!, ["color"], hover),
    ];
    for (const control of [chip, branch]) {
      expect(paint(control, false)).toEqual(["transparent", "var(--text-muted)"]);
      expect(paint(control, true)).toEqual(["var(--fill)", "var(--text)"]);
      control!.setAttribute("aria-expanded", "true");
      expect(paint(control, false)).toEqual(["var(--fill-strong)", "var(--text)"]);
      expect(paint(control, true)).toEqual(["var(--fill-strong)", "var(--text)"]);
    }
    expect(paint(disabled, true)).toEqual(["transparent", "var(--text-faint)"]);
  });

  it("lays the composer out as an input row and a footer row on the composer scale tokens", () => {
    const entry = declarationsFor(surfaceRules, ".composer-shell .composer-entry");
    expect([entry.get("display"), entry.get("grid-template-columns"), entry.get("align-items"), entry.get("padding")])
      .toEqual(["grid", "auto minmax(0, 1fr) auto", "end", "var(--composer-entry-padding)"]);
    const zone = declarationsFor(surfaceRules, ".composer-shell .composer-input-zone");
    expect(entry.get("--composer-entry-slot")).toBe("calc(var(--composer-icon-button-size) + 4px)");
    expect([zone.get("min-height"), zone.get("align-content")]).toEqual(["var(--composer-entry-slot)", "center"]);
    const attachSlot = declarationsFor(surfaceRules, ".composer-shell .composer-attach-actions");
    expect([attachSlot.get("min-height"), attachSlot.get("align-items")]).toEqual(["var(--composer-entry-slot)", "center"]);
    expect(declarationsFor(surfaceRules, ".composer-shell .composer textarea").get("min-height")).toBe("1lh");
    const toolbar = declarationsFor(footerRules, ".composer-shell .composer-toolbar");
    expect([toolbar.get("display"), toolbar.get("height"), toolbar.get("margin-top"), toolbar.get("padding")])
      .toEqual(["flex", "var(--composer-footer-height)", "var(--composer-footer-gap)", "0 2px"]);
    expect(declarationsFor(footerRules, ".composer-shell .composer").get("--composer-strip-offset"))
      .toBe("calc(var(--composer-footer-height) + var(--composer-footer-gap))");
    expect(declarationsFor(surfaceRules, ".composer-shell .composer > .composer-surface").get("inset"))
      .toBe("0 0 var(--composer-strip-offset, 0px)");
    const scales = new Map([
      [":root", ["10px", "26px", "28px"]],
      [':root[data-interface-scale="compact"]', ["8px", "24px", "26px"]],
      [':root[data-interface-scale="comfortable"]', ["11px", "28px", "30px"]],
      [':root[data-interface-scale="large"]', ["12px", "30px", "32px"]],
    ]);
    const tokens = ["--composer-entry-padding", "--composer-footer-height", "--composer-icon-button-size"];
    for (const [scale, values] of scales) {
      const declared = declarationsFor(rules, scale);
      expect(tokens.map((token) => declared.get(token)), scale).toEqual(values);
    }
    expect(all).not.toMatch(/--composer-(?:zone-padding|input-min-height|toolbar-height|toolbar-padding-bottom|control-padding)/u);
    expect(declarationsFor(footerRules, ".composer-shell .composer-toolbar > .composer-checkout-context", "@container (max-width: 560px)").get("min-width")).toBe("28px");
  });

  it("puts Attach left of the text and the capsule right of it, with footer buttons on the footer height", () => {
    const icons = declarationsFor(surfaceRules, ".composer-shell :is(.composer-tools-toggle, .composer-more-trigger, .composer-attach-actions .icon-button)");
    expect([icons.has("width"), icons.has("height"), icons.get("color")]).toEqual([false, false, "var(--text-muted)"]);
    const attach = declarationsFor(surfaceRules, ".composer-shell .composer-attach-actions .icon-button");
    expect([attach.get("width"), attach.get("height"), attach.get("border-radius")])
      .toEqual(["var(--composer-icon-button-size)", "var(--composer-icon-button-size)", "50%"]);
    const capsule = declarationsFor(rules, ".capsule-group");
    expect([capsule.get("display"), capsule.get("gap"), capsule.get("padding"), capsule.get("border-radius"), capsule.get("background")])
      .toEqual(["inline-flex", "2px", "2px", "999px", "var(--fill)"]);
    const forcedCapsule = declarationsFor(rules, ".capsule-group", FORCED);
    expect([forcedCapsule.get("border"), forcedCapsule.get("background")]).toEqual(["1px solid CanvasText", "Canvas"]);
    const slot = declarationsFor(surfaceRules, ".composer-shell .composer-input-actions .icon-button:where(:not(.send-button))");
    expect([slot.get("width"), slot.get("height"), slot.get("border-radius"), slot.get("color")])
      .toEqual(["var(--composer-send-size)", "var(--composer-send-size)", "50%", "var(--text-muted)"]);
    const rail = declarationsFor(footerRules, ".composer-shell .composer-primary-rail");
    expect([rail.get("gap"), rail.get("margin-left"), rail.get("justify-content")]).toEqual(["2px", "auto", "flex-end"]);
    const footerButton = declarationsFor(footerRules, ".composer-shell .composer-toolbar :is(.icon-button, .usage-popover-trigger)");
    expect([footerButton.get("width"), footerButton.get("height")])
      .toEqual(["var(--composer-footer-height)", "var(--composer-footer-height)"]);
  });

  it("sizes the usage ring from the footer control at every interface scale, smaller than the send, with room for three digits", () => {
    expect(declarationsFor(rules, ":root").get("--usage-ring-size")).toBe("var(--composer-footer-height)");
    expect(styles.match(/--usage-ring-size:/gu)).toHaveLength(1);
    const ring = declarationsFor(rules, ".usage-context-ring");
    expect([ring.get("width"), ring.get("height")]).toEqual(["var(--usage-ring-size)", "var(--usage-ring-size)"]);
    expect(declarationsFor(rules, ".usage-popover-trigger .usage-context-ring:not(.is-unavailable) > svg > circle").get("r")).toBe("11px");
    expect(declarationsFor(rules, ".usage-context-ring-track").get("stroke-width")).toBe("2");
    expect(declarationsFor(rules, ".usage-popover-trigger .usage-context-ring-label").get("font-size")).toBe("calc(var(--usage-ring-size) * 0.42)");
    const pixels = (scale: string | null, token: string): number => {
      const scoped = scale ? declarationsFor(rules, `:root[data-interface-scale="${scale}"]`).get(token) : undefined;
      return Number.parseFloat(scoped ?? declarationsFor(rules, ":root").get(token)!);
    };
    const WIDEST_TABULAR_DIGIT_EM = 0.66;
    const measured = [null, "compact", "comfortable", "large"].map((scale) => {
      const size = pixels(scale, "--composer-footer-height");
      return {
        size,
        send: pixels(scale, "--composer-icon-button-size"),
        innerDiameter: size * 22 / 24 - 2,
        threeDigits: 3 * WIDEST_TABULAR_DIGIT_EM * size * 0.42,
      };
    });
    expect(measured.map(({ size, send }) => [size, send])).toEqual([[26, 28], [24, 26], [28, 30], [30, 32]]);
    for (const { innerDiameter, threeDigits } of measured) expect(threeDigits).toBeLessThan(innerDiameter);
  });

  it("quiets the footer while the agent runs and brings it back on hover, focus or an open menu", () => {
    expect(declarationsFor(footerRules, '.composer-shell .composer-toolbar[data-running="true"]').get("opacity")).toBe("0.6");
    expect(declarationsFor(footerRules, '.composer-shell .composer-toolbar[data-running="true"]:is(:hover, :focus-within)').get("opacity")).toBe("1");
    expect(declarationsFor(footerRules, '.composer-shell .composer-toolbar:has([aria-expanded="true"])').get("opacity")).toBe("1");
    expect(declarationsFor(footerRules, ".composer-shell .composer-toolbar").get("transition")).toBe("opacity 200ms var(--ease-fade)");
    expect(declarationsFor(footerRules, ".composer-shell .composer-toolbar", REDUCED).get("transition")).toBe("none");
    expect(declarationsFor(footerRules, '.composer-shell .composer-toolbar[data-running="true"]', FORCED).get("opacity")).toBe("1");
  });

  it("hides folded chips and any chip group left empty by folding", () => {
    expect(declarationsFor(surfaceRules, '.composer-shell [data-composer-fold][data-folded="true"]').get("display")).toBe("none");
    expect(declarationsFor(surfaceRules, '.composer-shell :is(.composer-setting-family, .composer-checkout-context):not(:has(> :not([data-folded="true"])))').get("display"))
      .toBe("none");
    expect(declarationsFor(surfaceRules, ".composer-shell .composer-options > *").get("flex")).toBe("0 0 auto");
    expect(declarationsFor(surfaceRules, '.composer-shell .composer-options[data-fold-exhausted="true"] > :is(.model-chooser-anchor, .composer-checkout-context)').get("flex-shrink"))
      .toBe("1");
  });
});

describe("composer send and stop", () => {
  const sendRules = parseCssRules(sendActions);
  const READY = `${SEND}:not(:disabled, [aria-disabled="true"], [aria-busy="true"])`;
  const EMPTY = `${SEND}:is(:disabled, [aria-disabled="true"]):not([data-motion-state="sending"])`;

  it("draws the send as a round ink disc at the composer icon size with the surface-coloured glyph", () => {
    const send = declarationsFor(surfaceRules, SEND);
    expect([send.get("width"), send.get("height"), send.get("flex"), send.get("border-radius"), send.get("border")])
      .toEqual(["var(--composer-send-size)", "var(--composer-send-size)", "0 0 var(--composer-send-size)", "50%", "0"]);
    expect([send.get("background"), send.get("color"), send.get("opacity"), send.get("margin-left")])
      .toEqual(["var(--ink-fill)", "var(--ink-fill-text)", "1", "0"]);
    expect(declarationsFor(surfaceRules, ".composer-input-actions").get("--composer-send-size")).toBe("var(--composer-icon-button-size)");
    const glyph = declarationsFor(surfaceRules, `${SEND} > .composer-send-motion-icon`);
    expect([glyph.get("width"), glyph.get("height")]).toEqual(["16px", "16px"]);
    const root = declarationsFor(rules, ":root");
    expect([root.get("--ink-fill"), root.get("--ink-fill-hover"), root.get("--ink-fill-text")])
      .toEqual(["var(--text)", "color-mix(in srgb, var(--text) 86%, var(--surface-raised))", "var(--surface-raised)"]);
    expect(styles).not.toMatch(/^\.(?:send|stop)-button/mu);
  });

  it("turns the loader glyph while a message is being sent, slower under reduced motion, and animates nothing else on the send", () => {
    const SENDING_GLYPH = `${SEND}[data-motion-state="sending"] > .composer-send-motion-icon`;
    const animated = [...surfaceRules, ...sendRules].filter((rule) =>
      rule.selectors.some((selector) => selector.includes(".send-button"))
      && [...rule.declarations.keys()].some((property) => property.startsWith("animation")));
    expect(animated.map(({ context, selectors }) => [context, selectors.join()])).toEqual([
      ["", SENDING_GLYPH],
      ["@media (prefers-reduced-motion: reduce)", SENDING_GLYPH],
    ]);
    expect(Object.fromEntries(animated[0]!.declarations)).toEqual({ animation: "spin 800ms linear infinite" });
    expect(Object.fromEntries(animated[1]!.declarations)).toEqual({
      "animation-duration": "2.4s !important",
      "animation-iteration-count": "infinite !important",
    });
    expect(styles).toMatch(/@keyframes spin \{\s*to \{ transform: rotate\(360deg\); \}\s*\}/u);
  });

  it("paints the send from theme text and surface colours only, with no gradient, glow, pseudo-element or send colour token", () => {
    expect(all).not.toMatch(/--send-(?!button)[\w-]+/u);
    for (const rule of [...surfaceRules, ...sendRules]) {
      if (!rule.selectors.some((selector) => selector.includes(".send-button"))) continue;
      expect(rule.selectors.join(), "no optical layers").not.toMatch(/::(?:before|after)/u);
      expect(rule.declarations.has("box-shadow"), rule.selectors.join()).toBe(false);
      for (const value of rule.declarations.values()) {
        expect(value, rule.selectors.join()).not.toMatch(/gradient|#[\da-f]{3,8}\b|rgb\(|--accent/iu);
      }
    }
    expect(all).not.toContain("@keyframes send-momentum");
  });

  it("darkens the ready disc on hover and compresses it on press", () => {
    expect(declarationsFor(surfaceRules, `${READY}:hover`).get("background")).toBe("var(--ink-fill-hover)");
    expect(declarationsFor(surfaceRules, `${READY}:active`).get("scale")).toBe("0.94");
    expect(declarationsFor(surfaceRules, SEND).get("transition")).toBe(
      "color var(--dur-fast) var(--ease), background var(--dur-fast) var(--ease), scale var(--dur-fast) var(--ease)",
    );
    const focus = declarationsFor(surfaceRules, `${SEND}:focus-visible`);
    expect([focus.get("outline"), focus.get("outline-offset")]).toEqual(["2px solid var(--focus-ring)", "2px"]);
  });

  it("keeps the empty send transparent in the capsule with the muted arrow", () => {
    const empty = declarationsFor(surfaceRules, EMPTY);
    expect([empty.get("background"), empty.get("color"), empty.get("cursor")])
      .toEqual(["transparent", "var(--text-muted)", "default"]);
    expect(surface).not.toMatch(/send-button\[aria-disabled="true"\]\s*\{/u);
  });

  it("draws Stop and the sending state on the same neutral ink as Send, never a state colour", () => {
    for (const rule of [...surfaceRules, ...sendRules]) {
      for (const selector of rule.selectors) {
        expect(selector, "Stop and sending share the send paint").not.toMatch(/stop-button|data-motion-state="stop"|send-button-loading/u);
      }
    }
    expect(surface, "Stop keeps the outlined square").not.toMatch(/composer-send-motion-icon path\s*\{[^}]*fill:/u);
    expect(all).not.toContain("--danger-fill");
  });

  it("styles the send in the eager composer stylesheet so the placeholder and the loaded control paint alike", () => {
    for (const rule of sendRules) {
      for (const selector of rule.selectors.filter((entry) => /\.send-button(?![\w-])/u.test(entry))) {
        expect(selector, "only the labelled send is styled with the loaded control").toContain(".has-label");
      }
    }
    expect(surfaceRules.some(({ context, selectors }) => context === "" && selectors.includes(SEND))).toBe(true);
  });

  it("keeps the labelled send a pill and folds it into the round disc in a narrow composer", () => {
    const pill = declarationsFor(sendRules, `${SEND}.has-label`);
    expect([pill.get("width"), pill.get("flex"), pill.get("border-radius")]).toEqual(["auto", "0 0 auto", "999px"]);
    const disc = declarationsFor(sendRules, `${SEND}.has-label`, NARROW_SEND);
    expect([disc.get("width"), disc.get("border-radius")]).toEqual(["var(--composer-send-size)", "50%"]);
    expect(declarationsFor(sendRules, ".send-button-label", NARROW_SEND).get("display")).toBe("none");
  });

  it("stills every composer transition for reduced motion", () => {
    for (const rule of surfaceRules.filter(({ context, declarations }) => context === "" && declarations.has("transition"))) {
      for (const selector of rule.selectors) {
        expect(declarationsFor(surfaceRules, selector, REDUCED).get("transition"), selector).toBe("none");
      }
    }
    expect(declarationsFor(surfaceRules, SEND, REDUCED).get("transition")).toBe("none");
  });

  it("returns the send to system button colours in forced colours", () => {
    const forced = declarationsFor(surfaceRules, SEND, FORCED);
    expect([forced.get("background"), forced.get("color"), forced.get("border")])
      .toEqual(["ButtonFace", "ButtonText", "1px solid ButtonText"]);
    const empty = declarationsFor(surfaceRules, EMPTY, FORCED);
    expect([empty.get("color"), empty.get("border-color")]).toEqual(["GrayText", "GrayText"]);
    expect(declarationsFor(surfaceRules, `${SEND}:focus-visible`, FORCED).get("outline-color")).toBe("Highlight");
  });
});
