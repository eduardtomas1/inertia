import type { useSplitWorkspaceScene } from "../../hooks/useSplitWorkspaceScene";
import type { SplitPaneOwner } from "../../utils/splitLayout";
import type { OpenDelegatedAgent } from "../orchestration/delegated-agents-contract";
import type { DelegatedAgentHostTools } from "./delegatedAgentHostTools";

type SplitSceneOptions = Parameters<typeof useSplitWorkspaceScene>[0];

export type DelegatedAgentSceneShared = Omit<
  SplitSceneOptions,
  "owner" | "splitConversation" | "visible" | "layout"
>;

export interface DelegatedAgentHost {
  shared: DelegatedAgentSceneShared;
  hostTools: DelegatedAgentHostTools;
  visible: boolean;
  openDelegatedAgent: OpenDelegatedAgent;
}

export interface DelegatedAgentHostStore {
  get: () => DelegatedAgentHost;
  subscribe: (listener: () => void) => () => void;
}

export interface DelegatedAgentPaneProps {
  childConversationId: string;
  parentConversationId: string;
  paneOwner: SplitPaneOwner;
  host: DelegatedAgentHostStore;
}
