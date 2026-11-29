import { Code2, Folder, Laptop, Plus } from "lucide-react";
import { editorLabel, isEditorId, type EditorId } from "@shared/editor-ids";
import { DelegatedAgentsLineage } from "../../orchestration/DelegatedAgentsLineage";
import { IconButton } from "../../ui";
import type { ChatDetailsCardProps } from "./chatDetailsTypes";
import "./ChatDetailsCard.css";

function openInEditor({ preferredEditor, detectedEditors }: Pick<ChatDetailsCardProps, "preferredEditor" | "detectedEditors">): EditorId | null {
  if (preferredEditor && isEditorId(preferredEditor)) return preferredEditor;
  const detected = detectedEditors?.[0]?.id;
  return detected && isEditorId(detected) ? detected : null;
}

export default function ChatDetailsCard(props: ChatDetailsCardProps): React.JSX.Element {
  const { conversationId, checkoutPath, details, onOpenFolder, onOpenInEditor, onAddAction } = props;
  const checkoutName = checkoutPath?.split(/[\\/]/u).filter(Boolean).at(-1) ?? "";
  const editor = onOpenInEditor ? openInEditor(props) : null;
  return (
    <div className="chat-details-scroll">
      <section className="chat-details-section" aria-label="Workspace">
        <div className="chat-details-row is-static">
          <Laptop size={16} className="chat-details-row-icon" aria-hidden="true" />
          <span className="chat-details-row-label">{checkoutName}</span>
          <IconButton label="Open folder" className="chat-details-row-action" onClick={onOpenFolder}>
            <Folder size={16} aria-hidden="true" />
          </IconButton>
        </div>
        {editor && onOpenInEditor && (
          <button type="button" className="chat-details-row" onClick={() => onOpenInEditor(editor)}>
            <Code2 size={16} className="chat-details-row-icon" aria-hidden="true" />
            <span className="chat-details-row-label">{`Open in ${editorLabel(editor)}`}</span>
          </button>
        )}
        {onAddAction && (
          <button type="button" className="chat-details-row is-muted" onClick={onAddAction}>
            <Plus size={16} className="chat-details-row-icon" aria-hidden="true" />
            <span className="chat-details-row-label">Add project action</span>
          </button>
        )}
      </section>
      {details && (
        <DelegatedAgentsLineage
          conversationId={conversationId}
          conversations={details.conversations}
          openAgent={details.openAgent}
        />
      )}
    </div>
  );
}
