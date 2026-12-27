import { describe, expect, expectTypeOf, it } from "vitest";

import {
  assembleProviderNativeModelSelection,
  selectedFastMode,
  providerIdForHarness,
  providerNativeBackendProfile,
  providerNativeHarnessId,
} from "../../src/shared/model-route-policy";
import {
  CURRENT_KNOWN_HARNESS_IDS,
  fastModeProviderValue,
  legacyProviderIdForHarness,
  MODEL_CAPABILITY_IDS,
  MODEL_CAPABILITY_STATES,
  nativeBackendProfile,
  nativeHarnessId,
  nativeModelSelection,
} from "../../src/shared/model-routing";
import type { KnownHarnessId, ModelCapabilityId, ModelCapabilityState } from "../../src/shared/model-routing-types";
import { PROVIDER_IDS, type ProviderId } from "../../src/shared/provider";

const RELEASED_PROVIDERS: readonly ProviderId[] = ["codex", "claude", "cursor", "kimi", "opencode"];

describe("current model routes", () => {
  it.each(RELEASED_PROVIDERS)("still match the definitions released migrations use for %s", (providerId) => {
    expect(providerNativeHarnessId(providerId)).toBe(nativeHarnessId(providerId));
    expect(providerNativeBackendProfile(providerId)).toEqual(nativeBackendProfile(providerId));
    const input = { providerId, modelId: "model-a", providerOptions: { fastMode: "priority" } };
    const selection = assembleProviderNativeModelSelection(input);
    expect(selection).toEqual(nativeModelSelection(input));
    expect(selectedFastMode(selection)).toBe(fastModeProviderValue(selection));
  });

  it("names exactly the harnesses and capabilities the validated lists accept", () => {
    expectTypeOf<KnownHarnessId>().toEqualTypeOf<(typeof CURRENT_KNOWN_HARNESS_IDS)[number]>();
    expectTypeOf<ModelCapabilityId>().toEqualTypeOf<(typeof MODEL_CAPABILITY_IDS)[number]>();
    expectTypeOf<ModelCapabilityState>().toEqualTypeOf<(typeof MODEL_CAPABILITY_STATES)[number]>();
  });

  it("resolves every provider's own harness back to that provider", () => {
    expect(PROVIDER_IDS.map((id) => providerIdForHarness(providerNativeHarnessId(id)))).toEqual(PROVIDER_IDS);
  });

  it("keeps the provider released migrations gave each historical harness", () => {
    for (const harnessId of [...CURRENT_KNOWN_HARNESS_IDS, "codex-next", "unknown", "codex"]) {
      const released = legacyProviderIdForHarness(harnessId);
      if (released) expect(providerIdForHarness(harnessId)).toBe(released);
    }
    expect(providerIdForHarness("unknown")).toBeNull();
    expect(providerIdForHarness("codex")).toBeNull();
  });
});
