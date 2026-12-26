import { useEffect, useLayoutEffect, type RefObject } from "react";

import { calculateComposerPopoverPlacement, type PopoverRect, type PopoverSize } from "../../../utils/composerPopoverPlacement";

const LAYER_OFFSET = 4;
const VIEWPORT_MARGIN = 8;

export interface ChatDetailsLayerPlacement {
  top: number;
  left: number;
  maxHeight: number;
}

export function chatDetailsLayerPlacement(
  trigger: PopoverRect,
  layer: PopoverSize,
  viewport: PopoverSize,
): ChatDetailsLayerPlacement {
  const { top, maxHeight } = calculateComposerPopoverPlacement({
    trigger,
    boundary: { top: 0, left: 0, right: viewport.width, bottom: viewport.height },
    popover: layer,
    preferredVertical: "below",
    gap: LAYER_OFFSET,
    padding: VIEWPORT_MARGIN,
  });
  const furthestLeft = Math.max(VIEWPORT_MARGIN, viewport.width - VIEWPORT_MARGIN - layer.width);
  return {
    top,
    left: Math.min(Math.max(VIEWPORT_MARGIN, Math.round(trigger.right - layer.width)), furthestLeft),
    maxHeight,
  };
}

function fullHeight(element: HTMLElement): number {
  return element.scrollHeight + element.offsetHeight - element.clientHeight;
}

function layerSize(layer: HTMLElement): PopoverSize {
  const surface = layer.firstElementChild instanceof HTMLElement ? layer.firstElementChild : null;
  return {
    width: layer.offsetWidth,
    height: Math.max(fullHeight(layer), surface ? fullHeight(surface) : 0),
  };
}

function anchorInView(anchor: HTMLElement): boolean {
  const scroller = anchor.closest(".chat-details-scroll");
  if (!scroller) return true;
  const view = scroller.getBoundingClientRect();
  const box = anchor.getBoundingClientRect();
  return box.bottom > view.top && box.top < view.bottom;
}

export function useChatDetailsLayer(
  anchor: HTMLElement,
  layerRef: RefObject<HTMLElement | null>,
  onClose: (restoreFocus: boolean) => void,
): void {
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const place = (): void => {
      const placement = chatDetailsLayerPlacement(
        anchor.getBoundingClientRect(),
        layerSize(layer),
        { width: window.innerWidth, height: window.innerHeight },
      );
      layer.style.top = `${placement.top}px`;
      layer.style.left = `${placement.left}px`;
      layer.style.maxHeight = `${placement.maxHeight}px`;
    };
    const follow = (event: Event): void => {
      if (event.target instanceof Node && layer.contains(event.target)) return;
      if (anchorInView(anchor)) place();
      else onClose(false);
    };
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", follow, true);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(layer);
    if (layer.firstElementChild) observer?.observe(layer.firstElementChild);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", follow, true);
      observer?.disconnect();
    };
  }, [anchor, layerRef, onClose]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (layerRef.current?.contains(target) || anchor.contains(target)) return;
      onClose(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" && event.key !== "Tab") return;
      const focusInLayer = layerRef.current?.contains(document.activeElement) ?? false;
      if (event.key === "Escape" || focusInLayer) {
        event.preventDefault();
        event.stopPropagation();
      }
      onClose(event.key === "Escape" || focusInLayer);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [anchor, layerRef, onClose]);
}
