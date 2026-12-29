import type { AppSnapshot, Conversation, ConversationDetailViewState, ConversationShell, Project, ProviderMaintenanceProviderId } from "@shared/contracts";

import type { useProviderMaintenance } from "../../hooks/useProviderMaintenance";
import type { CommandRunner } from "../../lib/runtimeCommands";
import type { ReviewTeamContext } from "../review-team/useReviewTeam";
import type { SetupTarget } from "../worktree-setup/SetupRecovery";

export function worktreeSetupTarget(
  project: Project | null | undefined,
  active: ConversationShell | null,
  draft: Conversation | null,
  conversations: readonly ConversationShell[],
  run?: CommandRunner,
): SetupTarget | undefined {
  const chat = draft ? conversations.find(({ id }) => id === draft.id) : active;
  if (!project || !chat?.worktreeSetup || chat.projectId !== project.id) return;
  return {
    project, conversationId: chat.id, status: chat.worktreeSetup,
    request: run && ((command) => run(`${command.type}:${chat.id}`, command, { passive: true, reportError: false })),
  };
}

export function conversationMaintenance(
  { statuses, operations }: ReturnType<typeof useProviderMaintenance>,
  conversation: Pick<Conversation, "providerId"> | null | undefined,
) {
  const providerId = conversation?.providerId as ProviderMaintenanceProviderId | undefined;
  return {
    selectedMaintenanceStatus: providerId ? statuses.get(providerId) ?? null : null,
    selectedMaintenanceOperation: providerId ? operations.get(providerId) ?? null : null,
  };
}

export function conversationDetailLoading(
  detailState: ConversationDetailViewState | null,
  conversation: Pick<Conversation, "id"> | null | undefined,
): boolean {
  return Boolean(conversation)
    && (detailState?.conversationId !== conversation?.id || detailState?.state === "loading");
}

export function reviewTeamContext(
  project: Project,
  conversation: ConversationShell | null,
  snapshot: Pick<AppSnapshot, "providers" | "backendProfiles"> | null,
  onSetup: () => void,
  onDrafted: () => void,
): ReviewTeamContext | undefined {
  if (!conversation || conversation.projectId !== project.id || !snapshot || conversation.worktreeSetup) return;
  return {
    selection: conversation.modelSelection,
    providers: snapshot.providers,
    profiles: snapshot.backendProfiles ?? [],
    claudeMaxBudgetUsd: project.preferences?.claudeMaxBudgetUsd ?? null,
    onSetup,
    onDrafted,
  };
}
