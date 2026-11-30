import type { WorkspaceToolScene } from "../WorkspaceScene";
import type { WorkspacePanelDelegatedAgents, WorkspacePanelProps } from "../WorkspacePanel";
import { delegatedAgentSurface } from "../../utils/delegatedAgentPanel";
import type { DelegatedAgentPaneProps } from "./delegatedAgentPaneTypes";
import { delegatedAgentPaneElement, prefetchDelegatedAgentPane } from "./delegatedAgentPaneLoader";
import { delegatedAgentFocusHost } from "./delegatedAgentFocus";

export interface DelegatedAgentToolInput {
  activeAgentId: string | null;
  agents: Omit<WorkspacePanelDelegatedAgents, "onPrefetch">;
  pane: Omit<DelegatedAgentPaneProps, "childConversationId" | "onPreviewMedia"> | null;
  onSurfacesClosed?: WorkspacePanelProps["onSurfacesClosed"];
}

export function withDelegatedAgentTools(
  tools: WorkspaceToolScene | null,
  { activeAgentId, agents, pane, onSurfacesClosed }: DelegatedAgentToolInput,
): WorkspaceToolScene | null {
  if (!tools || !pane) return tools;
  const shown = activeAgentId !== null && tools.panel.visible !== false;
  return {
    ...tools,
    panel: {
      ...tools.panel,
      activeSurface: activeAgentId ? delegatedAgentSurface(activeAgentId) : tools.panel.activeSurface,
      delegatedAgents: { ...agents, onPrefetch: prefetchDelegatedAgentPane },
      panelHost: delegatedAgentFocusHost(pane.paneOwner, pane.parentConversationId),
      ...(onSurfacesClosed ? { onSurfacesClosed } : {}),
    },
    agentPane: shown
      ? (onPreviewMedia) => delegatedAgentPaneElement({ ...pane, childConversationId: activeAgentId, onPreviewMedia })
      : null,
  };
}
