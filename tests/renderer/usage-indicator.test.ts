import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { threadUsage as usage } from "../helpers/usage-limits";
import type {
  ProviderMetadataFieldState,
  ProviderRateLimit,
  ThreadUsageSnapshot,
  UsageDisplayMode,
} from "../../src/shared/contracts";
import {
  contextUsageDisplayValue,
  type ContextUsageDataQuality,
  usageQuotaSourceForSelection,
} from "../../src/renderer/src/utils/usageDisplay";
import {
  contextTriggerSummary,
  UsageIndicator,
} from "../../src/renderer/src/components/UsageIndicator";
import {
  CONTEXT_NEAR_LIMIT_REMAINING_PERCENT,
  contextRingState,
} from "../../src/renderer/src/components/usage/ContextRing";

const freshState: ProviderMetadataFieldState = {
  freshness: "fresh",
  provenance: "provider",
  updatedAt: "2026-07-22T10:00:00.000Z",
  lastAttemptedAt: "2026-07-22T10:00:00.000Z",
  refreshing: false,
};

function render(
  snapshot: ThreadUsageSnapshot | null,
  rateLimits: ProviderRateLimit[],
  rateLimitState: ProviderMetadataFieldState,
  mode: UsageDisplayMode = "expanded",
  options: {
    contextQuality?: ContextUsageDataQuality;
    providerLabel?: string;
    quotaSource?: "selected-route" | "isolated";
  } = {},
): string {
  return renderToStaticMarkup(createElement(UsageIndicator, {
    usage: snapshot,
    rateLimits,
    rateLimitState,
    quotaSource: options.quotaSource ?? "selected-route",
    mode,
    providerLabel: options.providerLabel ?? "Codex · Native · GPT-5",
    contextQuality: options.contextQuality,
    onModeChange: () => undefined,
  }));
}

describe("UsageIndicator", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("never falls back from a missing custom profile to native account quota", () => {
    expect(usageQuotaSourceForSelection({
      backendProfileId: "custom:deleted",
    }, undefined)).toBe("isolated");
    expect(usageQuotaSourceForSelection({
      backendProfileId: "builtin:anthropic",
    }, undefined)).toBe("selected-route");
    expect(usageQuotaSourceForSelection({
      backendProfileId: "builtin:anthropic",
    }, {
      id: "custom:mismatched",
      preset: "custom",
    })).toBe("isolated");
    expect(usageQuotaSourceForSelection({
      backendProfileId: "builtin:anthropic",
    }, {
      id: "builtin:anthropic",
      preset: "native",
    })).toBe("selected-route");
  });

  it("renders task-30 circle surfaces as an anchored, closed disclosure", () => {
    const compact = render(usage(), [], freshState, "compact");
    const expanded = render(usage(), [], freshState, "expanded");
    const controls = compact.match(/aria-controls="([^"]+)"/u)?.[1];

    expect(compact).toContain('data-mode="compact"');
    expect(compact).toContain('data-composer-control="usage"');
    expect(compact).toContain('aria-haspopup="dialog"');
    expect(compact).toContain('aria-expanded="false"');
    expect(compact).toContain('data-context-state="current"');
    expect(compact).toContain('data-context-ring-state="current"');
    expect(compact).not.toContain('title="Context window');
    expect(compact).toContain('aria-label="Open usage and context. Context window 50% remaining."');
    expect(compact).toContain('class="usage-context-ring-value"');
    expect(compact).toContain('stroke-dasharray="50 50"');
    expect(compact).toContain('<span class="usage-popover-trigger-value" aria-hidden="true">50%</span>');
    expect(compact).not.toContain("spinner");
    expect(controls).toBeTruthy();
    expect(compact).toContain(`id="${controls}"`);
    expect(compact).toContain('role="dialog"');
    expect(compact).toContain('hidden=""');

    expect(expanded).toContain('data-mode="expanded"');
    expect(expanded).toContain('class="usage-context-ring-value"');
    expect(expanded).toContain('<span class="usage-popover-trigger-value" aria-hidden="true">50%</span>');
    expect(render(usage(), [], freshState, "hidden")).toBe("");
  });

  it("distinguishes current, stale, near-limit, and unavailable context honestly", () => {
    const current = contextUsageDisplayValue({ usedTokens: 50, maxTokens: 100 }, "current");
    const stale = contextUsageDisplayValue({ usedTokens: 50, maxTokens: 100 }, "stale");
    const nearLimit = contextUsageDisplayValue({ usedTokens: 85, maxTokens: 100 }, "current");
    const staleNearLimit = contextUsageDisplayValue({ usedTokens: 85, maxTokens: 100 }, "stale");
    const unavailable = contextUsageDisplayValue(null, "unavailable");

    expect(CONTEXT_NEAR_LIMIT_REMAINING_PERCENT).toBe(20);
    expect(contextRingState(current)).toBe("current");
    expect(contextRingState(stale)).toBe("stale");
    expect(contextRingState(nearLimit)).toBe("near-limit");
    expect(contextRingState(staleNearLimit)).toBe("near-limit");
    expect(contextRingState(unavailable)).toBe("unavailable");
    expect(contextTriggerSummary(current, false)).toBe("Context window 50% remaining.");
    expect(contextTriggerSummary(stale, false)).toBe("Context window 50% remaining, stale.");
    expect(contextTriggerSummary(nearLimit, false)).toBe("Context window 15% remaining, near limit.");
    expect(contextTriggerSummary(staleNearLimit, false)).toBe("Context window 15% remaining, stale and near limit.");
    expect(contextTriggerSummary(unavailable, false)).toBe("Context window unavailable.");
  });

  it("renders a calm near-limit ring without borrowing quota semantics", () => {
    const html = render(
      usage({ usedTokens: 85, maxTokens: 100 }),
      [{
        id: "weekly",
        label: "Weekly quota",
        usedPercent: 5,
        remainingPercent: 95,
        windowMinutes: 10_080,
        resetsAt: null,
      }],
      freshState,
      "expanded",
    );

    expect(html).toContain('data-context-state="near-limit"');
    expect(html).toContain('data-context-ring-state="near-limit"');
    expect(html).toContain('stroke-dasharray="15 85"');
    expect(html).not.toContain('title="Context window');
    expect(html).toContain("15%");
    expect(html).toContain("95% left");
    expect(html).not.toContain('title="Context window 95%');
  });

  it("keeps provider quota refresh separate from unavailable context", () => {
    const html = render(
      usage({ usedTokens: null, maxTokens: null }),
      [],
      {
        ...freshState,
        freshness: "unavailable",
        provenance: null,
        updatedAt: null,
        refreshing: true,
      },
      "compact",
    );

    expect(html).toContain('data-context-state="unavailable"');
    expect(html).toContain('data-quota-refreshing="true"');
    expect(html).not.toContain('title="Context window');
    expect(html).toContain('aria-label="Open usage and context. Context window unavailable. Provider quota refreshing."');
    expect(html).not.toContain('data-context-ring-state="refreshing"');
  });

  const windows = (weekly: number): ProviderRateLimit[] => [
    { id: "codex:primary", label: "Codex", usedPercent: 38, remainingPercent: 62, windowMinutes: 300, resetsAt: null },
    { id: "codex:secondary", label: "Codex · secondary", usedPercent: 100 - weekly, remainingPercent: weekly, windowMinutes: 10_080, resetsAt: null },
  ];
  const triggerOf = (html: string): string => html.slice(html.indexOf("<button"), html.indexOf("</button>"));

  it("shows the most used-up limit in a chat without context, named as the limit, and gives way to the context", () => {
    const fresh = triggerOf(render(null, windows(41), freshState, "compact"));
    expect(fresh).toContain('<span class="usage-popover-trigger-value" aria-hidden="true">41%</span>');
    expect(fresh).toContain('aria-label="Open usage and context. Weekly limit: 41% left. Context window unavailable."');
    expect(fresh).not.toContain("usage-context-ring");

    const withContext = triggerOf(render(usage(), windows(41), freshState, "compact"));
    expect(withContext).toContain('<span class="usage-popover-trigger-value" aria-hidden="true">50%</span>');
    expect(withContext).not.toContain("limit");
  });

  it("marks a nearly used-up or outdated limit, and keeps a custom route's chip away from the account's quota", () => {
    expect(render(null, windows(19), freshState, "compact")).toContain('data-quota-low="true"');
    expect(render(null, windows(20), freshState, "compact")).not.toContain("data-quota-low");
    expect(render(null, windows(41), { ...freshState, freshness: "stale" }, "compact")).toContain("Weekly limit: 41% left, may be out of date.");
    expect(render(null, windows(41), freshState, "compact", { quotaSource: "isolated" })).toBe("");
    expect(render(null, windows(41), freshState, "hidden")).toBe("");
  });

  it("keeps the button without a figure while every known window waits for its reset", () => {
    const due = windows(41).map((limit) => ({ ...limit, resetsAt: "2026-07-22T10:00:00.000Z" }));
    const trigger = triggerOf(render(null, due, freshState, "compact"));
    expect(trigger).toContain('<span class="usage-popover-trigger-value" aria-hidden="true">Usage</span>');
    expect(trigger).toContain('aria-label="Open usage and context. Context window unavailable."');
  });

  it("leaves the footer without a chip until something is known, then shows the figure it has", () => {
    expect(render(null, [], freshState, "compact")).toBe("");
    expect(render(null, [], freshState, "expanded")).toBe("");
    const tokens = render(usage({ maxTokens: null }), [], freshState, "compact");
    const trigger = tokens.slice(tokens.indexOf("<button"), tokens.indexOf("</button>"));
    expect(trigger).toContain('<span class="usage-popover-trigger-value" aria-hidden="true">50 tokens</span>');
    expect(trigger).not.toContain("usage-context-ring");
  });

  it("removes the context ring transition for reduced motion", () => {
    const css = readFileSync(
      new URL("../../src/renderer/src/styles.css", import.meta.url),
      "utf8",
    ).replace(/\r\n?/gu, "\n");
    const reducedRuleIndex = css.indexOf(
      ".usage-context-ring-value {\n    transition: none;",
    );
    const reducedMotionStart = css.lastIndexOf(
      "@media (prefers-reduced-motion: reduce)",
      reducedRuleIndex,
    );
    const reducedMotionEnd = css.indexOf(
      "@media (prefers-reduced-motion: reduce)",
      reducedRuleIndex + 1,
    );
    const reducedMotion = css.slice(
      reducedMotionStart,
      reducedMotionEnd === -1 ? undefined : reducedMotionEnd,
    );

    expect(reducedRuleIndex).toBeGreaterThan(reducedMotionStart);
    expect(reducedMotion).toMatch(/\.usage-context-ring-value\s*\{[^}]*transition:\s*none/su);
  });

  it("shows only reported context details and never substitutes processed totals", () => {
    const html = render(
      usage({
        usedTokens: null,
        maxTokens: 200_000,
        totalProcessedTokens: 900,
        totalProcessedScope: "session",
      }),
      [],
      { ...freshState, freshness: "unavailable", provenance: null, updatedAt: null },
    );
    expect(html).toContain("Context window unavailable");
    expect(html).toContain("200K window · occupancy unavailable");
    expect(html).toContain("Processed in this session");
    expect(html).not.toContain("Provider-reported session total");
    expect(html).not.toContain("100% left");

    const invalidScope = render(
      usage({ totalProcessedTokens: 900, totalProcessedScope: null }),
      [],
      freshState,
    );
    expect(invalidScope).not.toContain("Processed in this");
    expect(invalidScope).not.toContain("Provider-reported session total");
  });

  it("shows only provider-reported token details and explicit compaction state", () => {
    const reported = render(
      usage({
        inputTokens: 1_500,
        cachedInputTokens: 900,
        cacheWriteInputTokens: 200,
        outputTokens: 350,
        reasoningOutputTokens: 125,
        compactsAutomatically: true,
      }),
      [],
      freshState,
    );

    expect(reported).toContain("Latest token breakdown");
    expect(reported).toContain("<dt>Input</dt><dd>1.5K</dd>");
    expect(reported).toContain("<dt>Cache read</dt><dd>900</dd>");
    expect(reported).toContain("<dt>Cache write</dt><dd>200</dd>");
    expect(reported).toContain("<dt>Output</dt><dd>350</dd>");
    expect(reported).toContain("<dt>Reasoning</dt><dd>125</dd>");
    expect(reported).not.toContain("cache counts are a breakdown of input where applicable");
    expect(reported).toContain("Automatic compaction enabled");

    const unavailable = render(
      usage({
        inputTokens: null,
        cachedInputTokens: null,
        cacheWriteInputTokens: null,
        outputTokens: null,
        reasoningOutputTokens: null,
        compactsAutomatically: null,
      }),
      [],
      freshState,
    );
    expect(unavailable).not.toContain("Latest token breakdown");
    expect(unavailable).not.toContain("Automatic compaction");

    const explicitlyDisabled = render(
      usage({ compactsAutomatically: false }),
      [],
      freshState,
    );
    expect(explicitlyDisabled).toContain("Automatic compaction disabled");
  });

  it("renders reported quota windows, reset timing, and bounded percentages", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-22T12:30:00.000Z"));
    const html = render(
      usage(),
      [
        {
          id: "five-hour",
          label: "Five hour",
          usedPercent: 25,
          remainingPercent: 75,
          windowMinutes: 300,
          resetsAt: "2026-07-22T15:00:00.000Z",
        },
        {
          id: "weekly",
          label: "Weekly",
          usedPercent: 130,
          remainingPercent: -30,
          windowMinutes: 10_080,
          resetsAt: null,
        },
      ],
      freshState,
    );

    expect(html).toContain('<span class="limit-row-label">Five hour</span>');
    expect(html).toContain('<span class="limit-row-label">Weekly</span>');
    expect(html).toContain("75% left");
    expect(html).toContain("0% left");
    expect(html).toContain('class="limit-bar-fill" style="width:75%"');
    expect(html).toContain('class="limit-bar-hatch" style="width:25%"');
    expect(html).toContain('style="--limit-mark:50%"');
    expect(html).toContain("Resets in 2h 30m");
    expect(html).toMatch(/title="Jul 22.*(?:UTC|GMT)"/u);
    expect(html).not.toContain("Reset time unavailable");
  });

  it("names each quota window once, without repeating its length", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-22T12:30:00.000Z"));
    const html = render(
      usage(),
      [
        { id: "codex:primary", label: "Codex", usedPercent: 25, remainingPercent: 75, windowMinutes: 300, resetsAt: "2026-07-22T15:00:00.000Z" },
        { id: "codex:secondary", label: "Codex · secondary", usedPercent: 40, remainingPercent: 60, windowMinutes: 10_080, resetsAt: "2026-07-26T15:00:00.000Z" },
        { id: "claude:seven_day", label: "Weekly", usedPercent: 10, remainingPercent: 90, windowMinutes: 10_080, resetsAt: "2026-07-26T15:00:00.000Z" },
        { id: "claude:seven_day_overage_included", label: "Weekly · Fable", usedPercent: 10, remainingPercent: 90, windowMinutes: 10_080, resetsAt: "2026-07-26T15:00:00.000Z" },
      ],
      freshState,
    );
    const labels = [...html.matchAll(/<span class="limit-row-label">([^<]*)<\/span>/gu)].map((match) => match[1]);
    expect(labels).toEqual(["Session", "Weekly", "Weekly", "Weekly · Fable"]);
    expect(html).not.toMatch(/7 days?|5 hours?|10080|· secondary/u);
  });

  it("keeps stale and cached data quality explicit without inventing timestamps", () => {
    const cached = render(
      usage(),
      [{
        id: "quota",
        label: "Quota",
        usedPercent: 25,
        remainingPercent: 75,
        windowMinutes: 300,
        resetsAt: null,
      }],
      {
        ...freshState,
        freshness: "stale",
        provenance: "persistent-cache",
        updatedAt: null,
      },
      "expanded",
      { contextQuality: "stale" },
    );
    const refreshing = render(
      usage(),
      [{
        id: "quota",
        label: "Quota",
        usedPercent: 25,
        remainingPercent: 75,
        windowMinutes: 300,
        resetsAt: null,
      }],
      {
        ...freshState,
        freshness: "stale",
        provenance: "persistent-cache",
        refreshing: true,
      },
    );

    expect(cached).toContain('data-context-quality="stale"');
    expect(cached).toContain("50% · stale");
    expect(cached).toContain("Cached · stale");
    expect(cached).toContain("Cached quota may be out of date");
    expect(cached).not.toContain("Update time unavailable");
    expect(refreshing).toContain("Refreshing · stale");
    expect(refreshing).toContain("shown quota may be out of date");
  });

  it("shows quota older than the freshness window as cached with its age", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-22T10:12:30.000Z"));
    const limits: ProviderRateLimit[] = [{
      id: "quota",
      label: "Quota",
      usedPercent: 25,
      remainingPercent: 75,
      windowMinutes: 300,
      resetsAt: null,
    }];
    const aged = render(usage(), limits, { ...freshState, freshness: "stale" });
    const restored = render(usage(), limits, { ...freshState, freshness: "stale", provenance: "persistent-cache", updatedAt: "2026-07-22T08:00:00.000Z" });
    const moments = render(usage(), limits, { ...freshState, freshness: "stale", updatedAt: "2026-07-22T10:12:00.000Z" });
    expect(aged).toContain("Cached · updated 12 min ago");
    expect(aged).not.toContain(">Stale<");
    expect(restored).toContain("Cached · updated 2 h ago");
    expect(moments).toContain("Cached · updated just now");
  });

  it("isolates native account quota from custom routes even when values are passed", () => {
    const html = render(
      usage(),
      [{
        id: "native-weekly",
        label: "Native weekly",
        usedPercent: 10,
        remainingPercent: 90,
        windowMinutes: 10_080,
        resetsAt: "2026-07-29T10:00:00.000Z",
      }],
      { ...freshState, refreshing: true },
      "expanded",
      {
        quotaSource: "isolated",
        providerLabel: "Codex CLI · External gateway · custom-model",
      },
    );

    expect(html).toContain('data-quota-source="isolated"');
    expect(html).toContain("Codex CLI · External gateway · custom-model");
    expect(html).toContain("Quota is unavailable for this selected custom route.");
    expect(html).not.toContain("Native weekly");
    expect(html).not.toContain("90% left");
    expect(html).not.toContain(">Fresh<");
    expect(html).not.toContain("Jul 29");
    expect(html).not.toContain("usage-quota-refresh-indicator");
  });

  it("preserves the selected route identity as text without exposing unavailable fields", () => {
    const html = render(
      usage({ usedTokens: null, maxTokens: null }),
      [],
      {
        freshness: "unavailable",
        provenance: null,
        updatedAt: null,
        lastAttemptedAt: null,
        refreshing: false,
      },
      "compact",
      { providerLabel: "Claude SDK · Team profile · sonnet" },
    );

    expect(html).toContain("Claude SDK · Team profile · sonnet");
    expect(html).toContain("Unavailable");
    expect(html).toContain("Provider quota unavailable");
    expect(html).not.toContain('role="meter"');
    expect(html).not.toContain("Update time unavailable");
    expect(html).not.toContain("Reset time unavailable");
  });

  it("keeps the trigger to context while the popover tones each quota window", () => {
    const limit = (remainingPercent: number): ProviderRateLimit => ({
      id: `quota-${remainingPercent}`,
      label: "Weekly",
      usedPercent: 100 - remainingPercent,
      remainingPercent,
      windowMinutes: 10_080,
      resetsAt: null,
    });
    const low = render(usage(), [limit(80), limit(23)], freshState, "compact");
    expect(low).not.toContain("usage-trigger-quota");
    expect(low).not.toContain('title="Context window');
    expect(low).toContain('aria-label="Open usage and context. Context window 50% remaining."');
    expect(low).toContain('class="limit-row" data-tone="ok"');
    expect(low).toContain('class="limit-row" data-tone="low"');
    expect(render(usage(), [limit(12)], freshState)).toContain('class="limit-row" data-tone="critical"');
  });

  it("repeats the context ring inside the popover without a second quota refresh marker", () => {
    const html = render(usage(), [], { ...freshState, refreshing: true }, "compact");
    expect(html.match(/data-context-ring-state="current"/gu)).toHaveLength(2);
    expect(html.match(/usage-quota-refresh-indicator/gu)).toHaveLength(1);
    expect(html).toMatch(/class="usage-popover-context"><span class="usage-context-ring is-current"/u);
    expect(html).toMatch(/<footer class="usage-popover-footer"><button type="button" class="usage-hide-button">/u);
  });

  it("keeps the usage popover on text tiers: no accent ring, blue quality, filled chips or 600 weights", () => {
    const styles = readFileSync(new URL("../../src/renderer/src/styles.css", import.meta.url), "utf8");
    const usage = styles.slice(styles.indexOf(".usage-context-ring-track,"), styles.indexOf(".usage-hide-button {"));
    expect(usage).not.toMatch(/--accent\)|--blue|font-weight: 600/u);
    expect(usage).not.toContain(".usage-limits-shortcut::after");
    expect(usage).not.toMatch(/translateY\(4px\) scale/u);
    expect(usage).not.toMatch(/\.usage-popover-breakdown > div \{[^}]*background/u);
  });
});
