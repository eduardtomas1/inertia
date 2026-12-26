import { describe, expect, it } from "vitest";

import { usageWindowReach } from "../../src/shared/usage-window-reach";

const OPUS = ["claude-opus-4-5", "opus", "Opus 4.5"];

function reach(id: string, label: string, modelNames: readonly string[] = OPUS): string {
  return usageWindowReach({ id, label }, modelNames);
}

describe("usage window reach", () => {
  it("counts Claude's session and weekly windows for every chat on the account", () => {
    expect(reach("claude:five_hour", "Session")).toBe("account");
    expect(reach("claude:seven_day", "Weekly")).toBe("account");
    expect(reach("claude:seven_day", "Weekly", [])).toBe("account");
  });

  it("matches Claude's model windows to the chat's model family, old and new identities alike", () => {
    expect(reach("claude:seven_day_opus", "Weekly · Opus")).toBe("model");
    expect(reach("claude:seven_day_sonnet", "Weekly · Sonnet")).toBe("other-model");
    expect(reach("claude:seven_day_overage_included", "Weekly · Fable")).toBe("other-model");
    expect(reach("claude:seven_day_overage_included", "Weekly · Fable", ["claude-fable-5-2"])).toBe("model");
    expect(reach("claude:model_scoped:opus", "Weekly · Opus")).toBe("model");
    expect(reach("claude:model_scoped:saga", "Weekly · Saga")).toBe("unconfirmed");
    expect(reach("claude:model_scoped:1", "Weekly · model 2")).toBe("unconfirmed");
  });

  it("cannot place a Claude model window while the chat's model family is unknown", () => {
    expect(reach("claude:seven_day_opus", "Weekly · Opus", [])).toBe("unconfirmed");
    expect(reach("claude:seven_day_sonnet", "Weekly · Sonnet", ["default", "Default (recommended)"])).toBe("unconfirmed");
  });

  it("leaves Claude windows that are neither account-wide nor per model unconfirmed", () => {
    expect(reach("claude:seven_day_oauth_apps", "Weekly · Apps")).toBe("unconfirmed");
    expect(reach("claude:overage", "Extra usage")).toBe("unconfirmed");
    expect(reach("claude:seven_day_cowork", "Seven day cowork")).toBe("unconfirmed");
  });

  it("counts the main Codex limit for the account and a named limit only for its model", () => {
    const spark = ["gpt-5.3-codex-spark", "GPT-5.3-Codex-Spark"];
    expect(reach("codex:primary", "Codex usage", spark)).toBe("account");
    expect(reach("codex:secondary", "Codex usage · secondary", spark)).toBe("account");
    expect(reach("codex_bengalfox:primary", "GPT-5.3-Codex-Spark", spark)).toBe("model");
    expect(reach("codex_bengalfox:secondary", "GPT-5.3-Codex-Spark · secondary", spark)).toBe("model");
    expect(reach("codex_bengalfox:primary", "GPT-5.3-Codex-Spark", ["gpt-5.3-codex"])).toBe("unconfirmed");
    expect(reach("codex_other:primary", "Other", spark)).toBe("unconfirmed");
  });

  it("treats a model group's windows as that group's and subscription windows as the account's", () => {
    expect(reach("antigravity:alpha-models:alpha-weekly", "Alpha Models · Weekly", ["alpha-models-pro"])).toBe("model");
    expect(reach("antigravity:partner-models:partner-5h", "Partner models · Session", ["alpha-pro"])).toBe("unconfirmed");
    expect(reach("opencode:go_rolling", "Go · Session", [])).toBe("account");
    expect(reach("opencode:go_monthly", "Go · Monthly", [])).toBe("account");
  });
});
