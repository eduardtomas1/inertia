import { CircleAlert, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  dismissAssistantCitationNotice,
  readAssistantCitationNotices,
  subscribeAssistantCitationNotices,
} from "../../utils/assistantCitationFocus";
import { ASSISTANT_CITATION_COPY } from "../../utils/assistantCitationCopy";
import { IconButton } from "../ui";

const NOTICE_LIFETIME_MS = 8_000;

export function AssistantCitationNotices({
  conversationId,
  scrollElementRef,
}: {
  conversationId: string;
  scrollElementRef: RefObject<HTMLDivElement | null> | undefined;
}): React.JSX.Element | null {
  const notices = useSyncExternalStore(subscribeAssistantCitationNotices, readAssistantCitationNotices, readAssistantCitationNotices);
  const notice = notices.find((candidate) => candidate.conversationId === conversationId) ?? null;
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHost(scrollElementRef?.current?.closest<HTMLElement>(".chat-workspace") ?? null);
  }, [scrollElementRef]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => dismissAssistantCitationNotice(notice.id), NOTICE_LIFETIME_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice || !host) return null;
  return createPortal(
    <div className="assistant-citation-notice error-toast" role="status" aria-live="polite">
      <CircleAlert size={16} aria-hidden="true" />
      <span>
        <strong>{ASSISTANT_CITATION_COPY[notice.kind].title}</strong>
        <small>{ASSISTANT_CITATION_COPY[notice.kind].description}</small>
      </span>
      <IconButton label="Dismiss citation notice" onClick={() => dismissAssistantCitationNotice(notice.id)}>
        <X size={14} />
      </IconButton>
    </div>,
    host,
  );
}
