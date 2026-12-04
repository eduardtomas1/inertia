import { describe, expect, it } from "vitest";

import {
  contrastRatio,
  gamutMapChroma,
  maxChromaAt,
  oklchToHex,
} from "../../scripts/color-palette.mjs";
import {
  ARCHITECTURE,
  FAMILY_SPECS,
  FILL_INK,
  PALETTE_APPEARANCES,
  PALETTE_FAMILIES,
  buildPaletteTokens,
} from "../../scripts/color-theme-spec.mjs";
import {
  buildSwatchTokens,
  renderFiles,
  windowBackground,
} from "../../scripts/generate-color-themes.mjs";
import { WINDOW_BACKGROUND } from "../../src/main/window-appearance";
import { COLOR_THEME_IDS } from "../../src/shared/contracts";
import { readSourceText } from "../helpers/source-text";

const repoFile = (path: string): string =>
  readSourceText(new URL(`../../${path}`, import.meta.url));

function oklchOf(hex: string): { l: number; c: number; h: number } {
  const decode = (value: number): number => {
    const normalized = value / 255;
    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [1, 3, 5].map((offset) =>
    decode(Number.parseInt(hex.slice(offset, offset + 2), 16)));
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  const lightness = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return {
    l: lightness,
    c: Math.hypot(a, bb),
    h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360,
  };
}

const LADDER_ROLES = [
  "app-bg",
  "sidebar-bg",
  "surface",
  "surface-strong",
  "surface-muted",
  "surface-hover",
] as const;

const palette = (family: string, appearance: string): Record<string, string> =>
  Object.fromEntries(buildPaletteTokens(family as never, appearance as never));

type Rgb = readonly [number, number, number];

function rgbOf(color: string): Rgb {
  return [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16)) as unknown as Rgb;
}

function over(top: string, alpha: number, base: Rgb): Rgb {
  return rgbOf(top).map((channel, index) => channel * alpha + base[index]! * (1 - alpha)) as unknown as Rgb;
}

function hexOf(rgb: Rgb): string {
  return `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}

function hueDistance(left: number, right: number): number {
  const difference = Math.abs(left - right) % 360;
  return Math.min(difference, 360 - difference);
}

function auroraStrengths(appearance: string): { peak: number; mid: number; wash: number } {
  const source = repoFile("src/renderer/src/components/sidebar/sidebar-aurora.css")
    .replace(/\/\*[\s\S]*?\*\//gu, "");
  const selector = appearance === "dark" ? ':root[data-theme="dark"] .sidebar-aurora' : ".sidebar-aurora";
  const body = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .find(([, selectors]) => selectors!.trim() === selector)?.[2] ?? "";
  const read = (name: string): number =>
    Number(new RegExp(`--aurora-${name}:\\s*([\\d.]+)%`, "u").exec(body)?.[1]) / 100;
  return { peak: read("peak"), mid: read("mid"), wash: read("wash") };
}

function auroraActivityStates(): { boost: number; tint: number }[] {
  const source = repoFile("src/renderer/src/components/sidebar/sidebar-aurora.css");
  const read = (activity: string, name: string): number =>
    Number(new RegExp(`\\.sidebar-aurora\\[data-activity="${activity}"\\] \\{\\s*--aurora-${name}:\\s*([\\d.]+)%`, "u").exec(source)?.[1]) / 100;
  return [{ boost: 0, tint: 0 }, { boost: read("working", "boost"), tint: 0 }, { boost: 0, tint: read("attention", "tint") }];
}

function brandHoverStrengths(): number[] {
  const styles = repoFile("src/renderer/src/styles.css");
  return [...styles.matchAll(/\.brand-lockup:hover\s*\{\s*background:\s*var\(--([\w-]+)\);/gu)]
    .map(([, token]) => Number(new RegExp(`\\n  --${token}: color-mix\\(in srgb, var\\(--text\\) ([\\d.]+)%, transparent\\);`, "u")
      .exec(styles)?.[1]) / 100);
}

const cases = PALETTE_FAMILIES.flatMap((family) =>
  PALETTE_APPEARANCES.map((appearance) => [family, appearance] as const));

describe("generated color palettes", () => {
  it("keeps the committed palette CSS identical to the generated palette", () => {
    for (const [path, expected] of Object.entries(renderFiles(repoFile))) {
      expect(repoFile(path), `${path} is stale; run npm run generate:color-themes`)
        .toBe(expected);
    }
  });

  it.each(cases)("previews the %s %s canvas the stylesheet paints", (family, appearance) => {
    const tokens = palette(family, appearance);
    const styles = repoFile("src/renderer/src/styles.css");
    expect(styles).toMatch(/\n  --bg: var\(--surface-strong\);/u);
    const preview = Object.fromEntries(buildSwatchTokens(family, appearance));
    expect(preview["theme-preview-canvas"]).toBe(tokens["surface-strong"]);
  });

  it("maps every family onto the five painted neutrals without the unpainted ladder steps", () => {
    const families = repoFile("src/renderer/public/color-themes.css");
    const styles = repoFile("src/renderer/src/styles.css");
    for (const source of [families, styles]) {
      expect(source).not.toMatch(/--(?:app-bg|sidebar-bg|surface-hover):/u);
    }
    expect(styles).toMatch(/\n  --bg: var\(--surface-strong\);\n  --surface-raised: var\(--paper\);/u);
    expect(styles).toMatch(/:root\[data-theme="dark"\] \{[^}]*--surface-raised: var\(--surface-muted\);[^}]*--scrollbar-thumb:[^}]*--shadow-float-alpha: 0\.56;[^}]*--raised-edge:/u);
    expect(families).not.toMatch(/--(?:bg|surface-raised|fill|fill-strong|line|scrollbar-thumb|shadow-float-alpha|raised-edge):/u);
  });

  it.each(PALETTE_FAMILIES)("keeps the %s light accent fill on the light accent and solves a separate dark fill", (family) => {
    const light = palette(family, "light");
    expect([light["accent-fill"], light["accent-fill-hover"], light["accent-fill-text"]])
      .toEqual([light.accent, light["accent-hover"], light["accent-text"]]);
    const dark = palette(family, "dark");
    expect(dark["accent-fill"]).not.toBe(dark.accent);
    expect(oklchOf(dark["accent-fill-text"]!).l).toBeGreaterThan(0.95);
    expect(repoFile("src/renderer/src/styles.css"))
      .toMatch(/\n  --accent-fill: var\(--accent\);\n  --accent-fill-hover: var\(--accent-hover\);\n  --accent-fill-text: var\(--accent-text\);/u);
  });

  it("covers exactly the shipped color theme identities", () => {
    expect([...PALETTE_FAMILIES]).toEqual([...COLOR_THEME_IDS]);
  });

  it("paints the native window with the palette's own canvas", () => {
    expect(WINDOW_BACKGROUND.light).toBe(windowBackground("light"));
    expect(WINDOW_BACKGROUND.dark).toBe(windowBackground("dark"));
  });

  const tintedCases = cases.filter(([family, appearance]) => !FAMILY_SPECS[family]!.appearance?.[appearance]?.ladder);

  it("paints the default dark as true black with a #111 raised tier and keeps the default light near white", () => {
    const dark = palette("inertia", "dark");
    expect([dark.surface, dark["surface-strong"], dark["surface-muted"]]).toEqual(["#000000", "#000000", "#111111"]);
    expect(oklchOf(dark.text!).c).toBeLessThan(0.002);
    const light = palette("inertia", "light");
    expect([light.surface, light["surface-strong"]]).toEqual(["#fafafd", "#fcfcff"]);
    expect(tintedCases.filter(([family]) => family !== "inertia")).toHaveLength(cases.length - 2);
  });

  it.each(tintedCases)("spaces the %s %s elevation ramp evenly in lightness", (family, appearance) => {
    const tokens = palette(family, appearance);
    const ordered = [...LADDER_ROLES]
      .map((role) => oklchOf(tokens[role]!).l)
      .sort((left, right) => left - right);
    const steps = ordered.slice(1).map((value, index) => value - ordered[index]!);
    const span = ordered.at(-1)! - ordered[0]!;
    expect(span, `${family} ${appearance} ramp span`).toBeGreaterThan(0.09);
    expect(Math.max(...steps) / Math.min(...steps), `${family} ${appearance} step evenness`)
      .toBeLessThan(2);
  });

  it.each(cases)("gives the %s %s status roles one lightness and chroma budget", (family, appearance) => {
    const tokens = palette(family, appearance);
    const roles = ["danger", "warning", "status-completed", "status-working"];
    const measured = roles.map((role) => oklchOf(tokens[role]!));
    const lightness = measured.map(({ l }) => l);
    const chroma = measured.map(({ c }) => c);
    expect(Math.max(...lightness) - Math.min(...lightness)).toBeLessThan(0.04);
    expect(Math.max(...chroma) - Math.min(...chroma)).toBeLessThan(0.03);
  });

  it.each(cases)("keeps the %s %s text ramp strictly descending", (family, appearance) => {
    const tokens = palette(family, appearance);
    const surface = tokens.surface!;
    const ratios = ["text", "text-muted"]
      .map((role) => contrastRatio(tokens[role]!, surface));
    expect(ratios[0]).toBeGreaterThan(ratios[1]!);
    expect(ratios[1]).toBeGreaterThanOrEqual(4.5);
    expect(ratios[0]).toBeGreaterThanOrEqual(7);
  });

  it("solves syntax colours against the same ink fill the stylesheet paints code on", () => {
    const fill = /--fill:\s*color-mix\(in srgb, var\(--text\) (?<percent>[\d.]+)%, transparent\)/u
      .exec(repoFile("src/renderer/src/styles.css"))?.groups?.percent;
    expect(Number(fill) / 100).toBe(FILL_INK);
  });

  it.each(cases)("builds the %s %s aurora from the accent and two neighbours at one lightness", (family, appearance) => {
    const tokens = palette(family, appearance);
    const lights = [1, 2, 3].map((index) => oklchOf(tokens[`aurora-${index}`]!));
    const lightness = lights.map(({ l }) => l);
    expect(Math.max(...lightness) - Math.min(...lightness), `${family} ${appearance} aurora lightness`)
      .toBeLessThan(0.012);
    expect(hueDistance(lights[0]!.h, FAMILY_SPECS[family]!.accentHue)).toBeLessThan(6);
    for (const [left, right] of [[0, 1], [0, 2], [1, 2]] as const) {
      expect(hueDistance(lights[left]!.h, lights[right]!.h), `${family} ${appearance} aurora hue spread`)
        .toBeGreaterThan(20);
    }
    for (const { c } of lights) expect(c, `${family} ${appearance} aurora chroma`).toBeGreaterThan(0.06);
  });

  it.each(cases)("keeps the brand name readable over the %s %s aurora", (family, appearance) => {
    const tokens = palette(family, appearance);
    const { peak, mid: restingMid, wash } = auroraStrengths(appearance);
    expect([peak, restingMid, wash].every((strength) => strength > 0 && strength < 1)).toBe(true);
    const states = auroraActivityStates();
    expect(states[1]!.boost).toBeGreaterThan(0);
    expect(states[2]!.tint).toBeGreaterThan(0);
    for (const { boost, tint } of states) {
      const mid = restingMid + boost;
      const [first, restingSecond, third] = [1, 2, 3].map((index) => tokens[`aurora-${index}`]!);
      const second = hexOf(over(tokens["status-approval"]!, tint, rgbOf(restingSecond!)));
      const sidebar = rgbOf(tokens.surface!);
      const washed = over(second!, wash, over(first!, wash, sidebar));
      const hoverStrengths = brandHoverStrengths();
      expect(hoverStrengths).toHaveLength(2);
      expect(hoverStrengths.every((strength) => strength > 0 && strength < 1)).toBe(true);
      for (const light of [first!, second!, third!]) {
        expect(contrastRatio(tokens.text!, hexOf(over(light, peak, washed))), `${family} ${appearance} single light`)
          .toBeGreaterThanOrEqual(4.5);
      }
      for (const far of [third!, first!]) {
        for (const [near, strength] of [[first!, peak], [second!, mid]] as const) {
          const stacked = over(second!, mid, over(near, strength, over(far, mid, washed)));
          for (const hover of [0, ...hoverStrengths]) {
            expect(contrastRatio(tokens.text!, hexOf(over(tokens.text!, hover, stacked))),
              `${family} ${appearance} stacked lights, hover ${hover}, boost ${boost}, tint ${tint}`)
              .toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it("maps out-of-gamut requests by reducing chroma only", () => {
    const requested = { l: 0.5, c: 0.4, h: 150 };
    const mapped = gamutMapChroma(requested);
    expect(mapped.l).toBe(requested.l);
    expect(mapped.h).toBe(requested.h);
    expect(mapped.c).toBeLessThan(requested.c);
    expect(oklchToHex(requested)).toBe(oklchToHex(mapped));
  });

  it("does not leave usable chroma unspent on muted semantic roles", () => {
    for (const [family, appearance] of cases) {
      const tokens = palette(family, appearance);
      const green = oklchOf(tokens["status-completed"]!);
      const budget = ARCHITECTURE[appearance]!.statusChroma as number;
      const reachable = maxChromaAt(green.l, green.h, budget);
      expect(green.c, `${family} ${appearance} status-completed chroma`)
        .toBeGreaterThan(reachable * 0.9);
    }
  });
});
