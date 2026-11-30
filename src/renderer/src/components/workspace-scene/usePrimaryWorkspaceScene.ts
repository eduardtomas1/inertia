import { useMemo } from "react";
import type { AppSnapshot, Conversation, Project, SubagentTrace } from "@shared/contracts";
import type { ConversationDelegation } from "@shared/orchestration-delegation";

import type { WorkspaceSceneProps } from "../WorkspaceScene";
import type { PreviewWorkspaceRun } from "../../hooks/useActivityActions";
import { usePaneDelegatedAgents, type PaneDelegatedAgentsInput } from "../../hooks/usePaneDelegatedAgents";
import { useReopenClosedPanelTab } from "../../hooks/useReopenClosedPanelTab";

export interface PrimaryWorkspaceSceneInput {
  scene: WorkspaceSceneProps;
  snapshot: AppSnapshot | null;
  conversation: Conversation | null;
  project: Project | null;
  drafting: boolean;
  detached: boolean;
  detachedWindowOpen: boolean;
  delegation: ConversationDelegation | null | undefined;
  agentTraces?: readonly SubagentTrace[] | undefined;
  detailConversationId?: string | undefined;
  sendingConversationIds: ReadonlySet<string>;
  splitScene: WorkspaceSceneProps["splitScene"];
  visible: boolean;
  layout: PaneDelegatedAgentsInput["layout"];
  shared: PaneDelegatedAgentsInput["shared"];
  hostTools: PaneDelegatedAgentsInput["hostTools"];
  openInMainView: (conversationId: string) => boolean;
  openWorkspaceRunPreview: (run: PreviewWorkspaceRun) => void;
  selectConversation: (conversation: Conversation) => void;
  detachedConversationIds?: ReadonlySet<string>;
}

export function usePrimaryWorkspaceScene({
  scene,
  snapshot,
  conversation,
  project,
  drafting,
  detached,
  detachedWindowOpen,
  delegation,
  agentTraces,
  detailConversationId,
  sendingConversationIds,
  splitScene,
  visible,
  layout,
  shared,
  hostTools,
  openInMainView,
  openWorkspaceRunPreview,
  selectConversation,
  detachedConversationIds,
}: PrimaryWorkspaceSceneInput): WorkspaceSceneProps {
  const agents = usePaneDelegatedAgents({
    paneOwner: "primary",
    parentConversationId: conversation?.id ?? null,
    layout,
    conversations: snapshot?.conversations,
    archivedConversations: snapshot?.archivedConversationRefs,
    archivedChildren: snapshot?.archivedDelegatedChildren,
    delegation,
    run: scene.chat.onDelegationCommand,
    panelAvailable: Boolean(project && conversation && !detached && !drafting),
    visible,
    shared,
    hostTools,
    openInMainView,
    nativeSource: {
      listed: agentTraces,
      traces: scene.chat.subagents,
      turns: scene.chat.turns,
      loaded: Boolean(conversation && detailConversationId === conversation.id),
    },
  });
  useReopenClosedPanelTab(snapshot, shared.request, openInMainView, !detached, detachedConversationIds);
  return useMemo<WorkspaceSceneProps>(() => ({
    ...scene,
    chat: {
      ...scene.chat,
      sending: conversation ? sendingConversationIds.has(conversation.id) : false,
      onOpenConversation: agents.openConversation,
      delegatedAgentOpener: agents.opener,
    },
    tools: agents.decorateTools(scene.tools && !detached ? {
      ...scene.tools,
      runs: { ...scene.tools.runs, onOpenRunPreview: openWorkspaceRunPreview },
    } : null),
    detachedChat: conversation && detached ? {
      title: conversation.title,
      windowOpen: detachedWindowOpen,
      onActivate: () => selectConversation(conversation),
    } : null,
    splitScene,
    chatDetails: detached ? null : agents.details,
  }), [
    agents,
    conversation,
    detached,
    detachedWindowOpen,
    openWorkspaceRunPreview,
    scene,
    selectConversation,
    sendingConversationIds,
    splitScene,
  ]);
}
