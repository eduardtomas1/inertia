import { Fragment, type ReactNode } from "react";
import {
  assistantCitationLabel,
  collectAssistantCitations,
  withoutAssistantCitationComment,
  type AssistantCitation,
} from "@shared/assistant-citations";
import { useOpenAssistantCitation } from "./AssistantCitationNavigation";
import "./AssistantCitations.css";

const flat = (text: string) => text.replace(/\s+/gu, " ");

export function AssistantCitationCard({ citation }: { citation: AssistantCitation }): React.JSX.Element {
  const open = useOpenAssistantCitation();
  const wholeResponse = citation.prefix === "" && citation.suffix === "";
  const label = assistantCitationLabel(withoutAssistantCitationComment(citation));
  return (
    <span className="assistant-citation-card" data-assistant-citation-card="">
      <button
        type="button"
        className="assistant-citation-card-quote"
        aria-label={`Go to quoted response: ${label}`}
        aria-disabled={open ? undefined : true}
        onClick={() => open?.(citation)}
      >
        <span className="assistant-citation-card-text" dir="auto">
          {wholeResponse ? flat(citation.text) : (
            <>
              {citation.prefix ? `…${flat(citation.prefix)}` : null}
              <mark>{flat(citation.text)}</mark>
              {citation.suffix ? `${flat(citation.suffix)}…` : null}
            </>
          )}
        </span>
      </button>
      {citation.comment ? (
        <span className="assistant-citation-card-comment" dir="auto">{citation.comment}</span>
      ) : null}
    </span>
  );
}

export interface UserMessageSegments {
  citations: AssistantCitation[];
  text: string;
  parts: Array<{ kind: "text"; text: string } | { kind: "citation"; citation: AssistantCitation }>;
}

export function userMessageSegments(content: string): UserMessageSegments {
  const matches = collectAssistantCitations(content);
  if (matches.length === 0) return { citations: [], text: content, parts: [{ kind: "text", text: content }] };
  const parts: UserMessageSegments["parts"] = [];
  let cursor = 0;
  for (const match of matches) {
    const before = content.slice(cursor, match.start).replace(/^\s*\n/u, "").replace(/\n\s*$/u, "");
    if (before.trim()) parts.push({ kind: "text", text: cursor === 0 ? before : before.replace(/^[ \t]+/u, "") });
    parts.push({ kind: "citation", citation: match.citation });
    cursor = match.end;
  }
  const rest = content.slice(cursor).replace(/^\s*\n/u, "").replace(/^[ \t]+/u, "");
  if (rest.trim()) parts.push({ kind: "text", text: rest });
  const text = parts.flatMap((part) => part.kind === "text" ? [part.text] : []).join("\n\n");
  return { citations: matches.map(({ citation }) => citation), text, parts };
}

export function UserMessageText({
  content,
  collapsedText,
}: {
  content: string;
  collapsedText?: string | undefined;
}): ReactNode {
  const segments = userMessageSegments(content);
  if (segments.citations.length === 0) return collapsedText ?? content;
  if (collapsedText !== undefined) {
    return (
      <>
        {segments.citations.map((citation, index) => <AssistantCitationCard key={index} citation={citation} />)}
        <span className="assistant-citation-message-text">{collapsedText}</span>
      </>
    );
  }
  return segments.parts.map((part, index) => (
    <Fragment key={index}>
      {part.kind === "citation"
        ? <AssistantCitationCard citation={part.citation} />
        : <span className="assistant-citation-message-text">{part.text}</span>}
    </Fragment>
  ));
}
