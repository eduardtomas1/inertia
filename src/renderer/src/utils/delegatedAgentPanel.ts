import type { DelegatedAgentSurface } from "../components/workspacePanelTypes";
import { delegatedAgentTabId } from "../components/orchestration/delegated-agents-contract";
import {
  closeRightPanelSurface,
  DELEGATED_AGENT_ID,
  delegatedAgentSurfaceId,
  selectedRightPanelEntry,
  type RightPanelState,
} from "./rightPanelSurfaces";

export function delegatedAgentSurface(childConversationId: string): DelegatedAgentSurface {
  return delegatedAgentTabId(childConversationId) as DelegatedAgentSurface;
}

export function activeRightPanelAgentId(state: RightPanelState): string | null {
  return state.isOpen ? delegatedAgentSurfaceId(selectedRightPanelEntry(state)) : null;
}

export function openDelegatedAgentPanelSurface(
  current: RightPanelState,
  childConversationId: string,
): RightPanelState {
  if (!DELEGATED_AGENT_ID.test(childConversationId)) return current;
  const surface = delegatedAgentSurface(childConversationId);
  return {
    ...current,
    isOpen: true,
    surfaces: current.surfaces.includes(surface) ? current.surfaces : [...current.surfaces, surface],
    activeSurfaceId: surface,
  };
}

export function retainDelegatedAgentPanelSurfaces(
  current: RightPanelState,
  keep: (childConversationId: string) => boolean,
): RightPanelState {
  let next = current;
  for (const surface of current.surfaces) {
    const childId = delegatedAgentSurfaceId(surface);
    if (childId && !keep(childId)) next = closeRightPanelSurface(next, surface);
  }
  return next;
}
