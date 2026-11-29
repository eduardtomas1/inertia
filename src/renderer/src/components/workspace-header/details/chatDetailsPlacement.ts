import { useLayoutEffect, useState, type RefObject } from "react";
import type { ChatDetailsMode } from "./chatDetailsState";

export const CHAT_DETAILS_CARD_WIDTH = 280;
export const CHAT_DETAILS_CARD_GAP = 12;
export const CHAT_DETAILS_CARD_CLEARANCE = 32;
export const CHAT_DETAILS_MIN_DOCKED_HEIGHT = 160;
export const CHAT_DETAILS_MIN_LANE_WIDTH = 640;
const POPOVER_OFFSET = 8;

export interface ChatDetailsLane {
  width: number;
  height: number;
  padding: number;
  minWidth: number;
}

export interface ChatDetailsPlacement {
  mode: ChatDetailsMode;
  top: number;
  right: number;
  maxHeight: number;
}

export function resolveChatDetailsMode(lane: ChatDetailsLane | null): ChatDetailsMode {
  if (!lane) return "popover";
  const fit = lane.width - CHAT_DETAILS_CARD_WIDTH - CHAT_DETAILS_CARD_GAP - CHAT_DETAILS_CARD_CLEARANCE - lane.padding;
  if (fit < lane.minWidth) return "popover";
  return lane.height - CHAT_DETAILS_CARD_GAP * 2 < CHAT_DETAILS_MIN_DOCKED_HEIGHT ? "popover" : "docked";
}

function chatColumn(header: HTMLElement): HTMLElement | null {
  return header.parentElement?.querySelector<HTMLElement>(":scope > .workspace-body .workspace-chat-column") ?? null;
}

function pixels(value: string | undefined): number {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
}

export function measureChatDetailsPlacement(header: HTMLElement, viewportHeight: number): ChatDetailsPlacement {
  const headerBox = header.getBoundingClientRect();
  const column = chatColumn(header);
  const columnBox = column?.getBoundingClientRect() ?? null;
  const right = Math.max(CHAT_DETAILS_CARD_GAP, (columnBox ? headerBox.right - columnBox.right : 0) + CHAT_DETAILS_CARD_GAP);
  const scroll = column?.querySelector<HTMLElement>(":scope > .chat-workspace > .message-scroll") ?? null;
  const transcriptWidth = column ? pixels(getComputedStyle(column).getPropertyValue("--transcript-max-width")) : 0;
  const lane = column && columnBox ? {
    width: columnBox.width,
    height: columnBox.height,
    padding: scroll ? pixels(getComputedStyle(scroll).paddingLeft) : 0,
    minWidth: transcriptWidth > 0 ? Math.min(CHAT_DETAILS_MIN_LANE_WIDTH, transcriptWidth) : CHAT_DETAILS_MIN_LANE_WIDTH,
  } : null;
  const mode = resolveChatDetailsMode(lane);
  if (mode === "docked" && columnBox) {
    return {
      mode,
      top: columnBox.top - headerBox.top + CHAT_DETAILS_CARD_GAP,
      right,
      maxHeight: columnBox.height - CHAT_DETAILS_CARD_GAP * 2,
    };
  }
  return {
    mode,
    top: headerBox.height + POPOVER_OFFSET,
    right,
    maxHeight: Math.max(0, viewportHeight - headerBox.bottom - POPOVER_OFFSET * 2),
  };
}

function samePlacement(left: ChatDetailsPlacement, right: ChatDetailsPlacement): boolean {
  return left.mode === right.mode && left.top === right.top && left.right === right.right && left.maxHeight === right.maxHeight;
}

export function useChatDetailsPlacement(headerRef: RefObject<HTMLElement | null>): ChatDetailsPlacement {
  const [placement, setPlacement] = useState<ChatDetailsPlacement>({ mode: "popover", top: 0, right: CHAT_DETAILS_CARD_GAP, maxHeight: 0 });
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const body = header.parentElement?.querySelector<HTMLElement>(":scope > .workspace-body") ?? null;
    let observedColumn: HTMLElement | null = null;
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => update());
    const update = (): void => {
      const column = chatColumn(header);
      if (column !== observedColumn) {
        if (observedColumn) resizeObserver?.unobserve(observedColumn);
        if (column) resizeObserver?.observe(column);
        observedColumn = column;
      }
      const next = measureChatDetailsPlacement(header, window.innerHeight);
      setPlacement((current) => samePlacement(current, next) ? current : next);
    };
    resizeObserver?.observe(header);
    if (body) resizeObserver?.observe(body);
    const mutationObserver = body && typeof MutationObserver !== "undefined" ? new MutationObserver(update) : null;
    if (body) mutationObserver?.observe(body, { childList: true });
    window.addEventListener("resize", update);
    update();
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [headerRef]);
  return placement;
}
