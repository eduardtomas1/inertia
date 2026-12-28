import type { AppSnapshot, Conversation, Project } from "@shared/contracts";
import {
  GROUP_ASSIGNMENT_BATCH,
  GROUP_ASSIGNMENT_FIELDS,
  groupContextIdentity,
  sameGroupIdentity,
  validGroupBranch,
  validGroupNote,
  validGroupOwner,
  validGroupPullRequest,
} from "@shared/conversation-group-context";
import type { GroupContext, GroupContextRead, GroupContextSave } from "@shared/conversation-group-context-schemas";
import { isListedConversation } from "@shared/conversation-listing";
import { providerNativeBackendProfile } from "@shared/model-route-policy";
import { agentRequestProviderName } from "../../utils/agentInput";
import { attachedWatcherIds } from "../../utils/attachedWatchers";
import { conversationGroupMembers } from "../../utils/conversationGroupPlan";

export interface GroupChat {
  conversation: Conversation;
  project: Project;
  projectName: string;
  account: string;
  label: string;
  suggestedBranch: string;
}

export type GroupAssignment = GroupContext["members"][number];
export type AssignmentField = typeof GROUP_ASSIGNMENT_FIELDS[number];
export interface LoadedGroupContext {
  anchor: GroupContextRead;
  saved: GroupContext;
  draft: GroupContext;
  key: string;
  labels: ReadonlyMap<string, string>;
}

function recordLabel(labels: Map<string, string | null>, label: string, id: string): void {
  if (!labels.has(label)) labels.set(label, id);
  else if (labels.get(label) !== id) labels.set(label, null);
}

export function groupContextRoster(snapshot: AppSnapshot, groupId: string) {
  const projects = new Map(snapshot.projects.map((project) => [project.id, project]));
  const profiles = new Map(snapshot.backendProfiles?.map((profile) => [profile.id, profile]));
  const watchers = attachedWatcherIds(snapshot.watchers);
  const chats = new Map<string, GroupChat>();
  const projectLabels = new Map<string, string | null>();
  const accountLabels = new Map<string, string | null>();
  const titles = new Map<string, string | null>();
  const scope: unknown[] = [snapshot.sync?.runtimeGeneration];
  for (const chat of conversationGroupMembers(snapshot.conversations, groupId)) {
    if (!isListedConversation(chat) || watchers.has(chat.id)) continue;
    const project = projects.get(chat.projectId);
    if (!project) continue;
    const projectName = project.workspaceKind === "scratch" ? "Chat folder" : project.name;
    const provider = snapshot.providers.find(({ id }) => id === chat.providerId);
    const profile = profiles.get(chat.modelSelection.backendProfileId);
    const providerName = snapshot.settings.providerIdentityLabels?.[chat.providerId]
      ?? provider?.label ?? agentRequestProviderName(chat.providerId);
    const backend = profile?.displayName ?? chat.modelSelection.backendProfileDisplayName;
    const nativeKind = provider?.accountKind && providerNativeBackendProfile(chat.providerId).id === chat.modelSelection.backendProfileId
      ? provider.accountKind : undefined;
    const account = [...new Set([providerName, backend, nativeKind].filter(Boolean))].join(" · ");
    recordLabel(projectLabels, projectName, project.id);
    recordLabel(accountLabels, account, JSON.stringify([chat.providerId, chat.modelSelection.harnessId, chat.modelSelection.backendProfileId]));
    const suggestedBranch = chat.branch && validGroupBranch(chat.branch) ? chat.branch : "";
    chats.set(chat.id, { conversation: chat, project, projectName, account, label: "", suggestedBranch });
    scope.push([groupContextIdentity(chat), chat.group?.name, chat.branch, chat.worktreePath, project.normalizedPath,
      chat.title, projectName, account, profile?.enabled, profile?.configurationRevision, profile?.credentialGeneration,
      provider?.authState, provider?.accountKind]);
  }
  for (const chat of chats.values()) {
    if (projectLabels.get(chat.projectName) === null) {
      const directory = chat.project.normalizedPath.split(/[\\/]/u).filter(Boolean).slice(-2).join("/");
      chat.projectName += " (" + (directory || chat.project.id.slice(-8)) + ")";
    }
    if (accountLabels.get(chat.account) === null) {
      const backend = chat.conversation.modelSelection.backendProfileId.replace(/^(builtin|custom):/u, "");
      chat.account += " (" + agentRequestProviderName(chat.conversation.providerId) + " · " + backend + ")";
    }
    chat.label = [chat.conversation.title, chat.projectName, chat.account].join(" · ");
    recordLabel(titles, chat.label, chat.conversation.id);
  }
  for (const [id, chat] of chats) {
    if (titles.get(chat.label) === null) {
      chat.account += " · " + id.slice(-8);
      chat.label += " · " + id.slice(-8);
    }
  }
  return { chats, key: JSON.stringify(scope) };
}

export function groupContextAnchor(
  preferred: GroupContextRead,
  chats: ReadonlyMap<string, GroupChat>,
  previous?: GroupContext,
): GroupContextRead | null {
  if (chats.get(preferred.conversationId)?.project.id === preferred.projectId) return preferred;
  const surviving = previous?.members.find(({ conversationId, projectId }) => chats.get(conversationId)?.project.id === projectId);
  if (surviving) return { groupId: preferred.groupId, conversationId: surviving.conversationId, projectId: surviving.projectId };
  const member = chats.values().next().value?.conversation;
  return member ? { groupId: preferred.groupId, conversationId: member.id, projectId: member.projectId } : null;
}

export function loadedGroupContext(
  anchor: GroupContextRead,
  saved: GroupContext,
  roster: ReturnType<typeof groupContextRoster>,
): LoadedGroupContext {
  const labels = new Map<string, string>();
  for (const [id, chat] of roster.chats) labels.set(id, chat.label);
  return { anchor, saved, draft: saved, key: roster.key, labels };
}

export function rebaseGroupContext({ saved, draft }: LoadedGroupContext, fresh: GroupContext): GroupContext | null {
  if (saved.group.id !== fresh.group.id || saved.brief !== fresh.brief || saved.decisions !== fresh.decisions
    || saved.members.length !== fresh.members.length) return null;
  const previous = new Map(saved.members.map((member) => [member.conversationId, member]));
  const edited = new Map(draft.members.map((member) => [member.conversationId, member]));
  const members: GroupAssignment[] = [];
  for (const member of fresh.members) {
    const before = previous.get(member.conversationId);
    const local = edited.get(member.conversationId);
    if (!before || !local || before.projectId !== member.projectId || local.projectId !== member.projectId
      || GROUP_ASSIGNMENT_FIELDS.some((field) => before[field] !== member[field])) return null;
    const { owner, branch, pullRequestUrl } = local;
    members.push({ ...member, owner, branch, pullRequestUrl });
  }
  return { ...fresh, brief: draft.brief, decisions: draft.decisions, members };
}

export function groupContextMatches(context: GroupContext, chats: ReadonlyMap<string, GroupChat>): boolean {
  return chats.size === context.members.length && context.members.every((member) => {
    const chat = chats.get(member.conversationId)?.conversation;
    return chat?.group?.id === context.group.id && chat.group.name === context.group.name
      && sameGroupIdentity(member, groupContextIdentity(chat));
  });
}

export function groupContextChanges(saved: readonly GroupAssignment[], draft: readonly GroupAssignment[]): GroupContextSave["changes"] {
  const previous = new Map(saved.map((member) => [member.conversationId, member]));
  return draft.flatMap((member) => {
    const { conversationId, projectId, owner, branch, pullRequestUrl } = member;
    const before = previous.get(conversationId);
    if (before && GROUP_ASSIGNMENT_FIELDS.every((field) => member[field] === before[field])) return [];
    return [{ conversationId, projectId, owner, branch, pullRequestUrl }];
  });
}

export function groupEditError(draft: GroupContext, changes: GroupContextSave["changes"]): string | null {
  if (!validGroupNote(draft.brief) || !validGroupNote(draft.decisions)) return "Remove control characters from the notes.";
  if (changes.length > GROUP_ASSIGNMENT_BATCH) return "Save up to " + GROUP_ASSIGNMENT_BATCH + " chat edits at once.";
  if (changes.some(({ owner }) => !validGroupOwner(owner))) return "Keep each owner on one line.";
  if (changes.some(({ branch }) => !validGroupBranch(branch))) return "Check the branch name.";
  if (changes.some(({ pullRequestUrl }) => pullRequestUrl && !validGroupPullRequest(pullRequestUrl))) {
    return "Use a GitHub pull request link without extra paths or parameters.";
  }
  return null;
}

export function groupPrLabel(url: string): string {
  return url.replace("https://github.com/", "").replace("/pull/", "#");
}
