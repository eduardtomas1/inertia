import type { RefObject } from "react";
import type { ArchivedDelegatedChild, GitStatusSnapshot } from "@shared/contracts";
import type { DetectedEditor, EditorId, PreferredEditor } from "@shared/editor-ids";
import type { ConversationDelegation } from "@shared/orchestration-delegation";
import type { OpenDelegatedAgent } from "../../orchestration/delegated-agents-contract";
import type { DelegatedAgentShell } from "../../orchestration/delegated-agents-model";
import type { NativeAgentSource } from "../../native-agents/nativeAgentsModel";
import type { OpenNativeAgent } from "../../native-agents/native-agents-contract";
import type { DelegatedAgentCommandType, DelegationCommandRunner } from "../../orchestration/delegation-model";
import type { ContextCompactionControl } from "../../../utils/contextCompactionControl";
import type { EnvironmentUsageSummary } from "../../../utils/environmentSummary";
import type { GitActionHandlers } from "../useGitActionDispatch";

export interface ChatDetailsSource {
  conversations: readonly DelegatedAgentShell[];
  openAgent: OpenDelegatedAgent;
  delegation?: ConversationDelegation | undefined;
  run?: DelegationCommandRunner | undefined;
  panelUnavailableReason?: string | undefined;
  allowedDelegationCommands?: readonly DelegatedAgentCommandType[] | undefined;
  archivedChildren?: readonly ArchivedDelegatedChild[] | undefined;
  nativeAgents?: NativeAgentSource | undefined;
  openNativeAgent?: OpenNativeAgent | undefined;
}

export interface ChatDetailsGitActions extends GitActionHandlers {
  notice: string | null;
  onOpenHistory?: (() => void) | undefined;
}

export interface ChatDetailsUsage {
  summary: EnvironmentUsageSummary;
  onOpen: () => void;
  compaction: ContextCompactionControl | null;
}

export interface ChatDetailsCardProps {
  conversationId: string;
  followedPullRequest?: import("../../pull-request-follow/followActions").FollowTarget;
  checkoutPath: string | undefined;
  preferredEditor: PreferredEditor | undefined;
  detectedEditors: readonly DetectedEditor[] | undefined;
  details: ChatDetailsSource | null | undefined;
  onOpenFolder: () => void;
  onOpenInEditor: ((editor: EditorId) => void) | undefined;
  onAddAction: (() => void) | undefined;
  gitStatus: GitStatusSnapshot | null;
  gitBusy: boolean;
  git: ChatDetailsGitActions | undefined;
  onOpenChanges?: (() => void) | undefined;
  usage?: ChatDetailsUsage | null | undefined;
}

export interface ChatDetailsProps extends ChatDetailsCardProps {
  headerRef: RefObject<HTMLElement | null>;
  toggleSlot: HTMLElement;
}
