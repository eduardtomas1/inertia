import { useEffect, useSyncExternalStore } from "react";

export type SidebarRequest =
  | { kind: "create-group"; conversationId: string }
  | { kind: "new-profile" };

type SidebarRequestKind = SidebarRequest["kind"];
type SidebarRequestOf<Kind extends SidebarRequestKind> = Extract<SidebarRequest, { kind: Kind }>;

interface PendingSidebarRequest {
  request: SidebarRequest;
  expiresAt: number;
}

export const SIDEBAR_REQUEST_LIFETIME_MS = 5_000;

const listeners = new Set<() => void>();
let reveal: (() => void) | null = null;
let pending: PendingSidebarRequest | null = null;

function publish(next: PendingSidebarRequest | null): void {
  pending = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function requestInSidebar(request: SidebarRequest): void {
  reveal?.();
  publish({ request, expiresAt: performance.now() + SIDEBAR_REQUEST_LIFETIME_MS });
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

export function useSidebarRequest<Kind extends SidebarRequestKind>(
  kind: Kind,
  run: ((request: SidebarRequestOf<Kind>) => void) | null,
): void {
  const current = useSyncExternalStore(subscribe, () => pending);
  useEffect(() => {
    if (!run || current === null || current !== pending || current.request.kind !== kind) return;
    publish(null);
    if (performance.now() <= current.expiresAt) run(current.request as SidebarRequestOf<Kind>);
  }, [current, kind, run]);
}
