import type { ArchivedDelegatedChild, ConversationShell } from "./contracts/app";

export const MAX_ARCHIVED_DELEGATED_CHILDREN = 500;
export const MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT = 50;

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

export function boundArchivedDelegatedChildren(children: readonly ArchivedDelegatedChild[]): ArchivedDelegatedChild[] {
  const taken = new Map<string, number>();
  const ranked: Array<{ child: ArchivedDelegatedChild; rank: number }> = [];
  for (const child of [...children].sort(compareArchivedDelegatedChildren)) {
    const parentId = child.delegatedFrom.parentConversationId;
    const rank = taken.get(parentId) ?? 0;
    taken.set(parentId, rank + 1);
    if (rank < MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT) ranked.push({ child, rank });
  }
  if (ranked.length <= MAX_ARCHIVED_DELEGATED_CHILDREN) return ranked.map(({ child }) => child);
  return ranked
    .sort((left, right) => left.rank - right.rank || compareArchivedDelegatedChildren(left.child, right.child))
    .slice(0, MAX_ARCHIVED_DELEGATED_CHILDREN)
    .map(({ child }) => child)
    .sort(compareArchivedDelegatedChildren);
}
