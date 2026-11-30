import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { AssistantCitation } from "../../src/shared/assistant-citations";
import {
  isCitableAssistantMessage,
  revealAssistantCitationOnArrival,
} from "../../src/renderer/src/components/response-timeline/useAssistantCitationFocus";
import { dismissAssistantCitationHighlight } from "../../src/renderer/src/utils/assistantCitationHighlight";
import {
  ASSISTANT_CITATION_COPY,
  dismissAssistantCitationNotice,
  readAssistantCitationNotices,
} from "../../src/renderer/src/utils/assistantCitationFocus";
import { findAssistantCitationSourceAnchor } from "../../src/renderer/src/utils/assistantTextSelection";

const citation: AssistantCitation = {
  version: 1,
  conversationId: "chat-arrival",
  messageId: "answer-arrival",
  text: "rerun the migration",
  start: 8,
  end: 27,
  prefix: "Please, ",
  suffix: " before release.",
};

function renderAnswer(text: string) {
  return render(
    <div data-assistant-citation-viewport="chat-arrival">
      <article data-terminal-answer-id="answer-arrival" tabIndex={-1} aria-label="Final assistant answer">
        <div className="assistant-citation-source" data-assistant-citation-source="answer-arrival" data-assistant-citation-conversation="chat-arrival">
          <p>{text}</p>
        </div>
      </article>
    </div>,
  );
}

afterEach(() => {
  dismissAssistantCitationHighlight();
  window.getSelection()?.removeAllRanges();
  for (const notice of readAssistantCitationNotices()) dismissAssistantCitationNotice(notice.id);
});

describe("arriving at a cited response", () => {
  it("marks the exact quote once the timeline focuses its response", async () => {
    renderAnswer("Please, rerun the migration before release.");
    revealAssistantCitationOnArrival(citation, () => null);
    screen.getByRole("article", { name: "Final assistant answer" }).focus();
    const source = document.querySelector<HTMLElement>("[data-assistant-citation-source]")!;
    await waitFor(() => expect(source.dataset.citationHighlighted).toBe("true"));
    if (typeof CSS === "undefined" || !("highlights" in CSS)) {
      expect(window.getSelection()?.toString()).toBe("rerun the migration");
    }
    expect(readAssistantCitationNotices()).toEqual([]);
  });

  it("still shows the response and says the quote changed when it is gone", async () => {
    renderAnswer("Please, deploy straight away.");
    revealAssistantCitationOnArrival(citation, () => null);
    screen.getByRole("article", { name: "Final assistant answer" }).focus();
    await waitFor(() => expect(readAssistantCitationNotices()).toEqual([
      expect.objectContaining({ conversationId: "chat-arrival", ...ASSISTANT_CITATION_COPY.changed }),
    ]));
  });

  it("finds the cited range for an open comment and only cites agent text", () => {
    renderAnswer("Please, rerun the migration before release.");
    const anchor = findAssistantCitationSourceAnchor(document, citation);
    expect(anchor?.range.toString()).toBe("rerun the migration");
    expect(anchor?.viewport.dataset.assistantCitationViewport).toBe("chat-arrival");
    expect(isCitableAssistantMessage({ role: "assistant" })).toBe(true);
    expect(isCitableAssistantMessage({ role: "system", sentToUser: true })).toBe(true);
    expect(isCitableAssistantMessage({ role: "user" })).toBe(false);
    expect(isCitableAssistantMessage({ role: "system" })).toBe(false);
  });
});
