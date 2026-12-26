import { Suspense, type JSX } from "react";

import type { ChatDetailsSource } from "../workspace-header/details/chatDetailsTypes";
import { lazySurface } from "../lazySurface";
import { failedNotice } from "../surfaceFailure";

const DelegatedLineageSection = lazySurface(() => import("./DelegatedLineageSection"), failedNotice("Delegated agents"));

export function DelegatedLineageSlot({ conversationId, source }: {
  conversationId: string;
  source: ChatDetailsSource | null | undefined;
}): JSX.Element | null {
  if (!source || !hasLineage(conversationId, source)) return null;
  return (
    <Suspense fallback={null}>
      <DelegatedLineageSection key={conversationId} conversationId={conversationId} source={source} />
    </Suspense>
  );
}

function hasLineage(conversationId: string, source: ChatDetailsSource): boolean {
  if ((source.nativeAgents?.traces.length ?? 0) > 0) return true;
  if ((source.delegation?.asParent?.tasks.length ?? 0) > 0) return true;
  if (source.archivedChildren?.some(({ delegatedFrom }) => delegatedFrom.parentConversationId === conversationId)) return true;
  return source.conversations.some(({ delegatedFrom }) => delegatedFrom?.parentConversationId === conversationId);
}
