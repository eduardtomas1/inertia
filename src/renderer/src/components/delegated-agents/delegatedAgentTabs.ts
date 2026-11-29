import type { ConversationShell } from "@shared/contracts";

export type DelegatedAgentTabState = "running" | "approval" | "input" | null;

export interface DelegatedAgentTabView {
  title: string;
  state: DelegatedAgentTabState;
}

const STATE_LABELS: Record<Exclude<DelegatedAgentTabState, null>, string> = {
  running: "running",
  approval: "needs approval",
  input: "needs input",
};

export function delegatedAgentTabState(
  shell: Pick<ConversationShell, "status" | "pendingApproval" | "pendingInput">,
): DelegatedAgentTabState {
  if (shell.pendingApproval) return "approval";
  if (shell.pendingInput || shell.status === "needs-input") return "input";
  return shell.status === "running" ? "running" : null;
}

export function delegatedAgentTabView(
  shell: Pick<ConversationShell, "title" | "status" | "pendingApproval" | "pendingInput"> | null,
): DelegatedAgentTabView {
  return shell
    ? { title: shell.title.trim() || "Agent", state: delegatedAgentTabState(shell) }
    : { title: "Agent", state: null };
}

export function delegatedAgentTabLabel(view: DelegatedAgentTabView): string {
  return view.state ? `${view.title}, ${STATE_LABELS[view.state]}` : view.title;
}
