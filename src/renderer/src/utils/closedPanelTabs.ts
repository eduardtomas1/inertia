import type { WorkspacePanelSurface } from "../components/workspacePanelTypes";
import { delegatedAgentSurfaceId, isWorkspacePanelSurface, nativeAgentSurfaceRef } from "./rightPanelSurfaces";
import { layoutStorage } from "./layoutStorage";

const STORAGE_KEY = "inertia:layout:closed-panel-tabs:v1";
const MAX_CLOSED_TABS = 20;
export const PENDING_PANEL_OPEN_TTL_MS = 10_000;

interface ClosedPanelTab {
  conversationId: string;
  surface: WorkspacePanelSurface;
}

interface PanelTabHost {
  isOpen: (surface: WorkspacePanelSurface) => boolean;
  open: (surface: WorkspacePanelSurface) => void;
}

export type ConversationPresence = "live" | "archived" | "deleted" | "unknown";

export interface ReopenContext {
  snapshotReady: boolean;
  known: (conversationId: string) => ConversationPresence | null;
  read: (conversationId: string) => Promise<ConversationPresence>;
  navigate: (conversationId: string) => boolean;
  unreachable?: (conversationId: string) => boolean;
}

const hosts = new Map<string, PanelTabHost[]>();
let pending: ClosedPanelTab | null = null;
let pendingFromReopen = false;
let pendingExpiresAt: number | null = null;

function isClosedPanelTab(value: unknown): value is ClosedPanelTab {
  const entry = value as Partial<ClosedPanelTab> | null;
  return typeof entry?.conversationId === "string"
    && entry.conversationId.length > 0
    && typeof entry.surface === "string"
    && isWorkspacePanelSurface(entry.surface);
}

export function readClosedPanelTabs(): ClosedPanelTab[] {
  try {
    const parsed: unknown = JSON.parse(layoutStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isClosedPanelTab).slice(0, MAX_CLOSED_TABS) : [];
  } catch {
    return [];
  }
}

function writeClosedPanelTabs(entries: readonly ClosedPanelTab[]): void {
  layoutStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_CLOSED_TABS)));
}

export function rememberClosedPanelTabs(conversationId: string, surfaces: readonly WorkspacePanelSurface[]): void {
  const closed = surfaces.filter((surface) => surface !== "terminal").reverse();
  if (closed.length === 0) return;
  const kept = readClosedPanelTabs().filter((entry) =>
    entry.conversationId !== conversationId || !closed.some((surface) => surface === entry.surface));
  writeClosedPanelTabs([...closed.map((surface) => ({ conversationId, surface })), ...kept]);
}

export function registerPanelTabHost(conversationId: string, host: PanelTabHost): () => void {
  hosts.set(conversationId, [host, ...(hosts.get(conversationId) ?? [])]);
  return () => {
    const remaining = (hosts.get(conversationId) ?? []).filter((entry) => entry !== host);
    if (remaining.length > 0) hosts.set(conversationId, remaining);
    else hosts.delete(conversationId);
  };
}

export function openPanelTabSurface(conversationId: string, surface: WorkspacePanelSurface): void {
  const host = hosts.get(conversationId)?.[0];
  if (host) {
    host.open(surface);
    return;
  }
  pending = { conversationId, surface };
  pendingFromReopen = false;
  pendingExpiresAt = performance.now() + PENDING_PANEL_OPEN_TTL_MS;
}

export function takePendingReopen(conversationId: string): WorkspacePanelSurface | null {
  if (pendingExpiresAt !== null && performance.now() > pendingExpiresAt) {
    pending = null;
    pendingFromReopen = false;
    pendingExpiresAt = null;
  }
  if (pending?.conversationId !== conversationId) return null;
  const entry = pending;
  const fromReopen = pendingFromReopen;
  pending = null;
  pendingFromReopen = false;
  pendingExpiresAt = null;
  if (fromReopen) removeClosedPanelTab(entry);
  return entry.surface;
}

function sameEntry(left: ClosedPanelTab, right: ClosedPanelTab): boolean {
  return left.conversationId === right.conversationId && left.surface === right.surface;
}

function removeClosedPanelTab(entry: ClosedPanelTab): void {
  writeClosedPanelTabs(readClosedPanelTabs().filter((stored) => !sameEntry(stored, entry)));
}

function deferClosedPanelTab(entry: ClosedPanelTab): void {
  writeClosedPanelTabs([...readClosedPanelTabs().filter((stored) => !sameEntry(stored, entry)), entry]);
}

let reopening = false;

export async function reopenClosedPanelTab(context: ReopenContext): Promise<boolean> {
  if (!context.snapshotReady || reopening) return false;
  reopening = true;
  try {
    const presence = async (conversationId: string): Promise<ConversationPresence> =>
      context.known(conversationId) ?? await context.read(conversationId).catch((): ConversationPresence => "unknown");
    for (const entry of readClosedPanelTabs()) {
      const owner = await presence(entry.conversationId);
      if (owner === "deleted") {
        removeClosedPanelTab(entry);
        continue;
      }
      if (owner !== "live" || context.unreachable?.(entry.conversationId)) continue;
      const nativeOwner = nativeAgentSurfaceRef(entry.surface)?.ownerConversationId ?? null;
      const childId = delegatedAgentSurfaceId(entry.surface)
        ?? (nativeOwner !== null && nativeOwner !== entry.conversationId ? nativeOwner : null);
      if (childId !== null) {
        const child = await presence(childId);
        if (child === "deleted") {
          removeClosedPanelTab(entry);
          continue;
        }
        if (child === "unknown") continue;
      }
      const host = hosts.get(entry.conversationId)?.[0];
      if (host?.isOpen(entry.surface)) {
        removeClosedPanelTab(entry);
        continue;
      }
      if (host) {
        removeClosedPanelTab(entry);
        host.open(entry.surface);
        return true;
      }
      pending = entry;
      pendingFromReopen = true;
      pendingExpiresAt = null;
      if (!context.navigate(entry.conversationId)) {
        pending = null;
        pendingFromReopen = false;
        pendingExpiresAt = null;
        deferClosedPanelTab(entry);
        return false;
      }
      return true;
    }
    return false;
  } finally {
    reopening = false;
  }
}

export function isReopenClosedTabChord(event: KeyboardEvent, platform: string): boolean {
  const modifier = platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = /^Key[A-Z]$/u.test(event.code ?? "") ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
  return modifier && event.shiftKey && !event.altKey && !event.isComposing && key === "t";
}
