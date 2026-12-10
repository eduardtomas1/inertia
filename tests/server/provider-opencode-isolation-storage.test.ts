import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import type { ProviderDetection, ProviderId } from "../../src/server/provider/contracts";

const boundProbe = vi.hoisted(() => vi.fn());

vi.mock("../../src/server/provider/opencode-pure-isolation", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/server/provider/opencode-pure-isolation")>(),
  openCodePureIsolationProbeWithDataDirectory: vi.fn((dataDirectory: string) => {
    boundProbe.mockName(`probe for ${dataDirectory}`);
    return boundProbe;
  }),
}));

import { openCodePureIsolationProbeWithDataDirectory } from "../../src/server/provider/opencode-pure-isolation";
import { PROVIDER_INFO, ProviderManager } from "../../src/server/providers";

const roots: string[] = [];

afterEach(() => {
  vi.mocked(openCodePureIsolationProbeWithDataDirectory).mockClear();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function detection(providerId: ProviderId): ProviderDetection {
  return {
    provider: PROVIDER_INFO[providerId],
    available: false,
    installState: "not-installed",
    authState: "unknown",
    canRun: false,
    cleanupConfirmed: true,
  };
}

it("gives OpenCode discovery an isolation probe bound to Inertia's data directory", async () => {
  const dataDirectory = mkdtempSync(join(tmpdir(), "inertia-opencode-storage-"));
  roots.push(dataDirectory);
  const detectProvider = vi.fn(async (providerId: ProviderId) => detection(providerId));
  const manager = ProviderManager.createForTests({ dataDirectory, detectProvider });

  await manager.detect("opencode");
  await manager.validateCommand("opencode", "/opt/opencode/bin/opencode");
  await manager.detect("codex");

  expect(openCodePureIsolationProbeWithDataDirectory).toHaveBeenCalledTimes(2);
  expect(vi.mocked(openCodePureIsolationProbeWithDataDirectory).mock.calls)
    .toEqual([[dataDirectory], [dataDirectory]]);
  const [opencodeDetect, opencodeValidate, codexDetect] = detectProvider.mock.calls as unknown[][];
  expect(opencodeDetect![2]).toEqual({ probeOpenCodePureIsolation: boundProbe });
  expect(opencodeValidate![2]).toEqual({ probeOpenCodePureIsolation: boundProbe });
  expect(codexDetect).toHaveLength(2);
});

it("leaves OpenCode discovery on its ephemeral cache without a data directory", async () => {
  const detectProvider = vi.fn(async (providerId: ProviderId) => detection(providerId));
  const manager = ProviderManager.createForTests({ detectProvider });

  await manager.detect("opencode");

  expect(openCodePureIsolationProbeWithDataDirectory).not.toHaveBeenCalled();
  expect(detectProvider.mock.calls[0]).toHaveLength(2);
});
