import { randomUUID } from "node:crypto";
import type { UtilityProcess } from "electron";
import { RuntimeIncidentObserver, isRuntimeIncidentMessage } from "./runtime-incident-observer.js";
import type { PrivateConnectRuntimeAuthorization, PrivateConnectRuntimeRequest,
  PrivateConnectRuntimeResponse } from "../shared/private-connect/runtime-contract";
import type { OpenProjectPathRequest, RuntimeConnection } from "../shared/desktop.js";
import {
  parseRuntimeWorkerEvent, validSystemBootId,
  type RuntimeDatabaseRecoveryOperation, type RuntimeDatabaseRecoverySummary,
  type RuntimePrivateConnectForgetScope,
  type RuntimePrivateConnectPromptPreparation, type RuntimeSystemSuspendInterval,
  type RuntimeUpdatePreparationResult, type RuntimeWorkerCommand,
} from "../node/runtime-process-protocol.js";
import type { RuntimeAttachmentBrokerCoordinator } from "./runtime-attachment-broker.js";
import type { RuntimePrivateConnectPromptCoordinator } from "./runtime-private-connect-prompt-coordinator.js";
import type { RuntimePrivateConnectRequestCoordinator } from "./runtime-private-connect-request-coordinator.js";
import { createRuntimeSupervisorCoordinators } from "./runtime-supervisor-coordinators.js";
import { RuntimeCleanupReceiptJournal } from "./runtime-cleanup-receipts.js";
import { persistRuntimeGenerationCleanup } from "./runtime-generation-cleanup.js";
import { readSystemBootId } from "./system-boot-id.js";
import { boundedDuration, publicProcessError, runtimeRestartDelayMs, postRuntimeWorkerCommand, SupervisorTimer,
  runtimeSupervisorDefaults, unconfirmedRuntimeCleanupMessage, isRuntimeMascotStatusMessage } from "./runtime-supervisor-values.js";
import { connectDetachedRuntime, runtimeConnection,
  runtimeConnectionUnavailableError } from "./runtime-supervisor-connection.js";
import { createRuntimeSupervisorSnapshot } from "./runtime-supervisor-snapshot.js";
import { RuntimeSupervisorRecycle } from "./runtime-supervisor-recycle.js";
import { RuntimeQuarantineReconciliation, runtimePriorCleanupEvidence, runtimeStopAttemptState,
  trackRuntimeStopAttempt } from "./runtime-supervisor-stop-recovery.js";
import { isRuntimeSecureFileBrokerEvent, type RuntimeSecureFileCoordinator } from "./runtime-secure-file-coordinator.js";
import type { RuntimeCredentialCoordinator } from "./runtime-credential-coordinator.js";
import { RuntimeGenerationLeaseJournal } from "../node/runtime-generation-leases.js";
import type { RuntimeUpdatePreparationCoordinator, RuntimeUpdateHandoffIdentity } from "./runtime-update-preparation-coordinator.js";
import type { RuntimeDatabaseRecoveryCoordinator } from "./runtime-database-recovery-coordinator.js";
import type { RuntimeHtmlRenderCoordinator } from "./runtime-html-render-coordinator.js";
import type { RuntimeSupervisorQueries } from "./runtime-supervisor-queries.js";
import type { RuntimeAgentSecretCoordinator, RuntimeAgentSecretDelivery, RuntimeAgentSecretDeliveryOutcome } from "./runtime-agent-secret-coordinator.js";
import type { RuntimeHtmlRenderDocument } from "../node/runtime-html-render-protocol.js";
import { RuntimeSupervisorStartupRecovery } from "./runtime-supervisor-startup-recovery.js";
import { createRuntimeSupervisorState } from "./runtime-supervisor-state.js";
import { RuntimeOwnedProcessJournal } from "../node/runtime-owned-processes.js";
import type { ModernDarwinRecoveryAuthorityDescriptor } from "../node/runtime-modern-recovery-authorities.js";
import {
  claimStartupRecoveryDeadlineExtension, createRuntimeProcessRecord,
  recordRuntimeRestartRequested, recordRuntimeShutdownFailure, recoverUnconfirmedRuntimeCleanup, runtimeRecordAcceptsBrokerRequests, shouldRecoverUnconfirmedWindowsTree,
} from "./runtime-supervisor-process-record.js";
import { runtimeSupervisorRecoveryWaitMs } from "../node/runtime-shutdown-deadline.js";
import type { RuntimeProcessContainmentAdmission } from "./runtime-process-containment-admission.js";
import { RuntimeSupervisorRecoveryAdmission } from "./runtime-supervisor-recovery-admission.js";
import { createRuntimeProcessContainmentAdmission,
  createRuntimeSupervisorProcessSafety } from "./runtime-supervisor-process-safety.js";
import type {
  RuntimeProcessRecord,
  RuntimeSupervisorOptions, RuntimeSupervisorSnapshot,
} from "./runtime-supervisor-types.js";
export type { RuntimeSupervisorSnapshot } from "./runtime-supervisor-types.js";
type PrivateConnectPromptRequest = Extract<PrivateConnectRuntimeRequest,
  { type: "prompt.send" }>;
export class RuntimeSupervisor {
  private readonly platform: NodeJS.Platform;
  private readonly spawnProcess: RuntimeSupervisorOptions["spawn"];
  private readonly workerOptions: RuntimeSupervisorOptions["workerOptions"];
  private readonly systemBootId: string;
  private readonly startupTimeoutMs: number;
  private readonly stableUptimeMs: number;
  private readonly shutdownGraceMs: number;
  private readonly forceKillWaitMs: number;
  private readonly recoveryWaitMs: number;
  private readonly setTimer: typeof setTimeout;
  private readonly clearTimer: typeof clearTimeout;
  private readonly forceKill: NonNullable<RuntimeSupervisorOptions["forceKill"]>;
  private readonly recoverOwnedProcesses: NonNullable<
    RuntimeSupervisorOptions["recoverOwnedProcesses"]>;
  private readonly processContainmentAdmission: RuntimeProcessContainmentAdmission;
  private readonly recoveryAdmission: RuntimeSupervisorRecoveryAdmission;
  private readonly attachmentRequests:
    RuntimeAttachmentBrokerCoordinator<RuntimeProcessRecord>;
  private readonly onRestartRequested?: RuntimeSupervisorOptions["onRestartRequested"];
  private readonly requestExplicitRecovery?: RuntimeSupervisorOptions["requestExplicitRecovery"];
  private readonly incidents: RuntimeIncidentObserver;
  private readonly onMascotStatus?: RuntimeSupervisorOptions["onMascotStatus"]; private readonly onSystemSuspendResult?: RuntimeSupervisorOptions["onSystemSuspendResult"]; private readonly onStateChange?: RuntimeSupervisorOptions["onStateChange"];
  private readonly state = createRuntimeSupervisorState();
  private readonly ownerNonce = randomUUID();
  private readonly cleanupReceipts: RuntimeCleanupReceiptJournal;
  private readonly runtimeGenerationLeases: RuntimeGenerationLeaseJournal;
  private readonly runtimeOwnedProcesses: RuntimeOwnedProcessJournal;
  private readonly restartTimer: SupervisorTimer;
  private readonly startupTimer: SupervisorTimer;
  private readonly stableTimer: SupervisorTimer;
  private readonly shutdownTimer: SupervisorTimer;
  private readonly shutdownDeadlineTimer: SupervisorTimer;
  private readonly startupRecovery: RuntimeSupervisorStartupRecovery;
  private readonly queries: RuntimeSupervisorQueries;
  private readonly htmlRenders: RuntimeHtmlRenderCoordinator;
  private readonly agentSecrets: RuntimeAgentSecretCoordinator;
  private readonly privateConnectRequests: RuntimePrivateConnectRequestCoordinator;
  private readonly databaseRecoveryRequests: RuntimeDatabaseRecoveryCoordinator;
  private readonly updatePreparation: RuntimeUpdatePreparationCoordinator;
  private readonly privateConnectPrompts: RuntimePrivateConnectPromptCoordinator<
    RuntimeProcessRecord>;
  private readonly credentials: RuntimeCredentialCoordinator;
  private readonly secureFiles: RuntimeSecureFileCoordinator;
  private readonly stopAttempt;
  private readonly quarantineReconciliation: RuntimeQuarantineReconciliation;
  private readonly testRecycle = new RuntimeSupervisorRecycle();
  constructor(options: RuntimeSupervisorOptions) {
    this.platform = options.platform ?? process.platform;
    this.stopAttempt = runtimeStopAttemptState();
    this.spawnProcess = options.spawn;
    const { manualModernDarwinRecovery, ...workerOptions } =
      options.workerOptions;
    this.workerOptions = workerOptions;
    const systemBootId = options.systemBootId ?? readSystemBootId()
      ?? "unavailable";
    if (!validSystemBootId(systemBootId)) {
      throw new Error("The operating system boot identity is unavailable.");
    }
    this.systemBootId = systemBootId;
    if (options.runtimeRecoveryBlocked) {
      this.state.restartBlocked = true;
      this.state.phase = "stopped";
      this.state.lastError =
        "Runtime recovery remains safety locked until explicit confirmation.";
      this.state.startupBlockerCode = "prior-runtime-cleanup-unconfirmed";
    }
    this.cleanupReceipts = new RuntimeCleanupReceiptJournal(
      options.workerOptions.dataDirectory);
    this.runtimeGenerationLeases = new RuntimeGenerationLeaseJournal(
      options.workerOptions.dataDirectory);
    this.runtimeOwnedProcesses = new RuntimeOwnedProcessJournal(options.workerOptions.dataDirectory);
    this.startupTimeoutMs = boundedDuration(options.startupTimeoutMs, runtimeSupervisorDefaults.startupTimeoutMs);
    this.stableUptimeMs = boundedDuration(options.stableUptimeMs, runtimeSupervisorDefaults.stableUptimeMs);
    this.shutdownGraceMs = boundedDuration(options.shutdownGraceMs, runtimeSupervisorDefaults.shutdownGraceMs);
    this.forceKillWaitMs = boundedDuration(options.forceKillWaitMs, runtimeSupervisorDefaults.forceKillWaitMs);
    this.recoveryWaitMs = runtimeSupervisorRecoveryWaitMs(
      this.platform,
      this.forceKillWaitMs,
    );
    this.setTimer = options.setTimer ?? setTimeout;
    this.clearTimer = options.clearTimer ?? clearTimeout;
    const timer = (): SupervisorTimer => new SupervisorTimer(this.setTimer, this.clearTimer);
    this.restartTimer = timer();
    this.startupTimer = timer();
    this.stableTimer = timer();
    this.shutdownTimer = timer();
    this.shutdownDeadlineTimer = timer();
    const processSafety = createRuntimeSupervisorProcessSafety({
      configuration: options, systemBootId: this.systemBootId,
      forceKillWaitMs: this.forceKillWaitMs, leases: this.runtimeGenerationLeases,
      ownedProcesses: this.runtimeOwnedProcesses, receipts: this.cleanupReceipts,
      ...(manualModernDarwinRecovery ? { manualModernRecovery:
        manualModernDarwinRecovery } : {}),
    });
    this.forceKill = processSafety.forceKill;
    this.recoverOwnedProcesses = processSafety.recoverOwnedProcesses;
    this.recoveryAdmission = processSafety.recoveryAdmission;
    this.processContainmentAdmission = createRuntimeProcessContainmentAdmission({
      arm: processSafety.armProcessContainment, systemBootId: this.systemBootId,
      workerOptions: this.workerOptions,
      isCurrent: (record) => this.state.current === record,
      isRunningDesired: () => this.state.desiredRunning,
      priorCleanupEvidence: () => runtimePriorCleanupEvidence(this.state.quarantined),
      persist: (record, containment) => this.runtimeOwnedProcesses.armContainment(
        record.runtimeGenerationId, this.systemBootId, containment,
      ),
      post: (record, command) => this.post(record.child, command),
      onStartPosted: (record) => this.startReadinessDeadline(record),
      reject: (record, message) => {
        if (this.state.current !== record) return;
        record.acceptingReady = false;
        this.state.lastError = message;
        this.forceTerminate(record.child); this.emitState();
      },
    });
    this.startupRecovery = processSafety.startupRecovery;
    this.quarantineReconciliation = new RuntimeQuarantineReconciliation({ records: this.state.quarantined,
      drain: async (record) => await this.secureFiles.drain(record, true),
      recoverOwnedProcesses: this.recoverOwnedProcesses, systemBootId: this.systemBootId,
      recoveryWaitMs: this.recoveryWaitMs, cleanupReceipts: this.cleanupReceipts,
      runtimeGenerationLeases: this.runtimeGenerationLeases, runtimeOwnedProcesses: this.runtimeOwnedProcesses,
      onPersistenceFailure: () => { this.state.lastError = "The confirmed runtime cleanup receipt could not be persisted."; },
      clear: (record) => this.attachmentRequests.clear(record) });
    const coordinators = createRuntimeSupervisorCoordinators(options, {
      setTimer: this.setTimer,
      clearTimer: this.clearTimer,
      post: (record, command) => this.post(record.child, command),
      accepts: (record) => this.acceptsBrokerRequests(record),
      readyRecord: () => this.readyRuntimeRecord(),
      readyCurrent: () => this.state.phase === "ready" ? this.state.current : null,
      forceTerminate: (record) => this.forceTerminate(record.child),
      databaseRecoveryCancellationUnconfirmed: (record) => {
        this.state.lastError = "The runtime did not confirm database recovery cancellation.";
        this.forceTerminate(record.child);
        this.emitState();
      },
    });
    this.privateConnectPrompts = coordinators.privateConnectPrompts;
    this.credentials = coordinators.credentials;
    this.secureFiles = coordinators.secureFiles;
    this.attachmentRequests = coordinators.attachmentRequests;
    this.databaseRecoveryRequests = coordinators.databaseRecoveryRequests;
    this.privateConnectRequests = coordinators.privateConnectRequests;
    this.htmlRenders = coordinators.htmlRenders;
    this.queries = coordinators.queries;
    this.agentSecrets = coordinators.agentSecrets;
    this.updatePreparation = coordinators.updatePreparation;
    this.onRestartRequested = options.onRestartRequested;
    this.requestExplicitRecovery = options.requestExplicitRecovery;
    this.onMascotStatus = options.onMascotStatus; this.onSystemSuspendResult = options.onSystemSuspendResult; this.onStateChange = options.onStateChange;
    this.incidents = new RuntimeIncidentObserver(options.onIncident);
  }
  start(): void { if (this.state.lifecycle !== "unused" || this.state.restartBlocked) return;
    this.state.lifecycle = "started"; this.state.desiredRunning = true; this.clearShutdownTimers();
    if (this.recoveryAdmission.requiresManualStartup()) {
      this.spawnNext();
      return;
    }
    this.recoverPriorGenerationsThenSpawn();
  }
  canRestartFromUser(): boolean {
    return this.state.lifecycle === "started" && this.state.phase === "stopped"
      && !this.state.current && !this.state.desiredRunning && this.state.startupBlockerCode === null
      && (!this.state.liveModernDarwinRecoveryEligible || this.requestExplicitRecovery !== undefined);
  }
  restartFromUser(): boolean {
    if (!this.canRestartFromUser()) return false;
    if (this.state.liveModernDarwinRecoveryEligible) return this.requestExplicitRecovery?.() ?? false;
    this.resetForRestart();
    this.state.phase = "starting";
    this.emitState();
    if (this.state.priorGenerationsUnrecovered) this.recoverPriorGenerationsThenSpawn();
    else this.spawnAfterReconciliation(true);
    return true;
  }
  private recoverPriorGenerationsThenSpawn(): void {
    const priorRecovery = this.startupRecovery.begin((recovered) => { if (!this.state.desiredRunning) return;
      this.state.priorGenerationsUnrecovered = !recovered;
      if (!recovered) { this.state.desiredRunning = false; this.state.restartBlocked = true; this.state.phase = "stopped";
        this.state.lastError = unconfirmedRuntimeCleanupMessage(this.systemBootId,
          "A prior runtime generation still has unconfirmed process cleanup.",
        );
        this.emitState(); return;
      }
      this.spawnNext();
    });
    if (!priorRecovery) { this.state.priorGenerationsUnrecovered = false; this.spawnNext(); return; }
    this.state.phase = "starting"; this.emitState();
  }
  private resetForRestart(): void {
    this.state.lifecycle = "started";
    this.state.restartBlocked = false;
    this.state.liveModernDarwinRecoveryEligible = false;
    this.state.restartAttempt = 0;
    this.state.lastError = null;
    this.state.startupBlockerCode = null;
    this.state.desiredRunning = true;
    this.clearShutdownTimers();
  }
  canResumeWithModernDarwinRecovery(): boolean {
    return this.state.lifecycle !== "closed"
      && this.state.phase === "stopped"
      && this.state.restartBlocked
      && this.state.liveModernDarwinRecoveryEligible
      && !this.state.current
      && !this.state.desiredRunning;
  }
  resumeWithModernDarwinRecovery(
    descriptor: ModernDarwinRecoveryAuthorityDescriptor,
  ): boolean {
    if (
      !this.canResumeWithModernDarwinRecovery()
      || !this.recoveryAdmission.acceptManualModernRecovery(descriptor)
    ) return false;
    // The descriptor binds every retained generation to one explicit user
    // decision and an unchanged privileged root observation. Only after that
    // admission may the supervisor forget its in-memory quarantine and let the
    // replacement worker retire the durable records transactionally.
    this.state.quarantined.clear();
    this.state.unconfirmedRestarts = 0;
    this.resetForRestart();
    this.spawnNext();
    return this.state.current !== null;
  }
  connection(consumeRecoveryNotice = true): RuntimeConnection {
    const result = runtimeConnection({
      phase: this.state.phase,
      generation: this.state.generation,
      websocketUrl: this.state.websocketUrl,
      databaseRecoveryReport: this.state.databaseRecoveryReport,
      databaseRecoveryNoticePending: consumeRecoveryNotice && this.state.databaseRecoveryNoticePending,
      startupBlockerCode: this.state.startupBlockerCode,
      restartable: this.canRestartFromUser(),
    });
    if (consumeRecoveryNotice && result.consumedRecoveryNotice) {
      this.state.databaseRecoveryNoticePending = false;
    }
    return result.connection;
  }
  detachedConnection(conversationId: string, clientId: string): RuntimeConnection {
    return connectDetachedRuntime(() => this.connection(false), conversationId, clientId);
  }
  recordSystemSuspendInterval(interval: RuntimeSystemSuspendInterval): boolean {
    const record = this.state.phase === "ready" ? this.state.current : null;
    return Boolean(record?.ready && this.post(record.child, { type: "runtime.record-system-suspend", interval }));
  }
  resolveProjectPath(request: OpenProjectPathRequest): Promise<string> { return this.queries.resolveProjectPath(request); }
  editorContext(filePath?: string, conversationId?: string) { return this.queries.editorContext(filePath, conversationId); }
  /** The chats whose sent messages carry a stored attachment, read from the runtime. */
  attachmentConversations(attachmentId: string): Promise<readonly string[]> { return this.queries.attachmentConversations(attachmentId); }
  attachmentReattachContext(attachmentId: string) { return this.queries.attachmentReattachContext(attachmentId); }
  /** Reads one stored visual reply for the protocol route; `null` when the runtime has no such render. */
  readHtmlRender(renderId: string): Promise<RuntimeHtmlRenderDocument | null> {
    return this.htmlRenders.read(renderId);
  }
  deliverAgentSecret(delivery: RuntimeAgentSecretDelivery): Promise<RuntimeAgentSecretDeliveryOutcome> {
    return this.agentSecrets.deliver(delivery);
  }
  prepareForUpdate(): Promise<RuntimeUpdatePreparationResult> {
    return this.updatePreparation.prepareCurrent();
  }
  /**
   * Reopens admission for the supervisor-owned preparation token. This is
   * idempotent once no gate is held and never releases a different generation.
   */
  releaseUpdatePreparation(): Promise<boolean> {
    return this.updatePreparation.release();
  }
  databaseRecovery(operation: RuntimeDatabaseRecoveryOperation, path: string, targetDirectory?: string): Promise<RuntimeDatabaseRecoverySummary | null> {
    if (operation === "import" && !targetDirectory) return Promise.reject(new Error("The recovery import needs an explicitly authorized destination folder."));
    const record = this.state.current;
    if (this.state.phase !== "ready" || !record?.ready) return Promise.reject(runtimeConnectionUnavailableError(this.state.phase, this.state.startupBlockerCode));
    return this.databaseRecoveryRequests.request(record, operation, path, targetDirectory);
  }
  exportRecoveryData(path: string, options?: { includeAttachments?: boolean }): Promise<{ includeAttachments: boolean; attachments: number; missingAttachments: number }> {
    const record = this.state.current;
    if (this.state.phase !== "ready" || !record?.ready) return Promise.reject(runtimeConnectionUnavailableError(this.state.phase, this.state.startupBlockerCode));
    return this.databaseRecoveryRequests.requestDetailed(record, "export", path, undefined, options).then((result) => result.exportSummary ?? {
      includeAttachments: options?.includeAttachments === true, attachments: 0, missingAttachments: 0,
    });
  }
  privateConnectRequest(
    subject: PrivateConnectRuntimeAuthorization,
    request: Exclude<PrivateConnectRuntimeRequest, { type: "prompt.send" }>,
  ): Promise<PrivateConnectRuntimeResponse> {
    const record = this.state.current;
    if (this.state.phase !== "ready" || !record?.ready) {
      return Promise.reject(runtimeConnectionUnavailableError(this.state.phase, this.state.startupBlockerCode));
    }
    return this.privateConnectRequests.request(record, subject, request);
  }
  preparePrivateConnectPrompt(
    subject: PrivateConnectRuntimeAuthorization,
    request: PrivateConnectPromptRequest,
  ): Promise<RuntimePrivateConnectPromptPreparation | PrivateConnectRuntimeResponse> {
    const record = this.readyRuntimeRecord();
    return record instanceof Error
      ? Promise.reject(record)
      : this.privateConnectPrompts.prepare(record, subject, request);
  }
  focusMascotChat(conversationId: string | null, request: number): void {
    this.postWhenReady({ type: "runtime.mascot-focus", conversationId, request });
  }
  forgetPrivateConnectTranscripts(scope: RuntimePrivateConnectForgetScope): void {
    this.postWhenReady({ type: "runtime.private-connect-forget", scope });
  }
  private postWhenReady(command: RuntimeWorkerCommand): void {
    const record = this.state.current;
    if (this.state.phase === "ready" && record?.ready) this.post(record.child, command);
  }
  commitPrivateConnectPrompt(
    subject: PrivateConnectRuntimeAuthorization,
    request: PrivateConnectPromptRequest,
    preparationId: string,
    onPosted?: () => void,
  ): Promise<PrivateConnectRuntimeResponse> {
    const record = this.readyRuntimeRecord();
    return record instanceof Error
      ? Promise.reject(record)
      : this.privateConnectPrompts.commit(
          record,
          subject,
          request,
          preparationId,
          onPosted,
        );
  }
  private readyRuntimeRecord(): RuntimeProcessRecord | Error {
    const record = this.state.current;
    if (this.state.phase !== "ready" || !record?.ready) {
      return runtimeConnectionUnavailableError(this.state.phase, this.state.startupBlockerCode);
    }
    return record;
  }
  snapshot(): RuntimeSupervisorSnapshot {
    return createRuntimeSupervisorSnapshot({ phase: this.state.phase, generation: this.state.generation,
      pid: this.state.current?.child.pid ?? null, websocketUrl: this.state.websocketUrl, restartAttempt: this.state.restartAttempt,
      restartScheduled: this.restartTimer.scheduled, lastError: this.state.lastError, startupBlockerCode: this.state.startupBlockerCode, databaseRecovery: this.state.databaseRecoveryReport,
    }, this.state.current?.runtimeGenerationId ?? null);
  }
  updateHandoffIdentity(): RuntimeUpdateHandoffIdentity | null {
    return this.updatePreparation.handoffIdentity(this.systemBootId);
  }
  ownsAttachment(attachmentId: string): boolean {
    const records = [this.state.current, ...this.state.quarantined];
    return this.attachmentRequests.owns(records, attachmentId);
  }
  deferAttachmentRelease(attachmentId: string): boolean {
    const records = [this.state.current, ...this.state.quarantined];
    return this.attachmentRequests.deferRendererReleaseForAny(records,
      attachmentId);
  }
  testOnlyRecycle(): Promise<boolean> {
    const active = this.testRecycle.activePromise();
    if (active) return active;
    const record = this.state.current;
    if (
      !record?.ready
      || this.state.phase !== "ready"
      || !this.state.desiredRunning
      || this.stopAttempt.promise
    ) return Promise.reject(new Error("The runtime is not ready to recycle."));
    const recycle = this.testRecycle.begin(record);
    record.acceptingReady = false;
    this.state.phase = "restarting";
    this.state.websocketUrl = null;
    this.rejectProjectPaths(record, "The local service is recycling.");
    this.databaseRecoveryRequests.reject(record, "The local service is recycling.");
    this.rejectPrivateConnectRuntimeRequests(record, "The local service is recycling.");
    this.credentials.clear(record);
    this.secureFiles.clear(record);
    this.emitState();
    if (!this.beginRuntimeShutdown(record, (message) => {
      this.rejectTestRecycle(record, message, !record.cleanupConfirmed);
    })) {
      this.rejectTestRecycle(
        record,
        "The runtime did not accept the clean recycle request.",
        true,
      );
    }
    return recycle.promise;
  }
  stop(): Promise<boolean> {
    this.state.lifecycle = "closed"; this.testRecycle.cancelForStop();
    if (this.stopAttempt.promise) return this.stopAttempt.promise;
    this.state.desiredRunning = false;
    this.restartTimer.clear();
    this.startupTimer.clear();
    this.stableTimer.clear();
    this.state.websocketUrl = null;
    this.state.databaseRecoveryReport = null;
    this.updatePreparation.clear(this.state.current, "The local service is stopping.", true);
    this.rejectProjectPaths(this.state.current, "The local service is stopping.");
    this.databaseRecoveryRequests.reject(this.state.current, "The local service is stopping.");
    this.rejectPrivateConnectRuntimeRequests(this.state.current, "The local service is stopping.");
    this.credentials.clear(this.state.current);
    this.secureFiles.clear(this.state.current);
    const secureFilesStopped = this.secureFiles.shutdown();
    if (!this.state.current) {
      this.state.phase = this.startupRecovery.activePromise() ? "stopping" : "stopped";
      if (this.state.quarantined.size > 0) {
        this.state.restartBlocked = true;
        this.state.lastError = unconfirmedRuntimeCleanupMessage(this.systemBootId,
          "A prior runtime generation still has unconfirmed process cleanup.");
      }
      this.emitState();
      const startupRecovery = this.startupRecovery.activePromise()
        ?? Promise.resolve(true);
      return trackRuntimeStopAttempt(this.stopAttempt,
        Promise.all([secureFilesStopped, startupRecovery])
        .then(async ([confirmed, recovered]) => {
          this.state.phase = "stopped";
          const reconciled = confirmed && recovered
            && await this.quarantineReconciliation.reconcile();
          this.state.restartBlocked = this.state.quarantined.size > 0;
          if (!this.state.restartBlocked) { this.state.lastError = null; this.state.startupBlockerCode = null; }
          this.emitState();
          return confirmed && recovered && reconciled;
        }),
      );
    }
    this.state.phase = "stopping";
    this.state.current.acceptingReady = false;
    this.emitState();
    const runtimeStopped = new Promise<boolean>((resolve) => { this.state.resolveStop = resolve; });
    const attempt = Promise.all([runtimeStopped, secureFilesStopped])
      .then(async ([runtimeConfirmed, secureFilesConfirmed]) => runtimeConfirmed
        && secureFilesConfirmed && await this.quarantineReconciliation.reconcile());
    const tracked = trackRuntimeStopAttempt(this.stopAttempt, attempt);
    this.beginRuntimeShutdown(this.state.current, () => {
      this.state.resolveStop?.(false);
      this.state.resolveStop = null;
    });
    return tracked;
  }
  private beginRuntimeShutdown(
    record: RuntimeProcessRecord,
    onDeadline: (message: string) => void,
  ): boolean {
    this.clearShutdownTimers();
    const child = record.child;
    const shutdownDeadlineMs =
      this.shutdownGraceMs + this.forceKillWaitMs * 2 + this.recoveryWaitMs;
    record.shutdownDeadlineAt = Date.now() + shutdownDeadlineMs;
    this.shutdownTimer.schedule(() => this.forceTerminate(child), this.shutdownGraceMs);
    this.shutdownDeadlineTimer.schedule(() => {
      if (this.state.current !== record) return;
      this.state.lastError = record.processTreeTerminationConfirmed
        ? "The runtime process did not report exit before the shutdown deadline; forced termination was requested."
        : "The runtime process tree could not be confirmed stopped.";
      this.emitState();
      onDeadline(this.state.lastError);
    }, shutdownDeadlineMs);
    return this.post(child, { type: "runtime.shutdown" });
  }
  private rejectTestRecycle(
    record: RuntimeProcessRecord,
    message: string,
    cleanupRejected: boolean,
  ): void {
    if (!this.testRecycle.reject(message, record, cleanupRejected)) return;
    if (cleanupRejected) {
      record.cleanupConfirmed = false;
      this.state.quarantined.add(record);
    }
    this.state.desiredRunning = false;
    this.state.restartBlocked = true;
    this.restartTimer.clear();
    this.state.lastError = message;
    this.emitState();
  }
  private spawnNext(): void {
    if (!this.state.desiredRunning || this.state.current) return;
    this.restartTimer.clear();
    const generation = this.state.generation + 1;
    this.state.generation = generation;
    const runtimeGenerationId = `${this.ownerNonce}:${generation}`;
    this.state.websocketUrl = null;
    this.state.phase = this.state.restartAttempt > 0 ? "restarting" : "starting";
    const recoveryAdmission = this.recoveryAdmission.prepare(
      runtimeGenerationId,
    );
    if (!recoveryAdmission.ok) {
      this.state.restartBlocked = true;
      this.state.desiredRunning = false;
      this.state.phase = "stopped";
      this.state.lastError = recoveryAdmission.error;
      this.emitState();
      return;
    }
    let child: UtilityProcess;
    try {
      child = this.spawnProcess();
    } catch (error) {
      if (!this.runtimeGenerationLeases.consume(runtimeGenerationId)
        || !this.runtimeOwnedProcesses.finishSession(runtimeGenerationId)) {
        this.state.restartBlocked = true;
        this.state.desiredRunning = false;
        this.state.phase = "stopped";
        this.state.lastError = "The unstarted runtime generation lease could not be retired.";
        this.emitState();
        return;
      }
      this.state.lastError = publicProcessError(error, "The runtime process could not be created.");
      this.scheduleRestart();
      return;
    }
    const record = createRuntimeProcessRecord({
      child, generation, runtimeGenerationId,
      cleanupReceiptIds: this.cleanupReceipts.pending(),
      legacyRecoveryAuthorityIds:
        recoveryAdmission.legacyRecoveryAuthorityIds,
      modernDarwinRecoveryAuthority:
        recoveryAdmission.modernDarwinRecoveryAuthority,
    });
    this.state.current = record;
    this.processContainmentAdmission.bind(record);
    child.on("message", (message) => this.handleMessage(record, message));
    child.on("error", (type, location) => {
      if (this.state.current !== record) return;
      this.state.lastError = `The runtime process encountered ${type}${location ? ` at ${location}` : ""}.`;
      this.emitState();
    });
    child.once("exit", (code) => this.handleExit(record, code));
    this.emitState();
  }
  private startReadinessDeadline(record: RuntimeProcessRecord): void {
    if (this.state.current !== record || !this.state.desiredRunning ||
      !record.acceptingReady || record.ready) return;
    this.startupTimer.schedule(() => {
      if (this.state.current !== record || record.ready) return;
      record.acceptingReady = false;
      this.state.lastError = "The runtime process did not become ready in time.";
      this.rejectTestRecycle(record, this.state.lastError, true);
      this.emitState();
      this.forceTerminate(record.child);
    }, this.startupTimeoutMs);
  }
  private handleMessage(record: RuntimeProcessRecord, message: unknown): void {
    if (this.state.current !== record) return;
    const event = parseRuntimeWorkerEvent(message);
    if (event?.type === "runtime.incident") return this.incidents.accept(event.incident, record.runtimeGenerationId);
    if (isRuntimeIncidentMessage(message)) return; // Invalid diagnostics cannot break lifecycle.
    if (!event && isRuntimeMascotStatusMessage(message)) return this.onMascotStatus?.(null);
    if (!event) {
      this.state.lastError = "The runtime process sent an invalid lifecycle message.";
      this.rejectTestRecycle(record, this.state.lastError, true);
      record.acceptingReady = false;
      this.startupTimer.clear();
      this.forceTerminate(record.child);
      this.emitState();
      return;
    }
    if (event.type === "runtime.mascot-status") { const { type: _type, ...feed } = event; this.onMascotStatus?.(feed); return; }
    if (event.type === "runtime.credential-request") {
      this.credentials.handle(record, event); return;
    }
    if (isRuntimeSecureFileBrokerEvent(event)) {
      this.secureFiles.handle(record, event);
      return;
    }
    if (
      event.type === "runtime.attachment-request"
      || event.type === "runtime.attachment-release-request"
      || event.type === "runtime.attachment-cleanup-request"
      || event.type === "runtime.attachment-relinquish-request"
    ) {
      this.attachmentRequests.handle(record, event);
      return;
    }
    if (
      event.type === "runtime.prepare-update-result"
      || event.type === "runtime.release-update-preparation-result"
    ) {
      this.updatePreparation.handle(record, event);
      return;
    }
    if (this.queries.handle(record, event)) return;
    if (this.htmlRenders.handle(record, event)) return;
    if (this.agentSecrets.handle(record, event)) return;
    if (event.type === "runtime.private-connect-response") {
      this.privateConnectRequests.handle(record, event);
      return;
    }
    if (event.type === "runtime.database-recovery-result") {
      this.databaseRecoveryRequests.handle(record, event);
      return;
    }
    if (event.type === "runtime.system-suspend-result") { this.onSystemSuspendResult?.(event.id, record.generation, event.recorded); return; }
    if (event.type === "runtime.private-connect-prompt-result") {
      this.privateConnectPrompts.handle(record, event);
      return;
    }
    if (event.type === "runtime.restart-requested") {
      recordRuntimeRestartRequested(record, event, this.onRestartRequested);
      record.acceptingReady = false;
      record.ready = false;
      this.state.websocketUrl = null;
      this.stableTimer.clear();
      this.state.phase = this.state.desiredRunning ? "restarting" : "stopping";
      this.state.lastError = record.reportedFailure;
      this.emitState();
      return;
    }
    if (event.type === "runtime.startup-failed") {
      record.initiatingFailure ??= event.message;
      record.reportedFailure ??= record.initiatingFailure;
      record.acceptingReady = false;
      this.state.lastError = record.reportedFailure;
      this.state.startupBlockerCode = event.blockerCode ?? null;
      if (event.blockerCode) {
        this.incidents.startupBlocked(record.runtimeGenerationId, event.blockerCode);
        // A reason-coded startup blocker is an authoritative safety decision,
        // not a transient crash. Let this generation finish its own bounded
        // cleanup, but close replacement admission before its exit can enter
        // the ordinary restart path and repeatedly probe the same quarantine.
        this.state.desiredRunning = false;
        this.state.restartBlocked = true;
        this.restartTimer.clear();
        this.state.phase = "stopping";
      }
      this.rejectTestRecycle(record, event.message, true);
      // The worker normally exits after reporting startup failure, but its
      // partial cleanup can itself stall. Preserve a bounded grace window so
      // one wedged generation cannot leave the supervisor starting forever.
      this.startupTimer.schedule(() => {
        if (this.state.current !== record || record.ready) return;
        this.forceTerminate(record.child);
      }, this.shutdownGraceMs);
      this.credentials.clear(record);
      this.secureFiles.clear(record);
      this.emitState();
      return;
    }
    if (event.type === "runtime.shutdown-unconfirmed") {
      record.acceptingReady = false;
      record.cleanupRecoveryRequired = true;
      this.state.websocketUrl = null;
      this.state.phase = this.state.desiredRunning ? "restarting" : "stopping";
      this.state.lastError = recordRuntimeShutdownFailure(record, event.reason);
      this.rejectTestRecycle(record, this.state.lastError, true);
      this.startupTimer.clear();
      this.credentials.clear(record);
      this.secureFiles.clear(record);
      this.forceTerminate(record.child);
      this.emitState();
      return;
    }
    if (event.type === "runtime.stopped") {
      if (!this.testRecycle.cleanupAllowed(record)) return;
      record.acceptingReady = false;
      record.cleanupConfirmed = true;
      if (!record.processTreeTermination) {
        record.processTreeTerminationConfirmed = true;
        record.processTreeTerminationSettled = true;
      }
      this.credentials.clear(record); this.secureFiles.clear(record);
      this.post(record.child, { type: "runtime.stopped-acknowledged" });
      return;
    }
    if (event.type === "runtime.cleanup-receipt-consumed") {
      if (
        event.currentRuntimeGenerationId !== record.runtimeGenerationId
        || !record.cleanupReceiptIds.has(event.receiptRuntimeGenerationId)
        || !this.cleanupReceipts.has(event.receiptRuntimeGenerationId)
      ) return;
      if (!this.cleanupReceipts.consume(event.receiptRuntimeGenerationId)) {
        record.acceptingReady = false;
        this.state.lastError = "The runtime cleanup receipt could not be consumed safely.";
        this.forceTerminate(record.child);
        this.emitState();
        return;
      }
      record.cleanupReceiptIds.delete(event.receiptRuntimeGenerationId);
      if (claimStartupRecoveryDeadlineExtension(record)) this.startReadinessDeadline(record);
      return;
    }
    if (
      event.type === "runtime.legacy-recovery-authority-consumed"
      || event.type
        === "runtime.modern-darwin-recovery-authority-acknowledged"
    ) {
      const recovery = this.recoveryAdmission.consume(record, event);
      if (recovery.error) {
        record.acceptingReady = false;
        this.state.lastError = recovery.error;
        this.forceTerminate(record.child);
        this.emitState();
      }
      if (recovery.consumed && claimStartupRecoveryDeadlineExtension(record)) this.startReadinessDeadline(record);
      return;
    }
    if (!this.state.desiredRunning || !record.acceptingReady || record.ready) return;
    if (
      record.cleanupReceiptIds.size > 0
      || record.legacyRecoveryAuthorityIds.size > 0
      || record.modernDarwinRecoveryAuthority !== null
    ) {
      record.acceptingReady = false;
      this.state.lastError =
        "The runtime did not consume every startup recovery authority before startup.";
      this.forceTerminate(record.child);
      this.emitState();
      return;
    }
    record.ready = true;
    this.state.websocketUrl = event.websocketUrl;
    this.state.databaseRecoveryReport = event.databaseRecovery ?? null;
    this.state.databaseRecoveryNoticePending =
      event.databaseRecovery?.outcome === "restored"
      || event.databaseRecovery?.outcome === "created-empty";
    this.state.lastError = null;
    this.state.startupBlockerCode = null;
    this.state.phase = "ready";
    this.startupTimer.clear();
    this.stableTimer.schedule(() => {
      if (this.state.current !== record || !record.ready || !this.state.desiredRunning) return;
      this.state.restartAttempt = 0;
      this.emitState();
    }, this.stableUptimeMs);
    this.testRecycle.succeed(record);
    this.agentSecrets.ready(record);
    this.emitState();
  }
  private handleExit(record: RuntimeProcessRecord, code: number): void {
    record.exited = true;
    if (this.state.current !== record) return;
    this.incidents.exited(record.runtimeGenerationId, record.ready, this.state.desiredRunning && !record.cleanupConfirmed, code);
    const exitedBeforeCleanRecycleReadiness = this.testRecycle.owns(record)
      && (!record.cleanupConfirmed || !record.ready);
    record.acceptingReady = false;
    record.ready = false;
    this.state.websocketUrl = null;
    this.state.databaseRecoveryReport = null;
    this.state.databaseRecoveryNoticePending = false;
    this.updatePreparation.clear(
      record,
      "The local service stopped during update preparation.",
      false,
    );
    this.state.phase = this.state.desiredRunning ? "restarting" : "stopping";
    this.emitState();
    if (exitedBeforeCleanRecycleReadiness) {
      this.rejectTestRecycle(record, "The recycled runtime exited before clean readiness was confirmed.", !record.cleanupConfirmed);
    }
    this.startupTimer.clear();
    this.stableTimer.clear();
    this.rejectProjectPaths(record, "The local service stopped before the project path was resolved.");
    this.databaseRecoveryRequests.reject(
      record,
      "The local service stopped before the database recovery request completed.",
    );
    this.rejectPrivateConnectRuntimeRequests(record, "The local service stopped before the Private Connect request completed.");
    this.credentials.clear(record);
    this.secureFiles.clear(record);
    if (!this.secureFiles.hasUtilityOperations(record)) {
      this.handleDrainedExit(record, code, true);
      return;
    }
    void this.secureFiles.drain(record, true).then(
      (confirmed) => this.handleDrainedExit(record, code, confirmed),
      () => this.handleDrainedExit(record, code, false),
    );
  }
  private handleDrainedExit(record: RuntimeProcessRecord, code: number, secureFileCleanupConfirmed: boolean): void {
    if (this.state.current !== record) return;
    if (!secureFileCleanupConfirmed) {
      record.cleanupConfirmed = false;
      record.utilityCleanupUnconfirmed = true;
      this.state.current = null;
      this.clearShutdownTimers();
      this.state.quarantined.add(record);
      this.state.restartBlocked = true;
      this.state.desiredRunning = false;
      this.state.phase = "stopped";
      this.state.lastError = "Conversation attachment storage shutdown could not be confirmed.";
      this.rejectTestRecycle(record, this.state.lastError, true);
      this.state.resolveStop?.(false);
      this.state.resolveStop = null;
      this.emitState();
      return;
    }
    if (!record.cleanupConfirmed && !record.processTreeTermination) {
      this.state.phase = this.state.desiredRunning ? "restarting" : "stopping";
      this.emitState();
      const deadlineAt = record.shutdownDeadlineAt
        ?? Date.now() + this.recoveryWaitMs;
      const finishRecovery = (confirmed: boolean): void => {
        if (this.state.current !== record) return;
        if (confirmed) {
          record.cleanupConfirmed = true;
          record.processTreeTerminationConfirmed = true;
          record.processTreeTerminationSettled = true;
          this.handleDrainedExit(record, code, true);
          return;
        }
        this.state.current = null;
        this.clearShutdownTimers();
        this.state.quarantined.add(record);
        this.state.lastError = unconfirmedRuntimeCleanupMessage(this.systemBootId,
          "The runtime exited before complete process-tree cleanup was confirmed.");
        if (!this.state.desiredRunning) {
          this.state.phase = "stopped";
          this.state.restartBlocked = true;
          this.state.resolveStop?.(false);
          this.state.resolveStop = null;
        } else if (
          this.requiresExplicitModernDarwinRecovery()
          || this.state.unconfirmedRestarts
            >= runtimeSupervisorDefaults.maxUnconfirmedRestarts
        ) {
          this.state.phase = "stopped";
          this.state.restartBlocked = true;
          this.state.liveModernDarwinRecoveryEligible =
            this.requiresExplicitModernDarwinRecovery();
          this.state.desiredRunning = false;
        } else {
          this.state.unconfirmedRestarts += 1;
          this.scheduleRestart();
        }
        this.emitState();
      };
      let recovery: boolean | Promise<boolean> | null;
      try {
        recovery = this.recoverOwnedProcesses(record.runtimeGenerationId, this.systemBootId, deadlineAt);
      } catch { // An unreadable journal cannot admit a replacement; retain cleanup authority.
        this.state.desiredRunning = false; finishRecovery(false); return;
      }
      if (typeof recovery === "boolean") finishRecovery(recovery);
      else if (recovery) void recovery.catch(() => false).then(finishRecovery);
      else finishRecovery(false);
      return;
    }
    const continueAfterTermination = (confirmed: boolean, exactRecoveryAttempted = false): void => {
      if (this.state.current !== record) return;
      if (shouldRecoverUnconfirmedWindowsTree(record, confirmed, exactRecoveryAttempted)) {
        this.state.phase = this.state.desiredRunning ? "restarting" : "stopping";
        this.emitState(); recoverUnconfirmedRuntimeCleanup({
          record, systemBootId: this.systemBootId,
          recoverOwnedProcesses: this.recoverOwnedProcesses,
          deadlineAt: record.shutdownDeadlineAt ?? Date.now() + this.recoveryWaitMs,
          isCurrent: () => this.state.current === record,
          onSettled: (outcome) => {
            const recovered = outcome === "recovered";
            if (recovered) { record.processTreeTerminationConfirmed = true;
              record.processTreeTerminationSettled = true; this.state.lastError = null; }
            continueAfterTermination(recovered, true);
          },
        }); return;
      }
      if (confirmed && record.cleanupConfirmed
        && !this.completeGenerationCleanup(record)) return;
      this.clearShutdownTimers();
      if (!confirmed) {
        if (!this.state.desiredRunning) {
          this.settleStopped(record);
          return;
        }
        this.state.current = null;
        this.rejectTestRecycle(record, "The recycled runtime process tree could not be confirmed stopped.", false);
        this.state.quarantined.add(record);
        this.state.restartBlocked = true;
        this.state.liveModernDarwinRecoveryEligible =
          this.requiresExplicitModernDarwinRecovery();
        this.state.desiredRunning = false;
        this.state.phase = "stopped";
        this.state.lastError = "The runtime process tree could not be confirmed stopped.";
        this.emitState();
        return;
      }
      if (!record.cleanupConfirmed && record.cleanupRecoveryRequired) {
        this.state.phase = this.state.desiredRunning ? "restarting" : "stopping";
        this.emitState();
        recoverUnconfirmedRuntimeCleanup({
          record,
          recoverOwnedProcesses: this.recoverOwnedProcesses,
          systemBootId: this.systemBootId,
          deadlineAt: record.shutdownDeadlineAt
            ?? Date.now() + this.recoveryWaitMs,
          isCurrent: () => this.state.current === record,
          onSettled: (outcome) => {
            if (outcome === "recovered") {
              continueAfterTermination(true);
              return;
            }
            this.state.current = null;
            this.state.quarantined.add(record);
            this.clearShutdownTimers();
            this.state.lastError = unconfirmedRuntimeCleanupMessage(this.systemBootId,
              "The runtime process tree was stopped, but prior detached work could not be confirmed cleaned up.");
            this.state.restartBlocked = true;
            this.state.liveModernDarwinRecoveryEligible =
              this.requiresExplicitModernDarwinRecovery();
            this.state.desiredRunning = false;
            this.state.phase = "stopped";
            this.state.resolveStop?.(false);
            this.state.resolveStop = null;
            this.emitState();
          },
        });
        return;
      }
      if (!record.cleanupConfirmed) {
        this.state.phase = this.state.desiredRunning ? "restarting" : "stopping";
        this.emitState();
        recoverUnconfirmedRuntimeCleanup({
          record, recoverOwnedProcesses: this.recoverOwnedProcesses, systemBootId: this.systemBootId,
          deadlineAt: record.shutdownDeadlineAt ?? Date.now() + this.recoveryWaitMs,
          isCurrent: () => this.state.current === record,
          onSettled: (outcome) => {
            if (outcome === "recovered") { continueAfterTermination(true); return; }
            if (!this.state.desiredRunning) { this.settleStopped(record); return; }
            this.state.current = null;
            this.state.quarantined.add(record);
            this.state.lastError = unconfirmedRuntimeCleanupMessage(this.systemBootId,
              "The runtime process tree was stopped, but prior detached work could not be confirmed cleaned up.");
            if (
              this.requiresExplicitModernDarwinRecovery()
              || this.state.unconfirmedRestarts
                >= runtimeSupervisorDefaults.maxUnconfirmedRestarts
            ) {
              this.state.restartBlocked = true;
              this.state.liveModernDarwinRecoveryEligible =
                this.requiresExplicitModernDarwinRecovery();
              this.state.desiredRunning = false;
              this.state.phase = "stopped";
              this.emitState();
              return;
            }
            this.state.unconfirmedRestarts += 1;
            this.scheduleRestart();
          },
        });
        return;
      }
      if (!this.state.desiredRunning) {
        this.settleStopped(record);
        return;
      }
      this.state.current = null;
      this.attachmentRequests.clear(record);
      if (this.testRecycle.sourceIs(record)) {
        this.state.lastError = null;
        this.state.restartAttempt = 0;
        this.spawnNext();
        const replacement = this.state.current;
        if (!replacement || !this.testRecycle.bindReplacement(replacement)) {
          this.rejectTestRecycle(record, "The clean runtime replacement could not be started.", false);
        }
        return;
      }
      this.state.lastError = record.reportedFailure
        ?? this.state.lastError
        ?? `The runtime process exited unexpectedly (code ${code}).`;
      this.scheduleRestart();
    };
    if (record.processTreeTermination) {
      if (!record.processTreeTerminationSettled) {
        this.state.phase = this.state.desiredRunning ? "restarting" : "stopping";
        this.emitState();
        void record.processTreeTermination.then(continueAfterTermination);
        return;
      }
      continueAfterTermination(record.processTreeTerminationConfirmed);
      return;
    }
    continueAfterTermination(record.cleanupConfirmed);
  }
  private scheduleRestart(): void {
    if (!this.state.desiredRunning || this.state.current || this.restartTimer.scheduled) return;
    if (this.state.restartAttempt >= runtimeSupervisorDefaults.maxConsecutiveRestarts) {
      this.state.restartBlocked = true;
      this.state.desiredRunning = false;
      this.state.phase = "stopped";
      this.emitState();
      return;
    }
    const delay = runtimeRestartDelayMs(this.state.restartAttempt);
    this.state.restartAttempt += 1;
    this.state.phase = "restarting";
    this.restartTimer.schedule(() => this.spawnAfterReconciliation(), delay);
    this.emitState();
  }
  private spawnAfterReconciliation(userStarted = false): void {
    if (this.state.quarantined.size === 0) { this.spawnNext(); return; }
    void this.quarantineReconciliation.reconcile().then((reconciled) => {
      if (!this.state.desiredRunning) return;
      if (reconciled) this.state.unconfirmedRestarts = 0;
      else if (userStarted && this.state.unconfirmedRestarts >= runtimeSupervisorDefaults.maxUnconfirmedRestarts) {
        this.state.desiredRunning = false; this.state.restartBlocked = true; this.state.phase = "stopped";
        this.state.lastError = unconfirmedRuntimeCleanupMessage(this.systemBootId,
          "Earlier runtime generations still have unconfirmed process cleanup.");
        this.emitState(); return;
      }
      this.spawnNext();
    });
  }
  private post(child: UtilityProcess, message: RuntimeWorkerCommand): boolean {
    const failure = postRuntimeWorkerCommand(child, message);
    if (failure === null) return true;
    this.state.lastError = failure;
    const record = this.state.current;
    if (record?.child === child) this.rejectTestRecycle(record, this.state.lastError, true);
    this.forceTerminate(child);
    this.emitState();
    return false;
  }
  private forceTerminate(child: UtilityProcess): void {
    const pid = child.pid;
    const record = this.state.current;
    if (pid && record?.child === child) {
      // A manual-recovery replacement that is forced out cannot supply the
      // worker's ordered `runtime.stopped` proof. Even when its root tree was
      // killed, recover its exact empty/owned journal before reusing the still
      // pending authority. Other pre-ready generations may hold attachment
      // capabilities that must remain preserved without runtime confirmation.
      if (
        record.manualModernRecoveryGeneration
        && !record.ready
        && !record.cleanupConfirmed
      ) record.cleanupRecoveryRequired = true;
      if (
        record.processTreeTermination
        && (!record.processTreeTerminationSettled || record.processTreeTerminationConfirmed)
      ) return;
      record.processTreeTerminationConfirmed = false;
      record.processTreeTerminationSettled = false;
      const deadlineAt = record.shutdownDeadlineAt === null
        ? Date.now() + this.forceKillWaitMs * 2
        : record.shutdownDeadlineAt - this.recoveryWaitMs;
      let resolveTermination!: (confirmed: boolean) => void;
      const termination = new Promise<boolean>((resolve) => {
        resolveTermination = resolve;
      });
      record.processTreeTermination = termination;
      try {
        void Promise.resolve(this.forceKill(pid, deadlineAt)).then(
          (confirmed) => {
            resolveTermination(confirmed);
          },
          () => resolveTermination(false),
        );
      } catch {
        resolveTermination(false);
      }
      void termination.then((confirmed) => {
        if (record.processTreeTermination !== termination) return;
        record.processTreeTerminationConfirmed = confirmed;
        record.processTreeTerminationSettled = true;
        if (!confirmed && this.state.current === record) {
          this.state.lastError =
            "The runtime process tree could not be confirmed stopped.";
          this.emitState();
        }
      });
      return;
    }
    child.kill();
  }
  private completeGenerationCleanup(record: RuntimeProcessRecord): boolean {
    if (persistRuntimeGenerationCleanup(record, this.cleanupReceipts,
      this.runtimeGenerationLeases, this.runtimeOwnedProcesses)) {
      this.attachmentRequests.clear(record);
      return true;
    }
    record.processTreeTerminationConfirmed = false;
    this.rejectTestRecycle(
      record,
      "The confirmed runtime cleanup receipt could not be persisted.",
      true,
    );
    this.state.current = null;
    this.state.websocketUrl = null;
    this.clearShutdownTimers();
    this.state.quarantined.add(record);
    this.state.restartBlocked = true;
    this.state.desiredRunning = false;
    this.state.phase = "stopped";
    this.state.lastError = "The confirmed runtime cleanup receipt could not be persisted.";
    this.state.resolveStop?.(false);
    this.state.resolveStop = null;
    this.emitState();
    return false;
  }
  private clearShutdownTimers(): void {
    this.shutdownTimer.clear();
    this.shutdownDeadlineTimer.clear();
  }
  private rejectProjectPaths(record: RuntimeProcessRecord | null, message: string): void {
    this.queries.reject(record, message);
    this.htmlRenders.reject(record, message);
    this.agentSecrets.reject(record);
  }
  private rejectPrivateConnectRuntimeRequests(
    record: RuntimeProcessRecord | null,
    message: string,
  ): void {
    this.privateConnectRequests.reject(record, message);
    if (!record) return;
    this.privateConnectPrompts.reject(record, message);
  }
  private acceptsBrokerRequests(record: RuntimeProcessRecord): boolean {
    return runtimeRecordAcceptsBrokerRequests(record, this.state.current, this.state.desiredRunning, this.state.phase);
  }
  private requiresExplicitModernDarwinRecovery(): boolean {
    return this.platform === "darwin"
      && Boolean(this.workerOptions.runtimeProcessGuardianPath);
  }
  private settleStopped(record: RuntimeProcessRecord): void {
    if (this.state.current !== record || this.state.desiredRunning) return;
    if (
      record.processTreeTermination
      && !record.processTreeTerminationSettled
    ) {
      void record.processTreeTermination.then(() =>
        this.settleStopped(record));
      return;
    }
    if (
      record.cleanupConfirmed
      && record.processTreeTerminationConfirmed
      && !this.completeGenerationCleanup(record)
    ) return;
    this.state.current = null;
    this.state.websocketUrl = null;
    this.clearShutdownTimers();
    this.state.phase = "stopped";
    if (!record.cleanupConfirmed || !record.processTreeTerminationConfirmed) {
      this.state.quarantined.add(record);
      this.state.restartBlocked = true;
      this.state.lastError = unconfirmedRuntimeCleanupMessage(
        this.systemBootId,
        "The runtime process tree could not be confirmed stopped.",
      );
    }
    else this.attachmentRequests.clear(record);
    this.emitState();
    this.state.resolveStop?.(
      record.cleanupConfirmed
        && record.processTreeTerminationConfirmed,
    );
    this.state.resolveStop = null;
  }
  private emitState(): void {
    this.incidents.state(this.state.phase, this.state.current?.runtimeGenerationId ?? null);
    this.onStateChange?.(this.snapshot());
  }
}
