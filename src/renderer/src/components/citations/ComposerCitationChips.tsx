import { Pencil, Quote, X } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  assistantCitationLabel,
  serializeAssistantCitation,
  type AssistantCitation,
} from "@shared/assistant-citations";
import {
  findAssistantCitationSourceAnchor,
  type AssistantCitationSourceAnchor,
} from "../../utils/assistantTextSelection";
import {
  resolveAssistantCitationCommentDismissal,
  type AssistantCitationCommentDismissalReason,
} from "../../utils/assistantCitationCommentDismissal";
import { observeAssistantCitationCommentSource } from "../../utils/assistantCitationHighlight";
import { useOpenAssistantCitation } from "./AssistantCitationNavigation";
import { AssistantCitationCommentEditor } from "./AssistantCitationCommentEditor";
import "./AssistantCitations.css";

export interface ComposerCitationCommentTarget {
  index: number;
  sourceAnchor: AssistantCitationSourceAnchor | null;
  fresh: boolean;
}

export interface ComposerCitationChipsProps {
  citations: readonly AssistantCitation[];
  openComment: ComposerCitationCommentTarget | null;
  disabled?: boolean;
  editingQueued?: boolean;
  onOpenCommentChange: (target: ComposerCitationCommentTarget | null) => void;
  onSaveComment: (index: number, comment: string) => boolean;
  onSaveCommentAndSend: (index: number, comment: string) => boolean;
  onRemove: (index: number) => void;
  onRestoreFocus: () => void;
}

const POPOVER_GAP = 6;
const VIEWPORT_PADDING = 8;

type ClientBox = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

export function citationAnchorBox(
  rects: readonly ClientBox[],
  fallback: ClientBox,
  bounds: Pick<DOMRect, "left" | "right">,
): ClientBox {
  const rect = rects.filter((candidate) => candidate.right > candidate.left).at(-1) ?? fallback;
  const left = Math.min(Math.max(rect.left, bounds.left), bounds.right);
  const right = Math.max(Math.min(rect.right, bounds.right), left);
  return { left, right, top: rect.top, bottom: rect.bottom };
}

function anchorRect(anchor: AssistantCitationSourceAnchor): ClientBox {
  return citationAnchorBox(
    Array.from(anchor.range.getClientRects()),
    anchor.range.getBoundingClientRect(),
    anchor.viewport.getBoundingClientRect(),
  );
}

export function placeCitationCommentPopover(
  trigger: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  popover: { width: number; height: number },
  viewport: { width: number; height: number },
  side: "top" | "bottom",
  bounds: Pick<DOMRect, "left" | "right"> = { left: 0, right: viewport.width },
): { left: number; top: number; side: "top" | "bottom" } {
  const fitsBelow = trigger.bottom + POPOVER_GAP + popover.height <= viewport.height - VIEWPORT_PADDING;
  const fitsAbove = trigger.top - POPOVER_GAP - popover.height >= VIEWPORT_PADDING;
  const resolved = side === "bottom" ? (fitsBelow || !fitsAbove ? "bottom" : "top") : (fitsAbove || !fitsBelow ? "top" : "bottom");
  const top = resolved === "bottom"
    ? trigger.bottom + POPOVER_GAP
    : trigger.top - POPOVER_GAP - popover.height;
  const minLeft = Math.max(VIEWPORT_PADDING, bounds.left + VIEWPORT_PADDING);
  const maxLeft = Math.max(minLeft, Math.min(viewport.width, bounds.right) - popover.width - VIEWPORT_PADDING);
  const left = Math.max(
    VIEWPORT_PADDING,
    Math.min(
      Math.min(Math.max(trigger.right - popover.width, minLeft), maxLeft),
      viewport.width - popover.width - VIEWPORT_PADDING,
    ),
  );
  return {
    left,
    top: Math.max(VIEWPORT_PADDING, Math.min(top, viewport.height - popover.height - VIEWPORT_PADDING)),
    side: resolved,
  };
}

function CitationCommentPopover({
  citation,
  index,
  target,
  editingQueued,
  triggerRef,
  settleRef,
  onOpenCommentChange,
  onSaveComment,
  onSaveCommentAndSend,
  onRemove,
  onRestoreFocus,
}: {
  citation: AssistantCitation;
  index: number;
  target: ComposerCitationCommentTarget;
  editingQueued: boolean;
  triggerRef: React.RefObject<HTMLElement | null>;
  settleRef: React.RefObject<((reason: AssistantCitationCommentDismissalReason) => boolean) | null>;
} & Pick<ComposerCitationChipsProps, "onOpenCommentChange" | "onSaveComment" | "onSaveCommentAndSend" | "onRemove" | "onRestoreFocus">): React.JSX.Element {
  const popupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const draftRef = useRef<string | null>(null);
  const [unavailableAnchor, setUnavailableAnchor] = useState<AssistantCitationSourceAnchor | null>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    side: "top" | "bottom";
    anchored: "source" | "chip";
  } | null>(null);
  const activeAnchor = target.sourceAnchor && target.sourceAnchor !== unavailableAnchor ? target.sourceAnchor : null;

  const close = (restoreFocus: boolean) => {
    onOpenCommentChange(null);
    if (restoreFocus) onRestoreFocus();
  };
  const cancel = () => {
    if (target.fresh) onRemove(index);
    close(true);
  };
  const settle = (reason: AssistantCitationCommentDismissalReason): boolean => {
    const dismissal = resolveAssistantCitationCommentDismissal({
      reason,
      draft: draftRef.current,
      savedComment: citation.comment,
    });
    if (dismissal.kind === "keep-open") return false;
    if (dismissal.kind === "commit") onSaveComment(index, dismissal.comment);
    close(false);
    return true;
  };
  const settleOutside = useEffectEvent(() => settle("outside-press"));
  useLayoutEffect(() => {
    settleRef.current = settle;
    return () => {
      if (settleRef.current === settle) settleRef.current = null;
    };
  });

  const onSourceUnavailable = useEffectEvent(() => {
    if (target.sourceAnchor) setUnavailableAnchor(target.sourceAnchor);
  });
  useEffect(() => {
    if (!activeAnchor) return;
    return observeAssistantCitationCommentSource({
      anchor: activeAnchor,
      citation,
      onUnavailable: onSourceUnavailable,
    });
  }, [activeAnchor, citation]);

  const reposition = useEffectEvent(() => {
    const popup = popupRef.current;
    if (!popup) return;
    const transcript = activeAnchor?.viewport.getBoundingClientRect();
    const source = activeAnchor && transcript ? anchorRect(activeAnchor) : null;
    const onSource = source !== null && transcript !== undefined
      && source.bottom > transcript.top && source.top < transcript.bottom;
    const chip = triggerRef.current;
    const trigger = onSource ? source : chip?.getBoundingClientRect();
    if (!trigger) return;
    const size = popup.getBoundingClientRect();
    setPosition({
      ...placeCitationCommentPopover(
        trigger,
        { width: size.width, height: size.height },
        { width: window.innerWidth, height: window.innerHeight },
        onSource ? "bottom" : "top",
        onSource ? transcript : chip?.closest(".workspace-chat-column")?.getBoundingClientRect(),
      ),
      anchored: onSource ? "source" : "chip",
    });
  });
  useLayoutEffect(() => {
    reposition();
  }, [activeAnchor]);
  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        reposition();
      });
    };
    window.addEventListener("resize", schedule);
    document.addEventListener("scroll", schedule, true);
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    if (popupRef.current) resize?.observe(popupRef.current);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("scroll", schedule, true);
      resize?.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
    input.scrollTop = input.scrollHeight;
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Node | null;
      if (!node || popupRef.current?.contains(node) || triggerRef.current?.contains(node)) return;
      settleOutside();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [triggerRef]);

  return createPortal(
    <div
      ref={popupRef}
      className="assistant-citation-comment-popover composer-popover"
      role="dialog"
      aria-label="Edit citation comment"
      data-side={position?.side ?? (activeAnchor ? "bottom" : "top")}
      data-anchored={position?.anchored ?? (activeAnchor ? "source" : "chip")}
      style={position
        ? { left: position.left, top: position.top }
        : { left: 0, top: 0, visibility: "hidden" }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (!next || popupRef.current?.contains(next) || triggerRef.current?.contains(next)) return;
        settle("focus-out");
      }}
    >
      <AssistantCitationCommentEditor
        key={serializeAssistantCitation(citation)}
        citation={citation}
        editingQueued={editingQueued}
        inputRef={inputRef}
        onDraftChange={(comment) => { draftRef.current = comment; }}
        onSubmit={(comment) => {
          if (!onSaveComment(index, comment)) return false;
          close(true);
          return true;
        }}
        onSubmitAndSend={(comment) => {
          if (!onSaveCommentAndSend(index, comment)) return false;
          close(false);
          return true;
        }}
        onCancel={cancel}
      />
    </div>,
    document.body,
  );
}

function ComposerCitationChip({
  citation,
  index,
  openComment,
  disabled,
  editingQueued = false,
  onOpenCommentChange,
  ...actions
}: {
  citation: AssistantCitation;
  index: number;
} & Omit<ComposerCitationChipsProps, "citations">): React.JSX.Element {
  const open = useOpenAssistantCitation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const settleRef = useRef<((reason: AssistantCitationCommentDismissalReason) => boolean) | null>(null);
  const label = assistantCitationLabel(citation);
  const commentTarget = openComment?.index === index ? openComment : null;
  return (
    <div
      className="composer-citation"
      role="listitem"
      data-assistant-citation-chip="true"
      data-commented={citation.comment ? "true" : undefined}
    >
      <button
        type="button"
        className="composer-citation-source"
        aria-label={`View cited assistant text: ${label}`}
        onClick={() => open?.(citation)}
      >
        <Quote size={14} aria-hidden="true" />
        <span className="composer-citation-label" dir="auto">{label}</span>
      </button>
      <button
        ref={triggerRef}
        type="button"
        className="composer-citation-action"
        aria-label={citation.comment ? "Edit citation comment" : "Add comment to citation"}
        aria-haspopup="dialog"
        aria-expanded={commentTarget !== null}
        aria-disabled={disabled || undefined}
        data-citation-comment-trigger="true"
        onClick={() => {
          if (disabled) return;
          if (commentTarget) {
            settleRef.current?.("outside-press");
            return;
          }
          onOpenCommentChange({
            index,
            sourceAnchor: findAssistantCitationSourceAnchor(document, citation),
            fresh: false,
          });
        }}
      >
        <Pencil size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="composer-citation-action"
        aria-label="Remove citation"
        aria-disabled={disabled || undefined}
        onClick={() => {
          if (disabled) return;
          actions.onRemove(index);
          actions.onRestoreFocus();
        }}
      >
        <X size={14} aria-hidden="true" />
      </button>
      {commentTarget ? (
        <CitationCommentPopover
          key={`${index}:${serializeAssistantCitation(citation)}`}
          citation={citation}
          index={index}
          target={commentTarget}
          editingQueued={editingQueued}
          triggerRef={triggerRef}
          settleRef={settleRef}
          onOpenCommentChange={onOpenCommentChange}
          {...actions}
        />
      ) : null}
    </div>
  );
}

export function ComposerCitationChips(props: ComposerCitationChipsProps): React.JSX.Element | null {
  const { citations, ...rest } = props;
  if (citations.length === 0) return null;
  return (
    <div className="composer-citations" role="list" aria-label="Cited assistant text">
      {citations.map((citation, index) => (
        <ComposerCitationChip
          key={`${index}:${citation.messageId}:${citation.start}:${citation.end}`}
          citation={citation}
          index={index}
          {...rest}
        />
      ))}
    </div>
  );
}
