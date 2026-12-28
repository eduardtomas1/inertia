import type { AppSnapshot, Conversation, ConversationDetailViewState, ConversationShell, Project, ProviderMaintenanceProviderId } from "@shared/contracts";

import type { ReviewTeamContext } from "../review-team/useReviewTeam";
import type { useProviderMaintenance } from "../../hooks/useProviderMaintenance";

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
  if (!conversation || conversation.projectId !== project.id || !snapshot) return;
  return {
    selection: conversation.modelSelection,
    providers: snapshot.providers,
    profiles: snapshot.backendProfiles ?? [],
    claudeMaxBudgetUsd: project.preferences?.claudeMaxBudgetUsd ?? null,
    onSetup,
    onDrafted,
  };
}
