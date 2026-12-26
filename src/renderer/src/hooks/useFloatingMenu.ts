import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

export interface FloatingMenuAnchor {
  x: number;
  y: number;
}

export function useFloatingMenu({ anchor, onDismiss, onSetPopover }: {
  anchor: FloatingMenuAnchor | undefined;
  onDismiss: (reason: "context-change") => void;
  onSetPopover: (node: HTMLDivElement | null) => void;
}): (node: HTMLDivElement | null) => void {
  const menuRef = useRef<HTMLDivElement>(null);
  const setMenuRef = useCallback((node: HTMLDivElement | null) => {
    menuRef.current = node;
    onSetPopover(node);
  }, [onSetPopover]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const position = (): void => {
      const x = anchor?.x ?? 8;
      const y = anchor?.y ?? 8;
      menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
    };
    position();
    window.addEventListener("resize", position);
    menu.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
    return () => window.removeEventListener("resize", position);
  }, [anchor]);

  useEffect(() => {
    const dismissAfterFocusLeaves = (event: FocusEvent): void => {
      const target = event.target;
      if (target instanceof Node && !menuRef.current?.contains(target)) onDismiss("context-change");
    };
    document.addEventListener("focusin", dismissAfterFocusLeaves);
    return () => document.removeEventListener("focusin", dismissAfterFocusLeaves);
  }, [onDismiss]);
  return setMenuRef;
}
