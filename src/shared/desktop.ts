import type { ChatAttachmentMimeType } from "./attachments";
import { isAssistantCitation, type AssistantCitation } from "./assistant-citations";
import type { AppShortcutKey } from "./keybindings";
import type { AgentBrowserViewport, AgentBrowserViewportRequest } from "./agent-browser";
import { MAX_CHAT_MESSAGE_CHARS } from "./diff-review";
import {
  PRIVATE_CONNECT_GRANT_LIMITS,
  type PrivateConnectConversationGrant,
} from "./private-connect/grants";
import type {
  PrivateConnectPreset,
} from "./private-connect/scopes";
import type { PrivateConnectStateView } from "./private-connect/protocol";
import type {
  BrowserEvidenceSnapshot,
} from "./browser-evidence";
import type { RuntimeLifecycleDiagnosticSnapshot } from "./lifecycle-diagnostics";
import type { DiagnosticPage, DiagnosticQuery, RendererDiagnostic } from "./application-diagnostics";
import type { CompletionSoundImport } from "./completion-sound";
import type { CustomAgentDraft, CustomAgentExport } from "./custom-agents";
import type { ContextMenuAction, ContextMenuRequest } from "./context-menu";
import {
  isEditorId,
  isPositiveEditorInt,
  type DetectedEditor,
  type EditorId,
  type GetAvailableEditorsRequest,
} from "./editor-ids";
import { isProjectRelativePath, UUID_PATTERN } from "./request-identifiers";
import {
  parseTerminalHandoffIds,
  type DetachedChatTerminalHandoff,
} from "./terminal-handoff";
import {
  PROVIDER_AUTH_METHODS,
  providerSupportsAuthMethod,
  type ProviderAuthMethod,
  type ProviderId,
} from "./provider";
import { SETTINGS_SECTION_IDS, type SettingsSection } from "./settings-sections";
import type { RuntimeStartupBlockerCode } from
  "./runtime-startup-diagnostics";
export { PRIVATE_CONNECT_IPC } from "./private-connect/ipc";
export {
  parseTerminalHandoffIds,
  type DetachedChatTerminalHandoff,
} from "./terminal-handoff";

export interface RuntimeConnection {
  websocketUrl: string;
  databaseRecoveryNotice?: DatabaseRecoveryStartupNotice;
}

export interface RuntimeConnectionUnavailable {
  unavailable: true;
  code:
    | RuntimeStartupBlockerCode
    | "runtime-starting"
    | "runtime-restarting"
    | "runtime-stopping"
    | "runtime-stopped"
    | "runtime-unavailable";
  retryable: boolean;
  restartable?: true;
  message: string;
}

export interface RuntimeConnectionRequest {
  readonly restart: true;
}

export type RuntimeConnectionResult =
  | RuntimeConnection
  | RuntimeConnectionUnavailable;

export interface DatabaseRecoveryStartupNotice {
  id: string;
  outcome: "restored" | "created-empty";
  trigger: "primary-missing" | "primary-corrupt";
  preservedCorruptPrimary: boolean;
  preservedDatabaseFamilyMembers: number;
  invalidBackupsSkipped: number;
  unsupportedBackupsSkipped: number;
}

export interface InertiaReleaseInfo {
  tag: string;
  name: string | null;
  url: string | null;
  createdAt: string;
  releasedAt: string | null;
  description: string | null;
}

export interface SendDiscordReleaseInfoRequest {
  repositoryUrl: string;
}

export type SendDiscordReleaseInfoResult =
  | { sent: true; comparisonLimited: boolean; incidentId?: string }
  | { sent: false; code: import("./application-diagnostics").DiagnosticCode; incidentId?: string };

interface DatabaseRecoveryExportOptions {
  includeAttachments?: boolean;
}

interface DatabaseRecoveryExportSummary {
  includeAttachments: boolean;
  attachments: number;
  missingAttachments: number;
}

interface DatabaseRecoveryImportSummary {
  projects: number;
  conversations: number;
  messages: number;
  alreadyImported: boolean;
  attachments?: number;
  missingAttachments?: number;
}

export type DatabaseRecoveryExportResult =
  | { status: "cancelled" }
  | { status: "exported"; summary?: DatabaseRecoveryExportSummary };

export type DatabaseRecoveryImportResult =
  | { status: "cancelled" }
  | { status: "imported"; summary: DatabaseRecoveryImportSummary };

export function parseDatabaseRecoveryExportOptions(
  value: unknown,
): DatabaseRecoveryExportOptions | null {
  if (value === undefined) return { includeAttachments: false };
  if (!plainObject(value)) return null;
  const keys = Object.keys(value);
  if (keys.length === 0) return { includeAttachments: false };
  if (
    keys.length !== 1
    || keys[0] !== "includeAttachments"
    || typeof value.includeAttachments !== "boolean"
  ) return null;
  return { includeAttachments: value.includeAttachments };
}

type AppUpdateState =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "cancelled"
  | "downloaded"
  | "installing"
  | "current"
  | "unavailable"
  | "failed";
type AppUpdateFreshness = "fresh" | "cached" | "unavailable";
type AppUpdateDelivery = "in-app" | "manual";
export type AppUpdateDeliveryReason =
  | "development-build"
  | "capability-missing"
  | "capability-invalid"
  | "platform-mismatch"
  | "macos-signing-unavailable"
  | "windows-signing-unavailable"
  | "appimage-unavailable"
  | "appimage-invalid"
  | "appimage-not-replaceable";
export type AppUpdateInstallBlocker =
  | "active-work"
  | "terminal"
  | "maintenance"
  | "database-recovery"
  | "local-operation"
  | "runtime-transition"
  | "private-connect"
  | "shutdown";

export interface AppUpdateProgress {
  percent: number;
  transferredBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
}

export interface AppUpdateReleaseNote {
  version: string;
  releaseUrl: string;
  notes: string;
  omittedItems: number;
}

export interface AppUpdateStatus {
  /** Monotonic within one desktop process; rejects stale invoke responses. */
  revision: number;
  channel: "stable" | "canary";
  state: AppUpdateState;
  freshness: AppUpdateFreshness;
  delivery: AppUpdateDelivery;
  deliveryReason: AppUpdateDeliveryReason | null;
  installBlocker: AppUpdateInstallBlocker | null;
  progress: AppUpdateProgress | null;
  currentVersion: string;
  latestVersion: string | null;
  releaseUrl: string | null;
  /** Bounded plain text from the exact release; absent in older desktop snapshots. */
  releaseNotes?: string | null;
  releaseHistory?: AppUpdateReleaseNote[];
  releaseHistoryOmitted?: number;
  releasesUrl?: string | null;
  checkedAt: string | null;
  lastAttemptedAt: string | null;
  message: string;
}

export interface CanaryRollbackStatus {
  state: "unavailable" | "not-prepared" | "preparing" | "ready" | "failed";
  version: string | null;
  message: string;
}

interface DesktopAttachment {
  snapshot?: import("./snapshots").SnapshotSource;
  previewAnnotation?: import("./preview-annotation").PreviewAnnotation;
  id: string;
  name: string;
  path: string;
  mimeType: ChatAttachmentMimeType;
  size: number;
}

export interface DesktopAttachmentImportSelection {
  batchId: string;
  attachments: DesktopAttachment[];
}

/** Copies one retained (sent) attachment into a fresh draft import lease. */
export interface ReattachAttachmentRequest {
  conversationId: string;
  attachmentId: string;
}

export function parseReattachAttachmentRequest(value: unknown): ReattachAttachmentRequest | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  const candidate = value as Partial<Record<keyof ReattachAttachmentRequest, unknown>>;
  if (
    keys.length !== 2
    || !keys.every((key) => key === "conversationId" || key === "attachmentId")
    || typeof candidate.conversationId !== "string"
    || !UUID_PATTERN.test(candidate.conversationId)
    || typeof candidate.attachmentId !== "string"
    || !UUID_PATTERN.test(candidate.attachmentId)
  ) return null;
  return { conversationId: candidate.conversationId, attachmentId: candidate.attachmentId };
}

export type AttachmentPickerMode = "all" | "images";

export function parseAttachmentPickerMode(
  value: unknown,
): AttachmentPickerMode | null {
  return value === undefined || value === "all"
    ? "all"
    : value === "images"
      ? "images"
      : null;
}

export interface AttachmentImport {
  stream?: { size: number; offset: number; final: boolean };
  name: string;
  /** Renderer-declared only; the privileged boundary verifies it against bytes and extension. */
  mimeType: string;
  data: ArrayBuffer;
}

export interface PreviewBounds { x: number; y: number; width: number; height: number }
export interface PreviewTabState {
  id: string;
  title: string;
  url: string;
  loading: boolean;
}
interface PreviewAgentActivity {
  action: string;
  label: string;
  tabId: string;
  at: string;
  x?: number;
  y?: number;
}
export interface PreviewPickerSelection {
  label: string;
  selector: string;
}
export interface PreviewState {
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  activeTabId: string | null;
  tabs: PreviewTabState[];
  agentActivity: PreviewAgentActivity | null;
  evidence: BrowserEvidenceSnapshot;
  pageFocused?: boolean;
  viewport?: AgentBrowserViewport;
  agentBusy?: boolean;
  pickerActive?: boolean;
  pickerSelection?: PreviewPickerSelection | null;
}
export interface PreviewStateUpdate extends Omit<PreviewState, "evidence"> {
  ownerId: "primary" | "secondary";
  contextId: string;
  /** Included only when the bounded local evidence revision changes. */
  evidence?: BrowserEvidenceSnapshot;
}

export type ProjectPathAction = "open-externally" | "reveal" | "open-in-editor";

export interface OpenProjectPathRequest {
  projectId: string;
  conversationId?: string;
  relativePath: string;
  action: ProjectPathAction;
  editor?: EditorId;
  line?: number;
  column?: number;
}

export type DesktopNotificationKind =
  | "completed"
  | "approval"
  | "input"
  | "failed"
  | "usage-limited";

export const DESKTOP_NOTIFICATION_COPY: Readonly<Record<DesktopNotificationKind, readonly [string, string]>> = {
  completed: ["Inertia finished", "A coding task completed."],
  approval: ["Inertia needs approval", "A coding task is waiting for approval."],
  input: ["Inertia needs your input", "A coding task is waiting for your answer."],
  failed: ["Inertia task failed", "A coding task needs attention."],
  "usage-limited": ["Usage limit reached", "A coding task stopped at its usage limit."],
};

interface DesktopNotificationRequest {
  conversationId: string;
  kind: DesktopNotificationKind;
  onlyInBackground?: boolean;
}

export const DETACHED_CHAT_WINDOW_LIMIT = 8;

export interface DetachedChatWindowRequest {
  conversationId: string;
  title: string;
}

export interface DetachedChatWindowOpenRequest
  extends DetachedChatWindowRequest {
  draft: string;
  terminalIds: readonly string[];
}

export interface DetachedChatDraftHandoff {
  conversationId: string;
  draft: string;
}

export interface PendingDetachedChatDraft extends DetachedChatDraftHandoff {
  handoffId: string;
}

export interface DetachedChatDraftAcknowledgement {
  conversationId: string;
  handoffId: string;
}

export interface DetachedChatWindowSummary {
  conversationId: string;
  alwaysOnTop: boolean;
}

export type DesktopWindowContext =
  | { role: "main" }
  | ({
    role: "detached-chat";
    draft: string;
    terminalIds: readonly string[];
  } & DetachedChatWindowSummary);

export interface DetachedChatWindowOpenResult
  extends DetachedChatWindowSummary {
  disposition: "opened" | "focused";
}

export type MainWindowNewChatCheckout =
  | { kind: "branch"; branch: string }
  | { kind: "this-worktree"; branch?: string }
  | { kind: "isolated-worktree" };

export type MainWindowTarget =
  | { kind: "conversation"; conversationId: string; asMainChat?: true }
  | { kind: "new-chat"; projectId: string; checkout?: MainWindowNewChatCheckout }
  | { kind: "settings"; page?: SettingsSection }
  | { kind: "project-settings" }
  | { kind: "provider-setup"; providerId: ProviderId; method?: ProviderAuthMethod }
  | { kind: "backend-setup"; profileId?: string; panel?: "key" | "models" }
  | { kind: "diagnostics"; incidentId?: string; turnId?: string }
  | { kind: "usage-limits" }
  | { kind: "assistant-citation"; citation: AssistantCitation };

export interface MainWindowTargetRequest {
  sourceConversationId: string;
  target: MainWindowTarget;
}

export interface AppProcessHealth {
  pid: number;
  cpuPercent: number;
  memoryBytes: number;
}

export type AppRuntimePhase =
  | "idle"
  | "starting"
  | "ready"
  | "restarting"
  | "stopping"
  | "stopped";

export type AppHealthWarningCode =
  | "processes"
  | "runtime"
  | "database"
  | "cache"
  | "cache-clear"
  | "attachments";

export interface AppHealthWarning {
  code: AppHealthWarningCode;
  message: string;
}

export interface AppHealthSnapshot {
  sampledAt: string;
  totalMemoryBytes: number | null;
  mainProcess: AppProcessHealth | null;
  rendererProcesses: AppProcessHealth[] | null;
  runtimeProcess: AppProcessHealth | null;
  runtimePhase: AppRuntimePhase | null;
  databaseBytes: number | null;
  cacheBytes: number | null;
  temporaryAttachmentBytes: number | null;
  warnings: AppHealthWarning[];
}

export function parseDesktopNotificationRequest(
  value: unknown,
): DesktopNotificationRequest | null {
  if (!plainObject(value)) return null;
  const keys = Object.keys(value);
  if (
    keys.length !== (value.onlyInBackground === undefined ? 2 : 3)
    || !keys.every((key) => key === "conversationId" || key === "kind" || key === "onlyInBackground")
    || (value.onlyInBackground !== undefined && typeof value.onlyInBackground !== "boolean")
    || typeof value.conversationId !== "string"
    || !UUID_PATTERN.test(value.conversationId)
    || typeof value.kind !== "string"
    || !Object.hasOwn(DESKTOP_NOTIFICATION_COPY, value.kind)
  ) return null;
  return value as unknown as DesktopNotificationRequest;
}

export function parseDetachedChatWindowRequest(
  value: unknown,
): DetachedChatWindowRequest | null {
  if (!plainObject(value)) return null;
  const keys = Object.keys(value);
  if (
    keys.length !== 2
    || !keys.every((key) => key === "conversationId" || key === "title")
    || typeof value.conversationId !== "string"
    || !UUID_PATTERN.test(value.conversationId)
    || typeof value.title !== "string"
  ) return null;
  const title = value.title.trim();
  if (
    title.length === 0
    || title.length > 120
    || /[\0\r\n]/u.test(title)
  ) return null;
  return { conversationId: value.conversationId, title };
}

const MAIN_WINDOW_PROVIDER_IDS: Readonly<Record<ProviderId, true>> = {
  codex: true,
  claude: true,
  cursor: true,
  kimi: true,
  opencode: true,
  antigravity: true,
  grok: true,
  pi: true,
};
const BACKEND_PROFILE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u;
const MAX_TARGET_BRANCH_LENGTH = 255;

function exactTargetKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  return required.every((key) => Object.hasOwn(value, key))
    && Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
}

function uuidValue(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function targetBranch(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= MAX_TARGET_BRANCH_LENGTH
    && value.trim() === value
    && !/\p{Cc}/u.test(value);
}

function targetSettingsPage(value: unknown): value is SettingsSection {
  return typeof value === "string" && (SETTINGS_SECTION_IDS as readonly string[]).includes(value);
}

function targetProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && Object.hasOwn(MAIN_WINDOW_PROVIDER_IDS, value);
}

function targetAuthMethod(value: unknown): value is ProviderAuthMethod {
  return typeof value === "string" && (PROVIDER_AUTH_METHODS as readonly string[]).includes(value);
}

function parseNewChatCheckout(value: unknown): MainWindowNewChatCheckout | null {
  if (!plainObject(value)) return null;
  switch (value.kind) {
    case "branch":
      return exactTargetKeys(value, ["kind", "branch"]) && targetBranch(value.branch)
        ? { kind: "branch", branch: value.branch }
        : null;
    case "this-worktree":
      if (!exactTargetKeys(value, ["kind"], ["branch"])) return null;
      if (!Object.hasOwn(value, "branch")) return { kind: "this-worktree" };
      return targetBranch(value.branch) ? { kind: "this-worktree", branch: value.branch } : null;
    case "isolated-worktree":
      return exactTargetKeys(value, ["kind"]) ? { kind: "isolated-worktree" } : null;
    default:
      return null;
  }
}

export function parseMainWindowTarget(value: unknown): MainWindowTarget | null {
  if (!plainObject(value) || !Object.hasOwn(value, "kind")) return null;
  switch (value.kind) {
    case "conversation":
      if (!exactTargetKeys(value, ["kind", "conversationId"], ["asMainChat"]) || !uuidValue(value.conversationId)) return null;
      if (!Object.hasOwn(value, "asMainChat")) return { kind: "conversation", conversationId: value.conversationId };
      return value.asMainChat === true ? { kind: "conversation", conversationId: value.conversationId, asMainChat: true } : null;
    case "assistant-citation":
      return exactTargetKeys(value, ["kind", "citation"])
        && isAssistantCitation(value.citation)
        && uuidValue(value.citation.conversationId)
        ? { kind: "assistant-citation", citation: value.citation }
        : null;
    case "new-chat": {
      if (!exactTargetKeys(value, ["kind", "projectId"], ["checkout"]) || !uuidValue(value.projectId)) return null;
      if (!Object.hasOwn(value, "checkout")) return { kind: "new-chat", projectId: value.projectId };
      const checkout = parseNewChatCheckout(value.checkout);
      return checkout ? { kind: "new-chat", projectId: value.projectId, checkout } : null;
    }
    case "settings":
      if (!exactTargetKeys(value, ["kind"], ["page"])) return null;
      if (!Object.hasOwn(value, "page")) return { kind: "settings" };
      return targetSettingsPage(value.page) ? { kind: "settings", page: value.page } : null;
    case "project-settings":
      return exactTargetKeys(value, ["kind"]) ? { kind: "project-settings" } : null;
    case "provider-setup":
      if (!exactTargetKeys(value, ["kind", "providerId"], ["method"]) || !targetProviderId(value.providerId)) return null;
      if (!Object.hasOwn(value, "method")) return { kind: "provider-setup", providerId: value.providerId };
      return targetAuthMethod(value.method) && providerSupportsAuthMethod(value.providerId, value.method)
        ? { kind: "provider-setup", providerId: value.providerId, method: value.method }
        : null;
    case "backend-setup": {
      if (!exactTargetKeys(value, ["kind"], ["profileId", "panel"])) return null;
      const { profileId, panel } = value;
      const hasProfile = Object.hasOwn(value, "profileId");
      const hasPanel = Object.hasOwn(value, "panel");
      if (hasProfile && !(typeof profileId === "string" && BACKEND_PROFILE_ID_PATTERN.test(profileId))) return null;
      if (hasPanel && (!hasProfile || (panel !== "key" && panel !== "models"))) return null;
      return {
        kind: "backend-setup",
        ...(hasProfile ? { profileId: profileId as string } : {}),
        ...(hasPanel ? { panel: panel as "key" | "models" } : {}),
      };
    }
    case "diagnostics": {
      if (!exactTargetKeys(value, ["kind"], ["incidentId", "turnId"])) return null;
      const { incidentId, turnId } = value;
      const hasIncident = Object.hasOwn(value, "incidentId");
      const hasTurn = Object.hasOwn(value, "turnId");
      if ((hasIncident && !uuidValue(incidentId)) || (hasTurn && !uuidValue(turnId))) return null;
      return {
        kind: "diagnostics",
        ...(hasIncident ? { incidentId: incidentId as string } : {}),
        ...(hasTurn ? { turnId: turnId as string } : {}),
      };
    }
    case "usage-limits":
      return exactTargetKeys(value, ["kind"]) ? { kind: "usage-limits" } : null;
    default:
      return null;
  }
}

export function parseDetachedChatWindowOpenRequest(
  value: unknown,
): DetachedChatWindowOpenRequest | null {
  if (!plainObject(value) || Object.keys(value).length !== 4) return null;
  const request = parseDetachedChatWindowRequest({
    conversationId: value.conversationId,
    title: value.title,
  });
  const terminalIds = parseTerminalHandoffIds(value.terminalIds);
  if (
    !request
    || !terminalIds
    || typeof value.draft !== "string"
    || value.draft.length > MAX_CHAT_MESSAGE_CHARS
  ) return null;
  return { ...request, draft: value.draft, terminalIds };
}

export function parseDetachedChatDraftHandoff(
  value: unknown,
): DetachedChatDraftHandoff | null {
  if (
    !plainObject(value)
    || Object.keys(value).length !== 2
    || typeof value.conversationId !== "string"
    || !UUID_PATTERN.test(value.conversationId)
    || typeof value.draft !== "string"
    || value.draft.length > MAX_CHAT_MESSAGE_CHARS
  ) return null;
  return {
    conversationId: value.conversationId,
    draft: value.draft,
  };
}

export function parsePendingDetachedChatDraft(
  value: unknown,
): PendingDetachedChatDraft | null {
  if (!plainObject(value) || Object.keys(value).length !== 3) return null;
  const handoff = parseDetachedChatDraftHandoff({
    conversationId: value.conversationId,
    draft: value.draft,
  });
  if (
    !handoff
    || typeof value.handoffId !== "string"
    || !UUID_PATTERN.test(value.handoffId)
  ) return null;
  return { ...handoff, handoffId: value.handoffId };
}

export function parseDetachedChatDraftAcknowledgement(
  value: unknown,
): DetachedChatDraftAcknowledgement | null {
  if (
    !plainObject(value)
    || Object.keys(value).length !== 2
    || typeof value.conversationId !== "string"
    || !UUID_PATTERN.test(value.conversationId)
    || typeof value.handoffId !== "string"
    || !UUID_PATTERN.test(value.handoffId)
  ) return null;
  return {
    conversationId: value.conversationId,
    handoffId: value.handoffId,
  };
}

export function parseOpenProjectPathRequest(value: unknown): OpenProjectPathRequest | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const candidate = value as Partial<Record<keyof OpenProjectPathRequest, unknown>>;
  const keys = Object.keys(value);
  const hasConversationId = Object.prototype.hasOwnProperty.call(value, "conversationId");
  const hasEditor = Object.prototype.hasOwnProperty.call(value, "editor");
  const hasLine = Object.prototype.hasOwnProperty.call(value, "line");
  const hasColumn = Object.prototype.hasOwnProperty.call(value, "column");
  const allowedAction = candidate.action === "open-externally"
    || candidate.action === "reveal"
    || candidate.action === "open-in-editor";
  const expectedKeyCount = 3
    + Number(hasConversationId)
    + Number(hasEditor)
    + Number(hasLine)
    + Number(hasColumn);
  if (
    keys.length !== expectedKeyCount
    || !keys.every((key) =>
      key === "projectId"
      || key === "conversationId"
      || key === "relativePath"
      || key === "action"
      || key === "editor"
      || key === "line"
      || key === "column")
    || typeof candidate.projectId !== "string"
    || !UUID_PATTERN.test(candidate.projectId)
    || (hasConversationId && (typeof candidate.conversationId !== "string" || !UUID_PATTERN.test(candidate.conversationId)))
    || !isProjectRelativePath(candidate.relativePath)
    || !allowedAction
    || (candidate.action !== "open-in-editor" && (hasEditor || hasLine || hasColumn))
    || (hasEditor && !isEditorId(candidate.editor))
    || (hasLine && !isPositiveEditorInt(candidate.line))
    || (hasColumn && (!hasLine || !isPositiveEditorInt(candidate.column)))
  ) return null;
  return {
    projectId: candidate.projectId,
    ...(hasConversationId ? { conversationId: candidate.conversationId as string } : {}),
    relativePath: candidate.relativePath,
    action: candidate.action as ProjectPathAction,
    ...(hasEditor ? { editor: candidate.editor as EditorId } : {}),
    ...(hasLine ? { line: candidate.line as number } : {}),
    ...(hasColumn ? { column: candidate.column as number } : {}),
  };
}

interface PrivateConnectEnableRequest {
  enabled: boolean;
}

interface PrivateConnectPairingApprovalRequest {
  requestId: string;
  preset: PrivateConnectPreset;
  projectIds: string[];
  grants?: PrivateConnectConversationGrant[];
  grantDays: number;
}

interface PrivateConnectDeviceUpdateRequest {
  deviceId: string;
  preset: PrivateConnectPreset;
  projectIds: string[];
  grants?: PrivateConnectConversationGrant[];
  expiresAt: string;
}

export function parsePrivateConnectEnableRequest(value: unknown): PrivateConnectEnableRequest | null {
  return plainObject(value)
    && Object.keys(value).length === 1
    && typeof value.enabled === "boolean"
    ? { enabled: value.enabled }
    : null;
}

export function parsePrivateConnectPairingApprovalRequest(value: unknown): PrivateConnectPairingApprovalRequest | null {
  if (!plainObject(value)) return null;
  const keys = Object.keys(value);
  const hasGrants = Object.prototype.hasOwnProperty.call(value, "grants");
  if (
    keys.length !== (hasGrants ? 5 : 4)
    || !keys.every((key) => key === "requestId" || key === "preset" || key === "projectIds" || key === "grants" || key === "grantDays")
    || typeof value.requestId !== "string"
    || !UUID_PATTERN.test(value.requestId)
    || (value.preset !== "monitor" && value.preset !== "collaborate")
    || !boundedEntityIds(value.projectIds, 64)
    || (hasGrants && !privateConnectGrantList(value.grants))
    || typeof value.grantDays !== "number"
    || !Number.isInteger(value.grantDays)
    || value.grantDays < 1
    || value.grantDays > 90
  ) return null;
  return {
    requestId: value.requestId,
    preset: value.preset,
    projectIds: [...new Set(value.projectIds as string[])],
    ...(hasGrants ? { grants: value.grants as PrivateConnectConversationGrant[] } : {}),
    grantDays: value.grantDays,
  };
}

export function parsePrivateConnectDeviceUpdateRequest(value: unknown): PrivateConnectDeviceUpdateRequest | null {
  if (!plainObject(value)) return null;
  const keys = Object.keys(value);
  const hasGrants = Object.prototype.hasOwnProperty.call(value, "grants");
  if (
    keys.length !== (hasGrants ? 5 : 4)
    || !keys.every((key) => key === "deviceId" || key === "preset" || key === "projectIds" || key === "grants" || key === "expiresAt")
    || typeof value.deviceId !== "string"
    || !UUID_PATTERN.test(value.deviceId)
    || (value.preset !== "monitor" && value.preset !== "collaborate")
    || !boundedEntityIds(value.projectIds, 64)
    || (hasGrants && !privateConnectGrantList(value.grants))
    || typeof value.expiresAt !== "string"
    || !Number.isFinite(Date.parse(value.expiresAt))
  ) return null;
  return {
    deviceId: value.deviceId,
    preset: value.preset,
    projectIds: [...new Set(value.projectIds as string[])],
    ...(hasGrants ? { grants: value.grants as PrivateConnectConversationGrant[] } : {}),
    expiresAt: value.expiresAt,
  };
}

function privateConnectGrantList(value: unknown): value is PrivateConnectConversationGrant[] {
  if (!Array.isArray(value) || value.length > 64) return false;
  return value.every((candidate) => {
    if (!plainObject(candidate)) return false;
    const keys = Object.keys(candidate);
    return keys.length === 3
      && keys.every((key) => key === "projectId" || key === "conversationIds" || key === "includeFutureConversations")
      && boundedEntityId(candidate.projectId)
      && boundedEntityIds(
        candidate.conversationIds,
        PRIVATE_CONNECT_GRANT_LIMITS.conversationsPerProject,
      )
      && typeof candidate.includeFutureConversations === "boolean";
  });
}

function boundedEntityId(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 200;
}

function boundedEntityIds(value: unknown, maximum: number): value is string[] {
  if (!Array.isArray(value) || value.length > maximum) return false;
  for (const candidate of value) {
    if (!boundedEntityId(candidate)) return false;
  }
  return true;
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface LaunchProjectRequest {
  path: string;
  realPath: string | null;
}

export type CustomAgentExportResult =
  | { status: "exported" }
  | { status: "cancelled" }
  | { status: "rejected"; message: string };

export type CustomAgentImportResult =
  | { status: "imported"; agents: CustomAgentDraft[] }
  | { status: "cancelled" }
  | { status: "rejected"; message: string };

export interface DesktopBridge {
  /** Identifies the main workbench or one main-owned fixed-chat renderer. */
  getWindowContext: () => Promise<DesktopWindowContext>;
  /** Opens one native, fixed-conversation chat window or focuses its existing owner. */
  openDetachedChat: (
    request: DetachedChatWindowOpenRequest,
  ) => Promise<DetachedChatWindowOpenResult>;
  focusDetachedChat: (conversationId: string) => Promise<boolean>;
  getDetachedChatWindows: () => Promise<DetachedChatWindowSummary[]>;
  onDetachedChatWindowsChanged: (
    listener: (windows: DetachedChatWindowSummary[]) => void,
  ) => () => void;
  /** Receives only the draft returned by its conversation-bound popup. */
  onDetachedChatDraftChanged: (
    listener: (handoff: PendingDetachedChatDraft) => void,
  ) => () => void;
  /** Mirrors active popup text into the persistent workbench draft owner. */
  onDetachedChatDraftMirrored: (
    listener: (handoff: DetachedChatDraftHandoff) => void,
  ) => () => void;
  onDetachedChatTerminalHandoff: (
    listener: (handoff: DetachedChatTerminalHandoff) => void,
  ) => () => void;
  /** Hydrates draft handoffs missed while the workbench renderer was unavailable. */
  getPendingDetachedChatDrafts: () => Promise<PendingDetachedChatDraft[]>;
  /** Removes only the exact pending handoff already written by the workbench. */
  acknowledgeDetachedChatDraft: (
    acknowledgement: DetachedChatDraftAcknowledgement,
  ) => Promise<boolean>;
  /** Detached-renderer-only controls; the main process validates sender ownership. */
  setDetachedChatAlwaysOnTop: (
    alwaysOnTop: boolean,
  ) => Promise<DetachedChatWindowSummary>;
  retargetDetachedChat: (
    request: DetachedChatWindowRequest,
  ) => Promise<DetachedChatWindowSummary>;
  /** Explicitly returns the chat to the main workbench. Native close never docks it. */
  dockDetachedChat: (
    draft: string,
    terminalIds: readonly string[],
  ) => Promise<void>;
  openInMainWindow: (target: MainWindowTarget) => Promise<void>;
  onMainWindowTarget: (
    listener: (request: MainWindowTargetRequest) => void,
  ) => () => void;
  closeDetachedChat: (
    draft: string,
    terminalIds: readonly string[],
  ) => Promise<void>;
  /** Synchronously preserves the owned draft and terminals during native window teardown. */
  persistDetachedChatDraft: (draft: string, terminalIds: readonly string[]) => boolean;
  /** Mirrors coalesced popup edits and live terminals without performing a durable handoff. */
  mirrorDetachedChatDraft: (draft: string, terminalIds: readonly string[]) => boolean;
  getRuntimeConnection: (
    request?: RuntimeConnectionRequest,
  ) => Promise<RuntimeConnectionResult>;
  /** Wakes a reconnect attempt without exposing the runtime URL capability. */
  onRuntimeReady: (listener: () => void) => () => void;
  selectDirectory: () => Promise<string | null>;
  takeLaunchRequests: () => Promise<LaunchProjectRequest[]>;
  onLaunchRequest: (listener: () => void) => () => void;
  selectCodexExecutable: () => Promise<string | null>;
  /** Writes a bounded transcript-only recovery export chosen by the user. */
  exportRecoveryData: (
    options?: DatabaseRecoveryExportOptions,
  ) => Promise<DatabaseRecoveryExportResult>;
  /** Imports a strictly validated recovery export under fresh local identities. */
  importRecoveryData: () => Promise<DatabaseRecoveryImportResult>;
  /** Reveals Inertia's fixed local diagnostics directory; no caller-supplied path is accepted. */
  revealRuntimeLogs: () => Promise<string>;
  queryDiagnostics: (query: DiagnosticQuery) => Promise<DiagnosticPage>;
  copyDiagnostics: (query: DiagnosticQuery) => Promise<{ copied: boolean; count: number }>;
  exportDiagnostics: (query: DiagnosticQuery) => Promise<{ status: "exported" | "cancelled" }>;
  reportValidationDiagnostic: (report: RendererDiagnostic) => Promise<{ incidentId: string } | null>;
  setDiagnosticsCapture: (enabled: boolean) => Promise<{ enabled: boolean; since: string | null }>;
  clearDiagnostics: () => Promise<{ cleared: true }>;
  onDiagnosticsChanged: (listener: () => void) => () => void;
  /** Copies a fixed, allowlisted lifecycle summary. Prompts, source, paths, and credentials are excluded. */
  copyRuntimeDiagnosticReport: (
    lifecycle: RuntimeLifecycleDiagnosticSnapshot | null,
  ) => Promise<{ copied: boolean; eventCount: number }>;
  /** Writes renderer-visible text to the system clipboard; the hardened renderer session denies direct clipboard access. */
  copyText: (text: string) => Promise<boolean>;
  /** Checks the fixed release channel; unsupported packages remain manual-only. */
  checkAppUpdate: (force?: boolean) => Promise<AppUpdateStatus>;
  /** Downloads only an update already selected by the privileged updater service. */
  downloadAppUpdate: () => Promise<AppUpdateStatus>;
  cancelAppUpdateDownload: () => Promise<AppUpdateStatus>;
  /** Requests a guarded runtime shutdown and installs only after cleanup is confirmed. */
  installAppUpdate: () => Promise<AppUpdateStatus>;
  /** Canary-only: downloads and verifies the current immutable package before an update. */
  prepareCanaryRollback: () => Promise<CanaryRollbackStatus>;
  getCanaryRollbackStatus: () => Promise<CanaryRollbackStatus>;
  /** Canary-only: opens the retained, reverified last-known-good package with the OS. */
  openCanaryRollback: () => Promise<CanaryRollbackStatus>;
  /** Receives sanitized authoritative updater snapshots. */
  onAppUpdateStatus: (listener: (status: AppUpdateStatus) => void) => () => void;
  getReleaseHighlights: () => Promise<import("./release-highlights").ReleaseHighlightsStatus>;
  acknowledgeReleaseHighlights: () => Promise<import("./release-highlights").ReleaseHighlightsStatus>;
  /** Fetches authoritative release metadata and sends the latest comparison to Discord. */
  sendDiscordReleaseInfo: (
    request: SendDiscordReleaseInfoRequest,
  ) => Promise<SendDiscordReleaseInfoResult>;
  snapshot: (request: import("./snapshots").SnapshotRequest) => Promise<import("./snapshots").SnapshotState>;
  onSnapshot: (listener: (event: import("./snapshots").SnapshotDelivery) => void) => () => void;
  selectAttachments: (
    mode?: AttachmentPickerMode,
  ) => Promise<DesktopAttachmentImportSelection | null>;
  /** Opens one sender-owned import lifetime for a bounded renderer selection. */
  beginAttachmentImport: () => Promise<string>;
  importAttachments: (
    batchId: string,
    files: AttachmentImport[],
  ) => Promise<DesktopAttachment[]>;
  /** Commits only the exact capabilities synchronously adopted by Composer. */
  commitAttachmentImport: (
    batchId: string,
    adoptedAttachmentIds: string[],
  ) => Promise<void>;
  /** Rolls back every uncommitted capability in the selection. */
  cancelAttachmentImport: (batchId: string) => Promise<void>;
  /** Copies one retained attachment into a fresh import lease; bytes stay in main. */
  reattachAttachment: (
    request: ReattachAttachmentRequest,
  ) => Promise<DesktopAttachmentImportSelection>;
  /** Pins one exact send request across the renderer/runtime IPC handoff. */
  prepareAttachmentHandoff: (request: {
    requestId: string;
    attachmentIds: string[];
  }) => Promise<void>;
  /** Drops an unused handoff without deleting attachments retained for retry. */
  finishAttachmentHandoff: (requestId: string) => Promise<void>;
  /** Releases an unsent temporary attachment and its privileged preview registration. */
  releaseAttachment: (id: string) => Promise<void>;
  /** Opens only a revalidated opaque PDF attachment in the platform's default app. */
  openAttachmentExternally: (id: string) => Promise<void>;
  /** Internal file selection stays in the renderer; only scoped OS actions cross this bridge. */
  openProjectPath: (request: OpenProjectPathRequest) => Promise<string>;
  getAvailableEditors: (request?: GetAvailableEditorsRequest) => Promise<DetectedEditor[]>;
  openExternal: (url: string) => Promise<void>;
  showContextMenu: (request: ContextMenuRequest) => Promise<ContextMenuAction | null>;
  /** Shows a generic privacy-safe notification; prompt and output text are never accepted. */
  showThreadNotification: (request: DesktopNotificationRequest) => Promise<boolean>;
  importCompletionSound: (keep: readonly string[]) => Promise<CompletionSoundImport>;
  readCompletionSound: (file: string) => Promise<Uint8Array | null>;
  removeCompletionSound: (file: string) => Promise<void>;
  exportCustomAgents: (payload: CustomAgentExport) => Promise<CustomAgentExportResult>;
  importCustomAgents: () => Promise<CustomAgentImportResult>;
  onThreadNotificationActivated: (listener: (conversationId: string) => void) => () => void;
  /** Samples aggregate local app resource use and fixed Inertia-owned storage paths. */
  getAppHealth: () => Promise<AppHealthSnapshot>;
  /** Clears Chromium's recreatable HTTP cache only; user data and provider state are untouched. */
  clearAppCache: () => Promise<AppHealthSnapshot>;
  /** Registers the visible chat as a Browser owner and returns its current shared state. */
  previewConnect: (request: {
    ownerId: string;
    contextId: string;
    connectionId: string;
  }) => Promise<PreviewState>;
  previewNavigate: (request: {
    ownerId: string;
    contextId: string;
    url: string;
  }) => Promise<PreviewState>;
  previewCommand: (request: {
    ownerId: string;
    contextId: string;
    action: "back" | "forward" | "reload" | "viewport" | "pick-start" | "pick-cancel" | "pick-submit";
    viewport?: AgentBrowserViewportRequest;
    comment?: string;
  }) => Promise<PreviewState>;
  previewTab: (request: {
    ownerId: string;
    contextId: string;
    action: "open" | "activate" | "close";
    tabId?: string;
    url?: string;
  }) => Promise<PreviewState>;
  previewSetBounds: (request: {
    ownerId: string;
    contextId: string;
    connectionId: string;
    bounds: PreviewBounds | null;
  }) => Promise<void>;
  previewClose: (request: {
    ownerId: string;
    contextId: string;
    connectionId: string;
  }) => Promise<void>;
  /** Requests native approval to inspect one exact bounded local screenshot. */
  previewInspectEvidenceImage: (request: {
    ownerId: string;
    contextId: string;
    evidenceId: string;
  }) => Promise<boolean>;
  /** Subscribes to navigation initiated inside an owned desktop preview. */
  onPreviewState: (listener: (state: PreviewStateUpdate) => void) => () => void;
  onPreviewAnnotation: (
    listener: (event: import("./preview-annotation").PreviewAnnotationDelivery) => void,
  ) => () => void;
  syncThemePreference: (preference: "system" | "light" | "dark") => Promise<void>;
  /** The keys the app shortcuts are bound to, which a focused Browser page hands back to the app. */
  syncAppShortcutKeys: (keys: readonly AppShortcutKey[]) => Promise<void>;
  /** Writes directly to Electron's privileged credential vault; plaintext is never returned. */
  setBackendCredential: (request: SetBackendCredentialRequest) => Promise<BackendCredentialState>;
  clearBackendCredential: (request: BackendCredentialProfileRequest) => Promise<BackendCredentialState>;
  getBackendCredentialState: (request: BackendCredentialProfileRequest) => Promise<BackendCredentialState>;
  saveAgentSecret: (request: SaveAgentSecretRequest) => Promise<SaveAgentSecretResult>;
  getPrivateConnectState: () => Promise<PrivateConnectStateView>;
  onPrivateConnectState: (listener: (state: PrivateConnectStateView) => void) => () => void;
  setPrivateConnectEnabled: (request: PrivateConnectEnableRequest) => Promise<PrivateConnectStateView>;
  createPrivateConnectInvitation: () => Promise<{ url: string; expiresAt: string }>;
  approvePrivateConnectPairing: (request: PrivateConnectPairingApprovalRequest) => Promise<PrivateConnectStateView>;
  denyPrivateConnectPairing: (requestId: string) => Promise<PrivateConnectStateView>;
  revokePrivateConnectDevice: (deviceId: string) => Promise<PrivateConnectStateView>;
  updatePrivateConnectDevice: (request: PrivateConnectDeviceUpdateRequest) => Promise<PrivateConnectStateView>;
  getPlatform: () => string;
}

declare global {
  interface Window {
    inertia: DesktopBridge;
  }
}
import type {
  BackendCredentialProfileRequest,
  BackendCredentialState,
  SetBackendCredentialRequest,
} from "./backend-credentials";
import type { SaveAgentSecretRequest, SaveAgentSecretResult } from "./agent-secrets";
