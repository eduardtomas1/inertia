import {
  isNativeAgentRef,
  nativeAgentTabId,
  type NativeAgentRef,
} from "../components/native-agents/native-agents-contract";
import type { NativeAgentSurface } from "../components/workspacePanelTypes";
import {
  nativeAgentSurfaceRef,
  selectedRightPanelEntry,
  type RightPanelState,
} from "./rightPanelSurfaces";

export function nativeAgentSurface(ref: NativeAgentRef): NativeAgentSurface {
  return nativeAgentTabId(ref);
}

export function activeRightPanelNativeAgent(state: RightPanelState): NativeAgentRef | null {
  return state.isOpen ? nativeAgentSurfaceRef(selectedRightPanelEntry(state)) : null;
}

export function openNativeAgentPanelSurface(
  current: RightPanelState,
  ref: NativeAgentRef,
): RightPanelState {
  if (!isNativeAgentRef(ref)) return current;
  const surface = nativeAgentSurface(ref);
  return {
    ...current,
    isOpen: true,
    surfaces: current.surfaces.includes(surface) ? current.surfaces : [...current.surfaces, surface],
    activeSurfaceId: surface,
  };
}
