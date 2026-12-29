import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { BrowserWindow, Session, WebContents } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICTATION_MAX_SAMPLES, type DictationState } from "../../src/shared/dictation";
import { DictationService, registerDictationIpc } from "../../src/main/dictation-ipc";
import { DictationError, DictationModels } from "../../src/main/dictation-models";
import { grantDictationMicrophone, hardenDesktopSession } from "../../src/main/preview-session";

const electron = vi.hoisted(() => ({
  handle: vi.fn(), askForMediaAccess: vi.fn(async () => true), verify: vi.fn(async () => undefined),
}));
vi.mock("electron", () => ({ ipcMain: { handle: electron.handle }, systemPreferences: electron, utilityProcess: {} }));
vi.mock("../../src/main/dictation-runner", () => ({
  supportsDictation: () => true, prepareTranscription: vi.fn(), verifyDictationEngine: electron.verify,
}));

const url = "inertia://bundle/index.html";
const state: DictationState = { installed: ["base"], selected: "base", language: "es", downloading: null };

function chat(focused = true): BrowserWindow {
  return {
    isFocused: () => focused,
    isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), { mainFrame: { url }, isDestroyed: () => false }),
  } as unknown as BrowserWindow;
}

function fixture() {
  const models = new DictationModels("unused");
  vi.spyOn(models, "state").mockResolvedValue(state);
  vi.spyOn(models, "verifiedPath").mockResolvedValue("base.gguf");
  const recognize = vi.fn(async (_samples: Int16Array) => "Prueba de voz.");
  const prepare = vi.fn((_path: string, _language: string, _signal: AbortSignal) => ({
    transcribe: recognize, settled: Promise.resolve(),
  }));
  const service = new DictationService(models, prepare);
  const window = chat();
  const id = randomUUID();
  const begin = () => service.handle(window, { type: "prepare", id });
  const transcribe = (target = window, voiceId: string = id) =>
    service.handle(target, { type: "transcribe", id: voiceId, samples: new Int16Array(8_000) });
  return { service, models, window, id, recognize, prepare, begin, transcribe };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("trusted voice operations", () => {
  it("authenticates the sending chat and argument count before parsing", () => {
    const reject = vi.fn(() => { throw new Error("untrusted"); });
    registerDictationIpc("unused", reject);
    const handler = electron.handle.mock.calls.at(-1)![1];
    const event = { senderFrame: {} };
    expect(() => handler(event, {}, {})).toThrow("untrusted");
    expect(reject).toHaveBeenCalledWith(event, 2, 1);
  });

  it.each([
    { type: "download", id: randomUUID(), model: "../other" },
    { type: "download", id: randomUUID(), model: "base", url: "untrusted" },
    { type: "prepare", id: "invalid" },
    { type: "cancel", id: randomUUID(), owner: 42 },
    { type: "status", path: "untrusted" },
    { type: "transcribe", id: randomUUID(), samples: [] },
    { type: "transcribe", id: randomUUID(), samples: new Int16Array() },
    { type: "transcribe", id: randomUUID(), samples: new Int16Array(15).subarray(1) },
    { type: "transcribe", id: randomUUID(), samples: new Int16Array(DICTATION_MAX_SAMPLES + 1) },
  ])("rejects malformed or oversized $type input", async (input) => {
    const { service, window, models } = fixture();
    expect(await service.handle(window, input)).toMatchObject({ type: "error" });
    expect(models.state).not.toHaveBeenCalled();
  });

  it("offers setup without requesting permission or loading an engine, even during a focus transition", async () => {
    const { models, service, prepare } = fixture();
    vi.mocked(models.state).mockResolvedValueOnce({ ...state, installed: [], selected: null });
    expect(await service.handle(chat(false), { type: "prepare", id: randomUUID() })).toMatchObject({ type: "state" });
    expect(await service.handle(chat(false), { type: "prepare", id: randomUUID() })).toMatchObject({ type: "error" });
    expect(models.verifiedPath).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("binds one verified model and one recording to its originating window and operation", async () => {
    const { begin, window, id, prepare, transcribe, service, recognize } = fixture();
    expect(await begin()).toEqual({ type: "ready" });
    expect(prepare).toHaveBeenCalledWith("base.gguf", "es", expect.any(AbortSignal));
    expect(await service.handle(chat(), { type: "cancel", id })).toEqual({ type: "cancelled" });
    expect(await service.handle(window, { type: "remove", model: "base" })).toMatchObject({ type: "error" });
    expect(await transcribe(chat())).toEqual({ type: "cancelled" });
    expect(await transcribe(window, randomUUID())).toEqual({ type: "cancelled" });
    expect(await transcribe()).toEqual({ type: "transcript", text: "Prueba de voz." });
    expect(await transcribe()).toEqual({ type: "cancelled" });
    expect(recognize).toHaveBeenCalledOnce();
    expect(window.webContents.listenerCount("destroyed")).toBe(0);
  });

  it("revokes the start if focus moves during model verification", async () => {
    const { window, models, begin, prepare } = fixture();
    vi.spyOn(models, "verifiedPath").mockImplementationOnce(async () => {
      vi.spyOn(window, "isFocused").mockReturnValue(false);
      return "base.gguf";
    });
    expect(await begin()).toMatchObject({ type: "error", message: expect.stringContaining("Focus") });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("checks native support before downloading any weights and allows retry", async () => {
    const { window, id, service, models, begin } = fixture();
    const download = vi.spyOn(models, "download").mockResolvedValue();
    electron.verify.mockRejectedValueOnce(new DictationError("Engine missing"));
    expect(await service.handle(window, { type: "download", id, model: "small" }))
      .toEqual({ type: "error", message: "Engine missing" });
    expect(download).not.toHaveBeenCalled();
    await begin();
    await service.shutdown();
  });

  it("rejects macOS microphone denial without starting a worker or leaking a grant", async () => {
    vi.stubGlobal("process", Object.create(process, { platform: { value: "darwin" } }));
    const { begin, prepare, window } = fixture();
    electron.askForMediaAccess.mockResolvedValueOnce(false);
    expect(await begin()).toMatchObject({ type: "error", message: expect.stringContaining("System Settings") });
    expect(prepare).not.toHaveBeenCalled();
    expect(window.webContents.listenerCount("destroyed")).toBe(0);
  });

  it("shares download progress across windows without polling disk or letting other chats cancel", async () => {
    const { window, id, service, models } = fixture();
    vi.mocked(models.state).mockImplementation(async (downloading = null) => ({ ...state, downloading }));
    const other = chat();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    vi.spyOn(models, "download").mockImplementationOnce(async (_model, signal, progress) => {
      progress(2_000);
      started();
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    });
    const request = service.handle(window, { type: "download", id, model: "small" });
    await ready;
    await service.handle(other, { type: "cancel", id });
    for (const pane of [window, other]) {
      expect(await service.handle(pane, { type: "status" })).toMatchObject({
        type: "state", state: { downloading: { model: "small", received: 2_000 } },
      });
    }
    expect(models.state).toHaveBeenCalledOnce();
    await service.handle(window, { type: "cancel", id });
    expect(await request).toEqual({ type: "cancelled" });
    expect(await service.handle(other, { type: "status" })).toMatchObject({ type: "state", state: { downloading: null } });
  });

  it("keeps ownership until a cancelled inference settles and drops the late result", async () => {
    const { begin, service, window, id, recognize, prepare, transcribe } = fixture();
    let finish!: (value: string) => void;
    recognize.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await begin();
    const pending = transcribe();
    await service.handle(window, { type: "cancel", id });
    expect(prepare.mock.calls[0][2].aborted).toBe(true);
    const retry = begin();
    expect(prepare).toHaveBeenCalledOnce();
    finish("should not arrive");
    expect(await pending).toEqual({ type: "cancelled" });
    expect(await retry).toEqual({ type: "ready" });
    await service.shutdown();
    expect(await begin()).toEqual({ type: "cancelled" });
  });

  it.each(["retry", "shutdown"])("awaits worker exit after cancelling a recording before %s", async (action) => {
    const { begin, window, id, service, prepare, recognize } = fixture();
    let exit!: () => void;
    const settled = new Promise<void>((resolve) => { exit = resolve; });
    prepare.mockReturnValueOnce({ transcribe: recognize, settled });
    await begin();
    await service.handle(window, { type: "cancel", id });
    let done = false;
    const next = action === "retry" ? begin() : service.shutdown();
    void next.then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    expect(prepare).toHaveBeenCalledOnce();
    exit();
    await next;
    expect(prepare).toHaveBeenCalledTimes(action === "retry" ? 2 : 1);
    await service.shutdown();
  });

  it.each(["destroyed", "render-process-gone", "did-start-navigation", "timeout", "shutdown"])(
    "stops an outstanding recording on %s", async (reason) => {
      vi.useFakeTimers();
      const { begin, service, window, prepare, transcribe } = fixture();
      await begin();
      if (reason === "timeout") vi.advanceTimersByTime(361_000);
      else if (reason === "shutdown") await service.shutdown();
      else window.webContents.emit(reason as "destroyed", { isMainFrame: true, isSameDocument: false });
      expect(prepare.mock.calls[0][2].aborted).toBe(true);
      expect(await transcribe()).toEqual({ type: "cancelled" });
      expect(window.webContents.listenerCount("destroyed")).toBe(0);
    },
  );

  it("keeps empty and failed speech out of the draft and strips native errors", async () => {
    const { begin, recognize, transcribe } = fixture();
    recognize.mockResolvedValueOnce("").mockRejectedValueOnce(new Error("/private/path"));
    await begin();
    expect(await transcribe()).toMatchObject({ type: "error", message: expect.stringContaining("No speech") });
    await begin();
    const failure = await transcribe();
    expect(failure.type).toBe("error");
    expect(JSON.stringify(failure)).not.toContain("private");
  });
});

describe("microphone permissions", () => {
  function permissions() {
    const setPermissionCheckHandler = vi.fn();
    const setPermissionRequestHandler = vi.fn();
    hardenDesktopSession({ setPermissionCheckHandler, setPermissionRequestHandler, on: vi.fn() } as unknown as Session);
    const check = setPermissionCheckHandler.mock.calls[0][0];
    const request = setPermissionRequestHandler.mock.calls[0][0];
    return {
      check: (sender: WebContents | null, kind = "audio") =>
        check(sender, "media", "inertia://bundle", { mediaType: kind, isMainFrame: true, requestingUrl: url }),
      request: (sender: WebContents, details: object = {}, permission = "media") => {
        const callback = vi.fn();
        request(sender, permission, callback, { isMainFrame: true, requestingUrl: url, mediaTypes: ["audio"], ...details });
        return callback.mock.calls[0][0];
      },
    };
  }

  it("only allows one explicit audio request from the granted top-level chat frame", () => {
    const { check, request } = permissions();
    const { webContents } = chat();
    expect(request(webContents)).toBe(false);
    grantDictationMicrophone(webContents);
    expect(check(null)).toBe(false);
    expect(check(webContents, "video")).toBe(false);
    expect(check(webContents)).toBe(true);
    expect(request(chat().webContents)).toBe(false);
    expect(request(webContents, { isMainFrame: false })).toBe(false);
    expect(request(webContents, { requestingUrl: "inertia://render/page" })).toBe(false);
    expect(request(webContents, { mediaTypes: ["video", "audio"] })).toBe(false);
    expect(request(webContents, { mediaTypes: [] })).toBe(false);
    expect(request(webContents, {}, "display-capture")).toBe(false);
    expect(request(webContents)).toBe(true);
    expect(request(webContents)).toBe(false);
  });

  it("denies missing or empty chat frames before and after a grant", () => {
    const { check } = permissions();
    const { webContents } = chat();
    grantDictationMicrophone(webContents);
    Object.assign(webContents, { mainFrame: null });
    expect(check(webContents)).toBe(false);
    expect(() => grantDictationMicrophone(webContents)).toThrow();
    Object.assign(webContents, { mainFrame: { url: "" } });
    expect(() => grantDictationMicrophone(webContents)).toThrow();
  });

  it("revokes unused permission on cancellation and expires grants automatically", () => {
    vi.useFakeTimers();
    const { check } = permissions();
    const { webContents } = chat();
    const revoke = grantDictationMicrophone(webContents);
    revoke();
    expect(check(webContents)).toBe(false);
    grantDictationMicrophone(webContents);
    vi.advanceTimersByTime(30_001);
    expect(check(webContents)).toBe(false);
  });
});
