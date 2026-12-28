import type {
  AgentInputRequest,
  AppSettings,
  AppSnapshot,
  RuntimeSequencedFrame,
} from "../../shared/contracts";
import { defaultSettings } from "../../shared/contracts/app";
import type { LibrarySnapshot } from "../../shared/library";
import type { WatcherLinkView } from "../../shared/watcher";
import type { RuntimeDetailSubscription } from "../runtime-sequencing";
import { projectRuntimeFrame, runtimeCursorFrame } from "../runtime-sequencing";
import type { RuntimeClientAuthority } from "./runtime-client-authority";

function projectedSettings(settings: AppSettings): AppSettings {
  return {
    ...defaultSettings,
    ...settings,
    codexBinaryPath: defaultSettings.codexBinaryPath,
    discordReleaseRepositoryUrl: defaultSettings.discordReleaseRepositoryUrl,
    completionSound: defaultSettings.completionSound,
  };
}

function watcherLinkTouches(
  link: Pick<WatcherLinkView, "watcherConversationId" | "watchedConversationId">,
  conversationId: string,
): boolean {
  return link.watcherConversationId === conversationId
    || link.watchedConversationId === conversationId;
}

function projectDetachedLibrary(
  library: LibrarySnapshot,
  conversationId: string,
): LibrarySnapshot {
  return {
    categories: library.categories,
    savedAnswers: library.savedAnswers.filter((answer) => answer.conversationId === conversationId),
  };
}

export interface DetachedChatRecordLookup {
  conversation(conversationId: string): AppSnapshot["conversations"][number] | null;
  project(projectId: string): AppSnapshot["projects"][number] | null;
}

function lookedUp<T>(read: () => T | null | undefined): T | null {
  try {
    return read() ?? null;
  } catch {
    return null;
  }
}

export type DetachedWatcherLinkLookup = (
  linkId: string,
) => Pick<WatcherLinkView, "watcherConversationId" | "watchedConversationId"> | null;

/** Removes a foreign conversation identity from host-owned input prompts. */
export function projectDetachedChatInputRequest(
  request: AgentInputRequest,
  conversationId: string,
): AgentInputRequest {
  const contextRequest = request.conversationContextRequest;
  if (
    !contextRequest?.requestedSourceConversationId
    || contextRequest.requestedSourceConversationId === conversationId
    || detachedContextRequestShareable(contextRequest)
  ) {
    return request;
  }
  const { requestedSource: _requestedSource, ...unnamed } = contextRequest;
  return {
    ...request,
    conversationContextRequest: {
      ...unnamed,
      requestedSourceConversationId: null,
    },
  };
}

export function detachedContextRequestShareable(
  contextRequest: NonNullable<AgentInputRequest["conversationContextRequest"]>,
): boolean {
  return contextRequest.requestedSourceConversationId !== null
    && contextRequest.requestedSource?.conversationId
      === contextRequest.requestedSourceConversationId;
}

/**
 * Projects the renderer-safe shell again at the detached-window boundary.
 * Provider/model catalog data remains available for the chat composer, while
 * unrelated workspace identities and global mutation surfaces are removed.
 */
type DetachedShell = AppSnapshot["conversations"][number];
type DetachedLatestTurn = NonNullable<DetachedShell["latestTurn"]>;

function detachedChildTurn(conversationId: string, turn: DetachedLatestTurn): DetachedLatestTurn {
  const placeholder = `detached-child-${conversationId}`;
  return {
    id: placeholder,
    runId: placeholder,
    status: turn.status,
    providerId: turn.providerId,
    harnessId: turn.harnessId,
    backendProfileId: turn.backendProfileId,
    modelSelection: { ...turn.modelSelection, providerOptions: {} },
    continuationIdentity: {
      harnessId: turn.continuationIdentity.harnessId,
      backendProfileId: turn.continuationIdentity.backendProfileId,
      backendConfigurationRevision: turn.continuationIdentity.backendConfigurationRevision,
      modelIdentity: null,
      endpointIdentity: null,
    },
    model: turn.model,
    reasoningEffort: turn.reasoningEffort,
    requestedAt: turn.requestedAt,
    startedAt: turn.startedAt,
    completedAt: turn.completedAt,
    terminalReason: null,
    updatedAt: turn.updatedAt,
  };
}

function detachedChildShell(conversation: DetachedShell): DetachedShell {
  const { pullRequestFollow: _follow, worktreeSetup: _setup, ...child } = conversation;
  return {
    ...child,
    providerSessionId: null,
    continuationIdentity: null,
    worktreePath: null,
    latestTurn: conversation.latestTurn ? detachedChildTurn(conversation.id, conversation.latestTurn) : null,
  };
}

function detachedRuns(runs: AppSnapshot["runs"], conversationId: string, shell: DetachedShell | null) {
  const owned = runs.filter((run) => run.conversationId === conversationId);
  if (!shell?.worktreeSetup) return owned;
  return owned.map((run) => run.kind === "source-control" && run.canStop ? { ...run, canStop: false } : run);
}

function detachedProject({ worktreeSetup: _approval, ...project }: AppSnapshot["projects"][number]) {
  return project;
}

function delegatedChildOf(conversation: DetachedShell, parentConversationId: string): boolean {
  return conversation.id !== parentConversationId
    && conversation.delegatedFrom?.parentConversationId === parentConversationId;
}

export function projectDetachedChatSnapshot(
  snapshot: AppSnapshot,
  conversationId: string,
  records?: DetachedChatRecordLookup,
): AppSnapshot {
  const candidate = snapshot.conversations.find(({ id }) => id === conversationId)
    ?? (records ? lookedUp(() => records.conversation(conversationId)) : null);
  const conversation = candidate?.id === conversationId ? candidate : null;
  const projectCandidate = conversation
    ? snapshot.projects.find(({ id }) => id === conversation.projectId)
      ?? (records ? lookedUp(() => records.project(conversation.projectId)) : null)
    : null;
  const project = projectCandidate?.id === conversation?.projectId ? projectCandidate : null;

  return {
    projects: project ? [detachedProject(project)] : [],
    conversations: conversation
      ? [conversation, ...snapshot.conversations
        .filter((candidate) => delegatedChildOf(candidate, conversationId) && candidate.projectId === conversation.projectId)
        .map(detachedChildShell)]
      : [],
    ...(conversation && snapshot.archivedDelegatedChildren ? {
      archivedDelegatedChildren: snapshot.archivedDelegatedChildren.filter((child) =>
        child.delegatedFrom.parentConversationId === conversationId && child.projectId === conversation.projectId),
    } : {}),
    runs: detachedRuns(snapshot.runs, conversationId, conversation),
    providers: snapshot.providers.map(({ maintenance: _maintenance, ...provider }) =>
      provider),
    maintenanceOperations: [],
    backendProfiles: snapshot.backendProfiles ?? [],
    backendDefaults: [],
    settings: projectedSettings(snapshot.settings),
    promptPresets: snapshot.promptPresets ?? [],
    customAgents: snapshot.customAgents ?? [],
    todos: [],
    ...(snapshot.library ? { library: projectDetachedLibrary(snapshot.library, conversationId) } : {}),
    ...(snapshot.watchers ? {
      watchers: snapshot.watchers.filter((link) => watcherLinkTouches(link, conversationId)),
    } : {}),
    activeProjectId: project?.id ?? null,
    activeConversationId: conversation?.id ?? null,
    ...(snapshot.sync ? { sync: snapshot.sync } : {}),
  };
}

export function projectRuntimeFrameForAuthority(
  frame: Extract<RuntimeSequencedFrame, { type: "runtime.event" }>,
  subscription: RuntimeDetailSubscription,
  authority: RuntimeClientAuthority,
  watcherLink?: DetachedWatcherLinkLookup,
  records?: DetachedChatRecordLookup,
): RuntimeSequencedFrame {
  if (authority.kind === "main") {
    return projectRuntimeFrame(frame, subscription);
  }

  if (
    frame.scope.kind === "conversation-detail"
    && frame.scope.conversationId !== authority.conversationId
  ) {
    return runtimeCursorFrame(frame);
  }

  switch (frame.event.type) {
    case "snapshot.updated":
      return {
        ...frame,
        event: {
          type: "snapshot.updated",
          snapshot: projectDetachedChatSnapshot(
            frame.event.snapshot,
            authority.conversationId,
            records,
          ),
        },
      };
    case "conversation.shell.updated":
      if (delegatedChildOf(frame.event.conversation, authority.conversationId)) {
        const parent = records ? lookedUp(() => records.conversation(authority.conversationId)) : null;
        return parent?.id === authority.conversationId && parent.projectId === frame.event.conversation.projectId
          ? { ...frame, event: { ...frame.event, conversation: detachedChildShell(frame.event.conversation), runs: [] } }
          : runtimeCursorFrame(frame);
      }
      return frame.event.conversation.id === authority.conversationId
        ? {
            ...frame,
            event: {
              ...frame.event,
              runs: detachedRuns(frame.event.runs, authority.conversationId, frame.event.conversation),
            },
          }
        : runtimeCursorFrame(frame);
    case "agent.input.requested": {
      const request = projectDetachedChatInputRequest(
        frame.event.request,
        authority.conversationId,
      );
      return request === frame.event.request
        ? frame
        : {
            ...frame,
            event: { ...frame.event, request },
          };
    }
    case "watcher.link.updated":
      return watcherLinkTouches(frame.event.link, authority.conversationId)
        ? frame
        : runtimeCursorFrame(frame);
    case "watcher.link.removed":
    case "watcher.live": {
      const named = frame.event.type === "watcher.link.removed" && frame.event.watcherConversationId !== undefined
        ? { watcherConversationId: frame.event.watcherConversationId, watchedConversationId: frame.event.watchedConversationId ?? null }
        : null;
      const link = named ?? watcherLink?.(frame.event.linkId) ?? null;
      return link
        && (frame.event.type !== "watcher.live" || link.watcherConversationId === frame.event.watcherConversationId)
        && watcherLinkTouches(link, authority.conversationId)
        ? frame
        : runtimeCursorFrame(frame);
    }
    case "workspace.git.invalidated":
      return frame.event.conversationId === authority.conversationId
        ? frame
        : runtimeCursorFrame(frame);
    case "library.updated":
      return {
        ...frame,
        event: {
          type: "library.updated",
          library: projectDetachedLibrary(frame.event.library, authority.conversationId),
        },
      };
    case "todos.updated":
    case "provider.maintenance.updated":
    case "provider.maintenance.operation":
      return runtimeCursorFrame(frame);
    default:
      return frame;
  }
}
