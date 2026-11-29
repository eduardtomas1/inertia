import { useCallback, useEffect, useRef } from "react";
import type { ConversationShell } from "@shared/contracts";
import { MAX_LISTED_ANCESTOR_HOPS } from "@shared/conversation-ancestry";

import type {
  DelegatedAgentOpenIntent,
  DelegatedAgentOpenTarget,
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

export function isDelegatedDescendantOf(
  conversationId: string,
  hostConversationId: string | null,
  conversations: readonly Pick<ConversationShell, "id" | "delegatedFrom">[] | undefined,
  knownChildIds: readonly string[] = [],
): boolean {
  if (!hostConversationId || conversationId === hostConversationId) return false;
  const byId = new Map((conversations ?? []).map((shell) => [shell.id, shell]));
  if (!byId.get(conversationId)?.delegatedFrom) return knownChildIds.includes(conversationId);
  const visited = new Set([conversationId]);
  let current = byId.get(conversationId);
  for (let hops = 0; hops <= MAX_LISTED_ANCESTOR_HOPS && current; hops += 1) {
    const parentId = current.delegatedFrom?.parentConversationId;
    if (!parentId || visited.has(parentId)) return false;
    if (parentId === hostConversationId) return true;
    visited.add(parentId);
    current = byId.get(parentId);
  }
  return false;
}

export type DelegatedAgentOpener = (childConversationId: string, intent: DelegatedAgentOpenIntent) => boolean;

export interface DelegatedAgentOpenerInput {
  parentConversationId: string | null;
  panel: RightPanelState;
  actions: Pick<RightPanelActions, "updatePanel">;
  conversations: readonly Pick<ConversationShell, "id" | "delegatedFrom">[] | undefined;
  archivedConversationIds?: readonly string[];
  knownChildIds?: readonly string[];
  panelAvailable: boolean;
  preferredTarget?: DelegatedAgentOpenTarget;
  openInMainView: (childConversationId: string) => boolean;
}

export function useDelegatedAgentOpener({
  parentConversationId,
  panel,
  actions,
  conversations,
  archivedConversationIds,
  knownChildIds,
  panelAvailable,
  preferredTarget = "panel",
  openInMainView,
}: DelegatedAgentOpenerInput): DelegatedAgentOpener {
  const latest = useRef({ parentConversationId, actions, conversations, knownChildIds, panelAvailable, preferredTarget, openInMainView });
  latest.current = { parentConversationId, actions, conversations, knownChildIds, panelAvailable, preferredTarget, openInMainView };
  const seenRef = useRef(new Set<string>());
  useEffect(() => {
    if (!conversations) return;
    const present = new Set([...conversations.map(({ id }) => id), ...(archivedConversationIds ?? [])]);
    for (const id of present) seenRef.current.add(id);
    const gone = (childId: string): boolean => !present.has(childId) && seenRef.current.has(childId);
    const stale = panel.surfaces.some((surface) => {
      const childId = delegatedAgentSurfaceId(surface);
      return childId !== null && gone(childId);
    });
    if (stale) actions.updatePanel((current) => retainDelegatedAgentPanelSurfaces(current, (childId) => !gone(childId)));
  }, [actions, archivedConversationIds, conversations, panel.surfaces]);
  return useCallback((childConversationId, intent) => {
    const current = latest.current;
    const target = resolveDelegatedAgentTarget(intent, current.preferredTarget);
    if (
      target === "panel"
      && current.panelAvailable
      && isDelegatedDescendantOf(childConversationId, current.parentConversationId, current.conversations, current.knownChildIds)
    ) {
      requestDelegatedAgentComposerFocus(childConversationId);
      current.actions.updatePanel((state) => openDelegatedAgentPanelSurface(state, childConversationId));
      return true;
    }
    return current.openInMainView(childConversationId);
  }, []);
}
