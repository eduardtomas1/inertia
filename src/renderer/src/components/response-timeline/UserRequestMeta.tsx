import { useState } from "react";
import { formatFullDateTime, formatMessageTime } from "../../lib/format";
import { useCopiedState } from "../../hooks/useCopiedState";
import { InertiaMorphIcon } from "../motion/InertiaMorphIcon";
import { checkMorphIcon, copyMorphIcon } from "../motion/lucideMorphData";
import { TooltipButton } from "../TooltipButton";
import { TooltipText } from "../TooltipText";
import { EditFromHereAction, type EditFromHereTarget } from "./EditFromHereAction";
import "./TurnFooter.css";

export function UserRequestMeta({
  content,
  createdAt,
  showTime,
  edit = null,
}: {
  content: string;
  createdAt: string;
  showTime: boolean;
  edit?: EditFromHereTarget | null;
}): React.JSX.Element {
  const { copied, error, copy } = useCopiedState();
  const [editing, setEditing] = useState(false);
  const label = error ? "Copy failed" : copied ? "Message copied" : "Copy message";
  return (
    <div
      className="turn-user-request-meta"
      data-turn-layer="user-request-meta"
      data-editing={editing || undefined}
    >
      {showTime && (
        <TooltipText className="turn-user-request-time" tooltip={formatFullDateTime(createdAt)}>
          <time dateTime={createdAt}>{formatMessageTime(createdAt)}</time>
        </TooltipText>
      )}
      {edit && <EditFromHereAction target={edit} onPhaseChange={setEditing} />}
      <TooltipButton
        className="turn-user-request-copy turn-user-request-action"
        tooltip={label}
        aria-label={label}
        onClick={() => void copy(content)}
      >
        <InertiaMorphIcon
          icon={copied ? checkMorphIcon : copyMorphIcon}
          iconState={copied ? "copied" : "copy"}
          size={14}
        />
      </TooltipButton>
      <span className="visually-hidden" role="status" aria-live="polite">
        {copied ? "Message copied." : ""}
      </span>
      {error && <span className="visually-hidden" role="alert">{error}</span>}
    </div>
  );
}
