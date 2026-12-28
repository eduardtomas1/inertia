import { fileURLToPath } from "node:url";
import { utilityProcess, type UtilityProcess } from "electron";
import { MAX_CHAT_MESSAGE_CHARS } from "../shared/diff-review.js";
import { DictationError } from "./dictation-models.js";

export type DictationWork =
  | { type: "probe" }
  | { type: "transcribe"; path: string; language: string; backend: "auto" | "cpu" };

export const supportsDictation = (platform = process.platform, arch = process.arch): boolean =>
  (platform === "win32" && arch === "x64")
  || ((platform === "darwin" || platform === "linux") && (arch === "x64" || arch === "arm64"));

function spawnWorker(): UtilityProcess {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["SystemRoot", "WINDIR", "LOCALAPPDATA", "HOME", "TEMP", "TMP", "TMPDIR", "XDG_CACHE_HOME"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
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
  let send = (_samples: Int16Array): void => undefined;
  const resultPromise = new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawnWorker();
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
        failure = new DictationError("The speech engine did not shut down. Restart Inertia to try again.");
        finish();
      }, 3_000);
      child.kill();
    };
    const cancel = (): void => stop(new DictationError("Dictation cancelled."));
    const expire = (): void => {
      stop(new DictationError("Local transcription timed out. Try a shorter recording or Whisper Base."));
    };
    let timer = setTimeout(expire, work.type === "probe" ? 30_000 : 370_000);
    send = (samples) => {
      if (stopping || submitted) return;
      submitted = true;
      clearTimeout(timer);
      timer = setTimeout(expire, 180_000);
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
    child.once("exit", finish);
  });
  return { result: resultPromise, send };
}

export async function verifyDictationEngine(): Promise<void> {
  if (supportsDictation() && await startDictationWorker({ type: "probe" }, new AbortController().signal).result !== "ready") {
    throw new Error("Local dictation engine failed verification.");
  }
}

export function prepareTranscription(
  path: string,
  language: string,
  signal: AbortSignal,
): (samples: Int16Array) => Promise<string> {
  const work = { type: "transcribe", path, language } as const;
  const backend = path.endsWith("base.gguf") ? "cpu" : "auto";
  const worker = startDictationWorker({ ...work, backend }, signal);
  void worker.result.catch(() => undefined);
  return async (samples) => {
    try {
      worker.send(samples);
      try {
        return await worker.result;
      } catch (error) {
        if (backend === "cpu" || signal.aborted || error instanceof DictationError) throw error;
        const fallback = startDictationWorker({ ...work, backend: "cpu" }, signal);
        fallback.send(samples);
        return await fallback.result;
      }
    } catch (error) {
      if (signal.aborted || error instanceof DictationError) throw error;
      throw new DictationError(process.platform === "win32"
        ? "The local speech engine could not start. Check the Microsoft Visual C++ x64 runtime (14.40 or later) and try again."
        : "The local speech engine stopped. Try again with Whisper Base.");
    }
  };
}
