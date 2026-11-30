import {
  collectAssistantCitations,
  serializeAssistantCitation,
  type AssistantCitation,
} from "@shared/assistant-citations";

export interface ComposerCitationDraft {
  citations: AssistantCitation[];
  text: string;
}

const NO_CITATIONS: AssistantCitation[] = [];
const CITATION_TEXT_SEPARATOR = "\n\n";

export function splitComposerCitations(value: string): ComposerCitationDraft {
  const matches = collectAssistantCitations(value);
  if (matches.length === 0) return { citations: NO_CITATIONS, text: value };
  const citations: AssistantCitation[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (value.slice(cursor, match.start).trim() !== "") break;
    citations.push(match.citation);
    cursor = match.end;
  }
  if (citations.length === 0) return { citations: NO_CITATIONS, text: value };
  const rest = value.slice(cursor);
  return { citations, text: rest.startsWith(CITATION_TEXT_SEPARATOR) ? rest.slice(CITATION_TEXT_SEPARATOR.length) : rest };
}

export function composeComposerCitations(
  citations: readonly AssistantCitation[],
  text: string,
): string {
  if (citations.length === 0) return text;
  const markers = citations.map(serializeAssistantCitation).join("\n\n");
  return text ? `${markers}${CITATION_TEXT_SEPARATOR}${text}` : markers;
}

export function sameAssistantCitationSource(
  left: AssistantCitation,
  right: AssistantCitation,
): boolean {
  return left.conversationId === right.conversationId
    && left.messageId === right.messageId
    && left.start === right.start
    && left.end === right.end
    && left.text === right.text;
}

export function addComposerCitation(
  value: string,
  citation: AssistantCitation,
): { value: string; index: number } {
  const draft = splitComposerCitations(value);
  const existing = draft.citations.findIndex((candidate) => sameAssistantCitationSource(candidate, citation));
  if (existing !== -1) return { value, index: existing };
  const citations = [...draft.citations, citation];
  return { value: composeComposerCitations(citations, draft.text), index: citations.length - 1 };
}

export function replaceComposerCitation(
  value: string,
  index: number,
  citation: AssistantCitation | null,
): string {
  const draft = splitComposerCitations(value);
  if (index < 0 || index >= draft.citations.length) return value;
  const citations = citation
    ? draft.citations.map((candidate, position) => position === index ? citation : candidate)
    : draft.citations.filter((_, position) => position !== index);
  return composeComposerCitations(citations, draft.text);
}

export function replaceComposerCitationText(value: string, text: string): string {
  return composeComposerCitations(splitComposerCitations(value).citations, text);
}
