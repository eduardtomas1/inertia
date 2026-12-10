import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import clsx from "clsx";
import { CircleHelp, X } from "lucide-react";

import { SURFACE_HELP, useSurfaceHelpShown, type SurfaceHelpId } from "../utils/surfaceHelp";
import { loadWelcomeGuide } from "./welcomeGuideLoader";
import { IconButton, LoadingMark } from "./ui";
import "./SurfaceHelpButton.css";

const GAP = 8;
const MARGIN = 8;

/**
 * A help button for one surface. It opens a short, non-modal explanation
 * anchored to the button; Escape or Close returns focus to the button.
 * Settings → Help decides whether the button is shown at all.
 */
export function SurfaceHelpButton({ surface, className }: {
  surface: SurfaceHelpId;
  className?: string;
}): React.JSX.Element | null {
  const shown = useSurfaceHelpShown(surface);
  const label = SURFACE_HELP.find(({ id }) => id === surface)!.label;
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [, setLoads] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const popupId = useId();
  const titleId = useId();
  const Panel = loadWelcomeGuide.peek()?.SurfaceHelpPanel ?? null;

  const close = (restoreFocus: boolean): void => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  };

  // Turning this surface's help off (here or from another window) must not
  // leave an invisible open help holding the Escape listener below.
  useEffect(() => {
    if (!shown) setOpen(false);
  }, [shown]);

  useEffect(() => {
    if (!open || Panel) return;
    let current = true;
    setFailed(false);
    void loadWelcomeGuide().then(
      () => { if (current) setLoads((loads) => loads + 1); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [open, Panel]);

  useEffect(() => {
    if (!open) return;
    // Window capture runs before any surface's own Escape handling, including
    // the Duo dialog's document listener, so Escape closes only this help even
    // while focus is back on the trigger.
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    window.addEventListener("keydown", closeOnEscape, true);
    return () => window.removeEventListener("keydown", closeOnEscape, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (!trigger.current?.contains(target) && !popup.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const node = popup.current;
    const position = (): void => {
      if (!node || !trigger.current) return;
      // A trigger hidden by its surface's layout leaves nothing to anchor to.
      if (trigger.current.getClientRects().length === 0) {
        setOpen(false);
        return;
      }
      const bounds = trigger.current.getBoundingClientRect();
      const width = Math.min(360, window.innerWidth - MARGIN * 2);
      const above = bounds.top - GAP - MARGIN;
      const below = window.innerHeight - bounds.bottom - GAP - MARGIN;
      const upward = below < 240 && above > below;
      node.style.width = `${width}px`;
      node.style.left = `${Math.max(MARGIN, Math.min(bounds.right - width, window.innerWidth - width - MARGIN))}px`;
      node.style.top = upward ? "auto" : `${bounds.bottom + GAP}px`;
      node.style.bottom = upward ? `${window.innerHeight - bounds.top + GAP}px` : "auto";
      node.style.maxHeight = `${Math.max(0, upward ? above : below)}px`;
    };
    position();
    node?.showPopover?.();
    node?.focus({ preventScroll: true });
    // Settings and panels scroll; keep the help attached to its button.
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open]);

  if (!shown) return null;
  return (
    <span
      className={clsx("surface-help", className)}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (open && next && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <IconButton
        ref={trigger}
        label={`${label} help`}
        className="surface-help-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        onFocus={() => void loadWelcomeGuide().catch(() => undefined)}
        onPointerEnter={() => void loadWelcomeGuide().catch(() => undefined)}
        onClick={() => setOpen(!open)}
      >
        <CircleHelp size={14} aria-hidden="true" />
      </IconButton>
      {open && (
        <div
          ref={popup}
          id={popupId}
          className="surface-help-popover"
          popover="manual"
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          // The popover is a DOM child of its surface; a press inside it must not
          // reach surface handlers such as a split pane's drag handle.
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="surface-help-head">
            <h2 id={titleId}>{label}</h2>
            <IconButton label={`Close ${label} help`} onClick={() => close(true)}>
              <X size={14} aria-hidden="true" />
            </IconButton>
          </div>
          {Panel
            ? <Panel surface={surface} />
            : failed
              ? <p className="surface-help-status" role="alert">Help could not be loaded. Close it and try again.</p>
              : <p className="surface-help-status"><LoadingMark label="Loading help" /></p>}
        </div>
      )}
    </span>
  );
}
