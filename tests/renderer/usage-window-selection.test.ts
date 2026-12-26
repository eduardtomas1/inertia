import { describe, expect, it } from "vitest";

import {
  chatUsageModelNames,
  selectUsageWindows,
  type UsageWindowLimit,
} from "../../src/renderer/src/utils/usageWindowSelection";

const NOW = Date.parse("2026-09-21T12:00:00.000Z");
const LATER = "2026-09-25T09:00:00.000Z";

function limit(id: string, label: string, remainingPercent: number, windowMinutes: number | null = 10_080, resetsAt: string | null = LATER): UsageWindowLimit {
  return { id, label, remainingPercent, windowMinutes, resetsAt };
}

const session = limit("claude:five_hour", "Session", 80, 300, "2026-09-21T14:20:00.000Z");
const weekly = limit("claude:seven_day", "Weekly", 5);
const apps = limit("claude:seven_day_oauth_apps", "Weekly · Apps", 95);
const opus = limit("claude:seven_day_opus", "Weekly · Opus", 60);
const sonnet = limit("claude:seven_day_sonnet", "Weekly · Sonnet", 90);
const fable = limit("claude:seven_day_overage_included", "Weekly · Fable", 70);
const CLAUDE = [session, weekly, apps, opus, sonnet, fable];

function shown(limits: readonly UsageWindowLimit[], modelNames: readonly string[]): string[] {
  return selectUsageWindows(limits, modelNames, NOW).shown.map(({ label }) => label);
}

describe("usage window selection", () => {
  it("keeps the overall weekly limit when Claude also reports weekly windows per model", () => {
    const selection = selectUsageWindows(CLAUDE, ["claude-sonnet-4-5", "sonnet"], NOW);
    expect(selection.shown.map(({ label }) => label)).toEqual(["Session", "Weekly", "Weekly · Sonnet"]);
    expect(selection.overall.map(({ label }) => label)).toEqual(["Session", "Weekly"]);
    expect(selection.tightest?.label).toBe("Weekly");
  });

  it("adds the weekly window of the chat's own model and none of the other models'", () => {
    expect(shown(CLAUDE, ["claude-opus-4-5"])).toEqual(["Session", "Weekly", "Weekly · Opus"]);
    expect(shown(CLAUDE, ["claude-fable-5-2", "Fable 5.2"])).toEqual(["Session", "Weekly", "Weekly · Fable"]);
    expect(shown(CLAUDE, ["claude-haiku-4-5"])).toEqual(["Session", "Weekly"]);
  });

  it("never lets another model's exhausted window stand in for this chat's tightest limit", () => {
    const selection = selectUsageWindows([session, { ...weekly, remainingPercent: 40 }, { ...sonnet, remainingPercent: 0 }], ["claude-opus-4-5"], NOW);
    expect(selection.shown.map(({ label }) => label)).toEqual(["Session", "Weekly"]);
    expect(selection.tightest?.label).toBe("Weekly");
  });

  it("shows a window it cannot place only while that window is the closest to running out", () => {
    const healthy = [session, { ...weekly, remainingPercent: 40 }, apps, opus];
    expect(shown(healthy, [])).toEqual(["Session", "Weekly"]);
    expect(shown([...healthy.slice(0, 2), { ...apps, remainingPercent: 3 }, opus], [])).toEqual(["Session", "Weekly", "Weekly · Apps"]);
    expect(shown([...healthy.slice(0, 3), { ...opus, remainingPercent: 3 }], ["default"])).toEqual(["Session", "Weekly", "Weekly · Opus"]);
  });

  it("skips a window whose reset has passed when choosing the tightest", () => {
    const passed = { ...weekly, resetsAt: "2026-09-21T11:00:00.000Z" };
    const selection = selectUsageWindows([session, passed, { ...apps, remainingPercent: 30 }], [], NOW);
    expect(selection.tightest?.label).toBe("Weekly · Apps");
    expect(selection.shown.map(({ label }) => label)).toEqual(["Session", "Weekly", "Weekly · Apps"]);
  });

  it("shows both Codex windows and a named model limit only on that model's chats", () => {
    const codex = [
      limit("codex:secondary", "Codex usage · secondary", 39),
      limit("codex:primary", "Codex usage", 62, 300),
      limit("codex_bengalfox:primary", "GPT-5.3-Codex-Spark", 88, 300),
      limit("codex_bengalfox:secondary", "GPT-5.3-Codex-Spark · secondary", 71),
    ];
    expect(selectUsageWindows(codex, ["gpt-5.2-codex"], NOW).shown.map(({ id }) => id)).toEqual(["codex:primary", "codex:secondary"]);
    expect(selectUsageWindows(codex, ["gpt-5.3-codex-spark"], NOW).shown.map(({ id }) => id))
      .toEqual(["codex:primary", "codex_bengalfox:primary", "codex:secondary", "codex_bengalfox:secondary"]);
    const sparkLow = codex.map((entry) => entry.id === "codex_bengalfox:secondary" ? { ...entry, remainingPercent: 2 } : entry);
    expect(selectUsageWindows(sparkLow, ["gpt-5.2-codex"], NOW).shown.map(({ id }) => id))
      .toEqual(["codex:primary", "codex:secondary", "codex_bengalfox:secondary"]);
  });

  it("orders every account-wide window by length with unknown lengths last", () => {
    const go = [
      limit("opencode:go_monthly", "Go · Monthly", 50, null),
      limit("opencode:go_weekly", "Go · Weekly", 20),
      limit("opencode:go_rolling", "Go · Session", 90, 300),
    ];
    expect(shown(go, [])).toEqual(["Go · Session", "Go · Weekly", "Go · Monthly"]);
  });

  it("names the chat's model by its id, alias and catalogue label, resolving the provider default", () => {
    const provider = { models: [
      { id: "opus", label: "Opus 4.5", isDefault: false },
      { id: "sonnet", label: "Sonnet 4.5", isDefault: true },
    ] } as Parameters<typeof chatUsageModelNames>[1];
    expect(chatUsageModelNames({ modelId: "opus", alias: null }, provider)).toEqual(["opus", "Opus 4.5"]);
    expect(chatUsageModelNames({ modelId: "claude-opus-4-5", alias: "opus" }, provider)).toEqual(["claude-opus-4-5", "opus"]);
    expect(chatUsageModelNames({ modelId: "provider-default", alias: null }, provider)).toEqual(["sonnet", "Sonnet 4.5"]);
    expect(chatUsageModelNames({ modelId: "provider-default", alias: null }, null)).toEqual([]);
  });
});
