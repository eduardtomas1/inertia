import type { z } from "zod";

import type {
  Conversation,
  ProviderInfo,
} from "../../shared/contracts";
import {
  providerIdForHarness,
  type ModelSelection,
} from "../../shared/model-routing";
import type { RuntimeStore } from "../database";
import { AGENT_THREAD_MAX_DEPTH } from "../persistence/agent-thread-management-repository";
import type { ProviderHostToolResult } from "../provider/contracts";
import type { ProviderTerminalResumeRegistry } from "../provider/terminal-resume";
import type { ProviderManager } from "../providers";
import type { BackendProfileController } from "./backends/backend-profile-controller";
import type {
  ConversationCreationService,
  InternalConversationCreateOptions,
} from "./conversation-creation-service";
import type { routeSchema } from "./agent-thread-schemas";
import { createSchema } from "./agent-thread-tool-definitions";
import { resolveRouteSelection } from "./agent-model-routes";
import type { TurnController } from "./turns/turn-controller";
import { recordQueuedManagedTurn } from "./managed-turn-ownership";
import type { DelegationTaskService } from "./delegation/task-service";
import {
  assertInteractionWithinParent,
  delegateCreateInput,
  delegateWake,
  type DelegateIsolationMode,
  type DelegateTaskInput,
} from "./delegation/task-tools";
import {
  agentSenderHiddenInstruction,
  assertAccessWithinParent,
} from "./managed-send-modes";
import {
  agentThreadJson,
  assertAgentThreadSource,
  type AgentThreadSource,
  type ApprovalDetail,
} from "./agent-thread-reads";

export { delegateCreateInput };

export const MAX_ACTIVE_CHILDREN = 3;

export interface AgentThreadCreateDependencies {
  store: RuntimeStore;
  providers: ProviderManager;
  backendProfileController: BackendProfileController;
  creation: ConversationCreationService;
  turns: TurnController;
  providerTerminalResumes: Pick<
    ProviderTerminalResumeRegistry,
    "acquire" | "isActive" | "release"
  >;
  delegation?: DelegationTaskService;
  providerInfo(): readonly ProviderInfo[];
  broadcastSnapshot(): void;
  now(): string;
}

export function activeManagedChildren(
  dependencies: Pick<AgentThreadCreateDependencies, "store" | "turns" | "providerTerminalResumes">,
  sourceConversationId: string,
): number {
  const active = new Set(dependencies.turns.activeConversationIds());
  for (const conversationId of dependencies.store.conversationIds()) {
    if (dependencies.providerTerminalResumes.isActive(conversationId)) {
      active.add(conversationId);
    }
  }
  return [...active].filter((conversationId) =>
    dependencies.store.agentThreadManagement
      .managedBy(sourceConversationId, conversationId) !== null).length;
}

export function resolveAgentThreadSelection(
  dependencies: Pick<AgentThreadCreateDependencies, "backendProfileController">,
  source: Conversation,
  input: z.infer<typeof routeSchema> | undefined,
): ModelSelection {
  return resolveRouteSelection(dependencies.backendProfileController, source, input);
}

export async function assertAgentThreadRouteReady(
  dependencies: Pick<AgentThreadCreateDependencies, "providers" | "backendProfileController" | "providerInfo">,
  selection: ModelSelection,
): Promise<void> {
  const route = dependencies.providers.resolveModelRoute(selection);
  const provider = dependencies.providerInfo().find(
    ({ id }) => id === route.providerId,
  );
  const readiness = await dependencies.backendProfileController
    .readiness(selection, provider);
  if (readiness && !readiness.ready) {
    throw new Error(readiness.message ?? "The selected backend is unavailable.");
  }
  if (!readiness && !provider?.canRun) {
    throw new Error(provider?.statusMessage ?? "The selected provider is unavailable.");
  }
}

interface ResolvedCreateWorkspace {
  workspaceKind: "project" | "reuse-current" | "isolated";
  useWorktree: boolean;
  branch?: string;
  worktreePath?: string;
  worktreeFrom?: { checkoutPath: string };
  permissionRootPath: string | null;
  detailLabel: string;
}

function parseCreateArgs(
  args: unknown,
): z.infer<typeof createSchema> & { isolation?: DelegateIsolationMode } {
  if (args !== null && typeof args === "object" && !Array.isArray(args) && "isolation" in args) {
    const { isolation, ...rest } = args as Record<string, unknown>;
    if (isolation !== undefined && isolation !== "shared" && isolation !== "worktree") {
      throw new Error("Invalid isolation mode.");
    }
    return {
      ...createSchema.parse(rest),
      ...(isolation !== undefined ? { isolation } : {}),
    };
  }
  return createSchema.parse(args);
}

function resolveCreateWorkspace(
  store: RuntimeStore,
  current: Conversation,
  input: z.infer<typeof createSchema> & { isolation?: DelegateIsolationMode },
  phase: "preflight" | "execute",
): ResolvedCreateWorkspace {
  const isScratch = store.project(current.projectId).workspaceKind === "scratch";
  if (input.isolation === "shared") {
    if (isScratch) {
      return {
        workspaceKind: "project",
        useWorktree: false,
        permissionRootPath: null,
        detailLabel: "shared",
      };
    }
    if (current.worktreePath) {
      return {
        workspaceKind: "reuse-current",
        useWorktree: false,
        worktreePath: current.worktreePath,
        permissionRootPath: store.conversationPath(current.id),
        detailLabel: "shared",
      };
    }
    return {
      workspaceKind: "project",
      useWorktree: false,
      permissionRootPath: store.projectPath(current.projectId),
      detailLabel: "shared",
    };
  }
  if (input.isolation === "worktree") {
    if (isScratch) {
      throw new Error(
        "An isolated worktree requires a Git project; chats without a project already get their own folder.",
      );
    }
    const checkoutPath = current.worktreePath
      ? store.conversationPath(current.id)
      : store.projectPath(current.projectId);
    return {
      workspaceKind: "isolated",
      useWorktree: true,
      worktreeFrom: { checkoutPath },
      permissionRootPath: store.projectPath(current.projectId),
      detailLabel: "worktree",
    };
  }
  const workspace = input.workspace ?? { kind: "project" as const };
  if (workspace.kind === "reuse-current" && isScratch) {
    throw new Error(
      phase === "preflight"
        ? "A chat without a project cannot share its folder with another chat."
        : "A chat without a project cannot reuse a branch or worktree.",
    );
  }
  if (workspace.kind === "reuse-current" && !current.worktreePath) {
    throw new Error("The parent chat does not own an attached worktree to reuse.");
  }
  if (
    workspace.kind === "reuse-current"
    && workspace.sourceBranch
    && workspace.sourceBranch !== current.branch
  ) {
    throw new Error("The requested branch no longer matches the parent chat.");
  }
  return {
    workspaceKind: workspace.kind,
    useWorktree: workspace.kind === "isolated",
    branch: workspace.sourceBranch,
    worktreePath: workspace.kind === "reuse-current"
      ? (current.worktreePath ?? undefined)
      : undefined,
    permissionRootPath: isScratch
      ? null
      : workspace.kind === "reuse-current"
        ? store.conversationPath(current.id)
        : store.projectPath(current.projectId),
    detailLabel: workspace.kind,
  };
}

export async function preflightCreateConversation(
  dependencies: Pick<
    AgentThreadCreateDependencies,
    "store" | "turns" | "providerTerminalResumes" | "providers" | "backendProfileController" | "providerInfo"
  >,
  current: Conversation,
  args: unknown,
): Promise<void> {
  const input = parseCreateArgs(args);
  const parent = dependencies.store.agentThreadManagement
    .managed(current.id);
  if ((parent?.depth ?? 0) + 1 > AGENT_THREAD_MAX_DEPTH) {
    throw new Error("Managed chats cannot create another chat at this depth.");
  }
  const activeChildren = activeManagedChildren(dependencies, current.id);
  if (activeChildren >= MAX_ACTIVE_CHILDREN) {
    throw new Error("This parent already has three managed chats running.");
  }
  assertAccessWithinParent(input.accessMode ?? current.accessMode, current.accessMode);
  resolveCreateWorkspace(dependencies.store, current, input, "preflight");
  await assertAgentThreadRouteReady(dependencies, resolveAgentThreadSelection(dependencies, current, input.route));
}

export function createConversationApprovalDetail(
  dependencies: Pick<AgentThreadCreateDependencies, "store" | "backendProfileController">,
  current: Conversation,
  args: unknown,
): ApprovalDetail {
  const input = parseCreateArgs(args);
  const selection = resolveAgentThreadSelection(dependencies, current, input.route);
  const detailLabel = input.isolation ?? (input.workspace?.kind ?? "project");
  const title = `Create and start “${input.title}”`;
  const detail = `${providerIdForHarness(selection.harnessId) ?? selection.harnessId} · ${selection.modelId} · ${input.interactionMode ?? current.interactionMode} · ${input.accessMode ?? current.accessMode} · ${detailLabel}`;
  if (dependencies.store.project(current.projectId).workspaceKind === "scratch") {
    return { title, detail: `${detail} · in its own new folder`, permissionRoots: [] };
  }
  const useCurrentPath = (input.isolation === "shared" && Boolean(current.worktreePath))
    || (!input.isolation && input.workspace?.kind === "reuse-current");
  const sourcePath = useCurrentPath
    ? dependencies.store.conversationPath(current.id)
    : dependencies.store.projectPath(current.projectId);
  return {
    title,
    detail,
    permissionRoots: [{ path: sourcePath, access: "write" }],
  };
}

function requireDelegation(dependencies: AgentThreadCreateDependencies): DelegationTaskService {
  if (!dependencies.delegation) throw new Error("Delegated tasks are unavailable in this runtime.");
  return dependencies.delegation;
}

export async function createManagedConversation(
  dependencies: AgentThreadCreateDependencies,
  source: AgentThreadSource,
  args: unknown,
  operationId: string,
  signal: AbortSignal,
  delegated?: DelegateTaskInput,
  sourceToolItemId?: string,
): Promise<ProviderHostToolResult> {
  const input = parseCreateArgs(args);
  const current = assertAgentThreadSource(dependencies.store, source);
  const parent = dependencies.store.agentThreadManagement.managed(current.id);
  if ((parent?.depth ?? 0) + 1 > AGENT_THREAD_MAX_DEPTH) {
    throw new Error("Managed chats cannot create another chat at this depth.");
  }
  const activeChildren = activeManagedChildren(dependencies, current.id);
  if (activeChildren >= MAX_ACTIVE_CHILDREN) {
    throw new Error("This parent already has three managed chats running.");
  }
  const selection = resolveAgentThreadSelection(dependencies, current, input.route);
  await assertAgentThreadRouteReady(dependencies, selection);
  const accessMode = input.accessMode ?? current.accessMode;
  assertAccessWithinParent(accessMode, current.accessMode);
  if (delegated) assertInteractionWithinParent(input.interactionMode ?? current.interactionMode, current.interactionMode);
  const resolved = resolveCreateWorkspace(dependencies.store, current, input, "execute");
  if (signal.aborted) throw new Error("The parent turn ended before chat creation.");
  dependencies.store.agentThreadManagement.transition(
    operationId,
    ["approved"],
    "creating",
    {},
    dependencies.now(),
  );
  const route = dependencies.providers.resolveModelRoute(selection);
  const interactionMode = input.interactionMode ?? current.interactionMode;
  const internalOptions: InternalConversationCreateOptions = {
    setupOrigin: {
      signal,
      agentAuthorized: () => {
        const caller = assertAgentThreadSource(dependencies.store, source);
        return accessMode === "full" && interactionMode === "build" && caller.archivedAt === null
          && caller.accessMode === "full" && caller.interactionMode === "build";
      },
    },
    ...(delegated
      ? { lineage: { parentConversationId: current.id, relationshipToParent: "subagent" as const } }
      : {}),
    ...(resolved.worktreeFrom ? { worktreeFrom: resolved.worktreeFrom } : {}),
  };
  const child = await dependencies.creation.create({
    projectId: current.projectId,
    title: input.title,
    providerId: route.providerId,
    modelSelection: {
      ...selection,
      capabilities: selection.capabilities.map((capability) => ({
        ...capability,
      })),
    },
    interactionMode,
    accessMode,
    activate: false,
    useWorktree: resolved.useWorktree,
    branch: resolved.branch,
    worktreePath: resolved.worktreePath,
  }, `agent-thread:${operationId}`, (inserted) => {
    dependencies.store.agentThreadManagement.attachManaged({
      childConversationId: inserted.id,
      sourceConversationId: current.id,
      sourceTurnId: source.turn.id,
      sourceRunId: source.turn.runId,
      sourceHarnessId: source.turn.harnessId,
      now: dependencies.now(),
    }, operationId);
    if (!delegated) dependencies.store.conversationGroups.joinSourceGroup(current.id, inserted.id);
  }, internalOptions);
  try {
    if (signal.aborted) {
      throw new Error(
        "The parent turn ended after chat creation; the child was created under this chat but not dispatched.",
      );
    }
    const senderInstructions = agentSenderHiddenInstruction(input.prompt, current);
    const queued = dependencies.turns.queue({
      conversationId: child.id,
      content: input.prompt,
      activateConversation: false,
      ...(senderInstructions.length > 0 ? { internalInstructions: senderInstructions } : {}),
    });
    recordQueuedManagedTurn(dependencies.store, dependencies.turns, operationId, queued.turn, dependencies.now());
    const sourceActivityId = delegated && sourceToolItemId
      ? dependencies.turns.providerItemActivityId(current.id, source.turn.id, sourceToolItemId) : null;
    const taskId = delegated ? await requireDelegation(dependencies).create({ operationId, kind: "original", originalTaskId: null,
      parentConversationId: current.id, sourceTurnId: source.turn.id, sourceRunId: source.turn.runId, childConversationId: child.id,
      firstChildTurnId: queued.turn.id, firstChildRunId: queued.turn.runId, title: input.title, role: delegated.role ?? null,
      route: { providerId: child.providerId, harnessId: child.modelSelection.harnessId, modelId: child.modelSelection.modelId,
        reasoningEffort: child.modelSelection.reasoningEffort || null },
      accessMode: child.accessMode, interactionMode: child.interactionMode, workspace: resolved.workspaceKind,
      completionWake: delegateWake(delegated), ...(sourceActivityId ? { sourceActivityId } : {}) }).then(({ taskId: created }) => created, (error: unknown) => {
      dependencies.turns.failBeforeStart(child.id, "The delegated task could not be recorded.");
      throw error;
    }) : null;
    if (!dependencies.turns.start(queued.turn.id)) {
      dependencies.turns.failBeforeStart(
        child.id,
        "The managed chat could not start.",
      );
      throw new Error("The managed chat was created, but its first turn could not start.");
    }
    dependencies.broadcastSnapshot();
    if (taskId) return agentThreadJson(requireDelegation(dependencies).view(taskId));
    const result = {
      conversationId: child.id,
      turnId: queued.turn.id,
      status: "starting",
      title: child.title,
      route: {
        providerId: child.providerId,
        harnessId: child.modelSelection.harnessId,
        backendProfileId: child.modelSelection.backendProfileId,
        modelId: child.modelSelection.modelId,
        reasoningEffort: child.modelSelection.reasoningEffort,
      },
      interactionMode: child.interactionMode,
      accessMode: child.accessMode,
      branch: child.branch,
      workspace: child.worktreePath ? "attached-worktree" : "project",
      provenance: { sourceConversationId: current.id, sourceTurnId: source.turn.id },
    };
    return agentThreadJson(result);
  } catch (error) {
    if (delegated) {
      const hasTurns = dependencies.store.hasConversationTurns(child.id);
      const ownsWorktree = dependencies.store.conversationWorktrees.get(child.id)?.ownsWorktree === true;
      if (!hasTurns && !ownsWorktree) {
        try {
          dependencies.store.deleteConversation(child.id);
        } catch {
          void 0;
        }
      }
      dependencies.broadcastSnapshot();
    }
    throw error;
  }
}
