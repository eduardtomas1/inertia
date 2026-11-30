import type { ReactNode } from "react";

export function AssistantCitationSource({
  conversationId,
  messageId,
  children,
}: {
  conversationId: string;
  messageId: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div
      className="assistant-citation-source"
      data-assistant-citation-source={messageId}
      data-assistant-citation-conversation={conversationId}
    >
      {children}
    </div>
  );
}
