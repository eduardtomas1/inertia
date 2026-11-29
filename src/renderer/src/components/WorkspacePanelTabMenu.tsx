import { useEffect, useRef, type CSSProperties, type JSX } from "react";

import { navigateMenuItems } from "../utils/menuKeyboard";

export interface WorkspacePanelTabMenuItem {
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}

export function WorkspacePanelTabMenu({
  id,
  label,
  position,
  items,
  setPopover,
}: {
  id: string;
  label: string;
  position: { top: number; left: number };
  items: readonly WorkspacePanelTabMenuItem[];
  setPopover: (node: HTMLDivElement | null) => void;
}): JSX.Element {
  const style = { top: position.top, left: position.left, right: "auto" } satisfies CSSProperties;
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    menuRef.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')
      ?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      ref={(node) => {
        menuRef.current = node;
        setPopover(node);
      }}
      id={id}
      className="header-popover workspace-panel-add-menu workspace-panel-tab-menu"
      role="menu"
      aria-label={label}
      style={style}
      onKeyDown={(event) => navigateMenuItems(event, '[role="menuitem"]:not([aria-disabled="true"])')}
    >
      {items.map((item) => (
        <button
          type="button"
          role="menuitem"
          key={item.label}
          aria-disabled={item.disabled || undefined}
          onClick={() => {
            if (!item.disabled) item.onSelect();
          }}
        >
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
