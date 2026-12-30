import type { AgentApprovalRequest, AgentInputRequest, Conversation, Project, WorkspaceRun } from "@shared/contracts";
import type { ProjectColorName } from "@shared/project-colors";

import type { SidebarThreadStatus, SidebarThreadView } from "../../../utils/sidebarModel";
import type { PendingInteractionSource } from "../../../utils/pendingInteractionStore";
import type { ActivityRowContext } from "../../sidebar/ActivityThreadRow";

export const VIGNETTE_NOW = Date.now();
export const SIDEBAR_INSET = 8;

export type VignetteAsk = readonly [chat: SidebarThreadView, text: string];

const nothing = (): void => undefined;
const NO_ROW_ACTIONS: ActivityRowContext["actions"] = {
  activate: nothing,
  closePreview: nothing,
  enterPreview: nothing,
  leavePreview: nothing,
  openMenu: nothing,
  reopen: nothing,
  setMenuTrigger: nothing,
  settle: nothing,
  startDrag: nothing,
};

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
  providerId: Conversation["providerId"] = "codex",
): SidebarThreadView {
  const updatedAt = new Date(VIGNETTE_NOW - minutesAgo * 60_000).toISOString();
  const conversation = {
    id: `whats-new:${title}`,
    projectId: project.id,
    title,
    providerId,
    status: status === "working" ? "running" : "idle",
    branch: null,
    worktreePath: null,
    archivedAt: null,
    settledAt: null,
    createdAt: updatedAt,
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

function vignetteWaiting(asks: readonly VignetteAsk[]): PendingInteractionSource {
  const approvals = asks
    .filter(([chat]) => chat.status === "approval")
    .map(([chat, command]) => ({ conversationId: chat.conversation.id, command }) as AgentApprovalRequest);
  const inputs = asks
    .filter(([chat]) => chat.status === "input")
    .map(([chat, question]) => ({ conversationId: chat.conversation.id, questions: [{ question }] }) as AgentInputRequest);
  return { subscribe: () => nothing, approvals: () => approvals, inputs: () => inputs, secrets: () => [] };
}

export function vignetteRowContext(
  chats: readonly SidebarThreadView[],
  projects: readonly Project[],
  asks: readonly VignetteAsk[] = [],
): ActivityRowContext {
  return {
    view: "workspace",
    highlightedConversationId: null,
    activeConversationId: null,
    conversations: chats.map(({ conversation }) => conversation),
    threadViewsById: new Map(chats.map((chat) => [chat.conversation.id, chat])),
    projectById: new Map(projects.map((project) => [project.id, project])),
    providerLabel: () => "",
    lookalikes: new Set(),
    delegatedRequests: new Map(),
    waiting: vignetteWaiting(asks),
    detachedConversationIds: new Set(),
    splitConversationIds: new Set(),
    runs: [],
    topLevelWatchers: new Map(),
    runningSubagents: new Map(),
    snoozeNow: VIGNETTE_NOW,
    conversationMenu: null,
    renaming: null,
    preview: {},
    renameForm: () => null,
    conversationActions: () => null,
    actions: NO_ROW_ACTIONS,
    listDrag: () => false,
    selectable: false,
    selectedIds: new Set(),
  };
}
