import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgentTurn, ArchivedConversationRef, ArchivedDelegatedChild, ConversationShell, SubagentTrace } from "@shared/contracts";
import type { ConversationDelegation } from "@shared/orchestration-delegation";
import type { DelegationCommandRunner } from "../components/orchestration/delegation-model";
import { useDelegatedAgentOpenTarget } from "../components/orchestration/delegated-agent-open-target";

import type { WorkspaceToolScene } from "../components/WorkspaceScene";
import type { DelegatedAgentHostTools } from "../components/delegated-agents/delegatedAgentHostTools";
import type { DelegatedAgentSceneShared } from "../components/delegated-agents/delegatedAgentPaneTypes";
import { withDelegatedAgentTools } from "../components/delegated-agents/delegatedAgentToolScene";
import { createDelegatedAgentHostStore } from "../components/delegated-agents/delegatedAgentHostStore";
import type { ChatDetailsSource } from "../components/workspace-header/details/chatDetailsTypes";
import {
  activeRightPanelAgentId,
  delegatedAgentSurface,
  openDelegatedAgentPanelSurface,
  retainDelegatedAgentPanelSurfaces,
} from "../utils/delegatedAgentPanel";
import {
  delegatedAgentFocusHost,
  requestDelegatedAgentComposerFocus,
  retireDelegatedAgentComposerFocus,
} from "../components/delegated-agents/delegatedAgentFocus";
import type { DelegatedAgentTabShell } from "../components/delegated-agents/delegatedAgentTabs";
import type { SplitPaneOwner } from "../utils/splitLayout";
import type { WorkspacePanelSurface } from "../components/workspacePanelTypes";
import { registerPanelTabHost, rememberClosedPanelTabs, takePendingReopen } from "../utils/closedPanelTabs";
import { delegatedAgentSurfaceId, isRightPanelSurface, nativeAgentSurfaceRef, openRightPanelSurface } from "../utils/rightPanelSurfaces";
import { openNativeAgentPanelSurface } from "../utils/nativeAgentPanel";
import type { OpenNativeAgent } from "../components/native-agents/native-agents-contract";
import { useNativeAgentPanel } from "./useNativeAgentPanel";
import { useDelegatedAgentOpener, type DelegatedAgentOpener } from "./useDelegatedAgentOpener";
import { useDelegatedAgentTabVerifier } from "./useDelegatedAgentTabVerifier";
import type { WorkspacePanelActions } from "./useWorkspaceLayout";

const NO_CHILD_IDS: readonly string[] = [];

const NO_ARCHIVED: readonly ArchivedConversationRef[] = [];
const NO_ARCHIVED_CHILDREN: readonly ArchivedDelegatedChild[] = [];

export interface PaneNativeAgentSource {
  listed: readonly SubagentTrace[] | undefined;
  traces: readonly SubagentTrace[] | undefined;
  turns: readonly AgentTurn[] | undefined;
  loaded: boolean;
}

export interface PaneDelegatedAgentsInput {
  paneOwner: SplitPaneOwner;
  parentConversationId: string | null;
  layout: Pick<WorkspacePanelActions, "panel" | "activateSurface" | "closeSurface" | "updatePanel">;
  conversations: readonly ConversationShell[] | undefined;
  archivedConversations?: readonly ArchivedConversationRef[] | undefined;
  archivedChildren?: readonly ArchivedDelegatedChild[] | undefined;
  delegation: ConversationDelegation | null | undefined;
  run?: DelegationCommandRunner | undefined;
  panelAvailable: boolean;
  visible: boolean;
  shared: DelegatedAgentSceneShared;
  hostTools: DelegatedAgentHostTools;
  openInMainView: (conversationId: string) => boolean;
  nativeSource?: PaneNativeAgentSource | undefined;
}

export interface PaneDelegatedAgents {
  openDelegatedAgent: DelegatedAgentOpener;
  details: ChatDetailsSource | null;
  opener: { openAgent: DelegatedAgentOpener; openNativeAgent?: OpenNativeAgent | undefined };
  openConversation: (conversationId: string) => boolean;
  decorateTools: (tools: WorkspaceToolScene | null) => WorkspaceToolScene | null;
}

export function usePaneDelegatedAgents({
  paneOwner,
  parentConversationId,
  layout,
  conversations,
  archivedConversations: archivedRefs = NO_ARCHIVED,
  archivedChildren = NO_ARCHIVED_CHILDREN,
  delegation,
  run,
  panelAvailable,
  visible,
  shared,
  hostTools,
  openInMainView,
  nativeSource,
}: PaneDelegatedAgentsInput): PaneDelegatedAgents {
  const archivedConversations = useMemo<readonly DelegatedAgentTabShell[]>(
    () => [...archivedChildren, ...archivedRefs],
    [archivedChildren, archivedRefs],
  );
  const archivedConversationIds = useMemo(() => archivedConversations.map(({ id }) => id), [archivedConversations]);
  const tasks = delegation?.asParent?.tasks;
  const knownChildIds = useMemo(
    () => tasks?.map(({ childConversationId }) => childConversationId) ?? NO_CHILD_IDS,
    [tasks],
  );
  const lineage = useMemo(
    () => conversations ? [...conversations, ...archivedChildren] : undefined,
    [archivedChildren, conversations],
  );
  const openDelegatedAgent = useDelegatedAgentOpener({
    parentConversationId,
    panel: layout.panel,
    actions: layout,
    conversations: lineage,
    archivedConversationIds,
    knownChildIds,
    panelAvailable,
    preferredTarget: useDelegatedAgentOpenTarget(),
    openInMainView,
    focusHost: delegatedAgentFocusHost(paneOwner, parentConversationId),
  });
  const openConversation = useCallback(
    (conversationId: string): boolean => openDelegatedAgent(conversationId, "primary"),
    [openDelegatedAgent],
  );
  const { updatePanel, closeSurface } = layout;
  const dropDelegatedAgent = useCallback((childConversationId: string) => {
    updatePanel((current) => retainDelegatedAgentPanelSurfaces(current, (childId) => childId !== childConversationId));
  }, [updatePanel]);
  const liveIndex = useMemo(
    () => new Map<string, DelegatedAgentTabShell>((conversations ?? []).map((shell) => [shell.id, shell])),
    [conversations],
  );
  const tabIndex = useMemo(() => {
    const index = new Map<string, DelegatedAgentTabShell>();
    for (const shell of archivedConversations) if (!index.has(shell.id)) index.set(shell.id, shell);
    for (const [id, shell] of liveIndex) index.set(id, shell);
    return index;
  }, [archivedConversations, liveIndex]);
  const isKnown = useCallback((childConversationId: string) => tabIndex.has(childConversationId), [tabIndex]);
  const verified = useDelegatedAgentTabVerifier({
    scope: parentConversationId ? `${paneOwner}:${parentConversationId}` : null,
    parentConversationId,
    panel: layout.panel,
    isKnown,
    request: shared.request,
    subscribe: shared.connection.subscribe,
    online: shared.connection.status === "online" && conversations !== undefined,
    drop: dropDelegatedAgent,
  });
  const nativeForeign = useMemo(() => ({ shared, paneOwner }), [paneOwner, shared]);
  const native = useNativeAgentPanel({
    hostConversationId: parentConversationId,
    listed: nativeSource?.listed,
    traces: nativeSource?.traces,
    turns: nativeSource?.turns,
    loaded: nativeSource?.loaded ?? false,
    layout,
    panelAvailable: panelAvailable && Boolean(parentConversationId),
    visible,
    request: shared.request,
    openConversation: openInMainView,
    foreign: nativeForeign,
  });
  const openNativeAgent = native.open;
  const hostValue = useMemo(
    () => ({ shared, hostTools, visible, openDelegatedAgent, openNativeAgent, dropDelegatedAgent }),
    [dropDelegatedAgent, hostTools, openDelegatedAgent, openNativeAgent, shared, visible],
  );
  const [host] = useState(() => createDelegatedAgentHostStore(hostValue));
  host.set(hostValue);
  useLayoutEffect(() => host.publish());
  const { activateSurface } = layout;
  const activeAgentId = activeRightPanelAgentId(layout.panel);
  const focusHost = delegatedAgentFocusHost(paneOwner, parentConversationId);
  useEffect(() => {
    retireDelegatedAgentComposerFocus(focusHost, activeAgentId);
  }, [activeAgentId, focusHost]);
  useEffect(() => () => retireDelegatedAgentComposerFocus(focusHost, null), [focusHost]);
  useEffect(() => {
    if (!visible) retireDelegatedAgentComposerFocus(focusHost, null);
  }, [focusHost, visible]);
  const onActivate = useCallback((childConversationId: string, focusComposer: boolean) => {
    if (focusComposer) requestDelegatedAgentComposerFocus(childConversationId, delegatedAgentFocusHost(paneOwner, parentConversationId));
    activateSurface(delegatedAgentSurface(childConversationId));
  }, [activateSurface, paneOwner, parentConversationId]);
  const onOpenInMainView = useCallback((childConversationId: string) => {
    if (openInMainView(childConversationId)) closeSurface(delegatedAgentSurface(childConversationId));
  }, [closeSurface, openInMainView]);
  const canOpenInMainView = useCallback(
    (childConversationId: string) => liveIndex.has(childConversationId),
    [liveIndex],
  );
  const resolve = useCallback((childConversationId: string): DelegatedAgentTabShell | null =>
    tabIndex.get(childConversationId) ?? verified.get(childConversationId) ?? null,
  [tabIndex, verified]);
  const decorateNative = native.decorateTools;
  const decorateTools = useCallback((tools: WorkspaceToolScene | null) => decorateNative(withDelegatedAgentTools(tools, {
    activeAgentId,
    agents: { resolve, onActivate, onOpenInMainView, canOpenInMainView },
    pane: panelAvailable && parentConversationId ? { paneOwner, parentConversationId, host } : null,
    ...(parentConversationId ? {
      onSurfacesClosed: (surfaces: readonly WorkspacePanelSurface[]) => rememberClosedPanelTabs(parentConversationId, surfaces),
    } : {}),
  })), [activeAgentId, canOpenInMainView, decorateNative, host, onActivate, onOpenInMainView, panelAvailable, paneOwner, parentConversationId, resolve]);
  const latestPanel = useRef(layout.panel);
  latestPanel.current = layout.panel;
  useEffect(() => {
    if (!panelAvailable || !parentConversationId || !visible) return;
    const open = (surface: WorkspacePanelSurface): void => {
      const childId = delegatedAgentSurfaceId(surface);
      const nativeRef = nativeAgentSurfaceRef(surface);
      updatePanel((current) => childId
        ? openDelegatedAgentPanelSurface(current, childId)
        : nativeRef ? openNativeAgentPanelSurface(current, nativeRef)
          : isRightPanelSurface(surface) ? openRightPanelSurface(current, surface) : current);
    };
    const reopened = takePendingReopen(parentConversationId);
    if (reopened) open(reopened);
    return registerPanelTabHost(parentConversationId, {
      isOpen: (surface) => latestPanel.current.isOpen && latestPanel.current.surfaces.includes(surface),
      open,
    });
  }, [panelAvailable, parentConversationId, updatePanel, visible]);
  const details = useMemo(
    () => parentConversationId && conversations ? {
      conversations,
      openAgent: openDelegatedAgent,
      ...(delegation ? { delegation } : {}),
      ...(run ? { run } : {}),
      ...(archivedChildren.length > 0 ? { archivedChildren } : {}),
      ...(native.rows.length > 0 ? { nativeAgents: native.rows } : {}),
      ...(openNativeAgent ? { openNativeAgent } : {}),
    } : null,
    [archivedChildren, conversations, delegation, native.rows, openDelegatedAgent, openNativeAgent, parentConversationId, run],
  );
  const opener = useMemo(() => ({ openAgent: openDelegatedAgent, ...(openNativeAgent ? { openNativeAgent } : {}) }),
    [openDelegatedAgent, openNativeAgent]);
  return useMemo(
    () => ({ openDelegatedAgent, openConversation, decorateTools, details, opener }),
    [decorateTools, details, openConversation, openDelegatedAgent, opener],
  );
}
