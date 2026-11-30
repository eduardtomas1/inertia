import type { ConversationShell } from "@shared/contracts";

import type { DelegatedAgentStatus } from "../orchestration/delegated-agents-contract";
import {
  delegatedAgentStatus,
  delegatedAgentWaitingFor,
  isActiveDelegatedAgent,
  type DelegatedAgentWaitingFor,
} from "../orchestration/delegated-agents-model";

export type DelegatedAgentTabState = "running" | "approval" | "input" | null;

export interface DelegatedAgentTabView {
  title: string;
  providerId: string | null;
  status: DelegatedAgentStatus;
  waitingFor: DelegatedAgentWaitingFor | null;
  state: DelegatedAgentTabState;
}

export type DelegatedAgentTabShell = Pick<ConversationShell, "id" | "title">
  & Partial<Pick<ConversationShell, "providerId" | "latestTurn" | "pendingApproval" | "pendingInput" | "pendingUserInput" | "status">>;

const STATE_LABELS: Record<Exclude<DelegatedAgentTabState, null>, string> = {
  running: "running",
  approval: "needs approval",
  input: "needs input",
};

export function delegatedAgentTabView(shell: DelegatedAgentTabShell | null): DelegatedAgentTabView {
  if (!shell) return { title: "Agent", providerId: null, status: "idle", waitingFor: null, state: null };
  const lineage = {
    latestTurn: shell.latestTurn ?? null,
    pendingApproval: shell.pendingApproval ?? false,
    pendingInput: shell.pendingInput ?? false,
    ...(shell.pendingUserInput === undefined ? {} : { pendingUserInput: shell.pendingUserInput }),
    ...(shell.status === undefined ? {} : { status: shell.status }),
  };
  const status = delegatedAgentStatus(lineage);
  const waitingFor = delegatedAgentWaitingFor(lineage);
  const state: DelegatedAgentTabState = waitingFor === "approval" || waitingFor === "input"
    ? waitingFor
    : isActiveDelegatedAgent(status) ? "running" : null;
  return { title: shell.title.trim() || "Agent", providerId: shell.providerId ?? null, status, waitingFor, state };
}

export function delegatedAgentTabLabel(view: DelegatedAgentTabView): string {
  return view.state ? `${view.title}, ${STATE_LABELS[view.state]}` : view.title;
}
