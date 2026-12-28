import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { session } from "electron";
import { FILE_OPEN_NO_FOLLOW } from "../node/platform-file-open-flags.js";
import {
  DICTATION_MODELS,
  dictationLanguages,
  type DictationModelId,
  type DictationState,
} from "../shared/dictation.js";
import { readSecureAtomicState, writeSecureAtomicState } from "./secure-atomic-state.js";

export class DictationError extends Error {}

interface ModelAsset {
  file: string;
  revision: string;
  sha256: string;
}

const assets: Record<DictationModelId, ModelAsset> = {
  base: {
    file: "whisper-base",
    revision: "e0f69524f648720eca44c024d1d0dbb7027d1fa0",
    sha256: "81c069428bc8a24551a8169cf31cf09bcfd9d4cf50389ae281323c9aa9648c81",
  },
  small: {
    file: "whisper-small",
    revision: "c0214bd34be9296695486f838e0142f900803159",
    sha256: "9b9c8811bbcc82a7766f0fb0925614bdacb0923b2cc630daeac17108b655b860",
  },
  parakeet: {
    file: "parakeet-tdt-0.6b-v3",
    revision: "85ac09ea12fc4b1112fa76810059364bc6adc9de",
    sha256: "5859f77944efcd8eafa23a6350731960b2b55b2203df51f319665c807d802cc7",
  },
};

const invalidModel = "The model did not pass verification. Download it again.";
const unsafePath = "The local model folder is unavailable. Check your file permissions.";

function regularFile(info: BigIntStats): boolean {
  return info.isFile() && !info.isSymbolicLink() && info.nlink === 1n;
}

async function metadata(path: string): Promise<BigIntStats | null> {
  const info = await lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (info && !regularFile(info)) throw new DictationError(unsafePath);
  return info;
}

function identity(info: BigIntStats): string {
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

async function modelResponse(asset: ModelAsset, signal: AbortSignal): Promise<Response> {
  const network = session.fromPartition("inertia-model-downloads", { cache: false });
  const source = `https://huggingface.co/handy-computer/${asset.file}-gguf/resolve/${asset.revision}/${asset.file}-Q8_0.gguf`;
  let requests = 0;
  let blocked = false;
  network.webRequest.onBeforeRequest(({ url }, respond) => {
    const target = URL.parse(url);
    blocked = !target || ++requests > 6 || target.protocol !== "https:" || Boolean(target.port || target.username || target.password)
      || !/^(?:[a-z0-9-]+\.)*(?:huggingface\.co|hf\.co)$/u.test(target.hostname);
    respond({ cancel: blocked });
  });
  const unavailable = "The model could not be downloaded from Hugging Face. Try again.";
  try {
    const response = await network.fetch(source, { signal, credentials: "omit", cache: "no-store" });
    if (response.status === 200 && response.body) return response;
    await response.body?.cancel();
    throw new DictationError(unavailable);
  } catch (error) {
    if (blocked) throw new DictationError(unavailable);
    throw error;
  } finally {
    network.webRequest.onBeforeRequest(null);
  }
}

export async function saveModel(
  path: string,
  asset: ModelAsset & { bytes: number },
  signal: AbortSignal,
  onProgress: (received: number) => void,
): Promise<void> {
  signal.throwIfAborted();
  const directory = await realpath(dirname(path));
  const target = join(directory, basename(path));
  const temporary = target + ".part";
  if (await metadata(temporary)) await unlink(temporary);
  const output = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | FILE_OPEN_NO_FOLLOW, 0o600);
  const stall = new AbortController();
  const timeout = setTimeout(() => stall.abort(), 45_000);
  const combined = AbortSignal.any([signal, stall.signal]);
  let installed = false;
  let opened: BigIntStats | undefined;
  const sameFile = async (): Promise<boolean> => {
    if (!opened || await realpath(dirname(path)) !== directory) return false;
    const info = await metadata(temporary);
    return Boolean(info && info.dev === opened.dev && info.ino === opened.ino);
  };
  try {
    opened = await output.stat({ bigint: true });
    const response = await modelResponse(asset, combined);
    const length = response.headers.get("content-length");
    if (length !== null && Number(length) !== asset.bytes) {
      await response.body?.cancel();
      throw new DictationError(invalidModel);
    }
    const hash = createHash("sha256");
    let received = 0;
    const reader = response.body!.getReader();
    async function* chunks() {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) return;
          timeout.refresh();
          received += value.byteLength;
          if (received > asset.bytes) throw new DictationError(invalidModel);
          hash.update(value);
          onProgress(received);
          yield value;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    }
    const writer = output.createWriteStream();
    writer.once("error", () => { void reader.cancel().catch(() => undefined); });
    await pipeline(chunks(), writer, { signal: combined });
    if (received !== asset.bytes || hash.digest("hex") !== asset.sha256) throw new DictationError(invalidModel);
    if (!await sameFile()) throw new DictationError(unsafePath);
    await metadata(target);
    combined.throwIfAborted();
    await rename(temporary, target);
    installed = true;
  } catch (error) {
    if (signal.aborted || error instanceof DictationError) throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") {
      throw new DictationError("There is not enough disk space. Free some space and try again.");
    }
    if (combined.aborted) throw new DictationError("The download timed out. Check your connection and try again.");
    throw new DictationError("Download failed. Check your connection and try again.");
  } finally {
    clearTimeout(timeout);
    await output.close().catch(() => undefined);
    if (!installed && await sameFile().catch(() => false)) await unlink(temporary).catch(() => undefined);
  }
}

export class DictationModels {
  private readonly verified = new Map<DictationModelId, string>();
  private readonly corrupt = new Map<DictationModelId, string>();

  constructor(private readonly userData: string) {}

  private async directory(): Promise<string> {
    const root = await realpath(this.userData);
    const directory = join(root, "dictation");
    await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(directory) !== directory) {
      throw new DictationError(unsafePath);
    }
    return directory;
  }

  async state(downloading: DictationState["downloading"] = null): Promise<DictationState> {
    const root = await this.directory();
    const installed: DictationModelId[] = [];
    for (const { id, bytes } of DICTATION_MODELS) {
      const file = await metadata(join(root, id + ".gguf"));
      if (file && file.size === BigInt(bytes) && this.corrupt.get(id) !== identity(file)) installed.push(id);
    }
    const preferences = readSecureAtomicState(join(root, "settings"), 128)?.split(":");
    const selected = installed.find((id) => id === preferences?.[0]) ?? installed[0] ?? null;
    const hint = preferences?.[1] ?? "";
    const language = selected && dictationLanguages(selected).includes(hint) ? hint : "";
    return { installed, selected, language, downloading };
  }

  async select(model: DictationModelId, language: string, signal?: AbortSignal): Promise<void> {
    if ((language && !dictationLanguages(model).includes(language)) || !(await this.state()).installed.includes(model)) {
      throw new DictationError("Choose an installed model and a supported language.");
    }
    const root = await this.directory();
    signal?.throwIfAborted();
    writeSecureAtomicState(join(root, "settings"), model + ":" + language, 128);
  }

  async download(model: DictationModelId, signal: AbortSignal, progress: (bytes: number) => void): Promise<void> {
    const { bytes } = DICTATION_MODELS.find(({ id }) => id === model)!;
    const path = join(await this.directory(), model + ".gguf");
    await saveModel(path, { ...assets[model], bytes }, signal, progress);
    this.corrupt.delete(model);
    this.verified.delete(model);
    signal.throwIfAborted();
    const { language } = await this.state();
    await this.select(model, dictationLanguages(model).includes(language) ? language : "", signal);
  }

  async remove(model: DictationModelId): Promise<void> {
    const path = join(await this.directory(), model + ".gguf");
    if (await metadata(path)) await unlink(path);
    this.verified.delete(model);
    this.corrupt.delete(model);
  }

  async verifiedPath(model: DictationModelId, signal: AbortSignal): Promise<string> {
    const path = join(await this.directory(), model + ".gguf");
    const current = await metadata(path);
    const { bytes } = DICTATION_MODELS.find(({ id }) => id === model)!;
    if (!current || current.size !== BigInt(bytes)) throw new DictationError(invalidModel);
    const marker = identity(current);
    if (this.verified.get(model) === marker) return path;
    const file = await open(path, constants.O_RDONLY | FILE_OPEN_NO_FOLLOW);
    try {
      if (identity(await file.stat({ bigint: true })) !== marker) throw new DictationError(invalidModel);
      const hash = createHash("sha256");
      for await (const chunk of file.createReadStream({ signal, end: bytes - 1, highWaterMark: 512 * 1024 })) {
        hash.update(chunk);
      }
      const after = await metadata(path);
      if (!after || identity(after) !== marker) throw new DictationError(invalidModel);
      if (hash.digest("hex") !== assets[model].sha256) {
        this.corrupt.set(model, marker);
        throw new DictationError(invalidModel);
      }
      this.verified.set(model, marker);
      return path;
    } finally {
      await file.close().catch(() => undefined);
    }
  }
}
