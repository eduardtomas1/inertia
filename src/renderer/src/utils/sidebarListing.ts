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

function eachDelegatedAttention(
  conversations: readonly ListingShell[],
  archived: readonly ArchivedLineageShell[],
  visit: (targetId: string, child: ListingShell, attention: DelegatedAttention) => void,
): void {
  let byId: ReadonlyMap<string, LineageShell> | undefined;
  for (const conversation of conversations) {
    const attention = childAttention(conversation);
    if (attention === null) continue;
    byId ??= lineageById(conversations, archived);
    const target = liveListedAncestor(conversation.id, byId);
    if (target !== null) visit(target, conversation, attention);
  }
}

export function delegatedAttentionByConversation(
  conversations: readonly ListingShell[],
  archived: readonly ArchivedLineageShell[] = NO_ARCHIVED_LINEAGE,
): ReadonlyMap<string, DelegatedAttention> {
  let flagged: Map<string, DelegatedAttention> | undefined;
  eachDelegatedAttention(conversations, archived, (target, _child, attention) => {
    flagged ??= new Map();
    if (flagged.get(target) !== "approval") flagged.set(target, attention);
  });
  return flagged ?? EMPTY_ATTENTION;
}

const NO_DELEGATED_REQUESTS: ReadonlyMap<string, readonly string[]> = new Map();

export function delegatedRequestsByConversation(
  conversations: readonly ListingShell[],
  archived: readonly ArchivedLineageShell[] = NO_ARCHIVED_LINEAGE,
): ReadonlyMap<string, readonly string[]> {
  let sources: Map<string, string[]> | undefined;
  eachDelegatedAttention(conversations, archived, (target, child) => {
    sources ??= new Map();
    const children = sources.get(target);
    if (children) children.push(child.id);
    else sources.set(target, [child.id]);
  });
  return sources ?? NO_DELEGATED_REQUESTS;
}

const NO_RUNNING_SUBAGENTS: ReadonlyMap<string, number> = new Map();
const PENDING_SUBAGENT_STATUSES: ReadonlySet<SubagentShell["status"]> = new Set(["running", "needs-input"]);
const WORKING_SUBAGENT_STATUSES: ReadonlySet<SubagentShell["status"]> = new Set(["running"]);

export function runningSubagentsByConversation(
  conversations: readonly SubagentShell[],
  archived: readonly ArchivedLineageShell[] = NO_ARCHIVED_LINEAGE,
  statuses: ReadonlySet<SubagentShell["status"]> = PENDING_SUBAGENT_STATUSES,
): ReadonlyMap<string, number> {
  let byId: ReadonlyMap<string, LineageShell> | undefined;
  let counts: Map<string, number> | undefined;
  for (const conversation of conversations) {
    if (isListedConversation(conversation) || conversation.archivedAt !== null) continue;
    if (!statuses.has(conversation.status)) continue;
    byId ??= lineageById(conversations, archived);
    const target = liveListedAncestor(conversation.id, byId);
    if (target === null) continue;
    counts ??= new Map();
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  return counts ?? NO_RUNNING_SUBAGENTS;
}

function sameEntries<Value>(
  left: ReadonlyMap<string, Value>,
  right: ReadonlyMap<string, Value>,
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

function reuseLists(
  previous: ReadonlyMap<string, readonly string[]>,
  next: ReadonlyMap<string, readonly string[]>,
): ReadonlyMap<string, readonly string[]> {
  const reused = new Map([...next].map(([id, items]) => {
    const before = previous.get(id);
    return [id, before && sameItems(before, items) ? before : items] as const;
  }));
  return sameEntries(previous, reused) ? previous : reused;
}

export function createSidebarListingSelectors<Shell extends ListingShell & Pick<ConversationShell, "status">>() {
  let listed: readonly Shell[] = [];
  let attention = EMPTY_ATTENTION;
  let requests = NO_DELEGATED_REQUESTS;
  let pending = NO_RUNNING_SUBAGENTS;
  let working = NO_RUNNING_SUBAGENTS;
  return {
    subagents(
      conversations: readonly Shell[],
      archived: readonly ArchivedLineageShell[] = NO_ARCHIVED_LINEAGE,
    ): { pending: ReadonlyMap<string, number>; working: ReadonlyMap<string, number> } {
      const nextPending = runningSubagentsByConversation(conversations, archived);
      const nextWorking = runningSubagentsByConversation(conversations, archived, WORKING_SUBAGENT_STATUSES);
      if (!sameEntries(pending, nextPending)) pending = nextPending;
      if (!sameEntries(working, nextWorking)) working = nextWorking;
      return { pending, working };
    },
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
      if (!sameEntries(attention, next)) attention = next;
      return attention;
    },
    requests(
      conversations: readonly Shell[],
      archived: readonly ArchivedLineageShell[] = NO_ARCHIVED_LINEAGE,
    ): ReadonlyMap<string, readonly string[]> {
      requests = reuseLists(requests, delegatedRequestsByConversation(conversations, archived));
      return requests;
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

const waitingViews = new WeakMap<SidebarThreadView, SidebarThreadView>();

export function withSubagentWait(
  views: ReadonlyMap<string, SidebarThreadView>,
  running: ReadonlyMap<string, number>,
): ReadonlyMap<string, SidebarThreadView> {
  if (running.size === 0) return views;
  let next: Map<string, SidebarThreadView> | undefined;
  for (const conversationId of running.keys()) {
    const view = views.get(conversationId);
    if (!view || (view.status !== "completed" && view.status !== "idle")) continue;
    let waiting = waitingViews.get(view);
    if (!waiting) {
      waiting = { ...view, status: "waiting", settled: false, hidden: false };
      waitingViews.set(view, waiting);
    }
    next ??= new Map(views);
    next.set(conversationId, waiting);
  }
  return next ?? views;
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
