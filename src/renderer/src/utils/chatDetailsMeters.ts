import { usageWindowTitle } from "@shared/usage-window-title";

import type { EnvironmentUsageSummary } from "./environmentSummary";
import {
  clampRemainingPercent,
  HEADER_METER_LOW_REMAINING_PERCENT,
  quotaResetLabel,
} from "./headerUsageMeter";
import { isQuotaResetDue, selectUsageWindows } from "./usageWindowSelection";

const DAY_MINUTES = 1_440;

export interface ChatDetailsLimitMeter {
  id: string;
  title: string;
  span: "hours" | "days";
  remainingPercent: number;
  resetDue: boolean;
  low: boolean;
  accessibleLabel: string;
  hint: string;
}

export interface ChatDetailsContextMeter {
  usedPercent: number;
  stale: boolean;
  low: boolean;
  accessibleLabel: string;
}

export interface ChatDetailsMetersModel {
  providerLabel: string;
  limits: ChatDetailsLimitMeter[];
  context: ChatDetailsContextMeter | null;
}

function freshnessNote(freshness: EnvironmentUsageSummary["quota"]["freshness"]): string | null {
  if (freshness === "stale") return "May be out of date";
  if (freshness === "refreshing") return "Refreshing";
  return null;
}

function contextMeter(context: EnvironmentUsageSummary["context"]): ChatDetailsContextMeter | null {
  if (context.quality === "unavailable" || context.remainingPercent === null) return null;
  const remaining = clampRemainingPercent(context.remainingPercent);
  const usedPercent = 100 - remaining;
  const stale = context.quality === "stale";
  return {
    usedPercent,
    stale,
    low: remaining < HEADER_METER_LOW_REMAINING_PERCENT,
    accessibleLabel: `Context: ${usedPercent}% used${stale ? ", from the previous turn" : ""}`,
  };
}

export function chatDetailsMetersModel(
  usage: EnvironmentUsageSummary | null,
  now: number,
): ChatDetailsMetersModel | null {
  if (!usage) return null;
  const note = freshnessNote(usage.quota.freshness);
  const shown = usage.quota.source === "selected-route"
    ? selectUsageWindows(usage.quota.limits, usage.modelNames, now).shown
    : [];
  const limits = shown.map((limit) => {
    const title = usageWindowTitle(limit);
    const resetDue = isQuotaResetDue(limit, now);
    const remainingPercent = clampRemainingPercent(limit.remainingPercent);
    return {
      id: limit.id,
      title,
      span: (limit.windowMinutes ?? 0) >= DAY_MINUTES ? "days" as const : "hours" as const,
      remainingPercent,
      resetDue,
      low: !resetDue && limit.remainingPercent < HEADER_METER_LOW_REMAINING_PERCENT,
      accessibleLabel: resetDue ? `${title}: reset due, updating` : `${title}: ${remainingPercent}% left`,
      hint: [note, quotaResetLabel(limit.resetsAt, now)].filter(Boolean).join(" · "),
    };
  });
  const context = contextMeter(usage.context);
  if (limits.length === 0 && !context) return null;
  return { providerLabel: usage.providerLabel, limits, context };
}
