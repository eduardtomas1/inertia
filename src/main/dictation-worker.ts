import { availableParallelism } from "node:os";
import { join, sep } from "node:path";
import { artifactDir, getAvailableBackends, initialize, TranscribeModel } from "transcribe-cpp";
import { DICTATION_MAX_SAMPLES } from "../shared/dictation.js";
import { speechSegments } from "./dictation-audio.js";
import type { DictationWork } from "./dictation-runner.js";

async function run(work: DictationWork): Promise<string> {
  const incoming = work.type === "transcribe"
    ? new Promise<unknown>((resolve) => port!.once("message", ({ data }) => resolve(data)))
    : null;
  const directory = artifactDir();
  const unpacked = directory.replace(sep + "app.asar" + sep, sep + "app.asar.unpacked" + sep);
  if (unpacked !== directory) {
    const library = process.platform === "win32" ? "transcribe.dll"
      : process.platform === "darwin" ? "libtranscribe.dylib" : "libtranscribe.so";
    process.env.TRANSCRIBE_LIBRARY = join(unpacked, library);
  }
  await initialize();
  if (work.type === "probe") {
    if (!getAvailableBackends().some((device) => device.deviceType === "cpu")) throw new Error();
    return "ready";
  }
  const model = await TranscribeModel.load(work.path, { backend: work.backend });
  try {
    const session = model.createSession({ nThreads: Math.max(1, Math.min(6, availableParallelism() - 1)) });
    const samples = await incoming;
    if (!(samples instanceof Int16Array) || samples.length > DICTATION_MAX_SAMPLES) throw new Error();
    const parts: string[] = [];
    for (const pcm of speechSegments(samples)) {
      const result = await session.run(pcm, {
        timestamps: "none",
        ...(work.language ? { language: work.language } : {}),
      });
      if (result.text.trim()) parts.push(result.text.trim());
    }
    return parts.join(" ");
  } finally {
    model.dispose();
  }
}

const port = process.parentPort;
port?.once("message", ({ data }: { data: DictationWork }) => {
  void run(data).then(
    (text) => port.postMessage(text),
    () => process.exit(1),
  );
});
