import { useMemo, useState } from "react";
import type { AppSnapshot, Conversation, ConversationShell, Project } from "@shared/contracts";

import { agentRequestProviderName } from "../../utils/agentInput";
import {
  applyGroupPreview,
  lookalikesWithDifferentBranches,
  type SidebarGroupPreview,
} from "../../utils/sidebarGroups";
import {
  createSidebarListingSelectors,
  listedThreadViews,
  sidebarHighlightedConversationId,
  withDelegatedAttention,
  withSubagentWait,
  type ArchivedLineageShell,
} from "../../utils/sidebarListing";
import {
  sidebarThreadViewMap,
  sortSidebarThreadViews,
  type SidebarThreadView,
} from "../../utils/sidebarModel";
import { listWork, seatWork, workArea, type WorkSeats } from "../../utils/sidebarSections";
import { nestWatcherThreads, withQuietWatchers } from "../../utils/watcherSidebar";
import { workScopeIncludes, type WorkScope } from "../../utils/workScope";
import { workProjectLabel, workRepositoryLabel } from "./ActivityThreadRow";

interface HeldSeats {
  listing: string;
  seats: WorkSeats;
}

const EMPTY_CONVERSATIONS: readonly ConversationShell[] = [];
const EMPTY_ARCHIVED_LINEAGE: readonly ArchivedLineageShell[] = [];
const EMPTY_PROJECTS: readonly Project[] = [];

function matchesWorkSearch(
  conversation: Conversation,
  project: Project | undefined,
  providerLabel: string,
  needle: string,
): boolean {
  if (!needle) return true;
  return [
    conversation.title,
    conversation.group?.name,
    conversation.branch,
    providerLabel,
    workProjectLabel(project),
    workRepositoryLabel(project),
    project?.path,
    project?.repositoryRoot,
    project?.repositoryRelativePath,
  ].some((value) => value?.toLocaleLowerCase().includes(needle));
}

export function useSidebarThreads(snapshot: AppSnapshot | null) {
  const allConversations = snapshot?.conversations ?? EMPTY_CONVERSATIONS;
  const archivedLineage = snapshot?.archivedDelegatedChildren ?? EMPTY_ARCHIVED_LINEAGE;
  const projects = snapshot?.projects ?? EMPTY_PROJECTS;
  const runs = snapshot?.runs;
  const providerLabels = snapshot?.settings.providerIdentityLabels;
  const watchers = snapshot?.watchers;
  const activeConversationId = snapshot?.activeConversationId ?? null;
  const [listing] = useState(createSidebarListingSelectors<ConversationShell>);
  const conversations = useMemo(() => listing.listed(allConversations), [allConversations, listing]);
  const highlightedConversationId = useMemo(
    () => sidebarHighlightedConversationId(allConversations, activeConversationId, archivedLineage),
    [activeConversationId, allConversations, archivedLineage],
  );
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const regularProjects = useMemo(
    () => projects.filter(({ workspaceKind }) => workspaceKind !== "scratch"),
    [projects],
  );
  const delegatedAttention = useMemo(
    () => listing.attention(allConversations, archivedLineage),
    [allConversations, archivedLineage, listing],
  );
  const delegatedRequests = useMemo(
    () => listing.requests(allConversations, archivedLineage),
    [allConversations, archivedLineage, listing],
  );
  const { pending: runningSubagents, working: workingSubagents } = useMemo(
    () => listing.subagents(allConversations, archivedLineage),
    [allConversations, archivedLineage, listing],
  );
  const ownThreadViewsById = useMemo(
    () => sidebarThreadViewMap(conversations, activeConversationId, runs ?? []),
    [activeConversationId, conversations, runs],
  );
  const taskThreadViewsById = useMemo(
    () => sidebarThreadViewMap(allConversations, activeConversationId, runs ?? []),
    [activeConversationId, allConversations, runs],
  );
  const attentionViewsById = useMemo(
    () => withDelegatedAttention(ownThreadViewsById, delegatedAttention),
    [delegatedAttention, ownThreadViewsById],
  );
  const waitingViewsById = useMemo(
    () => withSubagentWait(attentionViewsById, workingSubagents),
    [attentionViewsById, workingSubagents],
  );
  const threadViewsById = useMemo(
    () => withQuietWatchers(waitingViewsById, watchers),
    [waitingViewsById, watchers],
  );
  const listedViews = useMemo(
    () => listedThreadViews(conversations, threadViewsById),
    [conversations, threadViewsById],
  );
  const workThreads = useMemo(() => nestWatcherThreads(listedViews, watchers).threads, [listedViews, watchers]);
  const providerLabel = useMemo(() => (conversation: Pick<Conversation, "providerId">): string => (
    providerLabels?.[conversation.providerId] ?? agentRequestProviderName(conversation.providerId)
  ), [providerLabels]);
  return {
    allConversations,
    conversations,
    activeConversationId,
    highlightedConversationId,
    projects,
    projectById,
    regularProjects,
    delegatedRequests,
    runningSubagents,
    ownThreadViewsById,
    taskThreadViewsById,
    threadViewsById,
    listedViews,
    workThreads,
    providerLabel,
  };
}

export function useSidebarSections({
  listedViews,
  projectById,
  providerLabel,
  scope,
  query,
  groupPreview,
  dragging,
  watchers,
  now,
}: {
  listedViews: readonly SidebarThreadView[];
  projectById: ReadonlyMap<string, Project>;
  providerLabel: (conversation: Pick<Conversation, "providerId">) => string;
  scope: WorkScope;
  query: string;
  groupPreview: SidebarGroupPreview | null;
  dragging: boolean;
  watchers: AppSnapshot["watchers"];
  now: number;
}) {
  const needle = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => listedViews.filter(({ conversation }) => (
    matchesWorkSearch(conversation, projectById.get(conversation.projectId), providerLabel(conversation), needle)
  )), [listedViews, needle, projectById, providerLabel]);
  const nested = useMemo(() => {
    const { threads, ...watching } = nestWatcherThreads(
      matches.filter(({ conversation }) => workScopeIncludes(scope, conversation.projectId)),
      watchers,
    );
    return { ...watching, threads: sortSidebarThreadViews(threads) };
  }, [matches, scope, watchers]);
  const matchesElsewhere = needle !== "" && matches.some((view) => (
    !workScopeIncludes(scope, view.conversation.projectId)
    && view.conversation.archivedAt === null
    && workArea(view, now) !== null
  ));
  const resting = useMemo(() => seatWork(nested.threads, now), [nested.threads, now]);
  const [held, setHeld] = useState<HeldSeats | null>(null);
  const listing = `${scope.key}\0${query}`;
  const holding = dragging || groupPreview !== null
    ? held?.listing === listing ? held : { listing, seats: resting }
    : null;
  if (holding !== held) setHeld(holding);
  const seats = holding?.seats ?? resting;
  const arranged = useMemo(() => applyGroupPreview(nested.threads, groupPreview), [groupPreview, nested.threads]);
  const restingSections = useMemo(() => listWork(seats, nested.threads, now), [nested.threads, now, seats]);
  const sections = useMemo(
    () => (arranged === nested.threads ? restingSections : listWork(seats, arranged, now)),
    [arranged, nested.threads, now, restingSections, seats],
  );
  const lookalikes = useMemo(() => lookalikesWithDifferentBranches(arranged), [arranged]);
  return { nested, restingSections, sections, lookalikes, matchesElsewhere };
}
