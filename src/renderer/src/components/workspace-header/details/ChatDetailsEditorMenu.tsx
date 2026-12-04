import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Code2 } from "lucide-react";
import type { EditorId } from "@shared/editor-ids";
import { navigateMenuItems } from "../../../utils/menuKeyboard";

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

const MENU_OFFSET = 4;
const VIEWPORT_MARGIN = 8;

export function ChatDetailsEditorMenu({ id, anchor, options, current, onSelect, onClose }: ChatDetailsEditorMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState(() => anchorPosition(anchor));

  useLayoutEffect(() => {
    const update = (): void => setPosition(anchorPosition(anchor));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [anchor]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]')?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || anchor.contains(target)) return;
      onClose(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [anchor, onClose]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      onClose(event.key === "Escape");
      return;
    }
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

function anchorPosition(anchor: HTMLElement): { top: number; right: number } {
  const box = anchor.getBoundingClientRect();
  return {
    top: Math.max(VIEWPORT_MARGIN, box.bottom + MENU_OFFSET),
    right: Math.max(VIEWPORT_MARGIN, window.innerWidth - box.right),
  };
}
