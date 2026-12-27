import type { ReviewNoteDraft } from "./ReviewNoteDialog";
import { useLoadedSurface } from "../hooks/useLoadedSurface";
import { failedDialog } from "./surfaceFailure";
import { createSurfaceLoader } from "../utils/surfaceLoader";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import clsx from "clsx";
import { Check, ChevronDown, ChevronRight, CircleHelp, ExternalLink, FileCode2, MessageSquarePlus, Pencil, RotateCcw, Square, StickyNote, Trash2, X } from "lucide-react";
import type { ChangedFile, DiffFile, DiffHunk, DiffReviewClassificationHint, DiffReviewNote, DiffReviewState, DiffReviewSummary, DiffReversalOperation, DiffSelectionReviewAnswer, GitDiffSnapshot } from "@shared/contracts";
import { buildDiffContext, diffFileFingerprint, diffHunkFingerprint, selectedLineFingerprint } from "@shared/diff-review";
import { sourceLanguageForFile } from "@shared/source-language";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { useParsedUnifiedDiff } from "../hooks/useParsedUnifiedDiff";
import { IconButton, LoadingMark } from "./ui";
import { SelectionReviewAnswerCard } from "./SelectionReviewAnswerCard";
import type { RetainedDiffLock } from "../utils/retainedDiffLock";
import { scopedReviewDispatch } from "../utils/scopedReviewDispatch";
import { TooltipText } from "./TooltipText";
import { ChangesDiffLines } from "./ChangesDiffLines";
import { ChangesSplitLayout } from "./ChangesSplitLayout";
import { ChangesToolbar, type ReviewFilter } from "./ChangesToolbar";
import "./changes-panel.css";
import { useDiffViewMode } from "../hooks/useDiffViewMode";
import { diffFileRenders, type DiffHunkRender } from "../utils/diffHighlighting";

export type DiffSelection = {
  fingerprint: string;
  file: DiffFile;
  hunk: DiffHunk;
  lineIds: string[];
  reference: string;
  repositoryPath?: string;
};

export type ChangesPanelProps = {
  files: ChangedFile[];
  diff: GitDiffSnapshot | null;
  selectedPath: string | null;
  summary: DiffReviewSummary | null;
  /** Fingerprint of the diff scope used to validate `summary`, when it differs from the displayed diff. */
  summaryFingerprint?: string;
  selectionAnswer?: DiffSelectionReviewAnswer | null;
  reviewStates?: DiffReviewState[];
  notes?: DiffReviewNote[];
  loading?: boolean;
  summaryLoading?: boolean;
  questionRunning?: boolean;
  wrapLines?: boolean;
  lastReversal?: DiffReversalOperation | null;
  fileNavigator?: (accordion: ChangesAccordion | null) => ReactNode;
  compactFileNavigator?: ReactNode;
  scopeNavigator?: ReactNode;
  notice?: ReactNode;
  headerMetrics?: { files: number; repositories?: number; insertions: number; deletions: number };
  emptyState?: { title: string; detail: string };
  diffEmptyState?: { title: string; detail: string };
  capabilities?: { persistentReview?: boolean; agentRevision?: boolean; selectiveRevert?: boolean };
  repositoryPath?: string;
  reviewScope?: string;
  reviewLock?: RetainedDiffLock;
  /** Per-chat identity for the Unified | Split preference; omitted, it is not persisted. */
  diffLayoutScope?: string;
  onSelectFile: (path: string) => void;
  onOpenFile?: (path: string) => void;
  onRefresh?: () => void;
  onGenerateSummary?: () => Promise<void>;
  onCancelSummary?: () => Promise<void>;
  onAsk: (selection: DiffSelection, comment: string) => Promise<void>;
  onCancelAsk?: () => Promise<void>;
  onRequestRevision: (selection: DiffSelection, comment: string) => Promise<void>;
  onRevert: (selection: DiffSelection, comment: string) => Promise<void>;
  onUndoReversal?: () => Promise<void>;
  onDismissSelectionAnswer?: () => void;
  onSetReviewState: (state: Omit<DiffReviewState, "conversationId" | "stale" | "updatedAt">) => Promise<void>;
  onCreateNote: (note: Omit<DiffReviewNote, "id" | "conversationId" | "stale" | "createdAt" | "updatedAt">) => Promise<void>;
  onUpdateNote: (noteId: string, body: string) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
  onAddTextToPrompt: (text: string) => void;
  onAddToPrompt: (selection: DiffSelection) => void;
};

export interface ChangesAccordion {
  expanded: boolean;
  bodyId: string;
  onToggle: () => void;
}

const CHANGES_ACCORDION_ENTER_WIDTH = 624;
const CHANGES_ACCORDION_LEAVE_WIDTH = 656;

export function changesAccordionActive(width: number, active: boolean): boolean {
  if (width <= 0) return false;
  return active ? width <= CHANGES_ACCORDION_LEAVE_WIDTH : width < CHANGES_ACCORDION_ENTER_WIDTH;
}

const emptyHunkRender: DiffHunkRender = { html: [], ranges: [], intralineCells: 0 };
const loadReviewNoteDialog = createSurfaceLoader(() => import("./ReviewNoteDialog"));
type ReviewAction = "ask" | "revise" | "revert" | "note";

export function changedFilePathParts(path: string): { name: string; parent: string } {
  // Git's wire paths use "/" on every platform. A backslash can be a literal
  // filename character on POSIX and must remain part of the visible basename.
  const parts = path.split("/");
  return { name: parts.at(-1) ?? path, parent: parts.slice(0, -1).join("/") };
}
export function changedFileStatusLabel(file: ChangedFile): string {
  const status = file.status.trim().toLowerCase();
  if (file.untracked || status === "??" || status === "untracked") return "Untracked";
  if (status === "a" || status === "added") return "Added";
  if (status === "d" || status === "deleted") return "Deleted";
  if (status === "r" || status === "renamed") return "Renamed";
  if (status === "c" || status === "copied") return "Copied";
  if (["u", "aa", "dd", "unmerged", "conflict"].includes(status)) return "Conflict";
  if (status === "t" || status === "type-changed") return "Type changed";
  if (status === "unknown") return "Unknown";
  return "Modified";
}

export function changedFileStatusCode(file: ChangedFile): string {
  const label = changedFileStatusLabel(file);
  if (label === "Untracked") return "U";
  if (label === "Conflict") return "!";
  if (label === "Type changed") return "T";
  if (label === "Unknown") return "?";
  return label.charAt(0);
}

export function changedFileWorkingState(file: ChangedFile): string {
  if (file.untracked) return "untracked";
  if (file.staged && file.unstaged) return "staged + unstaged";
  if (file.staged) return "staged";
  return "unstaged";
}

export function changedFileStatusTitle(file: ChangedFile): string {
  return file.untracked
    ? changedFileStatusLabel(file)
    : `${changedFileStatusLabel(file)}, ${changedFileWorkingState(file)}`;
}

function actionLabel(action: ReviewAction): string {
  if (action === "ask") return "Ask agent";
  if (action === "revise") return "Request revision";
  if (action === "note") return "Save local note";
  return "Revert selected lines";
}

const reviewLockMessages = {
  refreshing: "Refreshing this diff. Review actions resume when it is current.",
  failed: "This diff could not be refreshed. Review actions stay paused until it is current.",
  stale: "This diff may be out of date. Refresh changes to resume review actions.",
};

function hunkNoteKind(note: DiffReviewNote): string {
  return note.lineIds.length > 0 ? `${note.lineIds.length}-line note` : "hunk note";
}

function noteControlLabel(action: "Edit" | "Delete", kind: string, note: DiffReviewNote): string {
  const body = note.body.trim().replace(/\s+/gu, " ");
  return `${action} ${kind}: ${body.length > 60 ? `${body.slice(0, 59)}…` : body}`;
}

function textlessChange(file: DiffFile): string {
  if (file.binary) return "Binary file. No text diff to show.";
  if (file.oldPath === "/dev/null") return "Empty file added.";
  if (file.newPath === "/dev/null") return "Empty file deleted.";
  if (file.oldPath !== file.newPath) return `Renamed from ${file.oldPath}. No text changes.`;
  return "No text changes to show.";
}

const classificationLabels: Record<DiffReviewClassificationHint["classification"], string> = {
  "behavior-change": "Behavior change",
  "regression-risk": "Regression risk",
  "security-sensitive": "Security-sensitive",
  migration: "Migration",
  "test-impact": "Test impact",
  "performance-sensitive": "Performance-sensitive",
  "documentation-only": "Documentation-only",
};

function ClassificationHints({ hints = [] }: { hints?: DiffReviewClassificationHint[] }): React.JSX.Element | null {
  if (hints.length === 0) return null;
  return (
    <span className="diff-summary-hints" aria-label="Agent classification hints">
      {hints.map((hint) => (
        <span title={`Agent hint · ${hint.evidence}`} key={hint.classification}>{classificationLabels[hint.classification]}</span>
      ))}
    </span>
  );
}

export function ChangesPanel({
  files,
  diff,
  selectedPath,
  summary,
  summaryFingerprint,
  selectionAnswer = null,
  reviewStates = [],
  notes = [],
  loading = false,
  summaryLoading = false,
  questionRunning = false,
  wrapLines = true,
  lastReversal = null,
  fileNavigator,
  compactFileNavigator,
  scopeNavigator,
  notice,
  headerMetrics,
  emptyState,
  diffEmptyState,
  capabilities,
  repositoryPath = ".",
  reviewScope,
  reviewLock,
  diffLayoutScope,
  onSelectFile,
  onOpenFile,
  onRefresh,
  onGenerateSummary,
  onCancelSummary,
  onAsk,
  onCancelAsk,
  onRequestRevision,
  onRevert,
  onUndoReversal,
  onDismissSelectionAnswer,
  onSetReviewState,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onAddTextToPrompt,
  onAddToPrompt,
}: ChangesPanelProps): React.JSX.Element {
  const [noteDraft, setNoteDraft] = useState<ReviewNoteDraft | null>(null);
  const ReviewNoteDialog = useLoadedSurface(loadReviewNoteDialog, noteDraft !== null, failedDialog("The review note"));
  const [selection, setSelection] = useState<{ hunkId: string; anchor: number; lineIds: string[] } | null>(null);
  useNativePreviewSuspension(selection !== null);
  const [reviewAction, setReviewAction] = useState<ReviewAction | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [stoppingAsk, setStoppingAsk] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("all");
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [activeHunkId, setActiveHunkId] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const accordionId = useId();
  const toolbarRef = useRef<HTMLElement>(null);
  const restoreQuestionFocusRef = useRef(false);
  const draftRef = useRef({ selection, reviewAction, comment });
  draftRef.current = { selection, reviewAction, comment };
  const questionStopVisible = questionRunning
    || (reviewAction === "ask" && submitting);
  const persistentReview = capabilities?.persistentReview ?? true;
  const agentRevision = capabilities?.agentRevision ?? true;
  const selectiveRevert = capabilities?.selectiveRevert ?? true;
  const {
    structured,
    parsing: diffParsing,
    error: diffParsingError,
  } = useParsedUnifiedDiff(diff?.patch ?? "", diff);
  const diffBusy = loading || diffParsing;
  const reviewLockReason = diffParsing
    ? "refreshing"
    : reviewLock === undefined ? loading ? "refreshing" : null : reviewLock;
  const reviewLocked = reviewLockReason !== null;
  const reviewLockedRef = useRef(reviewLocked);
  reviewLockedRef.current = reviewLocked;
  const scope = reviewScope ?? JSON.stringify([selectedPath]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const scopeGenerationRef = useRef(0);
  const dispatch = scopedReviewDispatch({
    onAsk,
    onRequestRevision,
    onRevert,
    onSetReviewState,
    onCreateNote,
    onUpdateNote,
    onDeleteNote,
    onAddToPrompt,
  }, scope, () => scopeRef.current);
  const selectedFile = selectedPath
    ? structured.files.find((file) => file.path === selectedPath) ?? null
    : structured.files[0] ?? null;
  const activeSummary = summary?.fingerprint === (summaryFingerprint ?? structured.fingerprint)
    ? summary
    : null;
  const fileSummary = activeSummary?.files.find((item) => item.path === selectedFile?.path) ?? null;
  const totals = useMemo(() => files.reduce(
    (result, file) => ({ insertions: result.insertions + file.insertions, deletions: result.deletions + file.deletions }),
    { insertions: 0, deletions: 0 },
  ), [files]);
  const toolbarFiles = headerMetrics?.files ?? files.length;
  const toolbarInsertions = headerMetrics?.insertions ?? totals.insertions;
  const toolbarDeletions = headerMetrics?.deletions ?? totals.deletions;
  const fingerprints = useMemo(() => ({
    files: new Map<DiffFile, string>(structured.files.map((file) => [file, diffFileFingerprint(file)])),
    hunks: new Map<DiffHunk, string>(structured.files.flatMap((file) => file.hunks.map((hunk) => [hunk, diffHunkFingerprint(file, hunk)]))),
  }), [structured.files]);
  const fingerprintsRef = useRef(fingerprints);
  fingerprintsRef.current = fingerprints;
  const diffView = useDiffViewMode(diffLayoutScope ?? null, panelRef);
  const accordionActiveRef = useRef(false);
  const accordion = changesAccordionActive(diffView.width, accordionActiveRef.current);
  accordionActiveRef.current = accordion;
  const [collapsedPath, setCollapsedPath] = useState<string | null>(null);
  const accordionPath = selectedFile?.path ?? selectedPath;
  useEffect(() => setCollapsedPath(null), [accordionPath]);
  const diffScrollRef = useRef(0);
  const appliedAccordionRef = useRef(accordion);
  useLayoutEffect(() => {
    if (appliedAccordionRef.current === accordion) return;
    appliedAccordionRef.current = accordion;
    const layout = panelRef.current?.querySelector<HTMLElement>(".changes-layout");
    const code = panelRef.current?.querySelector<HTMLElement>(".changes-diff:not([hidden]) .diff-code");
    if (!layout || !code) return;
    const offset = diffScrollRef.current;
    if (accordion) layout.scrollTop += code.getBoundingClientRect().top - layout.getBoundingClientRect().top + offset;
    else code.scrollTop = offset;
  }, [accordion]);
  useEffect(() => {
    if (!accordion) return;
    const layout = panelRef.current?.querySelector<HTMLElement>(".changes-layout");
    if (!layout) return;
    const track = (): void => {
      const code = layout.querySelector<HTMLElement>(".changes-diff:not([hidden]) .diff-code");
      if (code) diffScrollRef.current = Math.max(0, layout.getBoundingClientRect().top - code.getBoundingClientRect().top);
    };
    layout.addEventListener("scroll", track, { passive: true });
    return () => layout.removeEventListener("scroll", track);
  }, [accordion]);
  const hunkRenders = useMemo(() => {
    const renders = new Map<DiffHunk, DiffHunkRender>();
    if (!selectedFile) return renders;
    const fileRenders = diffFileRenders(selectedFile, (hunk) => fingerprints.hunks.get(hunk) ?? diffHunkFingerprint(selectedFile, hunk));
    selectedFile.hunks.forEach((hunk, index) => renders.set(hunk, fileRenders[index]!));
    return renders;
  }, [fingerprints, selectedFile]);
  const hunkFingerprint =(file: DiffFile, hunk: DiffHunk): string => fingerprints.hunks.get(hunk) ?? diffHunkFingerprint(file, hunk);
  const fileFingerprint = (file: DiffFile): string => fingerprints.files.get(file) ?? diffFileFingerprint(file);
  const hunkReviewed = (file: DiffFile, hunk: DiffHunk): boolean => {
    const fingerprint = hunkFingerprint(file, hunk);
    return reviewStates.some((state) => state.scope === "hunk" && state.path === file.path && state.hunkId === hunk.id && state.targetFingerprint === fingerprint && state.reviewed && !state.stale);
  };
  const fileReviewed = (file: DiffFile): boolean => {
    const fingerprint = fileFingerprint(file);
    return reviewStates.some((state) => state.scope === "file" && state.path === file.path && state.targetFingerprint === fingerprint && state.reviewed && !state.stale);
  };
  const effectivelyReviewed = (file: DiffFile, hunk: DiffHunk): boolean => fileReviewed(file) || hunkReviewed(file, hunk);
  const totalHunks = structured.files.reduce((total, file) => total + file.hunks.length, 0);
  const reviewedHunks = structured.files.reduce((total, file) => total + file.hunks.filter((hunk) => effectivelyReviewed(file, hunk)).length, 0);
  const visibleFiles = structured.files.filter((file) => {
    const reviewed = fileReviewed(file) || (file.hunks.length > 0 && file.hunks.every((hunk) => hunkReviewed(file, hunk)));
    return reviewFilter === "all" || (reviewFilter === "reviewed" ? reviewed : !reviewed);
  });
  const hunkMatchesFilter = (file: DiffFile, hunk: DiffHunk): boolean => {
    if (reviewFilter === "all") return true;
    const reviewed = effectivelyReviewed(file, hunk);
    return reviewFilter === "reviewed" ? reviewed : !reviewed;
  };

  useEffect(() => {
    scopeGenerationRef.current += 1;
    setNoteDraft(null);
    setSelection(null);
    setReviewAction(null);
    setComment("");
    setSubmitting(false);
    setSelectionError(null);
    setActiveHunkId(null);
    setStoppingAsk(false);
    restoreQuestionFocusRef.current = false;
  }, [scope]);

  useEffect(() => {
    setSelection(null);
    setReviewAction(null);
    setActiveHunkId(null);
  }, [structured.fingerprint]);

  useEffect(() => {
    if (!questionRunning) setStoppingAsk(false);
  }, [questionRunning]);

  useLayoutEffect(() => {
    if (questionStopVisible || !restoreQuestionFocusRef.current) return;
    restoreQuestionFocusRef.current = false;
    if (
      document.activeElement !== document.body
      && document.activeElement !== null
    ) {
      return;
    }
    const refresh = toolbarRef.current?.querySelector<HTMLButtonElement>(
      'button[aria-label="Refresh changes"]:not(:disabled)',
    );
    (refresh ?? toolbarRef.current)?.focus({ preventScroll: true });
  }, [questionStopVisible]);

  const clearSelection = () => { setSelection(null); setReviewAction(null); setComment(""); setSelectionError(null); setStoppingAsk(false); };
  const stopActiveQuestion = () => {
    if (!onCancelAsk || stoppingAsk) return;
    setSelectionError(null);
    setStoppingAsk(true);
    void onCancelAsk().catch((error) => {
      if (scopeRef.current !== scope) return;
      restoreQuestionFocusRef.current = false;
      setSelectionError(error instanceof Error ? error.message : "The review question could not be stopped.");
      setStoppingAsk(false);
    });
  };
  const requestQuestionStop = (
    event: ReactMouseEvent<HTMLButtonElement>,
  ): void => {
    restoreQuestionFocusRef.current = document.activeElement
      === event.currentTarget;
    stopActiveQuestion();
  };
  const chooseLine = (hunk: DiffHunk, index: number, extend: boolean) => {
    if (reviewLocked) return;
    const start = extend && selection?.hunkId === hunk.id ? Math.min(selection.anchor, index) : index;
    const end = extend && selection?.hunkId === hunk.id ? Math.max(selection.anchor, index) : index;
    const lineIds = hunk.lines.slice(start, end + 1).filter((line) => line.kind !== "meta").map((line) => line.id);
    if (lineIds.length > 500) {
      setSelectionError("Select at most 500 lines at a time.");
      return;
    }
    setSelection({ hunkId: hunk.id, anchor: extend && selection?.hunkId === hunk.id ? selection.anchor : index, lineIds });
    setActiveHunkId(hunk.id);
    setSelectionError(null);
    setReviewAction(null);
    if (selection && !(extend && selection.hunkId === hunk.id)) setComment("");
  };
  const chooseAction = (action: ReviewAction) => {
    if (!reviewLocked) setReviewAction(action);
  };
  const reviewSelection = (file: DiffFile, hunk: DiffHunk): DiffSelection | null => {
    if (!selection || selection.hunkId !== hunk.id || selection.lineIds.length === 0) return null;
    return {
      fingerprint: structured.fingerprint,
      file,
      hunk,
      lineIds: selection.lineIds,
      reference: "",
      repositoryPath,
    };
  };
  const submit = async (file: DiffFile, hunk: DiffHunk) => {
    const selected = reviewSelection(file, hunk);
    if (!selected || !reviewAction || submitting || reviewLocked) return;
    const submitted = draftRef.current;
    const generation = scopeGenerationRef.current;
    const current = () => scopeRef.current === scope && scopeGenerationRef.current === generation;
    setSubmitting(true);
    setSelectionError(null);
    try {
      if (reviewAction === "ask") await dispatch.onAsk(selected, comment);
      if (reviewAction === "revise") await dispatch.onRequestRevision(selected, comment);
      if (reviewAction === "revert") await dispatch.onRevert(selected, comment);
      if (reviewAction === "note") await dispatch.onCreateNote({
        repositoryPath,
        path: file.path,
        hunkId: hunk.id,
        lineIds: selected.lineIds,
        targetFingerprint: selectedLineFingerprint(file, hunk, selected.lineIds),
        body: comment,
      });
      if (!current()) return;
      const draft = draftRef.current;
      if (draft.comment !== submitted.comment) return;
      if (
        draft.selection === submitted.selection
        && draft.reviewAction === submitted.reviewAction
      ) clearSelection();
      else setComment("");
    } catch (error) {
      if (!current()) return;
      setSelectionError(error instanceof Error ? error.message : `${actionLabel(reviewAction)} failed.`);
    } finally {
      if (current()) setSubmitting(false);
    }
  };
  const addSelectionToPrompt = (file: DiffFile, hunk: DiffHunk, selected: DiffSelection) => {
    if (reviewLocked) return;
    try {
      const reference = buildDiffContext(file, hunk, selected.lineIds, { purpose: "prompt" }).text;
      dispatch.onAddToPrompt({ ...selected, reference });
      clearSelection();
    } catch (error) {
      setSelectionError(error instanceof Error ? error.message : "This selection cannot be added safely.");
    }
  };
  const toggleState = async (file: DiffFile, hunk?: DiffHunk) => {
    if (reviewLocked) return;
    const currentReviewed = hunk ? hunkReviewed(file, hunk) : fileReviewed(file);
    try {
      await dispatch.onSetReviewState({
        repositoryPath,
        scope: hunk ? "hunk" : "file",
        path: file.path,
        hunkId: hunk?.id ?? null,
        targetFingerprint: hunk ? hunkFingerprint(file, hunk) : fileFingerprint(file),
        reviewed: !currentReviewed,
      });
    } catch (error) {
      if (scopeRef.current !== scope) return;
      setSelectionError(error instanceof Error ? error.message : "The review mark could not be saved.");
    }
  };
  const createScopedNote = (file: DiffFile, hunk?: DiffHunk) => {
    if (reviewLocked) return;
    const targetFingerprint = hunk ? hunkFingerprint(file, hunk) : fileFingerprint(file);
    const targetCurrent = () => hunk
      ? [...fingerprintsRef.current.hunks].some(([current, fingerprint]) => current.id === hunk.id && fingerprint === targetFingerprint)
      : [...fingerprintsRef.current.files.values()].includes(targetFingerprint);
    setNoteDraft({
      title: `Add note for ${hunk ? "this hunk" : file.path}`,
      body: "",
      save: async (body) => {
        if (reviewLockedRef.current) throw new Error("The diff is refreshing.");
        if (!targetCurrent()) throw new Error("The diff changed while this note was open.");
        await dispatch.onCreateNote({
          repositoryPath,
          path: file.path,
          hunkId: hunk?.id ?? null,
          lineIds: [],
          targetFingerprint,
          body,
        });
      },
    });
  };
  const editNote = (note: DiffReviewNote) => {
    setNoteDraft({
      title: "Edit review note",
      body: note.body,
      save: async (body) => { if (body !== note.body) await dispatch.onUpdateNote(note.id, body); },
    });
  };
  const notePromptText = (note: DiffReviewNote) => [
    `Local review note for ${repositoryPath === "." ? note.path : `${repositoryPath}/${note.path}`}${note.hunkId ? ` (${note.hunkId})` : ""}${note.stale ? " [stale target]" : ""}:`,
    note.body,
  ].join("\n");
  const requestNoteRevision = async (note: DiffReviewNote, file: DiffFile, hunk: DiffHunk) => {
    if (reviewLocked) return;
    const lineIds = note.lineIds.length > 0 ? note.lineIds : hunk.lines.filter((line) => line.kind !== "meta").map((line) => line.id);
    try {
      await dispatch.onRequestRevision({
        fingerprint: structured.fingerprint,
        file,
        hunk,
        lineIds,
        reference: "",
        repositoryPath,
      }, note.body);
    } catch (error) {
      if (scopeRef.current !== scope) return;
      setSelectionError(error instanceof Error ? error.message : "The revision could not be requested.");
    }
  };
  const deleteNote = async (note: DiffReviewNote) => {
    if (!window.confirm("Delete this local review note?")) return;
    try {
      await dispatch.onDeleteNote(note.id);
    } catch (error) {
      if (scopeRef.current !== scope) return;
      setSelectionError(error instanceof Error ? error.message : "The review note could not be deleted.");
    }
  };
  const undoReversal = async () => {
    try {
      await onUndoReversal?.();
    } catch (error) {
      if (scopeRef.current !== scope) return;
      setSelectionError(error instanceof Error ? error.message : "The revert could not be undone.");
    }
  };
  const navigateHunk = (direction: -1 | 1) => {
    const all = visibleFiles.flatMap((file) => file.hunks
      .filter((hunk) => hunkMatchesFilter(file, hunk))
      .map((hunk) => ({ file, hunk })));
    if (all.length === 0) return;
    const active = all.findIndex(({ file, hunk }) => file.path === selectedFile?.path && hunk.id === activeHunkId);
    const selectedFileStart = all.findIndex(({ file }) => file.path === selectedFile?.path);
    const base = active >= 0 ? active : selectedFileStart >= 0 ? selectedFileStart : 0;
    const next = all[(base + direction + all.length) % all.length]!;
    setActiveHunkId(next.hunk.id);
    setCollapsedPath(null);
    onSelectFile(next.file.path);
    window.setTimeout(() => panelRef.current?.querySelector(`#${CSS.escape(`review-${next.hunk.id}`)}`)?.scrollIntoView({ block: "center" }), 0);
  };

  return (
    <section className="changes-panel" ref={panelRef} aria-label="Workspace changes" aria-busy={diffBusy}>
      {noteDraft && ReviewNoteDialog && <ReviewNoteDialog draft={noteDraft} onClose={() => setNoteDraft(null)} />}
      <ChangesToolbar
        toolbarRef={toolbarRef}
        files={toolbarFiles}
        repositories={headerMetrics?.repositories}
        insertions={toolbarInsertions}
        deletions={toolbarDeletions}
        review={totalHunks > 0 && persistentReview ? {
          reviewed: reviewedHunks,
          total: totalHunks,
          filter: reviewFilter,
          onFilter: setReviewFilter,
          onPrevious: () => navigateHunk(-1),
          onNext: () => navigateHunk(1),
        } : null}
        undo={lastReversal && onUndoReversal ? {
          hint: `Restore ${repositoryPath === "." ? lastReversal.filePath : `${repositoryPath}/${lastReversal.filePath}`} to its staged and working-tree state before the reversal`,
          onUndo: () => void undoReversal(),
        } : null}
        stopAsk={questionRunning && !(reviewAction === "ask" && submitting) && onCancelAsk ? { stopping: stoppingAsk, onStop: requestQuestionStop } : null}
        summarize={onGenerateSummary && toolbarFiles > 0 ? {
          loading: summaryLoading,
          disabled: Boolean(diffParsingError) || diffBusy || (summaryLoading && !onCancelSummary),
          onToggle: () => {
            const action = summaryLoading ? onCancelSummary?.() : onGenerateSummary();
            if (action) void action.catch(() => undefined);
          },
        } : null}
        diffView={{ show: toolbarFiles > 0 && !accordion, narrow: diffView.narrow, renderedMode: diffView.renderedMode, setMode: diffView.setMode }}
        refresh={onRefresh ? { busy: diffBusy, onRefresh } : null}
      />

      {notice}
      {scopeNavigator}
      {activeSummary && <div className="diff-overall-summary"><span><strong>Summary</strong>{activeSummary.overall}<ClassificationHints hints={activeSummary.classifications} /></span></div>}

      {files.length === 0 && !fileNavigator ? (
        <div className="panel-empty changes-empty"><h3>{emptyState?.title ?? "No local changes"}</h3>{emptyState?.detail && <p>{emptyState.detail}</p>}{onRefresh && <button type="button" className="secondary-button" onClick={onRefresh} disabled={diffBusy}>Refresh</button>}</div>
      ) : (
        (() => {
          const accordionModel: ChangesAccordion | null = accordion ? {
            expanded: accordionPath !== null && collapsedPath !== accordionPath,
            bodyId: accordionId,
            onToggle: () => setCollapsedPath((current) => current === accordionPath ? null : accordionPath),
          } : null;
          const diffPane = (
          <div className="changes-diff" id={accordionId} hidden={accordionModel !== null && !accordionModel.expanded} aria-label={selectedFile ? `Diff for ${selectedFile.path}` : "Unified diff"}>
            {diffParsingError ? <div className="panel-empty changes-empty" role="alert"><h3>Diff unavailable</h3><p>{diffParsingError}</p></div> : diffBusy && (!diff || diffParsing) ? <div className="panel-loading"><LoadingMark label="Loading diff" /><span>Loading diff…</span></div> : selectedFile ? (
              <div className={clsx("diff-code", wrapLines && "wraps", diffView.renderedMode === "split" && "is-split")} role="region" aria-label={`Diff content for ${selectedFile.path}`} tabIndex={0} onScroll={(event) => {
                if (!accordion) diffScrollRef.current = event.currentTarget.scrollTop;
              }} onKeyDown={(event) => {
                if (event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
                if (event.key.toLowerCase() === "n") { event.preventDefault(); navigateHunk(1); }
                if (event.key.toLowerCase() === "p") { event.preventDefault(); navigateHunk(-1); }
              }}>
                <div className="diff-file-review-heading">
                  <span><strong>{selectedFile.path}</strong>{fileSummary && <small>{fileSummary.summary}</small>}<ClassificationHints hints={fileSummary?.classifications} /></span>
                  <span className="diff-review-icon-actions">
                    {onOpenFile && <IconButton label="Open file" onClick={() => onOpenFile(selectedFile.path)}><ExternalLink size={14} /></IconButton>}
                    {persistentReview && <IconButton label={fileReviewed(selectedFile) ? "Reviewed" : "Mark file reviewed"} className={clsx(fileReviewed(selectedFile) && "is-reviewed")} aria-disabled={reviewLocked || undefined} onClick={() => void toggleState(selectedFile)}><Check size={14} /></IconButton>}
                    {persistentReview && <IconButton label="Note" aria-disabled={reviewLocked || undefined} onClick={() => void createScopedNote(selectedFile)}><StickyNote size={14} /></IconButton>}
                  </span>
                </div>
                {notes.filter((note) => note.path === selectedFile.path && note.hunkId === null).map((note) => (
                  <div className={clsx("diff-review-note", note.stale && "is-stale")} key={note.id}>
                    <span><StickyNote size={14} /><strong>File note{note.stale ? " · stale" : ""}</strong><small>{note.body}</small></span>
                    <button type="button" onClick={() => onAddTextToPrompt(notePromptText(note))}><MessageSquarePlus size={14} />Prompt</button>
                    <IconButton label={noteControlLabel("Edit", "file note", note)} onClick={() => void editNote(note)}><Pencil size={14} /></IconButton>
                    <IconButton label={noteControlLabel("Delete", "file note", note)} onClick={() => void deleteNote(note)}><Trash2 size={14} /></IconButton>
                  </div>
                ))}
                {notes.filter((note) => note.path === selectedFile.path && note.hunkId !== null && note.stale && !selectedFile.hunks.some((hunk) => hunk.id === note.hunkId)).map((note) => (
                  <div className="diff-review-note is-stale" key={note.id}>
                    <span><StickyNote size={14} /><strong>Stale note · target changed</strong><small>{note.body}</small></span>
                    <button type="button" onClick={() => onAddTextToPrompt(notePromptText(note))}><MessageSquarePlus size={14} />Prompt</button>
                    <IconButton label={noteControlLabel("Edit", "stale note", note)} onClick={() => void editNote(note)}><Pencil size={14} /></IconButton>
                    <IconButton label={noteControlLabel("Delete", "stale note", note)} onClick={() => void deleteNote(note)}><Trash2 size={14} /></IconButton>
                  </div>
                ))}
                {reviewLockReason && <p className="panel-notice diff-review-paused" role="status">{reviewLockMessages[reviewLockReason]}</p>}
                {!selection && comment && <p className="panel-notice diff-review-held" role="status">The diff changed while it refreshed. Select lines again to continue your draft.</p>}
                {selectedFile.hunks.length === 0 && <p className="panel-notice">{textlessChange(selectedFile)}</p>}
                {selectedFile.hunks.map((hunk) => {
                  const shown = hunkMatchesFilter(selectedFile, hunk);
                  const statusFile = files.find((candidate) => candidate.path === selectedFile.path);
                  const hunkSummary = fileSummary?.hunks.find((item) => item.hunkId === hunk.id)?.summary;
                  const selected = reviewSelection(selectedFile, hunk);
                  const changedSelection = selected ? hunk.lines.some((line) => selected.lineIds.includes(line.id) && (line.kind === "addition" || line.kind === "deletion")) : false;
                  const hunkNotes = notes.filter((note) => note.path === selectedFile.path && note.hunkId === hunk.id);
                  const hunkAnswer = selectionAnswer
                    && (selectionAnswer.repositoryPath ?? ".") === repositoryPath
                    && selectionAnswer.fingerprint === structured.fingerprint
                    && selectionAnswer.filePath === selectedFile.path
                    && selectionAnswer.hunkId === hunk.id
                    ? selectionAnswer
                    : null;
                  return <div className="diff-filter-row" inert={!shown} key={hunk.id}><div><section className="diff-hunk" id={`review-${hunk.id}`}>
                    <div className="diff-hunk-header">
                      <code>{hunk.header}</code>{hunkSummary && <span>{hunkSummary}<ClassificationHints hints={fileSummary?.hunks.find((item) => item.hunkId === hunk.id)?.classifications} /></span>}
                      <span className="diff-hunk-actions diff-review-icon-actions">
                        {persistentReview && <IconButton label={hunkReviewed(selectedFile, hunk) ? "Reviewed" : "Mark reviewed"} className={clsx(hunkReviewed(selectedFile, hunk) && "is-reviewed")} aria-disabled={reviewLocked || undefined} onClick={() => void toggleState(selectedFile, hunk)}><Check size={14} /></IconButton>}
                        {persistentReview && <IconButton label="Note" aria-disabled={reviewLocked || undefined} onClick={() => void createScopedNote(selectedFile, hunk)}><StickyNote size={14} /></IconButton>}
                      </span>
                    </div>
                    {hunkAnswer && <SelectionReviewAnswerCard answer={hunkAnswer} onDismiss={onDismissSelectionAnswer} />}
                    {hunkNotes.map((note) => (
                      <div className={clsx("diff-review-note", note.stale && "is-stale")} key={note.id}>
                        <span><StickyNote size={14} /><strong>{note.lineIds.length > 0 ? `${note.lineIds.length}-line note` : "Hunk note"}{note.stale ? " · stale" : ""}</strong><small>{note.body}</small></span>
                        <button type="button" onClick={() => onAddTextToPrompt(notePromptText(note))}><MessageSquarePlus size={14} />Prompt</button>
                        {agentRevision && <button type="button" disabled={note.stale} aria-disabled={reviewLocked || undefined} onClick={() => void requestNoteRevision(note, selectedFile, hunk)}><Pencil size={14} />Revise</button>}
                        <IconButton label={noteControlLabel("Edit", hunkNoteKind(note), note)} onClick={() => void editNote(note)}><Pencil size={14} /></IconButton>
                        <IconButton label={noteControlLabel("Delete", hunkNoteKind(note), note)} onClick={() => void deleteNote(note)}><Trash2 size={14} /></IconButton>
                      </div>
                    ))}
                    <ChangesDiffLines
                      hunk={hunk}
                      render={hunkRenders.get(hunk) ?? emptyHunkRender}
                      view={diffView.renderedMode}
                      selectedLineIds={selected?.lineIds ?? null}
                      reviewLocked={reviewLocked}
                      onChooseLine={(index, extend) => chooseLine(hunk, index, extend)}
                      popover={selected && (
                        <div className="diff-selection-popover">
                          <div className="diff-selection-actions">
                            <button type="button" disabled={questionRunning} aria-disabled={reviewLocked || undefined} onClick={() => chooseAction("ask")}><CircleHelp size={14} />Ask about</button>
                            {agentRevision && <button type="button" aria-disabled={reviewLocked || undefined} onClick={() => chooseAction("revise")}><Pencil size={14} />Request revision</button>}
                            {selectiveRevert && <button type="button" onClick={() => chooseAction("revert")} disabled={!changedSelection || diff?.truncated} aria-disabled={reviewLocked || undefined}><RotateCcw size={14} />Revert</button>}
                            {persistentReview && <button type="button" aria-disabled={reviewLocked || undefined} onClick={() => chooseAction("note")}><StickyNote size={14} />Note</button>}
                            <button type="button" aria-disabled={reviewLocked || undefined} onClick={() => addSelectionToPrompt(selectedFile, hunk, selected)}><MessageSquarePlus size={14} />Add to prompt</button>
                            <IconButton label="Clear selection" onClick={clearSelection}><X size={14} /></IconButton>
                          </div>
                          {reviewAction && (
                            <form onSubmit={(event) => { event.preventDefault(); void submit(selectedFile, hunk); }}>
                              <textarea autoFocus value={comment} maxLength={reviewAction === "note" ? 8_000 : 2_000} placeholder={reviewAction === "ask" ? "What would you like to know?" : reviewAction === "revise" ? "Describe the revision you want…" : reviewAction === "note" ? "Write a local note about this range…" : "Optional note about the revert…"} onChange={(event) => setComment(event.currentTarget.value)} />
                              {reviewAction === "revert" && (
                                <div className="diff-reversal-scope">
                                  <strong>{selectedFile.path}</strong>
                                  <code>{hunk.header}</code>
                                  <span>
                                    {selected.lineIds.length} selected lines · Candidate Git layers: {
                                      statusFile?.staged && statusFile.unstaged
                                        ? "index (staged) and working tree (mixed file)"
                                        : statusFile?.staged
                                          ? "index (staged)"
                                          : "working tree"
                                    }
                                  </span>
                                  <small>A complete, current diff and both Git layers will be revalidated before an immediate reversible backup and atomic file update.</small>
                                </div>
                              )}
                              <div>
                                <span>{selected.lineIds.length} selected lines</span>
                                {reviewAction === "ask" && submitting && onCancelAsk ? (
                                  <button
                                    type="button"
                                    className="subtle-button"
                                    disabled={stoppingAsk}
                                    onClick={requestQuestionStop}
                                  >
                                    {stoppingAsk ? <LoadingMark label="Stopping review question" /> : <Square size={14} />}
                                    {stoppingAsk ? "Stopping…" : "Stop asking"}
                                  </button>
                                ) : (
                                  <button type="submit" className="primary-button" disabled={submitting || reviewLocked || (reviewAction === "note" && !comment.trim())}>{submitting ? <LoadingMark label={actionLabel(reviewAction)} /> : actionLabel(reviewAction)}</button>
                                )}
                              </div>
                            </form>
                          )}
                        </div>
                      )}
                    />
                  </section></div></div>;
                })}
                {selectionError && <p className="panel-notice diff-selection-error" role="alert">{selectionError}</p>}
              </div>
            ) : <div className="panel-empty changes-empty"><h3>{selectedPath ? "Diff unavailable" : diffEmptyState?.title ?? "Select a file"}</h3>{selectedPath ? <p>This file is outside the bounded diff preview. Refresh after reducing the change set.</p> : diffEmptyState?.detail && <p>{diffEmptyState.detail}</p>}</div>}
            {diff?.truncated && <p className="panel-notice diff-truncated">This diff is truncated to keep the workspace responsive.</p>}
          </div>
          );
          const fileList = fileNavigator?.(accordionModel) ?? <nav className={clsx("changes-file-list", accordion && "is-accordion")} aria-label="Changed files">
            {(() => {
              const shown = files.filter((file) => visibleFiles.some((visible) => visible.path === file.path));
              const selectedIndex = shown.findIndex((file) => file.path === accordionPath);
              return shown.map((file, index) => {
                const parts = changedFilePathParts(file.path);
                const diffFile = structured.files.find((candidate) => candidate.path === file.path);
                const language = sourceLanguageForFile(file.path);
                const current = file.path === accordionPath;
                const open = accordionModel !== null && current && accordionModel.expanded;
                return (
                  <div className="change-file-row" data-accordion-after={accordionModel && selectedIndex >= 0 && index > selectedIndex ? "" : undefined} key={file.path}>
                    {accordionModel && (
                      <button
                        type="button"
                        className="changes-accordion-toggle"
                        aria-label={open ? `Collapse ${file.path}` : `Expand ${file.path}`}
                        aria-expanded={open}
                        aria-controls={current ? accordionModel.bodyId : undefined}
                        onClick={() => {
                          if (current) {
                            accordionModel.onToggle();
                            return;
                          }
                          clearSelection();
                          onSelectFile(file.path);
                        }}
                      >
                        {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                      </button>
                    )}
                    <button type="button" className={clsx("change-file-button", file.path === selectedPath && "is-selected")} data-language-family={language.family} aria-pressed={file.path === selectedPath} onClick={() => {
                      if (current) {
                        if (accordionModel && !accordionModel.expanded) accordionModel.onToggle();
                        return;
                      }
                      clearSelection();
                      onSelectFile(file.path);
                    }}>
                      <span className="change-file-leading"><FileCode2 className="file-language-icon" size={14} /><TooltipText className="change-file-status" aria-hidden="true" tooltip={changedFileStatusTitle(file)}>{changedFileStatusCode(file)}</TooltipText><span className="visually-hidden">{changedFileStatusTitle(file)}</span></span>
                      <span className="change-file-copy"><span className="change-file-name">{parts.name}</span>{parts.parent && <span className="change-file-path">{parts.parent}</span>}</span>
                      <span className="change-file-stats">
                        <span className="file-insertions">+{file.insertions}</span>
                        <span className="file-deletions">−{file.deletions}</span>
                      </span>
                      {diffFile && fileReviewed(diffFile) && <Check className="change-file-reviewed" size={14} aria-label="File reviewed" />}
                    </button>
                  </div>
                );
              });
            })()}
          </nav>;
          return (
            <ChangesSplitLayout
              split={diffView.renderedMode === "split"}
              accordion={accordion}
              fileCount={toolbarFiles}
              selectedPath={selectedFile?.path ?? selectedPath}
              picker={compactFileNavigator ?? <div className="changes-file-picker"><select aria-label="Changed file" value={selectedPath ?? files[0]?.path ?? ""} onChange={(event) => { clearSelection(); onSelectFile(event.target.value); }}>{files.map((file) => <option value={file.path} key={file.path}>{changedFileStatusCode(file)} · {file.path}</option>)}</select></div>}
              fileList={fileList}
            >
              {diffPane}
            </ChangesSplitLayout>
          );
        })()
      )}
    </section>
  );
}
