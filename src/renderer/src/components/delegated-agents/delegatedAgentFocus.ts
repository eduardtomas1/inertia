let pendingFocusChildId: string | null = null;

export function requestDelegatedAgentComposerFocus(childConversationId: string): void {
  pendingFocusChildId = childConversationId;
}

export function takeDelegatedAgentComposerFocus(childConversationId: string): boolean {
  if (pendingFocusChildId !== childConversationId) return false;
  pendingFocusChildId = null;
  return true;
}
