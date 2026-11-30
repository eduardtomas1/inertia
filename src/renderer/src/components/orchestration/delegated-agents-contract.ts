import type { ProviderId } from "@shared/provider";

export type DelegatedAgentOpenIntent = "primary" | "alternate" | "panel" | "main";

export type DelegatedAgentOpenTarget = "panel" | "main";

export type OpenDelegatedAgent = (childConversationId: string, intent: DelegatedAgentOpenIntent) => void;

export type DelegatedAgentStatus = "running" | "waiting" | "completed" | "failed" | "stopped" | "idle";

export interface DelegatedAgentRow {
  childConversationId: string;
  title: string;
  providerId: ProviderId;
  modelLabel: string | null;
  status: DelegatedAgentStatus;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export const DELEGATED_AGENT_TAB_PREFIX = "agent:";

export function delegatedAgentTabId(childConversationId: string): string {
  return `${DELEGATED_AGENT_TAB_PREFIX}${childConversationId}`;
}

export function delegatedAgentIdFromTab(tabId: string): string | null {
  return tabId.startsWith(DELEGATED_AGENT_TAB_PREFIX) && tabId.length > DELEGATED_AGENT_TAB_PREFIX.length
    ? tabId.slice(DELEGATED_AGENT_TAB_PREFIX.length)
    : null;
}
