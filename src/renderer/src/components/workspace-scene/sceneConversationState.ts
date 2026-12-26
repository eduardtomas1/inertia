import type { Conversation, ConversationDetailViewState, ProviderMaintenanceProviderId } from "@shared/contracts";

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
