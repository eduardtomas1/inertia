import { afterEach, describe, expect, it, vi } from "vitest";
import { DICTATION_MAX_SAMPLES, DICTATION_SAMPLE_RATE } from "../../src/shared/dictation";
import { microphoneError, startRecorder } from "../../src/renderer/src/components/dictation/recorder";
import { deferred } from "./composer-fixtures";

function setup() {
  const track = Object.assign(new EventTarget(), { readyState: "live", stop: vi.fn() });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const getUserMedia = vi.fn(async () => stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  const context = {
    sampleRate: DICTATION_SAMPLE_RATE,
    audioWorklet: { addModule: vi.fn(async () => undefined) },
    createMediaStreamSource: vi.fn(() => ({ connect: vi.fn() })),
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  const node = {
    port: {
      onmessage: (_event: { data: Int16Array | null }) => undefined as void,
      postMessage: vi.fn(),
      close: vi.fn(),
    },
    disconnect: vi.fn(),
    onprocessorerror: () => undefined as void,
  };
  const makeContext = vi.fn(function () { return context; });
  vi.stubGlobal("AudioContext", makeContext);
  vi.stubGlobal("AudioWorkletNode", vi.fn(function () { return node; }));
  const level = vi.fn();
  const limit = vi.fn();
  const failure = vi.fn();
  const controller = new AbortController();
  const start = () => startRecorder(controller.signal, level, limit, failure);
  const emit = (data: Int16Array | null) => node.port.onmessage?.({ data });
  return { start, track, emit, getUserMedia, stream, context, makeContext, node, level, limit, failure, controller };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("microphone lifetime", () => {
  it("clamps audio into 100 ms blocks, flushes the tail and stops the worklet", async () => {
    const sent: (Int16Array | null)[] = [];
    const port = {
      onmessage: () => undefined,
      postMessage: (block: Int16Array | null) => sent.push(block?.slice() ?? null),
    };
    vi.stubGlobal("AudioWorkletProcessor", class { port = port; });
    const register = vi.fn();
    vi.stubGlobal("registerProcessor", register);
    await import("../../src/renderer/src/components/dictation/capture.worklet");
    const [name, Capture] = register.mock.calls[0];
    expect(name).toBe("dictation-capture");
    const processor = new Capture();
    expect(processor.process([])).toBe(true);
    expect(processor.process([[new Float32Array(1_599)]])).toBe(true);
    expect(sent).toEqual([]);
    processor.process([[new Float32Array([2, -2, 0, 0.5])]]);
    expect(sent[0]).toHaveLength(1_600);
    expect(sent[0]?.at(-1)).toBe(32_767);
    port.onmessage();
    expect(sent.slice(1)).toEqual([new Int16Array([-32_767, 0, 16_384]), null]);
    expect(processor.process([[new Float32Array(1_600)]])).toBe(false);
    expect(sent).toHaveLength(3);
  });

  it("requests only audio, reports levels and includes the final partial block before closing input", async () => {
    const { start, track, emit, getUserMedia, context, makeContext, node, level, controller } = setup();
    const recorder = await start();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: expect.objectContaining({ channelCount: 1 }), video: false });
    expect(makeContext).toHaveBeenCalledWith({ sampleRate: DICTATION_SAMPLE_RATE });
    emit(new Int16Array(1_600).fill(2_048));
    expect(level).toHaveBeenCalledWith(0.5, 0.1);
    const result = recorder.finish();
    expect(node.port.postMessage).toHaveBeenCalledWith("stop");
    emit(new Int16Array([-32_767, 32_767]));
    emit(null);
    const samples = await result;
    expect(samples).toHaveLength(1_602);
    expect(samples.slice(-2)).toEqual(new Int16Array([-32_767, 32_767]));
    controller.abort();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
    expect(node.port.close).toHaveBeenCalledOnce();
    expect(node.disconnect).toHaveBeenCalledOnce();
  });

  it("closes a microphone granted after cancellation without starting the worklet", async () => {
    const { start, track, controller, getUserMedia, stream, makeContext } = setup();
    const permission = deferred<typeof stream>();
    getUserMedia.mockReturnValueOnce(permission.promise);
    const recording = start();
    controller.abort();
    permission.resolve(stream);
    await expect(recording).rejects.toThrow();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(makeContext).not.toHaveBeenCalled();
    await expect(start()).rejects.toThrow();
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it.each(["device", "processor"])("reports a %s interruption exactly once and ignores queued blocks", async (reason) => {
    const { start, track, node, failure, context, emit, level } = setup();
    await start();
    if (reason === "device") track.dispatchEvent(new Event("ended"));
    else node.onprocessorerror();
    node.onprocessorerror?.();
    emit(new Int16Array([5]));
    expect(failure).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(level).not.toHaveBeenCalled();
  });

  it("rejects a mismatched sample rate without feeding corrupt audio to the decoder", async () => {
    const { start, track, context } = setup();
    context.sampleRate = 48_000;
    await expect(start()).rejects.toThrow();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(context.audioWorklet.addModule).not.toHaveBeenCalled();
  });

  it("releases the stream if the audio processor cannot load", async () => {
    const { start, context, track } = setup();
    context.audioWorklet.addModule.mockRejectedValueOnce(new Error("load failed"));
    await expect(start()).rejects.toThrow("load failed");
    expect(track.stop).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it("bounds the sample count and flush deadline even if a worklet does not acknowledge stop", async () => {
    vi.useFakeTimers();
    const { start, emit, limit, track } = setup();
    const recorder = await start();
    emit(new Int16Array(DICTATION_MAX_SAMPLES + 8));
    emit(new Int16Array([2]));
    expect(limit).toHaveBeenCalledOnce();
    const result = recorder.finish();
    vi.advanceTimersByTime(501);
    expect((await result).length).toBe(DICTATION_MAX_SAMPLES);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds silent capture and cancels while waiting for the last samples", async () => {
    vi.useFakeTimers();
    const { start, controller, limit, track } = setup();
    const recorder = await start();
    vi.advanceTimersByTime(300_000);
    expect(limit).toHaveBeenCalledOnce();
    const pending = recorder.finish();
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["NotAllowedError", "denied"], ["NotFoundError", "No microphone"], ["NotReadableError", "unavailable"],
  ])("explains %s without leaking system messages", (name, reason) => {
    const message = microphoneError(new DOMException("private", name));
    expect(message).toContain(reason);
    expect(message).not.toContain("private");
  });
});
