import { createHash } from "node:crypto";
import { link, mkdir, mkdtemp, open, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DictationModels, saveModel } from "../../src/main/dictation-models";
import { DICTATION_MODELS } from "../../src/shared/dictation";

let root: string;
const bytes = Buffer.from("test speech model");
const asset = {
  file: "whisper-base", revision: "a".repeat(40),
  bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
};
const network = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), webRequest: { onBeforeRequest: vi.fn() } }));
vi.mock("electron", () => ({ session: { fromPartition: () => network } }));
const fetchModel = network.fetch;
const progress = vi.fn();

function blocked(url: string): boolean {
  const respond = vi.fn();
  network.webRequest.onBeforeRequest.mock.lastCall![0]({ url }, respond);
  return respond.mock.calls[0][0].cancel;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "inertia-dictation-model-"));
  fetchModel.mockReset();
  network.webRequest.onBeforeRequest.mockReset();
  progress.mockReset();
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});

function save(signal = new AbortController().signal) {
  return saveModel(join(root, "base.gguf"), asset, signal, progress);
}

describe("speech model installation", () => {
  it("streams a pinned revision through trusted HTTPS redirects with no credentials and publishes after verification", async () => {
    fetchModel.mockImplementationOnce(async (url) => {
      expect(blocked(String(url))).toBe(false);
      expect(blocked("https://cas-bridge.xethub.hf.co/file")).toBe(false);
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 3));
          controller.enqueue(bytes.subarray(3));
          controller.close();
        },
      }), { headers: { "content-length": String(bytes.length) } });
    });
    await writeFile(join(root, "base.gguf.part"), "interrupted");
    await save();
    expect(fetchModel.mock.calls[0][0].toString()).toBe(
      "https://huggingface.co/handy-computer/whisper-base-gguf/resolve/" + asset.revision + "/whisper-base-Q8_0.gguf",
    );
    expect(fetchModel.mock.calls[0][1]).toMatchObject({ credentials: "omit", cache: "no-store" });
    expect(network.webRequest.onBeforeRequest).toHaveBeenLastCalledWith(null);
    expect(progress.mock.calls).toEqual([[3], [bytes.length]]);
    expect(await readdir(root)).toEqual(["base.gguf"]);
    expect(await readFile(join(root, "base.gguf"))).toEqual(bytes);
  });

  it.each([
    ["short", () => new Response("short")],
    ["extra bytes", () => new Response(Buffer.concat([bytes, bytes]))],
    ["wrong digest", () => new Response(Buffer.alloc(bytes.length))],
    ["wrong size header", () => new Response(bytes, { headers: { "content-length": "5000" } })],
    ["HTTP error", () => new Response(null, { status: 503 })],
    ["unexpected partial response", () => new Response(bytes, { status: 206 })],
  ] as const)("leaves an existing model intact on %s", async (_, response) => {
    await writeFile(join(root, "base.gguf"), "previous");
    fetchModel.mockResolvedValueOnce(response());
    await expect(save()).rejects.toThrow();
    expect(await readdir(root)).toEqual(["base.gguf"]);
    expect(await readFile(join(root, "base.gguf"), "utf8")).toBe("previous");
  });

  it.each(["https://hf.co.example.com/file", "http://hf.co/file", "https://user@hf.co/file", "https://hf.co:8080/file", "https://127.0.0.1/"])(
    "refuses redirects outside the model source %s", async (location) => {
      fetchModel.mockImplementationOnce(async () => {
        if (blocked(location)) throw new Error("blocked");
        return new Response(bytes);
      });
      await expect(save()).rejects.toThrow("Hugging Face");
      expect(fetchModel).toHaveBeenCalledOnce();
      expect(await readdir(root)).toEqual([]);
    },
  );

  it("stops an approved host redirect loop and clears its request filter", async () => {
    fetchModel.mockImplementationOnce(async () => {
      for (let hop = 0; hop < 7; hop++) {
        if (blocked("https://hf.co/" + hop)) throw new Error("blocked");
      }
      return new Response(bytes);
    });
    await expect(save()).rejects.toThrow("Hugging Face");
    expect(network.webRequest.onBeforeRequest).toHaveBeenLastCalledWith(null);
  });

  it("cancels a partial transfer, cleans up and allows an immediate retry", async () => {
    const controller = new AbortController();
    fetchModel.mockImplementationOnce(async (_url, init) => new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(bytes.subarray(0, 3));
        init?.signal?.addEventListener("abort", () => stream.error(new Error("cancelled")));
      },
    })));
    progress.mockImplementationOnce(() => controller.abort());
    await expect(save(controller.signal)).rejects.toThrow();
    expect(await readdir(root)).toEqual([]);
    fetchModel.mockResolvedValueOnce(new Response(bytes));
    await save();
    expect(await readFile(join(root, "base.gguf"))).toEqual(bytes);
  });

  it("never exposes network details, signed URLs or local paths", async () => {
    fetchModel.mockRejectedValueOnce(new Error("private-path?secret=abc"));
    await expect(save()).rejects.toThrow("Download failed. Check your connection and try again.");
    expect(await readdir(root)).toEqual([]);
  });

  it("does not publish or clean up another file substituted during a download", async () => {
    const temporary = join(root, "base.gguf.part");
    fetchModel.mockImplementationOnce(async () => {
      await rename(temporary, join(root, "moved"));
      await writeFile(temporary, "unrelated");
      return new Response(bytes);
    });
    await expect(save()).rejects.toThrow("permissions");
    expect(await readFile(temporary, "utf8")).toBe("unrelated");
    expect(await readFile(join(root, "moved"))).toEqual(bytes);
    expect(await readdir(root)).not.toContain("base.gguf");
  });

  it("times out a stalled transfer after 45 seconds without external cancellation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const cancel = vi.fn();
    const started = new Promise<void>((resolve) => { progress.mockImplementationOnce(() => resolve()); });
    fetchModel.mockResolvedValueOnce(new Response(new ReadableStream({
      start(stream) { stream.enqueue(bytes.subarray(0, 3)); },
      cancel,
    })));
    const timedOut = expect(save()).rejects.toThrow("timed out");
    await started;
    await vi.advanceTimersByTimeAsync(45_001);
    await timedOut;
    expect(cancel).toHaveBeenCalledOnce();
    expect(await readdir(root)).toEqual([]);
  });

  it("aborts stalled reads and leaves no partial file", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    fetchModel.mockResolvedValueOnce(new Response(new ReadableStream({
      start(stream) { stream.enqueue(bytes.subarray(0, 3)); },
      cancel,
    })));
    progress.mockImplementationOnce(() => { setTimeout(() => controller.abort(), 5); });
    await expect(save(controller.signal)).rejects.toThrow();
    expect(cancel).toHaveBeenCalledOnce();
    expect(await readdir(root)).toEqual([]);
  });
});

describe("local speech models", () => {
  async function placeholder(id: "base" | "small") {
    const file = await open(join(root, "dictation", id + ".gguf"), "wx");
    try {
      await file.truncate(DICTATION_MODELS.find((item) => item.id === id)!.bytes);
    } finally {
      await file.close();
    }
  }

  it("keeps the active model and language across restarts without making a network request", async () => {
    const store = new DictationModels(root);
    expect(await store.state()).toMatchObject({ installed: [], selected: null });
    await expect(store.select("base", "en")).rejects.toThrow();
    await placeholder("base");
    await placeholder("small");
    await expect(store.select("base", "bad")).rejects.toThrow();
    await store.select("small", "ca");
    const fresh = new DictationModels(root);
    expect(await fresh.state()).toMatchObject({ installed: ["base", "small"], selected: "small", language: "ca" });
    await fresh.remove("small");
    expect(await fresh.state()).toMatchObject({ installed: ["base"], selected: "base" });
    await fresh.remove("base");
    expect((await fresh.state()).selected).toBeNull();
    expect(fetchModel).not.toHaveBeenCalled();
  });

  it("rejects a matching-size corrupt model before loading it and offers a fresh install", async () => {
    const store = new DictationModels(root);
    await store.state();
    await placeholder("base");
    await expect(store.verifiedPath("base", new AbortController().signal)).rejects.toThrow("verification");
    expect((await store.state()).installed).toEqual([]);
  });

  it("rejects a substituted model folder and never removes a multiply linked file", async () => {
    const store = new DictationModels(root);
    const other = join(root, "other");
    await mkdir(other);
    await symlink(other, join(root, "dictation"), process.platform === "win32" ? "junction" : "dir");
    await expect(store.state()).rejects.toThrow("permissions");
    await expect(store.remove("base")).rejects.toThrow();
    const nested = new DictationModels(other);
    await nested.state();
    await writeFile(join(root, "personal"), "private");
    await link(join(root, "personal"), join(other, "dictation", "base.gguf"));
    await expect(nested.remove("base")).rejects.toThrow();
    expect(await readFile(join(root, "personal"), "utf8")).toBe("private");
  });
});
