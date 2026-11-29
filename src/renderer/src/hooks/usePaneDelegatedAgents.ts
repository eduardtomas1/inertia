import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import type { ConversationShell } from "@shared/contracts";
import type { ConversationDelegation } from "@shared/orchestration-delegation";

import type { WorkspaceToolScene } from "../components/WorkspaceScene";
import type { DelegatedAgentHostTools } from "../components/delegated-agents/delegatedAgentHostTools";
import type { DelegatedAgentSceneShared } from "../components/delegated-agents/delegatedAgentPaneTypes";
import { withDelegatedAgentTools } from "../components/delegated-agents/delegatedAgentToolScene";
import { createDelegatedAgentHostStore } from "../components/delegated-agents/delegatedAgentHostStore";
import type { OpenDelegatedAgent } from "../components/orchestration/delegated-agents-contract";
import type { ChatDetailsSource } from "../components/workspace-header/details/chatDetailsTypes";
import { activeRightPanelAgentId, delegatedAgentSurface } from "../utils/delegatedAgentPanel";
import type { SplitPaneOwner } from "../utils/splitLayout";
import { isDelegatedDescendantOf, useDelegatedAgentOpener } from "./useDelegatedAgentOpener";
import type { WorkspacePanelActions } from "./useWorkspaceLayout";

const NO_CHILD_IDS: readonly string[] = [];

export interface PaneDelegatedAgentsInput {
  paneOwner: SplitPaneOwner;
  parentConversationId: string | null;
  layout: Pick<WorkspacePanelActions, "panel" | "activateSurface" | "updatePanel">;
  conversations: readonly ConversationShell[] | undefined;
  delegation: ConversationDelegation | null | undefined;
  panelAvailable: boolean;
  visible: boolean;
  shared: DelegatedAgentSceneShared;
  hostTools: DelegatedAgentHostTools;
  openInMainView: (conversationId: string) => boolean;
}

export interface PaneDelegatedAgents {
  openDelegatedAgent: OpenDelegatedAgent;
  details: ChatDetailsSource | null;
  openConversation: (conversationId: string) => boolean;
  decorateTools: (tools: WorkspaceToolScene | null) => WorkspaceToolScene | null;
}

export function usePaneDelegatedAgents({
  paneOwner,
  parentConversationId,
  layout,
  conversations,
  delegation,
  panelAvailable,
  visible,
  shared,
  hostTools,
  openInMainView,
}: PaneDelegatedAgentsInput): PaneDelegatedAgents {
  const tasks = delegation?.asParent?.tasks;
  const knownChildIds = useMemo(
    () => tasks?.map(({ childConversationId }) => childConversationId) ?? NO_CHILD_IDS,
    [tasks],
  );
  const openDelegatedAgent = useDelegatedAgentOpener({
    parentConversationId,
    panel: layout.panel,
    actions: layout,
    conversations,
    knownChildIds,
    panelAvailable,
    openInMainView,
  });
  const openConversation = useCallback((conversationId: string): boolean => {
    if (!panelAvailable || !isDelegatedDescendantOf(conversationId, parentConversationId, conversations, knownChildIds)) {
      return openInMainView(conversationId);
    }
    openDelegatedAgent(conversationId, "primary");
    return true;
  }, [conversations, knownChildIds, openDelegatedAgent, openInMainView, panelAvailable, parentConversationId]);
  const hostValue = useMemo(
    () => ({ shared, hostTools, visible, openDelegatedAgent }),
    [hostTools, openDelegatedAgent, shared, visible],
  );
  const [host] = useState(() => createDelegatedAgentHostStore(hostValue));
  host.set(hostValue);
  useLayoutEffect(() => host.publish());
  const { activateSurface } = layout;
  const activeAgentId = activeRightPanelAgentId(layout.panel);
  const onActivate = useCallback(
    (childConversationId: string) => activateSurface(delegatedAgentSurface(childConversationId)),
    [activateSurface],
  );
  const decorateTools = useCallback((tools: WorkspaceToolScene | null) => withDelegatedAgentTools(tools, {
    activeAgentId,
    conversations,
    onActivate,
    pane: panelAvailable && parentConversationId ? { paneOwner, parentConversationId, host } : null,
  }), [activeAgentId, conversations, host, onActivate, panelAvailable, paneOwner, parentConversationId]);
  const details = useMemo(
    () => parentConversationId && conversations ? { conversations, openAgent: openDelegatedAgent } : null,
    [conversations, openDelegatedAgent, parentConversationId],
  );
  return useMemo(
    () => ({ openDelegatedAgent, openConversation, decorateTools, details }),
    [decorateTools, details, openConversation, openDelegatedAgent],
  );
}
