import { describe, expect, it } from "vitest";

import { serializeAssistantCitation, type AssistantCitation } from "../../src/shared/assistant-citations";
import {
  addComposerCitation,
  composeComposerCitations,
  replaceComposerCitation,
  replaceComposerCitationText,
  splitComposerCitations,
} from "../../src/renderer/src/utils/composerCitations";
import { userMessageSegments } from "../../src/renderer/src/components/citations/UserMessageText";

function citation(text: string, overrides: Partial<AssistantCitation> = {}): AssistantCitation {
  return {
    version: 1,
    conversationId: "conversation-1",
    messageId: "message-1",
    text,
    start: 4,
    end: 4 + text.length,
    prefix: "The ",
    suffix: " here.",
    ...overrides,
  };
}

const first = citation("cache per worktree");
const second = citation("rerun the migration", { messageId: "message-2", comment: "Is this safe?" });

describe("composer citation drafts", () => {
  it("keeps citations ahead of the typed text so drafts, queue edits and sends round-trip", () => {
    const value = composeComposerCitations([first, second], "Why?");
    expect(value).toBe(`${serializeAssistantCitation(first)}\n\n${serializeAssistantCitation(second)}\n\nWhy?`);
    expect(splitComposerCitations(value)).toEqual({ citations: [first, second], text: "Why?" });
    expect(composeComposerCitations([], "Only text")).toBe("Only text");
    expect(composeComposerCitations([first], "")).toBe(serializeAssistantCitation(first));
  });

  it("leaves plain drafts and citations written after the text alone", () => {
    const inline = `Compare ${serializeAssistantCitation(first)} with this.`;
    expect(splitComposerCitations("Plain draft")).toEqual({ citations: [], text: "Plain draft" });
    expect(splitComposerCitations(inline)).toEqual({ citations: [], text: inline });
  });

  it("adds a citation once, keeping the typed text, and reports its chip", () => {
    const added = addComposerCitation("Typed first", first);
    expect(added).toEqual({ value: composeComposerCitations([first], "Typed first"), index: 0 });
    expect(addComposerCitation(added.value, { ...first })).toEqual({ value: added.value, index: 0 });
    expect(addComposerCitation(added.value, second).index).toBe(1);
  });

  it("edits a comment, removes a chip and rewrites the typed text without touching the others", () => {
    const value = composeComposerCitations([first, second], "Why?");
    expect(splitComposerCitations(replaceComposerCitation(value, 0, { ...first, comment: "Too slow?" })).citations[0])
      .toEqual({ ...first, comment: "Too slow?" });
    expect(replaceComposerCitation(value, 1, null)).toBe(composeComposerCitations([first], "Why?"));
    expect(replaceComposerCitation(value, 5, null)).toBe(value);
    expect(replaceComposerCitationText(value, "How?")).toBe(composeComposerCitations([first, second], "How?"));
  });

  it("splits a sent message into cards and text without the blank lines between them", () => {
    const content = composeComposerCitations([first, second], "Why?");
    expect(userMessageSegments(content)).toEqual({
      citations: [first, second],
      text: "Why?",
      parts: [
        { kind: "citation", citation: first },
        { kind: "citation", citation: second },
        { kind: "text", text: "Why?" },
      ],
    });
    expect(userMessageSegments("No quote").parts).toEqual([{ kind: "text", text: "No quote" }]);
  });
});
