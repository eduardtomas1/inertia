import { useEffect, useLayoutEffect, useState, type KeyboardEvent, type RefObject } from "react";

const LAYER_OFFSET = 4;
const VIEWPORT_MARGIN = 8;

export interface ChatDetailsLayerPosition {
  top: number;
  right: number;
}

function anchorPosition(anchor: HTMLElement): ChatDetailsLayerPosition {
  const box = anchor.getBoundingClientRect();
  return {
    top: Math.max(VIEWPORT_MARGIN, box.bottom + LAYER_OFFSET),
    right: Math.max(VIEWPORT_MARGIN, window.innerWidth - box.right),
  };
}

export function useChatDetailsLayerPosition(anchor: HTMLElement): ChatDetailsLayerPosition {
  const [position, setPosition] = useState(() => anchorPosition(anchor));
  useLayoutEffect(() => {
    const update = (): void => setPosition(anchorPosition(anchor));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [anchor]);
  return position;
}

export function useChatDetailsLayerDismiss(
  anchor: HTMLElement,
  layerRef: RefObject<HTMLElement | null>,
  onClose: (restoreFocus: boolean) => void,
): void {
  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (layerRef.current?.contains(target) || anchor.contains(target)) return;
      onClose(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [anchor, layerRef, onClose]);
}

export function closeChatDetailsLayerOnKey(
  event: KeyboardEvent<HTMLElement>,
  onClose: (restoreFocus: boolean) => void,
): boolean {
  if (event.key !== "Escape" && event.key !== "Tab") return false;
  event.preventDefault();
  event.stopPropagation();
  onClose(event.key === "Escape");
  return true;
}
