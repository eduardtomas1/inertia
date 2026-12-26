import { Suspense, useRef } from "react";
import { createPortal } from "react-dom";
import type { GitStatusSnapshot } from "@shared/contracts";

import { useGitActionDispatch } from "../useGitActionDispatch";
import { useChatDetailsLayer } from "./chatDetailsLayer";
import type { ChatDetailsGitActions } from "./chatDetailsTypes";
import { lazySurface } from "../../lazySurface";
import { loadWorkspaceGitActionMenu } from "../../lazySurfaceLoaders";
import { failedPopover } from "../../surfaceFailure";

const WorkspaceGitActionMenu = lazySurface(loadWorkspaceGitActionMenu, failedPopover("The Git menu"));

export function ChatDetailsGitMenu({ id, anchor, status, busy, git, onClose }: {
  id: string;
  anchor: HTMLElement;
  status: GitStatusSnapshot;
  busy: boolean;
  git: ChatDetailsGitActions;
  onClose: (restoreFocus: boolean) => void;
}): React.JSX.Element {
  const layerRef = useRef<HTMLDivElement | null>(null);
  useChatDetailsLayer(anchor, layerRef, onClose);
  const { runAction } = useGitActionDispatch(status, busy, git, () => onClose(false));
  const onOpenHistory = git.onOpenHistory;
  return createPortal(
    <div
      ref={layerRef}
      className="chat-details-git-menu"
      data-chat-details-layer
      style={{ position: "fixed" }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <Suspense fallback={<div className="header-popover git-action-popover" role="status">Loading Git actions…</div>}>
        <WorkspaceGitActionMenu
          id={id}
          status={status}
          busy={busy}
          notice={git.notice}
          onAction={runAction}
          onOpenBranches={() => {
            onClose(false);
            git.onOpenBranches();
          }}
          {...(onOpenHistory ? {
            onOpenHistory: () => {
              onClose(false);
              onOpenHistory();
            },
          } : {})}
        />
      </Suspense>
    </div>,
    document.body,
  );
}
