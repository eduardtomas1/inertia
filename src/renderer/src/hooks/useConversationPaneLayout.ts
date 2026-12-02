import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import {
  activeRightPanelSurface,
  EMPTY_RIGHT_PANEL_STATE,
  parseRightPanelState,
  serializeRightPanelState,
  type RightPanelState,
} from "../utils/rightPanelSurfaces";
import { createRightPanelActions } from "./rightPanelActions";
import type { WorkspacePanelActions } from "./useWorkspaceLayout";
import { usePersistedSize } from "./usePersistedSize";
import { useTerminalDock } from "./useTerminalDock";
import { layoutStorage } from "../utils/layoutStorage";

const PANE_TOOL_MIN_HEIGHT = 150;
const PANE_TOOL_MAX_HEIGHT = 520;

export interface ConversationPaneLayout extends WorkspacePanelActions {
  stackedTools: true;
  panelPresentation: "inline";
  toolsVisible: boolean;
  workspaceBodyRef: RefObject<HTMLDivElement | null>;
  tools: {
    width: number;
    height: number;
    minWidth: number;
    maxWidth: number;
    maxHeight: number;
    onWidthChange: (value: number) => void;
    onHeightChange: (value: number) => void;
    onWidthCommit: (value: number) => void;
    onHeightCommit: (value: number) => void;
  };
}

interface PersistedPanePanelState {
  key: string;
  panel: RightPanelState;
}

function storedPanePanelState(
  key: string,
  panelStorageKey: string,
): PersistedPanePanelState {
  const stored = parseRightPanelState(layoutStorage.getItem(panelStorageKey));
  return { key, panel: stored ?? EMPTY_RIGHT_PANEL_STATE };
}

/**
 * Owns the tool surface inside one split pane. Pane state is intentionally
 * scoped by conversation so swapping or reopening a split never transfers a
 * terminal/files selection to a different chat.
 */
export function useConversationPaneLayout(
  conversationId: string | null,
): ConversationPaneLayout {
  const ownerKey = conversationId ?? "empty";
  const panelStorageKey = `inertia:layout:split-pane-panel:${ownerKey}:v1`;
  const heightStorageKey = `inertia:layout:split-pane-height:${ownerKey}:v1`;
  const [persistedPanelState, setPersistedPanelState] = useState(() =>
    storedPanePanelState(ownerKey, panelStorageKey));
  const panelState = persistedPanelState.key === ownerKey
    ? persistedPanelState.panel
    : storedPanePanelState(ownerKey, panelStorageKey).panel;
  const activeTool = activeRightPanelSurface(panelState);
  const workspaceBodyRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = usePersistedSize(
    heightStorageKey,
    260,
    { min: PANE_TOOL_MIN_HEIGHT, max: PANE_TOOL_MAX_HEIGHT },
  );

  useEffect(() => {
    if (persistedPanelState.key !== ownerKey) {
      setPersistedPanelState(storedPanePanelState(ownerKey, panelStorageKey));
    }
  }, [
    ownerKey,
    panelStorageKey,
    persistedPanelState.key,
  ]);

  const updatePanel = useCallback((
    update: (current: RightPanelState) => RightPanelState,
  ): void => {
    setPersistedPanelState((current) => {
      const owned = current.key === ownerKey
        ? current.panel
        : storedPanePanelState(ownerKey, panelStorageKey).panel;
      const next = update(owned);
      layoutStorage.setItem(panelStorageKey, serializeRightPanelState(next));
      return { key: ownerKey, panel: next };
    });
  }, [ownerKey, panelStorageKey]);

  const panelActions = useMemo(() => createRightPanelActions(updatePanel), [updatePanel]);
  const terminalDock = useTerminalDock(
    conversationId === null ? null : `split:${conversationId}`,
    activeTool === "terminal",
    panelActions.setActiveTool,
  );

  return useMemo(() => ({
    panel: panelState,
    activeTool,
    ...panelActions,
    ...terminalDock,
    stackedTools: true as const,
    panelPresentation: "inline" as const,
    toolsVisible: panelState.isOpen && conversationId !== null,
    workspaceBodyRef,
    tools: {
      width: 0,
      height,
      minWidth: 0,
      maxWidth: 0,
      maxHeight: PANE_TOOL_MAX_HEIGHT,
      onWidthChange: () => undefined,
      onHeightChange: setHeight,
      onWidthCommit: () => undefined,
      onHeightCommit: setHeight,
    },
  }), [
    activeTool,
    conversationId,
    height,
    panelActions,
    panelState,
    setHeight,
    terminalDock,
  ]);
}
