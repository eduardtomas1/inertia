import { useMemo, useState } from "react";
import clsx from "clsx";
import type { ResponseTurn } from "../../utils/response-timeline/model";
import { UserMessageText, userMessageSegments } from "../citations/UserMessageText";
import { collapsedUserRequestPreview, shouldCollapseUserRequest } from "../../utils/userRequestPresentation";
import { messageContextMenu } from "../response-timeline/messageContextMenu";
import { useTaskCreator } from "../tasks/taskCreation";
import "./delegated-wake-request.css";

export const DELEGATED_WAKE_SENDER = "Sent by Inertia";

export function DelegatedWakeRequest({ turn, onBeforeToggle, onAfterToggle }: {
  turn: Pick<ResponseTurn, "id" | "userMessage">;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}): React.JSX.Element {
  const taskCreator = useTaskCreator();
  const message = turn.userMessage;
  const segments = useMemo(() => userMessageSegments(message.content), [message.content]);
  const collapsible = shouldCollapseUserRequest(segments.text);
  const [expanded, setExpanded] = useState(false);
  const toggle = (): void => {
    onBeforeToggle?.();
    setExpanded((current) => !current);
    window.requestAnimationFrame(() => onAfterToggle?.());
  };
  return (
    <>
      <p className="delegated-wake-sender" aria-hidden="true">{DELEGATED_WAKE_SENDER}</p>
      <article
        className="message is-user turn-user-request delegated-wake-request"
        aria-label={DELEGATED_WAKE_SENDER}
        data-delegated-wake=""
        data-request-layout="content"
        data-turn-layer="user-request"
        data-turn-request-context={turn.id}
        data-turn-jump-target="request"
        data-message-search-id={message.id}
        tabIndex={-1}
        {...messageContextMenu(message, message.content, taskCreator)}
      >
        <div
          className={clsx("message-body", collapsible && !expanded && "is-collapsed")}
          data-request-content={collapsible ? "collapsible" : "complete"}
        >
          <UserMessageText
            content={message.content}
            collapsedText={collapsible && !expanded ? collapsedUserRequestPreview(segments.text) : undefined}
          />
        </div>
        {collapsible && (
          <button type="button" className="turn-user-request-expand" aria-expanded={expanded} onClick={toggle}>
            {expanded ? "Show less" : "Show full message"}
          </button>
        )}
      </article>
    </>
  );
}
