export interface DictationSelection {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const unspaced = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\uff00-\uff65]/u;

function separator(left: string, right: string): string {
  if (!left || !right || /[\s([{/\u2018\u201c]$/u.test(left) || /^[\s.,;:!?)}\]/\u2019\u201d]/u.test(right)) return "";
  return unspaced.test(left.slice(-1)) && unspaced.test(right[0]) ? "" : " ";
}

export function insertTranscript(initial: DictationSelection, latest: DictationSelection, text: string): DictationSelection {
  const spoken = text.trim();
  if (!spoken) return latest;
  const edited = initial.value !== latest.value;
  const before = edited ? latest.value : initial.value.slice(0, initial.selectionStart);
  const after = edited ? "" : initial.value.slice(initial.selectionEnd);
  const insertion = before + separator(before, spoken) + spoken;
  const keepCaret = edited && latest.selectionStart < latest.value.length;
  return {
    value: insertion + separator(insertion, after) + after,
    selectionStart: keepCaret ? latest.selectionStart : insertion.length,
    selectionEnd: keepCaret ? latest.selectionEnd : insertion.length,
  };
}
