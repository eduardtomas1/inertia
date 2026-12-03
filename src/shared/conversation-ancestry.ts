import type { ArchivedDelegatedChild, ConversationShell } from "./contracts/app";
import { isListedConversation } from "./conversation-listing";

export const MAX_LISTED_ANCESTOR_HOPS = 16;

type LineageShell = Pick<ConversationShell, "id" | "delegatedFrom" | "relationshipToParent">;

export function nearestListedConversationId(
  conversationId: string | null,
  conversations: ReadonlyMap<string, LineageShell>,
): string | null {
  if (conversationId === null) return null;
  let current = conversations.get(conversationId);
  if (!current) return conversationId;
  const visited = new Set<string>();
  for (let hops = 0; hops <= MAX_LISTED_ANCESTOR_HOPS; hops += 1) {
    if (isListedConversation(current)) return current.id;
    visited.add(current.id);
    const parentId: string | undefined = current.delegatedFrom?.parentConversationId;
    if (parentId === undefined || visited.has(parentId)) return null;
    const parent = conversations.get(parentId);
    if (!parent) return null;
    current = parent;
  }
  return null;
}

export function subagentDescendantCount(
  rootConversationId: string,
  snapshot: {
    readonly conversations: readonly LineageShell[];
    readonly archivedDelegatedChildren?: readonly Pick<ArchivedDelegatedChild, "id" | "delegatedFrom">[];
  },
): number {
  const childrenByParent = new Map<string, string[]>();
  const add = (parentId: string | undefined, childId: string): void => {
    if (!parentId || childId === parentId) return;
    const list = childrenByParent.get(parentId);
    if (list) list.push(childId);
    else childrenByParent.set(parentId, [childId]);
  };
  for (const conversation of snapshot.conversations) {
    if (!isListedConversation(conversation)) {
      add(conversation.delegatedFrom?.parentConversationId, conversation.id);
    }
  }
  for (const child of snapshot.archivedDelegatedChildren ?? []) {
    add(child.delegatedFrom.parentConversationId, child.id);
  }
  const seen = new Set<string>([rootConversationId]);
  let frontier = [rootConversationId];
  let count = 0;
  for (let depth = 0; depth < MAX_LISTED_ANCESTOR_HOPS && frontier.length > 0; depth += 1) {
    const next: string[] = [];
    for (const parentId of frontier) {
      for (const childId of childrenByParent.get(parentId) ?? []) {
        if (seen.has(childId)) continue;
        seen.add(childId);
        count += 1;
        next.push(childId);
      }
    }
    frontier = next;
  }
  return count;
}
