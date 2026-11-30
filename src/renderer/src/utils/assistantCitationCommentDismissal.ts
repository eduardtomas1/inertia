import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH } from "@shared/assistant-citations";

export type AssistantCitationCommentDismissal =
  | { kind: "commit"; comment: string }
  | { kind: "close" }
  | { kind: "keep-open" };

export type AssistantCitationCommentDismissalReason = "escape-key" | "outside-press" | "focus-out" | "none";

export function resolveAssistantCitationCommentDismissal({
  reason,
  draft,
  savedComment,
}: {
  reason: AssistantCitationCommentDismissalReason;
  draft: string | null;
  savedComment: string | undefined;
}): AssistantCitationCommentDismissal {
  if (reason === "escape-key" || draft === null) return { kind: "close" };
  if (draft.trim() === (savedComment ?? "").trim()) return { kind: "close" };
  if (draft.length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH) return { kind: "keep-open" };
  return { kind: "commit", comment: draft };
}
