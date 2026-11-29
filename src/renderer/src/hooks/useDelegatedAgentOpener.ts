import { useCallback, useEffect, useRef } from "react";
import type { ConversationShell } from "@shared/contracts";

import type {
  DelegatedAgentOpenIntent,
  DelegatedAgentOpenTarget,
  OpenDelegatedAgent,
} from "../components/orchestration/delegated-agents-contract";
import { requestDelegatedAgentComposerFocus } from "../components/delegated-agents/delegatedAgentFocus";
import { delegatedAgentSurfaceId, type RightPanelState } from "../utils/rightPanelSurfaces";
import {
  openDelegatedAgentPanelSurface,
  retainDelegatedAgentPanelSurfaces,
} from "../utils/delegatedAgentPanel";
import type { RightPanelActions } from "./rightPanelActions";

export function resolveDelegatedAgentTarget(
  intent: DelegatedAgentOpenIntent,
  preferred: DelegatedAgentOpenTarget,
): DelegatedAgentOpenTarget {
  if (intent === "panel" || intent === "main") return intent;
  if (intent === "primary") return preferred;
  return preferred === "panel" ? "main" : "panel";
}

export function isDelegatedChildOf(
  childConversationId: string,
  parentConversationId: string | null,
  conversations: readonly Pick<ConversationShell, "id" | "delegatedFrom">[] | undefined,
  knownChildIds: readonly string[] = [],
): boolean {
  if (!parentConversationId || childConversationId === parentConversationId) return false;
  const shell = conversations?.find(({ id }) => id === childConversationId);
  if (shell?.delegatedFrom) return shell.delegatedFrom.parentConversationId === parentConversationId;
  return knownChildIds.includes(childConversationId);
}

export interface DelegatedAgentOpenerInput {
  parentConversationId: string | null;
  panel: RightPanelState;
  actions: Pick<RightPanelActions, "updatePanel">;
  conversations: readonly Pick<ConversationShell, "id" | "delegatedFrom">[] | undefined;
  knownChildIds?: readonly string[];
  panelAvailable: boolean;
  preferredTarget?: DelegatedAgentOpenTarget;
  openInMainView: (childConversationId: string) => unknown;
}

export function useDelegatedAgentOpener({
  parentConversationId,
  panel,
  actions,
  conversations,
  knownChildIds,
  panelAvailable,
  preferredTarget = "panel",
  openInMainView,
}: DelegatedAgentOpenerInput): OpenDelegatedAgent {
  const latest = useRef({ parentConversationId, actions, conversations, knownChildIds, panelAvailable, preferredTarget, openInMainView });
  latest.current = { parentConversationId, actions, conversations, knownChildIds, panelAvailable, preferredTarget, openInMainView };
  useEffect(() => {
    if (!conversations) return;
    const present = new Set(conversations.map(({ id }) => id));
    const stale = panel.surfaces.some((surface) => {
      const childId = delegatedAgentSurfaceId(surface);
      return childId !== null && !present.has(childId);
    });
    if (stale) actions.updatePanel((current) => retainDelegatedAgentPanelSurfaces(current, (childId) => present.has(childId)));
  }, [actions, conversations, panel.surfaces]);
  return useCallback((childConversationId, intent) => {
    const current = latest.current;
    const target = resolveDelegatedAgentTarget(intent, current.preferredTarget);
    if (
      target === "panel"
      && current.panelAvailable
      && isDelegatedChildOf(childConversationId, current.parentConversationId, current.conversations, current.knownChildIds)
    ) {
      requestDelegatedAgentComposerFocus(childConversationId);
      current.actions.updatePanel((state) => openDelegatedAgentPanelSurface(state, childConversationId));
      return;
    }
    current.openInMainView(childConversationId);
  }, []);
}
