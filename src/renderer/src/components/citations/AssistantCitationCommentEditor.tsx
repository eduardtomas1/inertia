import { useId, useState, type RefObject } from "react";
import {
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  type AssistantCitation,
} from "@shared/assistant-citations";
import { INTERFACE_LOCALE } from "../../lib/locale";

export function AssistantCitationCommentEditor({
  citation,
  editingQueued = false,
  inputRef,
  onSubmit,
  onSubmitAndSend,
  onCancel,
  onDraftChange,
}: {
  citation: AssistantCitation;
  editingQueued?: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onSubmit: (comment: string) => boolean;
  onSubmitAndSend?: (comment: string) => boolean;
  onCancel: () => void;
  onDraftChange?: (comment: string) => void;
}): React.JSX.Element {
  const [comment, setComment] = useState(citation.comment ?? "");
  const descriptionId = useId();
  const tooLong = comment.length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH;
  const submit = () => {
    if (!tooLong) onSubmit(comment);
  };
  const submitAndSend = () => {
    if (!tooLong) (onSubmitAndSend ?? onSubmit)(comment);
  };
  return (
    <div
      className="assistant-citation-comment-editor"
      data-citation-comment-editor="true"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <textarea
        ref={inputRef}
        className="assistant-citation-comment-input"
        aria-label="Comment on selected text"
        aria-describedby={descriptionId}
        aria-invalid={tooLong || undefined}
        placeholder="Add an optional comment..."
        rows={2}
        dir="auto"
        value={comment}
        onChange={(event) => {
          setComment(event.currentTarget.value);
          onDraftChange?.(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          if (event.metaKey || event.ctrlKey) submitAndSend();
          else submit();
        }}
      />
      <span id={descriptionId} className="visually-hidden">
        {editingQueued
          ? "Enter to save the citation comment; Command/Ctrl+Enter to save it and update the queued message; Shift+Enter for a new line."
          : "Enter to save the citation comment; Command/Ctrl+Enter to save and send; Shift+Enter for a new line."}
      </span>
      {tooLong ? (
        <p role="status" className="assistant-citation-comment-limit">
          Comments can contain up to {ASSISTANT_CITATION_MAX_COMMENT_LENGTH.toLocaleString(INTERFACE_LOCALE)} characters.
        </p>
      ) : null}
      <div className="assistant-citation-comment-actions">
        <button
          type="button"
          className="secondary-button"
          tabIndex={-1}
          onPointerDown={(event) => event.preventDefault()}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={tooLong}
          onPointerDown={(event) => event.preventDefault()}
          onClick={submit}
        >
          {tooLong ? "Shorten comment" : "Save"}
        </button>
      </div>
    </div>
  );
}
