import {
  useEffect,
  useEffectEvent,
  type Dispatch,
  type SetStateAction,
} from "react";

import type { AssistantCitation } from "@shared/assistant-citations";
import type { Conversation } from "@shared/contracts";
import { groupContextIdentity, sameGroupIdentity } from "@shared/conversation-group-context";
import type { GroupContextDraftResult } from "@shared/conversation-group-context-schemas";
import { MAX_CHAT_MESSAGE_CHARS } from "@shared/diff-review";
import type { AssistantCitationSourceAnchor } from "../../utils/assistantTextSelection";
import { registerComposerPrefillTarget, type GroupDraftDelivery } from "../../utils/composerPrefill";
import { insertComposerSkillToken } from "../../utils/composerSkillToken";

interface CurrentValue<T> {
  current: T;
}

interface ComposerPrefillOptions {
  conversation: Conversation;
  groupDraftBusy: boolean;
  flushDraftPersistence: () => void;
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
  conversation,
  groupDraftBusy,
  flushDraftPersistence,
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

  const appendDraft = useEffectEvent((text: string, group?: GroupContextDraftResult): GroupDraftDelivery => {
    if (conversationIdRef.current !== conversation.id || conversation.archivedAt !== null
      || (group && (conversation.group?.id !== group.groupId
        || !sameGroupIdentity(groupContextIdentity(conversation), group.target)))) {
      return "changed";
    }
    if (groupDraftBusy || skipDraftPersistenceRef?.current || !textareaRef.current || textareaRef.current.disabled) return "busy";
    const previous = draftValueRef.current;
    const next = previous ? previous + "\n\n" + text : text;
    if (next.length > MAX_CHAT_MESSAGE_CHARS) return "too-long";
    markEditorChanged(conversation.id);
    draftValueRef.current = next;
    persistDraftChange(conversation.id, previous, next);
    flushDraftPersistence();
    setMessage(next);
    window.requestAnimationFrame(() => {
      const field = textareaRef.current;
      if (field && conversationIdRef.current === conversation.id) {
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      }
    });
    return "inserted";
  });

  useEffect(() => registerComposerPrefillTarget({
    conversationId: () => conversation.id,
    receive: (text) => applyPrefill(text),
    receiveGroupDraft: (draft) => conversation.id === draft.target.conversationId ? appendDraft(draft.text, draft) : "changed",
    receiveReviewDraft: (draft) => conversation.id === draft.conversationId ? appendDraft(draft.text) : "changed",
    receiveCitation: (citation, sourceAnchor) => applyCitation(citation, sourceAnchor),
  }), [conversation.id]);
}
