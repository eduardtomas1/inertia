import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICTATION_MAX_SAMPLES, DICTATION_SAMPLE_RATE as rate } from "../../src/shared/dictation";
import { MAX_CHAT_MESSAGE_CHARS } from "../../src/shared/diff-review";
import { speechSegments } from "../../src/main/dictation-audio";
import { prepareTranscription, supportsDictation, verifyDictationEngine } from "../../src/main/dictation-runner";

const fork = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ utilityProcess: { fork } }));

function child() {
  const events = new EventEmitter();
  const process = Object.assign(events, {
    postMessage: vi.fn(),
    kill: vi.fn(() => events.emit("exit", 0)),
  });
  fork.mockReturnValueOnce(process);
  return process;
}

const audio = new Int16Array(12_800).fill(200);

afterEach(() => {
  fork.mockReset();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("local speech worker", () => {
  it.each([
    ["win32", "x64", true], ["win32", "arm64", false], ["darwin", "arm64", true],
    ["darwin", "x64", true], ["linux", "x64", true], ["linux", "arm64", true], ["linux", "ia32", false],
  ] as const)("checks the native build for %s/%s", (os, arch, supported) => {
    expect(supportsDictation(os, arch)).toBe(supported);
  });

  it.runIf(supportsDictation())("requires a real native CPU backend probe during package smoke", async () => {
    const engine = child();
    const probe = verifyDictationEngine();
    expect(fork.mock.calls[0][2].env.TRANSCRIBE_BACKENDS).toBe("cpu");
    engine.emit("spawn");
    expect(engine.postMessage).toHaveBeenCalledWith({ type: "probe" });
    engine.emit("message", "unavailable");
    await expect(probe).rejects.toThrow("verification");
  });

  it.each([true, false])("warms the model and orders metadata before samples when delayed=%s", async (delayed) => {
    vi.stubEnv("TRANSCRIBE_LIBRARY", "untrusted");
    vi.stubEnv("NODE_OPTIONS", "untrusted");
    const engine = child();
    const { transcribe: recognize } = prepareTranscription("base.gguf", "es", new AbortController().signal);
    expect(fork).toHaveBeenCalledOnce();
    const [module, args, options] = fork.mock.calls[0];
    expect(module).toMatch(/dictation-worker\.js$/u);
    expect(args).toEqual([]);
    expect(options.env.TRANSCRIBE_LIBRARY).toBeUndefined();
    expect(options.env.TRANSCRIBE_BACKENDS).toBe("cpu");
    expect(options.env.NODE_OPTIONS).toBeUndefined();
    expect(options.stdio).toBe("ignore");
    if (!delayed) engine.emit("spawn");
    const result = recognize(audio);
    if (delayed) engine.emit("spawn");
    expect(engine.postMessage.mock.calls).toEqual([
      [{ type: "transcribe", path: "base.gguf", language: "es", backend: "cpu" }], [audio],
    ]);
    engine.emit("message", "  Hola. ");
    await expect(result).resolves.toBe("Hola.");
    expect(engine.kill).toHaveBeenCalledOnce();
  });

  it("retries once on CPU after native accelerator failure while loading", async () => {
    vi.stubEnv("TRANSCRIBE_BACKENDS", "untrusted");
    const primary = child();
    const secondary = child();
    const { transcribe: recognize } = prepareTranscription("small.gguf", "", new AbortController().signal);
    primary.emit("spawn");
    expect(fork.mock.calls[0][2].env.TRANSCRIBE_BACKENDS).toBeUndefined();
    expect(primary.postMessage).toHaveBeenCalledWith(expect.objectContaining({ backend: "auto" }));
    primary.emit("exit", 1);
    const result = recognize(audio);
    await Promise.resolve();
    secondary.emit("spawn");
    expect(fork.mock.calls[1][2].env.TRANSCRIBE_BACKENDS).toBe("cpu");
    expect(secondary.postMessage).toHaveBeenCalledWith(expect.objectContaining({ backend: "cpu" }));
    expect(secondary.postMessage).toHaveBeenLastCalledWith(audio);
    secondary.emit("message", "Recovered.");
    await expect(result).resolves.toBe("Recovered.");
    expect(fork).toHaveBeenCalledTimes(2);
    const retry = child();
    const next = prepareTranscription("small.gguf", "", new AbortController().signal);
    retry.emit("spawn");
    expect(retry.postMessage).toHaveBeenCalledWith(expect.objectContaining({ backend: "cpu" }));
    retry.emit("exit", 1);
    await next.settled;
  });

  it("does not forward internal errors or retry failed CPU loads", async () => {
    const engine = child();
    const result = prepareTranscription("base.gguf", "", new AbortController().signal).transcribe(audio);
    engine.emit("error", new Error("/path/to/model"));
    await expect(result).rejects.toThrow(/local speech engine/i);
    expect(fork).toHaveBeenCalledOnce();
  });

  it.each([null, 34, "a".repeat(MAX_CHAT_MESSAGE_CHARS + 1)])("rejects malformed or oversized output without retry", async (value) => {
    const engine = child();
    const result = prepareTranscription("small.gguf", "", new AbortController().signal).transcribe(audio);
    engine.emit("spawn");
    engine.emit("message", value);
    await expect(result).rejects.toThrow("Invalid transcript");
    expect(engine.kill).toHaveBeenCalledOnce();
    expect(fork).toHaveBeenCalledOnce();
  });

  it("terminates cancelled loading, never posts pending audio and ignores a late reply", async () => {
    const engine = child();
    const controller = new AbortController();
    const result = prepareTranscription("parakeet.gguf", "", controller.signal).transcribe(audio);
    controller.abort();
    engine.emit("spawn");
    engine.emit("message", "Late");
    await expect(result).rejects.toThrow("cancelled");
    expect(engine.postMessage).not.toHaveBeenCalled();
    expect(fork).toHaveBeenCalledOnce();
  });

  it("preserves completed text and prevents overlapping workers when exit is delayed", async () => {
    vi.useFakeTimers();
    const engine = child();
    engine.kill.mockReturnValue(false);
    const signal = new AbortController().signal;
    const result = prepareTranscription("base.gguf", "", signal).transcribe(audio);
    engine.emit("spawn");
    engine.emit("message", "Completed.");
    vi.advanceTimersByTime(3_001);
    await expect(result).resolves.toBe("Completed.");
    expect(() => prepareTranscription("base.gguf", "", signal)).toThrow("did not shut down");
    engine.emit("exit", 0);
    const next = child();
    const worker = prepareTranscription("base.gguf", "", signal);
    next.emit("exit", 1);
    await worker.settled;
  });

  it("limits recognition independently of recording and bounds unresponsive shutdown", async () => {
    vi.useFakeTimers();
    const engine = child();
    engine.kill.mockReturnValue(false);
    const { transcribe: recognize } = prepareTranscription("base.gguf", "", new AbortController().signal);
    engine.emit("spawn");
    vi.advanceTimersByTime(299_000);
    const result = recognize(audio);
    vi.advanceTimersByTime(179_999);
    expect(engine.kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(engine.kill).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(3_001);
    await expect(result).rejects.toThrow("did not shut down");
    engine.emit("exit", 0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("audio segmentation", () => {
  function tone(length: number): Int16Array {
    const pcm = new Int16Array(length);
    for (let i = 0; i < length; i++) pcm[i] = i % 64 < 32 ? -128 : 128;
    return pcm;
  }

  it("ignores DC offset, preserves short words and avoids tiny final segments", () => {
    expect([...speechSegments(new Int16Array(rate).fill(200))]).toEqual([]);
    expect([...speechSegments(tone(rate / 10))]).toHaveLength(1);
    const clip = tone(28.1 * rate);
    const segments = [...speechSegments(clip)];
    expect(segments).toHaveLength(1);
    expect(segments[0]).toHaveLength(clip.length);
  });

  it("removes silence and isolated impulses, preserving quiet speech with surrounding context", () => {
    const clip = new Int16Array(3 * rate);
    clip[0] = 32_767;
    expect([...speechSegments(clip)]).toHaveLength(0);
    clip[0] = 0;
    clip.set(tone(rate), rate);
    const blocks = [...speechSegments(clip)];
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toHaveLength(1.5 * rate);
    expect(blocks[0][rate / 2]).toBe(clip[rate + rate / 4] / 32_768);
  });

  it("splits long speech at a natural pause and never drops continuous speech across the five minute limit", () => {
    const clip = tone(2 * 24 * rate);
    clip.fill(0, 24 * rate, 24.2 * rate);
    const blocks = [...speechSegments(clip)];
    expect(blocks).toHaveLength(2);
    expect(blocks[0].length).toBeGreaterThan(24 * rate);
    expect(blocks[0].length).toBeLessThan(24.2 * rate);
    const full = [...speechSegments(tone(DICTATION_MAX_SAMPLES))];
    expect(full.every((block) => block.length <= 30 * rate)).toBe(true);
    expect(full.reduce((total, block) => total + block.length, 0)).toBe(DICTATION_MAX_SAMPLES);
  });
});
