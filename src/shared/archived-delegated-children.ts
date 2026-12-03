import type { ArchivedDelegatedChild, ConversationShell } from "./contracts/app";

export const MAX_ARCHIVED_DELEGATED_CHILDREN = 500;
export const MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT = 50;

function archivedDelegatedChildModelLabel(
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

export function admitArchivedDelegatedChild(
  children: readonly ArchivedDelegatedChild[],
  child: ArchivedDelegatedChild,
): ArchivedDelegatedChild[] {
  const existing = children.find(({ id }) => id === child.id);
  const incoming = existing?.referenced ? { ...child, referenced: true as const } : child;
  const next = [...children.filter(({ id }) => id !== child.id), incoming].sort(compareArchivedDelegatedChildren);
  if (existing) return next;
  const bounded = next.filter(({ referenced }) => !referenced);
  const parentId = child.delegatedFrom.parentConversationId;
  const siblings = bounded.filter(({ delegatedFrom }) => delegatedFrom.parentConversationId === parentId);
  if (siblings.length > MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT) return next.filter((entry) => entry !== siblings.at(-1));
  if (bounded.length <= MAX_ARCHIVED_DELEGATED_CHILDREN) return next;
  const taken = new Map<string, number>();
  let evicted: ArchivedDelegatedChild | null = null;
  let evictedRank = -1;
  for (const entry of bounded) {
    const entryParentId = entry.delegatedFrom.parentConversationId;
    const rank = taken.get(entryParentId) ?? 0;
    taken.set(entryParentId, rank + 1);
    if (rank >= evictedRank) {
      evicted = entry;
      evictedRank = rank;
    }
  }
  return next.filter((entry) => entry !== evicted);
}
