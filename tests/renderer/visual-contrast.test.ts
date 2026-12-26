import { readFileSync } from "node:fs";

import { Window } from "happy-dom";
import { afterAll, describe, expect, it } from "vitest";

import {
  COLOR_THEME_IDS,
  type ColorThemeId,
} from "../../src/shared/contracts";
import {
  gamutMapChroma,
  hexToOklch,
  oklchToHex,
  oklchToLinearRgb,
  type OklchColor,
} from "../../src/shared/theme/color-palette";
import { createCascade } from "./css-cascade";
import { parseCssRules, readRendererCss } from "./css-rules";

const css = [
  "../../src/renderer/src/styles.css",
  "../../src/renderer/public/color-themes.css",
].map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
  .join("\n")
  .replace(/\r\n?/gu, "\n");

type Rgb = readonly [number, number, number];

function cssBlock(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return css.match(new RegExp(`${escaped}\\s*\\{(?<body>[\\s\\S]*?)\\n\\}`, "u"))
    ?.groups?.body ?? "";
}

function tokenDeclarations(block: string): Map<string, string> {
  return new Map(
    [...block.matchAll(/--(?<name>[\w-]+):\s*(?<value>[^;]+);/gu)]
      .map((match) => [match.groups!.name!, match.groups!.value!.trim()] as const),
  );
}

function resolvedHexTokens(declarations: Map<string, string>): Map<string, string> {
  const resolved = new Map<string, string>();
  const resolve = (name: string, seen = new Set<string>()): string | undefined => {
    if (seen.has(name)) return undefined;
    const value = declarations.get(name);
    if (!value) return undefined;
    if (/^#[\da-f]{6}$/iu.test(value)) return value;
    const alias = /^var\(--(?<name>[\w-]+)\)$/u.exec(value)?.groups?.name;
    return alias ? resolve(alias, new Set([...seen, name])) : undefined;
  };
  for (const name of declarations.keys()) {
    const value = resolve(name);
    if (value) resolved.set(name, value);
  }
  return resolved;
}

function rgb(hex: string): Rgb {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function luminance(hex: string): number {
  const channels = rgb(hex).map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

function contrast(foreground: string, background: string): number {
  const foregroundLuminance = luminance(foreground);
  const backgroundLuminance = luminance(background);
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
}

function blend(foreground: string, background: string, opacity: number): string {
  const foregroundChannels = rgb(foreground);
  const backgroundChannels = rgb(background);
  return `#${foregroundChannels.map((channel, index) => Math.round(
    channel * opacity + backgroundChannels[index]! * (1 - opacity),
  ).toString(16).padStart(2, "0")).join("")}`;
}

function themeTokens(
  theme: "light" | "dark",
  colorTheme: ColorThemeId = "inertia",
): Map<string, string> {
  const declarations = tokenDeclarations(cssBlock(":root"));
  if (theme === "dark") {
    for (const [name, value] of tokenDeclarations(cssBlock(':root[data-theme="dark"]'))) {
      declarations.set(name, value);
    }
  }
  if (colorTheme !== "inertia") {
    const selector = `:root[data-theme="${theme}"][data-color-theme="${colorTheme}"]`;
    for (const [name, value] of tokenDeclarations(cssBlock(selector))) {
      declarations.set(name, value);
    }
  }
  return resolvedHexTokens(declarations);
}

function inkWeight(name: "fill" | "fill-strong"): number {
  const pattern = new RegExp(`--${name}:\\s*color-mix\\(in srgb, var\\(--text\\) (?<weight>[\\d.]+)%, transparent\\)`, "u");
  return Number.parseFloat(pattern.exec(cssBlock(":root"))?.groups?.weight ?? "0") / 100;
}

function paintedBackgrounds(tokens: Map<string, string>): Map<string, string> {
  const painted = new Map<string, string>();
  for (const surface of ["bg", "surface", "surface-raised"]) {
    const base = tokens.get(surface)!;
    painted.set(surface, base);
    for (const fill of ["fill", "fill-strong"] as const) {
      painted.set(`${fill} on ${surface}`, blend(tokens.get("text")!, base, inkWeight(fill)));
    }
  }
  return painted;
}

const themeCases = COLOR_THEME_IDS.flatMap((colorTheme) =>
  (["light", "dark"] as const).map((theme) => [colorTheme, theme] as const));

describe("visual contrast system", () => {
  it.each(themeCases)("keeps the %s %s palette readable", (colorTheme, theme) => {
    const tokens = themeTokens(theme, colorTheme);
    const painted = paintedBackgrounds(tokens);
    expect(painted.size).toBe(9);
    for (const foregroundName of ["text", "text-muted", "status-idle"]) {
      for (const [backgroundName, background] of painted) {
        expect(contrast(
          tokens.get(foregroundName)!,
          background,
        ), `${colorTheme} ${theme} --${foregroundName} on ${backgroundName}`)
          .toBeGreaterThanOrEqual(4.5);
      }
    }
    for (const [backgroundName, background] of painted) {
      expect(contrast(
        tokens.get("accent")!,
        background,
      ), `${colorTheme} ${theme} --accent on ${backgroundName}`)
        .toBeGreaterThanOrEqual(3);
      expect(contrast(
        tokens.get("danger")!,
        background,
      ), `${colorTheme} ${theme} --danger on ${backgroundName}`)
        .toBeGreaterThanOrEqual(4.5);
    }
    for (const foregroundName of [
      "danger",
      "warning",
      "status-working",
      "status-approval",
      "status-input",
      "status-failed",
      "status-completed",
    ]) {
      for (const [backgroundName, background] of painted) {
        expect(contrast(
          tokens.get(foregroundName)!,
          background,
        ), `${colorTheme} ${theme} --${foregroundName} on ${backgroundName}`)
          .toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(tokens.get("accent-text")!, tokens.get("accent")!))
      .toBeGreaterThanOrEqual(4.5);
    for (const fill of ["accent-fill", "accent-fill-hover"]) {
      expect(contrast(tokens.get("accent-fill-text")!, tokens.get(fill)!), `${colorTheme} ${theme} --accent-fill-text on --${fill}`)
        .toBeGreaterThanOrEqual(4.5);
    }
    for (const surface of ["bg", "surface", "surface-raised"]) {
      expect(contrast(tokens.get("accent-fill")!, tokens.get(surface)!), `${colorTheme} ${theme} --accent-fill against --${surface}`)
        .toBeGreaterThanOrEqual(3);
    }
    expect(contrast(tokens.get("danger")!, tokens.get("danger-soft")!))
      .toBeGreaterThanOrEqual(4.5);

    const codeSurfaces = ["fill on bg", "fill on surface", "fill on surface-raised"]
      .map((name) => [name, painted.get(name)!] as const);
    for (const foregroundName of [
      "syntax-keyword",
      "syntax-string",
      "syntax-number",
      "syntax-function",
      "syntax-variable",
      "syntax-comment",
      "syntax-meta",
      "syntax-deletion",
    ]) {
      for (const [codeName, codeSurface] of codeSurfaces) {
        expect(contrast(tokens.get(foregroundName)!, codeSurface),
          `${colorTheme} ${theme} --${foregroundName} on ${codeName}`)
          .toBeGreaterThanOrEqual(4.5);
      }
    }

    const root = cssBlock(":root");
    const faintWeight = Number.parseInt(
      /--text-faint:\s*color-mix\(in srgb, var\(--text-muted\) (?<weight>\d+)%/u
        .exec(root)?.groups?.weight ?? "0",
      10,
    ) / 100;
    const faintText = blend(
      tokens.get("text-muted")!,
      tokens.get("surface")!,
      faintWeight,
    );
    expect(contrast(faintText, tokens.get("surface")!),
      `${colorTheme} ${theme} --text-faint on --surface`)
      .toBeGreaterThanOrEqual(4.5);

    const disabledOpacity = Number.parseFloat(
      /--disabled-opacity:\s*(?<opacity>\d+(?:\.\d+)?)/u
        .exec(root)?.groups?.opacity ?? "0",
    );
    const surface = tokens.get("surface")!;
    expect(contrast(blend(tokens.get("text")!, surface, disabledOpacity), surface),
      `${colorTheme} ${theme} disabled primary text`)
      .toBeGreaterThanOrEqual(4.5);
    expect(contrast(blend(tokens.get("text-muted")!, surface, disabledOpacity), surface),
      `${colorTheme} ${theme} disabled secondary text`)
      .toBeGreaterThanOrEqual(3);
    expect(contrast(
      blend(tokens.get("accent-text")!, surface, disabledOpacity),
      blend(tokens.get("accent")!, surface, disabledOpacity),
    ), `${colorTheme} ${theme} disabled accent action`)
      .toBeGreaterThanOrEqual(3);
    expect(contrast(
      blend(tokens.get("accent-fill-text")!, surface, disabledOpacity),
      blend(tokens.get("accent-fill")!, surface, disabledOpacity),
    ), `${colorTheme} ${theme} disabled accent fill action`)
      .toBeGreaterThanOrEqual(3);

    const settledDim = Number.parseFloat(
      /--settled-dim:\s*(?<opacity>\d+(?:\.\d+)?)/u
        .exec(root)?.groups?.opacity ?? "0",
    );
    expect(settledDim, "--settled-dim").toBeGreaterThan(0);
    expect(settledDim, "--settled-dim").toBeLessThan(1);
    const transcript = tokens.get("bg")!;
    expect(contrast(blend(tokens.get("text")!, transcript, settledDim), transcript),
      `${colorTheme} ${theme} settled subagent title on --bg`)
      .toBeGreaterThanOrEqual(4.5);
    expect(contrast(blend(tokens.get("text-muted")!, transcript, settledDim), transcript),
      `${colorTheme} ${theme} settled subagent status on --bg`)
      .toBeGreaterThanOrEqual(3);
  });

  it.each(themeCases)("keeps the %s %s tint readable on the name of the group that holds the open chat", (colorTheme, theme) => {
    const tokens = themeTokens(theme, colorTheme);
    const surface = tokens.get("surface")!;
    const weight = /--sidebar-row-hover: color-mix\(in srgb, var\(--text\) (?<weight>\d+)%/u
      .exec(cssBlock(theme === "dark" ? ':root[data-theme="dark"]' : ":root"))!.groups!.weight!;
    for (const background of [surface, blend(tokens.get("text")!, surface, Number(weight) / 100)]) {
      expect(contrast(blend(tokens.get("accent")!, tokens.get("text")!, 0.8), background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(["light", "dark"] as const)(
    "keeps %s primary, secondary, metadata, and semantic text readable",
    (theme) => {
      const tokens = themeTokens(theme);
      const painted = paintedBackgrounds(tokens);
      const readableText = [
        "text",
        "text-muted",
        "accent",
        "accent-strong",
        "danger",
        "warning",
        "status-working",
        "status-approval",
        "status-input",
        "status-failed",
        "status-completed",
      ] as const;

      for (const foregroundName of readableText) {
        for (const [backgroundName, background] of painted) {
          const foreground = tokens.get(foregroundName);
          expect(foreground, `missing --${foregroundName}`).toBeDefined();
          expect(
            contrast(foreground!, background),
            `${theme} --${foregroundName} on ${backgroundName}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }

      expect(
        contrast(tokens.get("accent-text")!, tokens.get("accent")!),
        `${theme} accent text on accent action`,
      ).toBeGreaterThanOrEqual(4.5);

      for (const [backgroundName, background] of painted) {
        expect(
          contrast(tokens.get("accent")!, background),
          `${theme} focus ring on ${backgroundName}`,
        ).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it("marks focused answer inputs and the file editor with the accent focus ring", () => {
    const focusRule = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      return new RegExp(`(?:^|\\n)${escaped}\\s*\\{(?<body>[^}]*)\\}`, "u").exec(css)?.groups?.body ?? "";
    };
    expect(css).toMatch(
      /^:is\([^{]*\.agent-input-text,[^{]*\):focus,[^{]*\{(?:\s*\/\*[^*]*(?:\*(?!\/)[^*]*)*\*\/)?\s*outline: 2px solid transparent;\s*outline-offset: -2px;\s*border-color: var\(--accent\);/mu,
    );
    expect(focusRule(".file-editor-dialog textarea:focus-visible"))
      .toMatch(/box-shadow:\s*inset 0 0 0 2px var\(--focus-ring\)/u);
    for (const theme of ["light", "dark"] as const) {
      const tokens = themeTokens(theme);
      for (const [backgroundName, background] of paintedBackgrounds(tokens)) {
        expect(contrast(tokens.get("focus-ring") ?? tokens.get("accent")!, background),
          `${theme} focus ring on ${backgroundName}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("moves the new branch input border to the accent on focus", () => {
    expect(css).toMatch(
      /^:is\([^{]*\.new-branch-form input,[^{]*\):focus,[^{]*\{(?:\s*\/\*[^*]*(?:\*(?!\/)[^*]*)*\*\/)?\s*outline: 2px solid transparent;\s*outline-offset: -2px;\s*border-color: var\(--accent\);/mu,
    );
    expect(css).toMatch(/\.new-branch-form input \{[^}]*border: 1px solid var\(--line\);/u);
  });

  it.each(["light", "dark"] as const)(
    "keeps the %s syntax palette readable on the code fill",
    (theme) => {
      const tokens = themeTokens(theme);
      const codeSurface = paintedBackgrounds(tokens).get("fill on bg");
      expect(codeSurface, "missing --fill on --bg").toBeDefined();

      for (const foregroundName of [
        "syntax-keyword",
        "syntax-string",
        "syntax-number",
        "syntax-function",
        "syntax-variable",
        "syntax-comment",
        "syntax-meta",
        "syntax-deletion",
      ]) {
        const foreground = tokens.get(foregroundName);
        expect(foreground, `missing --${foregroundName}`).toBeDefined();
        expect(
          contrast(foreground!, codeSurface!),
          `${theme} --${foregroundName} on --fill over --bg`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it.each(["light", "dark"] as const)(
    "keeps the %s working-text highlight readable",
    (theme) => {
      const tokens = themeTokens(theme);
      const highlight = tokens.get("active-work-text-highlight");
      const surface = tokens.get("surface-strong");

      expect(highlight, "missing --active-work-text-highlight").toBeDefined();
      expect(surface, "missing --surface-strong").toBeDefined();
      expect(contrast(highlight!, surface!)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("keeps visible focus outlines on the shared, transcript, and file navigator controls", () => {
    expect(css).toMatch(
      /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus-ring\)/su,
    );
    for (const row of [".message-scroll", ".workspace-repository-file"]) {
      expect(css).toMatch(new RegExp(
        String.raw`^:is\([^{]*${row.replace(".", String.raw`\.`)},[^{]*\):focus-visible\s*\{\s*outline-offset:\s*-2px;`,
        "mu",
      ));
      expect(css).not.toMatch(new RegExp(
        String.raw`${row.replace(".", String.raw`\.`)}:focus-visible\s*\{[^}]*outline:\s*(?:0|none)`,
        "su",
      ));
    }
  });

  it("pauses maximum reasoning composer frames while hidden and stops them for reduced motion", () => {
    expect(css).toMatch(
      /\.app-shell\[data-document-visible="false"\][\s\S]*?\.composer\[data-maximum-reasoning="true"\]::after,[\s\S]*?\.composer-ultra-glow\s*\{[^}]*animation-play-state:\s*paused;/u,
    );
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.composer\[data-maximum-reasoning="true"\]::after\s*\{[^}]*animation:\s*none;/u,
    );
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.composer\[data-maximum-reasoning="true"\] > \.composer-ultra-glow\s*\{[^}]*display:\s*none;/u,
    );
  });
});

function glassWeight(theme: "light" | "dark"): number {
  const block = cssBlock(theme === "dark" ? ':root[data-theme="dark"]' : ":root");
  const weight = /--glass-surface:\s*color-mix\(in oklab, var\(--surface-raised\) (?<weight>\d+)%, transparent\);/u
    .exec(block)?.groups?.weight;
  return Number.parseInt(weight ?? "0", 10) / 100;
}

function glassLayers(tokens: Map<string, string>, backdrop: string, weight: number): Map<string, string> {
  const raised = tokens.get("surface-raised")!;
  return new Map([
    ["glass", blend(raised, backdrop, weight)],
    ["solid fill row on glass", blend(tokens.get("text")!, raised, inkWeight("fill"))],
    ["solid fill-strong row on glass", blend(tokens.get("text")!, raised, inkWeight("fill-strong"))],
  ]);
}

function expectReadableGlass(tokens: Map<string, string>, layers: Map<string, string>, label: string): void {
  for (const [layer, background] of layers) {
    const where = `${label} ${layer}`;
    expect(contrast(tokens.get("text")!, background), `${where}: --text`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(tokens.get("text-muted")!, background), `${where}: --text-muted`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(tokens.get("accent")!, background), `${where}: --accent`).toBeGreaterThanOrEqual(3);
    expect(contrast(tokens.get("danger")!, background), `${where}: --danger`).toBeGreaterThanOrEqual(4.5);
  }
}

const EXTREME_BACKDROPS = [["pure white", "#ffffff"], ["pure black", "#000000"]] as const;

describe("single dock terminal floating actions", () => {
  const dock = readFileSync(new URL("../../src/renderer/src/components/terminal-dock.css", import.meta.url), "utf8");
  const resting = Number.parseFloat(
    /\[data-terminal-layout="single"\]:not\(:has\(\.terminal-resume-status\)\) > \.terminal-tabbar \{[^}]*opacity: (?<opacity>[\d.]+);/u
      .exec(dock)?.groups?.opacity ?? "0",
  );

  it.each(themeCases)("keeps the resting %s %s icons at 3:1 on the terminal", (colorTheme, theme) => {
    expect(resting).toBeGreaterThanOrEqual(0.8);
    const tokens = themeTokens(theme, colorTheme);
    const background = tokens.get("terminal-bg")!;
    expect(contrast(blend(tokens.get("text-muted")!, background, resting), background),
      `${colorTheme} ${theme} resting terminal action`)
      .toBeGreaterThanOrEqual(3);
  });
});

describe("glass surfaces", () => {
  it("declares lighter, less saturated glass in light and a denser, wider blur in dark", () => {
    const root = tokenDeclarations(cssBlock(":root"));
    const dark = tokenDeclarations(cssBlock(':root[data-theme="dark"]'));
    expect([glassWeight("light"), root.get("glass-blur"), root.get("glass-saturate")]).toEqual([0.88, "12px", "1.14"]);
    expect([glassWeight("dark"), dark.get("glass-blur"), dark.get("glass-saturate")]).toEqual([0.92, "16px", "1.08"]);
    expect(root.get("glass-filter")).toBe("blur(var(--glass-blur)) saturate(var(--glass-saturate))");
    expect(root.get("glass-edge")).toBe("1px solid var(--line)");
    expect(dark.has("glass-filter")).toBe(false);
  });

  it("backs every fill row inside a glass layer with the solid raised surface at the shared ink weights", () => {
    const rules = parseCssRules([
      css,
      readRendererCss("components/TasksView.css"),
      readRendererCss("components/workspace-header/details/ChatDetailsCard.css"),
    ].join("\n"))
      .filter(({ context, declarations }) => context === "@supports (backdrop-filter: blur(1px))" && declarations.has("backdrop-filter"));
    expect(rules.map(({ selectors }) => selectors[0]!.startsWith(":where(") ? ":where()" : selectors[0])).toEqual([":where()", ".tasks-toast", ".chat-details-card"]);
    const root = tokenDeclarations(cssBlock(":root"));
    for (const fill of ["fill", "fill-strong"] as const) {
      expect(root.get(`${fill}-raised`), `--${fill}-raised`)
        .toBe(`color-mix(in srgb, var(--text) ${Math.round(inkWeight(fill) * 100)}%, var(--surface-raised))`);
      for (const { selectors, declarations } of rules) {
        expect(declarations.get(`--${fill}`), `${selectors[0]} --${fill}`).toBe(`var(--${fill}-raised)`);
      }
    }
  });

  it.each(themeCases)("keeps %s %s text, muted text and the accent readable on glass over the canvas and the sidebar", (colorTheme, theme) => {
    const tokens = themeTokens(theme, colorTheme);
    const weight = glassWeight(theme);
    expect(weight).toBeGreaterThan(0.5);
    for (const backdrop of ["bg", "surface"]) {
      expectReadableGlass(tokens, glassLayers(tokens, tokens.get(backdrop)!, weight), `${colorTheme} ${theme} over --${backdrop}:`);
    }
  });

  it.each(themeCases)("keeps %s %s text, muted text, accent and danger readable on glass over pure white and pure black", (colorTheme, theme) => {
    const tokens = themeTokens(theme, colorTheme);
    for (const [backdropName, backdrop] of EXTREME_BACKDROPS) {
      expectReadableGlass(tokens, glassLayers(tokens, backdrop, glassWeight(theme)), `${colorTheme} ${theme} over ${backdropName}:`);
    }
  });
});

// Stylesheets that can style the composer primary action, in bundle order.
const CHAT_DETAILS_ICON_SELECTOR = /svg|icon|dot|chevron|check|stop/u;

function chatDetailsColor(value: string, tokens: Map<string, string>, background: string): string | null {
  const token = /^var\(--(?<name>[\w-]+)\)$/u.exec(value)?.groups?.name;
  if (token) return tokens.get(token) ?? null;
  const mix = /^color-mix\(in (?:oklab|srgb), var\(--(?<name>[\w-]+)\) (?<weight>[\d.]+)%, transparent\)$/u.exec(value)?.groups;
  if (mix) return blend(tokens.get(mix.name!)!, background, Number(mix.weight) / 100);
  return null;
}

describe("chat details text contrast", () => {
  const rules = parseCssRules(readRendererCss(
    "components/workspace-header/details/ChatDetailsCard.css",
    "components/orchestration/delegated-agents.css",
  )).filter(({ context, declarations }) => !context.includes("forced-colors") && declarations.has("color"));

  it("declares every card text colour as a verified token or a token mix", () => {
    const tokens = themeTokens("light");
    expect(rules.some(({ selectors }) => selectors.includes(".delegated-agent-more"))).toBe(true);
    for (const { selectors, declarations } of rules) {
      expect(chatDetailsColor(declarations.get("color")!, tokens, "#ffffff"), selectors.join(", ")).not.toBeNull();
    }
  });

  it.each(themeCases)("keeps %s %s card text at 4.5:1 and card icons at 3:1 on its glass", (colorTheme, theme) => {
    const tokens = themeTokens(theme, colorTheme);
    const backdrops = [tokens.get("bg")!, tokens.get("surface")!, ...EXTREME_BACKDROPS.map(([, hex]) => hex)];
    for (const backdrop of backdrops) {
      for (const [layer, background] of glassLayers(tokens, backdrop, glassWeight(theme))) {
        for (const { selectors, declarations } of rules) {
          const color = chatDetailsColor(declarations.get("color")!, tokens, background)!;
          const icon = selectors.every((selector) => CHAT_DETAILS_ICON_SELECTOR.test(selector));
          expect(contrast(color, background), `${colorTheme} ${theme} ${layer} over ${backdrop}: ${selectors.join(", ")}`)
            .toBeGreaterThanOrEqual(icon ? 3 : 4.5);
        }
      }
    }
  });
});

const composerCascadeCss = [
  "../../src/renderer/src/styles.css",
  "../../src/renderer/src/components/composer/ComposerSurface.css",
  "../../src/renderer/src/components/composer/SendButton.css",
  "../../src/renderer/src/components/composer/ComposerSendActions.css",
].map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
  .join("\n")
  .replace(/\r\n?/gu, "\n");

const cascadedValue = createCascade(composerCascadeCss);

function resolveColor(value: string, tokens: Map<string, string>): string | undefined {
  if (/^#[\da-f]{6}$/iu.test(value)) return value;
  const token = /^var\(--(?<name>[\w-]+)\)$/u.exec(value)?.groups?.name;
  if (token) return tokens.get(token);
  const mix = /^color-mix\(in srgb,\s*(?<first>var\(--[\w-]+\))\s+(?<weight>\d+(?:\.\d+)?)%,\s*(?<second>var\(--[\w-]+\))\)$/u
    .exec(value)?.groups;
  if (!mix) return undefined;
  const first = resolveColor(mix.first!, tokens);
  const second = resolveColor(mix.second!, tokens);
  return first && second
    ? blend(first, second, Number.parseFloat(mix.weight!) / 100)
    : undefined;
}

// Icons are non-text UI graphics, so WCAG 1.4.11 asks for 3:1.
const primaryActionStates = [
  { name: "send ready", classes: [], actionState: "send-ready", motionState: "send", disabled: false, resting: false, hover: false, minimumContrast: 3 },
  { name: "send hover", classes: [], actionState: "send-ready", motionState: "send", disabled: false, resting: false, hover: true, minimumContrast: 3 },
  { name: "send at rest", classes: [], actionState: "send-disabled", motionState: "send", disabled: false, resting: true, hover: false, minimumContrast: 3 },
  { name: "send at rest hover", classes: [], actionState: "send-disabled", motionState: "send", disabled: false, resting: true, hover: true, minimumContrast: 3 },
  { name: "send unavailable", classes: [], actionState: "send-disabled", motionState: "send", disabled: true, resting: false, hover: false, minimumContrast: 3 },
  { name: "sending", classes: ["send-button-loading"], actionState: "submitting", motionState: "sending", disabled: true, resting: false, hover: false, minimumContrast: 3 },
  { name: "sending fallback", classes: ["send-button-loading"], actionState: "submitting", motionState: null, disabled: true, resting: false, hover: false, minimumContrast: 3 },
  { name: "stop ready", classes: ["stop-button"], actionState: "stop-ready", motionState: "stop", disabled: false, resting: false, hover: false, minimumContrast: 3 },
  { name: "stop hover", classes: ["stop-button"], actionState: "stop-ready", motionState: "stop", disabled: false, resting: false, hover: true, minimumContrast: 3 },
  { name: "stopping", classes: ["stop-button"], actionState: "stop-pending", motionState: "stop", disabled: false, resting: false, hover: false, minimumContrast: 3 },
  { name: "stop and send", classes: ["stop-button"], actionState: "stop-and-send", motionState: "stop", disabled: false, resting: false, hover: false, minimumContrast: 3 },
  { name: "stop and send hover", classes: ["stop-button"], actionState: "stop-and-send", motionState: "stop", disabled: false, resting: false, hover: true, minimumContrast: 3 },
] as const;

describe("composer primary action contrast", () => {
  const cascadeWindow = new Window();
  afterAll(async () => {
    await cascadeWindow.happyDOM.close();
  });
  const { document } = cascadeWindow;
  document.body.innerHTML = [
    '<div class="composer-shell"><div class="composer"><div class="composer-entry"><div class="composer-attach-actions" role="group">',
    '<button type="button" class="icon-button" data-role="attach"></button>',
    "</div>",
    '<div class="composer-input-actions" role="group">',
    '<button type="button" class="icon-button send-button" data-role="primary"></button>',
    "</div></div></div></div>",
  ].join("");
  const attach = document.querySelector('[data-role="attach"]')!;
  const primary = document.querySelector('[data-role="primary"]')!;

  const cascades = primaryActionStates.map((state) => {
    primary.className = ["icon-button", "send-button", ...state.classes].join(" ");
    primary.setAttribute("data-composer-action-state", state.actionState);
    if (state.motionState) primary.setAttribute("data-motion-state", state.motionState);
    else primary.removeAttribute("data-motion-state");
    primary.toggleAttribute("disabled", state.disabled);
    if (state.resting) primary.setAttribute("aria-disabled", "true");
    else primary.removeAttribute("aria-disabled");
    return {
      state,
      color: cascadedValue(primary, ["color"], state.hover),
      background: cascadedValue(primary, ["background", "background-color"], state.hover),
      opacity: cascadedValue(primary, ["opacity"], state.hover),
    };
  });
  const rootDeclarations = tokenDeclarations(cssBlock(":root"));

  it("keeps the muted composer icon color off the primary send and stop action", () => {
    expect(cascadedValue(attach, ["color"], false)).toBe("var(--text-muted)");
    for (const { state, color } of cascades.filter(({ state }) => !state.disabled)) {
      expect(color, `${state.name} icon color`).not.toBe("var(--text-muted)");
    }
    expect(cascades.find(({ state }) => state.name === "send ready")?.color)
      .toBe("var(--send-glyph)");
    expect(cascades.find(({ state }) => state.name === "stop ready")?.color)
      .toBe("var(--send-stop-glyph)");
  });

  it("draws every Stop state on the neutral stop disc, distinct from the coloured send core", () => {
    for (const name of ["stop ready", "stop hover", "stopping", "stop and send", "stop and send hover"]) {
      const stop = cascades.find(({ state }) => state.name === name)!;
      expect([stop.background, stop.color, stop.opacity], name).toEqual(["var(--send-stop)", "var(--send-stop-glyph)", "1"]);
    }
  });

  it("puts the ready and sending disc on the send core with the white glyph and the empty disc on quiet opaque glass", () => {
    for (const name of ["send ready", "send hover", "sending"]) {
      const state = cascades.find(({ state: candidate }) => candidate.name === name)!;
      expect([state.background, state.color, state.opacity], name).toEqual(["var(--send-core)", "var(--send-glyph)", "1"]);
    }
    for (const name of ["send at rest", "send at rest hover", "send unavailable", "sending fallback"]) {
      const state = cascades.find(({ state: candidate }) => candidate.name === name)!;
      expect([state.background, state.color, state.opacity], name).toEqual(["var(--send-empty)", "var(--send-empty-glyph)", "1"]);
    }
  });

  it.each(themeCases)(
    "keeps the %s %s send and stop icons visible in every state, on the solid composer and on menu glass",
    (colorTheme, theme) => {
      const themed = themeTokens(theme, colorTheme);
      const raised = themed.get("surface-raised");
      expect(raised, "missing --surface-raised").toBeDefined();
      const backdrops: (readonly [string, string])[] = [["--bg", themed.get("bg")!], ["--surface", themed.get("surface")!], ...EXTREME_BACKDROPS];
      const surfaces: [string, string][] = [
        ["solid --surface-raised", raised!],
        ...backdrops.map(([name, backdrop]): [string, string] =>
          [`glass over ${name}`, glassLayers(themed, backdrop, glassWeight(theme)).get("glass")!]),
      ];
      for (const [surfaceName, composerSurface] of surfaces) {
        const tokens = new Map(themed);
        for (const fill of ["fill", "fill-strong"] as const) {
          tokens.set(fill, blend(tokens.get("text")!, raised!, inkWeight(fill)));
        }
        const crown = crownDeclarations(theme);
        tokens.set("send-glyph", expandedHex(crown.get("on-media")!));
        tokens.set("send-core", oklchToHex(crownEndpoints(crown, hexToOklch(themed.get("accent")!))[0]!));
        for (const name of ["send-empty", "send-empty-glyph", "send-stop", "send-stop-glyph"]) {
          tokens.set(name, resolveColor(crown.get(name)!, tokens)!);
        }
        for (const { state, color, background, opacity } of cascades) {
          const label = `${colorTheme} ${theme} ${surfaceName} ${state.name}: ${color} on ${background}`;
          const foreground = color ? resolveColor(color, tokens) : undefined;
          const fill = background ? resolveColor(background, tokens) : undefined;
          expect(foreground, `${label} (icon color)`).toBeDefined();
          expect(fill, `${label} (button fill)`).toBeDefined();
          const opacityToken = opacity
            ? /^var\(--(?<name>[\w-]+)\)$/u.exec(opacity)?.groups?.name
            : undefined;
          const alpha = Number.parseFloat(
            (opacityToken ? rootDeclarations.get(opacityToken) : opacity) ?? "1",
          );
          expect(contrast(
            blend(foreground!, composerSurface, alpha),
            blend(fill!, composerSurface, alpha),
          ), label).toBeGreaterThanOrEqual(state.minimumContrast);
        }
      }
    },
  );

  it.each(themeCases)("draws the %s %s selected project swatch ring at 3:1 or more", (colorTheme, theme) => {
    const controls = readFileSync(new URL("../../src/renderer/src/components/ColorSwatchGroup.css", import.meta.url), "utf8");
    const ring = /\.project-swatch\[aria-checked="true"\] \{ box-shadow: 0 0 0 2px var\(--(?<token>[\w-]+)\); \}/u.exec(controls)?.groups?.token;
    expect(ring, "selected swatch ring token").toBeDefined();
    const tokens = themeTokens(theme, colorTheme);
    for (const surface of ["surface", "surface-raised"]) {
      expect(contrast(tokens.get(ring!)!, tokens.get(surface)!), `${colorTheme} ${theme} --${ring} on --${surface}`)
        .toBeGreaterThanOrEqual(3);
    }
  });
});

const crownCss = readFileSync(new URL("../../src/renderer/src/components/composer/SendButton.css", import.meta.url), "utf8")
  .replace(/\r\n?/gu, "\n");
const CROWN_GLYPH_SAFETY_RADIUS = 11;
const CROWN_PRESS_DISPLACEMENT = 1;

type OklchChannel = "l" | "c" | "h";

function crownDeclarations(theme: "light" | "dark"): Map<string, string> {
  const declarations = tokenDeclarations(cssBlock(":root"));
  if (theme === "dark") {
    for (const [name, value] of tokenDeclarations(cssBlock(':root[data-theme="dark"]'))) declarations.set(name, value);
  }
  return declarations;
}

function relativeChannel(expression: string, base: OklchColor): number {
  if (/^[\d.]+$/u.test(expression)) return Number.parseFloat(expression);
  if (/^[lch]$/u.test(expression)) return base[expression as OklchChannel];
  const arithmetic = /^calc\((?<channel>[lch]) (?<operator>[+*-]) (?<operand>[\d.]+)\)$/u.exec(expression)?.groups;
  if (arithmetic) {
    const value = base[arithmetic.channel as OklchChannel];
    const operand = Number.parseFloat(arithmetic.operand!);
    return arithmetic.operator === "+" ? value + operand : arithmetic.operator === "-" ? value - operand : value * operand;
  }
  const clamped = /^clamp\((?<min>[\d.]+), (?<value>.+), (?<max>[\d.]+)\)$/u.exec(expression)?.groups;
  if (clamped) {
    return Math.min(Number.parseFloat(clamped.max!), Math.max(Number.parseFloat(clamped.min!), relativeChannel(clamped.value!, base)));
  }
  throw new Error(`Unsupported relative colour channel ${expression}`);
}

function crownEndpoint(name: string, declarations: Map<string, string>, accent: OklchColor): OklchColor {
  const value = declarations.get(name);
  const relative = value && /^oklch\(from var\(--(?<origin>[\w-]+)\) (?<channels>.+)\)$/u.exec(value)?.groups;
  if (!relative) throw new Error(`--${name} is not a relative OKLCH colour`);
  const base = relative.origin === "accent" ? accent : crownEndpoint(relative.origin!, declarations, accent);
  const channels = relative.channels!.match(/clamp\([^()]*(?:\([^()]*\)[^()]*)*\)|calc\([^()]*\)|\S+/gu)!;
  expect(channels, `--${name} channels`).toHaveLength(3);
  const [l, c, h] = channels.map((channel) => relativeChannel(channel, base));
  return { l: l!, c: c!, h: h! };
}

function crownEndpoints(declarations: Map<string, string>, accent: OklchColor): OklchColor[] {
  return ["send-core", "send-a", "send-b", "send-deep"].map((name) => crownEndpoint(name, declarations, accent));
}

function crownGlyphHighlightBudget(): number {
  const optics = /--send-optics: (?<value>[^;]+);/u.exec(crownCss)?.groups?.value ?? "";
  const reflections = [...optics.matchAll(/radial-gradient\(ellipse (?<rx>[\d.]+)px (?<ry>[\d.]+)px at (?<x>[\d.]+)% (?<y>[\d.]+)% in srgb, color-mix\(in srgb, var\(--send-glyph\) (?<weight>[\d.]+)%, transparent\)/gu)];
  expect(reflections.length).toBeGreaterThanOrEqual(2);
  let budget = 0;
  for (const { groups } of reflections) {
    const [rx, ry, x, y, weight] = ["rx", "ry", "x", "y", "weight"].map((key) => Number.parseFloat(groups![key]!));
    const dx = Math.max(0, Math.abs((x! / 100) * 32 - 16) - rx!);
    const dy = Math.max(0, Math.abs((y! / 100) * 32 - 16) - ry!);
    if (Math.hypot(dx, dy) < CROWN_GLYPH_SAFETY_RADIUS + CROWN_PRESS_DISPLACEMENT) budget += weight! / 100;
  }
  return budget;
}

function brightestCrownSurface(endpoint: OklchColor, highlight: number): Rgb {
  const encode = (channel: number): number => channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
  let brightest: Rgb = [0, 0, 0];
  for (const rendered of [endpoint, gamutMapChroma(endpoint)]) {
    const bytes = oklchToLinearRgb(rendered)
      .map((channel) => Math.min(255, Math.round(encode(Math.min(1, Math.max(0, channel))) * 255) + 1))
      .map((channel) => channel * (1 - highlight) + 255 * highlight) as unknown as Rgb;
    if (luminanceOf(bytes) > luminanceOf(brightest)) brightest = bytes;
  }
  return brightest;
}

function luminanceOf(channels: Rgb): number {
  const linear = channels.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;
}

function crownGlyphContrast(glyph: string, endpoints: readonly OklchColor[]): number {
  const glyphLuminance = luminance(glyph);
  const budget = crownGlyphHighlightBudget();
  return Math.min(...endpoints.map((endpoint) => {
    const surface = luminanceOf(brightestCrownSurface(endpoint, budget));
    return (Math.max(glyphLuminance, surface) + 0.05) / (Math.min(glyphLuminance, surface) + 0.05);
  }));
}

function expandedHex(value: string): string {
  return /^#[\da-f]{3}$/iu.test(value) ? `#${Array.from(value.slice(1), (digit) => digit + digit).join("")}` : value;
}

describe("composer send crown contrast", () => {
  it("keeps every highlight that can cross the glyph inside the measured 6% white budget", () => {
    expect(crownGlyphHighlightBudget()).toBe(0.06);
    expect(crownCss).toMatch(/radial-gradient\(circle 16px at 50% 50% in srgb, transparent 83%/u);
    expect(16 * 0.83).toBeGreaterThan(CROWN_GLYPH_SAFETY_RADIUS + CROWN_PRESS_DISPLACEMENT);
  });

  it.each(themeCases)("keeps the %s %s white arrow at 4.5:1 over every point of the crown field, its sweep and its ignition", (colorTheme, theme) => {
    const tokens = themeTokens(theme, colorTheme);
    const declarations = crownDeclarations(theme);
    expect(declarations.get("send-glyph")).toBe("var(--on-media)");
    const glyph = expandedHex(declarations.get("on-media")!);
    expect(glyph).toBe("#ffffff");
    const endpoints = crownEndpoints(declarations, hexToOklch(tokens.get("accent")!));
    expect(crownGlyphContrast(glyph, endpoints), `${colorTheme} ${theme} crown glyph`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["light", "dark"] as const)("keeps the %s white arrow at 4.5:1 over the crown of any custom accent hue and chroma", (theme) => {
    const declarations = crownDeclarations(theme);
    let minimum = Number.POSITIVE_INFINITY;
    for (let hue = 0; hue < 360; hue += 1) {
      for (const chroma of [0, 0.04, 0.08, 0.12, 0.16, 0.2, 0.3]) {
        minimum = Math.min(minimum, crownGlyphContrast("#ffffff", crownEndpoints(declarations, { l: 0.6, c: chroma, h: hue })));
      }
    }
    expect(minimum).toBeGreaterThanOrEqual(4.5);
  });

  it.each(themeCases)("draws the %s %s empty and stop discs as opaque neutral pairs at 4.5:1, with stop never taking the send colour", (colorTheme, theme) => {
    const tokens = themeTokens(theme, colorTheme);
    const declarations = crownDeclarations(theme);
    const pair = (foreground: string, background: string): [string, string] => [
      resolveColor(declarations.get(foreground)!, tokens)!,
      resolveColor(declarations.get(background)!, tokens)!,
    ];
    const [emptyGlyph, empty] = pair("send-empty-glyph", "send-empty");
    const [stopGlyph, stop] = pair("send-stop-glyph", "send-stop");
    expect(contrast(emptyGlyph, empty), `${colorTheme} ${theme} empty`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(stopGlyph, stop), `${colorTheme} ${theme} stop`).toBeGreaterThanOrEqual(4.5);
    expect(hexToOklch(stop).c, `${colorTheme} ${theme} neutral stop`).toBeLessThan(0.03);
    const core = crownEndpoints(declarations, hexToOklch(tokens.get("accent")!))[0]!;
    expect(core.c, `${colorTheme} ${theme} coloured send core`).toBeGreaterThanOrEqual(0.1);
  });
});

describe("composer footer contrast while the agent runs", () => {
  const footerWindow = new Window();
  afterAll(async () => {
    await footerWindow.happyDOM.close();
  });
  const footerCascade = createCascade([
    "../../src/renderer/src/styles.css",
    "../../src/renderer/src/components/composer/ComposerSurface.css",
    "../../src/renderer/src/components/composer/ComposerFooter.css",
  ].map((path) => readFileSync(new URL(path, import.meta.url), "utf8")).join("\n").replace(/\r\n?/gu, "\n"));
  footerWindow.document.body.innerHTML = [
    '<div class="composer-shell">',
    '<section class="composer" aria-busy="true" data-primary-action="stop-ready" data-disabled="false">',
    '<div class="composer-toolbar" role="group" data-running="true">',
    '<div class="composer-context-rail"><div class="composer-checkout-context"><button type="button" class="composer-chip" data-ink="checkout"></button></div></div>',
    '<div class="composer-primary-rail"><div class="composer-options">',
    '<span class="model-chooser-anchor"><button type="button" class="selected-model-chip" data-ink="model"></button></span>',
    '<span class="composer-setting-family"><button type="button" class="composer-chip" aria-haspopup="menu" data-ink="setting"></button></span>',
    "</div>",
    '<div class="composer-actions"><div class="composer-usage" data-context-state="current"><button type="button" class="composer-pill composer-chip usage-popover-trigger">',
    '<span class="usage-context-ring is-current"></span><span class="usage-popover-trigger-value" data-ink="usage"></span>',
    "</button></div></div>",
    "</div></div></section></div>",
  ].join("");
  const inks = [...footerWindow.document.querySelectorAll("[data-ink]")].map((element) => {
    let color: string | undefined;
    let alpha = 1;
    for (let current: typeof element | null = element; current; current = current.parentElement) {
      const declared = footerCascade(current, ["color"], false);
      if (declared !== "inherit") color ??= declared;
      alpha *= Number.parseFloat(footerCascade(current, ["opacity"], false) ?? "1");
    }
    return { name: element.getAttribute("data-ink")!, color, alpha };
  });

  it("draws every footer control in the muted ink at full strength, running or not", () => {
    expect(inks).toEqual(["checkout", "model", "setting", "usage"].map((name) => ({ name, color: "var(--text-muted)", alpha: 1 })));
  });

  it.each(themeCases)("keeps the %s %s footer text at 4.5:1 while the agent runs", (colorTheme, theme) => {
    const tokens = themeTokens(theme, colorTheme);
    const shelf = tokenDeclarations(cssBlock(theme === "dark" ? ':root[data-theme="dark"]' : ":root")).get("composer-shelf")!;
    for (const [backgroundName, background] of [...paintedBackgrounds(tokens), ["composer shelf", resolveColor(shelf, tokens)!] as const]) {
      for (const { name, color, alpha } of inks) {
        const ink = resolveColor(color!, tokens);
        expect(ink, `${name} ink`).toBeDefined();
        expect(contrast(blend(ink!, background, alpha), background), `${colorTheme} ${theme} ${name} on ${backgroundName}`)
          .toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
