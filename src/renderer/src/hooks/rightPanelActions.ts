import type {
  WorkspacePanelSurface,
  WorkspacePanelTab,
} from "../components/workspacePanelTypes";
import {
  activeRightPanelSurface,
  activateRightPanelSurface,
  applyRightPanelTool,
  closeAllRightPanelSurfaces,
  closeOtherRightPanelSurfaces,
  closeRightPanelSurface,
  moveRightPanelSurface,
  openRightPanelSurface,
  restoreRightPanelSize,
  toggleRightPanelMaximized,
  toggleRightPanelSurface,
  toggleRightPanelVisibility,
  type RightPanelState,
} from "../utils/rightPanelSurfaces";

export interface RightPanelActions {
  setActiveTool: React.Dispatch<React.SetStateAction<WorkspacePanelTab | null>>;
  openSurface: (surface: WorkspacePanelTab) => void;
  toggleSurface: (surface: WorkspacePanelTab) => void;
  activateSurface: (surface: WorkspacePanelSurface) => void;
  closeSurface: (surface: WorkspacePanelSurface) => void;
  closeOtherSurfaces: (surface: WorkspacePanelSurface) => void;
  moveSurface: (surface: WorkspacePanelSurface, toIndex: number) => void;
  closeAllSurfaces: () => void;
  toggleWorkspaceTools: () => void;
  toggleMaximized: () => void;
  restorePanelSize: () => void;
  updatePanel: (update: (current: RightPanelState) => RightPanelState) => void;
}

export function createRightPanelActions(
  updatePanel: (update: (current: RightPanelState) => RightPanelState) => void,
): RightPanelActions {
  return {
    setActiveTool: (update) => {
      updatePanel((current) => applyRightPanelTool(
        current,
        typeof update === "function"
          ? update(activeRightPanelSurface(current))
          : update,
      ));
    },
    openSurface: (surface) =>
      updatePanel((current) => openRightPanelSurface(current, surface)),
    toggleSurface: (surface) =>
      updatePanel((current) => toggleRightPanelSurface(current, surface)),
    activateSurface: (surface) =>
      updatePanel((current) => activateRightPanelSurface(current, surface)),
    closeSurface: (surface) =>
      updatePanel((current) => closeRightPanelSurface(current, surface)),
    closeOtherSurfaces: (surface) =>
      updatePanel((current) => closeOtherRightPanelSurfaces(current, surface)),
    moveSurface: (surface, toIndex) =>
      updatePanel((current) => moveRightPanelSurface(current, surface, toIndex)),
    closeAllSurfaces: () => updatePanel(closeAllRightPanelSurfaces),
    toggleWorkspaceTools: () => updatePanel(toggleRightPanelVisibility),
    toggleMaximized: () => updatePanel(toggleRightPanelMaximized),
    restorePanelSize: () => updatePanel(restoreRightPanelSize),
    updatePanel,
  };
}
