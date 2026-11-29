import type { ConversationShell } from "@shared/contracts";

import type { DelegatedAgentStatus } from "../orchestration/delegated-agents-contract";
import { delegatedAgentStatus } from "../orchestration/delegated-agents-model";

export type DelegatedAgentTabState = "running" | "approval" | "input" | null;

export interface DelegatedAgentTabView {
  title: string;
  providerId: string | null;
  status: DelegatedAgentStatus;
  state: DelegatedAgentTabState;
}

export type DelegatedAgentTabShell = Pick<ConversationShell, "id" | "title">
  & Partial<Pick<ConversationShell, "providerId" | "latestTurn" | "pendingApproval" | "pendingInput">>;

const STATE_LABELS: Record<Exclude<DelegatedAgentTabState, null>, string> = {
  running: "running",
  approval: "needs approval",
  input: "needs input",
};

export function delegatedAgentTabView(shell: DelegatedAgentTabShell | null): DelegatedAgentTabView {
  if (!shell) return { title: "Agent", providerId: null, status: "idle", state: null };
  const status = delegatedAgentStatus({
    latestTurn: shell.latestTurn ?? null,
    pendingApproval: shell.pendingApproval ?? false,
    pendingInput: shell.pendingInput ?? false,
  });
  const state: DelegatedAgentTabState = shell.pendingApproval
    ? "approval"
    : shell.pendingInput || shell.latestTurn?.status === "waiting-for-input"
      ? "input"
      : shell.latestTurn?.status === "waiting-for-approval"
        ? "approval"
        : status === "running" ? "running" : null;
  return { title: shell.title.trim() || "Agent", providerId: shell.providerId ?? null, status, state };
}

export function delegatedAgentTabLabel(view: DelegatedAgentTabView): string {
  return view.state ? `${view.title}, ${STATE_LABELS[view.state]}` : view.title;
}
