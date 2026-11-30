import {
  useEffect,
  useEffectEvent,
  type Dispatch,
  type SetStateAction,
} from "react";

import type { AssistantCitation } from "@shared/assistant-citations";
import type { AssistantCitationSourceAnchor } from "../../utils/assistantTextSelection";
import { registerComposerPrefillTarget } from "../../utils/composerPrefill";
import { insertComposerSkillToken } from "../../utils/composerSkillToken";

interface CurrentValue<T> {
  current: T;
}

interface ComposerPrefillOptions {
  conversationIdRef: CurrentValue<string>;
  draftValueRef: CurrentValue<string>;
  markEditorChanged: (conversationId: string) => void;
  persistDraftChange: (
    conversationId: string,
    previous: string,
    next: string,
  ) => void;
  setMessage: Dispatch<SetStateAction<string>>;
  textareaRef: CurrentValue<HTMLTextAreaElement | null>;
  skipDraftPersistenceRef?: CurrentValue<boolean>;
  receiveCitation?: (citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor | null) => boolean;
}

function mergeComposerPrefill(current: string, text: string): string {
  const skillPrefill = /^\$([A-Za-z0-9][A-Za-z0-9._:-]{0,159})\s*$/u.exec(text);
  if (skillPrefill?.[1]) {
    return insertComposerSkillToken(
      current,
      skillPrefill[1],
      current.length,
      current.length,
    ).value;
  }
  return current.trim() ? `${current.trim()}\n\n${text}` : text;
}

export function useComposerPrefill({
  conversationIdRef,
  draftValueRef,
  markEditorChanged,
  persistDraftChange,
  setMessage,
  textareaRef,
  skipDraftPersistenceRef,
  receiveCitation,
}: ComposerPrefillOptions): void {
  const applyPrefill = useEffectEvent((text: string): void => {
    setMessage((current) => {
      const next = mergeComposerPrefill(current, text);
      if (next !== current) {
        markEditorChanged(conversationIdRef.current);
        draftValueRef.current = next;
        if (!skipDraftPersistenceRef?.current) {
          persistDraftChange(conversationIdRef.current, current, next);
        }
      }
      return next;
    });
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  });

  const applyCitation = useEffectEvent((
    citation: AssistantCitation,
    sourceAnchor: AssistantCitationSourceAnchor | null,
  ): boolean => receiveCitation?.(citation, sourceAnchor) ?? false);

  useEffect(() => registerComposerPrefillTarget({
    conversationId: () => conversationIdRef.current,
    receive: (text) => applyPrefill(text),
    receiveCitation: (citation, sourceAnchor) => applyCitation(citation, sourceAnchor),
  }), [conversationIdRef]);
}
