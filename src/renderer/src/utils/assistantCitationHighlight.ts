import type { AssistantCitation } from "@shared/assistant-citations";
import {
  ASSISTANT_CITATION_SOURCE_ATTRIBUTE,
  resolveAssistantCitationRange,
  type AssistantCitationSourceAnchor,
} from "./assistantTextSelection";

const CITATION_HIGHLIGHT_NAME = "inertia-assistant-citation";
const COMMENT_HIGHLIGHT_NAME = "inertia-assistant-citation-comment";
const CITATION_PULSE_DURATION_MS = 650;
const CITATION_HIGHLIGHT_HOLD_MS = 1575;
const CITATION_HIGHLIGHT_FADE_MS = 450;
export const CITATION_HIGHLIGHT_TOTAL_MS =
  1.5 * CITATION_PULSE_DURATION_MS + CITATION_HIGHLIGHT_HOLD_MS + CITATION_HIGHLIGHT_FADE_MS;
const CITATION_HIGHLIGHT_OPACITY = "--assistant-citation-highlight-opacity";
const CITATION_HIGHLIGHT_PEAK = 0.45;
const SETTLE_FRAMES = 12;

function highlightRegistry(): HighlightRegistry | undefined {
  return typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : undefined;
}

export function findCitedSource(
  destination: HTMLElement,
  citation: Pick<AssistantCitation, "conversationId" | "messageId">,
): HTMLElement | null {
  const matches = (element: HTMLElement) =>
    element.dataset.assistantCitationSource === citation.messageId
    && element.dataset.assistantCitationConversation === citation.conversationId;
  if (destination.hasAttribute(ASSISTANT_CITATION_SOURCE_ATTRIBUTE) && matches(destination)) return destination;
  return [...destination.querySelectorAll<HTMLElement>(`[${ASSISTANT_CITATION_SOURCE_ATTRIBUTE}]`)].find(matches) ?? null;
}

let disposeActive: (() => void) | null = null;

export function dismissAssistantCitationHighlight(): void {
  disposeActive?.();
}

function pulseKeyframes(reducedMotion: boolean): Keyframe[] {
  const at = (milliseconds: number) => milliseconds / CITATION_HIGHLIGHT_TOTAL_MS;
  const holdEnd = at(CITATION_HIGHLIGHT_TOTAL_MS - CITATION_HIGHLIGHT_FADE_MS);
  return reducedMotion
    ? [
        { offset: 0, [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
        { offset: holdEnd, [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
        { offset: 1, [CITATION_HIGHLIGHT_OPACITY]: 0 },
      ]
    : [
        { offset: 0, [CITATION_HIGHLIGHT_OPACITY]: 0 },
        { offset: at(CITATION_PULSE_DURATION_MS * 0.5), [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
        { offset: at(CITATION_PULSE_DURATION_MS), [CITATION_HIGHLIGHT_OPACITY]: 0 },
        { offset: at(CITATION_PULSE_DURATION_MS * 1.5), [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
        { offset: holdEnd, [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
        { offset: 1, [CITATION_HIGHLIGHT_OPACITY]: 0 },
      ];
}

function scrollRangeIntoView(range: Range, scrollElement: HTMLElement | null, reducedMotion: boolean): void {
  if (!scrollElement) return;
  const rect = range.getBoundingClientRect();
  const bounds = scrollElement.getBoundingClientRect();
  if (rect.height <= 0 || scrollElement.clientHeight <= 0) return;
  const margin = Math.min(120, scrollElement.clientHeight / 3);
  const visible = rect.top >= bounds.top + 8 && rect.bottom <= bounds.bottom - 8;
  if (visible) return;
  const top = Math.max(0, Math.min(
    scrollElement.scrollHeight - scrollElement.clientHeight,
    scrollElement.scrollTop + rect.top - bounds.top - margin,
  ));
  scrollElement.scrollTo({ top, behavior: reducedMotion ? "auto" : "smooth" });
}

export function highlightAssistantCitationRange(
  source: HTMLElement,
  range: Range,
  scrollElement: HTMLElement | null,
): () => void {
  disposeActive?.();
  const view = source.ownerDocument.defaultView ?? window;
  const reducedMotion = view.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  scrollRangeIntoView(range, scrollElement, reducedMotion);
  const registry = highlightRegistry();
  let highlight: Highlight | null = null;
  let selected: Range | null = null;
  let animation: Animation | null = null;
  let stopped = false;
  if (registry && typeof Highlight !== "undefined") {
    highlight = new Highlight(range);
    registry.set(CITATION_HIGHLIGHT_NAME, highlight);
  } else {
    const selection = source.ownerDocument.getSelection();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
      selected = selection.rangeCount === 1 ? selection.getRangeAt(0) : null;
    }
  }
  source.dataset.citationHighlighted = "true";
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.isComposing) dispose();
  };
  function dispose(): void {
    if (stopped) return;
    stopped = true;
    animation?.cancel();
    view.clearTimeout(timer);
    source.ownerDocument.removeEventListener("keydown", onKeyDown);
    if (highlight && registry?.get(CITATION_HIGHLIGHT_NAME) === highlight) registry.delete(CITATION_HIGHLIGHT_NAME);
    const selection = selected ? source.ownerDocument.getSelection() : null;
    if (selected && selection?.rangeCount === 1 && selection.getRangeAt(0) === selected) selection.removeAllRanges();
    delete source.dataset.citationHighlighted;
    if (disposeActive === dispose) disposeActive = null;
  }
  if (typeof source.animate === "function") {
    animation = source.animate(pulseKeyframes(reducedMotion), {
      duration: CITATION_HIGHLIGHT_TOTAL_MS,
      easing: "ease-in-out",
    });
    animation.id = "inertia-assistant-citation-pulse";
    void animation.finished.then(dispose, () => undefined);
  }
  const timer = view.setTimeout(dispose, CITATION_HIGHLIGHT_TOTAL_MS);
  source.ownerDocument.addEventListener("keydown", onKeyDown);
  disposeActive = dispose;
  return dispose;
}

export function afterTimelineFocusSettles(view: Window, run: () => void): () => void {
  let frames = 0;
  let frame = 0;
  const step = () => {
    frames += 1;
    if (frames >= SETTLE_FRAMES) {
      frame = 0;
      run();
      return;
    }
    frame = view.requestAnimationFrame(step);
  };
  frame = view.requestAnimationFrame(step);
  return () => {
    if (frame !== 0) view.cancelAnimationFrame(frame);
  };
}

export function observeAssistantCitationCommentSource({
  anchor,
  citation,
  onUnavailable,
}: {
  anchor: AssistantCitationSourceAnchor;
  citation: AssistantCitation;
  onUnavailable: () => void;
}): () => void {
  const { source, range, viewport } = anchor;
  const registry = highlightRegistry();
  let highlight: Highlight | null = null;
  let stopped = false;
  const observer = new MutationObserver((records) => {
    if (stopped) return;
    validate(records.some((record) => source.contains(record.target)));
  });
  const dispose = () => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    if (!highlight) return;
    highlight.delete(range);
    if (highlight.size === 0 && registry?.get(COMMENT_HIGHLIGHT_NAME) === highlight) {
      registry.delete(COMMENT_HIGHLIGHT_NAME);
    }
  };
  const unavailable = () => {
    if (stopped) return;
    dispose();
    onUnavailable();
  };
  const validate = (sourceChanged: boolean): boolean => {
    if (!source.isConnected || !viewport.contains(source)) {
      unavailable();
      return false;
    }
    if (
      sourceChanged
      || range.collapsed
      || !source.contains(range.startContainer)
      || !source.contains(range.endContainer)
    ) {
      const repaired = resolveAssistantCitationRange(source, citation);
      if (!repaired) {
        unavailable();
        return false;
      }
      range.setStart(repaired.startContainer, repaired.startOffset);
      range.setEnd(repaired.endContainer, repaired.endOffset);
    }
    return true;
  };

  if (!validate(false)) return dispose;
  if (typeof Highlight !== "undefined" && registry) {
    const existing = registry.get(COMMENT_HIGHLIGHT_NAME);
    highlight = existing ?? new Highlight();
    highlight.add(range);
    if (!existing) registry.set(COMMENT_HIGHLIGHT_NAME, highlight);
  }
  observer.observe(viewport, { childList: true, subtree: true, characterData: true });
  return dispose;
}
