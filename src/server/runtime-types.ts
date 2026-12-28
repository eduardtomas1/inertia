import type { WindowsTerminalAuthority } from "../node/windows-terminal-authority";
import type { BackendCredentialStatus } from "../shared/backend-credentials.js";
import type { IncidentSink } from "../node/application-incidents.js";
import type { ClaudeCompatibleBackendProfile } from "../shared/claude-backend-profiles.js";
import type { AgentTurn } from "../shared/contracts.js";
import type { OpenProjectPathRequest } from "../shared/desktop.js";
import type { RuntimeHtmlRenderReader } from "./runtime-html-render-reads.js";
import type { RuntimeAgentSecretDeliverer } from "./runtime-agent-secret-delivery.js";
import type {
  PrivateConnectRuntimeAuthorization,
  PrivateConnectRuntimeRequest,
  PrivateConnectRuntimeResponse,
} from "../shared/private-connect/runtime-contract.js";
import type {
  RuntimePrivateConnectForgetScope,
  RuntimePrivateConnectPromptPreparation,
  RuntimeSystemSuspendInterval,
  RuntimeUpdatePreparationResult,
} from "../node/runtime-process-protocol.js";
import type {
  ModernDarwinRecoveryAuthorityDescriptor,
} from "../node/runtime-modern-recovery-authorities.js";
import type {
  ConversationAttachmentStoreAnyOperationRunner,
} from "../node/conversation-attachment-store-child.js";
import type { RuntimeStore } from "./database.js";
import type { AgentHarnessRegistry } from "./provider/agent-harness-registry.js";
import type {
  DatabaseRecoveryExportResultSummary,
  DatabaseRecoveryImportResult,
} from "./persistence/database-export.js";
import type { RuntimeAttachmentBroker } from "./runtime/attachments/trusted-attachment-resolver.js";
import type { RuntimeSecureFileBroker } from "./secure-files.js";
import type {
  RuntimeAgentBrowserBroker,
} from "./runtime/agent-browser-broker-client.js";

export interface RuntimeOptions {
  onMascotStatus?: (feed: import("../shared/mascot-feed").MascotFeed) => void;
  onIncident?: IncidentSink;
  dataDirectory: string;
  defaultWorkspacePath: string;
  enableProviders?: boolean;
  codexBinaryPath?: string;
  reviewSummaryTimeoutMs?: number;
  kimiClaudeProfiles?: readonly ClaudeCompatibleBackendProfile[];
  backendCredentials?: RuntimeBackendCredentialBroker;
  attachmentRoot?: string;
  agentSecretDirectory?: string;
  attachments?: RuntimeAttachmentBroker;
  conversationAttachmentStoreOperations?: ConversationAttachmentStoreAnyOperationRunner;
  prepareDocumentAttachments?: typeof import("./runtime/attachments/document-attachment-context").prepareDocumentAttachments;
  agentHarnessRegistry?: AgentHarnessRegistry;
  secureFiles?: RuntimeSecureFileBroker;
  agentBrowser?: RuntimeAgentBrowserBroker;
  desktop?: import("../node/desktop-protocol").DesktopBridge;
  issueEvidence?: import("./runtime/issue-evidence-broker-client.js").RuntimeIssueEvidenceSource;
  recoveryImportFault?: {
    phase: "after-staging-publish" | "during-message-import";
    markerPath: string;
    stallMs: number;
  };
  runtimeGenerationId: string;
  systemBootId: string;
  runtimeProcessGuardianPath?: string;
  windowsTerminalAuthority?: WindowsTerminalAuthority;
  confirmedTerminatedRuntimeGenerationIds?: readonly string[];
  manuallyRetiredRuntimeGenerationIds?: readonly string[];
  manualModernDarwinRecovery?: ModernDarwinRecoveryAuthorityDescriptor;
  priorRuntimeCleanupUnconfirmed?: boolean;
  exitedUnconfirmedRuntimeGenerationIds?: readonly string[];
  onCleanupReceiptConsumed?: (
    receiptRuntimeGenerationId: string,
    currentRuntimeGenerationId: string,
  ) => void;
  onLegacyRecoveryAuthorityConsumed?: (
    retiredRuntimeGenerationId: string,
    currentRuntimeGenerationId: string,
  ) => void;
  onModernDarwinRecoveryAuthorityAcknowledged?: (
    authority: ModernDarwinRecoveryAuthorityDescriptor,
    currentRuntimeGenerationId: string,
  ) => void;
  onOwnedProcessCleanupUnconfirmed?: () => void;
  testOnlyOnTurnSettled?: (turn: AgentTurn) => void | Promise<void>;
  testOnlyBeforeLegacyInterruptedRecovery?: () => void;
  testOnlyBeforeModernDarwinRecoveryAcknowledged?: () => void;
  testOnlyProjectIdentityRefresh?: Promise<void>;
  testOnlyBeforeRuntimeCommand?: () => Promise<void>;
  testOnlyProviderRefresh?: (signal: AbortSignal) => Promise<void>;
}

export interface RuntimeBackendCredentialBroker {
  resolve(secretReference: string, signal?: AbortSignal): Promise<string | null>;
  has(secretReference: string, signal?: AbortSignal): Promise<boolean>;
  status(secretReference: string, signal?: AbortSignal): Promise<BackendCredentialStatus>;
  clear(secretReference: string, signal?: AbortSignal): Promise<boolean>;
  forget(secretReference: string, signal?: AbortSignal): Promise<boolean>;
}

export interface RunningRuntime extends RuntimeHtmlRenderReader, RuntimeAgentSecretDeliverer {
  runPackageSmokeImage?: (
    inputPath: string,
    resultPath: string,
    signal?: AbortSignal,
  ) => Promise<void>;
  /** Starts passive maintenance only after the worker has published runtime.ready. */
  startPostReadyWork: () => Promise<void>;
  startPostReadyWorkAfterFirstClient: () => void;
  websocketUrl: string;
  databaseRecovery: ReturnType<RuntimeStore["databaseRecoveryReport"]>;
  recordSystemSuspendInterval: (interval: RuntimeSystemSuspendInterval) => boolean;
  focusMascotChat: (conversationId: string | null, request: number) => void;
  /**
   * Atomically closes runtime work admission and reports whether shutdown for
   * an application update can begin. A ready result deliberately keeps the
   * gate held until close() stops this runtime generation or the owning
   * operation explicitly rolls back through releaseUpdatePreparation().
   */
  prepareForUpdate: (operationId: string) => Promise<RuntimeUpdatePreparationResult>;
  /** Reopens admission only when operationId owns the held update gate. */
  releaseUpdatePreparation: (operationId: string) => boolean;
  resolveProjectPath: (request: OpenProjectPathRequest) => Promise<string>;
  editorContext: (filePath?: string, conversationId?: string) => Promise<import("../node/runtime-editor-protocol").RuntimeEditorContextResult>;
  /** The chats whose sent messages carry the stored attachment. */
  attachmentConversations: (attachmentId: string) => readonly string[];
  attachmentMetadata?: (attachmentId: string) => import("../node/runtime-attachment-protocol").RuntimeAttachmentReattachMetadata | null;
  privateConnectRequest: (
    subject: PrivateConnectRuntimeAuthorization,
    request: Exclude<PrivateConnectRuntimeRequest, { type: "prompt.send" }>,
  ) => Promise<PrivateConnectRuntimeResponse>;
  preparePrivateConnectPrompt: (
    subject: PrivateConnectRuntimeAuthorization,
    request: Extract<PrivateConnectRuntimeRequest, { type: "prompt.send" }>,
  ) => Promise<RuntimePrivateConnectPromptPreparation | PrivateConnectRuntimeResponse>;
  commitPrivateConnectPrompt: (
    subject: PrivateConnectRuntimeAuthorization,
    request: Extract<PrivateConnectRuntimeRequest, { type: "prompt.send" }>,
    preparationId: string,
  ) => PrivateConnectRuntimeResponse;
  forgetPrivateConnectTranscripts: (scope: RuntimePrivateConnectForgetScope) => void;
  exportRecoveryData: (
    path: string,
    signal?: AbortSignal,
    options?: { includeAttachments?: boolean },
  ) => Promise<DatabaseRecoveryExportResultSummary>;
  importRecoveryData: (
    path: string,
    targetDirectory: string,
    signal?: AbortSignal,
    operationId?: string,
  ) => Promise<DatabaseRecoveryImportResult>;
  close: (cause?: "runtime-shutdown" | "runtime-crash") => Promise<void>;
}
