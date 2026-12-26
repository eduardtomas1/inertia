import { useEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Code2 } from "lucide-react";
import type { EditorId } from "@shared/editor-ids";
import { navigateMenuItems } from "../../../utils/menuKeyboard";
import { closeChatDetailsLayerOnKey, useChatDetailsLayerDismiss, useChatDetailsLayerPosition } from "./chatDetailsLayer";

export interface ChatDetailsEditorOption {
  id: EditorId;
  label: string;
}

interface ChatDetailsEditorMenuProps {
  id: string;
  anchor: HTMLElement;
  options: readonly ChatDetailsEditorOption[];
  current: EditorId;
  onSelect: (editor: EditorId) => void;
  onClose: (restoreFocus: boolean) => void;
}

export function ChatDetailsEditorMenu({ id, anchor, options, current, onSelect, onClose }: ChatDetailsEditorMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const position = useChatDetailsLayerPosition(anchor);
  useChatDetailsLayerDismiss(anchor, menuRef, onClose);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]')?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (closeChatDetailsLayerOnKey(event, onClose)) return;
    navigateMenuItems(event, '[role="menuitemradio"]');
  };

  return createPortal(
    <div
      ref={menuRef}
      id={id}
      role="menu"
      aria-label="Open in editor"
      className="conversation-menu chat-details-editor-menu"
      data-chat-details-layer
      style={{ position: "fixed", top: position.top, right: position.right, left: "auto" }}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="menuitemradio"
          aria-checked={option.id === current}
          onClick={() => onSelect(option.id)}
        >
          <Code2 size={14} aria-hidden="true" />
          <span>{option.label}</span>
          {option.id === current && <Check size={14} aria-hidden="true" className="chat-details-editor-check" />}
        </button>
      ))}
    </div>,
    document.body,
  );
}

