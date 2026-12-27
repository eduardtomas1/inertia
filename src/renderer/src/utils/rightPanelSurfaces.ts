import type {
  WorkspacePanelSurface,
  WorkspacePanelTab,
} from "../components/workspacePanelTypes";
import { delegatedAgentIdFromTab } from "../components/orchestration/delegated-agents-contract";
import { nativeAgentRefFromTab, type NativeAgentRef } from "../components/native-agents/native-agents-contract";

export const RIGHT_PANEL_SURFACES = [
  "changes",
  "files",
  "preview",
  "terminal",
  "attachments",
  "agents",
  "usage",
  "goal",
  "plan",
] as const satisfies readonly WorkspacePanelTab[];

export const RIGHT_PANEL_SURFACE_META: Record<
  WorkspacePanelTab,
  { label: string; shortcut: string }
> = {
  changes: { label: "Changes", shortcut: "D" },
  files: { label: "Files", shortcut: "F" },
  preview: { label: "Browser", shortcut: "B" },
  terminal: { label: "Terminal", shortcut: "T" },
  attachments: { label: "Attachments", shortcut: "H" },
  agents: { label: "Background tasks", shortcut: "A" },
  usage: { label: "Usage", shortcut: "U" },
  goal: { label: "Goal", shortcut: "G" },
  plan: { label: "Plan", shortcut: "P" },
};

export const WORKSPACE_BOUND_SURFACES = [
  "terminal",
  "changes",
  "files",
  "preview",
] as const satisfies readonly WorkspacePanelTab[];

export const RIGHT_PANEL_SIBLING_MIN_WIDTH = 360;

export const CLOSE_ACTIVE_PANEL_SURFACE_EVENT = "inertia:close-active-panel-surface";

/**
 * Asks a shown panel for its surface chooser: the launcher when no surface is
 * active, otherwise the "Add panel surface" menu. Both accept the letter keys.
 */
export const OPEN_PANEL_SURFACE_CHOOSER_EVENT = "inertia:open-panel-surface-chooser";

export const TOGGLE_PANEL_MAXIMIZED_EVENT = "inertia:toggle-panel-maximized";

export interface RightPanelState {
  isOpen: boolean;
  activeSurfaceId: WorkspacePanelSurface | null;
  surfaces: WorkspacePanelSurface[];
  maximized?: true;
}

export const EMPTY_RIGHT_PANEL_STATE: RightPanelState = {
  isOpen: false,
  activeSurfaceId: null,
  surfaces: [],
};

const surfaceSet = new Set<string>(RIGHT_PANEL_SURFACES);

export function isRightPanelSurface(value: unknown): value is WorkspacePanelTab {
  return typeof value === "string" && surfaceSet.has(value);
}

export const DELEGATED_AGENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function delegatedAgentSurfaceId(
  surface: WorkspacePanelSurface | null,
): string | null {
  if (!surface) return null;
  const id = delegatedAgentIdFromTab(surface);
  return id && DELEGATED_AGENT_ID.test(id) ? id : null;
}

export function nativeAgentSurfaceRef(
  surface: WorkspacePanelSurface | null,
): NativeAgentRef | null {
  return nativeAgentRefFromTab(surface);
}

export function isWorkspacePanelSurface(value: unknown): value is WorkspacePanelSurface {
  return isRightPanelSurface(value)
    || (typeof value === "string" && (
      delegatedAgentSurfaceId(value as WorkspacePanelSurface) !== null
      || nativeAgentRefFromTab(value) !== null
    ));
}

const workspaceBoundSet = new Set<string>(WORKSPACE_BOUND_SURFACES);

export function isWorkspaceBoundSurface(value: WorkspacePanelSurface | null): boolean {
  return value !== null && workspaceBoundSet.has(value);
}

function upsertSurface(
  current: RightPanelState,
  surface: WorkspacePanelSurface,
  activate = true,
): RightPanelState {
  return {
    ...current,
    isOpen: true,
    surfaces: current.surfaces.includes(surface)
      ? current.surfaces
      : [...current.surfaces, surface],
    activeSurfaceId: activate ? surface : current.activeSurfaceId,
  };
}

export function openRightPanelSurface(
  current: RightPanelState,
  surface: WorkspacePanelTab,
): RightPanelState {
  return upsertSurface(current, surface);
}

export function toggleRightPanelSurface(
  current: RightPanelState,
  surface: WorkspacePanelTab,
): RightPanelState {
  if (current.isOpen && current.activeSurfaceId === surface) {
    return { ...current, isOpen: false };
  }
  return upsertSurface(current, surface);
}

export function activateRightPanelSurface(
  current: RightPanelState,
  surface: WorkspacePanelSurface,
): RightPanelState {
  return current.surfaces.includes(surface)
    ? { ...current, isOpen: true, activeSurfaceId: surface }
    : current;
}

export function closeRightPanelSurface(
  current: RightPanelState,
  surface: WorkspacePanelSurface,
): RightPanelState {
  const index = current.surfaces.indexOf(surface);
  if (index < 0) return current;
  const surfaces = current.surfaces.filter((entry) => entry !== surface);
  if (current.activeSurfaceId !== surface) {
    return { ...current, isOpen: surfaces.length > 0 && current.isOpen, surfaces };
  }
  const fallback = surfaces[Math.min(index, surfaces.length - 1)] ?? null;
  return {
    ...current,
    isOpen: surfaces.length > 0 && current.isOpen,
    surfaces,
    activeSurfaceId: fallback,
  };
}

export function moveRightPanelSurface(
  current: RightPanelState,
  surface: WorkspacePanelSurface,
  toIndex: number,
): RightPanelState {
  const from = current.surfaces.indexOf(surface);
  const to = Math.min(Math.max(toIndex, 0), current.surfaces.length - 1);
  if (from < 0 || from === to) return current;
  const surfaces = current.surfaces.filter((entry) => entry !== surface);
  surfaces.splice(to, 0, surface);
  return { ...current, surfaces };
}

export function closeOtherRightPanelSurfaces(
  current: RightPanelState,
  surface: WorkspacePanelSurface,
): RightPanelState {
  if (!current.surfaces.includes(surface) || current.surfaces.length === 1) {
    return current;
  }
  return { ...current, isOpen: true, surfaces: [surface], activeSurfaceId: surface };
}

export function closeAllRightPanelSurfaces(
  current: RightPanelState,
): RightPanelState {
  return current.surfaces.length === 0
    ? current
    : { isOpen: false, surfaces: [], activeSurfaceId: null };
}

export function toggleRightPanelMaximized(current: RightPanelState): RightPanelState {
  if (current.maximized) return restoreRightPanelSize(current);
  return { ...current, maximized: true };
}

export function panelFillsWorkspace(
  panel: { maximized?: boolean; visible?: boolean; presentation?: string } | undefined,
): boolean {
  return panel?.maximized === true && panel.visible !== false && panel.presentation === "inline";
}

export function restoreRightPanelSize(current: RightPanelState): RightPanelState {
  if (!current.maximized) return current;
  const restored = { ...current };
  delete restored.maximized;
  return restored;
}

export function hideRightPanel(current: RightPanelState): RightPanelState {
  return current.isOpen ? { ...current, isOpen: false } : current;
}

export function toggleRightPanelVisibility(
  current: RightPanelState,
): RightPanelState {
  return { ...current, isOpen: !current.isOpen };
}

export function selectedRightPanelEntry(
  state: RightPanelState,
): WorkspacePanelSurface | null {
  return state.activeSurfaceId && state.surfaces.includes(state.activeSurfaceId)
    ? state.activeSurfaceId
    : null;
}

export function selectedRightPanelSurface(
  state: RightPanelState,
): WorkspacePanelTab | null {
  const selected = selectedRightPanelEntry(state);
  return isRightPanelSurface(selected) ? selected : null;
}

export function activeRightPanelSurface(
  state: RightPanelState,
): WorkspacePanelTab | null {
  return state.isOpen ? selectedRightPanelSurface(state) : null;
}

export function applyRightPanelTool(
  current: RightPanelState,
  tool: WorkspacePanelTab | null,
): RightPanelState {
  return tool ? openRightPanelSurface(current, tool) : hideRightPanel(current);
}

export function parseRightPanelState(raw: string | null): RightPanelState | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Partial<Record<keyof RightPanelState, unknown>>;
  const surfaces = Array.isArray(candidate.surfaces)
    ? [...new Set(candidate.surfaces.filter(isWorkspacePanelSurface))]
    : [];
  const persistedActive = isWorkspacePanelSurface(candidate.activeSurfaceId)
    && surfaces.includes(candidate.activeSurfaceId)
    ? candidate.activeSurfaceId
    : null;
  const isOpen = typeof candidate.isOpen === "boolean"
    ? candidate.isOpen
    : persistedActive !== null;
  return {
    isOpen,
    surfaces,
    activeSurfaceId: persistedActive ?? (surfaces[0] ?? null),
    ...(candidate.maximized === true ? { maximized: true as const } : {}),
  };
}

export function serializeRightPanelState(state: RightPanelState): string {
  return JSON.stringify({
    isOpen: state.isOpen,
    activeSurfaceId: state.activeSurfaceId,
    surfaces: state.surfaces,
    ...(state.maximized ? { maximized: true } : {}),
  });
}

export function legacyRightPanelState(
  tool: string | null,
  open: boolean,
): RightPanelState {
  if (!isRightPanelSurface(tool)) {
    return { isOpen: open, surfaces: [], activeSurfaceId: null };
  }
  return { isOpen: open, surfaces: [tool], activeSurfaceId: tool };
}

export type RightPanelPresentation = "inline" | "sheet";

export function rightPanelPresentation(input: {
  containerWidth: number;
  panelMinWidth: number;
  handleWidth: number;
}): RightPanelPresentation {
  return input.containerWidth - input.panelMinWidth - input.handleWidth
    < RIGHT_PANEL_SIBLING_MIN_WIDTH
    ? "sheet"
    : "inline";
}

type SurfaceShortcutEvent = Pick<
  KeyboardEvent,
  "altKey" | "ctrlKey" | "defaultPrevented" | "isComposing" | "key" | "metaKey"
>;

export function surfaceShortcutActionForKey<
  const Action extends { available: boolean; shortcut: string },
>(actions: readonly Action[], event: SurfaceShortcutEvent): Action | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  return actions.find(
    (action) => action.available
      && action.shortcut.toLowerCase() === event.key.toLowerCase(),
  ) ?? null;
}

export function surfaceShortcutTargetsTypingContext(
  target: { closest(selectors: string): unknown } | null,
): boolean {
  return target?.closest(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
  ) != null;
}
