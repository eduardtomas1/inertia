import { createElement, Fragment, type ReactNode } from "react";
import { apostropheInsensitivePattern, searchWords } from "./searchText";

interface PaletteMatchItem {
  id: string;
  label: string;
  detail?: string;
  keywords?: string;
}

function scoreFolded(label: string, detail: string | undefined, needle: string, keywords: string): number {
  const words = searchWords(`${label} ${detail ?? ""} ${keywords}`);
  if (searchWords(label).join(" ").startsWith(needle)) return 4;
  if (words.some((word) => word.startsWith(needle))) return 3;
  return words.join(" ").includes(needle) ? 2 : 0;
}

export function paletteScore(label: string, detail: string | undefined, query: string, keywords = ""): number {
  if (!query.trim()) return 1;
  const needle = searchWords(query).join(" ");
  return needle ? scoreFolded(label, detail, needle, keywords) : 0;
}

export function rankPaletteItems<T extends PaletteMatchItem>(
  items: readonly T[],
  query: string,
  limit?: number,
  wordMatches?: ReadonlySet<string>,
): T[] {
  const needle = searchWords(query).join(" ");
  const score = !query.trim() ? () => 1
    : needle ? (item: T) => scoreFolded(item.label, item.detail, needle, item.keywords ?? "")
      : () => 0;
  return items
    .map((item) => ({ item, rank: score(item) || (wordMatches?.has(item.id) ? 1 : 0) }))
    .filter(({ rank }) => rank > 0)
    .sort((left, right) => right.rank - left.rank)
    .slice(0, limit)
    .map(({ item }) => item);
}

export function Highlight({ text, query }: { text: string; query: string }): ReactNode {
  if (!query.trim()) return text;
  const pattern = new RegExp(apostropheInsensitivePattern(query.trim()), "giu");
  let offset = 0;
  const parts: ReactNode[] = [];
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(offset, match.index), createElement("mark", { key: match.index }, match[0]));
    offset = match.index + match[0].length;
  }
  return createElement(Fragment, null, ...parts, text.slice(offset));
}
