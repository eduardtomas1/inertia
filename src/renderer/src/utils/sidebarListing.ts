import type { ConversationShell } from "@shared/contracts";
import { nearestListedConversationId } from "@shared/conversation-ancestry";
import { isListedConversation } from "@shared/conversation-listing";
import type { SidebarThreadView } from "./sidebarModel";

type ListingShell = Pick<
  ConversationShell,
  "id" | "delegatedFrom" | "archivedAt" | "pendingApproval" | "pendingUserInput"
>;

type SubagentShell = Pick<ConversationShell, "id" | "delegatedFrom" | "archivedAt" | "status">;

export type DelegatedAttention = "approval" | "input";

export type ArchivedLineageShell = Pick<ConversationShell, "id" | "delegatedFrom"> & { archivedAt: string | null };
type LineageShell = Pick<ListingShell, "id" | "delegatedFrom" | "archivedAt">;

const NO_ARCHIVED_LINEAGE: readonly ArchivedLineageShell[] = [];

const EMPTY_ATTENTION: ReadonlyMap<string, DelegatedAttention> = new Map();
const attentionViews = new WeakMap<SidebarThreadView, Partial<Record<DelegatedAttention, SidebarThreadView>>>();

function lineageById(
  conversations: readonly LineageShell[],
  archived: readonly ArchivedLineageShell[],
): ReadonlyMap<string, LineageShell> {
  const byId = new Map<string, LineageShell>(archived.map((child) => [child.id, child]));
  for (const conversation of conversations) byId.set(conversation.id, conversation);
  return byId;
}

function liveListedAncestor(conversationId: string, byId: ReadonlyMap<string, LineageShell>): string | null {
  const target = nearestListedConversationId(conversationId, byId);
  if (target === null || target === conversationId) return null;
  return byId.get(target)?.archivedAt ? null : target;
}

function childAttention(conversation: ListingShell): DelegatedAttention | null {
  if (isListedConversation(conversation) || conversation.archivedAt !== null) return null;
  if (conversation.pendingApproval) return "approval";
  return conversation.pendingUserInput === true ? "input" : null;
}

export function sidebarHighlightedConversationId(
  conversations: readonly ListingShell[],
  activeConversationId: string | null,
  archived: readonly ArchivedLineageShell[] = NO_ARCHIVED_LINEAGE,
): string | null {
  if (activeConversationId === null) return null;
  const active = conversations.find(({ id }) => id === activeConversationId);
  if (!active || isListedConversation(active)) return activeConversationId;
  return liveListedAncestor(activeConversationId, lineageById(conversations, archived));
}

export function delegatedAttentionByConversation(
  conversations: readonly ListingShell[],
  archived: readonly ArchivedLineageShell[] = NO_ARCHIVED_LINEAGE,
): ReadonlyMap<string, DelegatedAttention> {
  let byId: ReadonlyMap<string, LineageShell> | undefined;
  let flagged: Map<string, DelegatedAttention> | undefined;
  for (const conversation of conversations) {
    const attention = childAttention(conversation);
    if (attention === null) continue;
    byId ??= lineageById(conversations, archived);
    const target = liveListedAncestor(conversation.id, byId);
    if (target === null) continue;
    flagged ??= new Map();
    if (flagged.get(target) !== "approval") flagged.set(target, attention);
  }
  return flagged ?? EMPTY_ATTENTION;
}

const NO_RUNNING_SUBAGENTS: ReadonlyMap<string, number> = new Map();

export function runningSubagentsByConversation(
  conversations: readonly SubagentShell[],
  archived: readonly ArchivedLineageShell[] = NO_ARCHIVED_LINEAGE,
): ReadonlyMap<string, number> {
  let byId: ReadonlyMap<string, LineageShell> | undefined;
  let counts: Map<string, number> | undefined;
  for (const conversation of conversations) {
    if (isListedConversation(conversation) || conversation.archivedAt !== null) continue;
    if (conversation.status !== "running" && conversation.status !== "needs-input") continue;
    byId ??= lineageById(conversations, archived);
    const target = liveListedAncestor(conversation.id, byId);
    if (target === null) continue;
    counts ??= new Map();
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  return counts ?? NO_RUNNING_SUBAGENTS;
}

function sameAttention(
  left: ReadonlyMap<string, DelegatedAttention>,
  right: ReadonlyMap<string, DelegatedAttention>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [conversationId, attention] of left) {
    if (right.get(conversationId) !== attention) return false;
  }
  return true;
}

function sameItems<Item>(left: readonly Item[], right: readonly Item[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

export function createSidebarListingSelectors<Shell extends ListingShell>() {
  let listed: readonly Shell[] = [];
  let attention = EMPTY_ATTENTION;
  return {
    listed(conversations: readonly Shell[]): readonly Shell[] {
      const next = conversations.filter(isListedConversation);
      if (!sameItems(listed, next)) listed = next;
      return listed;
    },
    attention(
      conversations: readonly Shell[],
      archived: readonly ArchivedLineageShell[] = NO_ARCHIVED_LINEAGE,
    ): ReadonlyMap<string, DelegatedAttention> {
      const next = delegatedAttentionByConversation(conversations, archived);
      if (!sameAttention(attention, next)) attention = next;
      return attention;
    },
  };
}

function attentionView(view: SidebarThreadView, attention: DelegatedAttention): SidebarThreadView {
  const cached = attentionViews.get(view) ?? {};
  const existing = cached[attention];
  if (existing) return existing;
  const overlay: SidebarThreadView = { ...view, status: attention, needsAttention: true, settled: false, hidden: false };
  attentionViews.set(view, { ...cached, [attention]: overlay });
  return overlay;
}

export function withDelegatedAttention(
  views: ReadonlyMap<string, SidebarThreadView>,
  flagged: ReadonlyMap<string, DelegatedAttention>,
): ReadonlyMap<string, SidebarThreadView> {
  if (flagged.size === 0) return views;
  const next = new Map(views);
  for (const [conversationId, attention] of flagged) {
    const view = views.get(conversationId);
    if (!view) continue;
    const surfaced = view.needsAttention && !view.settled && !view.hidden;
    if (surfaced && (view.status === "approval" || view.status === attention)) continue;
    next.set(conversationId, attentionView(view, view.status === "approval" ? "approval" : attention));
  }
  return next;
}

export function listedThreadViews(
  conversations: readonly Pick<ConversationShell, "id">[],
  views: ReadonlyMap<string, SidebarThreadView>,
): SidebarThreadView[] {
  return conversations.flatMap(({ id }) => {
    const view = views.get(id);
    return view ? [view] : [];
  });
}
