import { EventEmitter } from "node:events";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  initialize: vi.fn(), load: vi.fn(), run: vi.fn(), dispose: vi.fn(), createSession: vi.fn(),
  artifactDir: vi.fn(), OutputTruncated: class extends Error {},
}));
vi.mock("transcribe-cpp", () => ({
  ...engine, TranscribeModel: { load: engine.load }, getAvailableBackends: () => [{ deviceType: "cpu" }],
}));

async function worker() {
  vi.resetModules();
  const exit = vi.fn();
  const port = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
  const env = {};
  vi.stubGlobal("process", Object.create(process, {
    parentPort: { value: port }, exit: { value: exit }, env: { value: env },
  }));
  engine.artifactDir.mockReturnValue(join("resources", "app.asar", "native"));
  engine.createSession.mockReturnValue({ run: engine.run });
  engine.load.mockResolvedValue({ createSession: engine.createSession, dispose: engine.dispose });
  await import("../../src/main/dictation-worker");
  const post = (data: unknown) => port.emit("message", { data });
  return { port, post, exit, env };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("native speech utility", () => {
  it("probes only the unpacked engine without reading weights", async () => {
    const { port, post, env } = await worker();
    post({ type: "probe" });
    await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith("ready"));
    expect(engine.load).not.toHaveBeenCalled();
    const library = process.platform === "win32" ? "transcribe.dll"
      : process.platform === "darwin" ? "libtranscribe.dylib" : "libtranscribe.so";
    expect(env).toEqual({ TRANSCRIBE_LIBRARY: join("resources", "app.asar.unpacked", "native", library) });
  });

  it("buffers early audio and keeps decoded text when one segment is truncated", async () => {
    const { port, post, exit } = await worker();
    engine.run.mockRejectedValueOnce(Object.assign(new engine.OutputTruncated(), { partialResult: { text: "First." } }))
      .mockResolvedValueOnce({ text: " Second. " });
    post({ type: "transcribe", backend: "cpu", path: "base.gguf", language: "es" });
    const samples = new Int16Array(32 * 16_000);
    for (let i = 0; i < samples.length; i++) samples[i] = i % 2 ? 200 : -200;
    post(samples);
    await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith("First. Second."));
    expect(engine.run).toHaveBeenCalledWith(expect.any(Float32Array), { language: "es" });
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
  });

  it("disposes weights without leaking native errors, paths or audio to the parent", async () => {
    const { port, post, exit } = await worker();
    engine.createSession.mockImplementationOnce(() => { throw new Error("sensitive path"); });
    post({ type: "transcribe", backend: "auto", path: "small.gguf", language: "" });
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    const threads = engine.createSession.mock.calls[0][0].nThreads;
    expect(threads).toBeGreaterThan(0);
    expect(threads).toBeLessThanOrEqual(6);
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(port.postMessage).not.toHaveBeenCalled();
  });
});
