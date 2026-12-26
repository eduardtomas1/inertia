import { useEffect, useLayoutEffect } from "react";

export type SidebarRequest =
  | { kind: "create-group"; conversationId: string; currentGroupId: string | null }
  | { kind: "rename-group"; conversationId: string; currentGroupId: string }
  | { kind: "new-profile" };

type SidebarRequestKind = SidebarRequest["kind"];
type SidebarRequestOf<Kind extends SidebarRequestKind> = Extract<SidebarRequest, { kind: Kind }>;

interface PendingSidebarRequest {
  request: SidebarRequest;
  expiresAt: number;
}

export const SIDEBAR_REQUEST_LIFETIME_MS = 5_000;

const takers = new Set<() => void>();
let reveal: (() => void) | null = null;
let showChat: ((conversationId: string) => void) | null = null;
let pending: PendingSidebarRequest | null = null;

export function requestInSidebar(request: SidebarRequest): void {
  reveal?.();
  pending = { request, expiresAt: performance.now() + SIDEBAR_REQUEST_LIFETIME_MS };
  for (const take of takers) take();
}

export function useSidebarReveal(
  drawer: boolean,
  setDrawerOpen: (open: boolean) => void,
  setCollapsed: (collapsed: boolean) => void,
): void {
  useEffect(() => {
    const run = (): void => {
      if (drawer) setDrawerOpen(true);
      else setCollapsed(false);
    };
    reveal = run;
    return () => {
      if (reveal === run) reveal = null;
    };
  }, [drawer, setCollapsed, setDrawerOpen]);
}

export function useSidebarChatReveal(show: (conversationId: string) => void): void {
  useLayoutEffect(() => {
    showChat = show;
    return () => {
      if (showChat === show) showChat = null;
    };
  });
}

export function useSidebarRequest<Kind extends SidebarRequestKind>(
  kind: Kind,
  run: ((request: SidebarRequestOf<Kind>) => void) | null,
): void {
  useEffect(() => {
    if (!run) return;
    const take = (): void => {
      const current = pending;
      if (current?.request.kind !== kind) return;
      pending = null;
      if (performance.now() > current.expiresAt) return;
      if ("conversationId" in current.request) showChat?.(current.request.conversationId);
      run(current.request as SidebarRequestOf<Kind>);
    };
    take();
    takers.add(take);
    return () => {
      takers.delete(take);
    };
  }, [kind, run]);
}
