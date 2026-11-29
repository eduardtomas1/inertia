import type { ConversationShell } from "@shared/contracts";

import type { WorkspaceToolScene } from "../WorkspaceScene";
import { delegatedAgentSurface } from "../../utils/delegatedAgentPanel";
import type { DelegatedAgentPaneProps } from "./delegatedAgentPaneTypes";
import { delegatedAgentPaneElement, prefetchDelegatedAgentPane } from "./delegatedAgentPaneLoader";

export interface DelegatedAgentToolInput {
  activeAgentId: string | null;
  conversations: readonly ConversationShell[] | undefined;
  onActivate: (childConversationId: string) => void;
  pane: Omit<DelegatedAgentPaneProps, "childConversationId"> | null;
}

export function withDelegatedAgentTools(
  tools: WorkspaceToolScene | null,
  { activeAgentId, conversations, onActivate, pane }: DelegatedAgentToolInput,
): WorkspaceToolScene | null {
  if (!tools || !pane) return tools;
  return {
    ...tools,
    panel: {
      ...tools.panel,
      activeSurface: activeAgentId ? delegatedAgentSurface(activeAgentId) : tools.panel.activeSurface,
      delegatedAgents: { conversations, onActivate, onPrefetch: prefetchDelegatedAgentPane },
    },
    agentPane: activeAgentId ? delegatedAgentPaneElement({ ...pane, childConversationId: activeAgentId }) : null,
  };
}
