import type { LanguageFn } from "highlight.js";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

import type { SourceLanguage } from "@shared/source-language";

import { createBoundedCache } from "./boundedCache";

const MAX_HIGHLIGHT_CHARS = 50_000;
const MAX_HIGHLIGHT_LINES = 2_000;
const highlightedHtmlCache = createBoundedCache<string | null>(
  500,
  4_000_000,
  (key, html) => key.length + (html?.length ?? 0),
);

interface Grammar {
  readonly define: LanguageFn;
  readonly embeds?: readonly string[];
}

const grammars = new Map<string, Grammar>([
  ["bash", { define: bash }],
  ["css", { define: css }],
  ["diff", { define: diff }],
  ["java", { define: java }],
  ["javascript", { define: javascript, embeds: ["xml", "css"] }],
  ["json", { define: json }],
  ["markdown", { define: markdown, embeds: ["xml"] }],
  ["python", { define: python }],
  ["rust", { define: rust }],
  ["sql", { define: sql }],
  ["typescript", { define: typescript, embeds: ["xml", "css"] }],
  ["xml", { define: xml, embeds: ["css", "javascript"] }],
  ["yaml", { define: yaml }],
]);

function registerGrammar(name: string): boolean {
  if (hljs.getLanguage(name)) return true;
  const grammar = grammars.get(name);
  if (!grammar) return false;
  hljs.registerLanguage(name, grammar.define);
  grammar.embeds?.forEach(registerGrammar);
  return true;
}

function highlightable(
  code: string,
  language: SourceLanguage,
  enabled: boolean,
): language is SourceLanguage & { highlightLanguage: string } {
  return enabled
    && Boolean(language.highlightLanguage)
    && code.length <= MAX_HIGHLIGHT_CHARS
    && code.split("\n", MAX_HIGHLIGHT_LINES + 1).length <= MAX_HIGHLIGHT_LINES
    && registerGrammar(language.highlightLanguage ?? "");
}

export function highlightedSourceHtml(
  code: string,
  language: SourceLanguage,
  enabled = true,
): string | null {
  if (!highlightable(code, language, enabled)) return null;
  const key = `${language.highlightLanguage}\0${code}`;
  const cached = highlightedHtmlCache.get(key);
  if (cached !== undefined) return cached;
  let html: string | null;
  try {
    html = hljs.highlight(code, {
      language: language.highlightLanguage,
      ignoreIllegals: true,
    }).value;
  } catch {
    html = null;
  }
  highlightedHtmlCache.set(key, html);
  return html;
}

/**
 * highlight.js can keep one span open across several lines. Close and reopen
 * those generated spans at each newline so the preview can retain real line
 * elements for exact source navigation without changing the highlighted text.
 */
export function highlightedSourceLines(
  code: string,
  language: SourceLanguage,
  enabled = true,
): string[] | null {
  const html = highlightedSourceHtml(code, language, enabled);
  if (html === null) return null;
  const lines: string[] = [];
  const openSpans: string[] = [];
  let line = "";
  let cursor = 0;
  const tokens = /<span\b[^>]*>|<\/span>|\r?\n/gu;
  for (const match of html.matchAll(tokens)) {
    const token = match[0];
    const index = match.index;
    line += html.slice(cursor, index);
    cursor = index + token.length;
    if (token === "\n" || token === "\r\n") {
      line += "</span>".repeat(openSpans.length);
      lines.push(line);
      line = openSpans.join("");
    } else if (token === "</span>") {
      openSpans.pop();
      line += token;
    } else {
      openSpans.push(token);
      line += token;
    }
  }
  line += html.slice(cursor);
  line += "</span>".repeat(openSpans.length);
  lines.push(line);
  return lines;
}
