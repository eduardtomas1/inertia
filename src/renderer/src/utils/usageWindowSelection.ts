import type { ModelSelection, ProviderInfo } from "@shared/contracts";
import { usageWindowReach, type UsageWindowReach } from "@shared/usage-window-reach";

import type { EnvironmentUsageSummary } from "./environmentSummary";

export type UsageWindowLimit = EnvironmentUsageSummary["quota"]["limits"][number];

export interface UsageWindowSelection {
  shown: UsageWindowLimit[];
  overall: UsageWindowLimit[];
  tightest: UsageWindowLimit | null;
}

const PROVIDER_DEFAULT_MODEL = "provider-default";

export function isQuotaResetDue(limit: Pick<UsageWindowLimit, "resetsAt">, now: number): boolean {
  const time = Date.parse(limit.resetsAt ?? "");
  return Number.isFinite(time) && time <= now;
}

function windowOrder(limit: UsageWindowLimit): number {
  return limit.windowMinutes && limit.windowMinutes > 0 ? limit.windowMinutes : Number.MAX_SAFE_INTEGER;
}

export function sortedUsageWindows(limits: readonly UsageWindowLimit[]): UsageWindowLimit[] {
  return limits
    .filter((limit) => Number.isFinite(limit.remainingPercent))
    .sort((left, right) => windowOrder(left) - windowOrder(right));
}

export function chatUsageModelNames(
  selection: Pick<ModelSelection, "modelId" | "alias">,
  provider: Pick<ProviderInfo, "models"> | null | undefined,
): string[] {
  const model = selection.modelId === PROVIDER_DEFAULT_MODEL
    ? provider?.models.find(({ isDefault }) => isDefault) ?? provider?.models[0]
    : provider?.models.find(({ id }) => id === selection.modelId);
  const names = [
    selection.modelId === PROVIDER_DEFAULT_MODEL ? null : selection.modelId,
    selection.alias,
    model?.id,
    model?.label,
  ];
  return [...new Set(names.filter((name): name is string => Boolean(name)))];
}

export function selectUsageWindows(
  limits: readonly UsageWindowLimit[],
  modelNames: readonly string[],
  now: number,
): UsageWindowSelection {
  const reach = new Map<UsageWindowLimit, UsageWindowReach>();
  const counted = sortedUsageWindows(limits).filter((limit) => {
    const value = usageWindowReach(limit, modelNames);
    reach.set(limit, value);
    return value !== "other-model";
  });
  const tightest = counted
    .filter((limit) => !isQuotaResetDue(limit, now))
    .reduce<UsageWindowLimit | null>(
      (lowest, limit) => !lowest || limit.remainingPercent < lowest.remainingPercent ? limit : lowest,
      null,
    );
  return {
    shown: counted.filter((limit) => reach.get(limit) !== "unconfirmed" || limit === tightest),
    overall: counted.filter((limit) => reach.get(limit) === "account"),
    tightest,
  };
}
