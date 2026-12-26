import type {
  AgentActivity,
  AgentApprovalRequest,
  SubagentModelSource,
  SubagentTaskEffort,
  SubagentTaskKind,
  SubagentTaskStep,
  SubagentTraceStatus,
} from "./agent";
import type { AgentGoal } from "./agent-workflows";
import type {
  AccessMode,
  InteractionMode,
  ProjectStatus,
  ProviderAuthState,
  ProviderInstallState,
  ProviderMetadataFreshness,
  ProviderMetadataProvenance,
} from "./app";
import type { RuntimeEventScope, RuntimeMutationEvent } from "./events";
import type {
  ProviderMaintenanceFreshness,
  ProviderMaintenanceInstallMethod,
  ProviderMaintenanceOperationStatus,
  ProviderMaintenanceUpdateAvailability,
  ProviderMaintenanceVersionStatus,
} from "../provider-maintenance";
import {
  continuationIdentityMatchesRoute,
  providerIdForHarness,
  providerNativeBackendProfile,
  type ContinuationIdentity,
  type ModelSelection,
} from "../model-routing";
import {
  MAX_PROMPT_PRESETS,
  MAX_PROMPT_PRESETS_SERIALIZED_BYTES,
  promptPresetSchema,
  promptPresetsSerializedBytes,
  type PromptPreset,
} from "../prompt-presets";
import {
  MAX_TODOS,
  MAX_TODOS_SERIALIZED_BYTES,
  todoSchema,
  todosSerializedBytes,
} from "../todos";
import { customAgentSchema, MAX_CUSTOM_AGENTS } from "../custom-agents";
import { projectProfileCollectionCoherent } from "../project-profiles";
import {
  MAX_LIBRARY_SERIALIZED_BYTES,
  libraryCategoryNameKey,
  librarySerializedBytes,
  librarySnapshotSchema,
} from "../library";
import { watcherLinkCollectionCoherent } from "./watcher-schema";

function exhaustiveOptions<T extends string>(
  options: Record<T, true>,
): readonly T[] {
  return Object.keys(options) as T[];
}

export const SERVER_EVENT_OPTIONS = Object.freeze({
  accessModes: exhaustiveOptions<AccessMode>({
    supervised: true, "auto-edit": true, full: true,
  }),
  interactionModes: exhaustiveOptions<InteractionMode>({ build: true, plan: true }),
  projectStatuses: exhaustiveOptions<ProjectStatus>({
    ready: true, working: true, attention: true,
  }),
  providerInstallStates: exhaustiveOptions<ProviderInstallState>({
    checking: true, installed: true, "not-installed": true,
    unresponsive: true, "recovery-required": true, error: true,
  }),
  providerAuthStates: exhaustiveOptions<ProviderAuthState>({
    checking: true, authenticated: true, unauthenticated: true,
    configured: true, unknown: true, error: true,
  }),
  providerMetadataFreshness: exhaustiveOptions<ProviderMetadataFreshness>({
    unavailable: true, fresh: true, stale: true,
  }),
  providerMetadataProvenance: exhaustiveOptions<ProviderMetadataProvenance>({
    provider: true, session: true, "persistent-cache": true,
  }),
  activityKinds: exhaustiveOptions<AgentActivity["kind"]>({
    status: true, tool: true, command: true, file: true,
    reasoning: true, error: true,
  }),
  activityStatuses: exhaustiveOptions<AgentActivity["status"]>({
    running: true, completed: true, failed: true,
  }),
  subagentStatuses: exhaustiveOptions<SubagentTraceStatus>({
    queued: true, spawned: true, running: true, waiting: true,
    completed: true, failed: true, cancelled: true, interrupted: true,
    unknown: true, lost: true,
  }),
  subagentTaskKinds: exhaustiveOptions<SubagentTaskKind>({
    agent: true, workflow: true, shell: true, monitor: true, remote: true, mcp: true,
  }),
  subagentTaskEfforts: exhaustiveOptions<SubagentTaskEffort>({
    low: true, medium: true, high: true, xhigh: true, max: true,
  }),
  subagentModelSources: exhaustiveOptions<SubagentModelSource>({
    observed: true, requested: true,
  }),
  subagentStepStatuses: exhaustiveOptions<SubagentTaskStep["status"]>({
    running: true, completed: true, failed: true,
  }),
  approvalKinds: exhaustiveOptions<AgentApprovalRequest["kind"]>({
    command: true, "file-change": true, permissions: true,
  }),
  approvalNetworkProtocols: exhaustiveOptions<
    NonNullable<AgentApprovalRequest["networkScope"]>["protocol"]
  >({ http: true, https: true, socks5Tcp: true, socks5Udp: true }),
  approvalPermissionAccess: exhaustiveOptions<
    AgentApprovalRequest["permissionRoots"][number]["access"]
  >({ read: true, write: true }),
  goalSources: exhaustiveOptions<AgentGoal["source"]>({
    "codex-native": true, "inertia-local": true,
  }),
  maintenanceVersionStatuses: exhaustiveOptions<ProviderMaintenanceVersionStatus>({
    checking: true, current: true, "update-available": true,
    unknown: true, "not-installed": true,
  }),
  maintenanceFreshness: exhaustiveOptions<ProviderMaintenanceFreshness>({
    fresh: true, stale: true, unavailable: true,
  }),
  maintenanceInstallMethods: exhaustiveOptions<ProviderMaintenanceInstallMethod>({
    "provider-managed": true, "npm-global": true, "pnpm-global": true,
    "bun-global": true, "yarn-global": true, volta: true, "uv-tool": true,
    homebrew: true,
    snap: true, "version-manager": true, "system-package": true,
    manual: true, unknown: true,
  }),
  maintenanceUpdateAvailability:
    exhaustiveOptions<ProviderMaintenanceUpdateAvailability>({
      available: true, "instructions-only": true, unavailable: true,
    }),
  maintenanceOperationStatuses:
    exhaustiveOptions<ProviderMaintenanceOperationStatus>({
      queued: true, running: true, succeeded: true, unchanged: true,
      failed: true, cancelled: true,
    }),
});

type IdentityRecord = Record<string, unknown>;

export function syncCursor(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as IdentityRecord;
  return typeof candidate.runtimeGeneration === "string" && candidate.runtimeGeneration.length > 0
    && Number.isSafeInteger(candidate.latestSequence) && (candidate.latestSequence as number) >= 0;
}

function uniqueIdentity(entries: IdentityRecord[], key = "id"): boolean {
  return new Set(entries.map((entry) => entry[key])).size === entries.length;
}

function promptPresetCollectionCoherent(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_PROMPT_PRESETS) return false;
  const parsed = value.map((entry) => promptPresetSchema.safeParse(entry));
  if (parsed.some((result) => !result.success)) return false;
  const presets = parsed.flatMap((result) => result.success
    ? [result.data]
    : []);
  return new Set(presets.map(({ id }) => id)).size === presets.length
    && new Set(presets.map(({ position }) => position)).size === presets.length
    && presets.every(({ position }, index) => position === index)
    && promptPresetsSerializedBytes(presets as PromptPreset[])
      <= MAX_PROMPT_PRESETS_SERIALIZED_BYTES;
}

export function todoCollectionCoherent(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_TODOS) return false;
  const parsed = value.map((entry) => todoSchema.safeParse(entry));
  if (parsed.some((result) => !result.success)) return false;
  const todos = parsed.flatMap((result) => result.success
    ? [result.data]
    : []);
  return new Set(todos.map(({ id }) => id)).size === todos.length
    && todosSerializedBytes(todos) <= MAX_TODOS_SERIALIZED_BYTES;
}

export function customAgentCollectionCoherent(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_CUSTOM_AGENTS) return false;
  const parsed = value.map((entry) => customAgentSchema.safeParse(entry));
  if (parsed.some((result) => !result.success)) return false;
  const agents = parsed.flatMap((result) => result.success
    ? [result.data]
    : []);
  return new Set(agents.map(({ id }) => id)).size === agents.length
    && new Set(agents.map(({ handle }) => handle)).size === agents.length
    && agents.every(({ position }, index) =>
      index === 0 || position > (agents[index - 1]?.position ?? -1));
}

export function libraryCoherent(
  value: unknown,
  conversationProjects?: ReadonlyMap<unknown, unknown>,
): boolean {
  if (value === undefined) return true;
  const parsed = librarySnapshotSchema.safeParse(value);
  if (!parsed.success) return false;
  const { categories, savedAnswers } = parsed.data;
  const categoryIds = new Set(categories.map(({ id }) => id));
  return categoryIds.size === categories.length
    && new Set(categories.map(({ name }) => libraryCategoryNameKey(name))).size === categories.length
    && new Set(savedAnswers.map(({ id }) => id)).size === savedAnswers.length
    && new Set(savedAnswers.map(({ messageId }) => messageId)).size === savedAnswers.length
    && savedAnswers.every((answer) =>
      (answer.categoryId === null || categoryIds.has(answer.categoryId))
      && (conversationProjects === undefined
        || conversationProjects.get(answer.conversationId) === answer.projectId))
    && librarySerializedBytes(value) <= MAX_LIBRARY_SERIALIZED_BYTES;
}

const CONVERSATION_DETAIL_SCOPED_COLLECTIONS = [
  "agentTurns", "turnGitArtifacts", "messages", "activities", "subagents",
  "reasonings", "usage", "plans", "goals", "checkpoints", "reviewSummaries",
  "reviewStates", "reviewNotes",
] as const;

const CONVERSATION_DETAIL_ID_COLLECTIONS = [
  "agentTurns", "turnGitArtifacts", "messages", "activities", "subagents",
  "reasonings", "checkpoints", "reviewNotes",
] as const;

const CONVERSATION_DETAIL_TURN_RUN_COLLECTIONS = [
  "activities", "subagents", "reasonings",
] as const;

export function conversationDetailCollectionsCoherent(
  value: IdentityRecord,
  conversationId: string,
): boolean {
  const turns = value.agentTurns as IdentityRecord[];
  const artifacts = value.turnGitArtifacts as IdentityRecord[];
  const subagents = value.subagents as IdentityRecord[];
  const usage = value.usage as IdentityRecord[];
  const plans = value.plans as IdentityRecord[];
  const goals = value.goals as IdentityRecord[];
  const reviewSummaries = value.reviewSummaries as IdentityRecord[];
  const reviewStates = value.reviewStates as IdentityRecord[];
  const messagesById = new Map((value.messages as IdentityRecord[])
    .map((message) => [message.id, message]));
  const checkpointsById = new Map((value.checkpoints as IdentityRecord[])
    .map((checkpoint) => [checkpoint.id, checkpoint]));
  const turnsById = new Map(turns.map((turn) => [turn.id, turn]));
  const omittedTurnIds = (value.history as { omittedTurnIds?: unknown } | undefined)?.omittedTurnIds ?? [];
  const omitted = new Set(Array.isArray(omittedTurnIds) ? omittedTurnIds : [null]);
  const providerIdentityUnique = (key: "providerTaskId" | "providerAgentId") => {
    const identified = subagents.filter((trace) => trace[key] !== null);
    return new Set(identified.map((trace) => JSON.stringify([
      trace.runId, trace.providerId, trace[key],
    ]))).size === identified.length;
  };
  const reviewStateKeys = reviewStates.map((state) => JSON.stringify([
    state.repositoryPath ?? ".", state.scope, state.path, state.hunkId ?? "",
  ]));
  return [...omitted].every((id) => turnsById.has(id as string))
    && CONVERSATION_DETAIL_SCOPED_COLLECTIONS.every((key) =>
    (value[key] as IdentityRecord[]).every((entry) =>
      entry.conversationId === conversationId))
    && CONVERSATION_DETAIL_ID_COLLECTIONS.every((key) =>
      uniqueIdentity(value[key] as IdentityRecord[]))
    && uniqueIdentity(turns, "runId")
    && usage.length <= 1
    && uniqueIdentity(plans, "runId")
    && uniqueIdentity(goals, "source")
    && reviewSummaries.length <= 1
    && new Set(reviewStateKeys).size === reviewStateKeys.length
    && providerIdentityUnique("providerTaskId")
    && providerIdentityUnique("providerAgentId")
    && CONVERSATION_DETAIL_TURN_RUN_COLLECTIONS.every((key) =>
      (value[key] as IdentityRecord[]).every((entry) => entry.turnId === null
        || turnsById.get(entry.turnId)?.runId === entry.runId))
    && plans.every((plan) => plan.turnId === null || (turnsById.has(plan.turnId)
      ? turnsById.get(plan.turnId)?.runId === plan.runId
      : !turns.some((turn) => turn.runId === plan.runId)))
    && turns.every((turn) => {
      const userMessage = messagesById.get(turn.userMessageId);
      const terminalMessage = turn.terminalAssistantMessageId === null
        ? null : messagesById.get(turn.terminalAssistantMessageId);
      const checkpoint = turn.checkpointId === null
        ? null : checkpointsById.get(turn.checkpointId);
      return userMessage?.role === "user" && userMessage.turnId === turn.id
        && (omitted.has(turn.id) || ((terminalMessage === null
          || (terminalMessage?.role === "assistant" && terminalMessage.turnId === turn.id))
        && (checkpoint === null || checkpoint?.turnId === turn.id)));
    })
    && uniqueIdentity(artifacts, "turnId")
    && artifacts.every((artifact) =>
      turnsById.get(artifact.turnId)?.runId === artifact.runId);
}

export function snapshotIdentityCollectionsCoherent(value: IdentityRecord): boolean {
  const projects = value.projects as IdentityRecord[];
  const conversations = value.conversations as IdentityRecord[];
  const runs = value.runs as IdentityRecord[];
  const providers = value.providers as IdentityRecord[];
  const operations = (value.maintenanceOperations ?? []) as IdentityRecord[];
  const profiles = (value.backendProfiles ?? []) as IdentityRecord[];
  const defaults = (value.backendDefaults ?? []) as IdentityRecord[];
  const projectIds = new Set(projects.map((project) => project.id));
  const archivedRefs = (value.archivedConversationRefs ?? []) as IdentityRecord[];
  const archivedChildren = (value.archivedDelegatedChildren ?? []) as IdentityRecord[];
  const conversationProjects = new Map([...archivedChildren, ...archivedRefs, ...conversations].map((conversation) => [
    conversation.id, conversation.projectId,
  ]));
  const topLevelProjects = new Map([...archivedRefs, ...conversations].map((conversation) => [
    conversation.id, conversation.projectId,
  ]));
  const defaultKeys = defaults.map((entry) => `${String(entry.scope)}:${String(entry.projectId)}`);
  return uniqueIdentity(projects)
    && uniqueIdentity(conversations)
    && uniqueIdentity(archivedRefs)
    && topLevelProjects.size === conversations.length + archivedRefs.length
    && archivedRefs.every((ref) => projectIds.has(ref.projectId))
    && uniqueIdentity(archivedChildren)
    && archivedChildren.every((child) => projectIds.has(child.projectId) && !topLevelProjects.has(child.id))
    && uniqueIdentity(runs)
    && uniqueIdentity(providers)
    && uniqueIdentity(operations)
    && uniqueIdentity(profiles)
    && new Set(defaultKeys).size === defaultKeys.length
    && conversations.every((conversation) => projectIds.has(conversation.projectId))
    && runs.every((run) => projectIds.has(run.projectId)
      && (run.conversationId === null
        || conversationProjects.get(run.conversationId) === run.projectId))
    && defaults.every((entry) => entry.scope !== "project" || projectIds.has(entry.projectId))
    && (value.activeProjectId === null || projectIds.has(value.activeProjectId))
    && (value.activeConversationId === null
      || topLevelProjects.get(value.activeConversationId) === value.activeProjectId)
    && promptPresetCollectionCoherent(value.promptPresets)
    && todoCollectionCoherent(value.todos)
    && customAgentCollectionCoherent(value.customAgents)
    && projectProfileCollectionCoherent(value.projectProfiles, projectIds)
    && libraryCoherent(value.library, conversationProjects)
    && watcherLinkCollectionCoherent(value.watchers, conversationProjects, projectIds);
}

export function pullRequestCapabilityStateCoherent(
  value: IdentityRecord,
  isRepository: boolean,
  hasRemote: boolean,
  branch: string | null,
): boolean {
  const remoteName = value.remoteName as string | null;
  const reason = value.unavailableReason as string | null;
  if (value.available) {
    return remoteName !== null && remoteName.length > 0
      && value.forge !== null && reason === null && hasRemote
      && branch !== null && branch.length > 0;
  }
  if (value.forge !== null || reason === null) return false;
  const reasonHasSelectedRemote = !["no-branch", "no-remotes", "ambiguous-remote"].includes(reason);
  if ((remoteName !== null && remoteName.length === 0)
    || (remoteName !== null) !== reasonHasSelectedRemote) return false;
  if (reason === "no-branch") return branch === null;
  if (reason === "no-remotes" && !isRepository) return branch === null && !hasRemote;
  return branch !== null && branch.length > 0 && hasRemote === (reason !== "no-remotes");
}

export function modelRouteIdentityCoherent(
  value: IdentityRecord,
  allowPendingPerformanceMode = false,
): boolean {
  const selection = value.modelSelection as ModelSelection;
  const projectedProvider = providerIdForHarness(selection.harnessId);
  if (projectedProvider !== null && projectedProvider !== value.providerId) return false;
  if (value.harnessId !== undefined && value.harnessId !== selection.harnessId) return false;
  if (value.backendProfileId !== undefined
    && value.backendProfileId !== selection.backendProfileId) return false;
  const identity = value.continuationIdentity as IdentityRecord | null | undefined;
  const fastMode = selection.providerOptions.fastMode;
  const expectedFastMode = projectedProvider === "codex"
    && selection.harnessId === "codex-app-server"
    && selection.backendProfileId === providerNativeBackendProfile("codex").id
    ? "priority"
    : projectedProvider === "claude"
      && selection.harnessId === "claude-agent-sdk"
      && selection.backendProfileId === providerNativeBackendProfile("claude").id
      ? "fast"
      : null;
  if (fastMode !== undefined && fastMode !== expectedFastMode) return false;
  const performanceModeIdentity = fastMode === expectedFastMode
    && expectedFastMode !== null
    ? `fast:${expectedFastMode}`
    : null;
  const persistedPerformanceMode = identity?.performanceModeIdentity ?? null;
  if (
    persistedPerformanceMode !== null
    && persistedPerformanceMode !== (expectedFastMode === null
      ? null
      : `fast:${expectedFastMode}`)
  ) return false;
  if (identity != null && !(continuationIdentityMatchesRoute(identity as unknown as ContinuationIdentity, selection)
      && (allowPendingPerformanceMode
        || (identity.performanceModeIdentity ?? null) === performanceModeIdentity))) return false;
  if (value.model !== undefined
    && value.model !== selection.modelId
    && !(selection.modelId === "provider-default" && value.model === "")) return false;
  if (value.modelAlias !== undefined && value.modelAlias !== selection.alias) return false;
  if (value.reasoningEffort !== undefined
    && value.reasoningEffort !== (selection.reasoningEffort ?? "")) return false;
  return value.configurationRevision === undefined
    || value.configurationRevision === selection.backendConfigurationRevision;
}

function mutationConversationId(event: RuntimeMutationEvent): string | null {
  switch (event.type) {
    case "snapshot.updated":
    case "conversation.shell.updated":
    case "todos.updated":
    case "scheduled-tasks.changed":
    case "library.updated":
    case "workspace.git.invalidated":
    case "provider.maintenance.updated":
    case "provider.maintenance.operation":
    case "watcher.link.updated":
    case "watcher.link.removed":
    case "watcher.live":
      return null;
    case "conversation.detail.invalidated":
    case "conversation.queue.changed":
    case "agent.started":
    case "agent.text":
    case "agent.text.replaced":
    case "agent.reasoning":
    case "agent.approval.resolved":
    case "agent.input.resolved":
    case "agent.goal.cleared":
    case "agent.completed":
    case "agent.failed":
      return event.conversationId;
    case "conversation.message.persisted":
    case "agent.commentary.persisted":
      return event.message.conversationId;
    case "agent.usage":
      return event.usage.conversationId;
    case "agent.activity":
      return event.activity.conversationId;
    case "agent.subagent.updated":
      return event.trace.conversationId;
    case "agent.approval.requested":
    case "agent.input.requested":
      return event.request.conversationId;
    case "agent.plan.updated":
      return event.plan.conversationId;
    case "agent.goal.updated":
      return event.goal.conversationId;
  }
}

export function runtimeEventScopeMatches(
  scope: unknown,
  event: RuntimeMutationEvent,
): scope is RuntimeEventScope {
  if (typeof scope !== "object" || scope === null || Array.isArray(scope)) {
    return false;
  }
  const candidate = scope as Record<string, unknown>;
  const conversationId = mutationConversationId(event);
  return conversationId === null
    ? candidate.kind === "shell"
    : candidate.kind === "conversation-detail"
      && candidate.conversationId === conversationId;
}

export const unknownEventType = (_type: never): false => false;

export function uniqueRecordField(values: unknown[], key: string): boolean {
  return new Set(values.map((value) => (value as Record<string, unknown>)[key])).size === values.length;
}
