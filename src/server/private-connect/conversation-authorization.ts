import type { AppSnapshot, Conversation } from "../../shared/contracts";
import { MAX_LISTED_ANCESTOR_HOPS } from "../../shared/conversation-ancestry";
import { isListedConversation } from "../../shared/conversation-listing";
import type { PrivateConnectRuntimeAuthorization } from "../../shared/private-connect/runtime-contract";
import {
  privateConnectRuntimeGrantAllowsConversation,
  privateConnectRuntimeGrantNamesConversation,
} from "../../shared/private-connect/runtime-grants";
import type { WatcherPrivateConnect } from "../../shared/watcher";

export interface PrivateConnectWatcherParent {
  watchedConversationId: string | null;
  privateConnect: WatcherPrivateConnect;
}

export type WatcherParentLookup = (conversationId: string) => PrivateConnectWatcherParent | null;

function grantedConversation(
  subject: PrivateConnectRuntimeAuthorization,
  conversation: Pick<Conversation, "id" | "projectId" | "archivedAt">,
): boolean {
  const { id, projectId, archivedAt } = conversation;
  return archivedAt === null
    && subject.projectIds.includes(projectId)
    && privateConnectRuntimeGrantAllowsConversation(subject.grants, projectId, id);
}

export function authorizedConversation(
  subject: PrivateConnectRuntimeAuthorization,
  conversation: LineageConversation,
  watcherParent: WatcherParentLookup | undefined,
  watched: (conversationId: string) => LineageConversation | null,
): boolean {
  if (!isListedConversation(conversation)) {
    if (conversation.archivedAt !== null || !subject.projectIds.includes(conversation.projectId)) return false;
    if (privateConnectRuntimeGrantNamesConversation(subject.grants, conversation.projectId, conversation.id)
      && grantedConversation(subject, conversation)) return true;
    const root = listedRootConversation(conversation, watched);
    return root !== null
      && root.projectId === conversation.projectId
      && authorizedConversation(subject, root, watcherParent, watched);
  }
  const parent = watcherParent?.(conversation.id) ?? null;
  if (!parent) return grantedConversation(subject, conversation);
  if (parent.privateConnect === "hidden") return false;
  if (conversation.archivedAt !== null || !subject.projectIds.includes(conversation.projectId)) return false;
  if (grantedConversation(subject, conversation)) return true;
  const target = parent.watchedConversationId === null ? null : watched(parent.watchedConversationId);
  return target !== null
    && target.projectId === conversation.projectId
    && grantedConversation(subject, target);
}

type LineageConversation = Pick<Conversation, "id" | "projectId" | "archivedAt" | "relationshipToParent"> & {
  delegatedFrom?: AppSnapshot["conversations"][number]["delegatedFrom"];
  parentConversationId?: string | null;
};

function listedRootConversation(
  conversation: LineageConversation,
  lookup: (conversationId: string) => LineageConversation | null,
): LineageConversation | null {
  const visited = new Set<string>();
  let current: LineageConversation | null = conversation;
  for (let hops = 0; current && hops <= MAX_LISTED_ANCESTOR_HOPS; hops += 1) {
    if (isListedConversation(current)) return current;
    if (current.archivedAt !== null) return null;
    visited.add(current.id);
    const parentId: string | null = current.delegatedFrom?.parentConversationId ?? (current.relationshipToParent === "subagent" ? current.parentConversationId ?? null : null);
    if (parentId === null || visited.has(parentId)) return null;
    current = lookup(parentId);
  }
  return null;
}

export function listedForPrivateConnect(
  subject: PrivateConnectRuntimeAuthorization,
  conversation: AppSnapshot["conversations"][number],
): boolean {
  return isListedConversation(conversation)
    || privateConnectRuntimeGrantNamesConversation(subject.grants, conversation.projectId, conversation.id);
}
