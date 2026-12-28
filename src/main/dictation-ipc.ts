import { setTimeout as delay } from "node:timers/promises";
import { ipcMain, systemPreferences, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from "electron";
import { z } from "zod";
import { DESKTOP_IPC } from "../shared/desktop-ipc.js";
import {
  DICTATION_MAX_SAMPLES,
  DICTATION_MAX_SECONDS,
  DICTATION_MODELS,
  type DictationReply,
  type DictationRequest,
  type DictationState,
} from "../shared/dictation.js";
import { DictationError, DictationModels } from "./dictation-models.js";
import { supportsDictation, prepareTranscription, verifyDictationEngine } from "./dictation-runner.js";
import { grantDictationMicrophone } from "./preview-session.js";

const model = z.enum(DICTATION_MODELS.map((item) => item.id));
const id = z.uuid();
const requestSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("status") }),
  z.strictObject({ type: z.literal("download"), id, model }),
  z.strictObject({ type: z.literal("select"), model, language: z.string().max(3) }),
  z.strictObject({ type: z.literal("remove"), model }),
  z.strictObject({ type: z.literal("prepare"), id }),
  z.strictObject({
    type: z.literal("transcribe"),
    id,
    samples: z.instanceof(Int16Array).refine((value) =>
      value.length > 0 && value.length <= DICTATION_MAX_SAMPLES && value.buffer.byteLength === value.byteLength),
  }),
  z.strictObject({ type: z.literal("cancel"), id }),
]);

interface Operation {
  id: string | null;
  owner: WebContents;
  controller: AbortController;
  download?: DictationState;
  recording?: { transcribe: ReturnType<typeof prepareTranscription>["transcribe"]; revoke: () => void };
  done: Promise<void>;
  dispose: () => void;
}

const cancelled = { type: "cancelled" } as const;

export class DictationService {
  private active?: Operation;
  private closed = false;
  private verifiedEngine = false;

  constructor(
    private readonly models: DictationModels,
    private readonly prepare = prepareTranscription,
  ) {}

  async shutdown(): Promise<void> {
    this.closed = true;
    const active = this.active;
    active?.controller.abort();
    await active?.done;
  }

  private async checkEngine(signal: AbortSignal): Promise<void> {
    if (this.verifiedEngine) return;
    await verifyDictationEngine(signal);
    this.verifiedEngine = true;
  }

  private claim(owner: WebContents, operationId: string | null): Operation {
    if (this.active) throw new DictationError("Dictation is busy. Finish or cancel the current operation first.");
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    const navigation = (details: { isMainFrame: boolean; isSameDocument: boolean }): void => {
      if (details.isMainFrame && !details.isSameDocument) abort();
    };
    let resolve!: () => void;
    const operation: Operation = {
      id: operationId,
      owner,
      controller,
      done: new Promise<void>((complete) => { resolve = complete; }),
      dispose: () => {
        operation.recording?.revoke();
        owner.removeListener("destroyed", abort);
        owner.removeListener("render-process-gone", abort);
        owner.removeListener("did-start-navigation", navigation);
        if (this.active === operation) this.active = undefined;
        resolve();
      },
    };
    owner.once("destroyed", abort);
    owner.once("render-process-gone", abort);
    owner.on("did-start-navigation", navigation);
    this.active = operation;
    return operation;
  }

  async handle(window: BrowserWindow, input: unknown): Promise<DictationReply> {
    const parsed = requestSchema.safeParse(input);
    if (!parsed.success) return { type: "error", message: "Invalid dictation request." };
    if (this.closed) return cancelled;
    if (!supportsDictation()) return { type: "error", message: "Local dictation is unavailable on this processor. On Windows, use the x64 build." };
    const request: DictationRequest = parsed.data;
    let operation: Operation | undefined;
    try {
      if (request.type === "status") {
        return { type: "state", state: this.active?.download ?? await this.models.state() };
      }
      const owner = window.webContents;
      if (request.type === "cancel" || request.type === "transcribe") {
        const active = this.active;
        if (!active || active.owner !== owner || active.id !== request.id) return cancelled;
        if (request.type === "cancel") {
          active.controller.abort();
          return cancelled;
        }
        const recording = active.recording;
        if (!recording || active.controller.signal.aborted) return cancelled;
        operation = active;
        active.recording = undefined;
        recording.revoke();
        const signal = active.controller.signal;
        signal.throwIfAborted();
        const text = await recording.transcribe(request.samples);
        signal.throwIfAborted();
        if (!text) throw new DictationError("No speech detected. Check your microphone and try again.");
        return { type: "transcript", text };
      }
      if (this.active?.controller.signal.aborted) {
        const frame = owner.mainFrame;
        await this.active.done;
        if (this.closed || owner.isDestroyed() || owner.mainFrame !== frame) return cancelled;
      }
      operation = this.claim(owner, "id" in request ? request.id : null);
      const { controller } = operation;
      const { signal } = controller;
      if (request.type === "prepare") {
        const state = await this.models.state();
        if (!state.selected) return { type: "state", state };
        if (window.isDestroyed() || signal.aborted) return cancelled;
        if (!window.isFocused()) throw new DictationError("Focus this chat to start dictation.");
        const path = await this.models.verifiedPath(state.selected, signal);
        signal.throwIfAborted();
        await this.checkEngine(signal);
        signal.throwIfAborted();
        if (process.platform === "darwin") {
          const permission = systemPreferences.askForMediaAccess("microphone");
          const aborted = new Promise<false>((resolve) => signal.addEventListener("abort", () => resolve(false), { once: true }));
          if (!await Promise.race([permission, aborted])) {
            throw new DictationError("Allow microphone access for Inertia in System Settings, then reopen Inertia.");
          }
          if (!window.isDestroyed() && !window.isFocused()) await delay(250, undefined, { signal });
        }
        if (window.isDestroyed() || signal.aborted) return cancelled;
        if (!window.isFocused()) throw new DictationError("Focus this chat to start dictation.");
        const revoke = grantDictationMicrophone(owner);
        let worker: ReturnType<typeof this.prepare>;
        try {
          worker = this.prepare(path, state.language, signal);
        } catch (error) {
          revoke();
          throw error;
        }
        const expire = setTimeout(() => controller.abort(), (DICTATION_MAX_SECONDS + 60) * 1_000);
        const dispose = operation.dispose;
        const release = (): void => {
          revoke();
          clearTimeout(expire);
          void worker.settled.then(dispose);
        };
        signal.addEventListener("abort", release, { once: true });
        operation.recording = {
          transcribe: worker.transcribe,
          revoke: () => {
            clearTimeout(expire);
            signal.removeEventListener("abort", release);
            revoke();
          },
        };
        return { type: "ready" };
      }
      if (request.type === "download") {
        const download = { model: request.model, received: 0 };
        operation.download = await this.models.state(download);
        signal.throwIfAborted();
        await this.checkEngine(signal);
        signal.throwIfAborted();
        await this.models.download(request.model, signal, (received) => { download.received = received; });
      } else if (request.type === "select") {
        await this.models.select(request.model, request.language);
      } else {
        await this.models.remove(request.model);
      }
      signal.throwIfAborted();
      return { type: "state", state: await this.models.state() };
    } catch (error) {
      if (operation?.controller.signal.aborted) return cancelled;
      operation?.controller.abort();
      return {
        type: "error",
        message: error instanceof DictationError ? error.message : "Local dictation is unavailable. Check your disk space and permissions.",
      };
    } finally {
      if (operation && !operation.recording) operation.dispose();
    }
  }
}

export function registerDictationIpc(
  userData: string,
  trustedChatWindow: (event: IpcMainInvokeEvent, count: number, expected: number) => BrowserWindow,
): DictationService {
  const service = new DictationService(new DictationModels(userData));
  ipcMain.handle(DESKTOP_IPC.dictation, (event, ...args) =>
    service.handle(trustedChatWindow(event, args.length, 1), args[0]));
  return service;
}
