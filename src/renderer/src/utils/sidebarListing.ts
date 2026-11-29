import type { ConversationShell } from "@shared/contracts";
import { nearestListedConversationId } from "@shared/conversation-ancestry";
import { isListedConversation } from "@shared/conversation-listing";
import type { SidebarThreadView } from "./sidebarModel";

type ListingShell = Pick<ConversationShell, "id" | "delegatedFrom" | "archivedAt" | "pendingApproval">;

const EMPTY_IDS: ReadonlySet<string> = new Set();
const approvalViews = new WeakMap<SidebarThreadView, SidebarThreadView>();

function shellsById<Shell extends ListingShell>(conversations: readonly Shell[]): ReadonlyMap<string, Shell> {
  return new Map(conversations.map((conversation) => [conversation.id, conversation]));
}

export function sidebarHighlightedConversationId(
  conversations: readonly ListingShell[],
  activeConversationId: string | null,
): string | null {
  if (activeConversationId === null) return null;
  const active = conversations.find(({ id }) => id === activeConversationId);
  if (!active || isListedConversation(active)) return activeConversationId;
  return nearestListedConversationId(activeConversationId, shellsById(conversations));
}

export function delegatedApprovalConversationIds(conversations: readonly ListingShell[]): ReadonlySet<string> {
  let byId: ReadonlyMap<string, ListingShell> | undefined;
  let flagged: Set<string> | undefined;
  for (const conversation of conversations) {
    if (isListedConversation(conversation) || !conversation.pendingApproval || conversation.archivedAt !== null) continue;
    byId ??= shellsById(conversations);
    const target = nearestListedConversationId(conversation.id, byId);
    if (target === null || target === conversation.id) continue;
    (flagged ??= new Set()).add(target);
  }
  return flagged ?? EMPTY_IDS;
}

export function withDelegatedApprovals(
  views: ReadonlyMap<string, SidebarThreadView>,
  flagged: ReadonlySet<string>,
): ReadonlyMap<string, SidebarThreadView> {
  if (flagged.size === 0) return views;
  const next = new Map(views);
  for (const conversationId of flagged) {
    const view = views.get(conversationId);
    if (!view || view.status === "approval") continue;
    let overlay = approvalViews.get(view);
    if (!overlay) {
      overlay = { ...view, status: "approval", needsAttention: true };
      approvalViews.set(view, overlay);
    }
    next.set(conversationId, overlay);
  }
  return next;
}

export function listedThreadViews(
  conversations: readonly Pick<ConversationShell, "id">[],
  views: ReadonlyMap<string, SidebarThreadView>,
): SidebarThreadView[] {
  return conversations.flatMap(({ id }) => {
    const view = views.get(id);
    return view ? [view] : [];
  });
}
