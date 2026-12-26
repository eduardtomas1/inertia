import { lazy, Suspense, useRef } from "react";
import { createPortal } from "react-dom";
import type { GitStatusSnapshot } from "@shared/contracts";

import type { HeaderGitActionId } from "../../../utils/headerGitActions";
import { closeChatDetailsLayerOnKey, useChatDetailsLayerDismiss, useChatDetailsLayerPosition } from "./chatDetailsLayer";
import type { ChatDetailsGitActions } from "./chatDetailsTypes";

const WorkspaceGitActionMenu = lazy(() => import("../../WorkspaceGitActionMenu"));

export function ChatDetailsGitMenu({ id, anchor, status, busy, git, onClose }: {
  id: string;
  anchor: HTMLElement;
  status: GitStatusSnapshot;
  busy: boolean;
  git: ChatDetailsGitActions;
  onClose: (restoreFocus: boolean) => void;
}): React.JSX.Element {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const position = useChatDetailsLayerPosition(anchor);
  useChatDetailsLayerDismiss(anchor, layerRef, onClose);
  const runAction = (action: HeaderGitActionId): void => {
    onClose(false);
    if (action === "commit") git.onCommit();
    else if (action === "fetch") git.onFetch?.();
    else if (action === "pull") git.onPull();
    else if (action === "push") git.onPush();
    else git.onOpenPullRequest();
  };
  const onOpenHistory = git.onOpenHistory;
  return createPortal(
    <div
      ref={layerRef}
      className="chat-details-git-menu"
      data-chat-details-layer
      style={{ position: "fixed", top: position.top, right: position.right }}
      onKeyDown={(event) => { closeChatDetailsLayerOnKey(event, onClose); }}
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
