import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderGit2, GitBranch } from "lucide-react";
import type { Conversation, Project } from "@shared/contracts";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { ProviderBrandIcon } from "../ProviderBrandIcon";
import { ProjectIcon, ProjectName } from "../ProjectIcon";

export function threadPreviewId(conversationId: string): string {
  return `thread-preview-${conversationId}`;
}

function ThreadPreview({ conversation, project, anchor, onEnter, onLeave }: {
  conversation: Conversation; project?: Project; anchor: HTMLElement;
  onEnter: () => void; onLeave: () => void;
}): React.JSX.Element {
  useNativePreviewSuspension(true);
  const surface = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = surface.current;
    if (!node) return;
    const rect = anchor.getBoundingClientRect();
    node.style.left = `${Math.max(8, Math.min(rect.right + 4, window.innerWidth - node.offsetWidth - 8))}px`;
    node.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - node.offsetHeight - 8))}px`;
  }, [anchor]);
  return createPortal(<div ref={surface} role="tooltip" id={threadPreviewId(conversation.id)}
    className="thread-hover-preview" onPointerEnter={onEnter} onPointerLeave={onLeave}>
    <strong>{conversation.title}</strong>
    <span>{project ? <ProjectIcon project={project} size={14} /> : <FolderGit2 size={14} />}<ProjectName project={project}>{project?.name ?? "Project unavailable"}</ProjectName></span>
    {conversation.branch && <span><GitBranch size={14} />{conversation.branch}</span>}
    <span><ProviderBrandIcon providerId={conversation.providerId} size={14} />{conversation.modelSelection.alias || conversation.model || "Provider default"}</span>
  </div>, document.body);
}

/** One delayed preview for the whole virtualized index; no per-row timers. */
export function useThreadPreview(conversations: readonly Conversation[], projects: readonly Project[], disabled: boolean) {
  const [target, setTarget] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const open = useRef(false);
  const close = useCallback(() => { clearTimer(); setTarget(null); }, [clearTimer]);
  const leave = useCallback(() => {
    clearTimer(); timer.current = setTimeout(() => setTarget(null), 150);
  }, [clearTimer]);
  const enter = useCallback((id: string, anchor: HTMLElement) => {
    clearTimer(); setTarget(null);
    if (disabled) return;
    timer.current = setTimeout(() => {
      if (anchor.isConnected) setTarget({ id, anchor });
    }, 2000);
  }, [clearTimer, disabled]);
  useEffect(() => {
    if (disabled) close();
  }, [close, disabled]);
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      if (open.current && !event.defaultPrevented) event.preventDefault();
      close();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", key, true);
    return () => {
      clearTimer();
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", key, true);
    };
  }, [clearTimer, close]);
  const conversation = target && !disabled && target.anchor.isConnected
    ? conversations.find(({ id }) => id === target.id) : undefined;
  const visible = Boolean(conversation);
  useLayoutEffect(() => {
    open.current = visible;
  }, [visible]);
  return {
    enter, leave, close,
    conversationId: conversation?.id ?? null,
    preview: conversation && target ? <ThreadPreview key={conversation.id} conversation={conversation}
      project={projects.find(({ id }) => id === conversation.projectId)} anchor={target.anchor}
      onEnter={clearTimer} onLeave={leave} /> : null,
  };
}
