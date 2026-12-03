import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ResponseMarkdown } from "../../src/renderer/src/components/ResponseMarkdown";

const css = readFileSync("src/renderer/src/styles.css", "utf8").replace(/\r\n?/gu, "\n");

function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {\n`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("\n}", start));
}

function render(content: string): string {
  return renderToStaticMarkup(createElement(ResponseMarkdown, {
    content,
    projectRoot: "/workspace",
    projectId: "11111111-1111-4111-8111-111111111111",
    defaultCodeWrap: false,
  }));
}

describe("markdown block chrome", () => {
  it("keeps the code toolbar in its own row above the code instead of over it", () => {
    const header = block(".response-code-block > header");
    expect(header).not.toContain("position: absolute");
    expect(header).toContain("min-height: 30px");
    expect(header).toContain("color: color-mix(in srgb, var(--text) 72%, transparent)");
    expect(css).not.toMatch(/\.response-code-block[^{}]*> header > div \{\n\s*opacity: 0/u);
    expect(block(".response-code-block")).toContain("background: var(--code-surface)");
    expect(css).toMatch(/\n\.response-code-block > header button \{\n  min-height: 24px;/u);
    const html = render("```ts\nconst value = 1;\n```");
    expect(html.indexOf("<header")).toBeLessThan(html.indexOf("<pre"));
  });

  it("puts the table actions in a reserved row below the table", () => {
    const toolbar = block(".response-table-toolbar");
    expect(toolbar).not.toContain("position: absolute");
    expect(toolbar).toContain("min-height: 24px");
    expect(toolbar).toContain("opacity: 0");
    expect(css).toContain(".response-table-shell:is(:hover, :focus-within) > .response-table-toolbar {\n  opacity: 1;");
    const html = render("| A | B |\n| --- | --- |\n| 1 | 2 |");
    expect(html.indexOf('class="response-table-toolbar"'))
      .toBeGreaterThan(html.indexOf("</table>"));
    expect(html).not.toContain("<span>Table</span>");
  });

  it("paints the sticky table header with the surface the markdown sits on", () => {
    expect(block(".response-table-scroll th")).toContain("background: var(--markdown-surface, var(--bg));");
    expect(block(".response-details")).toContain("--markdown-surface: var(--surface);");
    expect(block(".file-preview-markdown")).toContain("--markdown-surface: var(--surface-raised);");
    expect(css).toMatch(/\n\.plan-document \{[^}\n]*--markdown-surface: var\(--surface\);[^}\n]*\}/u);
  });

  it("draws the focus ring inside the code and table buttons that the clipped blocks would cut", () => {
    const inset = /\n:is\((?<list>[^{}]*)\):focus-visible \{\n  outline-offset: -2px;\n\}/u.exec(css)?.groups?.list ?? "";
    const selectors = inset.split(",").map((selector) => selector.trim());
    expect(selectors).toContain(".response-code-block > header button");
    expect(selectors).toContain(".response-table-toolbar button");
  });

  it("keeps prose links plain: no file chips, globe marks or default hover titles, and muted language marks", () => {
    const html = render("See [guide](docs/guide.md) and [notes](https://example.com/notes).");
    expect(html).not.toContain('title="Open local file"');
    expect(html).not.toMatch(/<a[^>]*response-web-link[^>]*><svg/u);
    const motion = readFileSync("src/renderer/src/components/BeautifulUiMotion.css", "utf8");
    const chip = motion.slice(motion.indexOf(".response-markdown a.response-project-file-link {"), motion.indexOf("}", motion.indexOf(".response-markdown a.response-project-file-link {")));
    expect(chip).not.toMatch(/border:|background:/u);
    expect(motion).not.toContain("var(--file-language-accent");
    expect(css).toMatch(/\.turn-changed-files \.file-language-icon,\n\.response-code-block > header \[data-language-family\] > svg \{\n  color: var\(--text-muted\);/u);
    expect(block(".response-copy-error")).not.toContain("background");
    expect(block(".response-markdown a")).toContain("font-weight: inherit");
  });
});
