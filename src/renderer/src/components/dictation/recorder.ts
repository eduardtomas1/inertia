import { DICTATION_MAX_SAMPLES, DICTATION_MAX_SECONDS, DICTATION_SAMPLE_RATE } from "@shared/dictation";
import workletUrl from "./capture.worklet.ts?worker&url";

export interface DictationRecorder {
  finish: () => Promise<Int16Array>;
}

export function microphoneError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Microphone access was denied. Allow Inertia in your system privacy settings and try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone found. Connect a microphone and try again.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "The microphone is unavailable. Check your input device and try again.";
  }
  return "Could not start recording. Check your microphone and try again.";
}

export async function startRecorder(
  signal: AbortSignal,
  onLevel: (level: number, seconds: number) => void,
  onLimit: () => void,
  onFailure: (message: string) => void,
): Promise<DictationRecorder> {
  signal.throwIfAborted();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true },
    video: false,
  });
  const blocks: Int16Array[] = [];
  let size = 0;
  let context: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let deadline: number | undefined;
  let pending: (() => void) | undefined;
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    window.clearTimeout(deadline);
    signal.removeEventListener("abort", close);
    if (node) {
      node.onprocessorerror = null;
      node.port.onmessage = null;
      node.disconnect();
      node.port.close();
    }
    for (const track of stream.getTracks()) {
      track.removeEventListener("ended", failed);
      track.stop();
    }
    if (signal.aborted || !pending) blocks.length = 0;
    if (context) void context.close().catch(() => undefined);
    pending?.();
  };
  const failed = (): void => {
    if (closed) return;
    close();
    onFailure("Recording was interrupted. Check your microphone and try again.");
  };
  try {
    signal.throwIfAborted();
    signal.addEventListener("abort", close, { once: true });
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState !== "live") throw new Error();
    track.addEventListener("ended", failed, { once: true });
    context = new AudioContext({ sampleRate: DICTATION_SAMPLE_RATE });
    if (context.sampleRate !== DICTATION_SAMPLE_RATE) throw new Error();
    await context.audioWorklet.addModule(workletUrl);
    signal.throwIfAborted();
    node = new AudioWorkletNode(context, "dictation-capture", {
      numberOfOutputs: 0,
      channelCount: 1,
      channelCountMode: "explicit",
    });
    node.onprocessorerror = failed;
    node.port.onmessage = ({ data }: MessageEvent<Int16Array | null>) => {
      if (closed) return;
      if (!data) {
        pending?.();
        return;
      }
      if (!data.length || size >= DICTATION_MAX_SAMPLES) return;
      const block = data.subarray(0, DICTATION_MAX_SAMPLES - size);
      blocks.push(block);
      size += block.length;
      let energy = 0;
      for (const sample of block) energy += sample * sample;
      onLevel(Math.min(1, Math.sqrt(energy / block.length) / 4_096), size / DICTATION_SAMPLE_RATE);
      if (size >= DICTATION_MAX_SAMPLES) onLimit();
    };
    context.createMediaStreamSource(stream).connect(node);
    await context.resume();
    signal.throwIfAborted();
    deadline = window.setTimeout(onLimit, DICTATION_MAX_SECONDS * 1_000);
    return {
      async finish() {
        window.clearTimeout(deadline);
        try {
          if (!closed) await new Promise<void>((resolve) => {
            pending = resolve;
            deadline = window.setTimeout(resolve, 500);
            node!.port.postMessage("stop");
          });
        } finally {
          close();
        }
        signal.throwIfAborted();
        const samples = new Int16Array(size);
        let offset = 0;
        for (const block of blocks) {
          samples.set(block, offset);
          offset += block.length;
        }
        blocks.length = 0;
        return samples;
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
