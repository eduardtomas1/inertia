import { z } from "zod";

import type {
  AgentApprovalRequest,
  AgentInputRequest,
  AgentTurn,
  Conversation,
  ProviderInfo,
  RuntimeMutationEvent,
} from "../../shared/contracts";
import type { ModelSelection } from "../../shared/model-routing";
import type { RuntimeStore } from "../database";
import type { AgentThreadMutationTool } from "../persistence/agent-thread-management-repository";
import type {
  ProviderHostToolBridge,
  ProviderHostToolCall,
  ProviderHostToolResult,
} from "../provider/contracts";
import {
  claudeProfileUsesNativeToolSearch,
  codexSupportsDeferLoading,
  SUBAGENT_WITHHELD_TOOLS,
  SUBAGENT_WITHHOLDING,
} from "../provider/host-tool-exposure";
import type { ProviderTerminalResumeRegistry } from "../provider/terminal-resume";
import type { ProviderManager } from "../providers";
import type { BackendProfileController } from "./backends/backend-profile-controller";
import type { ConversationCreationService } from "./conversation-creation-service";
import type {
  ConversationContextRequestCoordinator,
} from "./conversation-context-request-coordinator";
import type { ConversationAttachmentStore } from "../../node/conversation-attachment-store";
import {
  AGENT_CONTEXT_TOOL_DEFINITION,
  AGENT_CONTEXT_TOOL_NAME,
  AgentContextTool,
  imagesAccepted,
  type AgentContextWatcherPolicy,
} from "./agent-context-tool";
import type { routeSchema } from "./agent-thread-schemas";
import {
  AGENT_THREAD_TOOL_DEFINITIONS,
  archiveSchema,
  stopSchema,
} from "./agent-thread-tool-definitions";
import { MODEL_LIST_TOOL_NAME, listAcceptedModelRoutes } from "./agent-model-routes";
import { invalidHostToolArguments } from "./host-tool-argument-errors";
import type { TurnController } from "./turns/turn-controller";
import {
  AGENT_BROWSER_TOOL_NAMES,
  AgentBrowserHostTools,
} from "./agent-browser-host-tools";
import { CAD_TOOL_NAMES, type CadHostTools } from "./cad-host-tools";
import { DESKTOP_TOOL_NAMES, DesktopHostTools, desktopImagesAccepted } from "./desktop-host-tools";
import type { DesktopBridge } from "../../node/desktop-protocol";
import type {
  RuntimeAgentBrowserBroker,
} from "./agent-browser-broker-client";
import {
  type HarnessCapabilityManifest,
  type HarnessCapabilityRegistry,
  type HarnessCapabilityTurnOffer,
} from "./harness-capabilities";
import {
  BROWSER_ACCESS_DISABLED,
  CAD_ACCESS_DISABLED,
  DESKTOP_ACCESS_DISABLED,
  createInertiaHarnessCapabilities,
  inertiaCapabilityOfferForProject,
  type OrchestrationInstructionOptions,
} from "./inertia-harness-capabilities";
import { CachedThreadToolRegistrations } from "./thread-tool-registrations";
import { HTML_RENDER_TOOL_NAME } from "../../shared/html-render";
import { HtmlRenderHostTool } from "./html-render-host-tool";
import { SEND_TO_USER_TOOL_NAME } from "../../shared/send-to-user";
import { SendToUserHostTool } from "./send-to-user-host-tool";
import { WORKSPACE_TOOL_NAMES, WorkspaceHostTools, type WorkspaceHostToolDependencies } from "./workspace-host-tools";
import { SECRET_REQUEST_TOOL_NAME, SECRET_VALUE_EXPOSURE_MESSAGE } from "../../node/agent-secrets";
import type { AgentSecretHostToolSource } from "./agent-secrets/agent-secret-service";
import { stopManagedTurnForAgent } from "./managed-turn-ownership";
import {
  AGENT_THREAD_WAIT_TOOL_NAME,
  waitForManagedConversation,
} from "./agent-thread-wait";
import { readForkHistoryTool } from "./fork-history-tool";
import type { DelegationTaskService } from "./delegation/task-service";
import {
  CANCEL_TASK_TOOL,
  DELEGATE_TASK_TOOL,
  delegationToolFailure,
  TASK_STATUS_TOOL,
  TASK_WAIT_TOOL,
  taskCancelSchema,
  taskReadSchema,
  taskWaitSchema,
} from "./delegation/task-tools";
import { DelegatedWaitAbortedError, delegatedWaitTimeout } from "./delegation/task-wait";
import {
  RESTART_IDLE,
  assertManagedDispatchCeiling,
  dispatchManagedSend,
  sendSchema,
  type ManagedFollowUpLink,
  type ManagedMessageQueue,
} from "./managed-send-modes";
import {
  MANAGED_QUEUE_TOOL_NAME,
  executeManagedQueueMutation,
  executeManagedQueueRead,
  isManagedQueueReadAction,
  managedQueueApprovalDetail,
  managedQueueInputChars,
  managedQueueSchema,
} from "./managed-queue-tools";
import {
  EXTENDED_FULL_ACCESS_AUTO_APPROVED_TOOLS,
  executeExtendedManagedTool,
  extendedManagedInputChars,
  extendedManagedOperationTool,
  isExtendedManagedReadTool,
  isExtendedManagedTool,
  preflightExtendedManagedTool,
} from "./managed-extended-tools";
import {
  SCHEDULED_TASK_FULL_ACCESS_AUTO_APPROVED_TOOLS,
  executeScheduledTaskTool,
  isScheduledTaskReadTool,
  isScheduledTaskTool,
  scheduledTaskApprovalDetail,
  scheduledTaskInputChars,
} from "./scheduled-tasks/scheduled-task-host-tools";
import type { ScheduledTaskService } from "./scheduled-tasks/scheduled-task-service";
import {
  ANSWER_QUESTION_TOOL_NAME,
  answerApprovalDetail,
  answerQuestionSchema,
  findPendingQuestion,
  sendQuestionAnswer,
  type ManagedQuestionDependencies,
} from "./managed-child-questions";
import type { TurnCapabilityOffer } from "./turns/turn-controller-types";
import {
  agentThreadCaller,
  agentThreadFailure,
  agentThreadJson,
  assertAgentThreadSource,
  inspectManagedConversation,
  latestManagedConversationResult,
  listManagedConversations,
  managedTarget,
  sameProjectConversation,
  statusManagedConversation,
  type AgentThreadSource,
} from "./agent-thread-reads";
import {
  GROUP_CONVERSATION_TOOL_NAME,
  groupConversationForAgent,
  groupConversationSchema,
} from "./conversation-group-tool";
import {
  activeManagedChildren,
  assertAgentThreadRouteReady,
  createManagedConversation,
  resolveAgentThreadSelection,
  type AgentThreadCreateDependencies,
} from "./agent-thread-create";
import { AgentThreadMutationGate } from "./agent-thread-mutation-gate";

const STORED_CONTENT_TOOLS = new Set([
  "inertia_desktop_type",
  HTML_RENDER_TOOL_NAME, SEND_TO_USER_TOOL_NAME, SECRET_REQUEST_TOOL_NAME, GROUP_CONVERSATION_TOOL_NAME, "inertia_create_conversation", "inertia_send_message",
  MANAGED_QUEUE_TOOL_NAME, ANSWER_QUESTION_TOOL_NAME, DELEGATE_TASK_TOOL, CANCEL_TASK_TOOL,
  ...EXTENDED_FULL_ACCESS_AUTO_APPROVED_TOOLS, ...SCHEDULED_TASK_FULL_ACCESS_AUTO_APPROVED_TOOLS,
]);

export interface AgentThreadManagerDependencies {
  store: RuntimeStore;
  providers: ProviderManager;
  backendProfileController: BackendProfileController;
  creation: ConversationCreationService;
  turns: TurnController;
  providerTerminalResumes: Pick<
    ProviderTerminalResumeRegistry,
    "acquire" | "isActive" | "release"
  >;
  contextRequests: ConversationContextRequestCoordinator;
  pendingInputs?: ReadonlyMap<string, AgentInputRequest>;
  pendingApprovals?: ReadonlyMap<string, AgentApprovalRequest>;
  messageQueue?(): ManagedMessageQueue | undefined;
  isCompacting?(conversationId: string): boolean;
  conversationAttachments?: Pick<ConversationAttachmentStore, "preview">;
  watcherPolicy?: AgentContextWatcherPolicy;
  agentBrowser?: RuntimeAgentBrowserBroker;
  desktop?: DesktopBridge;
  delegation?: DelegationTaskService;
  scheduledTasks?(): ScheduledTaskService | undefined;
  turnGitArtifacts?: WorkspaceHostToolDependencies["turnGitArtifacts"];
  workspaceRuns?: WorkspaceHostToolDependencies["workspaceRuns"];
  cadTools?: CadHostTools;
  agentSecrets?: {
    containsSecret(value: unknown): boolean;
    invoke(source: AgentSecretHostToolSource, call: ProviderHostToolCall): Promise<ProviderHostToolResult>;
  };
  providerInfo(): readonly ProviderInfo[];
  broadcastSnapshot(): void;
  broadcastConversationShell(conversationId: string): void;
  broadcast(event: RuntimeMutationEvent): void;
  now?(): string;
}

export class AgentThreadManager {
  private readonly now: () => string;
  private readonly createDependencies: AgentThreadCreateDependencies;
  private readonly mutationGate: AgentThreadMutationGate;
  private readonly agentBrowser: AgentBrowserHostTools | undefined;
  private readonly desktop?: DesktopHostTools;
  private readonly capabilities: HarnessCapabilityRegistry;
  private readonly htmlRenders: HtmlRenderHostTool;
  private readonly sentToUser: SendToUserHostTool;
  private readonly workspaceTools: WorkspaceHostTools;
  private readonly contextTool: AgentContextTool;

  constructor(private readonly dependencies: AgentThreadManagerDependencies) {
    this.now = dependencies.now ?? (() => new Date().toISOString());
    this.createDependencies = { ...dependencies, now: this.now };
    this.mutationGate = new AgentThreadMutationGate({
      ...dependencies,
      now: this.now,
      runPreflightMutation: (source, toolName, args) => this.preflightMutation(source, toolName, args),
    });
    this.agentBrowser = dependencies.agentBrowser
      ? new AgentBrowserHostTools(dependencies.agentBrowser)
      : undefined;
    if (dependencies.desktop) this.desktop = new DesktopHostTools(dependencies.desktop,
      (value) => dependencies.agentSecrets?.containsSecret(value) === true);
    this.htmlRenders = new HtmlRenderHostTool(dependencies);
    this.sentToUser = new SendToUserHostTool(dependencies);
    this.workspaceTools = new WorkspaceHostTools(dependencies);
    this.contextTool = new AgentContextTool({
      ...dependencies,
      now: this.now,
      assertSource: (source) => assertAgentThreadSource(dependencies.store, source),
    });
    this.capabilities = createInertiaHarnessCapabilities({
      orchestrationTools: AGENT_THREAD_TOOL_DEFINITIONS,
      browserEnabled: this.agentBrowser !== undefined,
      secretsEnabled: dependencies.agentSecrets !== undefined,
      cadEnabled: dependencies.cadTools !== undefined,
      desktopEnabled: this.desktop !== undefined,
      invoke: async (context, call) => await this.invoke(context, call),
      threadRegistrations: new CachedThreadToolRegistrations(dependencies.store.codexThreadToolPacks),
    });
  }

  capabilityOfferForTurn(
    conversation: Pick<Conversation, "projectId"> & Partial<Pick<Conversation, "relationshipToParent" | "providerId" | "modelSelection">>,
  ): TurnCapabilityOffer {
    const offer = this.currentOffer(conversation);
    return { instructions: this.capabilities.instructions(offer), offer };
  }

  capabilityManifest(): HarnessCapabilityManifest {
    return this.capabilities.manifest();
  }

  bridgeFor(
    source: AgentThreadSource,
    offer: HarnessCapabilityTurnOffer = this.currentOffer(source.conversation),
  ): ProviderHostToolBridge {
    return this.capabilities.bridgeFor(source, offer);
  }

  private currentOffer(
    conversation: Pick<Conversation, "projectId"> & Partial<Pick<Conversation, "relationshipToParent" | "providerId" | "modelSelection">>,
  ): HarnessCapabilityTurnOffer {
    const subagent = conversation.relationshipToParent === "subagent";
    const orchestration = this.orchestrationOptions(conversation, subagent);
    return inertiaCapabilityOfferForProject(
      this.dependencies.store.project(conversation.projectId).preferences,
      { subagent, ...(orchestration ? { orchestration } : {}) },
    );
  }

  private orchestrationOptions(
    conversation: Partial<Pick<Conversation, "providerId" | "modelSelection">>,
    subagent: boolean,
  ): OrchestrationInstructionOptions | undefined {
    const harnessId = conversation.modelSelection?.harnessId
      ?? (conversation.providerId === "claude"
        ? "claude-agent-sdk"
        : conversation.providerId === "codex"
          ? "codex-app-server"
          : conversation.providerId === "pi"
            ? "pi-rpc"
            : conversation.providerId);
    if (!harnessId) return undefined;
    const nativeSubagents = harnessId === "claude-agent-sdk" || harnessId === "codex-app-server";
    let exposure: OrchestrationInstructionOptions["exposure"] = "proxy";
    if (harnessId === "claude-agent-sdk") {
      exposure = claudeProfileUsesNativeToolSearch(conversation.modelSelection?.backendProfileId)
        ? "claude"
        : "proxy";
    } else if (harnessId === "codex-app-server") {
      const codex = this.dependencies.providerInfo().find(({ id }) => id === "codex");
      const codexVersion = codex?.capabilityContract?.installedVersion ?? codex?.version;
      exposure = codexSupportsDeferLoading(codexVersion) ? "codex-native" : "proxy";
    } else if (harnessId === "pi-rpc") {
      exposure = "codex-native";
    }
    return { nativeSubagents, subagent, exposure };
  }

  contextOnlyBridgeFor(source: AgentThreadSource): ProviderHostToolBridge {
    return {
      definitions: [AGENT_CONTEXT_TOOL_DEFINITION],
      retiredToolNames: new Set<string>(),
      invoke: async (call) => call.tool === AGENT_CONTEXT_TOOL_NAME
        ? await this.invoke(source, call)
        : agentThreadFailure("unknown_tool", "That Inertia host tool is not available."),
    };
  }

  revokeDesktopAccess(projectId: string): void {
    this.desktop?.revokeProject(projectId);
  }

  restrictDesktopAccess(conversationId: string): void {
    this.desktop?.restrict(this.dependencies.store.conversation(conversationId));
  }

  releaseDesktopWindow(turn: AgentTurn): void {
    this.desktop?.settle(turn);
  }

  async onSourceTurnSettled(turn: AgentTurn): Promise<void> {
    this.releaseDesktopWindow(turn);
    this.dependencies.contextRequests.cancelForTurn(turn.conversationId, turn.id);
    this.mutationGate.clearCancelledDelegateWaitsForTurn(turn.id);
    if (turn.status === "completed" || this.limitHeld(turn)) return;
    const targets = this.dependencies.store.agentThreadManagement
      .runsDispatchedByTurn(turn.conversationId, turn.id);
    for (const target of targets) {
      this.dependencies.turns.cancelOwned(target.conversationId, target);
    }
  }

  private limitHeld(turn: AgentTurn): boolean {
    const resets = this.dependencies.store.limitResets;
    if (turn.status !== "failed" || !resets.usageLimited(turn.id)) return false;
    const plan = resets.get(turn.conversationId);
    return plan?.failedTurnId !== turn.id || !["cancelled", "blocked", "missed"].includes(plan.state);
  }

  private assertSource(source: AgentThreadSource): Conversation {
    return assertAgentThreadSource(this.dependencies.store, source);
  }

  private async preflightMutation(
    source: AgentThreadSource,
    toolName: AgentThreadMutationTool,
    args: unknown,
  ): Promise<void> {
    await this.mutationGate.preflightMutation(source, toolName, args);
  }

  private async invoke(
    source: AgentThreadSource,
    call: ProviderHostToolCall,
  ): Promise<ProviderHostToolResult> {
    const startedAt = performance.now();
    try {
      const current = this.assertSource(source);
      if (call.signal.aborted) return agentThreadFailure("call_cancelled", "The host tool call was cancelled.");
      if (current.relationshipToParent === "subagent" && SUBAGENT_WITHHELD_TOOLS.has(call.tool)) {
        return agentThreadFailure(SUBAGENT_WITHHOLDING.code, SUBAGENT_WITHHOLDING.message);
      }
      if (STORED_CONTENT_TOOLS.has(call.tool) && this.dependencies.agentSecrets?.containsSecret(call.arguments)) {
        return agentThreadFailure("secret_value_not_allowed", SECRET_VALUE_EXPOSURE_MESSAGE);
      }
      if (call.tool === HTML_RENDER_TOOL_NAME) return this.htmlRenders.invoke({ conversation: current, turn: source.turn }, call);
      if (call.tool === SEND_TO_USER_TOOL_NAME) return this.sentToUser.invoke({ conversation: current, turn: source.turn }, call);
      if (WORKSPACE_TOOL_NAMES.has(call.tool)) return await this.workspaceTools.invoke({ conversation: current, turn: source.turn }, call);
      if (call.tool === SECRET_REQUEST_TOOL_NAME && this.dependencies.agentSecrets) {
        return await this.dependencies.agentSecrets.invoke({ conversation: current, turn: source.turn }, call);
      }
      if (this.desktop && DESKTOP_TOOL_NAMES.has(call.tool)) {
        const enabled = () => this.dependencies.store.project(current.projectId).preferences?.desktopAccess === true;
        if (!enabled()) {
          this.revokeDesktopAccess(current.projectId);
          return agentThreadFailure(DESKTOP_ACCESS_DISABLED.code, DESKTOP_ACCESS_DISABLED.message);
        }
        return await this.desktop.invoke({ conversation: current, turn: source.turn }, call,
          desktopImagesAccepted(source.turn, this.dependencies.providerInfo()), () => enabled() ? this.assertSource(source) : null);
      }
      if (this.dependencies.cadTools && CAD_TOOL_NAMES.has(call.tool)) {
        if (this.dependencies.store.project(current.projectId).preferences?.cadAccess !== true) {
          return agentThreadFailure(CAD_ACCESS_DISABLED.code, CAD_ACCESS_DISABLED.message);
        }
        return await this.dependencies.cadTools.invoke(
          call,
          imagesAccepted(source.turn, this.dependencies.providerInfo()),
          this.dependencies.store.conversationPath(current.id),
        );
      }
      if (this.agentBrowser && AGENT_BROWSER_TOOL_NAMES.has(call.tool)) {
        if (this.dependencies.store.project(current.projectId).preferences?.browserAccess === false) {
          return agentThreadFailure(BROWSER_ACCESS_DISABLED.code, BROWSER_ACCESS_DISABLED.message);
        }
        return await this.agentBrowser.invoke(current, call, {
          conversationId: current.id,
          runId: source.turn.runId,
          turnId: source.turn.id,
        }, imagesAccepted(source.turn, this.dependencies.providerInfo()));
      }
      if (isScheduledTaskTool(call.tool)) {
        const scheduledTool = call.tool;
        const scheduledTasks = this.dependencies.scheduledTasks?.();
        if (!scheduledTasks) return agentThreadFailure("unavailable", "Scheduled tasks are not available right now.");
        const deps = { scheduledTasks, conversationPath: (id: string) => this.dependencies.store.conversationPath(id) };
        if (isScheduledTaskReadTool(scheduledTool)) return await executeScheduledTaskTool(deps, current, scheduledTool, call.arguments);
        const approval = scheduledTaskApprovalDetail(deps, current, scheduledTool, call.arguments);
        return await this.mutationGate.mutate(source, call, "inertia_send_message", () => executeScheduledTaskTool(deps, this.assertSource(source), scheduledTool, call.arguments), undefined, approval,
          { fingerprintToolName: scheduledTool, inputChars: scheduledTaskInputChars(scheduledTool, call.arguments), autoApproveToolName: scheduledTool, skipPreflight: true });
      }
      if (isExtendedManagedTool(call.tool)) {
        const extendedTool = call.tool;
        const deps = { ...this.dependencies, now: this.now, assertSource: () => this.assertSource(source),
          managedTarget: (c: Conversation, id: string) => managedTarget(this.dependencies.store, c, id),
          resolveSelection: (c: Conversation, route: z.infer<typeof routeSchema> | undefined) => resolveAgentThreadSelection(this.dependencies, c, route),
          assertRouteReady: (selection: ModelSelection) => assertAgentThreadRouteReady(this.dependencies, selection),
          activeManagedChildren: (id: string) => activeManagedChildren(this.dependencies, id) };
        if (isExtendedManagedReadTool(extendedTool)) return await executeExtendedManagedTool(deps, source, extendedTool, call.arguments, "", call.signal);
        const approval = await preflightExtendedManagedTool(deps, extendedTool, call.arguments);
        return await this.mutationGate.mutate(source, call, extendedManagedOperationTool(extendedTool),
          (operationId, signal) => executeExtendedManagedTool(deps, source, extendedTool, call.arguments, operationId, signal),
          undefined, approval,
          { fingerprintToolName: extendedTool, inputChars: extendedManagedInputChars(extendedTool, call.arguments),
            autoApproveToolName: extendedTool, skipPreflight: true });
      }
      switch (call.tool) {
        case "inertia_fork_history":
          return readForkHistoryTool(this.dependencies.store, current, call.arguments);
        case "inertia_list_conversations":
          return listManagedConversations(this.dependencies.store, current, call.arguments);
        case "inertia_inspect_conversation":
          return inspectManagedConversation(this.dependencies.store, current, call.arguments);
        case "inertia_get_conversation_status":
          return statusManagedConversation(this.dependencies, current, call.arguments);
        case AGENT_THREAD_WAIT_TOOL_NAME:
          return await waitForManagedConversation({
            ...this.dependencies,
            assertSource: () => this.assertSource(source),
            managedTarget: (caller, conversationId) => managedTarget(this.dependencies.store, caller, conversationId),
            hasArmedDelegationWake: (conversationId) => this.dependencies.store.appSettings().delegationAutomaticWakes
              && this.dependencies.store.orchestration.delegation.reads.tasks("child_conversation_id = ? AND wake_armed = 1 AND status = 'running'", conversationId).length > 0,
          }, call.arguments, call.signal);
        case "inertia_get_latest_result":
          return latestManagedConversationResult(this.dependencies, current, call.arguments);
        case MODEL_LIST_TOOL_NAME:
          return await listAcceptedModelRoutes(this.dependencies.backendProfileController, this.dependencies.providerInfo(),
            current, call.arguments, call.signal);
        case AGENT_CONTEXT_TOOL_NAME:
          return await this.contextTool.invoke(source, call);
        case "inertia_create_conversation":
          return await this.mutationGate.mutate(source, call, call.tool, (operationId, signal) =>
            createManagedConversation(this.createDependencies, source, call.arguments, operationId, signal));
        case "inertia_send_message": {
          const input = sendSchema.parse(call.arguments);
          const target = managedTarget(this.dependencies.store, current, input.conversationId);
          assertManagedDispatchCeiling(current, target);
          const restart = input.mode === "restart"
            ? this.dependencies.turns.activeIdentity(target.id)
            : null;
          if (input.mode === "restart" && !restart) throw new Error(RESTART_IDLE);
          return await this.mutationGate.mutate(source, call, call.tool, (operationId, signal) =>
            this.send(source, call.arguments, operationId, signal, restart));
        }
        case MANAGED_QUEUE_TOOL_NAME: {
          const input = managedQueueSchema.parse(call.arguments);
          const target = managedTarget(this.dependencies.store, current, input.conversationId);
          if (isManagedQueueReadAction(input)) return executeManagedQueueRead(this.dependencies, target, input);
          assertManagedDispatchCeiling(current, target);
          return await this.mutationGate.mutate(source, call, "inertia_send_message",
            (operationId, signal) => {
              const liveCaller = this.assertSource(source);
              const liveTarget = managedTarget(this.dependencies.store, liveCaller, input.conversationId);
              assertManagedDispatchCeiling(liveCaller, liveTarget);
              return executeManagedQueueMutation({ ...this.dependencies, now: this.now },
                liveCaller, liveTarget, input, operationId, signal);
            },
            undefined, managedQueueApprovalDetail(this.dependencies.store, target, input),
            { fingerprintToolName: MANAGED_QUEUE_TOOL_NAME, inputChars: managedQueueInputChars(input),
              autoApproveToolName: MANAGED_QUEUE_TOOL_NAME, skipPreflight: true });
        }
        case ANSWER_QUESTION_TOOL_NAME: {
          const input = answerQuestionSchema.parse(call.arguments);
          const target = managedTarget(this.dependencies.store, current, input.conversationId);
          const request = findPendingQuestion(this.questionDependencies(), target, call.arguments);
          const approval = {
            title: "Answer a managed chat's question",
            detail: answerApprovalDetail(target.id, request.questions, input.answers),
            permissionRoots: [{ path: this.dependencies.store.conversationPath(target.id), access: "write" as const }],
          };
          return await this.mutationGate.mutate(source, call, ANSWER_QUESTION_TOOL_NAME, (operationId, signal) =>
            this.answer(source, call.arguments, operationId, signal, request), {
              childConversationId: target.id,
              targetTurnId: request.turnId,
              targetRunId: request.runId,
            }, approval);
        }
        case "inertia_stop_conversation": {
          const input = stopSchema.parse(call.arguments);
          const target = managedTarget(this.dependencies.store, current, input.conversationId);
          const identity = this.dependencies.turns.activeIdentity(target.id);
          if (!identity) throw new Error("The managed chat does not have an exact active turn to stop.");
          return await this.mutationGate.mutate(source, call, call.tool, (operationId, signal) =>
            this.stop(source, call.arguments, signal, identity, operationId), {
              childConversationId: target.id,
              targetTurnId: identity.turnId,
              targetRunId: identity.runId,
            });
        }
        case "inertia_archive_conversation":
          return await this.mutationGate.mutate(source, call, call.tool, (_operationId, signal) =>
            this.archive(source, call.arguments, signal));
        case GROUP_CONVERSATION_TOOL_NAME: {
          const input = groupConversationSchema.parse(call.arguments);
          const target = input.conversationId === undefined
            ? current
            : sameProjectConversation(this.dependencies.store, current, input.conversationId);
          const { changedConversationIds, ...result } = groupConversationForAgent(this.dependencies.store, target, input.group);
          for (const id of changedConversationIds) this.dependencies.broadcastConversationShell(id);
          if (changedConversationIds.length > 0) this.dependencies.broadcastSnapshot();
          return agentThreadJson({ ...result, changed: changedConversationIds.length > 0 });
        }
        case DELEGATE_TASK_TOOL:
          return await this.mutationGate.delegate(source, call, startedAt);
        case TASK_STATUS_TOOL: {
          const { taskId } = taskReadSchema.parse(call.arguments);
          this.mutationGate.forgetCancelledDelegateWait(taskId);
          return agentThreadJson(await this.tasks().status(agentThreadCaller(source), taskId));
        }
        case TASK_WAIT_TOOL: {
          const input = taskWaitSchema.parse(call.arguments);
          this.mutationGate.forgetCancelledDelegateWait(input.taskId);
          return agentThreadJson(await this.tasks().wait(agentThreadCaller(source), input.taskId,
            delegatedWaitTimeout(input.timeoutMs, source.turn.providerId, performance.now() - startedAt), call.signal));
        }
        case CANCEL_TASK_TOOL: {
          const { taskId } = taskCancelSchema.parse(call.arguments);
          this.mutationGate.forgetCancelledDelegateWait(taskId);
          const replay = this.mutationGate.keyedReplay(source, call, call.tool);
          if (replay) return replay;
          const { identity, task } = this.tasks().prepareCancel(current.id, taskId);
          return await this.mutationGate.mutate(source, call, call.tool, async (operationId, signal) => {
            this.assertSource(source);
            if (signal.aborted) throw new Error("The parent turn ended before cancel.");
            return agentThreadJson(await this.tasks().cancel({ task: this.tasks().owned(current.id, taskId), identity }, operationId));
          }, identity ? { childConversationId: task.childConversationId, targetTurnId: identity.turnId,
            targetRunId: identity.runId } : undefined);
        }
        default:
          return agentThreadFailure("unknown_tool", "That Inertia host tool is not available.");
      }
    } catch (error) {
      if (error instanceof DelegatedWaitAbortedError) return agentThreadFailure("call_cancelled", error.message);
      const delegated = delegationToolFailure(error);
      if (delegated) return delegated;
      if (error instanceof z.ZodError) {
        const definition = AGENT_THREAD_TOOL_DEFINITIONS.find(({ name }) => name === call.tool);
        return agentThreadFailure("invalid_arguments", invalidHostToolArguments(call.tool, definition?.inputSchema, call.arguments, error));
      }
      return agentThreadFailure(
        "host_tool_failed",
        error instanceof Error ? error.message.slice(0, 1_000) : "The Inertia host tool failed.",
      );
    }
  }

  private tasks(): DelegationTaskService {
    if (!this.dependencies.delegation) throw new Error("Delegated tasks are unavailable in this runtime.");
    return this.dependencies.delegation;
  }

  private async linkFollowUp(source: AgentThreadSource, childConversationId: string, operationId: string,
    childTurn: { id: string; runId: string }, via: "send" | "steer"): Promise<string | null> {
    try {
      return await this.dependencies.delegation?.followUp({ parentConversationId: source.conversation.id, childConversationId,
        operationId, sourceTurnId: source.turn.id, sourceRunId: source.turn.runId, childTurn, via }) ?? null;
    } catch (error) {
      console.warn("A managed chat message could not be linked to its delegated task.",
        error instanceof Error ? error.message.slice(0, 1_000) : "unknown error");
      return null;
    }
  }

  private async send(
    source: AgentThreadSource,
    args: unknown,
    operationId: string,
    signal: AbortSignal,
    restart: { turnId: string; runId: string } | null,
  ): Promise<ProviderHostToolResult> {
    const input = sendSchema.parse(args);
    const mode = input.mode ?? "auto";
    const checkedCaller = this.assertSource(source);
    const checkedTarget = managedTarget(this.dependencies.store, checkedCaller, input.conversationId);
    assertManagedDispatchCeiling(checkedCaller, checkedTarget);
    if (signal.aborted) throw new Error("The parent turn ended before dispatch.");
    await assertAgentThreadRouteReady(
      this.dependencies,
      this.dependencies.backendProfileController.validateSelection(
        checkedTarget.modelSelection,
      ),
    );
    if (signal.aborted) throw new Error("The parent turn ended before dispatch.");
    const current = this.assertSource(source);
    const target = managedTarget(this.dependencies.store, current, input.conversationId);
    assertManagedDispatchCeiling(current, target);
    const link: ManagedFollowUpLink = async (childTurn, via) =>
      await this.linkFollowUp(source, target.id, operationId, childTurn, via);
    return await dispatchManagedSend(
      { ...this.dependencies, now: this.now },
      current,
      target,
      input.content,
      mode,
      operationId,
      signal,
      restart,
      link,
    );
  }

  private questionDependencies(): ManagedQuestionDependencies {
    return { ...this.dependencies, now: this.now };
  }

  private async answer(
    source: AgentThreadSource,
    args: unknown,
    operationId: string,
    signal: AbortSignal,
    approved: AgentInputRequest,
  ): Promise<ProviderHostToolResult> {
    const input = answerQuestionSchema.parse(args);
    const target = managedTarget(this.dependencies.store, this.assertSource(source), input.conversationId);
    if (signal.aborted) throw new Error("The parent turn ended before the answer was sent.");
    return sendQuestionAnswer(this.questionDependencies(), target, args, operationId, approved);
  }

  private async stop(
    source: AgentThreadSource,
    args: unknown,
    signal: AbortSignal,
    identity: { turnId: string; runId: string },
    operationId: string,
  ): Promise<ProviderHostToolResult> {
    const input = stopSchema.parse(args);
    const current = this.assertSource(source);
    const target = managedTarget(this.dependencies.store, current, input.conversationId);
    if (signal.aborted) throw new Error("The parent turn ended before stop.");
    const outcome = await stopManagedTurnForAgent(this.dependencies.store, this.dependencies.turns, target.id, identity, operationId);
    this.dependencies.broadcastSnapshot();
    return agentThreadJson(outcome === "stopped" ? { conversationId: target.id, stopped: true }
      : { conversationId: target.id, stopped: false, next: "The approved turn had already ended, so nothing was stopped." });
  }

  private async archive(
    source: AgentThreadSource,
    args: unknown,
    signal: AbortSignal,
  ): Promise<ProviderHostToolResult> {
    const input = archiveSchema.parse(args);
    const current = this.assertSource(source);
    const target = managedTarget(this.dependencies.store, current, input.conversationId);
    if (signal.aborted) throw new Error("The parent turn ended before archive.");
    if (
      this.dependencies.turns.isActive(target.id)
      || this.dependencies.providerTerminalResumes.isActive(target.id)
    ) {
      throw new Error("Stop the chat with inertia_stop_conversation before archiving or unarchiving it.");
    }
    this.dependencies.store.archiveConversation(target.id, input.archived);
    this.dependencies.broadcastConversationShell(target.id);
    this.dependencies.broadcastSnapshot();
    return agentThreadJson({ conversationId: target.id, archived: input.archived });
  }
}
