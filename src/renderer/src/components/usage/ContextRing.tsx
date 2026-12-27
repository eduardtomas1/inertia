import type { ContextUsageDisplayValue } from "../../utils/usageDisplay";

export const CONTEXT_NEAR_LIMIT_REMAINING_PERCENT = 20;
export type ContextRingState = "current" | "stale" | "near-limit" | "unavailable";

export function contextRingState(context: ContextUsageDisplayValue): ContextRingState {
  if (context.quality === "unavailable" || context.remainingPercent === null) return "unavailable";
  if (context.remainingPercent <= CONTEXT_NEAR_LIMIT_REMAINING_PERCENT) return "near-limit";
  return context.quality === "stale" ? "stale" : "current";
}

export function ContextRing({
  context,
  quotaRefreshing,
}: {
  context: ContextUsageDisplayValue;
  quotaRefreshing: boolean;
}): React.JSX.Element {
  const state = contextRingState(context);
  const value = context.remainingPercent;
  return (
    <span
      className={`usage-context-ring is-${state}${context.quality === "stale" ? " has-stale-value" : ""}`}
      data-context-ring-state={state}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" focusable="false">
        <circle className="usage-context-ring-track" cx="12" cy="12" r="9.5" pathLength="100" />
        {value !== null && (
          <circle
            className="usage-context-ring-value"
            cx="12"
            cy="12"
            r="9.5"
            pathLength="100"
            strokeDasharray={`${value} ${100 - value}`}
          />
        )}
      </svg>
      {value !== null && <span className="usage-context-ring-label">{value}</span>}
      {quotaRefreshing && <span className="usage-quota-refresh-indicator" />}
    </span>
  );
}
