import type { Conversation, Project, WorkspaceRun } from "@shared/contracts";
import type { ProjectColorName } from "@shared/project-colors";

import type { SidebarThreadStatus, SidebarThreadView } from "../../../utils/sidebarModel";
import type { ActivityRowContext } from "../../sidebar/ActivityThreadRow";

export const VIGNETTE_NOW = Date.now();
export const SIDEBAR_INSET = 8;
export const GROUP_HEADING_PITCH = 32;
export const SIDEBAR_ROW_PITCH = 58;

const nothing = (): void => undefined;

export function vignetteProject(name: string, color: ProjectColorName): Project {
  return {
    id: `whats-new:${name}`,
    name,
    path: `/${name}`,
    repositoryRoot: null,
    preferences: { color: { kind: "palette", name: color } },
  } as Project;
}

export function vignetteChat(
  title: string,
  project: Project,
  status: SidebarThreadStatus,
  minutesAgo: number,
): SidebarThreadView {
  const updatedAt = new Date(VIGNETTE_NOW - minutesAgo * 60_000).toISOString();
  const conversation = {
    id: `whats-new:${title}`,
    projectId: project.id,
    title,
    status: status === "working" ? "running" : "idle",
    branch: null,
    worktreePath: null,
    archivedAt: null,
    settledAt: null,
    updatedAt,
  } as Conversation;
  return {
    conversation,
    run: status === "working" ? { status: "running", startedAt: updatedAt } as WorkspaceRun : null,
    status,
    needsAttention: status === "approval" || status === "input",
    unread: false,
    hidden: false,
    settled: false,
  };
}

export function vignetteRowContext(
  chats: readonly SidebarThreadView[],
  projects: readonly Project[],
): ActivityRowContext {
  return {
    view: "workspace",
    highlightedConversationId: null,
    activeConversationId: null,
    conversations: chats.map(({ conversation }) => conversation),
    threadViewsById: new Map(chats.map((chat) => [chat.conversation.id, chat])),
    projectById: new Map(projects.map((project) => [project.id, project])),
    providerLabel: () => "",
    showProvider: false,
    detachedConversationIds: new Set(),
    splitConversationIds: new Set(),
    runs: [],
    topLevelWatchers: new Map(),
    runningSubagents: new Map(),
    snoozeNow: VIGNETTE_NOW,
    conversationMenu: null,
    renaming: null,
    preview: { conversationId: null, enter: nothing, leave: nothing, close: nothing } as unknown as ActivityRowContext["preview"],
    renameForm: () => null,
    conversationActions: () => null,
    setMenuTrigger: nothing,
    openMenu: nothing,
    activate: nothing,
    settle: nothing,
    reopen: nothing,
    listDrag: false,
  };
}
