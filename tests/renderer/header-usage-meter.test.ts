import { describe, expect, it } from "vitest";

import type { EnvironmentUsageSummary } from "../../src/renderer/src/utils/environmentSummary";
import {
  HEADER_METER_LOW_REMAINING_PERCENT,
  headerUsageMeterModel,
  quotaResetLabel,
} from "../../src/renderer/src/utils/headerUsageMeter";
import { isQuotaResetDue } from "../../src/renderer/src/utils/usageWindowSelection";

function usage(
  limits: EnvironmentUsageSummary["quota"]["limits"],
  overrides: Partial<EnvironmentUsageSummary["quota"]> = {},
): EnvironmentUsageSummary {
  return {
    providerId: "claude",
    providerLabel: "Claude",
    modelNames: ["claude-opus-4-5"],
    context: {
      quality: "current",
      remainingPercent: 74,
      valueLabel: "74%",
      accessibleLabel: "74% of context left",
      updatedAt: null,
    },
    quota: {
      freshness: "current",
      source: "selected-route",
      updatedAt: null,
      limits,
      ...overrides,
    },
  };
}

const fiveHour = {
  id: "five-hour",
  label: "Session",
  remainingPercent: 62,
  windowMinutes: 300,
  resetsAt: "2026-09-21T14:20:00.000Z",
};
const weekly = {
  id: "weekly",
  label: "Weekly",
  remainingPercent: 81,
  windowMinutes: 10_080,
  resetsAt: "2026-09-25T09:00:00.000Z",
};

const NOW = Date.parse("2026-09-21T12:00:00.000Z");

describe("header usage meter", () => {
  it("puts the shortest window on top, the longest below, and shows the tightest", () => {
    const model = headerUsageMeterModel(usage([weekly, fiveHour]), NOW);
    expect(model?.primary.id).toBe("five-hour");
    expect(model?.secondary?.id).toBe("weekly");
    expect(model?.tightest.id).toBe("five-hour");
    expect(model?.valueLabel).toBe("62%");
    expect(model?.accessibleLabel).toBe("Usage: 62% of Session limit left");
    expect(model?.low).toBe(false);
  });

  it("turns amber under the 20% threshold on whichever limit is tighter", () => {
    expect(HEADER_METER_LOW_REMAINING_PERCENT).toBe(20);
    const low = headerUsageMeterModel(usage([fiveHour, { ...weekly, remainingPercent: 14 }]), NOW);
    expect(low?.low).toBe(true);
    expect(low?.tightest.id).toBe("weekly");
    expect(low?.accessibleLabel).toBe("Usage: 14% of Weekly limit left");
    expect(headerUsageMeterModel(usage([{ ...fiveHour, remainingPercent: 20 }]), NOW)?.low).toBe(false);
    expect(headerUsageMeterModel(usage([{ ...fiveHour, remainingPercent: 19.6 }]), NOW)).toMatchObject({
      low: true,
      valueLabel: "20%",
    });
  });

  it("draws the session and overall weekly bars when Claude also reports weekly windows per model", () => {
    const claude = [
      { ...fiveHour, id: "claude:five_hour" },
      { ...weekly, id: "claude:seven_day", remainingPercent: 5 },
      { ...weekly, id: "claude:seven_day_opus", label: "Weekly · Opus", remainingPercent: 60 },
      { ...weekly, id: "claude:seven_day_sonnet", label: "Weekly · Sonnet", remainingPercent: 2 },
    ];
    const model = headerUsageMeterModel(usage(claude), NOW);
    expect(model?.primary.id).toBe("claude:five_hour");
    expect(model?.secondary?.id).toBe("claude:seven_day");
    expect(model?.tightest.id).toBe("claude:seven_day");
    expect(model?.low).toBe(true);
    expect(model?.accessibleLabel).toBe("Usage: 5% of Weekly limit left");
    expect(model?.limits).toHaveLength(4);
  });

  it("shows a single bar when only one window is reported", () => {
    const model = headerUsageMeterModel(usage([fiveHour]), NOW);
    expect(model?.secondary).toBeNull();
  });

  it("qualifies stale or refreshing quota in the accessible label", () => {
    expect(headerUsageMeterModel(usage([fiveHour], { freshness: "stale" }), NOW)?.accessibleLabel)
      .toBe("Usage: 62% of Session limit left, may be out of date");
    expect(headerUsageMeterModel(usage([fiveHour], { freshness: "refreshing" }), NOW)?.accessibleLabel)
      .toBe("Usage: 62% of Session limit left, refreshing");
  });

  it("hides without shared quota or limits", () => {
    expect(headerUsageMeterModel(null)).toBeNull();
    expect(headerUsageMeterModel(usage([]), NOW)).toBeNull();
    expect(headerUsageMeterModel(usage([fiveHour], { source: "isolated" }), NOW)).toBeNull();
  });

  it("labels windows and resets", () => {
    const fable = { id: "claude:seven_day_overage_included", label: "Weekly · Fable", remainingPercent: 14, windowMinutes: 10_080, resetsAt: weekly.resetsAt };
    expect(headerUsageMeterModel({ ...usage([weekly, fable]), modelNames: ["claude-fable-5-2"] }, NOW)?.accessibleLabel)
      .toBe("Usage: 14% of Weekly limit · Fable left");
    const now = Date.parse("2026-09-21T12:00:00.000Z");
    expect(quotaResetLabel("2026-09-21T14:20:00.000Z", now)).toBe("Resets in 2h 20m");
    expect(quotaResetLabel("2026-09-21T12:30:00.000Z", now)).toBe("Resets in 30m");
    expect(quotaResetLabel("2026-09-25T09:00:00.000Z", now)).toBe("Resets in 3d 21h");
    expect(quotaResetLabel("2026-09-21T11:00:00.000Z", now)).toBe("Reset due · updating");
    expect(quotaResetLabel(null, now)).toBe("Reset time unavailable");
  });

  it("stops trusting a window once its reset has passed", () => {
    const passed = { ...fiveHour, remainingPercent: 12, resetsAt: "2026-09-21T11:59:00.000Z" };
    expect(isQuotaResetDue(passed, NOW)).toBe(true);
    expect(isQuotaResetDue(fiveHour, NOW)).toBe(false);
    expect(isQuotaResetDue({ resetsAt: null }, NOW)).toBe(false);
    expect(headerUsageMeterModel(usage([passed, weekly]), NOW)).toMatchObject({
      tightest: { id: "weekly" },
      low: false,
      valueLabel: "81%",
    });
    expect(headerUsageMeterModel(usage([passed]), NOW)).toMatchObject({
      low: false,
      valueLabel: "—",
      accessibleLabel: "Usage: reset due, updating",
    });
  });
});
