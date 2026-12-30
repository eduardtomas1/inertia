export const WATCHER_HARNESS_IDS = [
  "claude-agent-sdk", "codex-app-server", "opencode-sdk", "cursor-acp", "cursor-sdk", "kimi-acp", "antigravity-acp", "grok-acp", "pi-rpc",
] as const;
export const WATCHER_PRESETS = ["reviewer", "scope-guard", "explainer"] as const;
export const WATCHER_DELIVERY_POLICIES = ["manual", "auto", "live"] as const;

export const WATCHER_PRESET_LABELS: Readonly<Record<(typeof WATCHER_PRESETS)[number], string>> = {
  reviewer: "Reviewer",
  "scope-guard": "Scope guard",
  explainer: "Explainer",
};

export const MAX_WATCHER_INSTRUCTIONS_CHARS = 2_000;

export const WATCHER_BUDGET_LIMITS = {
  wakesPerWatchedTurn: { min: 2, max: 100, default: 30 },
  cooldownSeconds: { min: 15, max: 600, default: 45 },
  digestKiB: { min: 4, max: 48, default: 24 },
  contextReadsPerWake: { min: 0, max: 8, default: 4 },
} as const;
export type WatcherBudgetKey = keyof typeof WATCHER_BUDGET_LIMITS;
export type WatcherBudgets = Record<WatcherBudgetKey, number>;

export interface WatcherSharing {
  brief: boolean;
  activities: boolean;
  changedFiles: boolean;
  partialReplies: boolean;
}

export type WatcherHarnessId = (typeof WATCHER_HARNESS_IDS)[number];

export const DEFAULT_WATCHER_SHARING: Readonly<WatcherSharing> = Object.freeze({
  brief: true,
  activities: true,
  changedFiles: true,
  partialReplies: true,
});

export const DEFAULT_WATCHER_BUDGETS: Readonly<WatcherBudgets> = Object.freeze({
  wakesPerWatchedTurn: WATCHER_BUDGET_LIMITS.wakesPerWatchedTurn.default,
  cooldownSeconds: WATCHER_BUDGET_LIMITS.cooldownSeconds.default,
  digestKiB: WATCHER_BUDGET_LIMITS.digestKiB.default,
  contextReadsPerWake: WATCHER_BUDGET_LIMITS.contextReadsPerWake.default,
});

export function clampWatcherBudgets(input: Partial<Record<WatcherBudgetKey, unknown>> = {}): WatcherBudgets {
  const clamp = (key: WatcherBudgetKey): number => {
    const limits = WATCHER_BUDGET_LIMITS[key];
    const value = input[key];
    if (typeof value !== "number" || !Number.isFinite(value)) return limits.default;
    return Math.min(limits.max, Math.max(limits.min, Math.trunc(value)));
  };
  return {
    wakesPerWatchedTurn: clamp("wakesPerWatchedTurn"),
    cooldownSeconds: clamp("cooldownSeconds"),
    digestKiB: clamp("digestKiB"),
    contextReadsPerWake: clamp("contextReadsPerWake"),
  };
}

export type WatcherReadOnlyEnforcement = "inertia" | "read-only-tools" | "approvals" | "provider";

export const WATCHER_READ_ONLY_ENFORCEMENT: Readonly<Record<string, WatcherReadOnlyEnforcement>> = Object.freeze({
  "claude-agent-sdk": "inertia",
  "codex-app-server": "inertia",
  "opencode-sdk": "inertia",
  "cursor-acp": "approvals",
  "cursor-sdk": "read-only-tools",
  "kimi-acp": "approvals",
  "grok-acp": "approvals",
  "antigravity-acp": "approvals",
  "pi-rpc": "read-only-tools",
});

export function watcherReadOnlyEnforcement(harnessId: string): WatcherReadOnlyEnforcement | null {
  return Object.hasOwn(WATCHER_READ_ONLY_ENFORCEMENT, harnessId) ? WATCHER_READ_ONLY_ENFORCEMENT[harnessId]! : null;
}

export function reviewHarnessAllowed(harnessId: string): boolean {
  return harnessId === "codex-app-server" || harnessId === "claude-agent-sdk" || harnessId === "opencode-sdk";
}

export function supportsToolFreeReview(harnessId: string, version: string | null | undefined, installedVersion?: string | null): boolean {
  return reviewHarnessAllowed(harnessId) && (harnessId !== "opencode-sdk"
    || (version?.startsWith("1.") === true && (!installedVersion || version === installedVersion)));
}

export function watcherHarnessAllowed(harnessId: string): harnessId is WatcherHarnessId {
  return (WATCHER_HARNESS_IDS as readonly string[]).includes(harnessId);
}
