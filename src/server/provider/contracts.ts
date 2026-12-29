import type { ZodType } from "zod";

import type {
  PosixCleanupDiagnostic,
  PosixCleanupFailureReason,
} from "../posix-cleanup-diagnostics";

import type {
  AgentGoalStatus,
  ContinuationIdentity,
  HarnessBackendCompatibility,
  KnownHarnessId,
  ModelBackendProfile,
  ModelSelection,
  ProviderModel,
  ProviderRateLimit,
  ProviderSlashCommand,
  ProviderSkillInput,
  ProviderUpdateRequirement,
  SubagentModelSource,
  SubagentTaskEffort,
  SubagentTaskKind,
  SubagentTaskStep,
  SubagentTaskUsage,
  SubagentTraceStatus,
  ThreadUsageSnapshot,
} from "../../shared/contracts";
import type { BackendCompatibilityProbeResult } from "../../shared/backend-probe";
import type { ProviderAccountKind } from "../../shared/provider";
import type { TurnFailureKind } from "../../shared/turn-lifecycle";
import type { OrchestrationRunFailureCode } from "../../shared/orchestration-v2";
import type {
  AgentApprovalDecision,
  AgentApprovalPermissionRoot,
  AgentApprovalRequest,
  AgentInputRequest,
  AgentPlanStep,
} from "./interactions";

export const PROVIDER_IDS = [
  "codex",
  "claude",
  "cursor",
  "kimi",
  "opencode",
  "antigravity",
  "grok",
  "pi",
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];
export type ProviderInteractionMode = "build" | "plan";
export type ProviderAccessMode = "full" | "supervised" | "auto-edit";
export type ProviderInstallState = "checking" | "installed" | "not-installed" | "unresponsive" | "recovery-required" | "error";
export type ProviderAuthState = "checking" | "authenticated" | "unauthenticated" | "configured" | "unknown" | "error";

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  command: string;
}

export interface ProviderDetection {
  provider: ProviderInfo;
  available: boolean;
  version?: string;
  executable?: string;
  installState: ProviderInstallState;
  authState: ProviderAuthState;
  accountKind?: ProviderAccountKind;
  canRun: boolean;
  updateRequired?: ProviderUpdateRequirement;
  /** Exact executable/version protocol probes succeeded independently of auth. */
  protocolVerified?: boolean;
  /** Fixed probe owner completion; false poisons clean runtime shutdown. */
  cleanupConfirmed: boolean;
  cleanupDiagnostic?: PosixCleanupDiagnostic;
  probeTimedOut?: boolean;
  probeLatencyMs?: number;
  statusMessage?: string;
}

export interface ProviderDetectionOptions {
  command?: string;
  cwd?: string;
  dataDirectory?: string;
  timeoutMs?: number;
  refreshEnvironment?: boolean;
  /** Installation/protocol readiness only; never probes or forwards credentials. */
  probeAuthentication?: boolean;
  /** Cancels owned discovery processes and resolves only after their cleanup settles. */
  signal?: AbortSignal;
}

export interface ProviderCustomAgentInput {
  nativeName: string;
  description: string;
  instructions: string;
  skills: readonly string[];
}

interface ProviderRunRequest {
  /** Native discovery/event compatibility projection; never used for routing. */
  providerId: ProviderId;
  harnessId: KnownHarnessId;
  backendProfile: ModelBackendProfile;
  backendCompatibility: HarnessBackendCompatibility;
  modelSelection: ModelSelection;
  continuationIdentity: ContinuationIdentity;
  /** Caller-owned immutable run identity. */
  runId: string;
  /** Caller-owned immutable turn or control-operation identity. */
  turnId: string;
  cwd: string;
  prompt: string;
  /** @deprecated Compatibility projections of modelSelection. */
  model?: string;
  reasoningEffort?: string;
  interactionMode: ProviderInteractionMode;
  access: ProviderAccessMode;
  sessionId?: string;
  /**
   * The checkout `sessionId` was first recorded in, when it is not `cwd` (the
   * chat moved there with its native session). A harness whose native store is
   * keyed by checkout reads the session from that checkout's store and runs it
   * in `cwd` (Cursor SDK; T3 `cursorStoreCwd`). Other harnesses ignore it.
   */
  sessionOriginCwd?: string;
  nativeContinuation?: import("./native-conversation-operations").NativeConversationContinuation;
  /**
   * Exact native Fast value advertised for the selected model. Presence means
   * both Fast and Standard can be requested explicitly and must be attested by
   * the provider. Omitted for older or unsupported routes.
   */
  supportedFastMode?: "priority" | "fast";
  /** Explicit native-session speed change; absent on first sessions. */
  performanceModeTransition?: "to-fast" | "to-standard";
  imagePaths?: readonly string[];
  attachmentReadRoots?: readonly string[];
  skills?: readonly ProviderSkillInput[];
  customAgent?: ProviderCustomAgentInput;
  /**
   * Privileged Codex-only launch mode for a user-authored native goal. The
   * App Server owns the automatic turns started by this mutation; `prompt`
   * remains the durable visible request label and is not sent as a turn.
   */
  goalStart?: {
    objective?: string;
    tokenBudget?: number | null;
  };
  /** Saved evidence used only to keep a resumed Codex run alive long enough
   * for an active goal's provider-authored continuation to start. */
  goalContinuationExpected?: boolean;
  /**
   * Optional user-configured spend ceiling for this run, in USD (finite,
   * > 0, <= 10,000). Only Claude Agent SDK routes to Anthropic honor it (the
   * built-in Anthropic backend and the official Anthropic API key endpoint),
   * as the SDK `maxBudgetUsd` query option, and subagent usage counts toward
   * it. Every other harness or backend ignores it. Absent means no limit.
   */
  maxBudgetUsd?: number;
  autoCompactWindow?: number;
  autoCompactTokenLimit?: number;
  readOnlyProfile?: "watcher";
  toolPolicy?: "none";
  /**
   * The chat leaves Etendo/Openbravo build, database update and deploy actions
   * to the user. Harnesses that see a shell command before it runs refuse
   * matching commands (see src/server/erp/erp-build-command-matcher.ts).
   */
  erpBuildGuard?: true;
  systemInstruction?: string;
  sessionInstruction?: string;
  /** Provider-owned control operation that must never become a durable turn. */
  operation?: {
    kind: "compact";
    instruction?: string;
  };
}

export type ProviderRunInput = ProviderRunRequest & { conversationId: string };

const ISOLATED_PROVIDER_CONVERSATION_MARKER = ":isolated:";

export function isolatedProviderConversationId(conversationId: string, taskId: string): string {
  return `${conversationId}${ISOLATED_PROVIDER_CONVERSATION_MARKER}${taskId}`;
}

export function isIsolatedProviderConversationId(conversationId: string): boolean {
  return conversationId.includes(ISOLATED_PROVIDER_CONVERSATION_MARKER);
}

/**
 * Privileged input for one parent-turn follow-up. Local image paths never
 * cross the runtime/renderer boundary and are valid only for the exact live
 * provider run that admitted them.
 */
export interface ProviderSteerInput {
  content: string;
  imagePaths: readonly string[];
  /**
   * Inertia's identity for this follow-up. A harness that learns the provider
   * dropped an accepted follow-up unread names it in
   * `ProviderRunResult.unreadFollowUps` by this id.
   */
  steerId?: string;
}

export class ProviderSteerDeliveryUnknownError extends Error {
  constructor(readonly turnEnded = false) {
    super("The provider did not confirm whether it admitted the follow-up.");
    this.name = "ProviderSteerDeliveryUnknownError";
  }
}

export type ProviderRunStatus =
  | "starting"
  | "running"
  | "delegated"
  | "retrying"
  | "cancelling"
  | "completed"
  | "failed"
  | "cancelled";

export const PROVIDER_FAILURE_REASONS = [
  "protocol-overflow",
  "malformed-protocol",
  "process-exit",
  "process-signal",
  "rpc-timeout",
  "goal-continuation-timeout",
  "provider-error",
  "codex-error",
  "transport-closed",
] as const;

export type ProviderFailureReason = (typeof PROVIDER_FAILURE_REASONS)[number];

export interface ProviderRunFailure {
  reason: ProviderFailureReason;
  /** Safe user-facing summary. */
  message: string;
  /** Bounded, scrubbed diagnostic exposed only through Technical details. */
  technicalDetail?: string;
  phase?: string;
  terminalEvent?: string;
  activityId?: string;
  sessionUnavailable?: true;
  /**
   * With `sessionUnavailable`: the provider could not find the session from this cwd, yet its stored copy is
   * still in the provider's home under another folder (Claude Code older than its moved-cwd lookup). The
   * session is not gone, only out of this provider's reach here.
   */
  sessionStoredElsewhere?: true;
  resumeRejected?: true;
  /**
   * Definite: the provider refused before the request reached the native
   * session, so no prompt, handoff or rollback cursor was delivered.
   */
  notDelivered?: true;
  usageLimited?: true;
  failureKind?: TurnFailureKind;
  /**
   * A provider failure code the next turn acts on, classified from the provider's own error
   * (T3 `OrchestrationV2ProviderFailure.code`). `message` is then the code's safe summary.
   */
  code?: OrchestrationRunFailureCode;
}

/**
 * What the provider layer asserts about the rejected attempt when it asks for
 * a fresh session: its process tree has ended (cleanup was confirmed).
 */
export interface ProviderFreshSessionPrior {
  readonly priorCleanup: "confirmed";
  /** Copied from the rejected attempt's failure (`ProviderRunFailure.sessionStoredElsewhere`). */
  readonly sessionStoredElsewhere?: true;
}

export interface ProviderFreshSessionFallback {
  prompt: string;
  /**
   * Receives the replacement attempt's events. Without it they go to the
   * run's `onEvent`, as the rejected attempt's did.
   */
  onEvent?: (event: ProviderEvent) => void;
  /** Native delivery of the replacement's restored history, bound to the replacement attempt. */
  historyInjection?: ProviderHistoryInjection;
}

/** The largest restored history a harness may inject, as JSON bytes: the portable history budget's cap. */
export const MAX_HISTORY_INJECTION_BYTES = 64_000;

/** One raw Responses API message item of restored history (T3 `historyResponseItems`). */
export interface ProviderHistoryResponseItem {
  type: "message";
  role: "user" | "assistant";
  content: [{ type: "input_text" | "output_text"; text: string }];
}

/**
 * Process-local, exact-attempt authority to deliver a turn's restored history
 * natively (capability `history-injection`; T3 `injectHistory`). The prompt the
 * run carries keeps the history inline; a harness that injects sends `prompt`
 * instead. Each step commits durably before it returns and returns false when
 * nothing was recorded, so a harness never injects or starts a turn the record
 * does not describe.
 */
export interface ProviderHistoryInjection {
  /** The coverage context as a user item, then one labelled item per historical item; at most 64,000 JSON bytes. */
  readonly items: readonly ProviderHistoryResponseItem[];
  /** The turn's prompt without its restored-history block. */
  readonly prompt: string;
  /** Before the request. False: send nothing and keep the history inline. */
  begin(): boolean;
  /** The provider accepted the items; before the turn starts. False: start no turn. */
  delivered(): boolean;
  /** The provider does not know the method and changed nothing: the history goes inline in this turn. */
  unsupported(): boolean;
}

export type ProviderBackgroundWork = "none" | "pending";

export interface ProviderBackgroundWorkSession {
  conversationId: string;
  providerId: ProviderId;
  harnessId: string;
  nativeSessionId: string;
}

export interface ProviderBackgroundWorkProbe {
  pendingBackgroundWork?(session: ProviderBackgroundWorkSession): ProviderBackgroundWork;
}

export function providerBackgroundWork(
  probe: ProviderBackgroundWorkProbe,
  session: ProviderBackgroundWorkSession,
): ProviderBackgroundWork {
  return probe.pendingBackgroundWork?.(session) ?? "none";
}

export interface ProviderEventBase {
  providerId: ProviderId;
  /** The caller's exact conversation identifier. */
  conversationId: string;
  /** Exact caller-owned run identity. */
  runId: string;
  /** Exact caller-owned turn or control-operation identity. */
  turnId: string;
}

export interface ProviderTextEvent extends ProviderEventBase {
  type: "text";
  text: string;
  /** Stable provider-owned identity for text that may later be corrected. */
  itemId?: string;
}

/**
 * Authoritative replacement for all assistant text emitted by this active
 * turn so far. Providers emit this only after applying an identified item
 * correction/removal to their own bounded ordered projection.
 */
export interface ProviderTextSnapshotEvent extends ProviderEventBase {
  type: "text-snapshot";
  itemId: string;
  text: string;
  /**
   * `segment`: `text` replaces only the open assistant segment (the provider message being streamed), as when
   * Pi starts a text block again (T3 4ecbe5508). Earlier segments and their place in the turn stay as they are.
   */
  scope?: "segment";
}

export interface ProviderTextBoundaryEvent extends ProviderEventBase {
  type: "text-boundary";
}

export type ProviderActivityKind = "system" | "turn" | "tool" | "command" | "reasoning";
export type ProviderActivityPhase = "started" | "completed" | "failed" | "info";

export interface ProviderActivityEvent extends ProviderEventBase {
  type: "activity";
  kind: ProviderActivityKind;
  phase: ProviderActivityPhase;
  label: string;
  /** Official provider item/call identity when the transport exposes one. */
  activityId?: string;
  /** Bounded, scrubbed technical input/output; never assistant prose. */
  detail?: string;
  outputDelta?: string;
  fileMutation?: true;
}

export interface ProviderStatusEvent extends ProviderEventBase {
  type: "status";
  status: ProviderRunStatus;
  /** Bounded provider-native phase; never used as a cross-provider synonym. */
  providerState?: string;
  message?: string;
  /**
   * On a `failed` or `cancelled` status only: the provider dropped this turn's prompt before keeping it in its
   * native history, whatever output it streamed (T3 `promptDropped`; Cursor SDK: the run saved no checkpoint).
   * Settlement then treats the turn as not delivered. It travels on the terminal status event, which the harness
   * emits before its result, so it arrives even when a Stop already asked for the turn's end.
   */
  promptDropped?: true;
}

export interface ProviderSessionEvent extends ProviderEventBase {
  type: "session";
  sessionId: string;
  /**
   * The run's resumed session, when the harness continues a copy of it made in the run's checkout instead
   * (Pi keeps the checkout a session was created in). The copy holds the same history, so the runtime moves the
   * resumed session's backing and coverage to it. Only the first session event of a run carries it.
   */
  forkedFrom?: string;
}

/** Provider-authored inclusive history anchor; null means unproved, never an inferred application ID. */
export interface ProviderNativeBoundaryEvent extends ProviderEventBase {
  type: "native-boundary";
  nativeConversationId: string;
  nativeSessionId: string | null;
  nativeTurnId: string | null;
  persistedHeadId: string | null;
  phase: "started" | "settled";
}

export interface ProviderSessionTitleEvent extends ProviderEventBase {
  type: "session-title";
  sessionId: string;
  title: string;
}

export interface ProviderApprovalEvent extends ProviderEventBase {
  type: "approval";
  request: AgentApprovalRequest;
}

export interface ProviderApprovalResolvedEvent extends ProviderEventBase {
  type: "approval-resolved";
  requestId: string;
  decision: AgentApprovalDecision | "cancelled";
}

export interface ProviderInputEvent extends ProviderEventBase {
  type: "input";
  request: AgentInputRequest;
}

export interface ProviderInputResolvedEvent extends ProviderEventBase {
  type: "input-resolved";
  requestId: string;
}

export interface ProviderPlanEvent extends ProviderEventBase {
  type: "plan";
  explanation: string | null;
  steps: AgentPlanStep[];
  handoff?: true;
}

export interface ProviderGoalSnapshot {
  objective: string;
  status: AgentGoalStatus;
  tokenBudget: number | null;
  tokensUsed: number;
  timeUsedSeconds: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderGoalMutation {
  objective?: string;
  status: AgentGoalStatus;
  tokenBudget?: number | null;
}

/** A provider-authored update to the current goal for one native session. */
export interface ProviderGoalUpdatedEvent extends ProviderEventBase {
  type: "goal-updated";
  sessionId: string;
  goal: ProviderGoalSnapshot;
}

/** A provider-authored removal of the current goal for one native session. */
export interface ProviderGoalClearedEvent extends ProviderEventBase {
  type: "goal-cleared";
  sessionId: string;
}

export interface ProviderReasoningEvent extends ProviderEventBase {
  type: "reasoning-summary";
  text: string;
  /**
   * `text` is the run's whole reasoning so far and replaces what streamed, as when Pi starts a thinking block
   * again (T3 4ecbe5508). Without it, `text` is appended.
   */
  replace?: true;
}

export interface ProviderUsageEvent extends ProviderEventBase {
  type: "usage";
  usage: Omit<ThreadUsageSnapshot, "conversationId" | "turnId" | "updatedAt">;
}

export interface ProviderMetadataEvent extends ProviderEventBase {
  type: "metadata";
  metadata: {
    models?: ProviderModel[];
    rateLimits?: ProviderRateLimit[];
    commands?: ProviderSlashCommand[];
    executedModel?: string;
  };
  source: "provider" | "session";
  /** False denotes a sparse update that must merge by stable item id. */
  complete: boolean;
}

/**
 * A provider-authored delegated-agent state transition. Adapters only emit
 * allowlisted fields with exact transport identities; raw provider payloads
 * never cross this boundary.
 */
export interface ProviderSubagentEvent extends ProviderEventBase {
  type: "subagent";
  sequence: number;
  providerTaskId: string | null;
  providerAgentId: string | null;
  parentProviderAgentId: string | null;
  parentProviderToolUseId: string | null;
  providerToolUseId: string | null;
  providerRole: string | null;
  providerName: string | null;
  /** Exact provider-authored state; absent for activity-derived updates. */
  providerStatus?: string | null;
  status: SubagentTraceStatus;
  /** Whether the provider still considers this delegated work live. */
  isLive: boolean;
  /** The provider started a new turn on work it had already settled. */
  revived?: boolean;
  description: string | null;
  progress: string | null;
  result: string | null;
  model?: string;
  activity?: string;
  usage?: SubagentTaskUsage;
  toolUseCount?: number;
  durationMs?: number;
  /** Absent leaves the source unknown; a requested hint never replaces an observed model. */
  modelSource?: SubagentModelSource;
  /** Absent means a delegated agent. */
  taskKind?: SubagentTaskKind;
  background?: boolean;
  /** Raw shell command; scrubbed and bounded at the persistence boundary. */
  command?: string;
  effort?: SubagentTaskEffort;
  /** The most recent tool steps; replaces any earlier snapshot. */
  steps?: SubagentTaskStep[];
  /**
   * Resolved by the turn runtime from providerToolUseId; adapters never set
   * this because they do not know Inertia's timeline row identities.
   */
  activityId?: string;
}

export type ProviderEvent =
  | ProviderTextEvent
  | ProviderTextSnapshotEvent
  | ProviderTextBoundaryEvent
  | ProviderActivityEvent
  | ProviderStatusEvent
  | ProviderSessionEvent
  | ProviderNativeBoundaryEvent
  | ProviderSessionTitleEvent
  | ProviderApprovalEvent
  | ProviderApprovalResolvedEvent
  | ProviderInputEvent
  | ProviderInputResolvedEvent
  | ProviderPlanEvent
  | ProviderGoalUpdatedEvent
  | ProviderGoalClearedEvent
  | ProviderReasoningEvent
  | ProviderUsageEvent
  | ProviderMetadataEvent
  | ProviderSubagentEvent;

export interface ProviderRunCallbacks {
  /** Fires only after the selected harness has synchronously accepted the run. */
  onStarted?: () => void;
  freshSessionFallback?: (prior: ProviderFreshSessionPrior) => ProviderFreshSessionFallback | null;
  onEvent?: (event: ProviderEvent) => void;
  onText?: (event: ProviderTextEvent) => void;
  onTextSnapshot?: (event: ProviderTextSnapshotEvent) => void;
  onActivity?: (event: ProviderActivityEvent) => void;
  onStatus?: (event: ProviderStatusEvent) => void;
  onSession?: (event: ProviderSessionEvent) => void;
  onApproval?: (event: ProviderApprovalEvent) => void;
  onApprovalResolved?: (event: ProviderApprovalResolvedEvent) => void;
  onInput?: (event: ProviderInputEvent) => void;
  onInputResolved?: (event: ProviderInputResolvedEvent) => void;
  onPlan?: (event: ProviderPlanEvent) => void;
  onGoalUpdated?: (event: ProviderGoalUpdatedEvent) => void;
  onGoalCleared?: (event: ProviderGoalClearedEvent) => void;
  onReasoning?: (event: ProviderReasoningEvent) => void;
  onUsage?: (event: ProviderUsageEvent) => void;
  onMetadata?: (event: ProviderMetadataEvent) => void;
  onSubagent?: (event: ProviderSubagentEvent) => void;
  /** Process-local, exact-turn authority for audited Inertia host tools. */
  hostTools?: ProviderHostToolBridge;
  /** Offered to the harness only where `history-injection` can be negotiated for the run. */
  historyInjection?: ProviderHistoryInjection;
}

export const INERTIA_TOOL_SEARCH = "inertia_tool_search";
export const INERTIA_TOOL_CALL = "inertia_tool_call";

export interface ProviderHostToolDefinition {
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
  /** Process-local validator that must accept exactly what inputSchema advertises. */
  inputValidator?: ZodType<Record<string, unknown>>;
  readOnly: boolean;
  destructive?: boolean;
  idempotent?: boolean;
  exposure?: "eager" | "deferred";
  /**
   * Claude Code must never defer this tool behind its tool search. Claude's
   * tools/list then carries `_meta["anthropic/alwaysLoad"]`; other transports
   * have no deferral and advertise the tool unchanged.
   */
  alwaysLoad?: boolean;
}

export type ProviderHostToolApprovalDecision = AgentApprovalDecision | "timeout";

export interface ProviderHostToolApprovalRequest {
  scope?: "turn";
  title: string;
  detail: string;
  reason: string;
  permissionRoots: AgentApprovalPermissionRoot[];
}

export interface ProviderHostToolCall {
  providerThreadId: string;
  providerTurnId: string;
  imageInputAvailable?: boolean;
  toolCallId: string;
  providerItemId?: string;
  tool: string;
  arguments: unknown;
  signal: AbortSignal;
  requestApproval(
    request: ProviderHostToolApprovalRequest,
  ): Promise<ProviderHostToolApprovalDecision>;
}

export interface ProviderHostToolImage {
  mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  /** Base64 without a data-URL prefix. */
  data: string;
}

export interface ProviderHostToolResult {
  success: boolean;
  /** Bounded model-visible JSON or plain text. */
  text: string;
  /** Optional bounded host-owned images returned directly to the model. */
  images?: readonly ProviderHostToolImage[];
}

/** Owned by one exact active Inertia run; never persisted or provider-authored. */
export interface ProviderHostToolBridge {
  readonly definitions: readonly ProviderHostToolDefinition[];
  readonly retiredToolNames?: ReadonlySet<string>;
  /**
   * The hidden prompt instructions this turn carries only because the bridge
   * is offered. A harness that cannot attach the bridge withholds them.
   */
  readonly instructions?: readonly { readonly label: string; readonly text: string }[];
  invoke(call: ProviderHostToolCall): Promise<ProviderHostToolResult>;
}

export function providerHostToolAccepted(
  bridge: ProviderHostToolBridge,
  tool: string,
): boolean {
  return bridge.definitions.some(({ name }) => name === tool)
    || bridge.retiredToolNames?.has(tool) === true;
}

const MAX_LISTED_HOST_TOOL_NAMES = 32;
const MAX_SUGGESTION_DISTANCE = 3;
const ECHOABLE_HOST_TOOL_NAME = /^[A-Za-z0-9_.:-]{1,128}$/u;
export const UNSAFE_HOST_TOOL_NAME_CHARACTERS = /[\u0000-\u001f\u007f\u2028\u2029]/u;

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        previous[column]! + 1,
        current[column - 1]! + 1,
        previous[column - 1]! + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length]!;
}

export function unknownProviderHostToolMessage(
  bridge: ProviderHostToolBridge,
  tool: string,
): string {
  const names = bridge.definitions.map(({ name }) => name);
  if (names.length === 0) return "Unknown Inertia tool; this chat has no Inertia tools.";
  const suffix = names.find((name) => tool.endsWith(`__${name}`));
  const nearest = names
    .map((name) => ({ name, distance: editDistance(tool, name) }))
    .sort((left, right) => left.distance - right.distance)[0]!;
  const suggestion = suffix ?? (nearest.distance <= MAX_SUGGESTION_DISTANCE ? nearest.name : undefined);
  const unknown = suggestion && ECHOABLE_HOST_TOOL_NAME.test(tool) ? `Unknown Inertia tool ${tool}` : "Unknown Inertia tool";
  const listed = names.slice(0, MAX_LISTED_HOST_TOOL_NAMES).join(", ");
  const more = names.length > MAX_LISTED_HOST_TOOL_NAMES ? ", …" : "";
  return `${unknown}.${suggestion ? ` Did you mean ${suggestion}?` : ""} Available: ${listed}${more}.`;
}

export type ProviderTerminalOutcome =
  | { outcome: "completed"; reason: "provider-completed" }
  | { outcome: "cancelled"; reason: "provider-cancelled" }
  | { outcome: "failed"; reason: ProviderFailureReason };

export interface ProviderRunIdentity {
  providerId: ProviderId;
  conversationId: string;
  runId: string;
  turnId: string;
}

export const REVIEW_ROUTE_MISMATCH = "The reviewer reported a different model or effort. Its findings were discarded.";

export interface ProviderRunResult extends ProviderRunIdentity {
  status: "completed" | "failed" | "cancelled";
  /** Structured terminal truth. Its outcome must equal status. */
  terminalReason: ProviderTerminalOutcome;
  sessionId?: string;
  text: string;
  textTruncated: boolean;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  error?: string;
  failure?: ProviderRunFailure;
  sessionInstructionApplied?: false;
  /**
   * Steer outcome for accepted follow-ups the provider never read: it
   * cancelled, discarded or refused them before reading, or its process ended
   * first (T3 `e8c4824b7`). Each is a `ProviderSteerInput.steerId`. The
   * runtime sends them as the next turn instead of crediting them to this one.
   * Never reported for a run the user stopped: Stop drops them.
   */
  unreadFollowUps?: string[];
  /**
   * Why the provider itself stopped a run that did not fail (T3 `turn.terminal.reason`). Only Codex reports it: a
   * hook that stopped the turn, which Codex ends completed or interrupted. Bounded, sanitized provider text; never
   * set on a failed run or on one the user stopped.
   */
  providerStopReason?: string;
  executedModel?: string;
  /** True only after authoritative complete process-tree cleanup. */
  cleanupConfirmed: boolean;
  cleanupConfirmation?: Promise<boolean>;
  cleanupReason?: PosixCleanupFailureReason;
}

export function providerRunIdentity(
  input: Pick<ProviderRunInput, "providerId" | "conversationId" | "runId" | "turnId">,
): ProviderRunIdentity {
  return {
    providerId: input.providerId,
    conversationId: input.conversationId,
    runId: input.runId,
    turnId: input.turnId,
  };
}

export function providerTerminalOutcome(
  status: ProviderRunResult["status"],
  failure?: ProviderRunFailure,
): ProviderTerminalOutcome {
  if (status === "completed") {
    return { outcome: "completed", reason: "provider-completed" };
  }
  if (status === "cancelled") {
    return { outcome: "cancelled", reason: "provider-cancelled" };
  }
  return { outcome: "failed", reason: failure?.reason ?? "provider-error" };
}

export function providerRunTerminal(
  input: Pick<ProviderRunInput, "providerId" | "conversationId" | "runId" | "turnId">,
  status: ProviderRunResult["status"],
  failure?: ProviderRunFailure,
): Pick<
  ProviderRunResult,
  "providerId" | "conversationId" | "runId" | "turnId" | "status" | "terminalReason"
> {
  return {
    ...providerRunIdentity(input),
    status,
    terminalReason: providerTerminalOutcome(status, failure),
  };
}

export function hasExactProviderRunIdentity(
  value: unknown,
  expected: ProviderRunIdentity,
): value is ProviderRunIdentity {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return candidate.providerId === expected.providerId
    && candidate.conversationId === expected.conversationId
    && candidate.runId === expected.runId
    && candidate.turnId === expected.turnId;
}

export function hasConsistentProviderTerminalOutcome(
  result: unknown,
): boolean {
  if (typeof result !== "object" || result === null) return false;
  const candidate = result as Record<string, unknown>;
  if (typeof candidate.cleanupConfirmed !== "boolean") return false;
  const terminalReason = candidate.terminalReason;
  if (typeof terminalReason !== "object" || terminalReason === null) return false;
  const terminal = terminalReason as Record<string, unknown>;
  if (candidate.status === "completed") {
    return terminal.outcome === "completed"
      && terminal.reason === "provider-completed";
  }
  if (candidate.status === "cancelled") {
    return terminal.outcome === "cancelled"
      && terminal.reason === "provider-cancelled";
  }
  if (candidate.status !== "failed") return false;
  if (
    typeof terminal.reason !== "string"
    || !PROVIDER_FAILURE_REASONS.includes(
      terminal.reason as ProviderFailureReason,
    )
    || terminal.outcome !== "failed"
  ) return false;
  if (candidate.failure === undefined) return true;
  if (typeof candidate.failure !== "object" || candidate.failure === null) {
    return false;
  }
  return (candidate.failure as Record<string, unknown>).reason
    === terminal.reason;
}

export interface ProviderCompactionResult {
  providerId: ProviderId;
  conversationId: string;
  runId: string;
  turnId: string;
  status: "completed" | "failed" | "cancelled";
  terminalReason: ProviderTerminalOutcome;
  instructionForwarded: boolean;
  message: string;
  error?: string;
  sessionInstructionApplied?: false;
  cleanupConfirmed: boolean;
}

export type ProviderRuntimeErrorCode =
  | "invalid_input"
  | "already_running"
  | "lifecycle_corruption";

export class ProviderRuntimeError extends Error {
  readonly code: ProviderRuntimeErrorCode;

  constructor(code: ProviderRuntimeErrorCode, message: string) {
    super(message);
    this.name = "ProviderRuntimeError";
    this.code = code;
  }
}

export class ProviderRunRefusedError extends ProviderRuntimeError {
  constructor(
    code: ProviderRuntimeErrorCode,
    message: string,
    readonly identity: ProviderRunIdentity,
    readonly receipted: boolean,
  ) {
    super(code, message);
  }
}

export function isUnreceiptedProviderRunRefusal(
  error: unknown,
  identity: { conversationId: string; runId: string; turnId: string },
): boolean {
  return error instanceof ProviderRunRefusedError
    && !error.receipted
    && error.identity.conversationId === identity.conversationId
    && error.identity.runId === identity.runId
    && error.identity.turnId === identity.turnId;
}

export function isProviderRunRefusal(
  error: unknown,
  identity: { conversationId: string; runId: string; turnId: string },
): boolean {
  return error instanceof ProviderRunRefusedError
    && error.identity.conversationId === identity.conversationId
    && error.identity.runId === identity.runId
    && error.identity.turnId === identity.turnId;
}

export interface ProviderManagerOptions {
  cursorSdk?: import("./cursor-sdk-service").CursorSdkConfiguration;
  /** Durable maintenance recovery blocks every launch for this provider. */
  providerRecoveryPending?: (providerId: ProviderId) => boolean;
  commands?: Partial<Record<ProviderId, string>>;
  dataDirectory?: string;
  cancelGraceMs?: number;
  forceStopBudgetMs?: number;
  /** Runtime-owned cancellation authority shared by passive provider operations. */
  lifetimeSignal?: AbortSignal;
  backendProfiles?: readonly ModelBackendProfile[];
  backendCompatibilities?: readonly HarnessBackendCompatibility[];
  /** Latest safe compatibility evidence, keyed to an exact profile revision and model. */
  backendProbeResults?: readonly BackendCompatibilityProbeResult[];
  /** Deterministic freshness clock for exact custom-backend probe admission. */
  backendProbeNow?: () => Date;
  /**
   * Privileged, process-local launch boundary for backend-specific routing.
   * Implementations may materialize a secret into the owned child environment,
   * but must never add it to ProviderRunInput or another shared contract.
   */
  resolveBackendLaunchOptions?: (
    input: ProviderRunInput,
    baseEnvironment: NodeJS.ProcessEnv,
    context: ProviderBackendLaunchContext,
  ) => ProviderBackendLaunchOptions | Promise<ProviderBackendLaunchOptions>;
  conversationProviderGate?: (conversationId: string, providerId: ProviderId) => void;
  onRunCleanupUnconfirmed?: (
    identity: ProviderRunIdentity,
    cleanupReason?: PosixCleanupFailureReason,
  ) => void;
  onRunCleanupConfirmedLate?: (identity: ProviderRunIdentity) => void;
}

export interface ProviderBackendLaunchContext {
  signal: AbortSignal;
}

export interface ProviderBackendLaunchOptions {
  /** Complete environment owned by this launch; never mutate process.env. */
  environment: NodeJS.ProcessEnv;
  /** Optional harness-specific spelling of the already selected model. */
  modelArgument?: string | null;
  /**
   * Exact selected/probed model represented by `modelArgument` when a
   * provider-specific spelling (for example a context-window suffix) differs
   * from the persisted model id. Custom routes are rejected unless this
   * identity, or the argument itself, matches the selected model exactly.
   */
  modelArgumentIdentity?: string;
  /** Safe provider configuration consumed only by the matching owned harness. */
  harnessConfiguration?: ProviderHarnessLaunchConfiguration;
  /**
   * Clears credential material from the resolver-owned temporary object after
   * the harness has synchronously copied its launch configuration.
   */
  releaseAfterStart?: () => void;
  /** Releases any remaining non-secret resources after the run has stopped. */
  dispose?: () => void;
}

export interface CodexResponsesHarnessConfiguration {
  kind: "codex-responses";
  /** Codex config key, not a user-facing backend profile id. */
  providerId: string;
  displayName: string;
  baseUrl: string;
  /** Name of an environment variable present only in the owned App Server. */
  credentialEnvironmentKey: string | null;
}

export interface ClaudeMessagesHarnessConfiguration {
  kind: "claude-messages";
  promptCacheTtl: import("../../shared/compact-on-return").PromptCacheTtl;
}

export type ProviderHarnessLaunchConfiguration =
  | CodexResponsesHarnessConfiguration
  | ClaudeMessagesHarnessConfiguration;

export interface ProviderAuthLaunch {
  executable: string;
  args: readonly string[] | string;
  env: NodeJS.ProcessEnv;
  installationUse: ProviderInstallationUseTransfer;
}

/** Settlement authority available only after a downstream owner accepts it. */
export interface ProviderInstallationTransferredUse {
  release(receipt: { cleanupConfirmed: true }): boolean;
  quarantine(reason: string): boolean;
}

/**
 * One-shot, path-free handoff from descriptor construction to the component
 * that actually spawns and proves cleanup of the owned process tree.
 */
export interface ProviderInstallationUseTransfer {
  accept(): ProviderInstallationTransferredUse | null;
  abandonBeforeSpawn(): boolean;
}
