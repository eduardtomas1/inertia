import { useCallback, useEffect, useRef } from "react";
import type { ConversationShell } from "@shared/contracts";
import { MAX_LISTED_ANCESTOR_HOPS } from "@shared/conversation-ancestry";

import type {
  DelegatedAgentOpenIntent,
  DelegatedAgentOpenTarget,
} from "../components/orchestration/delegated-agents-contract";
import { availableDelegatedAgentTarget } from "../components/orchestration/delegated-agent-open-target";
import { requestDelegatedAgentComposerFocus } from "../components/delegated-agents/delegatedAgentFocus";
import { delegatedAgentSurfaceId, type RightPanelState } from "../utils/rightPanelSurfaces";
import {
  openDelegatedAgentPanelSurface,
  retainDelegatedAgentPanelSurfaces,
} from "../utils/delegatedAgentPanel";
import type { RightPanelActions } from "./rightPanelActions";

export function isDelegatedDescendantOf(
  conversationId: string,
  hostConversationId: string | null,
  conversations: readonly Pick<ConversationShell, "id" | "delegatedFrom">[] | undefined,
  knownChildIds: readonly string[] = [],
): boolean {
  if (!hostConversationId || conversationId === hostConversationId) return false;
  const byId = new Map((conversations ?? []).map((shell) => [shell.id, shell]));
  if (!byId.get(conversationId)?.delegatedFrom) return knownChildIds.includes(conversationId);
  const chain = new Set([conversationId]);
  let current = byId.get(conversationId);
  for (let edges = 1; edges <= MAX_LISTED_ANCESTOR_HOPS && current; edges += 1) {
    const parentId = current.delegatedFrom?.parentConversationId;
    if (!parentId || chain.has(parentId)) return false;
    if (parentId === hostConversationId) return !hostLoopsBack(hostConversationId, chain, byId);
    chain.add(parentId);
    current = byId.get(parentId);
  }
  return false;
}

function hostLoopsBack(
  hostConversationId: string,
  chain: ReadonlySet<string>,
  byId: ReadonlyMap<string, Pick<ConversationShell, "id" | "delegatedFrom">>,
): boolean {
  const seen = new Set([hostConversationId]);
  let parentId = byId.get(hostConversationId)?.delegatedFrom?.parentConversationId;
  for (let edges = 1; edges <= MAX_LISTED_ANCESTOR_HOPS && parentId; edges += 1) {
    if (chain.has(parentId)) return true;
    if (seen.has(parentId)) return false;
    seen.add(parentId);
    parentId = byId.get(parentId)?.delegatedFrom?.parentConversationId;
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
  focusHost?: string;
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
  focusHost = `primary:${parentConversationId ?? ""}`,
}: DelegatedAgentOpenerInput): DelegatedAgentOpener {
  const latest = useRef({
    parentConversationId, actions, conversations, archivedConversationIds, knownChildIds, panelAvailable, preferredTarget, openInMainView, focusHost,
  });
  latest.current = {
    parentConversationId, actions, conversations, archivedConversationIds, knownChildIds, panelAvailable, preferredTarget, openInMainView, focusHost,
  };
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
    const archived = current.panelAvailable && Boolean(current.archivedConversationIds?.includes(childConversationId));
    const target = archived ? "panel" : availableDelegatedAgentTarget(intent, current.preferredTarget, !current.panelAvailable);
    if (
      target === "panel"
      && isDelegatedDescendantOf(childConversationId, current.parentConversationId, current.conversations, current.knownChildIds)
    ) {
      requestDelegatedAgentComposerFocus(childConversationId, current.focusHost);
      current.actions.updatePanel((state) => openDelegatedAgentPanelSurface(state, childConversationId));
      return true;
    }
    return current.openInMainView(childConversationId);
  }, []);
}
