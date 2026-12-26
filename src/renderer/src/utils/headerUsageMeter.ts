import { usageLimitName } from "@shared/usage-window-title";

import type { EnvironmentUsageSummary } from "./environmentSummary";
import { selectUsageWindows, sortedUsageWindows } from "./usageWindowSelection";

export const HEADER_METER_LOW_REMAINING_PERCENT = 20;

type HeaderMeterLimit = EnvironmentUsageSummary["quota"]["limits"][number];

interface HeaderUsageMeterModel {
  primary: HeaderMeterLimit;
  secondary: HeaderMeterLimit | null;
  tightest: HeaderMeterLimit;
  limits: HeaderMeterLimit[];
  low: boolean;
  valueLabel: string;
  accessibleLabel: string;
  freshness: EnvironmentUsageSummary["quota"]["freshness"];
}

export function quotaResetLabel(resetsAt: string | null, now: number): string {
  const time = Date.parse(resetsAt ?? "");
  if (!Number.isFinite(time)) return "Reset time unavailable";
  if (time <= now) return "Reset due · updating";
  const minutes = Math.ceil((time - now) / 60_000);
  if (minutes < 60) return `Resets in ${minutes}m`;
  if (minutes < 1440) return `Resets in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `Resets in ${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
}

export function clampRemainingPercent(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0;
}

export function headerUsageMeterModel(
  usage: EnvironmentUsageSummary | null,
  now = Date.now(),
): HeaderUsageMeterModel | null {
  if (!usage || usage.quota.source !== "selected-route") return null;
  const limits = sortedUsageWindows(usage.quota.limits);
  const { shown, overall, tightest } = selectUsageWindows(limits, usage.modelNames, now);
  const bars = overall.length > 0 ? overall : shown;
  const primary = bars[0];
  if (!primary) return null;
  const timed = bars.filter((limit) => limit !== primary && limit.windowMinutes);
  const secondary = timed.at(-1) ?? bars.find((limit) => limit !== primary) ?? null;
  const freshness = usage.quota.freshness;
  if (!tightest) {
    return {
      primary,
      secondary,
      tightest: primary,
      limits,
      low: false,
      valueLabel: "—",
      accessibleLabel: "Usage: reset due, updating",
      freshness,
    };
  }
  const remaining = clampRemainingPercent(tightest.remainingPercent);
  const qualifier = freshness === "stale"
    ? ", may be out of date"
    : freshness === "refreshing" ? ", refreshing" : "";
  return {
    primary,
    secondary,
    tightest,
    limits,
    low: tightest.remainingPercent < HEADER_METER_LOW_REMAINING_PERCENT,
    valueLabel: `${remaining}%`,
    accessibleLabel: `Usage: ${remaining}% of ${usageLimitName(tightest)} left${qualifier}`,
    freshness,
  };
}
