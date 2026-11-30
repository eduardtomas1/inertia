import { describe, expect, it } from "vitest";

import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH } from "../../src/shared/assistant-citations";
import { resolveAssistantCitationCommentDismissal } from "../../src/renderer/src/utils/assistantCitationCommentDismissal";

describe("resolveAssistantCitationCommentDismissal", () => {
  it("commits typed text when the popover is dismissed by clicking away", () => {
    expect(resolveAssistantCitationCommentDismissal({
      reason: "outside-press",
      draft: "needs a retry",
      savedComment: undefined,
    })).toEqual({ kind: "commit", comment: "needs a retry" });
  });

  it("commits an edited comment when focus leaves the popover", () => {
    expect(resolveAssistantCitationCommentDismissal({
      reason: "focus-out",
      draft: "second thought",
      savedComment: "first thought",
    })).toEqual({ kind: "commit", comment: "second thought" });
  });

  it("keeps the popover open instead of dropping an over-length draft", () => {
    expect(resolveAssistantCitationCommentDismissal({
      reason: "outside-press",
      draft: "x".repeat(ASSISTANT_CITATION_MAX_COMMENT_LENGTH + 1),
      savedComment: undefined,
    })).toEqual({ kind: "keep-open" });
  });

  it("closes without saving on Escape, an untouched draft, or an unchanged comment", () => {
    expect(resolveAssistantCitationCommentDismissal({ reason: "escape-key", draft: "typed", savedComment: undefined })).toEqual({ kind: "close" });
    expect(resolveAssistantCitationCommentDismissal({ reason: "outside-press", draft: null, savedComment: "kept" })).toEqual({ kind: "close" });
    expect(resolveAssistantCitationCommentDismissal({ reason: "focus-out", draft: " kept ", savedComment: "kept" })).toEqual({ kind: "close" });
  });
});
