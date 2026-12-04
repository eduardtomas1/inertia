import { useEffect, useEffectEvent } from "react";

import {
  registerComposerEditRestoreTarget,
  type ComposerEditDraft,
  type ComposerEditRestoreDetail,
  type ComposerEditRestoreOutcome,
} from "../../utils/composerEditRestore";
import { requestComposerReattach } from "./composerAttachmentReattach";

export function useComposerEditRestore({
  conversationId,
  draft,
  restoreText,
}: {
  conversationId: string;
  draft: () => ComposerEditDraft;
  restoreText: (messageId: string, text: string) => void;
}): void {
  const readDraft = useEffectEvent(draft);
  const restore = useEffectEvent(async (
    detail: ComposerEditRestoreDetail,
  ): Promise<ComposerEditRestoreOutcome> => {
    if (detail.conversationId !== conversationId) return { status: "unavailable" };
    restoreText(detail.messageId, detail.text);
    let attachmentsRestored = 0;
    let attachmentFailure: string | null = null;
    for (const attachment of detail.attachments) {
      const outcome = await requestComposerReattach(conversationId, attachment);
      if (outcome.status === "attached") attachmentsRestored += 1;
      else attachmentFailure ??= outcome.message;
    }
    return { status: "restored", attachmentsRestored, attachmentFailure };
  });
  useEffect(() => registerComposerEditRestoreTarget(conversationId, {
    draft: () => readDraft(),
    restore: async (detail) => await restore(detail),
  }), [conversationId]);
}
