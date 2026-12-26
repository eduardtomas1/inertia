import { memo, useLayoutEffect } from "react";
import { AssistantCitationSource } from "../citations/AssistantCitationSource";
import { UserMessageText } from "../citations/UserMessageText";
import { markTestStreamingStage } from "../../utils/testStreamingTrace";
import clsx from "clsx";
import type { WorkspaceMediaPreviewTarget } from "@shared/workspace-media-preview";
import type { WorkspaceFileLocation } from "../../utils/workspaceFileReference";
import { type TurnExecutionStreamEntry } from "../../utils/responseTimeline";
import { ResponseMarkdown } from "../ResponseMarkdown";
import { messageContextMenu } from "./messageContextMenu";
import { useTaskCreator } from "../tasks/taskCreation";
import { SentMessageAttachmentList } from "../SentMessageAttachmentList";
import { MessageOrigin } from "./MessageOrigin";
import { WATCHER_NOTE_TITLE } from "../../utils/watcherLinks";
import { StreamingMarkdownText } from "./StreamingMarkdownText";
import { TurnBlockTime } from "./TurnFold";

export type MarkdownRoutingProps = {
  projectRoot: string;
  projectBaseRoot?: string;
  projectId: string;
  conversationId: string;
  defaultCodeWrap: boolean;
  onOpenProjectFile: (
    path: string,
    location?: WorkspaceFileLocation,
    literalPath?: boolean,
    headingId?: string,
  ) => void;
  onPreviewMedia?: (target: WorkspaceMediaPreviewTarget) => void;
};

export const CommentaryRow = memo(function CommentaryRow({
  entry,
  projectRoot,
  projectBaseRoot,
  projectId,
  conversationId,
  defaultCodeWrap,
  onOpenProjectFile,
  onPreviewMedia,
  showTime = false,
}: MarkdownRoutingProps & {
  entry: Extract<TurnExecutionStreamEntry, { kind: "commentary" }>;
  showTime?: boolean;
}): React.JSX.Element {
  const taskCreator = useTaskCreator();
  useLayoutEffect(() => {
    if (entry.streaming && entry.content) {
      markTestStreamingStage("renderer-live-text-commit");
    }
  }, [entry.content, entry.streaming]);
  const timed = showTime && !entry.streaming && entry.message !== null;
  return (
    <article
      className={clsx(
        "turn-commentary-row",
        entry.streaming && "is-streaming",
        entry.answer && "is-answer",
        timed && "has-block-time",
      )}
      aria-label={entry.streaming ? "Live agent update" : entry.answer ? "Agent answer" : "Agent update"}
      data-assistant-commentary-id={entry.message?.id ?? entry.id}
      {...(entry.message && !entry.streaming ? messageContextMenu(entry.message, entry.content, taskCreator) : undefined)}
      tabIndex={entry.message && !entry.streaming ? -1 : undefined}
    >
      {entry.streaming
        ? (
            <div
              className="response-markdown is-streaming is-plain-stream"
              data-stream-renderer="plain-text"
              data-stream-motion="block-fade"
            >
              <StreamingMarkdownText
                content={entry.content}
                projectRoot={projectRoot}
                projectBaseRoot={projectBaseRoot}
                projectId={projectId}
                conversationId={conversationId}
                defaultCodeWrap={defaultCodeWrap}
                onOpenProjectFile={onOpenProjectFile}
                onPreviewMedia={onPreviewMedia}
              />
            </div>
          )
        : (() => {
            const markdown = (
              <ResponseMarkdown
                content={entry.content}
                projectRoot={projectRoot}
                projectBaseRoot={projectBaseRoot}
                projectId={projectId}
                conversationId={conversationId}
                defaultCodeWrap={defaultCodeWrap}
                announceCopyFeedback={entry.message !== null}
                onOpenProjectFile={onOpenProjectFile}
                onPreviewMedia={onPreviewMedia}
              />
            );
            return entry.message
              ? <AssistantCitationSource conversationId={entry.message.conversationId} messageId={entry.message.id}>{markdown}</AssistantCitationSource>
              : markdown;
          })()}
      {timed && <TurnBlockTime createdAt={entry.createdAt} />}
    </article>
  );
});

export function FollowUpRow({
  entry,
}: {
  entry: Extract<TurnExecutionStreamEntry, { kind: "follow-up" }>;
}): React.JSX.Element {
  const taskCreator = useTaskCreator();
  return (
    <article
      className="turn-follow-up-row"
      aria-label={entry.message.watcherNote ? WATCHER_NOTE_TITLE : "Your follow-up"}
      data-follow-up-message-id={entry.message.id}
      tabIndex={-1}
      {...messageContextMenu(entry.message, entry.message.content, taskCreator)}
    >
      {entry.message.watcherNote && <div className="message-meta"><MessageOrigin message={entry.message} /></div>}
      <p><UserMessageText content={entry.message.content} /></p>
      <SentMessageAttachmentList
        attachments={entry.message.attachments}
        label="Follow-up attachments"
      />
    </article>
  );
}
