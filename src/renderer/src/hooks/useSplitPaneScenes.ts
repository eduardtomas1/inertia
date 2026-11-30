import { useCallback, useMemo } from "react";
import type { Conversation, Project, SubagentTrace } from "@shared/contracts";

import type {
  SplitPaneDetails,
  WorkspaceSceneProps,
} from "../components/WorkspaceScene";
import { PINNED_SPLIT_OWNERS, reconcileSplitLayout } from "../utils/splitLayout";
import { routeWorkspaceRunPreview } from "../utils/workspacePreviewFocus";
import type { PreviewWorkspaceRun } from "./useActivityActions";
import {
  useConversationPaneLayout,
  type ConversationPaneLayout,
} from "./useConversationPaneLayout";
import type { SplitPanes } from "./useSplitPanes";
import { useSplitWorkspaceScene } from "./useSplitWorkspaceScene";
import { useStableActions, useStableController } from "./useStableController";
import { usePaneDelegatedAgents } from "./usePaneDelegatedAgents";
import type { DelegatedAgentHostTools } from "../components/delegated-agents/delegatedAgentHostTools";

type SharedPaneOptions = Omit<
  Parameters<typeof useSplitWorkspaceScene>[0],
  "owner" | "splitConversation" | "visible" | "layout"
>;

export function useSplitPaneScenes({
  split,
  shared,
  visible,
  conversation,
  project,
  primaryLayout,
  openConversationInWindow,
  openPrimaryWorkspaceRunPreview,
  openInMainView,
}: {
  split: SplitPanes;
  shared: SharedPaneOptions;
  visible: boolean;
  conversation: Conversation | null;
  project: Project | null;
  primaryLayout: ConversationPaneLayout;
  openConversationInWindow: (conversation: Conversation) => void;
  openPrimaryWorkspaceRunPreview: (run: PreviewWorkspaceRun) => void;
  openInMainView: (conversationId: string) => boolean;
}) {
  const { pinned, visibleOwners } = split;
  const stableActions = useStableActions(shared.actions);
  const paneShared = useStableController({ ...shared, actions: stableActions });
  const secondaryLayout = useConversationPaneLayout(pinned.secondary?.id ?? null);
  const secondary = useSplitWorkspaceScene({
    ...paneShared,
    owner: "secondary",
    splitConversation: pinned.secondary,
    visible: visible && visibleOwners.includes("secondary"),
    layout: secondaryLayout,
  });
  const tertiaryLayout = useConversationPaneLayout(pinned.tertiary?.id ?? null);
  const tertiary = useSplitWorkspaceScene({
    ...paneShared,
    owner: "tertiary",
    splitConversation: pinned.tertiary,
    visible: visible && visibleOwners.includes("tertiary"),
    layout: tertiaryLayout,
  });
  const quaternaryLayout = useConversationPaneLayout(pinned.quaternary?.id ?? null);
  const quaternary = useSplitWorkspaceScene({
    ...paneShared,
    owner: "quaternary",
    splitConversation: pinned.quaternary,
    visible: visible && visibleOwners.includes("quaternary"),
    layout: quaternaryLayout,
  });

  const paneAgents = (
    owner: "secondary" | "tertiary" | "quaternary",
    layout: ConversationPaneLayout,
    { pane, tools, agentTraces, detailConversationId }: {
      pane: SplitPaneDetails | null;
      tools: DelegatedAgentHostTools;
      agentTraces?: readonly SubagentTrace[] | undefined;
      detailConversationId?: string | undefined;
    },
  ) => ({
    paneOwner: owner,
    parentConversationId: pinned[owner]?.id ?? null,
    layout,
    conversations: shared.connection.snapshot?.conversations,
    archivedConversations: shared.connection.snapshot?.archivedConversationRefs,
    archivedChildren: shared.connection.snapshot?.archivedDelegatedChildren,
    delegation: pane?.scene?.chat.delegation,
    run: pane?.scene?.chat.onDelegationCommand,
    panelAvailable: Boolean(pane?.scene),
    visible: visible && visibleOwners.includes(owner),
    shared: paneShared,
    hostTools: tools,
    openInMainView,
    nativeSource: {
      listed: agentTraces,
      traces: pane?.scene?.chat.subagents,
      turns: pane?.scene?.chat.turns,
      loaded: Boolean(pinned[owner] && detailConversationId === pinned[owner]?.id),
    },
  });
  const secondaryAgents = usePaneDelegatedAgents(paneAgents("secondary", secondaryLayout, secondary));
  const tertiaryAgents = usePaneDelegatedAgents(paneAgents("tertiary", tertiaryLayout, tertiary));
  const quaternaryAgents = usePaneDelegatedAgents(paneAgents("quaternary", quaternaryLayout, quaternary));
  const openWorkspaceRunPreview = useCallback((run: PreviewWorkspaceRun) => {
    routeWorkspaceRunPreview(run, [
      [pinned.secondary?.id ?? null, secondary.openWorkspaceRunPreview],
      [pinned.tertiary?.id ?? null, tertiary.openWorkspaceRunPreview],
      [pinned.quaternary?.id ?? null, quaternary.openWorkspaceRunPreview],
    ], openPrimaryWorkspaceRunPreview);
  }, [
    openPrimaryWorkspaceRunPreview,
    pinned.quaternary?.id,
    pinned.secondary?.id,
    pinned.tertiary?.id,
    quaternary.openWorkspaceRunPreview,
    secondary.openWorkspaceRunPreview,
    tertiary.openWorkspaceRunPreview,
  ]);

  const splitScene = useMemo((): WorkspaceSceneProps["splitScene"] => {
    if (!conversation) return null;
    const scenes = {
      secondary: secondary.pane,
      tertiary: tertiary.pane,
      quaternary: quaternary.pane,
    };
    const pinnedPanes = PINNED_SPLIT_OWNERS.flatMap((owner): SplitPaneDetails[] => {
      const pane = scenes[owner];
      const target = pinned[owner];
      if (!pane || !target || !visibleOwners.includes(owner)) return [];
      const tools = pane.scene?.tools;
      const delegated = owner === "secondary" ? secondaryAgents : owner === "tertiary" ? tertiaryAgents : quaternaryAgents;
      return [{
        ...pane,
        onOpenInWindow: () => openConversationInWindow(target),
        scene: pane.scene && tools ? {
          ...pane.scene,
          chat: {
            ...pane.scene.chat,
            onOpenConversation: delegated.openConversation,
            delegatedAgentOpener: delegated.opener,
            lineage: delegated.details,
          },
          tools: delegated.decorateTools({
            ...tools,
            runs: {
              ...tools.runs,
              onOpenRunPreview: openWorkspaceRunPreview,
            },
          }),
        } : pane.scene,
      }];
    });
    if (pinnedPanes.length === 0) return null;
    const panes: SplitPaneDetails[] = [{
      owner: "primary",
      conversationId: conversation.id,
      title: conversation.title,
      projectName: project?.name ?? "Project",
      project: project ?? null,
      toolsOpen: primaryLayout.toolsVisible,
      onToggleTools: primaryLayout.toggleWorkspaceTools,
      terminalOpen: primaryLayout.terminalOpen,
      onToggleTerminal: primaryLayout.toggleTerminal,
      onOpenInWindow: () => openConversationInWindow(conversation),
      scene: null,
    }, ...pinnedPanes];
    return {
      layout: reconcileSplitLayout(split.layout, panes.map(({ owner }) => owner)),
      panes,
      onLayoutChange: split.commitLayout,
      onClosePane: split.closePane,
    };
  }, [
    conversation,
    openConversationInWindow,
    openWorkspaceRunPreview,
    pinned,
    primaryLayout.toolsVisible,
    primaryLayout.terminalOpen,
    primaryLayout.toggleTerminal,
    primaryLayout.toggleWorkspaceTools,
    project,
    quaternary.pane,
    quaternaryAgents,
    secondary.pane,
    secondaryAgents,
    split.closePane,
    split.commitLayout,
    split.layout,
    tertiary.pane,
    tertiaryAgents,
    visibleOwners,
  ]);

  return { splitScene, openWorkspaceRunPreview, shared: paneShared };
}
