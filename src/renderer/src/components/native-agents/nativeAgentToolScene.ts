import type { WorkspaceToolScene } from "../WorkspaceScene";
import type { WorkspacePanelNativeAgents } from "../WorkspacePanel";
import { nativeAgentSurface } from "../../utils/nativeAgentPanel";
import type { NativeAgentHostStore } from "./nativeAgentHost";
import type { NativeAgentRef } from "./native-agents-contract";
import { nativeAgentPaneElement, prefetchNativeAgentPane } from "./nativeAgentPaneLoader";

export interface NativeAgentToolInput {
  activeAgent: NativeAgentRef | null;
  tabs: Omit<WorkspacePanelNativeAgents, "onPrefetch">;
  host: NativeAgentHostStore | null;
}

export function withNativeAgentTools(
  tools: WorkspaceToolScene | null,
  { activeAgent, tabs, host }: NativeAgentToolInput,
): WorkspaceToolScene | null {
  if (!tools || !host) return tools;
  const shown = activeAgent !== null && tools.panel.visible !== false;
  return {
    ...tools,
    panel: {
      ...tools.panel,
      activeSurface: activeAgent ? nativeAgentSurface(activeAgent) : tools.panel.activeSurface,
      nativeAgents: { ...tabs, onPrefetch: prefetchNativeAgentPane },
    },
    agentPane: shown ? () => nativeAgentPaneElement({ agent: activeAgent, host }) : tools.agentPane ?? null,
  };
}
