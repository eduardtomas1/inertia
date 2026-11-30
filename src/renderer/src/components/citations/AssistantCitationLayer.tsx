import type { RefObject } from "react";
import { AssistantCitationNotices } from "./AssistantCitationNotices";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";

export function AssistantCitationLayer({
  conversationId,
  scrollElementRef,
}: {
  conversationId: string;
  scrollElementRef: RefObject<HTMLDivElement | null> | undefined;
}): React.JSX.Element {
  return (
    <>
      <AssistantSelectionToolbar conversationId={conversationId} scrollElementRef={scrollElementRef} />
      <AssistantCitationNotices conversationId={conversationId} scrollElementRef={scrollElementRef} />
    </>
  );
}
