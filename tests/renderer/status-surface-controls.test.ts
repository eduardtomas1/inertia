import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const directory = join(process.cwd(), "src/renderer/src/components/status-surface");
const sources = readdirSync(directory).map((name) => ({ name, text: readFileSync(join(directory, name), "utf8") }));

describe("controls in the status surface", () => {
  it("never use the native disabled state, which would drop keyboard focus when a control becomes unavailable", () => {
    const offenders = sources.flatMap(({ name, text }) =>
      [...text.matchAll(/(?<![\w-])disabled=|:disabled|:enabled/gu)].map((match) => {
        const line = text.slice(0, match.index).split("\n").length;
        return `${name}:${line}`;
      }));
    expect(offenders).toEqual([]);
  });

  it("mark unavailable controls for assistive technology and style them from that mark", () => {
    const css = sources.find(({ name }) => name === "StatusSurface.css")!.text;
    expect(css).toContain('.status-action[aria-disabled="true"]');
    expect(css).toContain('.status-panel-button[aria-disabled="true"]');
    expect(css).toContain('.status-icon-action[aria-disabled="true"]');
    expect(css).toContain('.status-question-option[aria-disabled="true"]');
    const surface = sources.find(({ name }) => name === "StatusSurface.tsx")!.text;
    expect(surface).toContain('Omit<React.ComponentPropsWithRef<"button">, "disabled">');
  });

  it("keep a panel's decisions outside the part that scrolls", () => {
    const css = sources.find(({ name }) => name === "StatusSurface.css")!.text;
    const block = (selector: string): string => css.slice(css.indexOf(`\n${selector} {`)).split("}")[0]!;
    expect(block(".status-panel")).toContain("display: flex");
    expect(block(".status-panel")).toContain("flex-direction: column");
    expect(block(".status-panel")).toContain("max-height: min(52vh, 420px)");
    expect(block(".status-panel")).not.toContain("overflow");
    expect(block(".status-panel-body")).toContain("overflow-y: auto");
    expect(block(".status-panel-body")).toContain("min-height: 0");
    expect(block(".status-panel-footer")).toContain("flex: 0 0 auto");
  });
});
