import { useCallback, useEffect, useState } from "react";

function withConversation(current: Set<string>, conversationId: string): Set<string> {
  return current.has(conversationId) ? current : new Set(current).add(conversationId);
}

export function useSuppressedConversations(detachedConversationIds: ReadonlySet<string>) {
  const [suppressedIds, setSuppressedIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setSuppressedIds((current) => [...detachedConversationIds].reduce(withConversation, current));
  }, [detachedConversationIds]);
  const suppressInMain = useCallback((conversationId: string): void => {
    setSuppressedIds((current) => withConversation(current, conversationId));
  }, []);
  const showInMain = useCallback((conversationId: string): void => {
    setSuppressedIds((current) => {
      if (!current.has(conversationId)) return current;
      const next = new Set(current);
      next.delete(conversationId);
      return next;
    });
  }, []);
  return { suppressedIds, suppressInMain, showInMain };
}

export type SuppressedConversations = ReturnType<typeof useSuppressedConversations>;
