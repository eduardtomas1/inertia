import { useMemo } from "react";
import type { ArchivedDelegatedChild, ConversationShell } from "@shared/contracts";
import type { ConversationDelegation } from "@shared/orchestration-delegation";

import type { ChatDetailsSource } from "../workspace-header/details/chatDetailsTypes";
import type { DelegatedAgentOpenIntent, OpenDelegatedAgent } from "../orchestration/delegated-agents-contract";
import type { DelegatedAgentCommandType, DelegationCommandRunner } from "../orchestration/delegation-model";
import type { MainWindowTarget } from "../../utils/detachedHandoff";
import type { NativeAgentPanel } from "../../hooks/useNativeAgentPanel";
import type { OpenNativeAgent } from "../native-agents/native-agents-contract";

export const DETACHED_PANEL_UNAVAILABLE_REASON = "Open this chat in the main window to open its agents in the side panel.";

export const DETACHED_DELEGATION_COMMANDS: readonly DelegatedAgentCommandType[] = [
  "delegation.task.read",
  "delegation.task.cancel",
  "delegation.delivery.send",
  "delegation.delivery.dismiss",
  "delegation.wake.set",
  "agent.subagent.stop",
  "observed-child.read",
];

interface DetachedDelegatedAgents {
  details: ChatDetailsSource | null;
  opener: { openAgent: OpenDelegatedAgent; openNativeAgent?: OpenNativeAgent | undefined; panelUnavailableReason: string };
}

export function useDetachedChatDetails(
  conversations: readonly ConversationShell[] | undefined,
  delegation: ConversationDelegation | null | undefined,
  run: DelegationCommandRunner | undefined,
  openInMain: (target: MainWindowTarget) => void,
  archivedChildren?: readonly ArchivedDelegatedChild[],
  native?: Pick<NativeAgentPanel, "source" | "open">,
): DetachedDelegatedAgents {
  const nativeSource = native?.source;
  const openNativeAgent = native?.open;
  const opener = useMemo(() => ({
    openAgent: (childConversationId: string, intent?: DelegatedAgentOpenIntent) => openInMain({
      kind: "conversation",
      conversationId: childConversationId,
      ...(intent === "main" ? { asMainChat: true as const } : {}),
    }),
    ...(openNativeAgent ? { openNativeAgent } : {}),
    panelUnavailableReason: DETACHED_PANEL_UNAVAILABLE_REASON,
  }), [openInMain, openNativeAgent]);
  const details = useMemo(() => conversations ? {
    conversations,
    openAgent: opener.openAgent,
    panelUnavailableReason: DETACHED_PANEL_UNAVAILABLE_REASON,
    ...(delegation ? { delegation } : {}),
    ...(run ? { run, allowedDelegationCommands: DETACHED_DELEGATION_COMMANDS } : {}),
    ...(archivedChildren?.length ? { archivedChildren } : {}),
    ...(nativeSource ? { nativeAgents: nativeSource } : {}),
    ...(openNativeAgent ? { openNativeAgent } : {}),
  } : null, [archivedChildren, conversations, delegation, nativeSource, openNativeAgent, opener, run]);
  return useMemo(() => ({ details, opener }), [details, opener]);
}
