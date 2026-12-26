const APOSTROPHE = "'’‘ʼ";
const APOSTROPHES = new RegExp(`[${APOSTROPHE}]`, "gu");
const FOLDED_WORD = /[\p{L}\p{N}]+/gu;

export const SEARCH_WORD_SOURCE = `[\\p{L}\\p{M}\\p{N}]+(?:[${APOSTROPHE}][\\p{L}\\p{M}\\p{N}]+)*`;

export function foldSearchText(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}+/gu, "").replace(APOSTROPHES, "").toLowerCase();
}

export function searchWords(text: string): string[] {
  return foldSearchText(text).match(FOLDED_WORD) ?? [];
}

export function apostropheInsensitivePattern(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(APOSTROPHES, `[${APOSTROPHE}]`);
}
