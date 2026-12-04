import { useRef, useState } from "react";
import {
  ChevronDown,
  Ellipsis,
  ExternalLink,
  FileCode2,
  Files,
  GitCompareArrows,
  TriangleAlert,
} from "lucide-react";
import {
  shouldShowTurnGitArtifactSummary,
  type TurnGitArtifactSummary,
} from "../../utils/responseTimeline";
import { sourceLanguageForFile } from "@shared/source-language";
import { TURN_COMPARE_EXPIRED_DESCRIPTION } from "@shared/turn-checkpoint";
import { TooltipButton } from "../TooltipButton";
import { TasksMenu } from "../tasks/TasksMenu";
import "./ChangedFilesCard.css";
import type { ResponseTimelineProps } from "./types";

const CHANGED_FILES_PREVIEW = 5;
const CHANGED_FILES_LIMIT = 100;

function ChangedFilesMore({
  artifactId,
  compareExpired,
  onCompare,
}: {
  artifactId: string;
  compareExpired: boolean;
  onCompare: () => void;
}): React.JSX.Element {
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = `turn-changed-files-menu-${artifactId}`;
  return (
    <>
      <TooltipButton
        ref={trigger}
        className="turn-changed-files-icon"
        tooltip="More changed-file actions"
        aria-label="More changed-file actions"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-controls={anchor ? menuId : undefined}
        onClick={(event) => {
          if (anchor) {
            setAnchor(null);
            return;
          }
          const box = event.currentTarget.getBoundingClientRect();
          setAnchor({ x: box.right - 200, y: box.bottom + 4 });
        }}
      >
        <Ellipsis size={14} aria-hidden="true" />
      </TooltipButton>
      {anchor && (
        <TasksMenu
          id={menuId}
          label="Changed-file actions"
          className="turn-changed-files-menu"
          anchor={anchor}
          trigger={trigger.current}
          items={[{
            id: "compare",
            label: compareExpired ? "Compare unavailable" : "Compare with previous turn",
            icon: <GitCompareArrows size={14} aria-hidden="true" />,
            disabled: compareExpired,
            ...(compareExpired ? { description: TURN_COMPARE_EXPIRED_DESCRIPTION } : {}),
            onSelect: onCompare,
          }]}
          onDismiss={() => setAnchor(null)}
        />
      )}
    </>
  );
}

export function ChangedFilesSummary({
  artifact,
  previousTurnId,
  previousCompareExpired = false,
  defaultOpen = false,
  props,
  onBeforeToggle,
  onAfterToggle,
}: {
  artifact: TurnGitArtifactSummary;
  previousTurnId: string | null;
  previousCompareExpired?: boolean;
  defaultOpen?: boolean;
  props: ResponseTimelineProps;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}): React.JSX.Element {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [showAll, setShowAll] = useState(false);
  const expanded = chosen ?? defaultOpen;
  const detailsId = `turn-changed-files-details-${artifact.id}`;
  if (artifact.status === "pending") {
    return (
      <div
        className="turn-changed-files is-pending"
        data-turn-git-artifact-id={artifact.id}
        data-turn-jump-target="artifact"
        tabIndex={-1}
      >
        <Files size={14} aria-hidden="true" />
        <span><strong>Capturing changes…</strong></span>
      </div>
    );
  }
  if (
    artifact.status === "unavailable"
    || artifact.status === "failed"
    || artifact.completeness === "unavailable"
  ) {
    return (
      <div
        className="turn-changed-files is-unavailable"
        data-turn-git-artifact-id={artifact.id}
        data-turn-jump-target="artifact"
        tabIndex={-1}
      >
        <span>
          <strong>Turn changes unavailable</strong>
          <small>{artifact.failureReason ?? "No Git snapshot for this turn"}</small>
        </span>
      </div>
    );
  }
  const patchAvailable = turnGitArtifactPatchAvailable(artifact);
  const completenessWarning = turnGitArtifactCompletenessWarning(artifact);
  const toggle = (): void => {
    onBeforeToggle?.();
    setChosen(!expanded);
    window.requestAnimationFrame(() => onAfterToggle?.());
  };
  const visibleFiles = artifact.files.slice(0, showAll ? CHANGED_FILES_LIMIT : CHANGED_FILES_PREVIEW);
  const hiddenCount = Math.min(artifact.files.length, CHANGED_FILES_LIMIT) - visibleFiles.length;
  const compareExpired = Boolean(artifact.afterSnapshotExpired || previousCompareExpired);
  return (
    <section
      className="turn-changed-files"
      aria-label="Changed by this turn"
      data-turn-git-artifact-id={artifact.id}
      data-turn-jump-target="artifact"
      data-expanded={expanded ? "true" : "false"}
      tabIndex={-1}
    >
      <header className="turn-changed-files-header">
        <button
          type="button"
          className="turn-changed-files-disclosure"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={toggle}
        >
          <Files size={14} aria-hidden="true" />
          <span className="turn-changed-files-summary-copy">
            <strong>{artifact.files.length} {artifact.files.length === 1 ? "file" : "files"} changed</strong>
            <small>
              <span className="turn-changed-files-insertions">+{artifact.insertions}</span> <span className="turn-changed-files-deletions">−{artifact.deletions}</span>
              {artifact.branch && <span className="turn-changed-files-branch"> · {artifact.branch}</span>}
            </small>
          </span>
          <ChevronDown size={14} className="turn-changed-files-chevron" aria-hidden="true" />
        </button>
        <TooltipButton
          className="turn-changed-files-review"
          disabled={!patchAvailable}
          tooltip={patchAvailable ? "Open exact turn diff" : "The stored patch is unavailable"}
          onClick={() => props.onOpenTurnDiff(artifact.turnId)}
        >
          <GitCompareArrows size={14} aria-hidden="true" />
          <span>Review</span>
        </TooltipButton>
        {previousTurnId && (
          <ChangedFilesMore
            artifactId={artifact.id}
            compareExpired={compareExpired}
            onCompare={() => props.onCompareTurnArtifacts(previousTurnId, artifact.turnId)}
          />
        )}
      </header>
      <div className="turn-changed-files-body" id={detailsId} hidden={!expanded}>
        {completenessWarning && (
          <p className="turn-changed-files-warning">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>{completenessWarning}</span>
          </p>
        )}
        <div className="turn-changed-files-list" role="list">
          {visibleFiles.map((file) => {
            const language = sourceLanguageForFile(file.path);
            return (
              <span
                key={file.path}
                role="listitem"
                data-language-family={language.family}
              >
                <TooltipButton
                  disabled={!patchAvailable}
                  tooltip={patchAvailable ? `Open this turn's diff for ${file.path}` : "The stored patch is unavailable"}
                  onClick={() => props.onOpenTurnDiff(artifact.turnId, file.path)}
                >
                  <FileCode2
                    className="file-language-icon"
                    size={14}
                    aria-hidden="true"
                  />
                  <code>{file.path}</code>
                  <small>
                    <span className="turn-changed-files-insertions">+{file.insertions}</span>{" "}
                    <span className="turn-changed-files-deletions">−{file.deletions}</span>
                    <span className="visually-hidden"> · {file.status}</span>
                  </small>
                </TooltipButton>
                <TooltipButton
                  tooltip={`Open ${file.path}`}
                  aria-label={`Open ${file.path}`}
                  onClick={() => props.onOpenTurnFile(file.path)}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                </TooltipButton>
              </span>
            );
          })}
        </div>
        {hiddenCount > 0 && (
          <button
            type="button"
            className="turn-changed-files-more-files"
            aria-controls={detailsId}
            onClick={() => {
              onBeforeToggle?.();
              setShowAll(true);
              window.requestAnimationFrame(() => onAfterToggle?.());
            }}
          >
            Show {hiddenCount} more {hiddenCount === 1 ? "file" : "files"}
          </button>
        )}
        {artifact.files.length > CHANGED_FILES_LIMIT && showAll && (
          <p className="turn-changed-files-overflow">
            {artifact.files.length - CHANGED_FILES_LIMIT} more files in the turn diff
          </p>
        )}
      </div>
    </section>
  );
}

export function turnGitArtifactPatchAvailable(
  artifact: TurnGitArtifactSummary,
): boolean {
  return artifact.patchState === "available" || artifact.patchState === "truncated";
}

export function turnGitArtifactCompletenessWarning(
  artifact: TurnGitArtifactSummary,
): string | null {
  if (artifact.failureReason) return artifact.failureReason;
  const warnings: string[] = [];
  if (artifact.completeness === "truncated") {
    warnings.push(
      "This historical artifact reached a capture limit; its file list, totals, or stored patch may be incomplete.",
    );
  } else if (artifact.completeness === "partial") {
    warnings.push("Only a partial historical Git capture is available for this turn.");
  }
  if (artifact.patchState === "expired") {
    warnings.push("The stored patch has expired; the historical file summary is still available.");
  } else if (artifact.patchState === "failed") {
    warnings.push("The historical file summary is available, but its stored patch could not be read.");
  } else if (artifact.patchState === "none") {
    warnings.push("The historical file summary is available without a stored patch.");
  }
  return warnings.length > 0 ? warnings.join(" ") : null;
}

export function shouldShowChangedFilesSummary(
  artifact: TurnGitArtifactSummary,
): boolean {
  return shouldShowTurnGitArtifactSummary(artifact);
}
