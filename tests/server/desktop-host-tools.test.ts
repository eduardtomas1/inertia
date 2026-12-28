import { randomUUID } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopBridge, DesktopEnd, DesktopResult } from "../../src/node/desktop-protocol";
import type { ProviderHostToolBridge, ProviderHostToolCall } from "../../src/server/provider/contracts";
import { createConversationCommandHandler, type ConversationCommandDependencies } from "../../src/server/runtime/commands/conversation-commands";
import { createProjectWorkspaceCommandHandler, type ProjectWorkspaceCommandDependencies } from "../../src/server/runtime/commands/project-workspace-commands";
import { DESKTOP_TOOL_NAMES, desktopImagesAccepted } from "../../src/server/runtime/desktop-host-tools";
import type { AgentTurn, ProviderId, ProviderInfo } from "../../src/shared/contracts";
import { PROVIDER_IDS } from "../../src/shared/provider";
import { MAX_PROVIDER_HOST_TOOL_RESULT_BYTES } from "../../src/shared/provider-host-tools";
import { providerNativeBackendProfile, providerNativeHarnessId } from "../../src/shared/model-routing";
import { applyTurnHostToolExposure } from "../../src/server/runtime/turns/turn-provider-host-tools";
import { createSurfaceRuntime, openToolTransport, type SurfaceRuntime } from "../helpers/agent-tool-surface";

const runtimes: SurfaceRuntime[] = [];
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.close()));
});

async function surface(enabled = true, full = false, providerId?: ProviderId) {
  let end!: DesktopEnd;
  const desktop = {
    onEnded: (notify: DesktopEnd) => { end = notify; },
    perform: vi.fn<DesktopBridge["perform"]>(async () => ({ ok: true, text: JSON.stringify({ observationId: randomUUID() }) })),
    close: vi.fn<DesktopBridge["close"]>(),
  };
  const runtime = await createSurfaceRuntime({ desktopAccess: enabled, desktop, providerId, accessMode: full ? "full" : "supervised" });
  runtimes.push(runtime);
  return { ...runtime, desktop, end };
}

function call(bridge: ProviderHostToolBridge, tool: string, args: unknown, options: Partial<ProviderHostToolCall> = {}) {
  return bridge.invoke({
    tool: "inertia_desktop_" + tool, arguments: args, toolCallId: randomUUID(),
    providerTurnId: "turn", providerThreadId: "thread", signal: new AbortController().signal,
    requestApproval: async () => "approve", ...options,
  });
}

describe("desktop host tools", () => {
  it("only advertises the pack to opted in projects", async () => {
    const off = await surface(false);
    const on = await surface();
    const desktop = (runtime: SurfaceRuntime) => runtime.bridge.definitions.map(({ name }) => name).filter((name) => DESKTOP_TOOL_NAMES.has(name));
    expect(desktop(off)).toEqual([]);
    expect(desktop(on)).toEqual([...DESKTOP_TOOL_NAMES]);
    expect((await call(off.bridge, "observe", {})).text).toContain("desktop_disabled");
    expect(off.desktop.perform).not.toHaveBeenCalled();
    expect(on.bridge.instructions?.map((item) => item.label)).toContain("inertia-desktop");
  });

  it.each(["deny", "cancel", "timeout"] as const)("respects %s without retrying in supervised chats", async (decision) => {
    const { bridge, desktop } = await surface();
    const requestApproval = vi.fn(async () => decision);
    expect((await call(bridge, "observe", { control: true }, { requestApproval })).success).toBe(false);
    expect((await call(bridge, "observe", {}, { requestApproval })).text).toContain("desktop_stopped");
    expect(requestApproval).toHaveBeenCalledTimes(1);
    expect(desktop.perform).not.toHaveBeenCalled();
  });

  it("uses Full Access for discovery, activation and subsequent control without another prompt", async () => {
    const { bridge, desktop } = await surface(true, true);
    const requestApproval = vi.fn(async () => "deny" as const);
    for (const [tool, args] of [
      ["windows", {}], ["windows", { pid: 42 }], ["observe", { pid: 42, title: "Test" }],
      ["click", { observationId: randomUUID(), ref: "e1" }],
    ] as const) {
      const result = await call(bridge, tool, args, { requestApproval });
      expect(result.success, result.text).toBe(true);
    }
    expect(desktop.perform.mock.calls[0]![1]).toMatchObject({ kind: "start", control: true, fullAccess: true, initial: { kind: "windows" } });
    expect(desktop.perform.mock.calls[2]![1]).toEqual({ kind: "observe", pid: 42, title: "Test" });
    expect(requestApproval).not.toHaveBeenCalled();
    expect((await call(bridge, "observe", { pid: 41 })).success).toBe(true);
  });

  it("asks once for desktop-wide control, then keeps that scope while moving between apps", async () => {
    const { bridge, desktop } = await surface();
    const requestApproval = vi.fn<ProviderHostToolCall["requestApproval"]>(async () => "approve");
    const options = { requestApproval };
    expect((await call(bridge, "windows", { control: true }, options)).success).toBe(true);
    expect(requestApproval.mock.calls[0]?.[0]).toMatchObject({
      scope: "turn", title: "Allow control of your desktop?", detail: expect.stringContaining("across apps and displays"),
    });
    expect(desktop.perform.mock.calls[0]![1]).toMatchObject({ scope: "desktop", fullAccess: false, control: true, initial: { kind: "windows" } });
    for (const [tool, args] of [
      ["observe", { pid: 82, display: 2 }],
      ["move", { point: { x: 56, y: 29 } }],
      ["click", { point: { x: 10, y: 20 }, count: 2, button: "right" }],
      ["drag", { start: { x: 3, y: 0 }, end: { x: 6, y: 12 }, modifiers: ["Shift"] }],
      ["scroll", { point: { x: 1, y: 1 }, dx: 5, dy: -1 }],
      ["type", { text: "Draft" }], ["keypress", { key: "Meta+Space" }],
      ["observe", { pid: 36, title: "Notes" }],
    ] as const) {
      const input = tool === "observe" ? args : { observationId: randomUUID(), ...args };
      expect((await call(bridge, tool, input, options)).success).toBe(true);
      expect(desktop.perform.mock.lastCall?.[1]).toEqual({ kind: tool, ...input });
    }
    expect(requestApproval).toHaveBeenCalledOnce();
    expect((await call(bridge, "observe", { scope: "window" })).text).toContain("desktop_scope");
  });

  it("keeps an explicit single-window grant pinned and rejects escalation", async () => {
    const { bridge, desktop } = await surface(true, true);
    await call(bridge, "observe", { scope: "window" });
    expect((await call(bridge, "observe", { pid: 41 })).text).toContain("desktop_pinned");
    expect((await call(bridge, "windows", {})).text).toContain("desktop_pinned");
    expect((await call(bridge, "observe", { scope: "desktop" })).text).toContain("desktop_scope");
    expect((await call(bridge, "observe", { display: 2 })).text).toContain("desktop_scope");
    expect(desktop.perform).toHaveBeenCalledOnce();
  });

  it("rejects malformed or ambiguous gestures and reserved shortcuts at the tool boundary", async () => {
    const { bridge, desktop } = await surface(true, true);
    const point = { x: 5, y: 9 };
    for (const [tool, args] of [
      ["observe", { scope: "all" }], ["observe", { display: -1 }], ["keypress", { key: "Ctrl+Shift+Y" }],
      ["keypress", { key: "Shift+Ctrl+u" }], ["keypress", { key: "Ctrl+Ctrl+x" }], ["keypress", { key: "Ctrl+foo" }],
      ["type", { text: "press\nEnter" }], ["move", { point: { x: -1, y: 8 } }], ["click", { ref: "e3", count: 2 }],
      ["click", { point, ref: "e3" }], ["click", { point, modifiers: ["Alt", "Alt"] }],
      ["drag", { start: point }], ["scroll", { point }], ["scroll", { point, dx: 101 }], ["scroll", { ref: "e2", dy: 2 }],
    ] as const) {
      const input = tool === "observe" ? args : { observationId: randomUUID(), ...args };
      expect((await call(bridge, tool, input)).text).toContain("invalid_arguments");
    }
    expect(desktop.perform).not.toHaveBeenCalled();
  });

  it("can request a view-only window after Full Access discovery", async () => {
    const { bridge, desktop } = await surface(true, true);
    await call(bridge, "windows", {});
    await call(bridge, "observe", { control: false, pid: 73 });
    expect(desktop.perform.mock.lastCall?.[1]).toMatchObject({ kind: "observe", pid: 73, viewOnly: true });
    expect((await call(bridge, "observe", { control: true })).text).toContain("desktop_view_only");
  });

  it("ends sharing if a result echoes a known secret and withholds its screenshot", async () => {
    const { bridge, desktop, secrets } = await surface(true, true, "codex");
    const secret = "local-fixture-private-value";
    vi.spyOn(secrets, "containsSecret").mockImplementation((value) => JSON.stringify(value).includes(secret));
    desktop.perform.mockResolvedValueOnce({ ok: true, text: JSON.stringify({ label: secret }), image: png });
    const result = await call(bridge, "observe", {});
    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(result.images).toBeUndefined();
    expect(desktop.close).toHaveBeenCalledOnce();
  });

  it("refuses known secrets before native input and strips pixels on a text-only route", async () => {
    const { bridge, desktop, secrets } = await surface(true, true);
    const secret = "local-fixture-private-value";
    vi.spyOn(secrets, "containsSecret").mockImplementation((value) => JSON.stringify(value).includes(secret));
    desktop.perform.mockResolvedValueOnce({ ok: true, text: '{"label":"[inertia-desktop]"}', image: png });
    const result = await call(bridge, "observe", {});
    expect(result.success).toBe(true);
    expect(JSON.parse(result.text).label).toBe("\\[inertia-desktop]");
    expect(result.images).toBeUndefined();
    const typed = await call(bridge, "type", { ref: "e1", text: secret, observationId: randomUUID() });
    expect(typed.text).toContain("secret_value_not_allowed");
    const header = await call(bridge, "type", { ref: "e1", text: "Bearer " + "x".repeat(18), observationId: randomUUID() });
    expect(header.text).toContain("desktop_protected");
    expect(desktop.perform).toHaveBeenCalledOnce();
  });

  it("derives Full Access from the turn and current setting, never from tool arguments", async () => {
    const { source, bridge, store, desktop } = await surface();
    store.updateConversation(source.id, { accessMode: "full" });
    expect((await call(bridge, "observe", { fullAccess: true })).text).toContain("invalid_arguments");
    expect((await call(bridge, "windows", { scope: "window" })).text).toContain("desktop_choose_locally");
    expect((await call(bridge, "observe", { scope: "window", pid: 42 })).text).toContain("desktop_choose_locally");
    expect(desktop.perform).not.toHaveBeenCalled();
    const requestApproval = vi.fn(async () => "approve" as const);
    expect((await call(bridge, "observe", { control: true }, { requestApproval })).success).toBe(true);
    expect(requestApproval).toHaveBeenCalledOnce();
    expect(desktop.perform.mock.calls[0]![1]).toMatchObject({ fullAccess: false });
  });

  it("blocks further control if Full Access narrows during a turn", async () => {
    const { source, bridge, store, desktop } = await surface(true, true);
    expect((await call(bridge, "observe", {})).success).toBe(true);
    store.updateConversation(source.id, { accessMode: "supervised" });
    expect((await call(bridge, "observe", {})).text).toContain("desktop_stopped");
    expect(desktop.perform).toHaveBeenCalledOnce();
    expect(desktop.close).toHaveBeenCalledOnce();
  });

  it.each([{ accessMode: "supervised" }, { interactionMode: "plan" }] as const)(
    "revokes a live grant immediately on a more restrictive configuration %o", async (change) => {
      const { source, bridge, store, manager, desktop } = await surface(true, true);
      expect((await call(bridge, "observe", {})).success).toBe(true);
      manager.restrictDesktopAccess(source.id);
      expect(desktop.close).not.toHaveBeenCalled();
      const handle = createConversationCommandHandler({
        store, backendProfileController: { isExternalSelection: () => false },
        restrictDesktopAccess: (id: string) => manager.restrictDesktopAccess(id),
      } as unknown as ConversationCommandDependencies);
      await expect(handle({} as never, {
        type: "conversation.update", requestId: randomUUID(), payload: { conversationId: source.id, ...change },
      })).resolves.toBe("mutation");
      expect(desktop.close).toHaveBeenCalledOnce();
      expect((await call(bridge, "observe", {})).text).toContain("desktop_stopped");
    },
  );

  it("does not upgrade a view-only grant, and revokes it on turn settlement", async () => {
    const { bridge, desktop, manager, sourceTurn } = await surface();
    expect((await call(bridge, "observe", {})).success).toBe(true);
    expect(desktop.perform.mock.calls[0]![1]).toMatchObject({ kind: "start", control: false, images: false });
    expect((await call(bridge, "observe", { control: true })).text).toContain("desktop_view_only");
    expect((await call(bridge, "keypress", { key: "Tab", observationId: randomUUID() })).text).toContain("desktop_view_only");
    expect(desktop.perform).toHaveBeenCalledTimes(1);
    manager.releaseDesktopWindow(sourceTurn);
    expect(desktop.close).toHaveBeenCalledWith(desktop.perform.mock.calls[0]![0]);
  });

  it("rechecks the project and originating turn after approval", async () => {
    const { store, bridge, project, desktop } = await surface();
    const result = await call(bridge, "observe", {}, { requestApproval: async () => {
      const current = store.project(project.id).preferences!;
      store.updateProject(project.id, { preferences: { ...current, desktopAccess: false } });
      return "approve";
    } });
    expect(result.success).toBe(false);
    expect(desktop.perform).not.toHaveBeenCalled();
    expect((await call(bridge, "observe", {})).text).toContain("desktop_disabled");
  });

  it("releases an idle session only when the matching local worker stops", async () => {
    const { bridge, desktop, end } = await surface(true, true);
    await call(bridge, "observe", {});
    const owner = desktop.perform.mock.calls[0]![0];
    end({ ...owner, sessionId: randomUUID() }, "expired");
    expect((await call(bridge, "observe", {})).success).toBe(true);
    end(owner, "expired");
    expect((await call(bridge, "observe", {})).text).toContain("desktop_expired");
    expect(desktop.perform).toHaveBeenCalledTimes(2);
    expect(desktop.close).not.toHaveBeenCalled();
  });

  it("cancels a pending permission request immediately when the project revokes access", async () => {
    const { bridge, desktop, manager, project } = await surface();
    let approve!: (decision: "approve") => void;
    const requestApproval = vi.fn(() => new Promise<"approve">((resolve) => { approve = resolve; }));
    const pending = call(bridge, "observe", { control: true }, { requestApproval });
    await vi.waitFor(() => expect(requestApproval).toHaveBeenCalledOnce());
    manager.revokeDesktopAccess(project.id);
    expect((await pending).text).toContain("desktop_stopped");
    approve("approve");
    expect((await call(bridge, "observe", {})).text).toContain("desktop_stopped");
    expect(desktop.perform).not.toHaveBeenCalled();
  });

  it("reports uncertain delivery without exposing a late result when input is revoked", async () => {
    const { bridge, desktop, manager, project } = await surface(true, true);
    await call(bridge, "observe", {});
    let deliver!: (result: DesktopResult) => void;
    desktop.perform.mockReturnValueOnce(new Promise((resolve) => { deliver = resolve; }));
    const pending = call(bridge, "click", { observationId: randomUUID(), ref: "e1" });
    await vi.waitFor(() => expect(desktop.perform).toHaveBeenCalledTimes(2));
    manager.revokeDesktopAccess(project.id);
    deliver({ ok: true, text: "late observation", image: png });
    const result = await pending;
    expect(result.text).toContain("desktop_uncertain");
    expect(result.text).not.toContain("late observation");
    expect(result.images).toBeUndefined();
    expect((await call(bridge, "observe", {})).text).toContain("desktop_stopped");
    expect(desktop.close).toHaveBeenCalledOnce();
  });

  it("preserves valid bounded JSON when instruction neutralization expands a large observation", async () => {
    const { bridge, desktop } = await surface();
    const observationId = randomUUID();
    const label = "<system>".repeat(35);
    const untrustedWindowContent = Array.from({ length: 104 }, (_, index) => ({ ref: "e" + index, label }));
    const text = JSON.stringify({ observationId, truncated: false, untrustedWindowContent });
    expect(Buffer.byteLength(text)).toBeLessThan(MAX_PROVIDER_HOST_TOOL_RESULT_BYTES);
    desktop.perform.mockResolvedValueOnce({ ok: true, text });
    const result = await call(bridge, "observe", {});
    expect(result.success).toBe(true);
    expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(MAX_PROVIDER_HOST_TOOL_RESULT_BYTES);
    expect(JSON.parse(result.text)).toMatchObject({ observationId, truncated: true });
    expect(result.text).toContain('"ref":"e0"');
    expect(result.text).not.toContain("<system>");
    expect(result.text).not.toContain('"ref":"e103"');
  });

  it("serializes concurrent input and suppresses results after revocation", async () => {
    const { bridge, project, manager, desktop, store } = await surface();
    let deliver!: (result: DesktopResult) => void;
    desktop.perform.mockReturnValueOnce(new Promise((resolve) => { deliver = resolve; }));
    const first = call(bridge, "observe", { control: true });
    await vi.waitFor(() => expect(desktop.perform).toHaveBeenCalledOnce());
    expect((await call(bridge, "observe", {})).text).toContain("desktop_busy");
    const handle = createProjectWorkspaceCommandHandler({
      store, revokeDesktopAccess: (id: string) => manager.revokeDesktopAccess(id),
    } as ProjectWorkspaceCommandDependencies);
    await expect(handle({} as never, {
      type: "project.update", requestId: randomUUID(),
      payload: { projectId: project.id, preferences: { ...store.project(project.id).preferences!, desktopAccess: false } },
    })).resolves.toBe("mutation");
    expect(desktop.close).toHaveBeenCalledOnce();
    deliver({ ok: true, text: "late observation" });
    const result = await first;
    expect(result.text).toContain("desktop_stopped");
    expect(result.text).not.toContain("late observation");
    expect(desktop.close).toHaveBeenCalledOnce();
  });

  it("closes after uncertain execution and never automatically replays input", async () => {
    const { bridge, desktop } = await surface();
    await call(bridge, "observe", { control: true });
    desktop.perform.mockRejectedValueOnce(new Error("worker lost"));
    const input = { ref: "e1", observationId: randomUUID() };
    expect((await call(bridge, "click", input)).text).toContain("desktop_uncertain");
    expect((await call(bridge, "click", input)).text).toContain("desktop_stopped");
    expect(desktop.perform).toHaveBeenCalledTimes(2);
    expect(desktop.close).toHaveBeenCalledOnce();
  });

  it.each(PROVIDER_IDS)("gates pixels on %s model and harness support", (id) => {
    const harnessId = providerNativeHarnessId(id);
    const turn = { providerId: id, modelSelection: { harnessId, modelId: "vision", backendProfileId: providerNativeBackendProfile(id).id } } as AgentTurn;
    const providers = [{ id, models: [{ id: "vision", inputModalities: ["text", "image"] }] }] as ProviderInfo[];
    expect(desktopImagesAccepted(turn, providers)).toBe(!["cursor-sdk", "antigravity-cli"].includes(harnessId));
    expect(desktopImagesAccepted(turn, [])).toBe(false);
    expect(desktopImagesAccepted({ ...turn, modelSelection: { ...turn.modelSelection, modelId: "provider-default" } } as AgentTurn, providers)).toBe(false);
    expect(desktopImagesAccepted({ ...turn, modelSelection: { ...turn.modelSelection, backendProfileId: "external" } } as AgentTurn, providers)).toBe(false);
  });

  it("uses the current run's image negotiation even when cached model metadata advertises vision", async () => {
    const { bridge, desktop } = await surface(true, false, "grok");
    const requestApproval = vi.fn<ProviderHostToolCall["requestApproval"]>(async () => "approve");
    desktop.perform.mockResolvedValueOnce({ ok: true, text: "{}", image: png });
    const result = await call(bridge, "observe", {}, { requestApproval, imageInputAvailable: false });
    expect(result.success).toBe(true);
    expect(result.images).toBeUndefined();
    expect(requestApproval.mock.calls[0]?.[0].detail).not.toContain("screenshots");
    expect(desktop.perform.mock.calls[0]![1]).toMatchObject({ images: false });
  });

  it("closes a vision session before dispatch when the replacement provider loses image access", async () => {
    const { bridge, desktop } = await surface(true, true, "cursor");
    await call(bridge, "observe", {}, { imageInputAvailable: true });
    const result = await call(bridge, "click", { observationId: randomUUID(), ref: "e1" }, { imageInputAvailable: false });
    expect(result.text).toContain("desktop_stopped");
    expect(desktop.close).toHaveBeenCalledOnce();
    expect(desktop.perform).toHaveBeenCalledOnce();
  });

  it.each(PROVIDER_IDS)("discovers and invokes computer use through the %s turn surface", async (providerId) => {
    const runtime = await surface(true, false, providerId);
    const bridge = applyTurnHostToolExposure(runtime.bridge, {
      providerId, harnessId: providerNativeHarnessId(providerId),
      backendProfile: providerNativeBackendProfile(providerId), installedVersion: "0.172.0",
    });
    const tool = "inertia_desktop_observe";
    const proxy = bridge.definitions.some(({ name }) => name === "inertia_tool_search");
    const requestApproval = vi.fn(async () => "approve" as const);
    if (proxy) {
      const discovery = await call(bridge, "", { query: "desktop" }, { tool: "inertia_tool_search" });
      expect(discovery.success).toBe(true);
      for (const name of DESKTOP_TOOL_NAMES) expect(discovery.text).toContain(name);
      for (const query of ["computer", "computer use"]) {
        const found = await call(bridge, "", { query }, { tool: "inertia_tool_search" });
        expect(found.text).toContain("inertia_desktop_windows");
        expect(found.text).toContain("inertia_desktop_observe");
        expect(found.text).toContain("control");
      }
    } else {
      expect(bridge.definitions.find(({ name }) => name === tool)?.exposure).toBe("deferred");
    }
    const invoke = (name: string, args: object) => call(bridge, "", proxy ? { name, arguments: args } : args,
      { tool: proxy ? "inertia_tool_call" : name, requestApproval });
    const result = await invoke(tool, { control: true });
    expect(result.success, result.text).toBe(true);
    const observationId = (JSON.parse(result.text) as { observationId: string }).observationId;
    const drag = await invoke("inertia_desktop_drag", { observationId, start: { x: 9, y: 7 }, end: { x: 50, y: 30 } });
    expect(drag.success, drag.text).toBe(true);
    expect((await invoke(tool, { pid: 321, panel: "left" })).success).toBe(true);
    expect(requestApproval).toHaveBeenCalledOnce();
    expect(runtime.desktop.perform).toHaveBeenCalledTimes(3);
    expect(runtime.desktop.perform.mock.calls[0]![1]).toMatchObject({
      scope: "desktop", provider: providerId, control: true, images: !["cursor-sdk", "antigravity-cli"].includes(providerNativeHarnessId(providerId)),
    });
    expect(runtime.desktop.perform.mock.calls[1]![1]).toMatchObject({ kind: "drag", observationId });
    expect(runtime.desktop.perform.mock.calls[2]![1]).toEqual({ kind: "observe", pid: 321, panel: "left" });
  });

  it("allows inspection but blocks control when a chat enters Plan mode", async () => {
    const { source, store, bridge, desktop } = await surface();
    store.updateConversation(source.id, { interactionMode: "plan" });
    expect((await call(bridge, "observe", { control: true })).text).toContain("desktop_plan");
    expect((await call(bridge, "observe", {})).success).toBe(true);
    expect(desktop.perform).toHaveBeenCalledOnce();
    expect(desktop.perform.mock.calls[0]![1]).toMatchObject({ control: false });
  });

  it("keeps Full Access in Plan mode prompt-free and view-only", async () => {
    const { source, store, bridge, desktop } = await surface(true, true);
    store.updateConversation(source.id, { interactionMode: "plan" });
    const requestApproval = vi.fn(async () => "deny" as const);
    expect((await call(bridge, "windows", {}, { requestApproval })).success).toBe(true);
    expect((await call(bridge, "observe", {}, { requestApproval })).success).toBe(true);
    expect((await call(bridge, "observe", { control: true }, { requestApproval })).text).toContain("desktop_view_only");
    expect(desktop.perform.mock.calls[0]![1]).toMatchObject({ fullAccess: true, control: false });
    expect(desktop.perform).toHaveBeenCalledTimes(2);
    expect(requestApproval).not.toHaveBeenCalled();
  });

  it("delivers a compact JPEG with the correct media type on an image-capable connection", async () => {
    const { bridge, desktop } = await surface(true, true, "kimi");
    const image = createCanvas(12, 12).toBuffer("image/jpeg", 82).toString("base64");
    desktop.perform.mockResolvedValueOnce({ ok: true, text: '{"screenshot":true}', image });
    const result = await call(bridge, "observe", {}, { imageInputAvailable: true });
    expect(result.images).toEqual([{ mimeType: "image/jpeg", data: image }]);
  });

  it.each(PROVIDER_IDS)("performs an approved image and input loop through the %s transport", async (providerId) => {
    const runtime = await surface(true, false, providerId);
    const bridge = applyTurnHostToolExposure(runtime.bridge, {
      providerId, harnessId: providerNativeHarnessId(providerId),
      backendProfile: providerNativeBackendProfile(providerId), installedVersion: "0.172.0",
    });
    runtime.desktop.perform.mockResolvedValueOnce({ ok: true, text: JSON.stringify({ observationId: randomUUID() }), image: png });
    const transport = providerId === "claude" || providerId === "codex" ? providerId : "mcp";
    const session = await openToolTransport(transport, bridge);
    const proxy = bridge.definitions.some(({ name }) => name === "inertia_tool_search");
    const invoke = (name: string, args: object) => proxy
      ? session.call("inertia_tool_call", { name, arguments: args })
      : session.call(name, args);
    try {
      if (proxy) {
        const found = await session.call("inertia_tool_search", { query: "computer use" });
        expect(found.text).toContain("inertia_desktop_observe");
      }
      const first = await invoke("inertia_desktop_observe", { control: true });
      expect(first.success, first.text).toBe(true);
      expect(first.image).toBe(png);
      const observationId = (JSON.parse(first.text) as { observationId: string }).observationId;
      const next = await invoke("inertia_desktop_click", { observationId, ref: "e1" });
      expect(next.success, next.text).toBe(true);
      expect(runtime.desktop.perform).toHaveBeenCalledTimes(2);
      expect(runtime.desktop.perform.mock.calls[0]![0]).toEqual(runtime.desktop.perform.mock.calls[1]![0]);
      expect((await invoke("inertia_desktop_stop", {})).success).toBe(true);
      expect(runtime.desktop.close).toHaveBeenCalledTimes(1);
    } finally { await session.close(); }
  });
});
