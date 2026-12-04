import clsx from "clsx";
import { ChevronDown, ChevronRight, ExternalLink, FileCode2, Minus, Plus } from "lucide-react";
import type { ChangedFile, WorkspaceGitRepositorySnapshot } from "@shared/contracts";
import { sourceLanguageForFile } from "@shared/source-language";
import {
  workspaceGitIdentity,
  workspaceGitOpenFilePath,
  workspaceGitRepositoryLabel,
  type WorkspaceGitFileIdentity,
} from "../utils/workspaceGit";
import { projectPathContextMenu } from "../utils/contextMenu";
import { changedFilePathParts, changedFileStatusCode, changedFileStatusTitle, type ChangesAccordion } from "./ChangesPanel";
import { TooltipButton } from "./TooltipButton";
import { TooltipText } from "./TooltipText";

export function stageableFile(file: ChangedFile): boolean {
  return file.unstaged && file.status !== "unmerged";
}

export function unstageableFile(file: ChangedFile): boolean {
  return file.staged && file.status !== "unmerged";
}

export interface WorkspaceRepositoryFileListProps {
  repository: WorkspaceGitRepositorySnapshot;
  projectName: string;
  selection: WorkspaceGitFileIdentity | null;
  stagingAvailable: boolean;
  stagingDisabled: boolean;
  projectId: string | undefined;
  projectRoot: string | undefined;
  conversationId: string | undefined;
  accordion: ChangesAccordion | null;
  onSelect: (identity: WorkspaceGitFileIdentity) => void;
  onChangeIndex: (type: "git.stage" | "git.unstage", paths: readonly string[]) => void;
  onOpenWorkspaceFile: (path: string) => void;
}

export function WorkspaceRepositoryFileList({
  repository,
  projectName,
  selection,
  stagingAvailable,
  stagingDisabled,
  projectId,
  projectRoot,
  conversationId,
  accordion,
  onSelect,
  onChangeIndex,
  onOpenWorkspaceFile,
}: WorkspaceRepositoryFileListProps): React.JSX.Element {
  const label = workspaceGitRepositoryLabel(
    projectName,
    repository.repositoryPath,
  );
  const stagedFiles = repository.files.filter(
    (file) => file.staged && !file.unstaged,
  );
  const workingFiles = repository.files.filter(
    (file) => !file.staged || file.unstaged,
  );
  const groups = stagedFiles.length > 0 || stagingAvailable
    ? [
        { label: "Staged", files: stagedFiles, index: "staged" as const },
        { label: "Changes", files: workingFiles, index: "working" as const },
      ]
    : [{ label: null, files: workingFiles, index: "working" as const }];
  const allStageable = repository.files.filter(stageableFile).map(({ path }) => path);
  const allUnstageable = repository.files.filter(unstageableFile).map(({ path }) => path);
  const orderedPaths = groups.flatMap((group) => group.files.map((file) => file.path));
  const selectedPath = selection?.repositoryPath === repository.repositoryPath ? selection.filePath : null;
  const selectedIndex = selectedPath === null ? -1 : orderedPaths.indexOf(selectedPath);
  const afterSelection = (path: string | null): "" | undefined => {
    if (!accordion || selectedIndex < 0) return undefined;
    if (path === null) return "";
    return orderedPaths.indexOf(path) > selectedIndex ? "" : undefined;
  };
  return (
    <nav className={clsx("changes-file-list workspace-repository-list", accordion && "is-accordion")} aria-label="Git repositories and changed files">
      <ul className="workspace-repository-files workspace-repository-flat-files" role="list">
        {groups.flatMap((group) => [
          ...(group.label && group.files.length > 0
            ? [<li className="workspace-change-section-heading" data-accordion-after={afterSelection(group.files[0]!.path)} key={`heading:${group.label}`}>
                <span className="workspace-change-section-title">{group.label}<span>{group.files.length}</span></span>
                {stagingAvailable && (group.index === "staged"
                  ? allUnstageable.length > 0 && (
                      <button
                        type="button"
                        className="text-button workspace-change-section-action"
                        aria-label={`Unstage all ${allUnstageable.length} staged ${allUnstageable.length === 1 ? "file" : "files"} in ${label}`}
                        disabled={stagingDisabled}
                        onClick={() => onChangeIndex("git.unstage", allUnstageable)}
                      >Unstage all</button>
                    )
                  : allStageable.length > 0 && (
                      <button
                        type="button"
                        className="text-button workspace-change-section-action"
                        aria-label={`Stage all ${allStageable.length} changed ${allStageable.length === 1 ? "file" : "files"} in ${label}`}
                        disabled={stagingDisabled}
                        onClick={() => onChangeIndex("git.stage", allStageable)}
                      >Stage all</button>
                    ))}
              </li>]
            : []),
          ...group.files.flatMap((file) => {
            const language = sourceLanguageForFile(file.path);
            const identity = {
              repositoryPath: repository.repositoryPath,
              filePath: file.path,
            };
            const openPath = workspaceGitOpenFilePath(repository, file.path);
            const isSelected = selection
              ? workspaceGitIdentity(selection) === workspaceGitIdentity(identity)
              : false;
            const { name, parent } = changedFilePathParts(file.path);
            const canStageFile = stagingAvailable && !stagingDisabled && stageableFile(file);
            const canUnstageFile = stagingAvailable && !stagingDisabled && unstageableFile(file);
            const rowIndexActions = !stagingAvailable
              ? []
              : [
                  ...(group.index === "working" && stageableFile(file) ? ["git.stage" as const] : []),
                  ...(unstageableFile(file) ? ["git.unstage" as const] : []),
                ];
            const menu = openPath !== null && projectId && projectRoot
              ? projectPathContextMenu<HTMLButtonElement>("diff-file", {
                  projectId,
                  conversationId,
                  projectRoot,
                  relativePath: openPath,
                  open: () => onOpenWorkspaceFile(openPath),
                  ...(canStageFile ? { stage: () => onChangeIndex("git.stage", [file.path]) } : {}),
                  ...(canUnstageFile ? { unstage: () => onChangeIndex("git.unstage", [file.path]) } : {}),
                })
              : undefined;
            const open = accordion !== null && isSelected && accordion.expanded;
            return [
              <li data-accordion-after={afterSelection(file.path)} key={file.path}>
                {accordion && (
                  <button
                    type="button"
                    className="changes-accordion-toggle"
                    aria-label={open ? `Collapse ${file.path}` : `Expand ${file.path}`}
                    aria-expanded={open}
                    aria-controls={isSelected ? accordion.bodyId : undefined}
                    onClick={() => {
                      if (isSelected) accordion.onToggle();
                      else onSelect(identity);
                    }}
                  >
                    {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                  </button>
                )}
                <button
                  type="button"
                  className={clsx("workspace-repository-file", isSelected && "is-selected")}
                  data-language-family={language.family}
                  aria-current={isSelected ? "true" : undefined}
                  onClick={() => {
                    if (accordion && isSelected && !accordion.expanded) accordion.onToggle();
                    else onSelect(identity);
                  }}
                  onContextMenu={menu?.onContextMenu}
                  onKeyDown={menu?.onKeyDown}
                >
                  <span className="change-file-leading"><FileCode2 className="file-language-icon" size={14} /><TooltipText className="change-file-status" aria-hidden="true" tooltip={changedFileStatusTitle(file)}>{changedFileStatusCode(file)}</TooltipText><span className="visually-hidden">{changedFileStatusTitle(file)}</span></span>
                  <span className="workspace-repository-file-copy"><strong title={file.path}>{name}</strong>{parent && <small>{parent}</small>}</span>
                  <span className="workspace-repository-file-stats"><span><b>+{file.insertions}</b><i>−{file.deletions}</i></span></span>
                </button>
                <span className="workspace-repository-row-actions">
                {rowIndexActions.map((rowIndexAction) => (
                  <TooltipButton
                    key={rowIndexAction}
                    className="icon-button workspace-repository-index-action"
                    aria-label={`${rowIndexAction === "git.stage" ? "Stage" : "Unstage"} ${file.path} in ${label}`}
                    tooltip={rowIndexAction === "git.stage"
                      ? file.staged ? `Stage the rest of ${file.path}` : `Stage ${file.path}`
                      : file.unstaged ? `Unstage the staged part of ${file.path}` : `Unstage ${file.path}`}
                    disabled={stagingDisabled}
                    onClick={() => onChangeIndex(rowIndexAction, [file.path])}
                  >
                    {rowIndexAction === "git.stage" ? <Plus size={14} /> : <Minus size={14} />}
                  </TooltipButton>
                ))}
                <TooltipButton
                  className="icon-button"
                  aria-label={`Open ${file.path} from ${label}`}
                  tooltip={openPath === null ? "This file is outside the project folder." : `Open ${file.path} from ${label}`}
                  disabled={openPath === null}
                  onClick={() => { if (openPath !== null) onOpenWorkspaceFile(openPath); }}
                >
                  <ExternalLink size={14} />
                </TooltipButton>
                </span>
              </li>,
            ];
          }),
        ])}
      </ul>
      {repository.truncated && <p className="workspace-repository-warning" data-accordion-after={afterSelection(null)}>Status is truncated; some changed files are not shown.</p>}
    </nav>
  );
}
