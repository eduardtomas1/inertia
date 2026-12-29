import { fileURLToPath } from "node:url";
import { utilityProcess, type UtilityProcess } from "electron";
import { DICTATION_MAX_SECONDS, DICTATION_SAMPLE_RATE } from "../shared/dictation.js";
import { MAX_CHAT_MESSAGE_CHARS } from "../shared/diff-review.js";
import { DictationError } from "./dictation-models.js";

export type DictationWork =
  | { type: "probe" }
  | { type: "transcribe"; path: string; language: string; backend: "auto" | "cpu" };

export const supportsDictation = (platform = process.platform, arch = process.arch): boolean =>
  (platform === "win32" && arch === "x64")
  || ((platform === "darwin" || platform === "linux") && (arch === "x64" || arch === "arm64"));

const shutdownFailure = "The speech engine did not shut down. Restart Inertia to try again.";
let pendingExit: UtilityProcess | undefined;
let acceleratorFailed = false;

function engineFailure(error: unknown): DictationError {
  if (error instanceof DictationError) return error;
  return new DictationError(process.platform === "win32"
    ? "The local speech engine could not start. Check the Microsoft Visual C++ x64 runtime (14.40 or later) and try again."
    : "The local speech engine stopped. Try again with Whisper Base.");
}

function spawnWorker(work: DictationWork): UtilityProcess {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["SystemRoot", "WINDIR", "LOCALAPPDATA", "HOME", "TEMP", "TMP", "TMPDIR", "XDG_CACHE_HOME"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (work.type === "probe" || work.backend === "cpu") env.TRANSCRIBE_BACKENDS = "cpu";
  return utilityProcess.fork(fileURLToPath(new URL("./dictation-worker.js", import.meta.url)), [], {
    env,
    stdio: "ignore",
    serviceName: "Inertia Local Dictation",
  });
}

function startDictationWorker(
  work: DictationWork,
  signal: AbortSignal,
): { result: Promise<string>; send: (samples: Int16Array) => void } {
  if (pendingExit) throw new DictationError(shutdownFailure);
  let send = (_samples: Int16Array): void => undefined;
  const resultPromise = new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawnWorker(work);
    let spawned = false;
    let submitted = false;
    let audio: Int16Array | undefined;
    let result: string | undefined;
    let failure: Error | undefined;
    let stopping = false;
    let killDeadline: NodeJS.Timeout | undefined;
    const finish = (): void => {
      stopping = true;
      audio = undefined;
      clearTimeout(timer);
      clearTimeout(killDeadline);
      signal.removeEventListener("abort", cancel);
      if (failure) reject(failure);
      else if (result !== undefined) resolve(result);
      else reject(new Error("Local engine stopped."));
    };
    const stop = (error?: Error): void => {
      if (stopping) return;
      stopping = true;
      failure = error;
      killDeadline = setTimeout(() => {
        pendingExit = child;
        if (result === undefined) failure = new DictationError(shutdownFailure);
        finish();
      }, 3_000);
      child.kill();
    };
    const cancel = (): void => stop(new DictationError("Dictation cancelled."));
    const expire = (): void => {
      stop(new DictationError("Local transcription timed out. Try a shorter recording or Whisper Base."));
    };
    let timer = setTimeout(expire, work.type === "probe" ? 30_000 : (DICTATION_MAX_SECONDS + 70) * 1_000);
    send = (samples) => {
      if (stopping || submitted) return;
      submitted = true;
      clearTimeout(timer);
      timer = setTimeout(expire, Math.max(180_000, 2_000 * samples.length / DICTATION_SAMPLE_RATE));
      if (!spawned) {
        audio = samples;
        return;
      }
      try {
        child.postMessage(samples);
      } catch {
        stop(new Error("Unable to deliver audio."));
      }
    };
    signal.addEventListener("abort", cancel, { once: true });
    child.once("spawn", () => {
      spawned = true;
      if (stopping) {
        child.kill();
        return;
      }
      try {
        child.postMessage(work);
        if (audio) child.postMessage(audio);
        audio = undefined;
      } catch {
        stop(new Error("Unable to start transcription."));
      }
    });
    child.once("message", (value: unknown) => {
      if (!spawned || (work.type === "transcribe" && !submitted)
        || typeof value !== "string" || value.length > MAX_CHAT_MESSAGE_CHARS) {
        stop(new DictationError("Invalid transcript. Try a shorter recording."));
        return;
      }
      result = value.trim();
      stop();
    });
    child.once("error", () => {
      if (spawned) stop(new Error("Local engine unavailable."));
      else finish();
    });
    child.once("exit", () => {
      if (pendingExit === child) pendingExit = undefined;
      finish();
    });
  });
  return { result: resultPromise, send };
}

export async function verifyDictationEngine(signal = new AbortController().signal): Promise<void> {
  if (!supportsDictation()) return;
  try {
    if (await startDictationWorker({ type: "probe" }, signal).result !== "ready") {
      throw new DictationError("Local dictation engine failed verification.");
    }
  } catch (error) {
    throw engineFailure(error);
  }
}

export function prepareTranscription(path: string, language: string, signal: AbortSignal) {
  const work = { type: "transcribe", path, language } as const;
  const backend = path.endsWith("base.gguf") || acceleratorFailed ? "cpu" : "auto";
  let worker = startDictationWorker({ ...work, backend }, signal);
  let audio: Int16Array | undefined;
  const result = worker.result.catch((error: unknown) => {
    if (backend === "cpu" || signal.aborted || error instanceof DictationError) throw error;
    acceleratorFailed = true;
    worker = startDictationWorker({ ...work, backend: "cpu" }, signal);
    if (audio) worker.send(audio);
    return worker.result;
  });
  const settled: Promise<void> = result.then(() => undefined, () => undefined);
  return {
    settled,
    async transcribe(samples: Int16Array): Promise<string> {
      audio = samples;
      worker.send(samples);
      try {
        return await result;
      } catch (error) {
        throw engineFailure(error);
      } finally {
        audio = undefined;
      }
    },
  };
}
