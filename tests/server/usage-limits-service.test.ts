import { backendSecretReferenceForProfile } from "../../src/node/backend-secret-reference";
import { USAGE_RESET_CONFIRMATION_EXPIRED } from "../../src/shared/usage-sources";
import { usageAccountSchema } from "../../src/shared/provider-usage-limits";
import { publicRuntimeError } from "../../src/server/runtime-errors";
import { deduplicateUsageAccounts } from "../../src/shared/usage-limits-projection";
import { CliproxyUsageClient, opaqueUsageIdentity } from "../../src/server/usage/cliproxy";
import { migrateRuntimeDatabase } from "../../src/server/persistence/migrations/runtime-catalog";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UsageLimitsRepository } from "../../src/server/persistence/usage-limits-repository";
import { providerUsageLimitsMigration } from "../../src/server/persistence/migrations/provider-usage-limits";
import { UsageLimitsService, type UsageLimitsDependencies } from "../../src/server/usage/limits-service";
import { initialProviderSnapshots } from "../../src/server/runtime-snapshots";
import type { NativeUsageReader } from "../../src/server/usage/native";
import { usageAccount } from "../helpers/usage-limits";

const databases: Database.Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });
function setup() {
  const db = new Database(":memory:"); databases.push(db); db.exec(providerUsageLimitsMigration.up as string);
  const repository = new UsageLimitsRepository(db);
  const read = vi.fn<NativeUsageReader["read"]>(async () => usageAccount());
  const consume = vi.fn<NativeUsageReader["consume"]>(async () => "reset" as const);
  const deps: UsageLimitsDependencies = { repository, native: { read, consume }, providers: () => [{ ...initialProviderSnapshots(false)[0]!, available: true, canRun: true }], customProfiles: () => [], signal: new AbortController().signal, enabled: true };
  return { repository, read, consume, deps, service: new UsageLimitsService(deps) };
}
describe("privileged usage limits", () => {
  it("excludes credential continuity from refreshed and cached public snapshots", async () => {
    const f = setup();
    const account = { ...usageAccount(), credentialFingerprint: "a".repeat(64) };
    f.read.mockResolvedValue(account);
    expect((await f.service.refresh()).accounts[0]).not.toHaveProperty("credentialFingerprint");
    expect(f.service.snapshot().accounts[0]).not.toHaveProperty("credentialFingerprint");
    expect(usageAccountSchema.safeParse(account).success).toBe(false);
  });
  it("retains private resume identity and stale-quota projection on cached native reads", async () => {
    const f = setup();
    const account = { ...usageAccount(), credentialFingerprint: "b".repeat(64) };
    account.windows[0]!.resetsAt = new Date(Date.now() - 1000).toISOString();
    f.read.mockResolvedValue(account);
    expect(await f.service.nativeAccount("codex", true, "model", "/chat")).toHaveProperty("credentialFingerprint", account.credentialFingerprint);
    expect(await f.service.nativeAccount("codex", false, "model", "/chat"))
      .toMatchObject({ credentialFingerprint: account.credentialFingerprint, status: "stale", canReset: false });
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.service.snapshot().accounts).toEqual([]);
  });
  it("passes only the chat route to the native reader and publishes each report as read", async () => {
    const f = setup();
    const unavailable = { ...usageAccount(), status: "unavailable" as const, windows: [] };
    f.read.mockResolvedValueOnce(usageAccount());
    await f.service.refresh();
    expect(f.read).toHaveBeenLastCalledWith(expect.anything());
    f.read.mockResolvedValueOnce(unavailable);
    expect((await f.service.refresh(true, false)).accounts[0]).toMatchObject({ status: "unavailable", windows: [] });
    f.read.mockResolvedValueOnce(unavailable);
    expect(await f.service.nativeAccount("codex", true, "model", "/chat")).toMatchObject({ status: "unavailable", windows: [] });
    expect(f.read).toHaveBeenLastCalledWith(expect.anything(), "model", "/chat");
  });
  it("keeps the last reported windows as stale when a read fails for the same subscription login", async () => {
    const f = setup();
    const ready = { ...usageAccount({ id: "native:cursor", providerId: "cursor", identityKey: null }), credentialFingerprint: "c".repeat(64) };
    const failed = { ...ready, status: "error" as const, windows: [], updatedAt: null, detail: "The provider asked Inertia to wait 5 min before checking quota again." };
    f.read.mockResolvedValueOnce(ready).mockResolvedValueOnce(failed);
    await f.service.refresh(true);
    const kept = (await f.service.refresh(true)).accounts[0]!;
    expect(kept).toMatchObject({ status: "stale", windows: ready.windows, updatedAt: ready.updatedAt, detail: failed.detail, canReset: false });
    f.read.mockResolvedValueOnce({ ...failed, credentialFingerprint: "d".repeat(64) });
    expect((await f.service.refresh(true)).accounts[0]).toMatchObject({ status: "error", windows: [] });
  });
  it("does not carry Antigravity windows across a failed read because its login cannot be verified", async () => {
    const f = setup();
    const ready = usageAccount({ id: "native:antigravity", providerId: "antigravity", providerLabel: "Antigravity", label: "Antigravity account",
      email: null, plan: null, identityKey: null, credits: null, canReset: false,
      windows: [{ id: "antigravity:alpha:alpha-weekly", label: "Alpha · Weekly", remainingPercent: 40, windowMinutes: 10_080, resetsAt: null }] });
    const failed = { ...ready, status: "error" as const, windows: [], updatedAt: null, detail: "Antigravity did not report account quota." };
    f.read.mockResolvedValueOnce(ready).mockResolvedValueOnce(failed);
    expect((await f.service.refresh(true)).accounts[0]).toMatchObject({ status: "ready", windows: ready.windows });
    expect((await f.service.refresh(true)).accounts[0]).toMatchObject({ status: "error", windows: [], detail: failed.detail });
  });
  it("does not ask for a manual refresh when an account cannot be read", async () => {
    const f = setup();
    f.read.mockRejectedValueOnce(new Error("unreadable"));
    const account = (await f.service.refresh(true)).accounts[0]!;
    expect(account).toMatchObject({ status: "error", detail: "Account usage could not be read." });
  });
  it("keeps a chat's not-ready or failing account read for 15 seconds, and a forced read bypasses it", async () => {
    vi.useFakeTimers({ now: Date.parse("2030-01-01T00:00:00.000Z"), toFake: ["Date"] });
    try {
      const f = setup();
      const at = () => new Date().toISOString();
      f.read.mockImplementationOnce(async () => ({ ...usageAccount(), status: "unavailable", windows: [], detail: "Codex is not ready.", checkedAt: at() }))
        .mockImplementationOnce(async () => ({ ...usageAccount(), status: "error", windows: [], detail: "Codex quota could not be refreshed.", checkedAt: at() }))
        .mockImplementation(async () => ({ ...usageAccount(), checkedAt: at() }));
      const read = (force = false) => f.service.nativeAccount("codex", force, "model", "/chat");
      expect(await read()).toMatchObject({ status: "unavailable" });
      for (const seconds of [1, 3, 10]) {
        vi.setSystemTime(Date.parse("2030-01-01T00:00:00.000Z") + seconds * 1_000);
        expect(await read()).toMatchObject({ status: "unavailable" });
      }
      expect(f.read).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.parse("2030-01-01T00:00:16.000Z"));
      expect(await read()).toMatchObject({ status: "error" });
      expect(await read(true)).toMatchObject({ status: "ready" });
      expect(f.read).toHaveBeenCalledTimes(3);
      vi.setSystemTime(Date.parse("2030-01-01T00:00:50.000Z"));
      expect(await read()).toMatchObject({ status: "ready" });
      expect(f.read).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps chat-scoped reads out of the Limits page accounts", async () => {
    const f = setup();
    const ready = usageAccount();
    f.read.mockImplementation(async (_info, model) => model ? { ...ready, status: "unsupported", windows: [], detail: "Other model." } : ready);
    expect((await f.service.refresh(true)).accounts[0]).toMatchObject({ status: "ready" });
    expect(await f.service.nativeAccount("codex", false, "another-model", "/chat")).toMatchObject({ status: "unsupported" });
    expect(f.service.snapshot().accounts[0]).toMatchObject({ status: "ready", windows: ready.windows });
    expect(await f.service.nativeAccount("codex", false, "another-model", "/chat")).toMatchObject({ status: "unsupported" });
    expect(f.read).toHaveBeenCalledTimes(2);
  });
  it("runs an explicit refresh pressed during a background refresh as its own explicit read", async () => {
    const f = setup();
    let release!: () => void;
    const gate = new Promise<void>((done) => { release = done; });
    f.read.mockImplementationOnce(async () => { await gate; return usageAccount(); });
    const background = f.service.refresh(true, false);
    const explicit = f.service.refresh(true, true);
    release();
    await Promise.all([background, explicit]);
    expect(f.read).toHaveBeenCalledTimes(2);
  });
  it("upgrades exact schema 73 transactionally without rewriting released migration records", () => {
    const db = new Database(":memory:"); databases.push(db); migrateRuntimeDatabase(db, 73);
    const history = db.prepare("SELECT * FROM schema_migrations ORDER BY version").all();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'usage_%'").all()).toEqual([]);
    migrateRuntimeDatabase(db);
    expect(db.prepare("SELECT * FROM schema_migrations WHERE version <= 73 ORDER BY version").all()).toEqual(history);
    expect(new UsageLimitsRepository(db).sources()).toEqual([]);
    const total = db.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get();
    migrateRuntimeDatabase(db); expect(db.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get()).toEqual(total);
  });
  it("does no startup work, coalesces reads and does not redeem while inspecting", async () => {
    const f = setup(); expect(f.read).not.toHaveBeenCalled();
    await Promise.all([f.service.refresh(), f.service.refresh()]);
    await f.service.refresh(); expect(f.read).toHaveBeenCalledOnce();
    f.service.prepareReset("native:codex"); expect(f.consume).not.toHaveBeenCalled();
  });
  it("serializes overlapping confirmations for the same credit", async () => {
    const f = setup(); await f.service.refresh();
    const first = f.service.prepareReset("native:codex"); const second = f.service.prepareReset("native:codex");
    expect(first.id).toBe(second.id);
    await Promise.all([f.service.consumeReset(first.id), f.service.consumeReset(second.id)]);
    expect(f.consume).toHaveBeenCalledOnce();
  });
  it("keeps count-only native retry identity through uncertainty, quota changes and a service restart", async () => {
    const f = setup(); f.read.mockResolvedValue(usageAccount({ credits: { availableCount: 2, nextCreditId: null, expiresAt: null } }));
    await f.service.refresh(); const first = f.service.prepareReset("native:codex");
    expect(first.creditId).toBeNull();
    f.consume.mockRejectedValueOnce(new Error("simulated timeout"));
    await expect(f.service.consumeReset(first.id)).rejects.toThrow("uncertain");
    const restarted = new UsageLimitsService(f.deps);
    f.read.mockResolvedValue(usageAccount({ windows: [], canReset: false, credits: { availableCount: 0, nextCreditId: null, expiresAt: null } }));
    await restarted.refresh(); expect(restarted.snapshot().accounts[0]).toMatchObject({ pendingReset: true, canReset: false, credits: { availableCount: 0 } }); const retry = restarted.prepareReset("native:codex");
    expect(retry.id).toBe(first.id);
    await restarted.consumeReset(retry.id);
    expect(f.consume.mock.calls[1]?.[0]).toEqual(expect.objectContaining({ id: first.id, creditId: null }));
  });
  it("shares one open account confirmation when another source reports a different credit detail", async () => {
    const f = setup(); f.read.mockResolvedValue(usageAccount({ credits: { availableCount: 2, nextCreditId: null, expiresAt: null } }));
    await f.service.refresh(); const first = f.service.prepareReset("native:codex");
    f.read.mockResolvedValue(usageAccount()); await f.service.refresh(true);
    const second = f.service.prepareReset("native:codex"); expect(second.id).toBe(first.id);
    await Promise.all([f.service.consumeReset(first.id), f.service.consumeReset(second.id)]);
    expect(f.consume).toHaveBeenCalledOnce();
  });
  it("keeps a count-only native retry on its compatible route when a hub reports a credit ID", async () => {
    const f = setup(); const identityKey = opaqueUsageIdentity("codex", "stable-provider-account");
    f.read.mockResolvedValue(usageAccount({ identityKey, credits: { availableCount: 1, nextCreditId: null, expiresAt: null } }));
    const hub = new CliproxyUsageClient(); f.deps.hub = hub;
    f.deps.credentials = { resolve: async () => "synthetic-key", forget: async () => true, status: async () => ({ hasSecret: true, credentialGeneration: "fixture" }) };
    const auth = { id: "account", auth_index: "index", provider: "codex", id_token: { chatgpt_account_id: "stable-provider-account" } };
    vi.spyOn(hub, "accounts").mockResolvedValue([auth]);
    vi.spyOn(hub, "read").mockImplementation(async (source) => usageAccount({ id: `hub:${source.id}:account`, identityKey, updatedAt: new Date(Date.now()+1000).toISOString() }));
    const hubConsume = vi.spyOn(hub, "consume");
    const service = new UsageLimitsService(f.deps); await service.refresh(); const first = service.prepareReset("native:codex");
    f.consume.mockRejectedValueOnce(new Error("simulated timeout")); await expect(service.consumeReset(first.id)).rejects.toThrow("uncertain");
    const source = { id: crypto.randomUUID(), label: "Hub", url: "https://hub.example.test", enabled: true };
    await service.saveSource(source); await service.refresh(true);
    expect(() => service.prepareReset(`hub:${source.id}:account`)).toThrow("credit ID");
    expect(f.repository.attempt(first.id)?.confirmation).toMatchObject({ accountId: "native:codex", creditId: null });
    const [visible] = deduplicateUsageAccounts(service.snapshot().accounts);
    expect(visible).toMatchObject({ id: "native:codex", pendingReset: true });
    const retry = service.prepareReset(visible!.id); expect(retry.id).toBe(first.id);
    await service.consumeReset(retry.id); expect(hubConsume).not.toHaveBeenCalled();
    expect(f.consume.mock.calls[1]?.[0]).toMatchObject({ id: first.id, creditId: null });
  });
  it("rebinds a pending reset to a freshly verified re-added hub while preserving account, credit and retry identity", async () => {
    const f = setup(); f.deps.providers = () => [];
    const hub = new CliproxyUsageClient();
    const auth = { id: "account-entry", auth_index: "account-index", provider: "codex", id_token: { chatgpt_account_id: "stable-provider-account" } };
    const identityKey = opaqueUsageIdentity("codex", auth.id_token.chatgpt_account_id);
    const accounts = vi.spyOn(hub, "accounts").mockResolvedValue([auth]);
    vi.spyOn(hub, "read").mockImplementation(async (source) => usageAccount({ id: `hub:${source.id}:${auth.id}`, identityKey, sources: [source.label] }));
    const consume = vi.spyOn(hub, "consume").mockRejectedValueOnce(new Error("uncertain outcome")).mockResolvedValue("alreadyRedeemed");
    f.deps.hub = hub; f.deps.credentials = { resolve: async () => "synthetic-key", forget: async () => true, status: async () => ({ hasSecret: true, credentialGeneration: "fixture" }) };
    const service = new UsageLimitsService(f.deps);
    const original = { id: crypto.randomUUID(), label: "Original hub", url: "https://original.example.test", enabled: true };
    await service.saveSource(original); await service.refresh();
    const first = service.prepareReset(`hub:${original.id}:${auth.id}`);
    await expect(service.consumeReset(first.id)).rejects.toThrow("uncertain");
    await service.removeSource(original.id);
    const replacement = { ...original, id: crypto.randomUUID(), label: "Reconnected hub", url: "https://replacement.example.test" };
    await service.saveSource(replacement); await service.refresh(true);
    const retry = service.prepareReset(`hub:${replacement.id}:${auth.id}`);
    expect(retry).toMatchObject({ id: first.id, accountKey: first.accountKey, creditId: first.creditId, accountId: `hub:${replacement.id}:${auth.id}` });
    // Even a same-email hub entry must still prove its provider-owned account at redemption.
    accounts.mockResolvedValueOnce([{ ...auth, id_token: { chatgpt_account_id: "different-account" } }]);
    await expect(service.consumeReset(retry.id)).rejects.toThrow("uncertain"); expect(consume).toHaveBeenCalledOnce();
    expect(await service.consumeReset(retry.id)).toBe("alreadyRedeemed");
    expect(consume.mock.calls[1]?.slice(0, 6)).toEqual([replacement, "synthetic-key", auth, first.creditId, first.id, expect.any(AbortSignal)]);
  });
  it("allows a new explicit attempt after a non-consuming outcome and newly eligible quota", async () => {
    const f = setup(); f.consume.mockResolvedValueOnce("nothingToReset"); await f.service.refresh();
    const first = f.service.prepareReset("native:codex"); expect(await f.service.consumeReset(first.id)).toBe("nothingToReset");
    const changed = usageAccount(); changed.windows[0]!.remainingPercent = 0; f.read.mockResolvedValue(changed); await f.service.refresh(true);
    const next = f.service.prepareReset("native:codex"); expect(next.id).not.toBe(first.id); expect(next.creditId).toBe(first.creditId);
    expect(await f.service.consumeReset(first.id)).toBe("nothingToReset"); expect(f.consume).toHaveBeenCalledOnce();
    expect(await f.service.consumeReset(next.id)).toBe("reset"); expect(f.consume).toHaveBeenCalledTimes(2);
  });
  it("rejects changed accounts before any redemption", async () => {
    const f = setup(); await f.service.refresh(); const first = f.service.prepareReset("native:codex");
    f.read.mockResolvedValue(usageAccount({ identityKey: "account-b" })); await f.service.refresh(true);
    await expect(f.service.consumeReset(first.id)).rejects.toThrow("account changed"); expect(f.consume).not.toHaveBeenCalled();
  });
  it("preserves stale quota only for a verified identical account", async () => {
    const f = setup(); await f.service.refresh();
    f.read.mockResolvedValue(usageAccount({ windows: [], status: "error", canReset: false }));
    let result = await f.service.refresh(true);
    expect(result.accounts[0]).toMatchObject({ status: "stale", canReset: false, windows: [expect.objectContaining({ remainingPercent: 60 })] });
    f.read.mockResolvedValue(usageAccount({ identityKey: "changed", windows: [], status: "error", canReset: false }));
    result = await f.service.refresh(true); expect(result.accounts[0]?.windows).toEqual([]);
  });
  it("uses the vault's opaque reference for source credentials", async () => {
    const f = setup(); const source = { id: crypto.randomUUID(), label: "Hub", url: "https://hub.example.test", enabled: true };
    const expected = backendSecretReferenceForProfile(`usage-source:${source.id}`);
    const status = vi.fn(async (reference: string) => ({ hasSecret: reference === expected, credentialGeneration: "fixture" }));
    const forget = vi.fn(async () => true); f.deps.credentials = { resolve: async () => null, status, forget };
    await f.service.saveSource(source); expect(status.mock.calls[0]?.[0]).toBe(expected);
    await f.service.removeSource(source.id); expect(forget).toHaveBeenCalledWith(expected, f.deps.signal);
  });
  it("retains a hub and its accounts until vault removal succeeds, including an uncertain retry", async () => {
    const f = setup();
    const source = { id: crypto.randomUUID(), label: "Hub", url: "https://hub.example.test", enabled: true };
    const accountId = `hub:${source.id}:account`;
    const hub = new CliproxyUsageClient();
    vi.spyOn(hub, "accounts").mockResolvedValue([{ id: "account", auth_index: "index", provider: "codex" }]);
    vi.spyOn(hub, "read").mockResolvedValue(usageAccount({ id: accountId }));
    let rejectForget!: (error: Error) => void;
    const forget = vi.fn(() => new Promise<boolean>((_resolve, reject) => { rejectForget = reject; }));
    f.deps.hub = hub;
    f.deps.credentials = { resolve: async () => "synthetic-key", status: async () => ({ hasSecret: true, credentialGeneration: "fixture" }), forget };
    const service = new UsageLimitsService(f.deps);
    await service.saveSource(source); await service.refresh();
    const before = service.snapshot();
    const removal = service.removeSource(source.id).catch((error: unknown) => error);
    await Promise.resolve();
    try {
      expect(f.repository.sources()).toEqual([source]);
      expect(service.snapshot()).toEqual(before);
    } finally {
      rejectForget(new Error("Secure storage request timed out"));
      expect(await removal).toEqual(new Error("Secure storage request timed out"));
    }
    expect(service.snapshot()).toEqual(before);
    // The first request may have erased the key despite losing its acknowledgement.
    forget.mockResolvedValue(false);
    expect((await service.removeSource(source.id)).sources).toEqual([]);
    expect(service.snapshot().accounts.some(({ id }) => id === accountId)).toBe(false);
    expect(() => service.prepareReset(accountId)).toThrow("Refresh");
  });
  it("keeps hub removal retryable if database deletion fails after forgetting the key", async () => {
    const f = setup();
    const source = { id: crypto.randomUUID(), label: "Hub", url: "https://hub.example.test", enabled: false };
    const forget = vi.fn(async () => true);
    f.deps.credentials = { resolve: async () => null, status: async () => ({ hasSecret: false, credentialGeneration: null }), forget };
    await f.service.saveSource(source);
    vi.spyOn(f.repository, "removeSource").mockImplementationOnce(() => {
      expect(forget).toHaveBeenCalledOnce();
      throw new Error("Database write failed");
    });
    await expect(f.service.removeSource(source.id)).rejects.toThrow("Database write failed");
    expect(f.repository.sources()).toEqual([source]);
    forget.mockResolvedValue(false);
    expect((await f.service.removeSource(source.id)).sources).toEqual([]);
    expect(forget).toHaveBeenCalledTimes(2);
  });
  it("rejects expired confirmations before marking attempted and renews the original ID", async () => {
    const f = setup(); await f.service.refresh(); const first = f.service.prepareReset("native:codex");
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse(first.expiresAt) + 1);
    try {
      const error = await f.service.consumeReset(first.id).catch((error: unknown) => error);
      expect(publicRuntimeError(error)).toBe(USAGE_RESET_CONFIRMATION_EXPIRED);
      expect(f.repository.attempt(first.id)?.attempted).toBe(false); expect(f.consume).not.toHaveBeenCalled();
      const renewed = f.service.prepareReset("native:codex"); expect(renewed.id).toBe(first.id); expect(Date.parse(renewed.expiresAt)).toBeGreaterThan(Date.now());
      await f.service.consumeReset(renewed.id); expect(f.consume).toHaveBeenCalledOnce();
    } finally { now.mockRestore(); }
  });
  it("does not forward an existing management key to an edited origin", async () => {
    const f = setup(); const source = { id: crypto.randomUUID(), label: "Hub", url: "https://hub.example.test", enabled: false };
    await f.service.saveSource(source);
    await expect(f.service.saveSource({ ...source, url: "https://different.example.test" })).rejects.toThrow("new management key");
    expect(f.repository.sources()).toEqual([source]);
  });
  it("states that usage is not available for API key routes without reading any account", async () => {
    const f = setup();
    f.deps.customProfiles = () => [
      { id: "custom:anthropic-key", label: "Anthropic API key", routeKind: "api-key" },
    ];
    const snapshot = await f.service.refresh(true);
    expect(snapshot.accounts.find(({ id }) => id === "profile:custom:anthropic-key")).toMatchObject({
      providerId: "custom",
      label: "Anthropic API key",
      status: "unavailable",
      detail: "Usage and limits are not available for API keys.",
      windows: [],
    });
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.read.mock.calls[0]?.[0]).toMatchObject({ id: "codex" });
  });
  it("reads every provider at once and publishes each account as soon as it answers", async () => {
    const f = setup();
    const [codex, claude] = initialProviderSnapshots(false).filter(({ id }) => id === "codex" || id === "claude")
      .map((info) => ({ ...info, available: true, canRun: true }));
    f.deps.providers = () => [codex!, claude!];
    let releaseCodex!: () => void;
    const codexGate = new Promise<void>((done) => { releaseCodex = done; });
    f.read.mockImplementation(async (info) => {
      if (info.id === "codex") await codexGate;
      return usageAccount({ id: `native:${info.id}`, providerId: info.id, providerLabel: info.label, identityKey: `account-${info.id}` });
    });
    const refresh = f.service.refresh(true);
    await vi.waitFor(() => expect(f.service.snapshot().accounts.map(({ id }) => id)).toEqual(["native:claude"]));
    expect(f.read).toHaveBeenCalledTimes(2);
    releaseCodex();
    expect((await refresh).accounts.map(({ id }) => id)).toEqual(["native:codex", "native:claude"]);
  });
  it("shows the last reported quota at once and replaces it when the account answers", async () => {
    const f = setup();
    const reportedAt = new Date(Date.now() - 3_600_000).toISOString();
    const reset = new Date(Date.now() + 86_400_000).toISOString();
    const claude = { ...initialProviderSnapshots(false).find(({ id }) => id === "claude")!, available: true, canRun: true,
      rateLimits: [{ id: "claude:seven_day", label: "Weekly", usedPercent: 40, remainingPercent: 60, windowMinutes: 10_080, resetsAt: reset }],
      metadataState: { ...initialProviderSnapshots(false)[0]!.metadataState, rateLimits: { freshness: "stale" as const, provenance: "persistent-cache" as const, updatedAt: reportedAt, lastAttemptedAt: reportedAt, refreshing: false } } };
    f.deps.providers = () => [claude];
    expect(f.read).not.toHaveBeenCalled();
    expect(f.service.snapshot()).toMatchObject({ checkedAt: null, accounts: [{
      id: "native:claude", status: "stale", canReset: false, identityKey: null, updatedAt: reportedAt,
      windows: [{ id: "claude:seven_day", label: "Weekly", remainingPercent: 60 }],
    }] });
    f.read.mockResolvedValueOnce(usageAccount({ id: "native:claude", providerId: "claude", providerLabel: "Claude",
      windows: [{ id: "claude:seven_day", label: "Weekly", remainingPercent: 55, windowMinutes: 10_080, resetsAt: reset }] }));
    const refreshed = await f.service.refresh(true);
    expect(refreshed.accounts).toHaveLength(1);
    expect(refreshed.accounts[0]).toMatchObject({ status: "ready", windows: [{ remainingPercent: 55 }] });
    expect(f.service.snapshot().accounts).toHaveLength(1);
  });
  it("records new sources without changing agent profiles or making network requests", async () => {
    const f = setup(); const profiles = vi.fn(() => []); f.deps.customProfiles = profiles;
    await f.service.saveSource({ id: crypto.randomUUID(), label: "Disabled hub", url: "https://hub.example.test", enabled: false });
    expect(f.read).not.toHaveBeenCalled(); expect(profiles).not.toHaveBeenCalled();
  });
});
