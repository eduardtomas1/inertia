import type { PosixCleanupFailureReason } from "../posix-cleanup-diagnostics";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { ProviderRateLimit, SubagentModelSource, SubagentTaskStep, SubagentTaskUsage } from "../../shared/contracts";
import type { ProviderSkillInput } from "../../shared/contracts";
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentInputRequest,
  AgentPlanStep,
} from "../provider/interactions";
import type {
  CodexResponsesHarnessConfiguration,
  ProviderActivityEvent,
  ProviderGoalSnapshot,
  ProviderGoalMutation,
  ProviderRunFailure,
  ProviderSteerInput,
  ProviderHistoryInjection,
  ProviderHostToolBridge,
} from "../provider/contracts";
import type { ProcessTreeTerminator } from "../process-lifecycle";

export interface CodexUsageSnapshot {
  usedTokens: number | null;
  totalProcessedTokens: number | null;
  totalProcessedScope: "thread";
  maxTokens: number | null;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteInputTokens: number | null;
  outputTokens: number | null;
  reasoningOutputTokens: number | null;
  compactsAutomatically: null;
}

export interface CodexAppServerOptions {
  executable: string;
  environment: NodeJS.ProcessEnv;
  cwd: string;
  prompt: string;
  model?: string;
  /** Exact App Server service tier advertised by the selected model. */
  serviceTier?: "priority" | null;
  modelProvider?: CodexResponsesHarnessConfiguration;
  autoCompactTokenLimit?: number;
  reasoningEffort?: string;
  sessionId?: string;
  imagePaths?: readonly string[];
  skills?: readonly Extract<
    ProviderSkillInput,
    { source: "codex-native" }
  >[];
  planMode: boolean;
  access: "supervised" | "auto-edit" | "full";
  readOnlyProfile?: "watcher";
  toolPolicy?: "none";
  developerInstructions?: string;
  sessionDeveloperInstructions?: string;
  /** Exact-run Inertia tools; advertised only on new provider threads. */
  hostTools?: ProviderHostToolBridge;
  /** Restored history to inject before the turn starts; `prompt` keeps it inline otherwise. */
  historyInjection?: ProviderHistoryInjection;
  /** Test seam that may shorten, but never extend, host-tool approval expiry. */
  hostToolApprovalTimeoutMs?: number;
  /** Testable bound for one JSON-RPC response; defaults to 30 seconds. */
  rpcTimeoutMs?: number;
  /**
   * Test seam that may shorten, but never extend, the bounded grace for a
   * fresh parent continuation after delegated work settles.
   */
  subagentDrainTimeoutMs?: number;
  goalContinuationGraceMs?: number;
  /** Test-only transport bounds; production callers use the hardened defaults. */
  protocolLimits?: {
    maxFrameBytes: number;
    maxProtocolBytes: number;
  };
  /** Test seam for the owned App Server process-tree lifecycle. */
  terminateProcessTree?: ProcessTreeTerminator;
  onText?: (text: string) => void;
  onTextBoundary?: () => void;
  onActivity?: (
    kind: "system" | "turn" | "tool" | "command" | "reasoning",
    phase: "started" | "completed" | "failed" | "info",
    label: string,
    detail?: Pick<ProviderActivityEvent, "activityId" | "detail" | "outputDelta">,
  ) => void;
  onSession?: (sessionId: string) => void;
  onNativeBoundary?: (threadId: string, turnId: string, phase: "started" | "settled") => void;
  onStatus?: (
    status: "running" | "delegated" | "retrying",
    providerState?: string,
  ) => void;
  onApproval?: (request: AgentApprovalRequest) => void;
  onApprovalResolved?: (requestId: string, decision: AgentApprovalDecision | "cancelled") => void;
  onInputRequest?: (request: AgentInputRequest) => void;
  onInputResolved?: (requestId: string) => void;
  onPlan?: (explanation: string | null, steps: AgentPlanStep[]) => void;
  onPlanItem?: (text: string) => void;
  onGoalUpdated?: (threadId: string, goal: ProviderGoalSnapshot) => void;
  onGoalCleared?: (threadId: string) => void;
  onReasoning?: (text: string) => void;
  onUsage?: (usage: CodexUsageSnapshot) => void;
  onRateLimits?: (rateLimits: ProviderRateLimit[], complete: boolean) => void;
  onExecutedModel?: (model: string) => void;
  onSubagent?: (event: {
    sequence: number;
    providerTaskId: string | null;
    providerAgentId: string | null;
    parentProviderAgentId: string | null;
    parentProviderToolUseId: string | null;
    providerToolUseId: string | null;
    providerRole: string | null;
    providerName: string | null;
    providerStatus: string | null;
    status: "queued" | "spawned" | "running" | "waiting" | "completed" | "failed" | "cancelled" | "interrupted" | "unknown" | "lost";
    isLive: boolean;
    revived?: boolean;
    description: string | null;
    progress: string | null;
    result: string | null;
    model?: string;
    modelSource?: SubagentModelSource;
    activity?: string;
    usage?: SubagentTaskUsage;
    steps?: SubagentTaskStep[];
  }) => void;
  goalStart?: {
    objective?: string;
    tokenBudget?: number | null;
  };
  goalContinuationExpected?: boolean;
}

export interface CodexAppServerResult {
  status: "completed" | "failed" | "cancelled";
  sessionId?: string;
  text: string;
  textTruncated: boolean;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  diagnostic?: string;
  failure?: ProviderRunFailure;
  compatibilityError?: "full-access-unsupported" | "fast-mode-unsupported";
  /**
   * `thread-in-use`: another Codex client holds the thread's writer lock. The
   * turn is refused; the session is neither rejected nor unavailable.
   */
  continuationError?: "stale-provider-session" | "resume-rejected" | "thread-in-use";
  sessionInstructionApplied?: false;
  /** See `ProviderRunResult.providerStopReason`: the hook stop of the turn that ended the run. */
  providerStopReason?: string;
  executedModel?: string;
  cleanupConfirmed: boolean;
  cleanupConfirmation?: Promise<boolean>;
  cleanupReason?: PosixCleanupFailureReason;
}

export interface CodexAppServerRun {
  child: ChildProcessWithoutNullStreams;
  result: Promise<CodexAppServerResult>;
  cancel: (force?: boolean) => void;
  respondToApproval: (requestId: string, decision: AgentApprovalDecision) => boolean;
  respondToInput: (requestId: string, answers: Record<string, string[]>) => boolean;
  steer?: (input: ProviderSteerInput) => Promise<boolean>;
  setGoal: (input: ProviderGoalMutation) => Promise<ProviderGoalSnapshot>;
  clearGoal: () => Promise<boolean>;
}
