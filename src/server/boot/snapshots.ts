import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import WebSocket from "ws";
import type { AgentApprovalRequest, AgentInputRequest, AgentPlan, AppSnapshot, RuntimeMutationEvent, RuntimeSyncCursor } from "../../shared/contracts";
import { PROVIDER_IDS } from "../providers";
import { windowsCleanupFailures } from "../windows-cleanup-diagnostics";
import { initialProviderSnapshots } from "../runtime-snapshots";
import { RuntimeSyncHub } from "../runtime/runtime-sync-hub";
import { createDetachedChatRuntimeSecurity } from "../runtime/detached-chat-runtime-security";
import { SnapshotBroadcastCoalescer } from "../runtime/snapshot-broadcast-coalescer";
import { pendingInteractionFlags, rolledUpPendingFlags, shellRollUpTargets, subagentParentId } from "../runtime/pending-interaction-flags";
import { AgentWorkflowController } from "../runtime/agent-workflow-controller";
import { createRuntimeHttpServer } from "../runtime/websocket-boundary";
import { TrustedAttachmentResolver } from "../runtime/attachments/trusted-attachment-resolver";
import { providerRunOwnershipDiagnostics, runtimeLifecycleDiagnosticSnapshot } from "../lifecycle-diagnostics";
import type { RuntimeOptions } from "../runtime-types";
import type { RuntimeBootState, ProviderMaintenanceRecovery } from "./boot-state";
import type { StartupStage } from "./startup";
import type { AdmissionStage } from "./admission";
import type { StorageStage } from "./store";
import type { ServicesStage } from "./workspace-services";
import type { ProviderRuntimeStage } from "./provider-runtime";

export function createRuntimeSnapshots(
  options: RuntimeOptions,
  boot: RuntimeBootState,
  stages: {
    startup: StartupStage;
    admission: AdmissionStage;
    storage: StorageStage;
    services: ServicesStage;
    providerRuntime: ProviderRuntimeStage;
    providerMaintenanceRecovery: ProviderMaintenanceRecovery;
  },
) {
  const { mascotStatus, runtimeStartedAt, startupRecovery, runtimeSafetyLock } = stages.startup;
  const { send } = stages.admission;
  const { store } = stages.storage;
  const { terminals, compactions, backendProfileController } = stages.services;
  const { providers } = stages.providerRuntime;
  const { providerMaintenanceRecovery } = stages;
  const enableProviders = !runtimeSafetyLock
    && (options.enableProviders ?? true);
  boot.enableProviders = enableProviders;
  const agentWorkflows = new AgentWorkflowController(store, providers);
  const attachmentResolver = options.attachmentRoot && options.attachments
    ? new TrustedAttachmentResolver(
        resolve(options.attachmentRoot),
        options.attachments,
      )
    : null;
  const cachedProviderMetadata = Object.fromEntries(PROVIDER_IDS.map((providerId) => [providerId, providers.cachedMetadata(providerId)]));
  boot.recoveryBlockedProviders = new Set(providerMaintenanceRecovery.map(
    (record) => record.installationIdentity.providerId,
  ));
  boot.providerInfo = initialProviderSnapshots(enableProviders, cachedProviderMetadata, boot.recoveryBlockedProviders);
  const runtimeSync = new RuntimeSyncHub<WebSocket>(send, undefined, (linkId) => store.watcherLinks.get(linkId),
    { conversation: (conversationId) => store.conversationShell(conversationId), project: (projectId) => store.project(projectId) });
  const pendingApprovals = new Map<string, AgentApprovalRequest>();
  const pendingInputs = new Map<string, AgentInputRequest>();
  const deletedConversationIds = new Set<string>();
  const rememberDeletedConversation = (conversationId: string): void => {
    deletedConversationIds.delete(conversationId);
    deletedConversationIds.add(conversationId);
    if (deletedConversationIds.size <= 512) return;
    const oldest = deletedConversationIds.values().next().value;
    if (typeof oldest === "string") deletedConversationIds.delete(oldest);
  };
  const agentPlans = new Map<string, AgentPlan>();
  const token = randomBytes(32).toString("base64url");
  const websocketPath = `/runtime/${token}`;
  const runtimeCommandDrainWaiters = new Set<() => void>();
  const server = createRuntimeHttpServer();
  const canStopWorkspaceRun = (run: AppSnapshot["runs"][number]): boolean => {
    if (run.status !== "running" && run.status !== "waiting") return false;
    if (run.kind === "check" || run.kind === "service" || run.kind === "source-control") {
      return boot.workspaceRuns?.canStopManagedAction(run) ?? false;
    }
    if (run.kind !== "agent" || !run.conversationId) return false;
    return boot.turns?.isActive(run.conversationId)
      || (boot.isolatedRuns?.ownsWorkspaceRun(run.id) ?? false);
  };
  let cachedSnapshot: AppSnapshot | null = null;
  let deferredSnapshotBroadcast = false;
  const schedulePostVacuumSnapshot = (): void => {
    if (deferredSnapshotBroadcast || boot.closed) return;
    deferredSnapshotBroadcast = true;
    void store.whenDatabaseWritable().then(() => {
      deferredSnapshotBroadcast = false;
      if (!boot.closed) snapshotBroadcasts.request();
    });
  };
  const currentSnapshot = (sync: RuntimeSyncCursor = runtimeSync.cursor()): AppSnapshot => {
    if (store.isDatabaseVacuuming() && cachedSnapshot) {
      schedulePostVacuumSnapshot();
      return { ...cachedSnapshot, sync };
    }
    const snapshot = store.shellSnapshot(boot.providerInfo);
    const parents = new Map(snapshot.conversations.map((conversation) => [conversation.id, subagentParentId(conversation)]));
    const pendingFlags = rolledUpPendingFlags(pendingApprovals.values(), pendingInputs, boot.agentThreads?.secrets.pendingConversationIds() ?? [],
      store.appSettings().delegationAutomaticWakes, (conversationId) => parents.get(conversationId) ?? null);
    const maintenanceOperations = boot.providerMaintenance?.activeOperations() ?? [];
    const providerMaintenanceStates = boot.providerMaintenance?.diagnosticStates() ?? [];
    const providerRunOwnership = store.providerRunOwnership.all();
    const conversations = snapshot.conversations.map((conversation) => ({
      ...(boot.turns?.withProviderActivity(conversation) ?? conversation),
      ...pendingFlags(conversation.id),
      compaction: compactions.state(conversation.id),
    }));
    mascotStatus.replace(conversations, snapshot.projects, snapshot.runs);
    const runs = snapshot.runs.map((run) => ({
      ...run,
      canStop: canStopWorkspaceRun(run),
    }));
    const activeConversationIds = boot.turns?.activeConversationIds()
      ?? providerRunOwnership.map(({ conversationId }) => conversationId);
    const assembled: AppSnapshot = {
      ...snapshot,
      backendProfiles: backendProfileController.profiles(boot.providerInfo),
      backendDefaults: backendProfileController.defaults(),
      maintenanceOperations,
      conversations,
      runs,
      lifecycleDiagnostics: runtimeLifecycleDiagnosticSnapshot({
        runtimeGenerationId: options.runtimeGenerationId, systemBootId: options.systemBootId,
        runtimeStartedAt, runtimeSafetyLock,
        confirmedCleanupReceiptConsumed:
          startupRecovery.confirmedGenerations.length > 0,
        providerInfo: boot.providerInfo, conversations, runs, providerMaintenanceStates,
        providerMaintenanceRecoveryCount: providerMaintenanceRecovery.length,
        selectedConversationId: snapshot.activeConversationId,
        activeConversationIds,
        runningProviderConversationIds: new Set(providers.activeConversationIds()),
        ...providerRunOwnershipDiagnostics(store, providerRunOwnership),
        terminalOwnershipCount: terminals.ownedResourceCount(), interactionCount: pendingApprovals.size + pendingInputs.size + (boot.agentThreads?.secrets.pendingCount() ?? 0),
        windowsCleanupFailures: windowsCleanupFailures(),
      }),
      sync,
    };
    cachedSnapshot = assembled;
    return assembled;
  };
  boot.currentSnapshot = currentSnapshot;
  const detachedChatRuntimeSecurity = createDetachedChatRuntimeSecurity({ websocketPath, store, snapshot: currentSnapshot, pendingApprovals, pendingInputs });
  const broadcast = (event: RuntimeMutationEvent): void => {
    mascotStatus.observe(event);
    boot.watchers?.observe(event);
    boot.delegation?.observe(event);
    runtimeSync.broadcast(event);
  };
  boot.broadcast = broadcast;
  const subagentsAwaitingUser = new Set<string>();
  const emitConversationShell = (
    conversation: NonNullable<ReturnType<typeof store.conversationShell>>,
    flags: ReturnType<typeof pendingInteractionFlags>,
  ): void => {
    broadcast({
      type: "conversation.shell.updated",
      conversation: {
        ...(boot.turns?.withProviderActivity(conversation) ?? conversation),
        ...flags(conversation.id),
        compaction: compactions.state(conversation.id),
      },
      runs: store.workspaceRunsForConversation(conversation.id).map((run) => ({
        ...run,
        canStop: canStopWorkspaceRun(run),
      })),
    });
  };
  const broadcastConversationShell = (conversationId: string): void => {
    const conversation = store.conversationShell(conversationId);
    if (!conversation) return;
    const flags = rolledUpPendingFlags(pendingApprovals.values(), pendingInputs, boot.agentThreads?.secrets.pendingConversationIds() ?? [],
      store.appSettings().delegationAutomaticWakes,
      (id) => subagentParentId(id === conversationId ? conversation : store.conversationShell(id)));
    for (const target of shellRollUpTargets(conversation, flags, subagentsAwaitingUser, (id) => store.conversationShell(id))) {
      emitConversationShell(target, flags);
    }
  };
  const snapshotBroadcasts = new SnapshotBroadcastCoalescer(() => {
    if (boot.closed) return;
    if (store.isDatabaseVacuuming()) {
      schedulePostVacuumSnapshot();
      return;
    }
    runtimeSync.broadcastSnapshot(currentSnapshot);
  });
  const broadcastSnapshot = (): void => snapshotBroadcasts.request();
  boot.broadcastSnapshot = broadcastSnapshot;
  backendProfileController.attachChangeListener(broadcastSnapshot);
  const flushSnapshot = (): void => snapshotBroadcasts.flush();
  boot.onDatabaseBackupCreated = () => {
    if (!boot.closed) broadcastSnapshot();
  };
  return {
    enableProviders, agentWorkflows, attachmentResolver, runtimeSync, pendingApprovals, pendingInputs,
    deletedConversationIds, rememberDeletedConversation, agentPlans, websocketPath,
    runtimeCommandDrainWaiters, server, canStopWorkspaceRun, currentSnapshot, detachedChatRuntimeSecurity,
    broadcast, broadcastConversationShell, snapshotBroadcasts, broadcastSnapshot, flushSnapshot,
  };
}

export type SnapshotsStage = ReturnType<typeof createRuntimeSnapshots>;
