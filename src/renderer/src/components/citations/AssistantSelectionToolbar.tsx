import { Quote } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  serializeAssistantCitation,
  type AssistantCitation,
} from "@shared/assistant-citations";
import { MAX_CHAT_MESSAGE_CHARS } from "@shared/diff-review";
import {
  captureAssistantTextSelection,
  type AssistantCitationSourceAnchor,
} from "../../utils/assistantTextSelection";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionActionPosition,
  type SelectionActionPoint,
} from "../../utils/selectionActions";
import { requestComposerCitation } from "../../utils/composerPrefill";
import { ASSISTANT_CITATION_COPY, showAssistantCitationNotice } from "../../utils/assistantCitationFocus";
import "./AssistantCitations.css";

export function assistantCitationTooLong(citation: AssistantCitation): boolean {
  return citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH
    || serializeAssistantCitation(citation).length > MAX_CHAT_MESSAGE_CHARS;
}

function clipsOverflow(value: string): boolean {
  return value !== "" && value !== "visible";
}

function selectionVisible(range: Range, viewport: HTMLElement, viewportRect: DOMRect): boolean {
  const common = range.commonAncestorContainer;
  const walker = document.createTreeWalker(common, NodeFilter.SHOW_TEXT);
  let node = common.nodeType === Node.TEXT_NODE ? common : walker.nextNode();
  for (; node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    if (node.parentElement && getComputedStyle(node.parentElement).userSelect === "none") continue;
    const fragment = document.createRange();
    fragment.selectNodeContents(node);
    if (node === range.startContainer) fragment.setStart(node, range.startOffset);
    if (node === range.endContainer) fragment.setEnd(node, range.endOffset);
    if (!fragment.toString().trim()) continue;
    const lines = Array.from(fragment.getClientRects());
    if (!lines.some((line) => isSelectionRectVisible(line, [viewportRect]))) continue;
    const clips: Pick<DOMRect, "left" | "right" | "top" | "bottom">[] = [viewportRect];
    for (let element = node.parentElement; element && element !== viewport; element = element.parentElement) {
      const style = getComputedStyle(element);
      const clipX = clipsOverflow(style.overflowX);
      const clipY = clipsOverflow(style.overflowY);
      if (!clipX && !clipY) continue;
      const bounds = element.getBoundingClientRect();
      const left = bounds.left + element.clientLeft;
      const top = bounds.top + element.clientTop;
      clips.push({
        left: clipX ? left : -Infinity,
        right: clipX ? left + element.clientWidth : Infinity,
        top: clipY ? top : -Infinity,
        bottom: clipY ? top + element.clientHeight : Infinity,
      });
    }
    if (lines.some((line) => isSelectionRectVisible(line, clips))) return true;
  }
  return false;
}

export function AssistantSelectionToolbar({
  conversationId,
  scrollElementRef,
}: {
  conversationId: string;
  scrollElementRef: RefObject<HTMLDivElement | null> | undefined;
}): React.JSX.Element | null {
  const [selection, setSelection] = useState<{
    citation: AssistantCitation;
    position: SelectionActionPoint;
    sourceAnchor: AssistantCitationSourceAnchor;
  } | null>(null);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const toolbarRef = useRef<HTMLButtonElement>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);

  useEffect(() => {
    setViewport(scrollElementRef?.current ?? null);
  }, [scrollElementRef]);

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const rect = toolbar.getBoundingClientRect();
    toolbar.style.left = `${Math.max(8, Math.min(selection.position.x, window.innerWidth - rect.width - 8))}px`;
    toolbar.style.top = `${Math.max(8, Math.min(selection.position.y, window.innerHeight - rect.height - 8))}px`;
  }, [selection]);

  useEffect(() => {
    if (!viewport) return;
    const clear = () => setSelection(null);
    const update = (pointer: SelectionActionPoint | null) => {
      const captured = captureAssistantTextSelection(viewport, window.getSelection());
      const messageId = captured?.source.dataset.assistantCitationSource;
      const owner = captured?.source.dataset.assistantCitationConversation;
      if (!captured || !messageId || owner !== conversationId) {
        clear();
        return;
      }
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRectVisible(rect, [viewportRect]) || !selectionVisible(captured.range, viewport, viewportRect)) {
        clear();
        return;
      }
      const rects = captured.range.getClientRects();
      const pointerOnText = pointer !== null && Array.from(rects).some((line) =>
        pointer.x >= line.left - 8
        && pointer.x <= line.right + 8
        && pointer.y >= line.top - 8
        && pointer.y <= line.bottom + 8);
      setSelection({
        sourceAnchor: { source: captured.source, range: captured.range, viewport },
        citation: { version: 1, conversationId, messageId, ...captured.selector },
        position: resolveSelectionActionPosition({
          bounds: viewportRect,
          selectionRect: rects.item(rects.length - 1) ?? rect,
          pointer: pointerOnText ? pointer : null,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        }),
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    const focusActions = (event: KeyboardEvent) => {
      const toolbar = toolbarRef.current;
      if (
        event.key !== "Tab"
        || event.shiftKey
        || event.altKey
        || event.ctrlKey
        || event.metaKey
        || event.isComposing
        || event.defaultPrevented
        || !toolbar
        || toolbar.contains(event.target as Node)
        || toolbar.getAttribute("aria-disabled") === "true"
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      toolbar.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", focusActions, true);
    document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      document.removeEventListener("keydown", focusActions, true);
      document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [conversationId, viewport]);

  if (!selection) return null;
  const tooLong = assistantCitationTooLong(selection.citation);
  const dismiss = () => {
    actionsRef.current?.cancel();
    setSelection(null);
  };
  const cite = () => {
    if (tooLong) return;
    const inserted = requestComposerCitation({
      conversationId,
      citation: selection.citation,
      sourceAnchor: selection.sourceAnchor,
    });
    if (!inserted) {
      showAssistantCitationNotice([conversationId], ASSISTANT_CITATION_COPY.composerUnavailable);
      return;
    }
    window.getSelection()?.removeAllRanges();
    dismiss();
  };
  return createPortal(
    <button
      ref={toolbarRef}
      type="button"
      className="assistant-citation-action"
      aria-disabled={tooLong || undefined}
      aria-label={tooLong ? "Selection is too long to cite" : "Cite selection in composer"}
      data-too-long={tooLong || undefined}
      style={{ left: selection.position.x, top: selection.position.y }}
      onPointerDown={(event) => event.preventDefault()}
      onClick={cite}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <Quote size={14} aria-hidden="true" />
      <span>{tooLong ? "Shorten selection" : "Cite"}</span>
    </button>,
    document.body,
  );
}
