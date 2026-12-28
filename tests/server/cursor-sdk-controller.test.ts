import { beforeEach, describe, expect, it, vi } from "vitest";
import { CursorSdkController } from "../../src/server/provider/cursor-sdk-controller";
import { CURSOR_SDK_VERSION } from "../../src/shared/cursor-sdk-auth";

const service = vi.hoisted(() => ({ status: vi.fn(), models: vi.fn(), login: vi.fn(), installation: vi.fn() }));
vi.mock("../../src/server/provider/cursor-sdk-service", () => ({
  cursorSdkStatus: service.status, cursorSdkModels: service.models, cursorSdkLogin: service.login,
}));
vi.mock("../../src/server/provider/cursor-sdk-installation", () => ({ inspectCursorSdkInstallation: service.installation }));

beforeEach(() => {
  vi.resetAllMocks();
  service.status.mockResolvedValue({ available: true, hasCredential: true, sdkVersion: CURSOR_SDK_VERSION });
  service.models.mockResolvedValue([{ id: "fixture-model", displayName: "Fixture model" }]);
  service.login.mockResolvedValue({ expiresAt: Date.now() + 60_000 });
  service.installation.mockReturnValue({ fingerprint: "fixture-installation" });
});

function fixture() {
  const controller = new CursorSdkController({ stateRoot: "/fixture", credentials: {
    resolve: async () => "fixture-token", status: async () => ({ hasSecret: true, credentialGeneration: "fixture-generation" }),
  } }, () => ({}));
  const signal = new AbortController().signal;
  return { controller, invoke: {
    status: () => controller.status(signal), models: () => controller.discoverModels(signal),
    login: () => controller.login(() => undefined, signal),
  } };
}

describe("Cursor SDK account cleanup quarantine", () => {
  it("restores a saved route once for simultaneous checks and keeps it across an unchanged status refresh", async () => {
    const { controller, invoke } = fixture();
    const signal = new AbortController().signal;
    await Promise.all([controller.ensureCatalog(signal), controller.ensureCatalog(signal)]);
    await controller.ensureCatalog(signal);
    expect(service.status).toHaveBeenCalledOnce();
    expect(service.models).toHaveBeenCalledOnce();
    await invoke.status();
    expect(() => controller.requireModel("fixture-model")).not.toThrow();
    service.installation.mockReturnValue({ fingerprint: "updated-installation" });
    await invoke.status();
    expect(() => controller.requireModel("fixture-model")).toThrow(/catalog/u);
    service.models.mockResolvedValueOnce([{ id: "replacement", displayName: "Replacement" }]);
    await controller.ensureCatalog(signal);
    expect(() => controller.requireModel("fixture-model")).toThrow(/catalog/u);
    expect(() => controller.requireModel("replacement")).not.toThrow();
    expect(service.models).toHaveBeenCalledTimes(2);
  });

  it("never restores models after sign-out and retries an interrupted catalog load", async () => {
    const { controller, invoke } = fixture();
    await invoke.status();
    await invoke.models();
    service.status.mockResolvedValue({ available: true, hasCredential: false, sdkVersion: CURSOR_SDK_VERSION });
    await invoke.status();
    expect(() => controller.requireModel("fixture-model")).toThrow();
    const signal = new AbortController().signal;
    await expect(controller.ensureCatalog(signal)).rejects.toThrow();
    expect(service.models).toHaveBeenCalledOnce();
    service.status.mockResolvedValue({ available: true, hasCredential: true, sdkVersion: CURSOR_SDK_VERSION });
    service.models.mockRejectedValueOnce(new Error("Cannot reach the catalog"));
    await expect(controller.ensureCatalog(signal)).rejects.toThrow();
    await controller.ensureCatalog(signal);
    expect(() => controller.requireModel("fixture-model")).not.toThrow();
  });

  it("checks vault changes before reusing a catalog without launching an account worker on every check", async () => {
    let generation: string | null = "first";
    const controller = new CursorSdkController({ stateRoot: "/fixture", credentials: {
      resolve: async () => null,
      status: async () => ({ hasSecret: generation !== null, credentialGeneration: generation }),
    } }, () => ({}));
    const signal = new AbortController().signal;
    await controller.ensureCatalog(signal);
    await controller.ensureCatalog(signal);
    expect(service.models).toHaveBeenCalledOnce();
    generation = "next";
    service.models.mockResolvedValueOnce([{ id: "new-model", displayName: "New model" }]);
    await controller.ensureCatalog(signal);
    expect(controller.hasModel("fixture-model")).toBe(false);
    expect(controller.hasModel("new-model")).toBe(true);
    generation = null;
    await expect(controller.ensureCatalog(signal)).rejects.toThrow();
    expect(controller.hasModel("new-model")).toBe(false);
    expect(service.models).toHaveBeenCalledTimes(2);
  });

  it.each(["status", "models", "login"] as const)("invalidates launch evidence and all account admission after %s cleanup uncertainty", async (kind) => {
    const { controller, invoke } = fixture();
    await invoke.status();
    await invoke.models();
    expect(() => controller.requireModel("fixture-model")).not.toThrow();
    const error = Object.assign(new Error("fixture-private-cleanup"), { code: "process-tree-termination-unconfirmed" });
    service[kind].mockRejectedValueOnce(error);
    await expect(invoke[kind]()).rejects.toBe(error);
    const counts = [service.status, service.models, service.login].map((mock) => mock.mock.calls.length);
    expect(controller.currentInstallation()).toBeUndefined();
    controller.invalidate();
    await expect(invoke.status()).rejects.toMatchObject({ code: "process-tree-termination-unconfirmed" });
    await expect(invoke.models()).rejects.toMatchObject({ code: "process-tree-termination-unconfirmed" });
    await expect(invoke.login()).rejects.toMatchObject({ code: "process-tree-termination-unconfirmed" });
    await expect(controller.ensureCatalog(new AbortController().signal)).rejects.toMatchObject({ code: "process-tree-termination-unconfirmed" });
    expect([service.status, service.models, service.login].map((mock) => mock.mock.calls.length)).toEqual(counts);
    expect(() => controller.requireModel("fixture-model")).toThrow("Refresh Cursor SDK discovery");
  });

  it("allows recovery from ordinary account failures without clearing a cleanup quarantine", async () => {
    const { controller, invoke } = fixture();
    service.status.mockRejectedValueOnce(new Error("ordinary unavailable"));
    await expect(invoke.status()).rejects.toThrow("ordinary unavailable");
    await invoke.status();
    await invoke.models();
    expect(() => controller.requireModel("fixture-model")).not.toThrow();
  });
});
