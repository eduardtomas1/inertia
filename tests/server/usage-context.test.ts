// @inertia-test-suite portable
import { homedir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { readManagedAntigravityUsage, readManagedClaudeUsage } from "../../src/server/provider/usage-context";
import { ProcessTreeTerminationError } from "../../src/server/process-lifecycle";
import { ProviderManagerInstallationAuthority } from "../../src/server/provider/provider-manager-installation";
import { ProviderInstallationLeaseCoordinator } from "../../src/server/provider/installation-lease";
import { ProviderMetadataCache } from "../../src/server/provider/metadata";
import { providerNativeBackendProfile } from "../../src/shared/model-routing";

const metadata = vi.hoisted(() => vi.fn());
const antigravityUsage = vi.hoisted(() => vi.fn());
vi.mock("../../src/server/provider/claude-agent-sdk-metadata", () => ({ readClaudeAgentSdkMetadata: metadata }));
vi.mock("../../src/server/provider/antigravity-usage", () => ({ readAntigravityUsage: antigravityUsage }));
vi.mock("../../src/server/environment", () => ({ providerEnvironment: async () => ({ env: {} }), providerChildEnvironment: () => ({}) }));
function fixture(providerId: "claude" | "antigravity" = "claude") {
  const authority = new ProviderManagerInstallationAuthority({
    metadataCache: new ProviderMetadataCache(),
    leases: new ProviderInstallationLeaseCoordinator(),
    operationId: () => "operation", configuredBoundary: () => `fixture-${providerId}`,
    invalidateEvidence: () => undefined,
  });
  const admission = authority.acquire(providerId, `fixture-${providerId}`, providerNativeBackendProfile(providerId), "metadata-discovery", "operation")!;
  vi.spyOn(authority, "acquire").mockReturnValue(admission);
  vi.spyOn(authority, "release").mockReturnValue(true);
  vi.spyOn(authority, "quarantine").mockImplementation(() => undefined);
  return { admission, authority, read: () => readManagedClaudeUsage("fixture-claude", "/fixture", authority, new AbortController().signal),
    readAntigravity: () => readManagedAntigravityUsage("fixture-antigravity", authority, new AbortController().signal, "/neutral") };
}
describe("Claude usage installation ownership", () => {
  it.each(["Claude metadata discovery timed out.", "Claude metadata discovery was cancelled.", "Malformed metadata"]) ("releases the exact admission after confirmed cleanup and %s", async (message) => {
    const f = fixture(); metadata.mockRejectedValueOnce(new Error(message));
    await expect(f.read()).rejects.toThrow(message);
    expect(f.authority.release).toHaveBeenCalledExactlyOnceWith(f.admission);
    expect(f.authority.quarantine).not.toHaveBeenCalled();
    metadata.mockResolvedValueOnce({ rateLimits: [] }); await f.read();
    expect(f.authority.release).toHaveBeenCalledTimes(2);
  });
  it("quarantines unconfirmed process cleanup without releasing it", async () => {
    const f = fixture(); const error = new ProcessTreeTerminationError("Claude fixture"); metadata.mockRejectedValueOnce(error);
    await expect(f.read()).rejects.toBe(error);
    expect(f.authority.release).not.toHaveBeenCalled();
    expect(f.authority.quarantine).toHaveBeenCalledExactlyOnceWith(f.admission, "claude-usage-cleanup-unconfirmed");
  });
  it("retains uncertainty when exact admission release fails", async () => {
    const f = fixture(); metadata.mockResolvedValueOnce({ rateLimits: [] }); vi.mocked(f.authority.release).mockReturnValue(false);
    await expect(f.read()).rejects.toBeInstanceOf(ProcessTreeTerminationError);
    expect(f.authority.quarantine).toHaveBeenCalledExactlyOnceWith(f.admission, "claude-usage-release-unconfirmed");
  });
});
describe("Antigravity usage installation ownership", () => {
  it("releases the exact admission after a read or an ordinary failure", async () => {
    const f = fixture("antigravity");
    antigravityUsage.mockResolvedValueOnce([]);
    await expect(f.readAntigravity()).resolves.toEqual([]);
    expect(antigravityUsage).toHaveBeenLastCalledWith("fixture-antigravity", {}, "/neutral", { signal: expect.any(AbortSignal) });
    expect(f.authority.acquire).toHaveBeenLastCalledWith("antigravity", "fixture-antigravity", providerNativeBackendProfile("antigravity"), "metadata-discovery", expect.any(String));
    antigravityUsage.mockRejectedValueOnce(new Error("Antigravity did not report account quota."));
    await expect(f.readAntigravity()).rejects.toThrow("did not report account quota");
    expect(f.authority.release).toHaveBeenCalledTimes(2);
    expect(f.authority.quarantine).not.toHaveBeenCalled();
  });
  it("quarantines unconfirmed cleanup or release and never spawns without an executable", async () => {
    const f = fixture("antigravity"); const error = new ProcessTreeTerminationError("Antigravity fixture");
    antigravityUsage.mockRejectedValueOnce(error);
    await expect(f.readAntigravity()).rejects.toBe(error);
    expect(f.authority.release).not.toHaveBeenCalled();
    expect(f.authority.quarantine).toHaveBeenCalledExactlyOnceWith(f.admission, "antigravity-usage-cleanup-unconfirmed");
    antigravityUsage.mockResolvedValueOnce([]); vi.mocked(f.authority.release).mockReturnValue(false);
    await expect(f.readAntigravity()).rejects.toBeInstanceOf(ProcessTreeTerminationError);
    expect(f.authority.quarantine).toHaveBeenLastCalledWith(f.admission, "antigravity-usage-release-unconfirmed");
    antigravityUsage.mockClear();
    await expect(readManagedAntigravityUsage(undefined, f.authority, new AbortController().signal, "/neutral")).rejects.toThrow("unavailable");
    expect(antigravityUsage).not.toHaveBeenCalled();
  });
  it("runs from the home directory by default, outside any user workspace", async () => {
    const f = fixture("antigravity");
    antigravityUsage.mockResolvedValueOnce([]);
    await readManagedAntigravityUsage("fixture-antigravity", f.authority, new AbortController().signal);
    expect(antigravityUsage).toHaveBeenLastCalledWith("fixture-antigravity", {}, homedir(), { signal: expect.any(AbortSignal) });
  });
});
