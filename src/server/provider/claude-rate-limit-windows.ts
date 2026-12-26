import type { ProviderRateLimit } from "../../shared/contracts";
import {
  CLAUDE_MODEL_SCOPED_ID_PREFIX,
  CLAUDE_MODEL_WEEKLY_LIMIT_ID,
  CLAUDE_MODEL_WEEKLY_PREFIX,
  usageModelSlug,
} from "../../shared/claude-model-weekly-windows";
import { clipCodeUnits } from "../../shared/code-units";

const WEEK_MINUTES = 10_080;
const LEGACY_MODEL_ID = /^claude:model_(\d+)$/u;
const LIVE_MODEL_WEEKLY_TYPE = "seven_day_overage_included";
const LIVE_WINDOW_MODELS: Readonly<Record<string, string>> = { [LIVE_MODEL_WEEKLY_TYPE]: "Fable" };

const WINDOWS: Readonly<Record<string, { label: string; minutes: number | null }>> = {
  five_hour: { label: "Session", minutes: 300 },
  seven_day: { label: "Weekly", minutes: WEEK_MINUTES },
  seven_day_oauth_apps: { label: "Weekly · Apps", minutes: WEEK_MINUTES },
  seven_day_opus: { label: "Weekly · Opus", minutes: WEEK_MINUTES },
  seven_day_sonnet: { label: "Weekly · Sonnet", minutes: WEEK_MINUTES },
  overage: { label: "Extra usage", minutes: null },
};

function modelName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = clipCodeUnits(value.replaceAll("\0", "").trim(), 80);
  return clean || null;
}

function claudeModelWeeklyLabel(model: unknown): string {
  return `${CLAUDE_MODEL_WEEKLY_PREFIX}${modelName(model) ?? LIVE_WINDOW_MODELS[LIVE_MODEL_WEEKLY_TYPE]}`;
}

export function claudeRateLimitWindow(type: string): { label: string; minutes: number | null } {
  if (type === LIVE_MODEL_WEEKLY_TYPE) {
    return { label: claudeModelWeeklyLabel(LIVE_WINDOW_MODELS[type]), minutes: WEEK_MINUTES };
  }
  const known = WINDOWS[type];
  if (known) return known;
  const words = type.replaceAll("_", " ").trim();
  return {
    label: words ? `${words.slice(0, 1).toUpperCase()}${words.slice(1)}` : "Claude limit",
    minutes: null,
  };
}

export function claudeModelScopedWindows(
  entries: readonly unknown[],
): Array<{ id: string; label: string; value: Record<string, unknown> }> {
  const models = entries.slice(0, 8).flatMap((entry) => (
    entry !== null && typeof entry === "object" && !Array.isArray(entry)
      ? [entry as Record<string, unknown>]
      : []
  ));
  const names = models.map((value) => modelName(value.display_name));
  const liveModel = LIVE_WINDOW_MODELS[LIVE_MODEL_WEEKLY_TYPE]!.toLowerCase();
  const liveIndex = Math.max(0, names.findIndex((name) => name?.toLowerCase() === liveModel));
  return models.map((value, index) => {
    const name = names[index] ?? null;
    return {
      id: index === liveIndex
        ? CLAUDE_MODEL_WEEKLY_LIMIT_ID
        : `${CLAUDE_MODEL_SCOPED_ID_PREFIX}${(name && usageModelSlug(name)) || index}`,
      label: claudeModelWeeklyLabel(name ?? `model ${index + 1}`),
      value,
    };
  });
}

export function withKnownClaudeModelWeeklyLabel<T extends { id: string; label: string }>(
  previous: readonly T[],
  next: readonly T[],
): T[] {
  const known = previous.find(({ id }) => id === CLAUDE_MODEL_WEEKLY_LIMIT_ID);
  if (!known?.label.startsWith(CLAUDE_MODEL_WEEKLY_PREFIX)) return [...next];
  const fallback = claudeModelWeeklyLabel(null);
  return next.map((limit) => (
    limit.id === CLAUDE_MODEL_WEEKLY_LIMIT_ID && limit.label === fallback
      ? { ...limit, label: known.label }
      : limit
  ));
}

export function canonicalClaudeRateLimits(
  limits: readonly ProviderRateLimit[],
): ProviderRateLimit[] {
  const live = limits.find(({ id }) => id === CLAUDE_MODEL_WEEKLY_LIMIT_ID);
  const legacy = limits.filter(({ id }) => LEGACY_MODEL_ID.test(id));
  const scopedName = (limit: ProviderRateLimit): string => (
    limit.label.startsWith(CLAUDE_MODEL_WEEKLY_PREFIX)
      ? limit.label
      : claudeModelWeeklyLabel(limit.label)
  );
  const primary = legacy.find(({ id }) => id === "claude:model_0");
  const result: ProviderRateLimit[] = [];
  for (const limit of limits) {
    if (!limit.id.startsWith("claude:")) {
      result.push(limit);
      continue;
    }
    if (limit === primary) {
      if (!live) result.push({ ...limit, id: CLAUDE_MODEL_WEEKLY_LIMIT_ID, label: scopedName(limit) });
      continue;
    }
    if (LEGACY_MODEL_ID.test(limit.id)) {
      result.push({
        ...limit,
        id: `${CLAUDE_MODEL_SCOPED_ID_PREFIX}${usageModelSlug(limit.label) || limit.id.slice("claude:model_".length)}`,
        label: scopedName(limit),
      });
      continue;
    }
    if (limit.id === CLAUDE_MODEL_WEEKLY_LIMIT_ID) {
      result.push({
        ...limit,
        label: limit.label.startsWith(CLAUDE_MODEL_WEEKLY_PREFIX)
          ? limit.label
          : primary ? scopedName(primary) : claudeModelWeeklyLabel(null),
        windowMinutes: limit.windowMinutes ?? WEEK_MINUTES,
      });
      continue;
    }
    if (limit.id.startsWith(CLAUDE_MODEL_SCOPED_ID_PREFIX)) {
      result.push(limit);
      continue;
    }
    const known = WINDOWS[limit.id.slice("claude:".length)];
    result.push(known ? { ...limit, label: known.label } : limit);
  }
  return result;
}
