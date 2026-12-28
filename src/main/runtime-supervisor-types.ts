import type { AgentBrowserRequest } from "../shared/agent-browser-approval.js";
import type { UtilityProcess } from "electron";
import type { DocumentPreparationRunner } from "../node/document-preparation";

import type { BackendCredentialStatus } from "../shared/backend-credentials";
import type { PrivateConnectRuntimeResponse } from "../shared/private-connect/runtime-contract";
import type {
  RuntimeDatabaseRecoveryExportSummary,
  RuntimeDatabaseRecoveryOperation,
  RuntimeDatabaseRecoverySummary,
  RuntimeDatabaseStartupRecoveryReport,
  RuntimeCredentialOperation,
  RuntimeWorkerOptions,
  RuntimeWorkerEvent,
} from "../node/runtime-process-protocol.js";
import type {
  RuntimeOwnedProcessContainment,
} from "../node/runtime-owned-processes.js";
import type {
  ModernDarwinRecoveryAuthorityDescriptor,
} from "../node/runtime-modern-recovery-authorities.js";
import type { SecureFileRequest, SecureFileResult } from "../node/secure-file-protocol.js";
import type {
  AgentBrowserResult,
  AgentBrowserRunIdentity,
} from "../shared/agent-browser.js";
import type { RuntimeAttachmentBroker } from "./runtime-attachment-broker.js";
import type {
  ConversationAttachmentStoreAnyOperationRunner,
  ConversationAttachmentStoreAuthority,
} from "../node/conversation-attachment-store-child.js";
import type { WindowsRuntimeJobAssembly } from "./windows-runtime-job.js";
import type { RuntimeStartupBlockerCode } from
  "../shared/runtime-startup-diagnostics.js";

export type RuntimeSupervisorTimer = ReturnType<typeof setTimeout>;

export interface RuntimeProcessRecord {
  child: UtilityProcess;
  generation: number;
  runtimeGenerationId: string;
  cleanupReceiptIds: Set<string>;
  legacyRecoveryAuthorityIds: Set<string>;
  readonly legacyRecoveryAuthorityBatchIds: readonly string[];
  modernDarwinRecoveryAuthority:
    ModernDarwinRecoveryAuthorityDescriptor | null;
  readonly manualModernRecoveryGeneration: boolean;
  startupRecoveryDeadlineExtended: boolean;
  ready: boolean;
  acceptingReady: boolean;
  exited: boolean;
  utilityCleanupUnconfirmed: boolean;
  cleanupConfirmed: boolean;
  cleanupRecoveryRequired: boolean;
  durableProcessContainment: RuntimeOwnedProcessContainment | null;
  generationCleanupConfirmed: boolean;
  processTreeTerminationConfirmed: boolean;
  processTreeTermination: Promise<boolean> | null;
  processTreeTerminationSettled: boolean;
  shutdownDeadlineAt: number | null;
  reportedFailure: string | null;
  initiatingFailure?: string;
  restartDiagnosticReported?: boolean;
  credentialRequestIds: Set<string>;
  secureFileRequestIds: Set<string>;
  agentBrowserRequestIds: Set<string>;
  attachmentRequestIds: Set<string>;
  attachmentClaimCounts: Map<string, number>;
  deferredAttachmentReleaseIds: Set<string>;
  deletingAttachmentIds: Set<string>;
  attachmentOperationTails: Map<string, Promise<void>>;
}

export interface PendingCredentialRequest {
  record: RuntimeProcessRecord;
  operation: RuntimeCredentialOperation;
  timer: RuntimeSupervisorTimer;
  controller: AbortController;
}

export interface PendingPrivateConnectRuntimeRequest {
  record: RuntimeProcessRecord;
  timer: RuntimeSupervisorTimer;
  resolve: (response: PrivateConnectRuntimeResponse) => void;
  reject: (error: Error) => void;
}

export interface PendingDatabaseRecoveryRequest {
  record: RuntimeProcessRecord;
  operation: RuntimeDatabaseRecoveryOperation;
  timer: RuntimeSupervisorTimer;
  timedOut: boolean;
  resolve: (result: {
    summary: RuntimeDatabaseRecoverySummary | null;
    exportSummary?: RuntimeDatabaseRecoveryExportSummary;
  }) => void;
  reject: (error: Error) => void;
}

export interface RuntimeCredentialBroker {
  saveCursorSdk?(secret: string, signal?: AbortSignal): Promise<BackendCredentialStatus>;
  resolve(secretReference: string, signal?: AbortSignal): Promise<string | null>;
  status(secretReference: string, signal?: AbortSignal): Promise<BackendCredentialStatus>;
  clear(secretReference: string, signal?: AbortSignal): Promise<boolean>;
  forget(secretReference: string, signal?: AbortSignal): Promise<boolean>;
  agentSecrets?: RuntimeAgentSecretVault;
}

export interface RuntimeAgentSecretVault {
  requestIds(): Promise<readonly string[]>;
  forget(requestId: string): Promise<boolean>;
}

export interface RuntimeSecureFileBroker {
  perform(request: SecureFileRequest, signal?: AbortSignal): Promise<SecureFileResult>;
  shutdown?(): Promise<boolean>;
}

export interface RuntimeAgentBrowserBroker {
  perform(
    identity: AgentBrowserRunIdentity,
    command: AgentBrowserRequest,
    signal?: AbortSignal,
  ): Promise<AgentBrowserResult>;
}

export type RuntimeSupervisorPhase =
  | "idle"
  | "starting"
  | "ready"
  | "restarting"
  | "stopping"
  | "stopped";

export interface RuntimeSupervisorSnapshot {
  phase: RuntimeSupervisorPhase;
  generation: number;
  pid: number | null;
  websocketUrl: string | null;
  /** Renderer-safe proof binding a server lifecycle snapshot to this owner. */
  runtimeGenerationHash: string | null;
  restartAttempt: number;
  restartScheduled: boolean;
  lastError: string | null;
  startupBlockerCode: RuntimeStartupBlockerCode | null;
  databaseRecovery?: RuntimeDatabaseStartupRecoveryReport | null;
}

export interface RuntimeSupervisorOptions {
  platform?: NodeJS.Platform;
  spawn: () => UtilityProcess;
  windowsRuntimeJobAssembly?: WindowsRuntimeJobAssembly;
  workerOptions: Omit<
    RuntimeWorkerOptions,
    | "runtimeGenerationId"
    | "systemBootId"
    | "confirmedTerminatedRuntimeGenerationIds"
    | "manuallyRetiredRuntimeGenerationIds"
    | "priorRuntimeCleanupUnconfirmed"
    | "exitedUnconfirmedRuntimeGenerationIds"
  >;
  systemBootId?: string;
  /** Main-owned user decision gate; no process recovery or worker spawn occurs. */
  runtimeRecoveryBlocked?: boolean;
  startupTimeoutMs?: number;
  stableUptimeMs?: number;
  shutdownGraceMs?: number;
  forceKillWaitMs?: number;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
  forceKill?: (pid: number, deadlineAt: number) => boolean | Promise<boolean>;
  recoverOwnedProcesses?: (
    runtimeGenerationId: string,
    systemBootId: string,
    deadlineAt: number,
  ) => boolean | Promise<boolean> | null;
  getProcessMetrics?: () => readonly {
    readonly pid: number;
    readonly creationTime: number;
    readonly name?: string;
    readonly type: string;
  }[];
  armProcessContainment?: (
    runtimeGenerationId: string,
    runtimePid: number,
    admission?: { readonly isCurrent: () => boolean },
  ) => RuntimeOwnedProcessContainment | Promise<RuntimeOwnedProcessContainment | null> | null;
  credentialBroker?: RuntimeCredentialBroker;
  credentialRequestTimeoutMs?: number;
  secureFileBroker?: RuntimeSecureFileBroker;
  agentBrowserBroker?: RuntimeAgentBrowserBroker;
  desktopSession?: import("./desktop/coordinator").CreateDesktopSession;
  issueEvidenceBroker?: import("./runtime-issue-evidence-coordinator.js").RuntimeIssueEvidenceBroker;
  conversationAttachmentStoreRunner?: ConversationAttachmentStoreAnyOperationRunner;
  documentPreparationRunner?: DocumentPreparationRunner;
  conversationAttachmentStoreAuthority?: ConversationAttachmentStoreAuthority;
  readonly conversationAttachmentSourceRoot?: string;
  attachmentBroker?: RuntimeAttachmentBroker;
  attachmentRequestTimeoutMs?: number;
  databaseRecoveryRequestTimeoutMs?: number;
  databaseRecoveryCancelTimeoutMs?: number;
  onSystemSuspendResult?: (
    id: string,
    generation: number,
    recorded: boolean,
  ) => void;
  onMascotStatus?: (feed: import("../shared/mascot-feed.js").MascotFeed | null) => void;
  onRestartRequested?: (event: Extract<RuntimeWorkerEvent, { type: "runtime.restart-requested" }>, generation: number) => void;
  requestExplicitRecovery?: () => boolean;
  onStateChange?: (snapshot: RuntimeSupervisorSnapshot) => void;
  onIncident?: import("../node/application-incidents.js").IncidentSink;
}
