import type { useSplitWorkspaceScene } from "../../hooks/useSplitWorkspaceScene";
import type { SplitPaneOwner } from "../../utils/splitLayout";
import type { DelegatedAgentOpenIntent } from "../orchestration/delegated-agents-contract";
import type { DelegatedAgentHostTools } from "./delegatedAgentHostTools";
import type { MediaPreviewHandler } from "../WorkspaceScene";

type SplitSceneOptions = Parameters<typeof useSplitWorkspaceScene>[0];

export type DelegatedAgentSceneShared = Omit<
  SplitSceneOptions,
  "owner" | "splitConversation" | "visible" | "layout"
>;

export interface DelegatedAgentHost {
  shared: DelegatedAgentSceneShared;
  hostTools: DelegatedAgentHostTools;
  visible: boolean;
  openDelegatedAgent: (childConversationId: string, intent: DelegatedAgentOpenIntent) => boolean;
  dropDelegatedAgent: (childConversationId: string) => void;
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
  onPreviewMedia?: MediaPreviewHandler | undefined;
}
