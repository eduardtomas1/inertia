import type { ArchivedDelegatedChild, ConversationShell } from "./contracts/app";

export const MAX_ARCHIVED_DELEGATED_CHILDREN = 200;

export function archivedDelegatedChildModelLabel(
  shell: Pick<ConversationShell, "latestTurn" | "modelSelection" | "model">,
): string | null {
  const model = shell.latestTurn?.model || shell.modelSelection?.modelId || shell.model;
  return model && model !== "provider-default" ? model : null;
}

export function archivedDelegatedChildFromShell(shell: ConversationShell): ArchivedDelegatedChild | null {
  if (!shell.delegatedFrom || shell.archivedAt === null) return null;
  return {
    id: shell.id,
    projectId: shell.projectId,
    title: shell.title,
    providerId: shell.providerId,
    modelLabel: archivedDelegatedChildModelLabel(shell),
    createdAt: shell.createdAt,
    archivedAt: shell.archivedAt,
    delegatedFrom: { parentConversationId: shell.delegatedFrom.parentConversationId },
    latestTurn: shell.latestTurn
      ? { status: shell.latestTurn.status, startedAt: shell.latestTurn.startedAt, completedAt: shell.latestTurn.completedAt }
      : null,
  };
}

export function compareArchivedDelegatedChildren(left: ArchivedDelegatedChild, right: ArchivedDelegatedChild): number {
  return right.archivedAt.localeCompare(left.archivedAt, "en") || left.id.localeCompare(right.id, "en");
}
