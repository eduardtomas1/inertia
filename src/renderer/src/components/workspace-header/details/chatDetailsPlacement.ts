import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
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

function chatSurface(column: HTMLElement | null): HTMLElement | null {
  return column?.querySelector<HTMLElement>(":scope > .chat-workspace") ?? column;
}

function composerRegion(surface: HTMLElement | null): HTMLElement | null {
  return surface?.querySelector<HTMLElement>(":scope > .composer-region") ?? null;
}

function primarySplitPane(header: HTMLElement): HTMLElement | null {
  return header.parentElement?.querySelector<HTMLElement>(
    ":scope > .workspace-body [data-pane-owner=\"primary\"]",
  ) ?? null;
}

function splitPaneChat(pane: HTMLElement | null): HTMLElement | null {
  return pane?.querySelector<HTMLElement>(":scope > .conversation-pane-chat") ?? null;
}

function splitPanePanel(pane: HTMLElement | null): HTMLElement | null {
  return pane?.querySelector<HTMLElement>(":scope > .workspace-panel") ?? null;
}

function headerComposer(header: HTMLElement, surface: HTMLElement | null): HTMLElement | null {
  const splitChat = surface ? null : splitPaneChat(primarySplitPane(header));
  return composerRegion(surface ?? chatSurface(splitChat));
}

function pixels(value: string | undefined): number {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
}

export function measureChatDetailsPlacement(header: HTMLElement, viewportHeight: number): ChatDetailsPlacement {
  const headerBox = header.getBoundingClientRect();
  const frameBox = header.parentElement?.getBoundingClientRect() ?? headerBox;
  const column = chatColumn(header);
  const surface = chatSurface(column);
  const surfaceBox = surface?.getBoundingClientRect() ?? null;
  const right = Math.max(CHAT_DETAILS_CARD_GAP, frameBox.right - (surfaceBox?.right ?? headerBox.right) + CHAT_DETAILS_CARD_GAP);
  const scroll = column?.querySelector<HTMLElement>(":scope > .chat-workspace > .message-scroll") ?? null;
  const transcriptWidth = column ? pixels(getComputedStyle(column).getPropertyValue("--transcript-max-width")) : 0;
  const lane = surface && surfaceBox ? {
    width: surfaceBox.width,
    height: surfaceBox.height,
    padding: scroll ? pixels(getComputedStyle(scroll).paddingLeft) : 0,
    minWidth: transcriptWidth > 0 ? Math.min(CHAT_DETAILS_MIN_LANE_WIDTH, transcriptWidth) : CHAT_DETAILS_MIN_LANE_WIDTH,
  } : null;
  const mode = resolveChatDetailsMode(lane);
  if (mode === "docked" && surfaceBox) {
    return {
      mode,
      top: surfaceBox.top - frameBox.top + CHAT_DETAILS_CARD_GAP,
      right,
      maxHeight: surfaceBox.height - CHAT_DETAILS_CARD_GAP * 2,
    };
  }
  const composerTop = headerComposer(header, surface)?.getBoundingClientRect().top ?? viewportHeight;
  const bottom = Math.min(viewportHeight, composerTop) - POPOVER_OFFSET;
  return {
    mode,
    top: headerBox.bottom - frameBox.top + POPOVER_OFFSET,
    right,
    maxHeight: Math.max(0, bottom - headerBox.bottom - POPOVER_OFFSET),
  };
}

function samePlacement(left: ChatDetailsPlacement, right: ChatDetailsPlacement): boolean {
  return left.mode === right.mode && left.top === right.top && left.right === right.right && left.maxHeight === right.maxHeight;
}

export interface ChatDetailsPlacementChange {
  previous: ChatDetailsMode;
  next: ChatDetailsMode;
  panelOpened: boolean;
  panelClosed: boolean;
  frameResized: boolean;
}

export function chatDetailsPanelOpen(header: HTMLElement | null): boolean {
  const frame = header?.parentElement;
  if (!header || !frame) return false;
  if (frame.classList.contains("has-right-panel") || frame.classList.contains("has-right-sheet")) return true;
  const panel = chatColumn(header) ? null : splitPanePanel(primarySplitPane(header));
  return Boolean(panel && !panel.hidden);
}

const INITIAL_PLACEMENT: ChatDetailsPlacement = { mode: "popover", top: 0, right: CHAT_DETAILS_CARD_GAP, maxHeight: 0 };
const lastPlacements = new WeakMap<HTMLElement, ChatDetailsPlacement>();

export function useChatDetailsPlacement(
  headerRef: RefObject<HTMLElement | null>,
  onChange?: (change: ChatDetailsPlacementChange) => void,
): ChatDetailsPlacement {
  const [placement, setPlacementState] = useState<ChatDetailsPlacement>(() => {
    const header = headerRef.current;
    if (!header) return INITIAL_PLACEMENT;
    return lastPlacements.get(header) ?? measureChatDetailsPlacement(header, window.innerHeight);
  });
  const setPlacement = useCallback((update: (state: ChatDetailsPlacement) => ChatDetailsPlacement) => {
    setPlacementState((state) => {
      const next = update(state);
      const header = headerRef.current;
      if (header) lastPlacements.set(header, next);
      return next;
    });
  }, [headerRef]);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const frame = header.parentElement;
    const body = frame?.querySelector<HTMLElement>(":scope > .workspace-body") ?? null;
    let observedColumn: HTMLElement | null = null;
    let observedSurface: HTMLElement | null = null;
    let observedComposer: HTMLElement | null = null;
    const observedSplitNodes = new WeakSet<HTMLElement>();
    let last: { mode: ChatDetailsMode; panelOpen: boolean; frameWidth: number; frameHeight: number } | null = null;
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => update());
    const columnObserver = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => update());
    const panelObserver = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => update());
    const observeSplit = (node: HTMLElement | null, panel: boolean): void => {
      if (!node || observedSplitNodes.has(node)) return;
      observedSplitNodes.add(node);
      if (panel) panelObserver?.observe(node, { attributes: true, attributeFilter: ["hidden"] });
      else columnObserver?.observe(node, { childList: true });
    };
    const update = (): void => {
      const column = chatColumn(header);
      if (column !== observedColumn) {
        if (observedColumn) resizeObserver?.unobserve(observedColumn);
        if (column) {
          resizeObserver?.observe(column);
          columnObserver?.observe(column, { childList: true });
        }
        observedColumn = column;
      }
      const surface = chatSurface(column);
      if (surface !== observedSurface) {
        if (observedSurface && observedSurface !== observedColumn) resizeObserver?.unobserve(observedSurface);
        if (surface && surface !== column) {
          resizeObserver?.observe(surface);
          columnObserver?.observe(surface, { childList: true });
        }
        observedSurface = surface;
      }
      if (!column) {
        const pane = primarySplitPane(header);
        const splitChat = splitPaneChat(pane);
        observeSplit(pane, false);
        observeSplit(splitChat, false);
        observeSplit(chatSurface(splitChat), false);
        observeSplit(splitPanePanel(pane), true);
      }
      const composer = headerComposer(header, surface);
      if (composer !== observedComposer) {
        if (observedComposer) resizeObserver?.unobserve(observedComposer);
        if (composer) resizeObserver?.observe(composer);
        observedComposer = composer;
      }
      const next = measureChatDetailsPlacement(header, window.innerHeight);
      const frameBox = frame?.getBoundingClientRect();
      const current = { mode: next.mode, panelOpen: chatDetailsPanelOpen(header), frameWidth: frameBox?.width ?? 0, frameHeight: frameBox?.height ?? 0 };
      const previous = last;
      last = current;
      const frameResized = Boolean(previous && (previous.frameWidth !== current.frameWidth || previous.frameHeight !== current.frameHeight));
      if (previous && (previous.mode !== current.mode || previous.panelOpen !== current.panelOpen || frameResized)) {
        onChangeRef.current?.({
          previous: previous.mode,
          next: current.mode,
          panelOpened: !previous.panelOpen && current.panelOpen,
          panelClosed: previous.panelOpen && !current.panelOpen,
          frameResized,
        });
      }
      setPlacement((state) => samePlacement(state, next) ? state : next);
    };
    resizeObserver?.observe(header);
    if (body) resizeObserver?.observe(body);
    const mutationObserver = typeof MutationObserver === "undefined" ? null : new MutationObserver(update);
    if (body) mutationObserver?.observe(body, { childList: true });
    if (frame) mutationObserver?.observe(frame, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("resize", update);
    update();
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      columnObserver?.disconnect();
      panelObserver?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [headerRef, setPlacement]);
  return placement;
}
