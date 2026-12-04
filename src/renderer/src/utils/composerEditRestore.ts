import type { ConversationAttachmentGalleryItem } from "@shared/conversation-attachment-gallery";

export interface ComposerEditRestoreDetail {
  conversationId: string;
  messageId: string;
  text: string;
  attachments: readonly ConversationAttachmentGalleryItem[];
}

export interface ComposerEditDraft {
  text: boolean;
  extras: boolean;
}

export type ComposerEditRestoreOutcome =
  | { status: "restored"; attachmentsRestored: number; attachmentFailure: string | null }
  | { status: "unavailable" };

export interface ComposerEditRestoreTarget {
  draft: () => ComposerEditDraft;
  restore: (detail: ComposerEditRestoreDetail) => Promise<ComposerEditRestoreOutcome>;
}

const EMPTY_DRAFT: ComposerEditDraft = { text: false, extras: false };
const targets = new Map<string, ComposerEditRestoreTarget[]>();

export function registerComposerEditRestoreTarget(
  conversationId: string,
  target: ComposerEditRestoreTarget,
): () => void {
  const list = targets.get(conversationId) ?? [];
  list.push(target);
  targets.set(conversationId, list);
  return () => {
    const current = targets.get(conversationId);
    if (!current) return;
    const index = current.lastIndexOf(target);
    if (index >= 0) current.splice(index, 1);
    if (current.length === 0) targets.delete(conversationId);
  };
}

export function composerEditDraft(conversationId: string): ComposerEditDraft {
  return targets.get(conversationId)?.at(-1)?.draft() ?? EMPTY_DRAFT;
}

export async function requestComposerEditRestore(
  detail: ComposerEditRestoreDetail,
): Promise<ComposerEditRestoreOutcome> {
  const target = targets.get(detail.conversationId)?.at(-1);
  if (!target) return { status: "unavailable" };
  return await target.restore(detail);
}
