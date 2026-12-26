// @inertia-test-suite portable
import { describe, expect, it } from "vitest";

import { presetConnectionValues } from "../../src/server/runtime/backends/backend-profile-presets";
import bundledPriceList from "../../src/server/usage/bundled-price-list.json" with { type: "json" };
import {
  API_KEY_BACKEND_PRESET_IDS,
  BACKEND_PRESETS,
  type ApiKeyBackendPresetId,
} from "../../src/shared/backend-presets";

interface TokenPrice {
  inputPerMillion: number;
  outputPerMillion: number;
}

const HIGHEST_DEFAULT_PRICES: Record<ApiKeyBackendPresetId, Record<string, TokenPrice>> = {
  "anthropic-api-key": {
    primary: { inputPerMillion: 4, outputPerMillion: 20 },
    subagent: { inputPerMillion: 2, outputPerMillion: 10 },
    fable: { inputPerMillion: 10, outputPerMillion: 50 },
    opus: { inputPerMillion: 4, outputPerMillion: 20 },
    sonnet: { inputPerMillion: 2, outputPerMillion: 10 },
    haiku: { inputPerMillion: 0.1, outputPerMillion: 0.5 },
  },
  "openai-api-key": {
    primary: { inputPerMillion: 2, outputPerMillion: 10 },
  },
};

function bundledPrice(modelId: string): TokenPrice | null {
  const rates = (bundledPriceList.models as Record<string, readonly number[] | undefined>)[modelId];
  if (!rates) return null;
  const perMillion = (rate: number | undefined) => Math.round((rate ?? Number.NaN) * 1e12) / 1e6;
  return { inputPerMillion: perMillion(rates[0]), outputPerMillion: perMillion(rates[1]) };
}

function defaultRoles(preset: ApiKeyBackendPresetId): Record<string, string> {
  const { routing } = presetConnectionValues({ preset });
  return routing.mode === "simple"
    ? { primary: routing.primaryModelId }
    : { primary: routing.primaryModelId, subagent: routing.subagentModelId, ...routing.tierModels };
}

describe("default models of a new API key", () => {
  it.each(API_KEY_BACKEND_PRESET_IDS)("%s starts no role on a dearer model than v0.0.96 did", (preset) => {
    const roles = defaultRoles(preset);
    const ceilings = HIGHEST_DEFAULT_PRICES[preset];

    expect(Object.keys(roles).sort()).toEqual(Object.keys(ceilings).sort());
    for (const [role, modelId] of Object.entries(roles)) {
      const price = bundledPrice(modelId);
      const ceiling = ceilings[role]!;
      expect(price, `${preset} ${role} (${modelId}) has no bundled price`).not.toBeNull();
      expect(price!.inputPerMillion, `${preset} ${role} (${modelId}) input price`)
        .toBeLessThanOrEqual(ceiling.inputPerMillion);
      expect(price!.outputPerMillion, `${preset} ${role} (${modelId}) output price`)
        .toBeLessThanOrEqual(ceiling.outputPerMillion);
    }
  });

  it.each(API_KEY_BACKEND_PRESET_IDS)("%s offers only models with a bundled price", (preset) => {
    for (const { id } of BACKEND_PRESETS[preset].defaultModels) {
      expect(bundledPrice(id), `${preset} ${id}`).not.toBeNull();
    }
  });

  it("keeps the dearer OpenAI model selectable without starting on it", () => {
    const { models, routing } = presetConnectionValues({ preset: "openai-api-key" });

    expect(routing).toEqual({ mode: "simple", primaryModelId: "gpt-6.2-sol" });
    expect(models.map(({ id }) => id)).toEqual(["gpt-6.2-sol", "gpt-6.3-astra"]);
    expect(bundledPrice("gpt-6.3-astra")!.inputPerMillion).toBeGreaterThan(bundledPrice("gpt-6.2-sol")!.inputPerMillion);
  });
});
