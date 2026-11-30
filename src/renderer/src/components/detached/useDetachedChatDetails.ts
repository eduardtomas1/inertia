import { useMemo } from "react";
import type { ArchivedDelegatedChild, ConversationShell } from "@shared/contracts";
import type { ConversationDelegation } from "@shared/orchestration-delegation";

import type { ChatDetailsSource } from "../workspace-header/details/chatDetailsTypes";
import type { OpenDelegatedAgent } from "../orchestration/delegated-agents-contract";
import type { DelegatedAgentCommandType, DelegationCommandRunner } from "../orchestration/delegation-model";
import type { MainWindowTarget } from "../../utils/detachedHandoff";

export const DETACHED_PANEL_UNAVAILABLE_REASON = "Open this chat in the main window to open its agents in the side panel.";

export const DETACHED_DELEGATION_COMMANDS: readonly DelegatedAgentCommandType[] = [
  "delegation.task.read",
  "delegation.task.cancel",
  "delegation.delivery.send",
  "delegation.delivery.dismiss",
  "delegation.wake.set",
];

export interface DetachedDelegatedAgents {
  details: ChatDetailsSource | null;
  opener: { openAgent: OpenDelegatedAgent; panelUnavailableReason: string };
}

export function useDetachedChatDetails(
  conversations: readonly ConversationShell[] | undefined,
  delegation: ConversationDelegation | null | undefined,
  run: DelegationCommandRunner | undefined,
  openInMain: (target: MainWindowTarget) => void,
  archivedChildren?: readonly ArchivedDelegatedChild[],
): DetachedDelegatedAgents {
  const opener = useMemo(() => ({
    openAgent: (childConversationId: string) => openInMain({ kind: "conversation", conversationId: childConversationId }),
    panelUnavailableReason: DETACHED_PANEL_UNAVAILABLE_REASON,
  }), [openInMain]);
  const details = useMemo(() => conversations ? {
    conversations,
    openAgent: opener.openAgent,
    panelUnavailableReason: DETACHED_PANEL_UNAVAILABLE_REASON,
    ...(delegation ? { delegation } : {}),
    ...(run ? { run, allowedDelegationCommands: DETACHED_DELEGATION_COMMANDS } : {}),
    ...(archivedChildren?.length ? { archivedChildren } : {}),
  } : null, [archivedChildren, conversations, delegation, opener, run]);
  return useMemo(() => ({ details, opener }), [details, opener]);
}
