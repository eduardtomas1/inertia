import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type Ref } from "react";
import { Check, ChevronDown, ChevronUp, RefreshCw, RotateCcw, ScrollText, Square } from "lucide-react";
import { IconButton, LoadingMark } from "./ui";
import { HintButton } from "./HintButton";
import { navigateMenuItems } from "../utils/menuKeyboard";
import type { DiffViewMode } from "../hooks/useDiffViewMode";
import { SurfaceHelpButton } from "./SurfaceHelpButton";
import "./ChangesToolbar.css";

export type ReviewFilter = "all" | "unreviewed" | "reviewed";

const FILTER_LABELS: Record<ReviewFilter, string> = {
  all: "All",
  unreviewed: "Unreviewed",
  reviewed: "Reviewed",
};

export interface ChangesToolbarReview {
  reviewed: number;
  total: number;
  filter: ReviewFilter;
  onFilter: (filter: ReviewFilter) => void;
  onPrevious: () => void;
  onNext: () => void;
}

export interface ChangesToolbarProps {
  toolbarRef: Ref<HTMLElement>;
  files: number;
  repositories: number | undefined;
  insertions: number;
  deletions: number;
  review: ChangesToolbarReview | null;
  undo: { hint: string; onUndo: () => void } | null;
  stopAsk: { stopping: boolean; onStop: (event: ReactMouseEvent<HTMLButtonElement>) => void } | null;
  summarize: { loading: boolean; disabled: boolean; onToggle: () => void } | null;
  diffView: { show: boolean; narrow: boolean; renderedMode: DiffViewMode; setMode: (mode: DiffViewMode) => void };
  refresh: { busy: boolean; onRefresh: () => void } | null;
}

export function changesToolbarCountLabel(files: number, repositories: number | undefined): string {
  const count = `${files} ${files === 1 ? "file" : "files"}`;
  if (repositories === undefined || repositories <= 1) return count;
  return `${count} in ${repositories} repositories`;
}

function ReviewChip({ review }: { review: ChangesToolbarReview }): React.JSX.Element {
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const counts: Record<ReviewFilter, number> = {
    all: review.total,
    unreviewed: review.total - review.reviewed,
    reviewed: review.reviewed,
  };

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && anchorRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const close = (restoreFocus: boolean): void => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      close(false);
      return;
    }
    navigateMenuItems(event, '[role="menuitemradio"], [role="menuitem"]');
  };
  const run = (action: () => void): void => {
    close(true);
    action();
  };

  return (
    <div className="changes-review-anchor" ref={anchorRef}>
      <button
        ref={triggerRef}
        type="button"
        className="changes-review-chip"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`${review.reviewed} of ${review.total} hunks reviewed${review.filter === "all" ? "" : `, showing ${FILTER_LABELS[review.filter].toLowerCase()}`}`}
        data-review-filter={review.filter}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="changes-review-count"><strong>{review.reviewed}/{review.total}</strong> reviewed</span>
        {review.filter !== "all" && <span className="changes-review-filter-label">{FILTER_LABELS[review.filter]}</span>}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          className="header-popover changes-review-menu"
          role="menu"
          aria-label="Review"
          onKeyDown={onKeyDown}
        >
          <div role="group" aria-label="Filter review state">
            {(["all", "unreviewed", "reviewed"] as const).map((value) => (
              <button
                type="button"
                className="header-menu-item"
                role="menuitemradio"
                aria-checked={review.filter === value}
                key={value}
                onClick={() => run(() => review.onFilter(value))}
              >
                <span>{FILTER_LABELS[value]}</span>
                <span className="changes-review-menu-count">{counts[value]}</span>
                <Check size={14} aria-hidden="true" className="changes-review-menu-check" />
              </button>
            ))}
          </div>
          <div role="separator" />
          <button type="button" className="header-menu-item" role="menuitem" aria-keyshortcuts="P" onClick={() => run(review.onPrevious)}>
            <ChevronUp size={14} aria-hidden="true" />
            <span>Previous hunk</span>
            <kbd>P</kbd>
          </button>
          <button type="button" className="header-menu-item" role="menuitem" aria-keyshortcuts="N" onClick={() => run(review.onNext)}>
            <ChevronDown size={14} aria-hidden="true" />
            <span>Next hunk</span>
            <kbd>N</kbd>
          </button>
        </div>
      )}
    </div>
  );
}

export function ChangesToolbar({
  toolbarRef,
  files,
  repositories,
  insertions,
  deletions,
  review,
  undo,
  stopAsk,
  summarize,
  diffView,
  refresh,
}: ChangesToolbarProps): React.JSX.Element {
  return (
    <header className="panel-toolbar changes-toolbar" ref={toolbarRef} tabIndex={-1}>
      <div className="changes-toolbar-leading">
        <h2 className="visually-hidden">Changes</h2>
        <span className="changes-toolbar-count">{changesToolbarCountLabel(files, repositories)}</span>
        <span className="panel-stats" aria-label={`${insertions} insertions and ${deletions} deletions`}>
          <span className="stat-additions">+{insertions}</span><span className="stat-deletions">−{deletions}</span>
        </span>
        {review && <ReviewChip review={review} />}
      </div>
      <div className="changes-toolbar-actions">
        {undo && (
          <HintButton className="subtle-button" hint={undo.hint} onClick={undo.onUndo}>
            <RotateCcw size={14} />Undo revert
          </HintButton>
        )}
        {stopAsk && (
          <button type="button" className="subtle-button" disabled={stopAsk.stopping} onClick={stopAsk.onStop}>
            {stopAsk.stopping ? <LoadingMark label="Stopping review question" /> : <Square size={14} />}
            {stopAsk.stopping ? "Stopping…" : "Stop asking"}
          </button>
        )}
        {summarize && (
          <button
            type="button"
            className="subtle-button changes-toolbar-summarize"
            aria-label={summarize.loading ? "Stop summarizing" : "Summarize changes"}
            disabled={summarize.disabled}
            onClick={summarize.onToggle}
          >
            {summarize.loading ? <LoadingMark aria-hidden="true" /> : <ScrollText size={14} aria-hidden="true" />}
            <span className="changes-toolbar-summarize-label">{summarize.loading ? "Stop" : "Summarize"}</span>
          </button>
        )}
        {diffView.show && (
          <div
            className="diff-view-toggle"
            role="group"
            aria-label={diffView.narrow ? "Diff layout: split view needs a panel at least 720 pixels wide" : "Diff layout"}
            title={diffView.narrow ? "Widen the panel to use the split view" : undefined}
          >
            {([["unified", "Unified"], ["split", "Split"]] as const).map(([value, label]) => (
              <button type="button" aria-pressed={diffView.renderedMode === value} disabled={diffView.narrow} onClick={() => diffView.setMode(value)} key={value}>{label}</button>
            ))}
          </div>
        )}
        <SurfaceHelpButton surface="ship" className="changes-toolbar-help" />
        {refresh && (
          <IconButton label="Refresh changes" onClick={refresh.onRefresh} disabled={refresh.busy}>
            {refresh.busy ? <LoadingMark label="Refreshing changes" /> : <RefreshCw size={14} />}
          </IconButton>
        )}
      </div>
    </header>
  );
}
