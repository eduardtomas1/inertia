import { Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { withAssistantCitationComment, type AssistantCitation } from "@shared/assistant-citations";
import {
  addComposerCitation,
  replaceComposerCitation,
  replaceComposerCitationText,
  splitComposerCitations,
  type ComposerCitationDraft,
} from "../../utils/composerCitations";
import type { AssistantCitationSourceAnchor } from "../../utils/assistantTextSelection";
import type { ComposerCitationCommentTarget } from "../citations/ComposerCitationChips";
import { lazySurface } from "../lazySurface";
import { failedComposerSurface } from "./composerSurfaceFailure";

const ComposerCitationChips = lazySurface(async () => ({ default: (await import("../citations/ComposerCitationChips")).ComposerCitationChips }), failedComposerSurface("Your quotes"));

interface ComposerCitationActions {
  replaceMessage: (next: string) => void;
  submit: () => Promise<void>;
}

interface ComposerCitations {
  draft: ComposerCitationDraft;
  messageText: string;
  connect: (actions: ComposerCitationActions) => void;
  updateMessageText: (text: string) => void;
  textChanged: (text: string) => string;
  receiveCitation: (citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor | null) => boolean;
  reset: () => void;
  renderChips: (editingQueued: boolean) => ReactNode;
}

export function useComposerCitations(message: string, {
  disabled,
  conversationIdRef,
  textareaRef,
}: {
  disabled: boolean;
  conversationIdRef: RefObject<string>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}): ComposerCitations {
  const draft = useMemo(() => splitComposerCitations(message), [message]);
  const latestMessageRef = useRef(message);
  latestMessageRef.current = message;
  const actionsRef = useRef<ComposerCitationActions | null>(null);
  const pendingSendRef = useRef<string | null>(null);
  const [openComment, setOpenComment] = useState<ComposerCitationCommentTarget | null>(null);
  const reset = useCallback(() => {
    setOpenComment(null);
    pendingSendRef.current = null;
  }, []);

  const replaceDraft = (next: string): void => {
    latestMessageRef.current = next;
    actionsRef.current?.replaceMessage(next);
  };
  const saveComment = (index: number, comment: string): boolean => {
    const current = latestMessageRef.current;
    const citation = splitComposerCitations(current).citations[index];
    if (!citation) return false;
    const next = replaceComposerCitation(current, index, withAssistantCitationComment(citation, comment));
    if (next !== current) replaceDraft(next);
    return true;
  };
  const saveCommentAndSend = (index: number, comment: string): boolean => {
    const before = latestMessageRef.current;
    if (!saveComment(index, comment)) return false;
    if (latestMessageRef.current === before) void actionsRef.current?.submit();
    else pendingSendRef.current = latestMessageRef.current;
    return true;
  };
  const remove = (index: number): void => {
    setOpenComment(null);
    replaceDraft(replaceComposerCitation(latestMessageRef.current, index, null));
  };
  const submitCommitted = useEffectEvent(() => {
    void actionsRef.current?.submit();
  });
  useEffect(() => {
    if (pendingSendRef.current === null || pendingSendRef.current !== message) return;
    pendingSendRef.current = null;
    submitCommitted();
  }, [message]);

  return {
    draft,
    messageText: draft.text,
    connect: (actions) => {
      actionsRef.current = actions;
    },
    updateMessageText: (text) => replaceDraft(replaceComposerCitationText(latestMessageRef.current, text)),
    textChanged: (text) => replaceComposerCitationText(message, text),
    receiveCitation: (citation, sourceAnchor) => {
      if (disabled || citation.conversationId !== conversationIdRef.current) return false;
      const current = latestMessageRef.current;
      const added = addComposerCitation(current, citation);
      const fresh = added.value !== current;
      if (fresh) replaceDraft(added.value);
      setOpenComment({ index: added.index, sourceAnchor, fresh });
      return true;
    },
    reset,
    renderChips: (editingQueued) => draft.citations.length > 0 ? (
      <Suspense fallback={null}>
        <ComposerCitationChips
          citations={draft.citations}
          editingQueued={editingQueued}
          openComment={openComment && openComment.index < draft.citations.length ? openComment : null}
          disabled={disabled}
          onOpenCommentChange={setOpenComment}
          onSaveComment={saveComment}
          onSaveCommentAndSend={saveCommentAndSend}
          onRemove={remove}
          onRestoreFocus={() => window.requestAnimationFrame(() => textareaRef.current?.focus())}
        />
      </Suspense>
    ) : null,
  };
}
