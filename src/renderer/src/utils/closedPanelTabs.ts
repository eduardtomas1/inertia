import type { WorkspacePanelSurface } from "../components/workspacePanelTypes";
import { delegatedAgentSurfaceId, isWorkspacePanelSurface } from "./rightPanelSurfaces";
import { layoutStorage } from "./layoutStorage";

const STORAGE_KEY = "inertia:layout:closed-panel-tabs:v1";
const MAX_CLOSED_TABS = 20;

export interface ClosedPanelTab {
  conversationId: string;
  surface: WorkspacePanelSurface;
}

export interface PanelTabHost {
  isOpen: (surface: WorkspacePanelSurface) => boolean;
  open: (surface: WorkspacePanelSurface) => void;
}

export interface ReopenContext {
  conversationExists: (conversationId: string) => boolean | null;
  childExists: (childConversationId: string) => boolean;
  navigate: (conversationId: string) => boolean;
}

const hosts = new Map<string, PanelTabHost[]>();
let pending: ClosedPanelTab | null = null;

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

export function takePendingReopen(conversationId: string): WorkspacePanelSurface | null {
  if (pending?.conversationId !== conversationId) return null;
  const { surface } = pending;
  pending = null;
  return surface;
}

export function reopenClosedPanelTab(context: ReopenContext): boolean {
  const entries = readClosedPanelTabs();
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!;
    const ownerExists = context.conversationExists(entry.conversationId);
    if (ownerExists === null) return false;
    const childId = delegatedAgentSurfaceId(entry.surface);
    const host = hosts.get(entry.conversationId)?.[0];
    const stale = !ownerExists
      || (childId !== null && !context.childExists(childId))
      || Boolean(host?.isOpen(entry.surface));
    if (stale) continue;
    const remaining = entries.slice(index + 1);
    if (host) {
      writeClosedPanelTabs(remaining);
      host.open(entry.surface);
      return true;
    }
    pending = entry;
    if (!context.navigate(entry.conversationId)) {
      pending = null;
      writeClosedPanelTabs(entries.slice(index));
      return false;
    }
    writeClosedPanelTabs(remaining);
    return true;
  }
  writeClosedPanelTabs([]);
  return false;
}

export function isReopenClosedTabChord(event: KeyboardEvent, platform: string): boolean {
  const modifier = platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = /^Key[A-Z]$/u.test(event.code ?? "") ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
  return modifier && event.shiftKey && !event.altKey && !event.isComposing && key === "t";
}
