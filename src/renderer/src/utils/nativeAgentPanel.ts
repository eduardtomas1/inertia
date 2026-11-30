import {
  isNativeAgentRef,
  nativeAgentTabId,
  type NativeAgentRef,
} from "../components/native-agents/native-agents-contract";
import type { NativeAgentSurface } from "../components/workspacePanelTypes";
import {
  closeRightPanelSurface,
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

export function retainNativeAgentPanelSurfaces(
  current: RightPanelState,
  keep: (ref: NativeAgentRef) => boolean,
): RightPanelState {
  let next = current;
  for (const surface of current.surfaces) {
    const ref = nativeAgentSurfaceRef(surface);
    if (ref && !keep(ref)) next = closeRightPanelSurface(next, surface);
  }
  return next;
}
